package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"bayan/internal/config"
	"bayan/internal/devapi"
)

type startDevAPIRequest struct {
	Database      string   `json:"database"`
	Schema        string   `json:"schema,omitempty"`
	Port          int      `json:"port,omitempty"`
	ReadOnly      *bool    `json:"readOnly,omitempty"`
	EnableREST    *bool    `json:"enableRest,omitempty"`
	EnableGraphQL *bool    `json:"enableGraphql,omitempty"`
	APIKey        string   `json:"apiKey,omitempty"`
	CORSOrigins   []string `json:"corsOrigins,omitempty"`
	Tables        []string `json:"tables,omitempty"`
}

func requireDevAPIEnabled(cfg *config.Config, w http.ResponseWriter) bool {
	if !cfg.DevAPIEnabled() {
		writeJSONError(w, http.StatusForbidden, "forbidden_local_feature", "dev API servers are only enabled in local mode unless enable_dev_api is true")
		return false
	}
	return true
}

func handleListDevAPIEndpoints(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		endpoints := mgr.List(sess.ID)
		writeJSON(w, http.StatusOK, map[string]any{
			"endpoints": endpoints,
		})
	}
}

func handleStartDevAPIEndpoint(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())

		var req startDevAPIRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		if cfg.Mode != config.ModeServer && req.Port != 0 && (req.Port < 1024 || req.Port > 65535) {
			writeJSONError(w, http.StatusBadRequest, "invalid_port", "port must be 0 (auto) or between 1024 and 65535")
			return
		}

		enableREST := true
		if req.EnableREST != nil {
			enableREST = *req.EnableREST
		}
		enableGraphQL := false
		if req.EnableGraphQL != nil {
			enableGraphQL = *req.EnableGraphQL
		}
		if !enableREST && !enableGraphQL {
			writeJSONError(w, http.StatusBadRequest, "invalid_config", "at least one protocol (enableRest or enableGraphql) must be enabled")
			return
		}

		readOnly := true
		if req.ReadOnly != nil {
			readOnly = *req.ReadOnly
		}
		if cfg.ReadOnly || sess.Meta.ReadOnly {
			readOnly = true
		}

		database := strings.TrimSpace(req.Database)
		if database == "" {
			database = sess.Meta.Database
		}

		startCtx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()

		devCfg := devapi.Config{
			Database:         database,
			Schema:           strings.TrimSpace(req.Schema),
			ReadOnly:         readOnly,
			APIKey:           req.APIKey,
			CORSOrigins:      req.CORSOrigins,
			Tables:           req.Tables,
			EnableREST:       enableREST,
			EnableGraphQL:    enableGraphQL,
			AllowNonLoopback: false,
		}
		if cfg.Mode == config.ModeServer {
			devCfg.MountedOnly = true
			devCfg.BaseURLPrefix = requestBaseURL(r) + "/dev-api"
		} else {
			devCfg.Addr = fmt.Sprintf("127.0.0.1:%d", req.Port)
		}

		info, err := mgr.Start(startCtx, sess.ID, sess.Conn, devCfg)
		if err != nil {
			if errors.Is(err, devapi.ErrInvalidConfig) {
				writeJSONError(w, http.StatusBadRequest, "invalid_config", err.Error())
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_start_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, info)
	}
}

type updateDevAPIRequest struct {
	ReadOnly       *bool     `json:"readOnly,omitempty"`
	EnableREST     *bool     `json:"enableRest,omitempty"`
	EnableGraphQL  *bool     `json:"enableGraphql,omitempty"`
	ActiveTables   *[]string `json:"activeTables,omitempty"`
	ReadOnlyTables *[]string `json:"readOnlyTables,omitempty"`
}

func handleUpdateDevAPIEndpoint(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		id := r.PathValue("id")

		var req updateDevAPIRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		upd := devapi.UpdateConfig{
			ReadOnly:       req.ReadOnly,
			EnableREST:     req.EnableREST,
			EnableGraphQL:  req.EnableGraphQL,
			ActiveTables:   req.ActiveTables,
			ReadOnlyTables: req.ReadOnlyTables,
		}
		// Never allow toggling to read-write if server config or DB session is read-only.
		if cfg.ReadOnly || sess.Meta.ReadOnly {
			ro := true
			upd.ReadOnly = &ro
		}

		info, err := mgr.Update(sess.ID, id, upd)
		if err != nil {
			if errors.Is(err, devapi.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			if errors.Is(err, devapi.ErrInvalidConfig) {
				writeJSONError(w, http.StatusBadRequest, "invalid_config", err.Error())
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_update_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, info)
	}
}

func handleListDevAPILogs(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		id := r.PathValue("id")

		limit := 100
		if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
			n, err := strconv.Atoi(raw)
			if err != nil || n < 1 {
				writeJSONError(w, http.StatusBadRequest, "invalid_limit", "limit must be a positive integer")
				return
			}
			if n > 200 {
				n = 200
			}
			limit = n
		}

		entries, err := mgr.Logs(sess.ID, id, limit)
		if err != nil {
			if errors.Is(err, devapi.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_logs_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"logs": entries})
	}
}

func handleClearDevAPILogs(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		id := r.PathValue("id")

		if err := mgr.ClearLogs(sess.ID, id); err != nil {
			if errors.Is(err, devapi.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_logs_clear_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"cleared": true})
	}
}

func handleRefreshDevAPIEndpoint(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		id := r.PathValue("id")

		refreshCtx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()

		info, err := mgr.Refresh(refreshCtx, sess.ID, id)
		if err != nil {
			if errors.Is(err, devapi.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_refresh_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, info)
	}
}

func handleStopDevAPIEndpoint(cfg *config.Config, mgr *devapi.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireDevAPIEnabled(cfg, w) {
			return
		}
		sess := sessionFromContext(r.Context())
		id := r.PathValue("id")

		stopCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()

		if err := mgr.Stop(stopCtx, sess.ID, id); err != nil {
			if errors.Is(err, devapi.ErrNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			writeJSONError(w, http.StatusInternalServerError, "dev_api_stop_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"stopped": true})
	}
}

func handleMountedDevAPI(cfg *config.Config, mgr *devapi.Manager) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !cfg.DevAPIEnabled() {
			writeJSONError(w, http.StatusNotFound, "not_found", "endpoint not found")
			return
		}
		trimmed := strings.TrimPrefix(r.URL.Path, "/dev-api/")
		id, restPath, hasSlash := strings.Cut(trimmed, "/")
		if id == "" {
			writeJSONError(w, http.StatusNotFound, "not_found", "endpoint not found")
			return
		}
		if !hasSlash && r.Method == http.MethodGet {
			if !mgr.Has(id) {
				writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
				return
			}
			http.Redirect(w, r, "/dev-api/"+id+"/", http.StatusTemporaryRedirect)
			return
		}

		cloned := r.Clone(r.Context())
		u := *r.URL
		u.Path = "/" + restPath
		if r.URL.RawPath != "" {
			rawTrimmed := strings.TrimPrefix(r.URL.RawPath, "/dev-api/")
			_, rawRest, _ := strings.Cut(rawTrimmed, "/")
			u.RawPath = "/" + rawRest
		}
		cloned.URL = &u

		if !mgr.ServeMounted(id, w, cloned) {
			writeJSONError(w, http.StatusNotFound, "not_found", "dev API endpoint not found")
		}
	})
}

func requestBaseURL(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	host := strings.TrimSpace(r.Host)
	if host == "" || strings.ContainsAny(host, " \t\r\n/@?#\\") {
		return ""
	}
	return scheme + "://" + host
}
