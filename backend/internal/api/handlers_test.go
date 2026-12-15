package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"woodb/internal/config"
	"woodb/internal/db"
	"woodb/internal/secrets"
	"woodb/internal/session"
)

type fakeDriver struct {
	conn *fakeConn
}

func (f *fakeDriver) Engine() string { return "mysql" }
func (f *fakeDriver) Open(_ context.Context, cfg db.ConnectionConfig) (db.Conn, error) {
	f.conn.lastConfig = cfg
	return f.conn, nil
}

type fakeConn struct {
	lastConfig    db.ConnectionConfig
	lastSearchDBs []string
	killedID      atomic.Uint64
	blockQuery    chan struct{}
}

func (f *fakeConn) Ping(context.Context) error                    { return nil }
func (f *fakeConn) Close() error                                  { return nil }
func (f *fakeConn) SetPoolLimits(int, int)                        {}
func (f *fakeConn) ServerVersion(context.Context) (string, error) { return "8.4.3", nil }
func (f *fakeConn) QuoteIdentifier(ident string) string           { return "`" + ident + "`" }
func (f *fakeConn) Capabilities() db.Capabilities {
	return db.Capabilities{Engine: "mysql", Hierarchy: "db-table", SupportsExplain: true}
}
func (f *fakeConn) ListDatabases(context.Context) ([]db.DatabaseInfo, error) {
	return []db.DatabaseInfo{{Name: "woodb_dev", Charset: "utf8mb4"}}, nil
}
func (f *fakeConn) ListCharsets(context.Context) ([]db.CharsetInfo, error) {
	return []db.CharsetInfo{{Charset: "utf8mb4", DefaultCollation: "utf8mb4_0900_ai_ci", Collations: []string{"utf8mb4_0900_ai_ci", "utf8mb4_unicode_ci"}}}, nil
}
func (f *fakeConn) CreateDatabase(_ context.Context, req db.CreateDatabaseRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "CREATE DATABASE `" + req.Name + "`", Executed: !req.Preview}, nil
}
func (f *fakeConn) DropDatabase(_ context.Context, database string, preview bool) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "DROP DATABASE `" + database + "`", Executed: !preview}, nil
}
func (f *fakeConn) ListObjects(_ context.Context, database string) (*db.DatabaseObjects, error) {
	return &db.DatabaseObjects{
		Database: database,
		Objects:  []db.ObjectSummary{{Name: "users", Type: "table", Engine: "InnoDB", Rows: 2}},
		Columns:  map[string][]string{"users": {"id", "email"}},
	}, nil
}
func (f *fakeConn) GetTableSchema(_ context.Context, database, table string) (*db.TableSchema, error) {
	return &db.TableSchema{
		Database: database,
		Name:     table,
		Engine:   "InnoDB",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI", AutoIncrement: true},
			{Name: "email", Type: "varchar(255)"},
		},
	}, nil
}
func (f *fakeConn) CreateTable(_ context.Context, req db.CreateTableRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "CREATE TABLE `" + req.Database + "`.`" + req.Name + "` (...)", Executed: !req.Preview}, nil
}
func (f *fakeConn) AlterTable(_ context.Context, req db.AlterTableRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "ALTER TABLE `" + req.Database + "`.`" + req.Table + "` ...", Executed: !req.Preview}, nil
}
func (f *fakeConn) TableOperation(_ context.Context, req db.TableOperationRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: req.Action + " `" + req.Table + "`", Executed: !req.Preview}, nil
}
func (f *fakeConn) ShowCreateTable(_ context.Context, _, table string) (string, error) {
	return "CREATE TABLE `" + table + "` (`id` bigint NOT NULL)", nil
}
func (f *fakeConn) ListProgrammables(_ context.Context, database string) (*db.DatabaseProgrammables, error) {
	return &db.DatabaseProgrammables{
		Database: database,
		Views:    []db.ProgrammableSummary{{Name: "v_users", Kind: "view"}},
		Triggers: []db.ProgrammableSummary{{Name: "tr_users", Kind: "trigger", Table: "users", Timing: "BEFORE", Event: "INSERT"}},
		Routines: []db.ProgrammableSummary{{Name: "sp_ping", Kind: "procedure"}},
		Events:   []db.ProgrammableSummary{},
	}, nil
}
func (f *fakeConn) ShowCreateProgrammable(_ context.Context, _, kind, name string) (string, error) {
	return "CREATE " + kind + " `" + name + "` ...", nil
}
func (f *fakeConn) DropProgrammable(_ context.Context, database, kind, name string, preview bool) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "DROP " + kind + " `" + database + "`.`" + name + "`", Executed: !preview}, nil
}
func (f *fakeConn) QueryRows(_ context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	return &db.RowPage{
		Columns: []db.ResultColumn{
			{Name: "id", Type: "BIGINT"},
			{Name: "email", Type: "VARCHAR"},
		},
		Rows:       [][]any{{1, "alice@example.com"}},
		TotalRows:  1,
		Page:       1,
		PageSize:   50,
		PrimaryKey: []string{"id"},
	}, nil
}
func (f *fakeConn) InsertRow(context.Context, string, string, map[string]any) (int64, error) {
	return 1, nil
}
func (f *fakeConn) UpdateRow(context.Context, string, string, map[string]any, map[string]any) (int64, error) {
	return 1, nil
}
func (f *fakeConn) DeleteRows(context.Context, string, string, []map[string]any) (int64, error) {
	return 1, nil
}
func (f *fakeConn) ExecuteQuery(ctx context.Context, req db.ExecuteQueryRequest, onConnID func(uint64)) (*db.ExecuteQueryResponse, error) {
	if onConnID != nil {
		onConnID(4321)
	}
	if f.blockQuery != nil {
		select {
		case <-f.blockQuery:
		case <-ctx.Done():
			return &db.ExecuteQueryResponse{
				Results: []db.StatementResult{{Index: 0, Statement: req.SQL, Error: ctx.Err().Error()}},
			}, nil
		}
	}
	return &db.ExecuteQueryResponse{
		Results: []db.StatementResult{{
			Index:     0,
			Statement: req.SQL,
			Columns:   []db.ResultColumn{{Name: "ok", Type: "INT"}},
			Rows:      [][]any{{1}},
		}},
	}, nil
}
func (f *fakeConn) KillQuery(_ context.Context, connID uint64) error {
	f.killedID.Store(connID)
	return nil
}
func (f *fakeConn) Export(_ context.Context, req db.ExportRequest, w io.Writer) error {
	switch req.Format {
	case "csv":
		_, _ = io.WriteString(w, "id,email\n1,alice@example.com\n")
	case "json":
		_, _ = io.WriteString(w, `[{"id":1,"email":"alice@example.com"}]`)
	default:
		_, _ = io.WriteString(w, "-- SQL export for "+req.Database+"\nSELECT 1;\n")
	}
	return nil
}
func (f *fakeConn) ImportSQL(_ context.Context, _ string, r io.Reader, totalBytes int64, _ bool, onProgress func(db.ImportProgress)) error {
	n, _ := io.Copy(io.Discard, r)
	if onProgress != nil {
		onProgress(db.ImportProgress{Phase: "running", Processed: 1, RowsAffected: 2, BytesRead: n, TotalBytes: totalBytes})
		onProgress(db.ImportProgress{Phase: "done", Processed: 2, RowsAffected: 4, BytesRead: n, TotalBytes: totalBytes})
	}
	return nil
}
func (f *fakeConn) ImportCSV(_ context.Context, _, _ string, r io.Reader, totalBytes int64, _ bool, onProgress func(db.ImportProgress)) error {
	n, _ := io.Copy(io.Discard, r)
	if onProgress != nil {
		onProgress(db.ImportProgress{Phase: "done", Processed: 1, RowsAffected: 1, BytesRead: n, TotalBytes: totalBytes})
	}
	return nil
}
func (f *fakeConn) ExplainQuery(_ context.Context, _, sqlText string) (*db.ExplainResult, error) {
	return &db.ExplainResult{
		SQL:     sqlText,
		Columns: []db.ResultColumn{{Name: "id", Type: "INT"}, {Name: "type", Type: "VARCHAR"}},
		Rows:    [][]any{{1, "ALL"}},
		RawJSON: `{"query_block":{"select_id":1}}`,
	}, nil
}
func (f *fakeConn) GlobalSearch(_ context.Context, query string, databases []string, _ int) ([]db.SearchResult, error) {
	f.lastSearchDBs = append([]string(nil), databases...)
	return []db.SearchResult{
		{Kind: "table", Database: "woodb_dev", Table: "users", Name: "users", Detail: "InnoDB"},
	}, nil
}
func (f *fakeConn) ListUsers(context.Context) ([]db.UserAccount, error) {
	return []db.UserAccount{{User: "root", Host: "localhost", Plugin: "caching_sha2_password"}}, nil
}
func (f *fakeConn) ShowUserGrants(_ context.Context, user, host string) ([]string, error) {
	return []string{"GRANT ALL PRIVILEGES ON *.* TO '" + user + "'@'" + host + "'"}, nil
}
func (f *fakeConn) CreateUser(_ context.Context, req db.CreateUserRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "CREATE USER '" + req.User + "'@'" + req.Host + "' IDENTIFIED BY '***'", Executed: !req.Preview}, nil
}
func (f *fakeConn) DropUser(_ context.Context, user, host string, preview bool) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "DROP USER '" + user + "'@'" + host + "'", Executed: !preview}, nil
}
func (f *fakeConn) ChangePrivileges(_ context.Context, req db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: req.Action + " ON " + req.Database, Executed: !req.Preview}, nil
}
func (f *fakeConn) ListProcesses(context.Context) ([]db.ProcessInfo, error) {
	return []db.ProcessInfo{{ID: 12, User: "root", Host: "127.0.0.1:51234", Command: "Sleep", Time: 3}}, nil
}
func (f *fakeConn) KillProcess(context.Context, uint64, bool) error { return nil }
func (f *fakeConn) ServerStatus(context.Context) (*db.ServerStatus, error) {
	return &db.ServerStatus{
		Metrics:          map[string]string{"Uptime": "3600", "Threads_connected": "2"},
		UptimeSec:        3600,
		ThreadsConnected: 2,
		ThreadsRunning:   1,
		Questions:        450,
	}, nil
}
func (f *fakeConn) ListVariables(context.Context, string) ([]db.ServerVariable, error) {
	return []db.ServerVariable{{Name: "max_connections", Value: "151"}}, nil
}
func (f *fakeConn) SetGlobalVariable(_ context.Context, name, value string, preview bool) (*db.DDLResult, error) {
	return &db.DDLResult{SQL: "SET GLOBAL `" + name + "` = " + value, Executed: !preview}, nil
}

func TestPhase1EndToEndHandlers(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeServer
	cfg.AllowedHosts = []string{"127.0.0.1"}

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	// 1. Unauthenticated /auth/me -> connected:false, /databases -> 401
	{
		req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("/auth/me status = %d, want 200", rec.Code)
		}
		var me authResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &me)
		if me.Connected {
			t.Fatal("expected connected=false initially")
		}

		req2 := httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil)
		rec2 := httptest.NewRecorder()
		h.ServeHTTP(rec2, req2)
		if rec2.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated /databases status = %d, want 401", rec2.Code)
		}
	}

	// 2. SSRF allowed_hosts guard in server mode
	{
		body := bytes.NewBufferString(`{"engine":"mysql","host":"169.254.169.254","username":"root"}`)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", body)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("disallowed host status = %d, want 403", rec.Code)
		}
	}

	// 3. Login succeeds, sets HttpOnly cookie & returns CSRF token
	var sessionCookie *http.Cookie
	var csrf string
	{
		body := bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", body)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("login status = %d, body=%s", rec.Code, rec.Body.String())
		}
		for _, c := range rec.Result().Cookies() {
			if c.Name == sessionCookieName {
				sessionCookie = c
			}
		}
		if sessionCookie == nil || !sessionCookie.HttpOnly {
			t.Fatalf("missing HttpOnly session cookie")
		}
		var resp authResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		csrf = resp.CSRFToken
		if !resp.Connected || csrf == "" {
			t.Fatalf("unexpected login response: %+v", resp)
		}
	}

	// 4. Schema & rows endpoints
	{
		req := httptest.NewRequest(http.MethodGet, "/api/v1/databases/woodb_dev/tables/users/rows?page=1&pageSize=25", nil)
		req.AddCookie(sessionCookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("rows status = %d, body=%s", rec.Code, rec.Body.String())
		}
	}

	// 5. Mutating request without CSRF is rejected (403)
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/databases/woodb_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"x@y.com"}}`))
		req.AddCookie(sessionCookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("missing CSRF status = %d, want 403", rec.Code)
		}
	}

	// 6. Mutating request with CSRF succeeds
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/databases/woodb_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"x@y.com"}}`))
		req.AddCookie(sessionCookie)
		req.Header.Set(csrfHeaderName, csrf)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("insert with CSRF status = %d, body=%s", rec.Code, rec.Body.String())
		}
	}

	// 7. Query execution + cancellation
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/query/execute", bytes.NewBufferString(`{"queryId":"q-test","database":"woodb_dev","sql":"SELECT 1"}`))
		req.AddCookie(sessionCookie)
		req.Header.Set(csrfHeaderName, csrf)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("execute query status = %d, body=%s", rec.Code, rec.Body.String())
		}
	}

	// 8. Logout clears session
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
		req.AddCookie(sessionCookie)
		req.Header.Set(csrfHeaderName, csrf)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("logout status = %d", rec.Code)
		}

		reqAfter := httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil)
		reqAfter.AddCookie(sessionCookie)
		recAfter := httptest.NewRecorder()
		h.ServeHTTP(recAfter, reqAfter)
		if recAfter.Code != http.StatusUnauthorized {
			t.Fatalf("after logout /databases = %d, want 401", recAfter.Code)
		}
	}
}

func TestReadOnlySessionBlocksMutations(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal
	cfg.ReadOnly = true

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","username":"root"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d", loginRec.Code)
	}

	var resp authResponse
	_ = json.Unmarshal(loginRec.Body.Bytes(), &resp)
	cookie := loginRec.Result().Cookies()[0]

	insReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases/woodb_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"a@b.com"}}`))
	insReq.Host = "127.0.0.1:8080"
	insReq.AddCookie(cookie)
	insReq.Header.Set(csrfHeaderName, resp.CSRFToken)
	insRec := httptest.NewRecorder()
	h.ServeHTTP(insRec, insReq)
	if insRec.Code != http.StatusForbidden {
		t.Fatalf("read-only insert status = %d, want 403", insRec.Code)
	}

	// Preview DDL is still allowed in read-only mode, while execution is blocked.
	prevReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases", bytes.NewBufferString(`{"name":"test_db","preview":true}`))
	prevReq.Host = "127.0.0.1:8080"
	prevReq.AddCookie(cookie)
	prevReq.Header.Set(csrfHeaderName, resp.CSRFToken)
	prevRec := httptest.NewRecorder()
	h.ServeHTTP(prevRec, prevReq)
	if prevRec.Code != http.StatusOK {
		t.Fatalf("read-only preview create db status = %d, want 200", prevRec.Code)
	}

	execReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases", bytes.NewBufferString(`{"name":"test_db","preview":false}`))
	execReq.Host = "127.0.0.1:8080"
	execReq.AddCookie(cookie)
	execReq.Header.Set(csrfHeaderName, resp.CSRFToken)
	execRec := httptest.NewRecorder()
	h.ServeHTTP(execRec, execReq)
	if execRec.Code != http.StatusForbidden {
		t.Fatalf("read-only create db status = %d, want 403", execRec.Code)
	}
}

func TestPhase2DDLAndProgrammableHandlers(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","username":"root"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	var authResp authResponse
	_ = json.Unmarshal(loginRec.Body.Bytes(), &authResp)
	cookie := loginRec.Result().Cookies()[0]

	doReq := func(method, target, body string) *httptest.ResponseRecorder {
		var buf *bytes.Buffer
		if body != "" {
			buf = bytes.NewBufferString(body)
		} else {
			buf = &bytes.Buffer{}
		}
		req := httptest.NewRequest(method, target, buf)
		req.Host = "127.0.0.1:8080"
		req.AddCookie(cookie)
		if method != http.MethodGet {
			req.Header.Set(csrfHeaderName, authResp.CSRFToken)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	if rec := doReq(http.MethodGet, "/api/v1/charsets", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /charsets = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/databases", `{"name":"new_db"}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /databases = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/databases/new_db/tables", `{"name":"items","columns":[{"name":"id","type":"INT"}]}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /tables = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/databases/new_db/tables/items/alter", `{"action":"drop_column","columnName":"old"}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /alter = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/databases/new_db/tables/items/operations", `{"action":"optimize"}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /operations = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/databases/new_db/tables/items/ddl", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /ddl = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/databases/new_db/programmables", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /programmables = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/databases/new_db/programmables/view/v_users/ddl", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /programmables/view/v_users/ddl = %d", rec.Code)
	}
	if rec := doReq(http.MethodDelete, "/api/v1/databases/new_db/programmables/view/v_users?preview=true", ""); rec.Code != http.StatusOK {
		t.Fatalf("DELETE /programmables preview = %d", rec.Code)
	}
	if rec := doReq(http.MethodDelete, "/api/v1/databases/new_db", ""); rec.Code != http.StatusOK {
		t.Fatalf("DELETE /databases = %d", rec.Code)
	}
}

func TestPhase3TransferExplainSearchHandlers(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","username":"root"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	var authResp authResponse
	_ = json.Unmarshal(loginRec.Body.Bytes(), &authResp)
	cookie := loginRec.Result().Cookies()[0]

	// 1. Export SQL & gzip
	{
		req := httptest.NewRequest(http.MethodGet, "/api/v1/transfer/export?database=woodb_dev&format=sql&gzip=true", nil)
		req.Host = "127.0.0.1:8080"
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("export gzip status = %d", rec.Code)
		}
		if !strings.Contains(rec.Header().Get("Content-Disposition"), ".sql.gz") {
			t.Errorf("unexpected Content-Disposition: %q", rec.Header().Get("Content-Disposition"))
		}
		gr, err := gzip.NewReader(bytes.NewReader(rec.Body.Bytes()))
		if err != nil {
			t.Fatalf("invalid gzip body: %v", err)
		}
		raw, _ := io.ReadAll(gr)
		_ = gr.Close()
		if !strings.Contains(string(raw), "SQL export for woodb_dev") {
			t.Errorf("unexpected decompressed export: %q", string(raw))
		}
	}

	// 2. Import SQL via multipart SSE
	{
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		_ = mw.WriteField("database", "woodb_dev")
		_ = mw.WriteField("format", "sql")
		fw, _ := mw.CreateFormFile("file", "dump.sql")
		_, _ = fw.Write([]byte("SELECT 1; SELECT 2;"))
		_ = mw.Close()

		req := httptest.NewRequest(http.MethodPost, "/api/v1/transfer/import", &body)
		req.Host = "127.0.0.1:8080"
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.Header.Set(csrfHeaderName, authResp.CSRFToken)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("import status = %d, body=%s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") {
			t.Errorf("Content-Type = %q, want text/event-stream", rec.Header().Get("Content-Type"))
		}
		if !strings.Contains(rec.Body.String(), "event: complete") {
			t.Errorf("expected SSE complete event, got:\n%s", rec.Body.String())
		}
	}

	// 3. EXPLAIN query
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/query/explain", bytes.NewBufferString(`{"database":"woodb_dev","sql":"SELECT * FROM users"}`))
		req.Host = "127.0.0.1:8080"
		req.Header.Set(csrfHeaderName, authResp.CSRFToken)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("explain status = %d, body=%s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), `"rawJson"`) {
			t.Errorf("expected rawJson in explain response: %s", rec.Body.String())
		}
	}

	// 4. Global search
	{
		req := httptest.NewRequest(http.MethodGet, "/api/v1/search?q=users&db=woodb_dev&db=analytics", nil)
		req.Host = "127.0.0.1:8080"
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("search status = %d", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), `"users"`) {
			t.Errorf("expected users in search results: %s", rec.Body.String())
		}
		if strings.Contains(rec.Body.String(), `"column"`) {
			t.Errorf("did not expect column search results: %s", rec.Body.String())
		}
		if len(fc.lastSearchDBs) != 2 || fc.lastSearchDBs[0] != "woodb_dev" || fc.lastSearchDBs[1] != "analytics" {
			t.Errorf("expected search db filters [woodb_dev analytics], got %#v", fc.lastSearchDBs)
		}
	}
}

func TestPhase4AdminHandlers(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","username":"root"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	var authResp authResponse
	_ = json.Unmarshal(loginRec.Body.Bytes(), &authResp)
	cookie := loginRec.Result().Cookies()[0]

	doReq := func(method, target, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, bytes.NewBufferString(body))
		req.Host = "127.0.0.1:8080"
		req.AddCookie(cookie)
		if method != http.MethodGet {
			req.Header.Set(csrfHeaderName, authResp.CSRFToken)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	if rec := doReq(http.MethodGet, "/api/v1/admin/status", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/status = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/admin/processes", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/processes = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/admin/processes/12/kill", `{"queryOnly":true}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /admin/processes/12/kill = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/admin/variables?filter=max", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/variables = %d", rec.Code)
	}
	if rec := doReq(http.MethodPatch, "/api/v1/admin/variables/max_connections", `{"value":"300"}`); rec.Code != http.StatusOK {
		t.Fatalf("PATCH /admin/variables = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/admin/users", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/users = %d", rec.Code)
	}
	if rec := doReq(http.MethodGet, "/api/v1/admin/users/grants?user=root&host=localhost", ""); rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/users/grants = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/admin/users", `{"user":"dev","host":"%","password":"pw"}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /admin/users = %d", rec.Code)
	}
	if rec := doReq(http.MethodPost, "/api/v1/admin/users/privileges", `{"action":"grant","user":"dev","host":"%","privileges":["SELECT"],"database":"*","table":"*"}`); rec.Code != http.StatusOK {
		t.Fatalf("POST /admin/users/privileges = %d", rec.Code)
	}
	if rec := doReq(http.MethodDelete, "/api/v1/admin/users", `{"user":"dev","host":"%"}`); rec.Code != http.StatusOK {
		t.Fatalf("DELETE /admin/users = %d", rec.Code)
	}
}

func TestCustomLabelAndTestConnection(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandler(&cfg, sessions, testLogger())

	t.Run("POST /api/v1/auth/test verifies connection without setting session cookie", func(t *testing.T) {
		req := httptest.NewRequest(
			http.MethodPost,
			"/api/v1/auth/test",
			bytes.NewBufferString(`{"engine":"mysql","host":"127.0.0.1","port":3306,"username":"root"}`),
		)
		req.Host = "127.0.0.1:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body=%s", rec.Code, rec.Body.String())
		}
		if len(rec.Result().Cookies()) != 0 {
			t.Errorf("expected no session cookie on /auth/test, got %v", rec.Result().Cookies())
		}

		var body testConnectionResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if !body.OK || body.Engine != "mysql" || body.ServerVersion != "8.4.3" {
			t.Errorf("unexpected test response: %+v", body)
		}
	})

	t.Run("POST /api/v1/auth/login preserves custom connection label", func(t *testing.T) {
		req := httptest.NewRequest(
			http.MethodPost,
			"/api/v1/auth/login",
			bytes.NewBufferString(`{"label":"Staging DB","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root"}`),
		)
		req.Host = "127.0.0.1:8080"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, body=%s", rec.Code, rec.Body.String())
		}

		var body authResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Session == nil || body.Session.Label != "Staging DB" {
			t.Errorf("session.Label = %+v, want Staging DB", body.Session)
		}
	})
}

func TestConnectionsAPIAndLocalSSHGuardrails(t *testing.T) {
	t.Run("local mode file-backed connections CRUD and local SSH discovery", func(t *testing.T) {
		fc := &fakeConn{}
		db.Register("mysql", &fakeDriver{conn: fc})

		cfg := config.DefaultConfig()
		cfg.Mode = config.ModeLocal
		cfg.ConnectionsFile = filepath.Join(t.TempDir(), "connections.yaml")
		memSec := secrets.NewMemoryStore()

		sessions := session.NewManager(time.Minute, time.Minute)
		defer sessions.CloseAll()
		h := NewHandlerWithSecrets(&cfg, sessions, memSec, testLogger())

		// /config reports connectionsStorage="file" and keychainAvailable=true
		cfgReq := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
		cfgReq.Host = "127.0.0.1:8080"
		cfgRec := httptest.NewRecorder()
		h.ServeHTTP(cfgRec, cfgReq)
		if cfgRec.Code != http.StatusOK ||
			!strings.Contains(cfgRec.Body.String(), `"connectionsStorage":"file"`) ||
			!strings.Contains(cfgRec.Body.String(), `"keychainAvailable":true`) {
			t.Fatalf("unexpected /config response: code=%d body=%s", cfgRec.Code, cfgRec.Body.String())
		}

		// GET /api/v1/local/ssh returns 200 in local mode
		sshReq := httptest.NewRequest(http.MethodGet, "/api/v1/local/ssh", nil)
		sshReq.Host = "127.0.0.1:8080"
		sshRec := httptest.NewRecorder()
		h.ServeHTTP(sshRec, sshReq)
		if sshRec.Code != http.StatusOK {
			t.Fatalf("GET /api/v1/local/ssh = %d, body=%s", sshRec.Code, sshRec.Body.String())
		}

		// POST create connection with DB + SSH secrets stored in keychain
		createBody := `{"name":"Local Box","color":"emerald","engine":"mysql","transport":"tcp","host":"127.0.0.1","port":3306,"username":"root","password":"db-keychain-secret","rememberPassword":true,"ssh":{"enabled":true,"host":"bastion","port":22,"user":"deploy","authMethod":"key_file","privateKeyPath":"~/.ssh/id_ed25519","rememberSecret":true,"secret":"ssh-passphrase-secret"}}`
		createReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewBufferString(createBody))
		createReq.Host = "127.0.0.1:8080"
		createRec := httptest.NewRecorder()
		h.ServeHTTP(createRec, createReq)
		if createRec.Code != http.StatusOK {
			t.Fatalf("POST /api/v1/connections = %d, body=%s", createRec.Code, createRec.Body.String())
		}
		if strings.Contains(createRec.Body.String(), "db-keychain-secret") || strings.Contains(createRec.Body.String(), "ssh-passphrase-secret") {
			t.Fatalf("POST /api/v1/connections must never echo secrets: %s", createRec.Body.String())
		}
		var created struct {
			ID               string `json:"id"`
			Name             string `json:"name"`
			HasSavedPassword bool   `json:"hasSavedPassword"`
			SSH              *struct {
				HasSavedSecret bool `json:"hasSavedSecret"`
			} `json:"ssh"`
		}
		if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil || created.ID == "" {
			t.Fatalf("unexpected created connection: err=%v body=%s", err, createRec.Body.String())
		}
		if !created.HasSavedPassword || created.SSH == nil || !created.SSH.HasSavedSecret {
			t.Fatalf("expected hasSavedPassword & hasSavedSecret = true, got %+v", created)
		}

		// POST /api/v1/auth/login with connectionId and empty passwords resolves keychain secrets
		loginBody := `{"connectionId":"` + created.ID + `","label":"Local Box","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"","ssh":{"enabled":true,"host":"bastion","port":22,"user":"deploy","privateKeyPath":"~/.ssh/id_ed25519"}}`
		loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(loginBody))
		loginReq.Host = "127.0.0.1:8080"
		loginRec := httptest.NewRecorder()
		h.ServeHTTP(loginRec, loginReq)
		if loginRec.Code != http.StatusOK {
			t.Fatalf("POST /api/v1/auth/login = %d, body=%s", loginRec.Code, loginRec.Body.String())
		}
		if fc.lastConfig.Password != "db-keychain-secret" {
			t.Errorf("resolved DB password = %q, want db-keychain-secret", fc.lastConfig.Password)
		}
		if fc.lastConfig.SSH == nil || fc.lastConfig.SSH.Passphrase != "ssh-passphrase-secret" {
			t.Errorf("resolved SSH passphrase = %+v, want ssh-passphrase-secret", fc.lastConfig.SSH)
		}

		// PUT update connection preserves keychain password when blank
		putBody := `{"name":"Local Box Renamed","color":"blue","engine":"mysql","transport":"tcp","host":"127.0.0.1","port":3306,"username":"root","rememberPassword":true}`
		putReq := httptest.NewRequest(http.MethodPut, "/api/v1/connections/"+created.ID, bytes.NewBufferString(putBody))
		putReq.Host = "127.0.0.1:8080"
		putRec := httptest.NewRecorder()
		h.ServeHTTP(putRec, putReq)
		if putRec.Code != http.StatusOK || !strings.Contains(putRec.Body.String(), "Local Box Renamed") {
			t.Fatalf("PUT /api/v1/connections = %d, body=%s", putRec.Code, putRec.Body.String())
		}
		if val, err := memSec.Get(secrets.DBPasswordKey(created.ID)); err != nil || val != "db-keychain-secret" {
			t.Errorf("DB secret lost on PUT: (%q, %v)", val, err)
		}

		// POST duplicate
		dupReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections/"+created.ID+"/duplicate", nil)
		dupReq.Host = "127.0.0.1:8080"
		dupRec := httptest.NewRecorder()
		h.ServeHTTP(dupRec, dupReq)
		if dupRec.Code != http.StatusOK || !strings.Contains(dupRec.Body.String(), "(Copy)") {
			t.Fatalf("POST /duplicate = %d, body=%s", dupRec.Code, dupRec.Body.String())
		}

		// POST used
		usedReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections/"+created.ID+"/used", nil)
		usedReq.Host = "127.0.0.1:8080"
		usedRec := httptest.NewRecorder()
		h.ServeHTTP(usedRec, usedReq)
		if usedRec.Code != http.StatusOK || !strings.Contains(usedRec.Body.String(), `"lastUsedAt"`) {
			t.Fatalf("POST /used = %d, body=%s", usedRec.Code, usedRec.Body.String())
		}

		// GET list
		listReq := httptest.NewRequest(http.MethodGet, "/api/v1/connections", nil)
		listReq.Host = "127.0.0.1:8080"
		listRec := httptest.NewRecorder()
		h.ServeHTTP(listRec, listReq)
		if listRec.Code != http.StatusOK || !strings.Contains(listRec.Body.String(), `"Local Box Renamed"`) {
			t.Fatalf("GET /connections = %d, body=%s", listRec.Code, listRec.Body.String())
		}

		// DELETE created
		delReq := httptest.NewRequest(http.MethodDelete, "/api/v1/connections/"+created.ID, nil)
		delReq.Host = "127.0.0.1:8080"
		delRec := httptest.NewRecorder()
		h.ServeHTTP(delRec, delReq)
		if delRec.Code != http.StatusOK {
			t.Fatalf("DELETE /connections = %d, body=%s", delRec.Code, delRec.Body.String())
		}
	})

	t.Run("server mode rejects local SSH discovery and client key paths", func(t *testing.T) {
		fc := &fakeConn{}
		db.Register("mysql", &fakeDriver{conn: fc})

		cfg := config.DefaultConfig()
		cfg.Mode = config.ModeServer

		sessions := session.NewManager(time.Minute, time.Minute)
		defer sessions.CloseAll()
		h := NewHandler(&cfg, sessions, testLogger())

		cfgReq := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
		cfgRec := httptest.NewRecorder()
		h.ServeHTTP(cfgRec, cfgReq)
		if cfgRec.Code != http.StatusOK ||
			!strings.Contains(cfgRec.Body.String(), `"connectionsStorage":"browser"`) ||
			!strings.Contains(cfgRec.Body.String(), `"keychainAvailable":false`) {
			t.Fatalf("unexpected /config response: code=%d body=%s", cfgRec.Code, cfgRec.Body.String())
		}

		sshReq := httptest.NewRequest(http.MethodGet, "/api/v1/local/ssh", nil)
		sshRec := httptest.NewRecorder()
		h.ServeHTTP(sshRec, sshReq)
		if sshRec.Code != http.StatusForbidden {
			t.Fatalf("GET /api/v1/local/ssh in server mode = %d, want 403", sshRec.Code)
		}

		testBody := `{"engine":"mysql","host":"127.0.0.1","username":"root","ssh":{"enabled":true,"host":"bastion","user":"deploy","privateKeyPath":"~/.ssh/id_ed25519"}}`
		testReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/test", bytes.NewBufferString(testBody))
		testRec := httptest.NewRecorder()
		h.ServeHTTP(testRec, testReq)
		if testRec.Code != http.StatusForbidden {
			t.Fatalf("POST /api/v1/auth/test with privateKeyPath in server mode = %d, want 403 (body=%s)", testRec.Code, testRec.Body.String())
		}
	})
}

func TestMultiSessionSwitchingAndDisconnect(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()
	h := NewHandler(&cfg, sessions, testLogger())

	extractCookie := func(rec *httptest.ResponseRecorder, name string) *http.Cookie {
		for _, c := range rec.Result().Cookies() {
			if c.Name == name {
				return c
			}
		}
		return nil
	}

	login := func(body string, clientCookie *http.Cookie) (authResponse, *http.Cookie, *http.Cookie) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(body))
		req.Host = "127.0.0.1:8080"
		if clientCookie != nil {
			req.AddCookie(clientCookie)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST /api/v1/auth/login = %d, body=%s", rec.Code, rec.Body.String())
		}
		var resp authResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		return resp, extractCookie(rec, sessionCookieName), extractCookie(rec, clientCookieName)
	}

	// 1. Login to connection A.
	respA, sessCookieA, clientCookie := login(
		`{"connectionId":"conn-a","label":"Dev A","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`,
		nil,
	)
	if !respA.Connected || respA.Session == nil || respA.Session.ID == "" {
		t.Fatalf("unexpected login A response: %+v", respA)
	}
	if clientCookie == nil || clientCookie.Value == "" {
		t.Fatal("expected woodb_client cookie to be set")
	}
	if sessCookieA == nil || sessCookieA.Value == respA.Session.ID {
		t.Fatalf("session.id must not expose cookie secret")
	}
	idA := respA.Session.ID

	// 2. Login to connection B with same woodb_client cookie -> both stay alive.
	respB, sessCookieB, _ := login(
		`{"connectionId":"conn-b","label":"Staging B","engine":"mysql","host":"127.0.0.1","port":3307,"username":"root","password":"pw"}`,
		clientCookie,
	)
	if len(respB.Sessions) != 2 || respB.Session == nil || respB.Session.ID == idA {
		t.Fatalf("expected 2 live sessions with B active, got %+v", respB)
	}
	idB := respB.Session.ID

	// 3. GET /api/v1/auth/me reflects active B and both live sessions.
	meReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	meReq.Host = "127.0.0.1:8080"
	meReq.AddCookie(sessCookieB)
	meReq.AddCookie(clientCookie)
	meRec := httptest.NewRecorder()
	h.ServeHTTP(meRec, meReq)
	var meResp authResponse
	_ = json.Unmarshal(meRec.Body.Bytes(), &meResp)
	if !meResp.Connected || meResp.Session == nil || meResp.Session.ID != idB || len(meResp.Sessions) != 2 {
		t.Fatalf("unexpected /auth/me response: %+v", meResp)
	}

	// 4. Switch active session back to A using B's session + CSRF.
	actReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/sessions/"+idA+"/activate", nil)
	actReq.Host = "127.0.0.1:8080"
	actReq.AddCookie(sessCookieB)
	actReq.AddCookie(clientCookie)
	actReq.Header.Set(csrfHeaderName, respB.CSRFToken)
	actRec := httptest.NewRecorder()
	h.ServeHTTP(actRec, actReq)
	if actRec.Code != http.StatusOK {
		t.Fatalf("POST /activate = %d, body=%s", actRec.Code, actRec.Body.String())
	}
	var actResp authResponse
	_ = json.Unmarshal(actRec.Body.Bytes(), &actResp)
	if actResp.Session == nil || actResp.Session.ID != idA || len(actResp.Sessions) != 2 || actResp.CSRFToken == "" {
		t.Fatalf("unexpected activate response: %+v", actResp)
	}
	sessCookieActiveA := extractCookie(actRec, sessionCookieName)
	if sessCookieActiveA == nil || sessCookieActiveA.Value == sessCookieB.Value {
		t.Fatalf("expected session cookie updated to A")
	}

	// 5. Cross-client isolation: a second browser client cannot activate or delete A's public ID.
	respOther, sessCookieOther, clientCookieOther := login(
		`{"connectionId":"conn-other","label":"Other Client","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`,
		nil,
	)
	crossReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/sessions/"+idA+"/activate", nil)
	crossReq.Host = "127.0.0.1:8080"
	crossReq.AddCookie(sessCookieOther)
	crossReq.AddCookie(clientCookieOther)
	crossReq.Header.Set(csrfHeaderName, respOther.CSRFToken)
	crossRec := httptest.NewRecorder()
	h.ServeHTTP(crossRec, crossReq)
	if crossRec.Code != http.StatusNotFound {
		t.Fatalf("cross-client activate = %d, want 404", crossRec.Code)
	}

	crossDelReq := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/sessions/"+idA, nil)
	crossDelReq.Host = "127.0.0.1:8080"
	crossDelReq.AddCookie(sessCookieOther)
	crossDelReq.AddCookie(clientCookieOther)
	crossDelReq.Header.Set(csrfHeaderName, respOther.CSRFToken)
	crossDelRec := httptest.NewRecorder()
	h.ServeHTTP(crossDelRec, crossDelReq)
	if crossDelRec.Code != http.StatusNotFound {
		t.Fatalf("cross-client delete = %d, want 404", crossDelRec.Code)
	}

	// 6. Close inactive B while A remains active.
	delBReq := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/sessions/"+idB, nil)
	delBReq.Host = "127.0.0.1:8080"
	delBReq.AddCookie(sessCookieActiveA)
	delBReq.AddCookie(clientCookie)
	delBReq.Header.Set(csrfHeaderName, actResp.CSRFToken)
	delBRec := httptest.NewRecorder()
	h.ServeHTTP(delBRec, delBReq)
	if delBRec.Code != http.StatusOK {
		t.Fatalf("DELETE B = %d, body=%s", delBRec.Code, delBRec.Body.String())
	}
	var delBResp authResponse
	_ = json.Unmarshal(delBRec.Body.Bytes(), &delBResp)
	if !delBResp.Connected || delBResp.Session == nil || delBResp.Session.ID != idA || len(delBResp.Sessions) != 1 {
		t.Fatalf("unexpected DELETE inactive B response: %+v", delBResp)
	}

	// 7. Re-login B, then delete active B -> auto-promotes A.
	respB2, sessCookieB2, _ := login(
		`{"connectionId":"conn-b","label":"Staging B2","engine":"mysql","host":"127.0.0.1","port":3307,"username":"root","password":"pw"}`,
		clientCookie,
	)
	delActiveReq := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/sessions/"+respB2.Session.ID, nil)
	delActiveReq.Host = "127.0.0.1:8080"
	delActiveReq.AddCookie(sessCookieB2)
	delActiveReq.AddCookie(clientCookie)
	delActiveReq.Header.Set(csrfHeaderName, respB2.CSRFToken)
	delActiveRec := httptest.NewRecorder()
	h.ServeHTTP(delActiveRec, delActiveReq)
	if delActiveRec.Code != http.StatusOK {
		t.Fatalf("DELETE active B2 = %d, body=%s", delActiveRec.Code, delActiveRec.Body.String())
	}
	var delActiveResp authResponse
	_ = json.Unmarshal(delActiveRec.Body.Bytes(), &delActiveResp)
	if !delActiveResp.Connected || delActiveResp.Session == nil || delActiveResp.Session.ID != idA || len(delActiveResp.Sessions) != 1 {
		t.Fatalf("expected auto-promotion to A, got %+v", delActiveResp)
	}
	promotedCookie := extractCookie(delActiveRec, sessionCookieName)
	if promotedCookie == nil {
		t.Fatal("expected promoted woodb_session cookie")
	}

	// 8. Disconnect all via logout?all=true closes every session and clears cookies.
	logoutAllReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout?all=true", nil)
	logoutAllReq.Host = "127.0.0.1:8080"
	logoutAllReq.AddCookie(promotedCookie)
	logoutAllReq.AddCookie(clientCookie)
	logoutAllReq.Header.Set(csrfHeaderName, delActiveResp.CSRFToken)
	logoutAllRec := httptest.NewRecorder()
	h.ServeHTTP(logoutAllRec, logoutAllReq)
	if logoutAllRec.Code != http.StatusOK {
		t.Fatalf("POST /logout?all=true = %d, body=%s", logoutAllRec.Code, logoutAllRec.Body.String())
	}
	var logoutResp logoutResponse
	_ = json.Unmarshal(logoutAllRec.Body.Bytes(), &logoutResp)
	if !logoutResp.OK || logoutResp.Connected {
		t.Fatalf("unexpected logout?all=true response: %+v", logoutResp)
	}

	meAfterReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	meAfterReq.Host = "127.0.0.1:8080"
	meAfterReq.AddCookie(clientCookie)
	meAfterRec := httptest.NewRecorder()
	h.ServeHTTP(meAfterRec, meAfterReq)
	var meAfter authResponse
	_ = json.Unmarshal(meAfterRec.Body.Bytes(), &meAfter)
	if meAfter.Connected || len(meAfter.Sessions) != 0 {
		t.Fatalf("expected disconnected after logout?all=true, got %+v", meAfter)
	}
}
