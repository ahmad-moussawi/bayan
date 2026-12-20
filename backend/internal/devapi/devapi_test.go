package devapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bayan/internal/db"
	_ "bayan/internal/db/sqlite"
)

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func openSeededSQLite(t *testing.T, readOnly bool) (db.Conn, string) {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "dev.sqlite")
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
	seed := `
	CREATE TABLE users (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		email TEXT NOT NULL UNIQUE,
		age INTEGER NOT NULL,
		bio TEXT
	);
	INSERT INTO users (name, email, age, bio) VALUES
		('Alice', 'alice@example.com', 30, 'Go dev'),
		('Bob', 'bob@example.com', 22, NULL),
		('Charlie', 'charlie@example.com', 19, 'Student');

	CREATE TABLE memberships (
		org_id INTEGER NOT NULL,
		user_id INTEGER NOT NULL,
		role TEXT NOT NULL,
		PRIMARY KEY (org_id, user_id),
		FOREIGN KEY (user_id) REFERENCES users(id)
	);
	INSERT INTO memberships (org_id, user_id, role) VALUES
		(10, 1, 'admin'),
		(10, 2, 'member');

	CREATE VIEW adult_users AS
		SELECT id, name, age FROM users WHERE age >= 21;
	`
	if _, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      seed,
	}, nil); err != nil {
		t.Fatalf("seed db: %v", err)
	}

	if readOnly {
		_ = conn.Close()
		conn, err = drv.Open(context.Background(), db.ConnectionConfig{
			Engine:   db.EngineSQLite,
			Database: dbPath,
			ReadOnly: true,
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn, dbPath
}

func doReq(t *testing.T, method, url string, body any, headers map[string]string) (*http.Response, []byte) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, r)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return resp, raw
}

func TestDevAPIRESTCRUDFilteringAndDocs(t *testing.T) {
	ctx := context.Background()
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	t.Cleanup(mgr.CloseAll)

	info, err := mgr.Start(ctx, "sess-1", conn, Config{
		Database:   "main",
		Addr:       "127.0.0.1:0",
		ReadOnly:   false,
		EnableREST: true,
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	if len(info.Tables) != 3 {
		t.Fatalf("expected 3 tables/views, got %d: %+v", len(info.Tables), info.Tables)
	}

	// Discovery & health
	resp, raw := doReq(t, http.MethodGet, info.BaseURL+"/", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), "Bayan Dev REST API") {
		t.Fatalf("GET / failed: status=%d body=%s", resp.StatusCode, raw)
	}
	resp, raw = doReq(t, http.MethodGet, info.BaseURL+"/health", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"status":"ok"`) {
		t.Fatalf("GET /health failed: status=%d body=%s", resp.StatusCode, raw)
	}
	resp, raw = doReq(t, http.MethodGet, info.BaseURL+"/rest", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"users"`) {
		t.Fatalf("GET /rest failed: status=%d body=%s", resp.StatusCode, raw)
	}

	// OpenAPI & offline docs
	resp, raw = doReq(t, http.MethodGet, info.OpenAPIURL, nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /openapi.json status=%d body=%s", resp.StatusCode, raw)
	}
	var spec map[string]any
	if err := json.Unmarshal(raw, &spec); err != nil {
		t.Fatal(err)
	}
	if spec["openapi"] != "3.1.0" {
		t.Fatalf("openapi version = %v, want 3.1.0", spec["openapi"])
	}
	resp, raw = doReq(t, http.MethodGet, info.DocsURL, nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(resp.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("GET /docs failed: status=%d ct=%q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	docsBody := string(raw)
	for _, want := range []string{"Bayan Dev REST Playground", "openapi.json", `id="method-select"`, `id="url-input"`, `id="toggle-schema"`, `id="schema-pane"`, `id="toggle-theme"`, `.j-key`, "devapi.invalid", `role="tab"`} {
		if !strings.Contains(docsBody, want) {
			t.Fatalf("GET /docs missing expected playground marker %q", want)
		}
	}

	// List with sort & fields
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?sort=-id&fields=id,name&limit=2&page=1", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET list status=%d body=%s", resp.StatusCode, raw)
	}
	var listRes struct {
		Data []map[string]any `json:"data"`
		Meta map[string]any   `json:"meta"`
	}
	if err := json.Unmarshal(raw, &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Data) != 2 || listRes.Data[0]["name"] != "Charlie" || len(listRes.Data[0]) != 2 {
		t.Fatalf("unexpected listRes.Data: %#v", listRes.Data)
	}
	if listRes.Meta["total"] != float64(3) || listRes.Meta["hasMore"] != true {
		t.Fatalf("unexpected meta: %#v", listRes.Meta)
	}

	// Direct equality with dotted email value (must NOT be treated as operator)
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?email=alice@example.com", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"Alice"`) {
		t.Fatalf("email equality filter failed: status=%d body=%s", resp.StatusCode, raw)
	}

	// Operator filter age=gte.21
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?age=gte.21", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("gte filter status=%d body=%s", resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Data) != 2 {
		t.Fatalf("age>=21 got %d rows, want 2: %#v", len(listRes.Data), listRes.Data)
	}

	// Bracket filter contains
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?filter[name][contains]=ali", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bracket filter status=%d body=%s", resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Data) != 1 || listRes.Data[0]["name"] != "Alice" {
		t.Fatalf("filter[name][contains]=ali got %#v", listRes.Data)
	}

	// IN filter
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?id=in.1,3", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("in filter status=%d body=%s", resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Data) != 2 {
		t.Fatalf("id=in.1,3 got %d rows, want 2", len(listRes.Data))
	}

	// IS NULL filter
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users?bio=is.null", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("is.null filter status=%d body=%s", resp.StatusCode, raw)
	}
	if err := json.Unmarshal(raw, &listRes); err != nil {
		t.Fatal(err)
	}
	if len(listRes.Data) != 1 || listRes.Data[0]["name"] != "Bob" {
		t.Fatalf("bio=is.null got %#v", listRes.Data)
	}

	// Invalid query param -> 400
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users?nonexistent_col=foo", nil, nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid query param, got %d", resp.StatusCode)
	}

	// GET by single PK + 404
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/users/1", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"Alice"`) {
		t.Fatalf("GET /users/1 failed: %d %s", resp.StatusCode, raw)
	}
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users/999", nil, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for missing row, got %d", resp.StatusCode)
	}

	// GET by composite PK
	resp, raw = doReq(t, http.MethodGet, info.RestBaseURL+"/memberships/10,2", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"member"`) {
		t.Fatalf("GET composite PK failed: %d %s", resp.StatusCode, raw)
	}

	// View is readable, not writable (405)
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/adult_users", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET view failed: %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodPost, info.RestBaseURL+"/adult_users", map[string]any{"name": "X"}, nil)
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 on POST to view, got %d", resp.StatusCode)
	}

	// POST -> 201 with returning row
	resp, raw = doReq(t, http.MethodPost, info.RestBaseURL+"/users", map[string]any{
		"name":  "Dana",
		"email": "dana@example.com",
		"age":   27,
	}, nil)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("POST /users status=%d body=%s", resp.StatusCode, raw)
	}
	var createRes struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(raw, &createRes); err != nil {
		t.Fatal(err)
	}
	if createRes.Data["id"] != float64(4) || createRes.Data["name"] != "Dana" {
		t.Fatalf("unexpected created row: %#v", createRes.Data)
	}

	// PATCH -> 200 with updated row + 404
	resp, raw = doReq(t, http.MethodPatch, info.RestBaseURL+"/users/4", map[string]any{"name": "Dana Updated"}, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"Dana Updated"`) {
		t.Fatalf("PATCH /users/4 failed: %d %s", resp.StatusCode, raw)
	}
	resp, _ = doReq(t, http.MethodPatch, info.RestBaseURL+"/users/999", map[string]any{"name": "Nobody"}, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on PATCH missing row, got %d", resp.StatusCode)
	}

	// DELETE -> 200 + 404
	resp, _ = doReq(t, http.MethodDelete, info.RestBaseURL+"/users/4", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("DELETE /users/4 failed: %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodDelete, info.RestBaseURL+"/users/4", nil, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 on second DELETE, got %d", resp.StatusCode)
	}

	// Schema refresh picks up new table
	if _, err := conn.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL);`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	refreshed, err := mgr.Refresh(ctx, "sess-1", info.ID)
	if err != nil {
		t.Fatalf("Refresh: %v", err)
	}
	if len(refreshed.Tables) != 4 {
		t.Fatalf("after Refresh, expected 4 tables, got %d", len(refreshed.Tables))
	}
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/tags", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected new table /rest/tags to return 200, got %d", resp.StatusCode)
	}
}

func TestDevAPIReadOnlyAPIKeyCORSAndLifecycle(t *testing.T) {
	ctx := context.Background()
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	t.Cleanup(mgr.CloseAll)

	// Non-loopback rejected when AllowNonLoopback is false
	if _, err := mgr.Start(ctx, "sess-1", conn, Config{
		Database:         "main",
		Addr:             "0.0.0.0:0",
		AllowNonLoopback: false,
	}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("expected ErrInvalidConfig for non-loopback bind, got %v", err)
	}

	info, err := mgr.Start(ctx, "sess-1", conn, Config{
		Database:    "main",
		Addr:        "127.0.0.1:0",
		ReadOnly:    true,
		APIKey:      "secret-key-123",
		CORSOrigins: []string{"http://localhost:3000"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.HasAPIKey != true {
		t.Fatal("expected HasAPIKey=true")
	}

	// CORS preflight succeeds without API key
	resp, _ := doReq(t, http.MethodOptions, info.RestBaseURL+"/users", nil, map[string]string{
		"Origin": "http://localhost:3000",
	})
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("OPTIONS status=%d, want 204", resp.StatusCode)
	}
	if resp.Header.Get("Access-Control-Allow-Origin") != "http://localhost:3000" {
		t.Fatalf("unexpected CORS header: %q", resp.Header.Get("Access-Control-Allow-Origin"))
	}

	// /health and /docs bypass API key
	resp, _ = doReq(t, http.MethodGet, info.BaseURL+"/health", nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/health should bypass auth, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodGet, info.DocsURL, nil, nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("/docs should bypass auth, got %d", resp.StatusCode)
	}

	// REST requires API key
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users", nil, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 without key, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users", nil, map[string]string{
		"Authorization": "Bearer secret-key-123",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with Bearer key, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users", nil, map[string]string{
		"X-API-Key": "secret-key-123",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 with X-API-Key, got %d", resp.StatusCode)
	}

	// Read-only rejects writes with 403
	authHeaders := map[string]string{"X-API-Key": "secret-key-123"}
	resp, _ = doReq(t, http.MethodPost, info.RestBaseURL+"/users", map[string]any{"name": "X"}, authHeaders)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on POST in read-only mode, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodPatch, info.RestBaseURL+"/users/1", map[string]any{"name": "X"}, authHeaders)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on PATCH in read-only mode, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodDelete, info.RestBaseURL+"/users/1", nil, authHeaders)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on DELETE in read-only mode, got %d", resp.StatusCode)
	}

	// Session isolation & StopBySession
	if len(mgr.List("other-session")) != 0 {
		t.Fatal("other session must not see endpoints")
	}
	if len(mgr.List("sess-1")) != 1 {
		t.Fatal("sess-1 should see 1 endpoint")
	}
	mgr.StopBySession("sess-1")
	if len(mgr.List("sess-1")) != 0 {
		t.Fatal("expected StopBySession to remove endpoint")
	}

	client := &http.Client{Timeout: 300 * time.Millisecond}
	if _, err := client.Get(info.BaseURL + "/health"); err == nil {
		t.Fatal("expected stopped listener to refuse connections")
	}
}

func TestDevAPIMountedMode(t *testing.T) {
	ctx := context.Background()
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	t.Cleanup(mgr.CloseAll)

	info, err := mgr.Start(ctx, "sess-m", conn, Config{
		Database:      "main",
		ReadOnly:      false,
		EnableREST:    true,
		MountedOnly:   true,
		BaseURLPrefix: "http://bayan.test/dev-api",
	})
	if err != nil {
		t.Fatalf("Start mounted: %v", err)
	}
	if !info.Mounted {
		t.Fatal("expected Mounted=true")
	}
	wantBase := "http://bayan.test/dev-api/" + info.ID
	if info.BaseURL != wantBase || info.RestBaseURL != wantBase+"/rest" || info.DocsURL != wantBase+"/docs" || info.OpenAPIURL != wantBase+"/openapi.json" {
		t.Fatalf("unexpected mounted URLs: %+v", info)
	}

	dispatch := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		rec := httptest.NewRecorder()
		if !mgr.ServeMounted(info.ID, rec, req) {
			t.Fatalf("ServeMounted(%s) returned false", path)
		}
		return rec
	}

	if rec := dispatch("/"); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Bayan Dev REST API") {
		t.Fatalf("mounted GET / failed: %d %s", rec.Code, rec.Body.String())
	}
	if rec := dispatch("/health"); rec.Code != http.StatusOK {
		t.Fatalf("mounted GET /health failed: %d", rec.Code)
	}
	if rec := dispatch("/docs"); rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("mounted GET /docs failed: %d", rec.Code)
	}
	oaRec := dispatch("/openapi.json")
	if oaRec.Code != http.StatusOK {
		t.Fatalf("mounted GET /openapi.json failed: %d", oaRec.Code)
	}
	var spec map[string]any
	if err := json.Unmarshal(oaRec.Body.Bytes(), &spec); err != nil {
		t.Fatal(err)
	}
	servers, _ := spec["servers"].([]any)
	if len(servers) == 0 || servers[0].(map[string]any)["url"] != wantBase {
		t.Fatalf("openapi servers[0].url = %#v, want %q", servers, wantBase)
	}
	if rec := dispatch("/rest/users"); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"Alice"`) {
		t.Fatalf("mounted GET /rest/users failed: %d %s", rec.Code, rec.Body.String())
	}

	if err := mgr.Stop(ctx, "sess-m", info.ID); err != nil {
		t.Fatalf("Stop: %v", err)
	}
	rec := httptest.NewRecorder()
	if mgr.ServeMounted(info.ID, rec, httptest.NewRequest(http.MethodGet, "/health", nil)) {
		t.Fatal("expected ServeMounted to return false after Stop")
	}
}

func TestDevAPISecurityAndEdgeCases(t *testing.T) {
	ctx := context.Background()
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	t.Cleanup(mgr.CloseAll)

	info, err := mgr.Start(ctx, "sess-sec", conn, Config{
		Database:    "main",
		Addr:        "127.0.0.1:0",
		ReadOnly:    false,
		CORSOrigins: []string{"http://localhost:3000"},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Disallowed Origin on mutating request -> 403
	resp, _ := doReq(t, http.MethodPost, info.RestBaseURL+"/users", map[string]any{
		"name": "Eve", "email": "eve@example.com", "age": 25,
	}, map[string]string{"Origin": "https://evil.example"})
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed Origin on POST, got %d", resp.StatusCode)
	}
	if !strings.Contains(resp.Header.Get("Vary"), "Origin") {
		t.Fatalf("expected Vary: Origin on restricted CORS response, got %q", resp.Header.Get("Vary"))
	}

	// Simple-request CSRF with text/plain Content-Type -> 415
	plainReq, _ := http.NewRequest(http.MethodPost, info.RestBaseURL+"/users", strings.NewReader(`{"name":"Eve","email":"eve@example.com","age":25}`))
	plainReq.Header.Set("Content-Type", "text/plain;charset=UTF-8")
	plainResp, err := http.DefaultClient.Do(plainReq)
	if err != nil {
		t.Fatal(err)
	}
	plainResp.Body.Close()
	if plainResp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for text/plain POST, got %d", plainResp.StatusCode)
	}

	// Non-loopback Host header (DNS rebinding) -> 403
	rebindReq, _ := http.NewRequest(http.MethodGet, info.RestBaseURL+"/users", nil)
	rebindReq.Host = "evil.example:4000"
	rebindResp, err := http.DefaultClient.Do(rebindReq)
	if err != nil {
		t.Fatal(err)
	}
	rebindResp.Body.Close()
	if rebindResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for DNS rebinding Host, got %d", rebindResp.StatusCode)
	}

	// PATCH missing row with another row's PK in body MUST return 404, not row 1!
	resp, raw := doReq(t, http.MethodPatch, info.RestBaseURL+"/users/999", map[string]any{"id": 1}, nil)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("PATCH /users/999 with {id:1} = %d (%s), want 404", resp.StatusCode, raw)
	}

	// Unique constraint violation -> 409 Conflict
	resp, _ = doReq(t, http.MethodPost, info.RestBaseURL+"/users", map[string]any{
		"name": "Dup", "email": "alice@example.com", "age": 30,
	}, nil)
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 for duplicate email, got %d", resp.StatusCode)
	}

	// Huge page number -> 400 (prevents integer overflow)
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users?page=999999999999", nil, nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for huge page number, got %d", resp.StatusCode)
	}

	// Discovery links use full BaseURL
	resp, raw = doReq(t, http.MethodGet, info.BaseURL+"/", nil, nil)
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), info.RestBaseURL) {
		t.Fatalf("expected discovery links to include %q, got %s", info.RestBaseURL, raw)
	}

	// OpenAPI includes separate patch schema without required & escapes JSON pointer
	spec := BuildOpenAPISpec(*info, &SchemaSnapshot{
		Database: "main",
		Engine:   "sqlite",
		Tables: []*TableResource{
			{
				TableSchema: &db.TableSchema{
					Name: "items",
					Columns: []db.ColumnInfo{
						{Name: "id", Type: "integer", AutoIncrement: true},
						{Name: "name", Type: "text", Nullable: false},
						{Name: "tags", Type: "integer[]", Nullable: true},
					},
				},
				Type:       "table",
				PrimaryKey: []string{"id"},
				Writable:   true,
			},
			{
				TableSchema: &db.TableSchema{Name: "items_input", Columns: []db.ColumnInfo{{Name: "id", Type: "integer"}}},
				Type:        "table",
				PrimaryKey:  []string{"id"},
				Writable:    true,
			},
		},
	})
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	if _, ok := schemas["items_input_2"]; !ok {
		t.Fatalf("expected collision-free schema name items_input_2, got keys: %v", schemas)
	}
	if _, hasReq := schemas["items_patch"].(map[string]any)["required"]; hasReq {
		t.Fatal("items_patch schema must not mark fields required")
	}
	tagsProp := schemas["items"].(map[string]any)["properties"].(map[string]any)["tags"].(map[string]any)
	tagsTypes := tagsProp["type"].([]string)
	if tagsTypes[0] != "array" {
		t.Fatalf("expected integer[] to map to array, got %v", tagsTypes)
	}
}

func TestDevAPILiveUpdateAndRequestLogs(t *testing.T) {
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	defer mgr.CloseAll()

	info, err := mgr.Start(context.Background(), "s1", conn, Config{
		Database:      "main",
		Addr:          "127.0.0.1:0",
		ReadOnly:      false,
		APIKey:        "top-secret-key",
		EnableREST:    true,
		EnableGraphQL: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	authHdr := map[string]string{"Authorization": "Bearer top-secret-key"}

	// Initial GET works for users
	resp, _ := doReq(t, http.MethodGet, info.RestBaseURL+"/users", nil, authHdr)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 GET /rest/users, got %d", resp.StatusCode)
	}

	// Deactivate users table live -> 404 without restart
	activeOnlyMemberships := []string{"memberships"}
	updInfo, err := mgr.Update("s1", info.ID, UpdateConfig{
		ActiveTables: &activeOnlyMemberships,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(updInfo.Tables) != 1 || updInfo.Tables[0].Name != "memberships" {
		t.Fatalf("expected only memberships active, got %+v", updInfo.Tables)
	}
	if len(updInfo.AllTables) < 3 {
		t.Fatalf("expected AllTables to retain all DB objects, got %+v", updInfo.AllTables)
	}
	resp, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users", nil, authHdr)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for deactivated table users, got %d", resp.StatusCode)
	}

	// Reactivate both and mark memberships read-only while users remains writable
	both := []string{"users", "memberships"}
	roMemberships := []string{"memberships"}
	if _, err := mgr.Update("s1", info.ID, UpdateConfig{
		ActiveTables:   &both,
		ReadOnlyTables: &roMemberships,
	}); err != nil {
		t.Fatal(err)
	}
	resp, _ = doReq(t, http.MethodPost, info.RestBaseURL+"/memberships", map[string]any{"org_id": 99, "user_id": 1, "role": "x"}, authHdr)
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for read-only override table, got %d", resp.StatusCode)
	}
	resp, _ = doReq(t, http.MethodPost, info.RestBaseURL+"/users", map[string]any{"name": "Eve", "email": "eve@example.com", "age": 25}, authHdr)
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 for writable table users, got %d", resp.StatusCode)
	}

	// Disable GraphQL live -> 404; re-enable -> 200
	gqlOff := false
	if _, err := mgr.Update("s1", info.ID, UpdateConfig{EnableGraphQL: &gqlOff}); err != nil {
		t.Fatal(err)
	}
	resp, _ = doReq(t, http.MethodPost, info.BaseURL+"/graphql", map[string]any{"query": "{ usersCount }"}, authHdr)
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 when GraphQL disabled live, got %d", resp.StatusCode)
	}
	gqlOn := true
	if _, err := mgr.Update("s1", info.ID, UpdateConfig{EnableGraphQL: &gqlOn}); err != nil {
		t.Fatal(err)
	}
	resp, _ = doReq(t, http.MethodPost, info.BaseURL+"/graphql", map[string]any{"query": "{ usersCount }"}, authHdr)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 when GraphQL re-enabled live, got %d", resp.StatusCode)
	}

	// Reject disabling both protocols
	restOff := false
	if _, err := mgr.Update("s1", info.ID, UpdateConfig{EnableREST: &restOff, EnableGraphQL: &gqlOff}); !errors.Is(err, ErrInvalidConfig) {
		t.Fatalf("expected ErrInvalidConfig when disabling both protocols, got %v", err)
	}

	// Verify request logs contain REST & GraphQL entries and never leak the API key
	logs, err := mgr.Logs("s1", info.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) == 0 {
		t.Fatal("expected recorded request logs")
	}
	rawLogs, _ := json.Marshal(logs)
	if strings.Contains(string(rawLogs), "top-secret-key") {
		t.Fatal("request logs leaked API key")
	}
	sawREST, sawGQL := false, false
	for _, entry := range logs {
		if entry.Protocol == "rest" {
			sawREST = true
		}
		if entry.Protocol == "graphql" && strings.Contains(entry.Operation, "usersCount") {
			sawGQL = true
		}
	}
	if !sawREST || !sawGQL {
		t.Fatalf("expected both REST and GraphQL log entries, got %+v", logs)
	}

	// ClearLogs empties the buffer
	if err := mgr.ClearLogs("s1", info.ID); err != nil {
		t.Fatal(err)
	}
	after, err := mgr.Logs("s1", info.ID, 50)
	if err != nil || len(after) != 0 {
		t.Fatalf("expected empty logs after ClearLogs, got %d err=%v", len(after), err)
	}

	// Oversized query strings in request logs are truncated cleanly
	longQuery := "fields=id&x=" + strings.Repeat("a", maxLogFieldBytes+200)
	_, _ = doReq(t, http.MethodGet, info.RestBaseURL+"/users?"+longQuery, nil, authHdr)
	truncLogs, err := mgr.Logs("s1", info.ID, 5)
	if err != nil || len(truncLogs) == 0 {
		t.Fatalf("expected log entry for long query, got %d err=%v", len(truncLogs), err)
	}
	if len(truncLogs[0].Query) > maxLogFieldBytes+3 {
		t.Fatalf("expected truncated query log <= %d, got %d", maxLogFieldBytes+3, len(truncLogs[0].Query))
	}

	// Allowlist mode preserves exclusion of newly created tables on Refresh
	alConn, _ := openSeededSQLite(t, false)
	alInfo, err := mgr.Start(context.Background(), "s1", alConn, Config{
		Database:   "main",
		Addr:       "127.0.0.1:0",
		ReadOnly:   true,
		EnableREST: true,
		Tables:     []string{"users"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := alConn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE secrets_new (id INTEGER PRIMARY KEY);`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	refInfo, err := mgr.Refresh(context.Background(), "s1", alInfo.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, tbl := range refInfo.Tables {
		if tbl.Name == "secrets_new" {
			t.Fatal("Refresh must not auto-activate newly created table in allowlist mode")
		}
	}
	foundInactive := false
	for _, tbl := range refInfo.AllTables {
		if tbl.Name == "secrets_new" && !tbl.Active {
			foundInactive = true
		}
	}
	if !foundInactive {
		t.Fatalf("expected secrets_new in AllTables with Active=false, got %+v", refInfo.AllTables)
	}
}
