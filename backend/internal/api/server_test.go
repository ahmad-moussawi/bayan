package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"bayan/internal/config"
	_ "bayan/internal/db/mysql"
	_ "bayan/internal/db/sqlite"
	"bayan/internal/session"
	"bayan/internal/version"
)

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestAPIHealthAndConfig(t *testing.T) {
	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal
	cfg.Servers = []config.ServerPreset{
		{
			ID:     "dev-mysql",
			Name:   "Dev MySQL",
			Engine: "mysql",
			Host:   "127.0.0.1",
			Port:   3306,
		},
	}

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	t.Run("GET /api/v1/health", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
		req.Host = "127.0.0.1:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("missing X-Content-Type-Options header")
		}

		var body healthResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Status != "ok" {
			t.Errorf("status = %q, want ok", body.Status)
		}
		if body.Version != version.Version {
			t.Errorf("version = %q, want %q", body.Version, version.Version)
		}
		if body.Commit != version.Commit {
			t.Errorf("commit = %q, want %q", body.Commit, version.Commit)
		}
	})

	t.Run("GET /api/v1/config", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
		req.Host = "localhost:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		var body configResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Mode != config.ModeLocal {
			t.Errorf("mode = %q, want local", body.Mode)
		}
		if body.Version != version.Version {
			t.Errorf("version = %q, want %q", body.Version, version.Version)
		}
		if body.Commit != version.Commit {
			t.Errorf("commit = %q, want %q", body.Commit, version.Commit)
		}
		if body.BuildDate != version.BuildDate {
			t.Errorf("buildDate = %q, want %q", body.BuildDate, version.BuildDate)
		}
		if !slices.Contains(body.SupportedEngines, "mysql") || !slices.Contains(body.SupportedEngines, "mariadb") {
			t.Errorf("supportedEngines = %v, expected mysql and mariadb", body.SupportedEngines)
		}
		if len(body.Servers) != 1 || body.Servers[0].ID != "dev-mysql" {
			t.Errorf("servers = %+v, want dev-mysql preset", body.Servers)
		}
	})

	t.Run("unknown /api/v1 route returns JSON 404", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/unknown", nil)
		req.Host = "127.0.0.1:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404", rec.Code)
		}
		if !strings.Contains(rec.Header().Get("Content-Type"), "application/json") {
			t.Errorf("Content-Type = %q, want application/json", rec.Header().Get("Content-Type"))
		}
	})

	t.Run("SPA root returns HTML", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Host = "127.0.0.1:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "<html") {
			t.Errorf("expected HTML response on /")
		}
	})
}

func TestLocalHostGuard(t *testing.T) {
	localCfg := config.DefaultConfig()
	localCfg.Mode = config.ModeLocal
	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	localHandler := NewHandler(&localCfg, sessions, testLogger())

	for _, badHost := range []string{"evil.example", "192.168.1.50:8080", ""} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
		req.Host = badHost
		rec := httptest.NewRecorder()
		localHandler.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Errorf("local mode host %q: status = %d, want 403", badHost, rec.Code)
		}
	}

	for _, okHost := range []string{"localhost:8080", "127.0.0.1:8080", "[::1]:8080", "localhost"} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
		req.Host = okHost
		rec := httptest.NewRecorder()
		localHandler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Errorf("local mode host %q: status = %d, want 200", okHost, rec.Code)
		}
	}

	serverCfg := config.DefaultConfig()
	serverCfg.Mode = config.ModeServer
	serverHandler := NewHandler(&serverCfg, sessions, testLogger())

	req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	req.Host = "dbadmin.example.com"
	rec := httptest.NewRecorder()
	serverHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Errorf("server mode arbitrary host: status = %d, want 200", rec.Code)
	}
}

func TestSQLiteAuthPolicies(t *testing.T) {
	tmp := t.TempDir()
	allowedDir := filepath.Join(tmp, "sqlite")
	if err := os.MkdirAll(allowedDir, 0o755); err != nil {
		t.Fatal(err)
	}
	existingDB := filepath.Join(allowedDir, "app.sqlite")
	if err := os.WriteFile(existingDB, []byte{}, 0o600); err != nil {
		t.Fatal(err)
	}

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	// Server mode: reject ad-hoc SQLite, allow preset matching allowed_sqlite_dirs + pattern.
	srvCfg := config.DefaultConfig()
	srvCfg.Mode = config.ModeServer
	srvCfg.AllowedSQLiteDirs = []string{allowedDir}
	srvCfg.AllowedSQLitePatterns = []string{"*.sqlite"}
	srvCfg.Servers = []config.ServerPreset{
		{
			ID:       "preset-sqlite",
			Name:     "App SQLite",
			Engine:   "sqlite",
			Database: existingDB,
		},
	}
	srvHandler := NewHandler(&srvCfg, sessions, testLogger())

	adhocReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"engine":"sqlite","database":"`+existingDB+`","username":""}`))
	adhocReq.Host = "dbadmin.example.com"
	adhocReq.Header.Set("Content-Type", "application/json")
	adhocRec := httptest.NewRecorder()
	srvHandler.ServeHTTP(adhocRec, adhocReq)
	if adhocRec.Code != http.StatusForbidden {
		t.Fatalf("server mode ad-hoc sqlite status = %d, want 403 body=%s", adhocRec.Code, adhocRec.Body.String())
	}

	presetReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"serverId":"preset-sqlite","username":""}`))
	presetReq.Host = "dbadmin.example.com"
	presetReq.Header.Set("Content-Type", "application/json")
	presetRec := httptest.NewRecorder()
	srvHandler.ServeHTTP(presetRec, presetReq)
	if presetRec.Code != http.StatusOK {
		t.Fatalf("server mode preset sqlite status = %d, want 200 body=%s", presetRec.Code, presetRec.Body.String())
	}

	// Local mode: createIfMissing=false rejects non-existent file; createIfMissing=true creates and connects.
	localCfg := config.DefaultConfig()
	localCfg.Mode = config.ModeLocal
	localHandler := NewHandler(&localCfg, sessions, testLogger())

	newDB := filepath.Join(tmp, "created.sqlite")
	noCreateReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"engine":"sqlite","database":"`+newDB+`","username":"","createIfMissing":false}`))
	noCreateReq.Host = "127.0.0.1:8080"
	noCreateReq.Header.Set("Content-Type", "application/json")
	noCreateRec := httptest.NewRecorder()
	localHandler.ServeHTTP(noCreateRec, noCreateReq)
	if noCreateRec.Code == http.StatusOK {
		t.Fatalf("expected missing SQLite file with createIfMissing=false to fail")
	}

	createReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"engine":"sqlite","database":"`+newDB+`","username":"","createIfMissing":true}`))
	createReq.Host = "127.0.0.1:8080"
	createReq.Header.Set("Content-Type", "application/json")
	createRec := httptest.NewRecorder()
	localHandler.ServeHTTP(createRec, createReq)
	if createRec.Code != http.StatusOK {
		t.Fatalf("expected createIfMissing=true login to succeed, got %d body=%s", createRec.Code, createRec.Body.String())
	}
	if _, statErr := os.Stat(newDB); statErr != nil {
		t.Fatalf("expected created SQLite file on disk: %v", statErr)
	}
}
