package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bayan/internal/config"
	"bayan/internal/db"
	_ "bayan/internal/db/sqlite"
	"bayan/internal/devapi"
	"bayan/internal/secrets"
	"bayan/internal/session"
)

func createSQLiteTestSession(t *testing.T, readOnly bool) (string, *session.Manager, *devapi.Manager, http.Handler, *http.Cookie, string) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "api_dev.sqlite")
	drv, err := db.Get(db.EngineSQLite)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := drv.Open(context.Background(), db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        dbPath,
		CreateIfMissing: true,
		ReadOnly:        false,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL); INSERT INTO items(name) VALUES ('widget');`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal
	sessions := session.NewManager(time.Minute, time.Minute)
	devAPIs := devapi.NewManager(testLogger())
	t.Cleanup(func() {
		devAPIs.CloseAll()
		sessions.CloseAll()
	})
	h := NewHandlerWithOptions(&cfg, sessions, HandlerOptions{
		Secrets: secrets.DisabledStore{},
		DevAPI:  devAPIs,
	}, testLogger())

	loginBody, _ := json.Marshal(map[string]any{
		"engine":   "sqlite",
		"database": dbPath,
		"readOnly": readOnly,
	})
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewReader(loginBody))
	loginReq.Host = "127.0.0.1:8080"
	loginReq.Header.Set("Content-Type", "application/json")
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	var authRes authResponse
	if err := json.Unmarshal(loginRec.Body.Bytes(), &authRes); err != nil {
		t.Fatal(err)
	}
	var sessCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessCookie = c
			break
		}
	}
	if sessCookie == nil {
		t.Fatal("missing session cookie")
	}
	return dbPath, sessions, devAPIs, h, sessCookie, authRes.CSRFToken
}

func doAPIReq(h http.Handler, method, path string, cookie *http.Cookie, csrf string, body any) *httptest.ResponseRecorder {
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, r)
	req.Host = "127.0.0.1:8080"
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if csrf != "" {
		req.Header.Set(csrfHeaderName, csrf)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestConfigReportsDevAPIEnabled(t *testing.T) {
	t.Run("local mode enabled", func(t *testing.T) {
		cfg := config.DefaultConfig()
		cfg.Mode = config.ModeLocal
		sessions := session.NewManager(time.Minute, time.Minute)
		defer sessions.CloseAll()
		h := NewHandler(&cfg, sessions, testLogger())

		rec := doAPIReq(h, http.MethodGet, "/api/v1/config", nil, "", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d", rec.Code)
		}
		var body configResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if !body.DevAPIEnabled {
			t.Error("expected devApiEnabled=true in local mode")
		}
	})

	t.Run("server mode disabled by default returns 403", func(t *testing.T) {
		cfg := config.DefaultConfig()
		cfg.Mode = config.ModeServer
		sessions := session.NewManager(time.Minute, time.Minute)
		defer sessions.CloseAll()
		h := NewHandler(&cfg, sessions, testLogger())

		rec := doAPIReq(h, http.MethodGet, "/api/v1/config", nil, "", nil)
		var body configResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.DevAPIEnabled {
			t.Error("expected devApiEnabled=false in server mode by default")
		}

		// Create a fake session directly to verify 403 guard.
		drv, _ := db.Get(db.EngineSQLite)
		conn, _ := drv.Open(context.Background(), db.ConnectionConfig{Engine: db.EngineSQLite, Database: ":memory:"})
		sess, err := sessions.Create(session.Meta{Engine: "sqlite", Database: "main"}, conn)
		if err != nil {
			t.Fatal(err)
		}
		cookie := &http.Cookie{Name: sessionCookieName, Value: sess.ID}
		listRec := doAPIReq(h, http.MethodGet, "/api/v1/dev-api/endpoints", cookie, sess.CSRFToken, nil)
		if listRec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 in server mode without enable_dev_api, got %d: %s", listRec.Code, listRec.Body.String())
		}
	})
}

func TestDevAPIManagementLifecycle(t *testing.T) {
	_, _, _, h, cookie, csrf := createSQLiteTestSession(t, false)

	// Start endpoint
	startRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints", cookie, csrf, map[string]any{
		"database": "main",
		"port":     0,
		"readOnly": false,
	})
	if startRec.Code != http.StatusCreated {
		t.Fatalf("POST start failed: %d %s", startRec.Code, startRec.Body.String())
	}
	var ep devapi.EndpointInfo
	if err := json.Unmarshal(startRec.Body.Bytes(), &ep); err != nil {
		t.Fatal(err)
	}
	if ep.ID == "" || ep.RestBaseURL == "" {
		t.Fatalf("unexpected endpoint info: %+v", ep)
	}

	// Hit live REST endpoint
	resp, err := http.Get(ep.RestBaseURL + "/items")
	if err != nil {
		t.Fatalf("GET live /rest/items: %v", err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"widget"`) {
		t.Fatalf("unexpected live response: %d %s", resp.StatusCode, raw)
	}

	// List
	listRec := doAPIReq(h, http.MethodGet, "/api/v1/dev-api/endpoints", cookie, csrf, nil)
	if listRec.Code != http.StatusOK || !strings.Contains(listRec.Body.String(), ep.ID) {
		t.Fatalf("GET list failed: %d %s", listRec.Code, listRec.Body.String())
	}

	// Refresh
	refreshRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints/"+ep.ID+"/refresh", cookie, csrf, nil)
	if refreshRec.Code != http.StatusOK {
		t.Fatalf("POST refresh failed: %d %s", refreshRec.Code, refreshRec.Body.String())
	}

	// Logout should stop the running listener
	logoutRec := doAPIReq(h, http.MethodPost, "/api/v1/auth/logout", cookie, csrf, nil)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("POST logout failed: %d %s", logoutRec.Code, logoutRec.Body.String())
	}
	client := &http.Client{Timeout: 300 * time.Millisecond}
	if _, err := client.Get(ep.BaseURL + "/health"); err == nil {
		t.Fatal("expected logout to stop dev API listener")
	}
}

func TestDevAPIReadOnlySessionForcesReadOnly(t *testing.T) {
	_, _, _, h, cookie, csrf := createSQLiteTestSession(t, true)
	startRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints", cookie, csrf, map[string]any{
		"database": "main",
		"port":     0,
		"readOnly": false,
	})
	if startRec.Code != http.StatusCreated {
		t.Fatalf("POST start failed: %d %s", startRec.Code, startRec.Body.String())
	}
	var ep devapi.EndpointInfo
	if err := json.Unmarshal(startRec.Body.Bytes(), &ep); err != nil {
		t.Fatal(err)
	}
	if !ep.ReadOnly {
		t.Fatal("expected read-only session to force endpoint ReadOnly=true")
	}
}

func TestDevAPIServerModeMountedEndpoints(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "mounted.sqlite")
	drv, err := db.Get(db.EngineSQLite)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := drv.Open(context.Background(), db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        dbPath,
		CreateIfMissing: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL); INSERT INTO items(name) VALUES ('mounted-one');`,
	}, nil); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeServer
	cfg.EnableDevAPI = true
	sessions := session.NewManager(time.Minute, time.Minute)
	devAPIs := devapi.NewManager(testLogger())
	t.Cleanup(func() {
		devAPIs.CloseAll()
		sessions.CloseAll()
	})
	h := NewHandlerWithOptions(&cfg, sessions, HandlerOptions{
		Secrets: secrets.DisabledStore{},
		DevAPI:  devAPIs,
	}, testLogger())

	sess, err := sessions.Create(session.Meta{Engine: "sqlite", Database: "main", ReadOnly: false}, conn)
	if err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: sessionCookieName, Value: sess.ID}

	startBody, _ := json.Marshal(map[string]any{
		"database": "main",
		"readOnly": false,
	})
	startReq := httptest.NewRequest(http.MethodPost, "/api/v1/dev-api/endpoints", bytes.NewReader(startBody))
	startReq.Host = "bayan.example.com"
	startReq.AddCookie(cookie)
	startReq.Header.Set(csrfHeaderName, sess.CSRFToken)
	startReq.Header.Set("Content-Type", "application/json")
	startRec := httptest.NewRecorder()
	h.ServeHTTP(startRec, startReq)
	if startRec.Code != http.StatusCreated {
		t.Fatalf("POST start failed: %d %s", startRec.Code, startRec.Body.String())
	}

	var ep devapi.EndpointInfo
	if err := json.Unmarshal(startRec.Body.Bytes(), &ep); err != nil {
		t.Fatal(err)
	}
	wantBase := "http://bayan.example.com/dev-api/" + ep.ID
	if !ep.Mounted || ep.BaseURL != wantBase {
		t.Fatalf("unexpected mounted endpoint: %+v (want baseUrl %q)", ep, wantBase)
	}

	// GET /dev-api/{id}/rest/items
	getReq := httptest.NewRequest(http.MethodGet, "/dev-api/"+ep.ID+"/rest/items", nil)
	getReq.Host = "bayan.example.com"
	getRec := httptest.NewRecorder()
	h.ServeHTTP(getRec, getReq)
	if getRec.Code != http.StatusOK || !strings.Contains(getRec.Body.String(), `"mounted-one"`) {
		t.Fatalf("GET mounted items failed: %d %s", getRec.Code, getRec.Body.String())
	}

	// GET /dev-api/{id}/openapi.json & /docs
	oaRec := httptest.NewRecorder()
	h.ServeHTTP(oaRec, httptest.NewRequest(http.MethodGet, "/dev-api/"+ep.ID+"/openapi.json", nil))
	if oaRec.Code != http.StatusOK || !strings.Contains(oaRec.Body.String(), wantBase) {
		t.Fatalf("GET mounted openapi failed: %d %s", oaRec.Code, oaRec.Body.String())
	}
	docsRec := httptest.NewRecorder()
	h.ServeHTTP(docsRec, httptest.NewRequest(http.MethodGet, "/dev-api/"+ep.ID+"/docs", nil))
	if docsRec.Code != http.StatusOK || !strings.Contains(docsRec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("GET mounted docs failed: %d", docsRec.Code)
	}

	// Cross-origin POST must bypass sameOriginGuard and return CORS headers + 201 Created
	postReq := httptest.NewRequest(http.MethodPost, "/dev-api/"+ep.ID+"/rest/items", strings.NewReader(`{"name":"from-browser"}`))
	postReq.Host = "bayan.example.com"
	postReq.Header.Set("Origin", "http://localhost:3000")
	postReq.Header.Set("Sec-Fetch-Site", "cross-site")
	postReq.Header.Set("Content-Type", "application/json")
	postRec := httptest.NewRecorder()
	h.ServeHTTP(postRec, postReq)
	if postRec.Code != http.StatusCreated || !strings.Contains(postRec.Body.String(), `"from-browser"`) {
		t.Fatalf("cross-origin POST mounted item failed: %d %s", postRec.Code, postRec.Body.String())
	}
	if postRec.Header().Get("Access-Control-Allow-Origin") == "" {
		t.Fatal("expected CORS Access-Control-Allow-Origin header on mounted POST")
	}

	// Logout immediately unmounts endpoint -> 404
	logoutRec := doAPIReq(h, http.MethodPost, "/api/v1/auth/logout", cookie, sess.CSRFToken, nil)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("logout failed: %d", logoutRec.Code)
	}
	afterRec := httptest.NewRecorder()
	h.ServeHTTP(afterRec, httptest.NewRequest(http.MethodGet, "/dev-api/"+ep.ID+"/rest/items", nil))
	if afterRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after logout, got %d", afterRec.Code)
	}

	// Non-existent mounted ID without trailing slash returns 404 (not 307 redirect)
	missRec := httptest.NewRecorder()
	h.ServeHTTP(missRec, httptest.NewRequest(http.MethodGet, "/dev-api/does-not-exist", nil))
	if missRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for nonexistent bare /dev-api/id, got %d", missRec.Code)
	}

	// Spoofed X-Forwarded-Host must NOT poison BaseURL
	conn2, err := drv.Open(context.Background(), db.ConnectionConfig{
		Engine:   db.EngineSQLite,
		Database: dbPath,
		ReadOnly: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	sess2, err := sessions.Create(session.Meta{Engine: "sqlite", Database: "main", ReadOnly: true}, conn2)
	if err != nil {
		t.Fatal(err)
	}
	spoofReq := httptest.NewRequest(http.MethodPost, "/api/v1/dev-api/endpoints", strings.NewReader(`{"database":"main"}`))
	spoofReq.Host = "real.example.com"
	spoofReq.Header.Set("X-Forwarded-Host", "evil.example.com")
	spoofReq.Header.Set("X-Forwarded-Proto", "https")
	spoofReq.AddCookie(&http.Cookie{Name: sessionCookieName, Value: sess2.ID})
	spoofReq.Header.Set(csrfHeaderName, sess2.CSRFToken)
	spoofReq.Header.Set("Content-Type", "application/json")
	spoofRec := httptest.NewRecorder()
	h.ServeHTTP(spoofRec, spoofReq)
	if spoofRec.Code != http.StatusCreated {
		t.Fatalf("POST spoof start failed: %d %s", spoofRec.Code, spoofRec.Body.String())
	}
	var ep2 devapi.EndpointInfo
	if err := json.Unmarshal(spoofRec.Body.Bytes(), &ep2); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(ep2.BaseURL, "http://real.example.com/dev-api/") {
		t.Fatalf("expected BaseURL to ignore untrusted X-Forwarded-*, got %q", ep2.BaseURL)
	}
}

func TestDevAPIGraphQLLocalAndMounted(t *testing.T) {
	_, _, _, h, cookie, csrf := createSQLiteTestSession(t, false)

	// Reject both protocols disabled
	badRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints", cookie, csrf, map[string]any{
		"database":      "main",
		"enableRest":    false,
		"enableGraphql": false,
	})
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when both protocols false, got %d %s", badRec.Code, badRec.Body.String())
	}

	// Start local GraphQL + REST endpoint
	startRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints", cookie, csrf, map[string]any{
		"database":      "main",
		"enableRest":    true,
		"enableGraphql": true,
		"readOnly":      false,
	})
	if startRec.Code != http.StatusCreated {
		t.Fatalf("start failed: %d %s", startRec.Code, startRec.Body.String())
	}
	var ep devapi.EndpointInfo
	if err := json.Unmarshal(startRec.Body.Bytes(), &ep); err != nil {
		t.Fatal(err)
	}
	if !ep.EnableREST || !ep.EnableGraphQL || ep.GraphQLURL == "" || ep.GraphQLSDLURL == "" {
		t.Fatalf("expected both REST and GraphQL URLs, got %+v", ep)
	}

	body, _ := json.Marshal(map[string]any{"query": `{ items { id name } }`})
	resp, err := http.Post(ep.GraphQLURL, "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"widget"`) {
		t.Fatalf("unexpected local GraphQL response: %d %s", resp.StatusCode, raw)
	}
}

func TestDevAPIGraphQLMountedServerMode(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "gql_mounted.sqlite")
	drv, _ := db.Get(db.EngineSQLite)
	conn, err := drv.Open(context.Background(), db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        dbPath,
		CreateIfMissing: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL); INSERT INTO notes VALUES (1, 'hello');`,
	}, nil); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeServer
	cfg.EnableDevAPI = true
	sessions := session.NewManager(time.Minute, time.Minute)
	devAPIs := devapi.NewManager(testLogger())
	t.Cleanup(func() {
		devAPIs.CloseAll()
		sessions.CloseAll()
	})
	h := NewHandlerWithOptions(&cfg, sessions, HandlerOptions{DevAPI: devAPIs}, testLogger())

	sess, err := sessions.Create(session.Meta{Engine: "sqlite", Database: "main", ReadOnly: true}, conn)
	if err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: sessionCookieName, Value: sess.ID}

	startRec := doAPIReq(h, http.MethodPost, "/api/v1/dev-api/endpoints", cookie, sess.CSRFToken, map[string]any{
		"database":      "main",
		"enableRest":    false,
		"enableGraphql": true,
	})
	if startRec.Code != http.StatusCreated {
		t.Fatalf("start mounted GraphQL failed: %d %s", startRec.Code, startRec.Body.String())
	}
	var ep devapi.EndpointInfo
	if err := json.Unmarshal(startRec.Body.Bytes(), &ep); err != nil {
		t.Fatal(err)
	}
	if !ep.Mounted || !ep.EnableGraphQL || ep.EnableREST {
		t.Fatalf("unexpected mounted GraphQL endpoint info: %+v", ep)
	}

	req := httptest.NewRequest(http.MethodPost, "/dev-api/"+ep.ID+"/graphql", strings.NewReader(`{"query":"{ notes { id body } }"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"hello"`) {
		t.Fatalf("mounted GraphQL query failed: %d %s", rec.Code, rec.Body.String())
	}

	pgReq := httptest.NewRequest(http.MethodGet, "/dev-api/"+ep.ID+"/graphql", nil)
	pgRec := httptest.NewRecorder()
	h.ServeHTTP(pgRec, pgReq)
	if pgRec.Code != http.StatusOK || !strings.Contains(pgRec.Body.String(), "Bayan Dev GraphQL Playground") {
		t.Fatalf("mounted GraphQL playground failed: %d", pgRec.Code)
	}

	// PATCH endpoint: deactivate notes table, verify RO session cannot escalate to RW
	rwFalse := false
	patchRec := doAPIReq(h, http.MethodPatch, "/api/v1/dev-api/endpoints/"+ep.ID, cookie, sess.CSRFToken, map[string]any{
		"readOnly":     rwFalse,
		"activeTables": []string{},
	})
	if patchRec.Code != http.StatusOK {
		t.Fatalf("PATCH endpoint failed: %d %s", patchRec.Code, patchRec.Body.String())
	}
	var updated devapi.EndpointInfo
	if err := json.Unmarshal(patchRec.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	if !updated.ReadOnly {
		t.Fatal("expected RO session to prevent escalating endpoint to read-write")
	}
	if len(updated.Tables) != 0 || len(updated.AllTables) != 1 {
		t.Fatalf("expected 0 active / 1 total tables, got active=%d all=%d", len(updated.Tables), len(updated.AllTables))
	}

	// GET & DELETE logs
	logsRec := doAPIReq(h, http.MethodGet, "/api/v1/dev-api/endpoints/"+ep.ID+"/logs?limit=10", cookie, sess.CSRFToken, nil)
	if logsRec.Code != http.StatusOK || !strings.Contains(logsRec.Body.String(), `"graphql"`) {
		t.Fatalf("GET logs failed: %d %s", logsRec.Code, logsRec.Body.String())
	}
	clearRec := doAPIReq(h, http.MethodDelete, "/api/v1/dev-api/endpoints/"+ep.ID+"/logs", cookie, sess.CSRFToken, nil)
	if clearRec.Code != http.StatusOK {
		t.Fatalf("DELETE logs failed: %d %s", clearRec.Code, clearRec.Body.String())
	}
	afterRec := doAPIReq(h, http.MethodGet, "/api/v1/dev-api/endpoints/"+ep.ID+"/logs", cookie, sess.CSRFToken, nil)
	if afterRec.Code != http.StatusOK || !strings.Contains(afterRec.Body.String(), `"logs":[]`) {
		t.Fatalf("expected empty logs after clear, got %d %s", afterRec.Code, afterRec.Body.String())
	}
}
