package api

import (
	"context"
	"encoding/json"
	"fmt"
	"mime"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"woodb/internal/config"
	"woodb/internal/db"
	sshtunnel "woodb/internal/db/ssh"
	"woodb/internal/secrets"
	"woodb/internal/session"
)

type sshLoginRequest struct {
	Enabled            bool   `json:"enabled"`
	Host               string `json:"host"`
	Port               int    `json:"port"`
	User               string `json:"user"`
	Password           string `json:"password"`
	PrivateKey         string `json:"privateKey"`
	PrivateKeyPath     string `json:"privateKeyPath"`
	Passphrase         string `json:"passphrase"`
	UseAgent           bool   `json:"useAgent"`
	HostKeyFingerprint string `json:"hostKeyFingerprint"`
}

type loginRequest struct {
	ConnectionID string           `json:"connectionId"`
	Label        string           `json:"label"`
	ServerID     string           `json:"serverId"`
	Engine   string           `json:"engine"`
	Host     string           `json:"host"`
	Port     int              `json:"port"`
	Socket   string           `json:"socket"`
	Username string           `json:"username"`
	Password string           `json:"password"`
	Database        string           `json:"database"`
	CreateIfMissing bool             `json:"createIfMissing"`
	TLS             string           `json:"tls"`
	ReadOnly bool             `json:"readOnly"`
	SSH      *sshLoginRequest `json:"ssh"`
}

type authResponse struct {
	Connected bool          `json:"connected"`
	Session   *session.Meta `json:"session,omitempty"`
	CSRFToken string        `json:"csrfToken,omitempty"`
}

type testConnectionResponse struct {
	OK            bool   `json:"ok"`
	Engine        string `json:"engine"`
	ServerVersion string `json:"serverVersion"`
	LatencyMs     int64  `json:"latencyMs"`
}

type dialedConnection struct {
	connectionID string
	serverID     string
	connCfg      db.ConnectionConfig
	label        string
	conn         db.Conn
	version      string
}

func dialConnectionFromRequest(
	w http.ResponseWriter,
	r *http.Request,
	cfg *config.Config,
	sec secrets.Store,
	limiter *ipRateLimiter,
	timeout time.Duration,
) (dialedConnection, bool) {
	if cfg.Mode == config.ModeServer && limiter != nil {
		if !limiter.allow(clientIP(r), time.Now()) {
			writeJSONError(w, http.StatusTooManyRequests, "rate_limited", "too many login attempts, please try again shortly")
			return dialedConnection{}, false
		}
	}

	var req loginRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return dialedConnection{}, false
	}

	if cfg.Mode == config.ModeLocal && sec != nil && sec.Available() {
		if connID := strings.TrimSpace(req.ConnectionID); connID != "" {
			if req.Password == "" {
				if val, err := sec.Get(secrets.DBPasswordKey(connID)); err == nil {
					req.Password = val
				}
			}
			if req.SSH != nil && req.SSH.Enabled && req.SSH.Password == "" && req.SSH.Passphrase == "" && !req.SSH.UseAgent {
				if val, err := sec.Get(secrets.SSHSecretKey(connID)); err == nil {
					if strings.TrimSpace(req.SSH.PrivateKeyPath) != "" || strings.TrimSpace(req.SSH.PrivateKey) != "" {
						req.SSH.Passphrase = val
					} else {
						req.SSH.Password = val
					}
				}
			}
		}
	}

	connCfg, label, err := resolveConnectionConfig(cfg, req)
	if err != nil {
		status := http.StatusBadRequest
		code := "invalid_request"
		errMsg := err.Error()
		if strings.Contains(errMsg, "host is not in allowed_hosts") {
			status = http.StatusForbidden
			code = "forbidden_host"
		} else if strings.Contains(errMsg, "only allowed in local mode") {
			status = http.StatusForbidden
			code = "forbidden_local_feature"
		} else if strings.Contains(errMsg, "allowed_sqlite") || (strings.Contains(errMsg, "sqlite") && strings.Contains(errMsg, "server mode")) {
			status = http.StatusForbidden
			code = "forbidden_sqlite_path"
		}
		writeJSONError(w, status, code, errMsg)
		return dialedConnection{}, false
	}

	drv, err := db.Get(connCfg.Engine)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "unsupported_engine", err.Error())
		return dialedConnection{}, false
	}

	dialCtx, cancel := context.WithTimeout(r.Context(), timeout)
	defer cancel()

	conn, err := drv.Open(dialCtx, connCfg)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "connection_failed", err.Error())
		return dialedConnection{}, false
	}

	ver, err := conn.ServerVersion(dialCtx)
	if err != nil {
		ver = ""
	}
	return dialedConnection{
		connectionID: strings.TrimSpace(req.ConnectionID),
		serverID:     strings.TrimSpace(req.ServerID),
		connCfg:      connCfg,
		label:        label,
		conn:         conn,
		version:      ver,
	}, true
}

func handleLogin(cfg *config.Config, sessions *session.Manager, sec secrets.Store, limiter *ipRateLimiter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		dialed, ok := dialConnectionFromRequest(w, r, cfg, sec, limiter, 15*time.Second)
		if !ok {
			return
		}
		conn := dialed.conn
		connCfg := dialed.connCfg
		conn.SetPoolLimits(cfg.MaxOpenConns, cfg.MaxIdleConns)

		meta := session.Meta{
			ConnectionID:  dialed.connectionID,
			ServerID:      dialed.serverID,
			Label:         dialed.label,
			Engine:        conn.Capabilities().Engine,
			Host:          connCfg.Host,
			Port:          connCfg.Port,
			Socket:        connCfg.Socket,
			Username:      connCfg.Username,
			Database:      connCfg.Database,
			ReadOnly:      connCfg.ReadOnly,
			SSHEnabled:    connCfg.SSH != nil && connCfg.SSH.Enabled,
			Capabilities:  conn.Capabilities(),
			ServerVersion: dialed.version,
		}

		// Close any previous session cleanly before issuing a new one.
		if prev, hasPrev := sessionFromRequest(r, sessions); hasPrev {
			sessions.Delete(prev.ID)
		}

		sess, err := sessions.Create(meta, conn)
		if err != nil {
			_ = conn.Close()
			writeJSONError(w, http.StatusInternalServerError, "session_error", "failed to create session")
			return
		}

		setCookie(w, r, sessionCookieName, sess.ID)

		writeJSON(w, http.StatusOK, authResponse{
			Connected: true,
			Session:   &sess.Meta,
			CSRFToken: sess.CSRFToken,
		})
	}
}

func handleTestConnection(cfg *config.Config, sec secrets.Store, limiter *ipRateLimiter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		dialed, ok := dialConnectionFromRequest(w, r, cfg, sec, limiter, 15*time.Second)
		if !ok {
			return
		}
		engine := dialed.conn.Capabilities().Engine
		_ = dialed.conn.Close()

		writeJSON(w, http.StatusOK, testConnectionResponse{
			OK:            true,
			Engine:        engine,
			ServerVersion: dialed.version,
			LatencyMs:     time.Since(start).Milliseconds(),
		})
	}
}

func handleLogout(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if sess != nil {
			sessions.Delete(sess.ID)
		}
		clearCookie(w, r, sessionCookieName)
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

func handleMe(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, ok := sessionFromRequest(r, sessions)
		if !ok {
			writeJSON(w, http.StatusOK, authResponse{Connected: false})
			return
		}
		writeJSON(w, http.StatusOK, authResponse{
			Connected: true,
			Session:   &sess.Meta,
			CSRFToken: sess.CSRFToken,
		})
	}
}

func resolveConnectionConfig(cfg *config.Config, req loginRequest) (db.ConnectionConfig, string, error) {
	if cfg.Mode != config.ModeLocal && req.SSH != nil &&
		(strings.TrimSpace(req.SSH.PrivateKeyPath) != "" || req.SSH.UseAgent) {
		return db.ConnectionConfig{}, "", fmt.Errorf("SSH privateKeyPath and useAgent are only allowed in local mode")
	}

	if id := strings.TrimSpace(req.ServerID); id != "" {
		for _, srv := range cfg.Servers {
			if srv.ID == id {
				ro := cfg.ReadOnly || srv.ReadOnly || req.ReadOnly
				if strings.EqualFold(srv.Engine, db.EngineSQLite) {
					createMissing := (srv.CreateIfMissing || (cfg.Mode == config.ModeLocal && req.CreateIfMissing)) && !ro
					dbPath := strings.TrimSpace(srv.Database)
					if cfg.Mode == config.ModeServer {
						validated, vErr := cfg.ValidateSQLitePath(dbPath, createMissing)
						if vErr != nil {
							return db.ConnectionConfig{}, "", vErr
						}
						dbPath = validated
					}
					return db.ConnectionConfig{
						Engine:          db.EngineSQLite,
						Database:        dbPath,
						CreateIfMissing: createMissing,
						ReadOnly:        ro,
					}, srv.Name, nil
				}
				dbName := strings.TrimSpace(req.Database)
				if dbName == "" {
					dbName = srv.Database
				}
				port := srv.Port
				if port == 0 && srv.Socket == "" {
					port = defaultPortForEngine(srv.Engine)
				}
				var sshCfg *sshtunnel.Config
				if srv.SSH != nil || (req.SSH != nil && req.SSH.Enabled) {
					sshCfg = mergeSSHConfig(srv.SSH, req.SSH)
				}
				return db.ConnectionConfig{
					Engine:   srv.Engine,
					Host:     srv.Host,
					Port:     port,
					Socket:   srv.Socket,
					Username: strings.TrimSpace(req.Username),
					Password: req.Password,
					Database: dbName,
					TLS:      srv.TLS,
					ReadOnly: ro,
					SSH:      sshCfg,
				}, srv.Name, nil
			}
		}
		return db.ConnectionConfig{}, "", fmt.Errorf("unknown server preset %q", id)
	}

	engine := strings.ToLower(strings.TrimSpace(req.Engine))
	if engine == "" {
		engine = db.EngineMySQL
	}
	if engine == db.EngineSQLite {
		if cfg.Mode == config.ModeServer {
			return db.ConnectionConfig{}, "", fmt.Errorf("ad-hoc sqlite connections are not allowed in server mode; select a pre-configured sqlite preset")
		}
		ro := cfg.ReadOnly || req.ReadOnly
		createMissing := req.CreateIfMissing && !ro
		dbPath, vErr := cfg.ValidateSQLitePath(req.Database, createMissing)
		if vErr != nil {
			return db.ConnectionConfig{}, "", vErr
		}
		label := strings.TrimSpace(req.Label)
		if label == "" {
			if strings.EqualFold(dbPath, ":memory:") {
				label = "SQLite (:memory:)"
			} else {
				label = filepath.Base(dbPath)
			}
		}
		return db.ConnectionConfig{
			Engine:          db.EngineSQLite,
			Database:        dbPath,
			CreateIfMissing: createMissing,
			ReadOnly:        ro,
		}, label, nil
	}
	host := strings.TrimSpace(req.Host)
	socket := strings.TrimSpace(req.Socket)
	if host == "" && socket == "" {
		return db.ConnectionConfig{}, "", fmt.Errorf("host or socket is required")
	}

	var sshCfg *sshtunnel.Config
	if req.SSH != nil && req.SSH.Enabled {
		sshCfg = mergeSSHConfig(nil, req.SSH)
	}

	if cfg.Mode == config.ModeServer && len(cfg.AllowedHosts) > 0 {
		if sshCfg != nil {
			if sshCfg.Host == "" || !slices.Contains(cfg.AllowedHosts, sshCfg.Host) {
				return db.ConnectionConfig{}, "", fmt.Errorf("host is not in allowed_hosts")
			}
		} else if host == "" || !slices.Contains(cfg.AllowedHosts, host) {
			return db.ConnectionConfig{}, "", fmt.Errorf("host is not in allowed_hosts")
		}
	}

	defaultPort := defaultPortForEngine(engine)
	port := req.Port
	if port == 0 && socket == "" {
		port = defaultPort
	}

	label := strings.TrimSpace(req.Label)
	if label == "" {
		label = host
		if socket != "" {
			label = socket
		} else if port != defaultPort {
			label = fmt.Sprintf("%s:%d", host, port)
		}
		if sshCfg != nil {
			label += " (via SSH)"
		}
	}

	return db.ConnectionConfig{
		Engine:   engine,
		Host:     host,
		Port:     port,
		Socket:   socket,
		Username: strings.TrimSpace(req.Username),
		Password: req.Password,
		Database: strings.TrimSpace(req.Database),
		TLS:      strings.TrimSpace(req.TLS),
		ReadOnly: cfg.ReadOnly || req.ReadOnly,
		SSH:      sshCfg,
	}, label, nil
}

func mergeSSHConfig(preset *config.SSHPreset, req *sshLoginRequest) *sshtunnel.Config {
	out := &sshtunnel.Config{Enabled: true, Port: 22}
	if preset != nil {
		out.Host = strings.TrimSpace(preset.Host)
		if preset.Port > 0 {
			out.Port = preset.Port
		}
		out.User = strings.TrimSpace(preset.User)
		out.PrivateKeyPath = strings.TrimSpace(preset.PrivateKeyPath)
		out.UseAgent = preset.UseAgent
		out.HostKeyFingerprint = strings.TrimSpace(preset.HostKeyFingerprint)
	}
	if req != nil {
		if h := strings.TrimSpace(req.Host); h != "" {
			out.Host = h
		}
		if req.Port > 0 {
			out.Port = req.Port
		}
		if u := strings.TrimSpace(req.User); u != "" {
			out.User = u
		}
		if req.Password != "" {
			out.Password = req.Password
		}
		if req.PrivateKey != "" {
			out.PrivateKey = req.PrivateKey
		}
		if p := strings.TrimSpace(req.PrivateKeyPath); p != "" {
			out.PrivateKeyPath = p
		}
		if req.Passphrase != "" {
			out.Passphrase = req.Passphrase
		}
		if req.UseAgent {
			out.UseAgent = true
		}
		if fp := strings.TrimSpace(req.HostKeyFingerprint); fp != "" {
			out.HostKeyFingerprint = fp
		}
	}
	return out
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	if ct := strings.TrimSpace(r.Header.Get("Content-Type")); ct != "" {
		mediaType, _, err := mime.ParseMediaType(ct)
		if err != nil || mediaType != "application/json" {
			return fmt.Errorf("content-type must be application/json")
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

func defaultPortForEngine(engine string) int {
	switch strings.ToLower(strings.TrimSpace(engine)) {
	case db.EnginePostgres:
		return 5432
	case db.EngineSQLite:
		return 0
	default:
		return 3306
	}
}

func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
