package api

import (
	"context"
	"crypto/subtle"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"runtime/debug"
	"strings"
	"time"

	"bayan/internal/config"
	"bayan/internal/session"
)

const (
	sessionCookieName   = "bayan_session"
	sessionIDHeaderName = "X-Bayan-Session-ID"
	csrfHeaderName      = "X-Bayan-CSRF"
)

type contextKey string

const sessionContextKey contextKey = "bayan_session"

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Flush() {
	if flusher, ok := sr.ResponseWriter.(http.Flusher); ok {
		flusher.Flush()
	}
}

func (sr *statusRecorder) Unwrap() http.ResponseWriter {
	return sr.ResponseWriter
}

func recoverMiddleware(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				logger.Error("http panic recovered",
					"panic", rec,
					"path", r.URL.Path,
					"stack", string(debug.Stack()),
				)
				writeJSON(w, http.StatusInternalServerError, map[string]string{
					"error":   "internal_error",
					"message": "internal server error",
				})
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func loggingMiddleware(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		logger.Info("http request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}

func securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

// localHostGuard prevents DNS rebinding attacks when running in local mode by
// rejecting requests whose Host header does not resolve to localhost/loopback.
func localHostGuard(cfg *config.Config, next http.Handler) http.Handler {
	if cfg.Mode != config.ModeLocal {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error":   "forbidden_host",
				"message": "host header is not permitted in local mode",
			})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(hostHeader string) bool {
	if hostHeader == "" {
		return false
	}
	host := hostHeader
	if strings.Contains(host, ":") {
		if parsedHost, _, err := net.SplitHostPort(host); err == nil {
			host = parsedHost
		} else if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
			host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
		}
	}
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func sameOriginGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/dev-api/") {
			next.ServeHTTP(w, r)
			return
		}
		if isMutatingMethod(r.Method) {
			if sfs := strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")); sfs != "" &&
				!strings.EqualFold(sfs, "same-origin") &&
				!strings.EqualFold(sfs, "none") {
				writeJSONError(w, http.StatusForbidden, "forbidden_origin", "cross-origin requests are not permitted")
				return
			}
			if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
				parsed, err := url.Parse(origin)
				if err != nil || parsed.Host == "" || !strings.EqualFold(parsed.Host, r.Host) {
					writeJSONError(w, http.StatusForbidden, "forbidden_origin", "cross-origin requests are not permitted")
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

func sessionFromRequest(r *http.Request, sessions *session.Manager) (*session.Session, bool) {
	if sessions == nil {
		return nil, false
	}
	cookie, err := r.Cookie(sessionCookieName)
	if err != nil || cookie.Value == "" {
		return nil, false
	}
	return sessions.Get(cookie.Value)
}

func setCookie(w http.ResponseWriter, r *http.Request, name, value string) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   isHTTPS(r),
	})
}

func clearCookie(w http.ResponseWriter, r *http.Request, name string) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   isHTTPS(r),
	})
}

func requireSession(sessions *session.Manager, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess, ok := sessionFromRequest(r, sessions)
		if !ok {
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", "active database session required")
			return
		}

		if expected := strings.TrimSpace(r.Header.Get(sessionIDHeaderName)); expected != "" {
			if len(expected) != len(sess.PublicID) || subtle.ConstantTimeCompare([]byte(expected), []byte(sess.PublicID)) != 1 {
				writeJSONError(w, http.StatusConflict, "session_mismatch", "active database connection changed; please retry")
				return
			}
		}

		if isMutatingMethod(r.Method) {
			token := r.Header.Get(csrfHeaderName)
			if len(token) == 0 || subtle.ConstantTimeCompare([]byte(token), []byte(sess.CSRFToken)) != 1 {
				writeJSONError(w, http.StatusForbidden, "invalid_csrf", "missing or invalid CSRF token")
				return
			}
		}

		ctx := context.WithValue(r.Context(), sessionContextKey, sess)
		next(w, r.WithContext(ctx))
	}
}

func sessionFromContext(ctx context.Context) *session.Session {
	sess, _ := ctx.Value(sessionContextKey).(*session.Session)
	return sess
}

func requireWritable(w http.ResponseWriter, sess *session.Session) bool {
	if sess.Meta.ReadOnly {
		writeJSONError(w, http.StatusForbidden, "read_only", "operation not permitted in read-only mode")
		return false
	}
	return true
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}
