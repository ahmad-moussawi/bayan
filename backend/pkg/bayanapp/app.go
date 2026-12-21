package bayanapp

import (
	"encoding/json"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"bayan/internal/api"
	"bayan/internal/config"
	_ "bayan/internal/db/mysql"
	_ "bayan/internal/db/postgres"
	_ "bayan/internal/db/sqlite"
	"bayan/internal/devapi"
	"bayan/internal/secrets"
	"bayan/internal/session"
	"bayan/internal/version"
	"bayan/internal/web"
)

const sessionCookieName = "bayan_session"

// DesktopHooks provides native OS file dialogs and external URL opening to the embedded Bayan backend.
type DesktopHooks struct {
	SaveFile         func(defaultFilename string) (string, error)
	OpenFile         func(title string) (string, error)
	OpenDatabaseFile func(title string) (string, error)
	OpenURL          func(targetURL string) error
}

// DesktopApp wraps the Bayan HTTP/SSE backend and embedded frontend for in-process desktop shells (e.g. Wails).
type DesktopApp struct {
	cfg      *config.Config
	sessions *session.Manager
	devAPIs  *devapi.Manager
	handler  http.Handler
}

// NewDesktop initializes Bayan in local mode with OS keychain storage and in-process desktop hooks.
func NewDesktop(configPath string, hooks DesktopHooks, logger *slog.Logger) (*DesktopApp, error) {
	if logger == nil {
		logger = slog.Default()
	}

	localMode := config.ModeLocal
	cfg, err := config.Load(configPath, config.Overrides{
		Mode: &localMode,
	})
	if err != nil {
		return nil, err
	}

	sessions := session.NewManager(cfg.SessionTTL, time.Minute)
	devAPIs := devapi.NewManager(logger)
	apiHooks := &api.DesktopHooks{
		SaveFile:         hooks.SaveFile,
		OpenFile:         hooks.OpenFile,
		OpenDatabaseFile: hooks.OpenDatabaseFile,
		OpenURL:          hooks.OpenURL,
	}

	inner := api.NewHandlerWithOptions(cfg, sessions, api.HandlerOptions{
		Secrets: secrets.NewDefaultStore(true),
		Desktop: apiHooks,
		DevAPI:  devAPIs,
	}, logger)

	return &DesktopApp{
		cfg:      cfg,
		sessions: sessions,
		devAPIs:  devAPIs,
		handler:  newDesktopSessionBridge(inner),
	}, nil
}

// Handler returns the root HTTP/SSE handler safe for Wails AssetServer routing.
func (a *DesktopApp) Handler() http.Handler {
	return a.handler
}

// FrontendFS returns the embedded Angular static assets filesystem.
func (a *DesktopApp) FrontendFS() fs.FS {
	return web.DistFS()
}

// Version returns the embedded Bayan version string.
func (a *DesktopApp) Version() string {
	return version.Version
}

// Commit returns the embedded Bayan git commit hash.
func (a *DesktopApp) Commit() string {
	return version.Commit
}

// Close shuts down active database sessions and dev API listeners cleanly.
func (a *DesktopApp) Close() {
	if a == nil {
		return
	}
	if a.devAPIs != nil {
		a.devAPIs.CloseAll()
	}
	if a.sessions != nil {
		a.sessions.CloseAll()
	}
}

type desktopSessionBridge struct {
	next          http.Handler
	mu            sync.RWMutex
	sessionCookie string
}

func newDesktopSessionBridge(next http.Handler) http.Handler {
	return &desktopSessionBridge{next: next}
}

func (b *desktopSessionBridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !isAllowedDesktopHost(r.Host) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusForbidden)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error":   "forbidden_host",
			"message": "host is not permitted in desktop mode",
		})
		return
	}

	cloned := r.Clone(r.Context())
	cloned.Host = "127.0.0.1"

	if origin := strings.TrimSpace(cloned.Header.Get("Origin")); origin != "" {
		if strings.EqualFold(origin, "null") {
			cloned.Header.Set("Origin", "http://127.0.0.1")
		} else if parsed, err := url.Parse(origin); err == nil && isAllowedDesktopOrigin(parsed) {
			cloned.Header.Set("Origin", "http://127.0.0.1")
		}
	}

	if _, err := cloned.Cookie(sessionCookieName); err != nil {
		b.mu.RLock()
		token := b.sessionCookie
		b.mu.RUnlock()
		if token != "" {
			cloned.AddCookie(&http.Cookie{Name: sessionCookieName, Value: token})
		}
	}

	cw := &cookieCaptureWriter{
		ResponseWriter: w,
		bridge:         b,
	}
	b.next.ServeHTTP(cw, cloned)
}

func (b *desktopSessionBridge) updateSessionCookie(headers http.Header) {
	vals := headers.Values("Set-Cookie")
	if len(vals) == 0 {
		return
	}
	resp := &http.Response{Header: http.Header{"Set-Cookie": vals}}
	for _, c := range resp.Cookies() {
		if c.Name != sessionCookieName {
			continue
		}
		b.mu.Lock()
		if c.MaxAge < 0 || c.Value == "" {
			b.sessionCookie = ""
		} else {
			b.sessionCookie = c.Value
		}
		b.mu.Unlock()
	}
}

type cookieCaptureWriter struct {
	http.ResponseWriter
	bridge   *desktopSessionBridge
	captured bool
}

func (cw *cookieCaptureWriter) captureOnce() {
	if cw.captured {
		return
	}
	cw.captured = true
	cw.bridge.updateSessionCookie(cw.Header())
}

func (cw *cookieCaptureWriter) WriteHeader(code int) {
	cw.captureOnce()
	cw.ResponseWriter.WriteHeader(code)
}

func (cw *cookieCaptureWriter) Write(p []byte) (int, error) {
	cw.captureOnce()
	return cw.ResponseWriter.Write(p)
}

func (cw *cookieCaptureWriter) Flush() {
	cw.captureOnce()
	if fl, ok := cw.ResponseWriter.(http.Flusher); ok {
		fl.Flush()
	}
}

func (cw *cookieCaptureWriter) Unwrap() http.ResponseWriter {
	return cw.ResponseWriter
}

func isAllowedDesktopHostName(host string) bool {
	return host == "wails" ||
		host == "wails.localhost" ||
		host == "localhost" ||
		host == "127.0.0.1" ||
		host == "::1"
}

func isAllowedDesktopHost(hostHeader string) bool {
	if strings.TrimSpace(hostHeader) == "" {
		// In-process WebView requests may omit Host.
		return true
	}
	return isAllowedDesktopHostName(extractHostname(hostHeader))
}

func isAllowedDesktopOrigin(parsed *url.URL) bool {
	if parsed == nil {
		return false
	}
	scheme := strings.ToLower(strings.TrimSpace(parsed.Scheme))
	if scheme != "wails" && scheme != "http" && scheme != "https" {
		return false
	}
	return isAllowedDesktopHostName(extractHostname(parsed.Host))
}

func extractHostname(hostHeader string) string {
	host := strings.TrimSpace(hostHeader)
	if parsedHost, _, err := net.SplitHostPort(host); err == nil {
		host = parsedHost
	} else if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
		host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	}
	return strings.ToLower(strings.TrimSpace(host))
}
