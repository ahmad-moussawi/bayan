package api

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"bayan/internal/config"
	"bayan/internal/connections"
	"bayan/internal/db"
	"bayan/internal/devapi"
	"bayan/internal/secrets"
	"bayan/internal/session"
	"bayan/internal/version"
	"bayan/internal/web"
)

type healthResponse struct {
	Status  string `json:"status"`
	Version string `json:"version"`
	Commit  string `json:"commit,omitempty"`
}

type configResponse struct {
	Mode               string                `json:"mode"`
	ReadOnly           bool                  `json:"readOnly"`
	Version            string                `json:"version"`
	Commit             string                `json:"commit,omitempty"`
	BuildDate          string                `json:"buildDate,omitempty"`
	Desktop            bool                  `json:"desktop,omitempty"`
	DevAPIEnabled      bool                  `json:"devApiEnabled"`
	ConnectionsStorage string                `json:"connectionsStorage"`
	KeychainAvailable  bool                  `json:"keychainAvailable"`
	SupportedEngines   []string              `json:"supportedEngines"`
	Servers            []config.ServerPreset `json:"servers"`
}

// HandlerOptions configures optional integrations for NewHandlerWithOptions.
type HandlerOptions struct {
	Secrets secrets.Store
	Desktop *DesktopHooks
	DevAPI  *devapi.Manager
}

// NewHandler constructs the root HTTP handler for Bayan API + embedded SPA using the OS keychain in local mode.
func NewHandler(cfg *config.Config, sessions *session.Manager, logger *slog.Logger) http.Handler {
	return NewHandlerWithOptions(cfg, sessions, HandlerOptions{
		Secrets: secrets.NewDefaultStore(cfg.Mode == config.ModeLocal),
	}, logger)
}

// NewHandlerWithSecrets constructs the root HTTP handler with an explicit secrets Store (for testing).
func NewHandlerWithSecrets(cfg *config.Config, sessions *session.Manager, sec secrets.Store, logger *slog.Logger) http.Handler {
	return NewHandlerWithOptions(cfg, sessions, HandlerOptions{Secrets: sec}, logger)
}

// NewHandlerWithOptions constructs the root HTTP handler with explicit secrets and optional desktop hooks.
func NewHandlerWithOptions(cfg *config.Config, sessions *session.Manager, opts HandlerOptions, logger *slog.Logger) http.Handler {
	if logger == nil {
		logger = slog.Default()
	}
	sec := opts.Secrets
	if sec == nil {
		sec = secrets.DisabledStore{}
	}
	devAPIs := opts.DevAPI
	if devAPIs == nil {
		devAPIs = devapi.NewManager(logger)
	}
	if sessions != nil {
		sessions.SetOnClose(func(s *session.Session) {
			devAPIs.StopBySession(s.ID)
		})
	}

	var connStore *connections.Store
	connectionsStorage := "browser"
	if connPath := cfg.EffectiveConnectionsFile(); connPath != "" {
		connStore = connections.NewStoreWithSecrets(connPath, sec)
		connectionsStorage = "file"
	}
	keychainAvailable := cfg.Mode == config.ModeLocal && sec.Available()

	loginLimiter := newIPRateLimiter(20, time.Minute)
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, healthResponse{
			Status:  "ok",
			Version: version.Version,
			Commit:  version.Commit,
		})
	})

	mux.HandleFunc("GET /api/v1/config", func(w http.ResponseWriter, _ *http.Request) {
		servers := cfg.Servers
		if servers == nil {
			servers = []config.ServerPreset{}
		}
		writeJSON(w, http.StatusOK, configResponse{
			Mode:               cfg.Mode,
			ReadOnly:           cfg.ReadOnly,
			Version:            version.Version,
			Commit:             version.Commit,
			BuildDate:          version.BuildDate,
			Desktop:            opts.Desktop != nil,
			DevAPIEnabled:      cfg.DevAPIEnabled(),
			ConnectionsStorage: connectionsStorage,
			KeychainAvailable:  keychainAvailable,
			SupportedEngines:   db.SupportedEngines(),
			Servers:            servers,
		})
	})

	// Auth & Session
	mux.HandleFunc("POST /api/v1/auth/login", handleLogin(cfg, sessions, sec, loginLimiter))
	mux.HandleFunc("POST /api/v1/auth/test", handleTestConnection(cfg, sec, loginLimiter))
	mux.HandleFunc("POST /api/v1/auth/logout", requireSession(sessions, handleLogout(sessions)))
	mux.HandleFunc("GET /api/v1/auth/me", handleMe(sessions))

	// Saved Connections & Local SSH Discovery
	mux.HandleFunc("GET /api/v1/connections", handleListConnections(connStore))
	mux.HandleFunc("POST /api/v1/connections", handleSaveConnection(connStore))
	mux.HandleFunc("PUT /api/v1/connections/{id}", handleSaveConnection(connStore))
	mux.HandleFunc("POST /api/v1/connections/{id}/duplicate", handleDuplicateConnection(connStore))
	mux.HandleFunc("POST /api/v1/connections/{id}/used", handleMarkConnectionUsed(connStore))
	mux.HandleFunc("DELETE /api/v1/connections/{id}", handleDeleteConnection(connStore))
	mux.HandleFunc("GET /api/v1/local/ssh", handleLocalSSHInfo(cfg))

	// Schema & Objects
	mux.HandleFunc("GET /api/v1/charsets", requireSession(sessions, handleListCharsets()))
	mux.HandleFunc("GET /api/v1/databases", requireSession(sessions, handleListDatabases()))
	mux.HandleFunc("POST /api/v1/databases", requireSession(sessions, handleCreateDatabase()))
	mux.HandleFunc("DELETE /api/v1/databases/{db}", requireSession(sessions, handleDropDatabase()))
	mux.HandleFunc("POST /api/v1/databases/{db}/operations", requireSession(sessions, handleDatabaseOperation()))
	mux.HandleFunc("POST /api/v1/databases/{db}/schemas", requireSession(sessions, handleCreateSchema()))
	mux.HandleFunc("DELETE /api/v1/databases/{db}/schemas/{schema}", requireSession(sessions, handleDropSchema()))
	mux.HandleFunc("GET /api/v1/databases/{db}/objects", requireSession(sessions, handleListObjects()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables", requireSession(sessions, handleCreateTable()))
	mux.HandleFunc("GET /api/v1/databases/{db}/tables/{table}/schema", requireSession(sessions, handleGetTableSchema()))
	mux.HandleFunc("GET /api/v1/databases/{db}/tables/{table}/ddl", requireSession(sessions, handleShowCreateTable()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables/{table}/alter", requireSession(sessions, handleAlterTable()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables/{table}/operations", requireSession(sessions, handleTableOperation()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables/batch-operations", requireSession(sessions, handleBatchTableOperation()))
	mux.HandleFunc("GET /api/v1/databases/{db}/programmables", requireSession(sessions, handleListProgrammables()))
	mux.HandleFunc("GET /api/v1/databases/{db}/programmables/{kind}/{name}/ddl", requireSession(sessions, handleShowCreateProgrammable()))
	mux.HandleFunc("POST /api/v1/databases/{db}/programmables/materialized_view/{name}/refresh", requireSession(sessions, handleRefreshMaterializedView()))
	mux.HandleFunc("DELETE /api/v1/databases/{db}/programmables/{kind}/{name}", requireSession(sessions, handleDropProgrammable()))

	// Table Data CRUD
	mux.HandleFunc("GET /api/v1/databases/{db}/tables/{table}/rows", requireSession(sessions, handleQueryRows()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables/{table}/columns/{column}/values", requireSession(sessions, handleQueryColumnValues()))
	mux.HandleFunc("POST /api/v1/databases/{db}/tables/{table}/rows", requireSession(sessions, handleInsertRow()))
	mux.HandleFunc("PATCH /api/v1/databases/{db}/tables/{table}/rows", requireSession(sessions, handleUpdateRow()))
	mux.HandleFunc("DELETE /api/v1/databases/{db}/tables/{table}/rows", requireSession(sessions, handleDeleteRows()))

	// Query Execution & Cancellation
	mux.HandleFunc("POST /api/v1/query/execute", requireSession(sessions, handleExecuteQuery(sessions)))
	mux.HandleFunc("POST /api/v1/query/explain", requireSession(sessions, handleExplainQuery()))
	mux.HandleFunc("POST /api/v1/query/{queryId}/cancel", requireSession(sessions, handleCancelQuery(sessions)))

	// Streaming Import / Export & Search
	mux.HandleFunc("GET /api/v1/transfer/export", requireSession(sessions, handleExport(sessions)))
	mux.HandleFunc("GET /api/v1/transfer/export/{exportId}/progress", requireSession(sessions, handleExportProgress(sessions)))
	mux.HandleFunc("POST /api/v1/transfer/export/{exportId}/cancel", requireSession(sessions, handleCancelExport(sessions)))
	mux.HandleFunc("POST /api/v1/transfer/import", requireSession(sessions, handleImport(sessions)))
	mux.HandleFunc("POST /api/v1/transfer/import/{importId}/pause", requireSession(sessions, handlePauseImport(sessions)))
	mux.HandleFunc("POST /api/v1/transfer/import/{importId}/resume", requireSession(sessions, handleResumeImport(sessions)))
	mux.HandleFunc("GET /api/v1/search", requireSession(sessions, handleGlobalSearch()))

	if opts.Desktop != nil {
		pickedStore := newPickedFileStore()
		mux.HandleFunc("POST /api/v1/desktop/pick-database-file", handleDesktopPickDatabaseFile(opts.Desktop))
		mux.HandleFunc("POST /api/v1/desktop/export", requireSession(sessions, handleDesktopExport(sessions, opts.Desktop)))
		mux.HandleFunc("POST /api/v1/desktop/pick-import-file", requireSession(sessions, handleDesktopPickImportFile(opts.Desktop, pickedStore)))
		mux.HandleFunc("POST /api/v1/desktop/import", requireSession(sessions, handleDesktopImport(sessions, pickedStore)))
		mux.HandleFunc("POST /api/v1/desktop/open-url", requireSession(sessions, handleDesktopOpenURL(opts.Desktop)))
	}

	// Server Administration & Users
	mux.HandleFunc("GET /api/v1/admin/status", requireSession(sessions, handleServerStatus()))
	mux.HandleFunc("GET /api/v1/admin/processes", requireSession(sessions, handleListProcesses()))
	mux.HandleFunc("POST /api/v1/admin/processes/{id}/kill", requireSession(sessions, handleKillProcess()))
	mux.HandleFunc("GET /api/v1/admin/variables", requireSession(sessions, handleListVariables()))
	mux.HandleFunc("PATCH /api/v1/admin/variables/{name}", requireSession(sessions, handleSetGlobalVariable()))
	mux.HandleFunc("GET /api/v1/admin/users", requireSession(sessions, handleListUsers()))
	mux.HandleFunc("GET /api/v1/admin/users/grants", requireSession(sessions, handleShowUserGrants()))
	mux.HandleFunc("POST /api/v1/admin/users", requireSession(sessions, handleCreateUser()))
	mux.HandleFunc("DELETE /api/v1/admin/users", requireSession(sessions, handleDropUser()))
	mux.HandleFunc("POST /api/v1/admin/users/privileges", requireSession(sessions, handleChangePrivileges()))

	// Local Dev API (REST + GraphQL)
	mux.HandleFunc("GET /api/v1/dev-api/endpoints", requireSession(sessions, handleListDevAPIEndpoints(cfg, devAPIs)))
	mux.HandleFunc("POST /api/v1/dev-api/endpoints", requireSession(sessions, handleStartDevAPIEndpoint(cfg, devAPIs)))
	mux.HandleFunc("PATCH /api/v1/dev-api/endpoints/{id}", requireSession(sessions, handleUpdateDevAPIEndpoint(cfg, devAPIs)))
	mux.HandleFunc("POST /api/v1/dev-api/endpoints/{id}/refresh", requireSession(sessions, handleRefreshDevAPIEndpoint(cfg, devAPIs)))
	mux.HandleFunc("GET /api/v1/dev-api/endpoints/{id}/logs", requireSession(sessions, handleListDevAPILogs(cfg, devAPIs)))
	mux.HandleFunc("DELETE /api/v1/dev-api/endpoints/{id}/logs", requireSession(sessions, handleClearDevAPILogs(cfg, devAPIs)))
	mux.HandleFunc("DELETE /api/v1/dev-api/endpoints/{id}", requireSession(sessions, handleStopDevAPIEndpoint(cfg, devAPIs)))

	// Return structured JSON 404 for unknown API paths instead of falling back to index.html.
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSONError(w, http.StatusNotFound, "not_found", "endpoint not found")
	})

	// Path-mounted Dev API endpoints (used in server mode / Docker / remote deployments).
	mux.Handle("/dev-api/", handleMountedDevAPI(cfg, devAPIs))

	mux.Handle("/", web.SPAHandler())

	var handler http.Handler = mux
	handler = sameOriginGuard(handler)
	handler = localHostGuard(cfg, handler)
	handler = securityHeadersMiddleware(handler)
	handler = loggingMiddleware(logger, handler)
	handler = recoverMiddleware(logger, handler)
	return handler
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{
		"error":   code,
		"message": message,
	})
}
