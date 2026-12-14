package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"woodb/internal/config"
	"woodb/internal/db"
	sshtunnel "woodb/internal/db/ssh"
	"woodb/internal/session"
)

type sshLoginRequest struct {
	Enabled            bool   `json:"enabled"`
	Host               string `json:"host"`
	Port               int    `json:"port"`
	User               string `json:"user"`
	Password           string `json:"password"`
	PrivateKey         string `json:"privateKey"`
	Passphrase         string `json:"passphrase"`
	HostKeyFingerprint string `json:"hostKeyFingerprint"`
}

type loginRequest struct {
	ServerID string           `json:"serverId"`
	Engine   string           `json:"engine"`
	Host     string           `json:"host"`
	Port     int              `json:"port"`
	Socket   string           `json:"socket"`
	Username string           `json:"username"`
	Password string           `json:"password"`
	Database string           `json:"database"`
	TLS      string           `json:"tls"`
	ReadOnly bool             `json:"readOnly"`
	SSH      *sshLoginRequest `json:"ssh"`
}

type authResponse struct {
	Connected bool          `json:"connected"`
	Session   *session.Meta `json:"session,omitempty"`
	CSRFToken string        `json:"csrfToken,omitempty"`
}

func handleLogin(cfg *config.Config, sessions *session.Manager, limiter *ipRateLimiter) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if cfg.Mode == config.ModeServer && limiter != nil {
			if !limiter.allow(clientIP(r), time.Now()) {
				writeJSONError(w, http.StatusTooManyRequests, "rate_limited", "too many login attempts, please try again shortly")
				return
			}
		}

		var req loginRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		connCfg, label, err := resolveConnectionConfig(cfg, req)
		if err != nil {
			status := http.StatusBadRequest
			code := "invalid_request"
			if strings.Contains(err.Error(), "host is not in allowed_hosts") {
				status = http.StatusForbidden
				code = "forbidden_host"
			}
			writeJSONError(w, status, code, err.Error())
			return
		}

		drv, err := db.Get(connCfg.Engine)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "unsupported_engine", err.Error())
			return
		}

		dialCtx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()

		conn, err := drv.Open(dialCtx, connCfg)
		if err != nil {
			writeJSONError(w, http.StatusBadGateway, "connection_failed", err.Error())
			return
		}
		conn.SetPoolLimits(cfg.MaxOpenConns, cfg.MaxIdleConns)

		ver, err := conn.ServerVersion(dialCtx)
		if err != nil {
			ver = ""
		}

		meta := session.Meta{
			Label:         label,
			Engine:        conn.Capabilities().Engine,
			Host:          connCfg.Host,
			Port:          connCfg.Port,
			Socket:        connCfg.Socket,
			Username:      connCfg.Username,
			Database:      connCfg.Database,
			ReadOnly:      connCfg.ReadOnly,
			Capabilities:  conn.Capabilities(),
			ServerVersion: ver,
		}

		// Close any previous session cookie cleanly before issuing a new one.
		if prev, ok := sessionFromRequest(r, sessions); ok {
			sessions.Delete(prev.ID)
		}

		sess, err := sessions.Create(meta, conn)
		if err != nil {
			_ = conn.Close()
			writeJSONError(w, http.StatusInternalServerError, "session_error", "failed to create session")
			return
		}

		http.SetCookie(w, &http.Cookie{
			Name:     sessionCookieName,
			Value:    sess.ID,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			Secure:   isHTTPS(r),
		})

		writeJSON(w, http.StatusOK, authResponse{
			Connected: true,
			Session:   &sess.Meta,
			CSRFToken: sess.CSRFToken,
		})
	}
}

func handleLogout(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if sess != nil {
			sessions.Delete(sess.ID)
		}
		http.SetCookie(w, &http.Cookie{
			Name:     sessionCookieName,
			Value:    "",
			Path:     "/",
			MaxAge:   -1,
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			Secure:   isHTTPS(r),
		})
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
	if id := strings.TrimSpace(req.ServerID); id != "" {
		for _, srv := range cfg.Servers {
			if srv.ID == id {
				dbName := strings.TrimSpace(req.Database)
				if dbName == "" {
					dbName = srv.Database
				}
				port := srv.Port
				if port == 0 && srv.Socket == "" {
					port = 3306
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
					ReadOnly: cfg.ReadOnly || srv.ReadOnly || req.ReadOnly,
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

	port := req.Port
	if port == 0 && socket == "" {
		port = 3306
	}

	label := host
	if socket != "" {
		label = socket
	} else if port != 3306 {
		label = fmt.Sprintf("%s:%d", host, port)
	}
	if sshCfg != nil {
		label += " (via SSH)"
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
		if req.Passphrase != "" {
			out.Passphrase = req.Passphrase
		}
		if fp := strings.TrimSpace(req.HostKeyFingerprint); fp != "" {
			out.HostKeyFingerprint = fp
		}
	}
	return out
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	return nil
}

func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	return strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}
