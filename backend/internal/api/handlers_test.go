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

	"bayan/internal/config"
	"bayan/internal/db"
	"bayan/internal/secrets"
	"bayan/internal/session"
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
	lastConfig        db.ConnectionConfig
	lastSearchDBs     []string
	lastBatchReq      db.BatchTableOperationRequest
	lastExportReq     db.ExportRequest
	lastRowQueryReq   db.RowQueryRequest
	lastColValuesReq  db.ColumnValuesRequest
	killedID          atomic.Uint64
	blockQuery        chan struct{}
	importEntered     chan struct{}
	importRelease     chan struct{}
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
	return []db.DatabaseInfo{{Name: "bayan_dev", Charset: "utf8mb4"}}, nil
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
		Objects: []db.ObjectSummary{{
			Name:        "users",
			Type:        "table",
			Engine:      "InnoDB",
			Rows:        2,
			DataLength:  16384,
			IndexLength: 8192,
			DataFree:    4096,
			TotalSize:   24576,
			Collation:   "utf8mb4_0900_ai_ci",
			Comment:     "Primary users table",
		}},
		Columns: map[string][]string{"users": {"id", "email"}},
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
func (f *fakeConn) BatchTableOperation(_ context.Context, req db.BatchTableOperationRequest) (*db.DDLResult, error) {
	f.lastBatchReq = req
	return &db.DDLResult{SQL: req.Action + " " + strings.Join(req.Tables, ", "), Executed: !req.Preview}, nil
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
	f.lastRowQueryReq = req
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
func (f *fakeConn) QueryColumnValues(_ context.Context, req db.ColumnValuesRequest) (*db.ColumnValuesResult, error) {
	f.lastColValuesReq = req
	return &db.ColumnValuesResult{
		Column: req.Column,
		Values: []db.ColumnValueOption{
			{Value: "1", Label: "Acme Corp", Count: 5},
			{Value: "2", Label: "Beta LLC", Count: 3},
		},
		NullCount: 1,
		Related: &db.RelatedTableInfo{
			Table:            "accounts",
			ReferencedColumn: "id",
			DisplayColumn:    firstNonEmpty(req.DisplayColumn, "name"),
			Columns:          []string{"id", "name", "code"},
		},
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
	f.lastExportReq = req
	if req.OnProgress != nil {
		req.OnProgress(db.ExportProgress{
			Phase:           "running",
			CurrentTable:    "users",
			TablesDone:      0,
			TotalTables:     1,
			RowsExported:    1,
			ApproxTotalRows: 1,
		})
	}
	switch req.Format {
	case "csv":
		_, _ = io.WriteString(w, "id,email\n1,alice@example.com\n")
	case "json":
		_, _ = io.WriteString(w, `[{"id":1,"email":"alice@example.com"}]`)
	default:
		_, _ = io.WriteString(w, "-- SQL export for "+req.Database+"\nSELECT 1;\n")
	}
	if req.OnProgress != nil {
		req.OnProgress(db.ExportProgress{
			Phase:           "running",
			CurrentTable:    "users",
			TablesDone:      1,
			TotalTables:     1,
			RowsExported:    1,
			ApproxTotalRows: 1,
		})
	}
	return nil
}
func (f *fakeConn) ImportSQL(ctx context.Context, _ string, r io.Reader, totalBytes int64, _ bool, onProgress func(db.ImportProgress)) error {
	n, _ := io.Copy(io.Discard, r)
	if f.importEntered != nil {
		close(f.importEntered)
	}
	ctrl := db.ImportControllerFromContext(ctx)
	if f.importRelease != nil {
		select {
		case <-f.importRelease:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if ctrl != nil {
		if err := ctrl.Wait(ctx, func() {
			if onProgress != nil {
				onProgress(db.ImportProgress{Phase: "paused", Processed: 1, BytesRead: n, TotalBytes: totalBytes})
			}
		}, func() {
			if onProgress != nil {
				onProgress(db.ImportProgress{Phase: "running", Processed: 1, BytesRead: n, TotalBytes: totalBytes})
			}
		}); err != nil {
			return err
		}
	}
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
		{Kind: "table", Database: "bayan_dev", Table: "users", Name: "users", Detail: "InnoDB"},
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
		objReq := httptest.NewRequest(http.MethodGet, "/api/v1/databases/bayan_dev/objects", nil)
		objReq.AddCookie(sessionCookie)
		objRec := httptest.NewRecorder()
		h.ServeHTTP(objRec, objReq)
		if objRec.Code != http.StatusOK {
			t.Fatalf("objects status = %d, body=%s", objRec.Code, objRec.Body.String())
		}
		var objResp db.DatabaseObjects
		if err := json.Unmarshal(objRec.Body.Bytes(), &objResp); err != nil {
			t.Fatalf("unmarshal objects response: %v", err)
		}
		if len(objResp.Objects) != 1 ||
			objResp.Objects[0].DataLength != 16384 ||
			objResp.Objects[0].IndexLength != 8192 ||
			objResp.Objects[0].DataFree != 4096 ||
			objResp.Objects[0].TotalSize != 24576 ||
			objResp.Objects[0].Collation != "utf8mb4_0900_ai_ci" {
			t.Fatalf("unexpected object size metadata: %+v", objResp.Objects)
		}

		req := httptest.NewRequest(http.MethodGet, "/api/v1/databases/bayan_dev/tables/users/rows?page=1&pageSize=25&rawSelect=id%2C+email&rawWhere=id+%3E+5+or+id+%3C+100", nil)
		req.AddCookie(sessionCookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("rows status = %d, body=%s", rec.Code, rec.Body.String())
		}
		if fc.lastRowQueryReq.RawSelect != "id, email" {
			t.Fatalf("RawSelect = %q, want %q", fc.lastRowQueryReq.RawSelect, "id, email")
		}
		if fc.lastRowQueryReq.RawWhere != "id > 5 or id < 100" {
			t.Fatalf("RawWhere = %q, want %q", fc.lastRowQueryReq.RawWhere, "id > 5 or id < 100")
		}
	}

	// 5. Mutating request without CSRF is rejected (403)
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/databases/bayan_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"x@y.com"}}`))
		req.AddCookie(sessionCookie)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("missing CSRF status = %d, want 403", rec.Code)
		}
	}

	// 6. Mutating request with CSRF succeeds
	{
		req := httptest.NewRequest(http.MethodPost, "/api/v1/databases/bayan_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"x@y.com"}}`))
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
		req := httptest.NewRequest(http.MethodPost, "/api/v1/query/execute", bytes.NewBufferString(`{"queryId":"q-test","database":"bayan_dev","sql":"SELECT 1"}`))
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

	insReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases/bayan_dev/tables/users/rows", bytes.NewBufferString(`{"values":{"email":"a@b.com"}}`))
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
		req := httptest.NewRequest(http.MethodGet, "/api/v1/transfer/export?database=bayan_dev&format=sql&gzip=true", nil)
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
		if !strings.Contains(string(raw), "SQL export for bayan_dev") {
			t.Errorf("unexpected decompressed export: %q", string(raw))
		}
	}

	// 2. Import SQL via multipart SSE
	{
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		_ = mw.WriteField("database", "bayan_dev")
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
		req := httptest.NewRequest(http.MethodPost, "/api/v1/query/explain", bytes.NewBufferString(`{"database":"bayan_dev","sql":"SELECT * FROM users"}`))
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
		req := httptest.NewRequest(http.MethodGet, "/api/v1/search?q=users&db=bayan_dev&db=analytics", nil)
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
		if len(fc.lastSearchDBs) != 2 || fc.lastSearchDBs[0] != "bayan_dev" || fc.lastSearchDBs[1] != "analytics" {
			t.Errorf("expected search db filters [bayan_dev analytics], got %#v", fc.lastSearchDBs)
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

func TestSingleSessionSwitchAndSecurityGuards(t *testing.T) {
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

	login := func(body string, prevCookie *http.Cookie) (authResponse, *http.Cookie) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(body))
		req.Host = "127.0.0.1:8080"
		if prevCookie != nil {
			req.AddCookie(prevCookie)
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
		return resp, extractCookie(rec, sessionCookieName)
	}

	// 1. Login to connection A.
	respA, sessCookieA := login(
		`{"connectionId":"conn-a","label":"Dev A","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`,
		nil,
	)
	if !respA.Connected || respA.Session == nil || respA.Session.ID == "" {
		t.Fatalf("unexpected login A response: %+v", respA)
	}
	if sessCookieA == nil || sessCookieA.Value == respA.Session.ID {
		t.Fatalf("session.id must not expose cookie secret")
	}

	// 2. Switching to connection B via login closes connection A cleanly.
	respB, sessCookieB := login(
		`{"connectionId":"conn-b","label":"Staging B","engine":"mysql","host":"127.0.0.1","port":3307,"username":"root","password":"pw"}`,
		sessCookieA,
	)
	if !respB.Connected || respB.Session == nil || respB.Session.ID == respA.Session.ID {
		t.Fatalf("expected fresh session B, got %+v", respB)
	}
	if sessCookieB == nil || sessCookieB.Value == sessCookieA.Value {
		t.Fatal("expected updated session cookie for B")
	}

	oldReq := httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil)
	oldReq.Host = "127.0.0.1:8080"
	oldReq.AddCookie(sessCookieA)
	oldRec := httptest.NewRecorder()
	h.ServeHTTP(oldRec, oldReq)
	if oldRec.Code != http.StatusUnauthorized {
		t.Fatalf("previous session A cookie status = %d, want 401", oldRec.Code)
	}

	// 3. X-Bayan-Session-ID mismatch rejects stale requests with 409 Conflict, matching succeeds.
	mismatchReq := httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil)
	mismatchReq.Host = "127.0.0.1:8080"
	mismatchReq.AddCookie(sessCookieB)
	mismatchReq.Header.Set(sessionIDHeaderName, respA.Session.ID)
	mismatchRec := httptest.NewRecorder()
	h.ServeHTTP(mismatchRec, mismatchReq)
	if mismatchRec.Code != http.StatusConflict {
		t.Fatalf("mismatched %s status = %d, want 409", sessionIDHeaderName, mismatchRec.Code)
	}

	matchReq := httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil)
	matchReq.Host = "127.0.0.1:8080"
	matchReq.AddCookie(sessCookieB)
	matchReq.Header.Set(sessionIDHeaderName, respB.Session.ID)
	matchRec := httptest.NewRecorder()
	h.ServeHTTP(matchRec, matchReq)
	if matchRec.Code != http.StatusOK {
		t.Fatalf("matching %s status = %d, want 200", sessionIDHeaderName, matchRec.Code)
	}

	// 4. sameOriginGuard + Content-Type checks reject cross-origin or text/plain mutations.
	evilOriginReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewBufferString(`{}`))
	evilOriginReq.Host = "127.0.0.1:8080"
	evilOriginReq.Header.Set("Origin", "https://evil.example")
	evilOriginRec := httptest.NewRecorder()
	h.ServeHTTP(evilOriginRec, evilOriginReq)
	if evilOriginRec.Code != http.StatusForbidden {
		t.Fatalf("cross-origin POST /connections status = %d, want 403", evilOriginRec.Code)
	}

	crossSiteReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewBufferString(`{}`))
	crossSiteReq.Host = "127.0.0.1:8080"
	crossSiteReq.Header.Set("Sec-Fetch-Site", "cross-site")
	crossSiteRec := httptest.NewRecorder()
	h.ServeHTTP(crossSiteRec, crossSiteReq)
	if crossSiteRec.Code != http.StatusForbidden {
		t.Fatalf("Sec-Fetch-Site cross-site POST status = %d, want 403", crossSiteRec.Code)
	}

	plainCtReq := httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewBufferString(`{}`))
	plainCtReq.Host = "127.0.0.1:8080"
	plainCtReq.Header.Set("Origin", "http://127.0.0.1:8080")
	plainCtReq.Header.Set("Sec-Fetch-Site", "same-origin")
	plainCtReq.Header.Set("Content-Type", "text/plain")
	plainCtRec := httptest.NewRecorder()
	h.ServeHTTP(plainCtRec, plainCtReq)
	if plainCtRec.Code != http.StatusBadRequest {
		t.Fatalf("text/plain POST /connections status = %d, want 400", plainCtRec.Code)
	}
}

func TestImportPauseAndResumeEndpoints(t *testing.T) {
	fc := &fakeConn{
		importEntered: make(chan struct{}),
		importRelease: make(chan struct{}),
	}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()
	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		bytes.NewBufferString(`{"label":"Local","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}

	var sessCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessCookie = c
			break
		}
	}
	var authResp authResponse
	if err := json.Unmarshal(loginRec.Body.Bytes(), &authResp); err != nil {
		t.Fatal(err)
	}

	authPost := func(path string, contentType string, body io.Reader) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, body)
		req.Host = "127.0.0.1:8080"
		req.AddCookie(sessCookie)
		req.Header.Set("X-Bayan-CSRF", authResp.CSRFToken)
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Unknown importId returns 404.
	if rec := authPost("/api/v1/transfer/import/missing-id/pause", "application/json", bytes.NewBufferString(`{}`)); rec.Code != http.StatusNotFound {
		t.Fatalf("pause missing import = %d, want 404", rec.Code)
	}

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	_ = mw.WriteField("importId", "imp-test-1")
	_ = mw.WriteField("database", "bayan_dev")
	_ = mw.WriteField("format", "sql")
	fw, _ := mw.CreateFormFile("file", "dump.sql")
	_, _ = fw.Write([]byte("SELECT 1;"))
	_ = mw.Close()

	impDone := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		impDone <- authPost("/api/v1/transfer/import", mw.FormDataContentType(), &body)
	}()

	select {
	case <-fc.importEntered:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for import to start")
	}

	pauseRec := authPost("/api/v1/transfer/import/imp-test-1/pause", "application/json", bytes.NewBufferString(`{}`))
	if pauseRec.Code != http.StatusOK || !strings.Contains(pauseRec.Body.String(), `"paused":true`) {
		t.Fatalf("pause import = %d body=%s", pauseRec.Code, pauseRec.Body.String())
	}

	close(fc.importRelease)
	time.Sleep(25 * time.Millisecond)

	resumeRec := authPost("/api/v1/transfer/import/imp-test-1/resume", "application/json", bytes.NewBufferString(`{}`))
	if resumeRec.Code != http.StatusOK || !strings.Contains(resumeRec.Body.String(), `"resumed":true`) {
		t.Fatalf("resume import = %d body=%s", resumeRec.Code, resumeRec.Body.String())
	}

	impRec := <-impDone
	if impRec.Code != http.StatusOK {
		t.Fatalf("import status = %d body=%s", impRec.Code, impRec.Body.String())
	}
	sse := impRec.Body.String()
	if !strings.Contains(sse, `"phase":"paused"`) || !strings.Contains(sse, `"phase":"done"`) {
		t.Fatalf("expected paused and done SSE events, got:\n%s", sse)
	}
}

func TestBatchTableOperationsAndAdvancedExportParams(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()
	h := NewHandler(&cfg, sessions, testLogger())

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		bytes.NewBufferString(`{"label":"Local","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}

	var sessCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessCookie = c
			break
		}
	}
	var authResp authResponse
	if err := json.Unmarshal(loginRec.Body.Bytes(), &authResp); err != nil {
		t.Fatal(err)
	}

	batchReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases/bayan_dev/tables/batch-operations",
		bytes.NewBufferString(`{"tables":["orders","users"],"action":"truncate","ignoreForeignKeys":true,"preview":false}`))
	batchReq.Host = "127.0.0.1:8080"
	batchReq.AddCookie(sessCookie)
	batchReq.Header.Set("X-Bayan-CSRF", authResp.CSRFToken)
	batchReq.Header.Set("Content-Type", "application/json")
	batchRec := httptest.NewRecorder()
	h.ServeHTTP(batchRec, batchReq)
	if batchRec.Code != http.StatusOK {
		t.Fatalf("batch-operations status = %d body=%s", batchRec.Code, batchRec.Body.String())
	}
	if fc.lastBatchReq.Action != "truncate" || !fc.lastBatchReq.IgnoreForeignKeys || len(fc.lastBatchReq.Tables) != 2 {
		t.Fatalf("unexpected lastBatchReq: %+v", fc.lastBatchReq)
	}

	expReq := httptest.NewRequest(http.MethodGet,
		"/api/v1/transfer/export?database=bayan_dev&format=sql&dropTable=false&createIfNotExists=true&createDatabase=true&disableForeignKeys=false&lockTables=true&insertMode=insert_ignore&completeInserts=false&singleTransaction=true&includeAutoInc=false",
		nil)
	expReq.Host = "127.0.0.1:8080"
	expReq.AddCookie(sessCookie)
	expRec := httptest.NewRecorder()
	h.ServeHTTP(expRec, expReq)
	if expRec.Code != http.StatusOK {
		t.Fatalf("export status = %d body=%s", expRec.Code, expRec.Body.String())
	}
	gotExp := fc.lastExportReq
	if gotExp.DropTable == nil || *gotExp.DropTable ||
		!gotExp.CreateIfNotExists || !gotExp.CreateDatabase ||
		gotExp.DisableForeignKeys == nil || *gotExp.DisableForeignKeys ||
		!gotExp.LockTables || gotExp.InsertMode != "insert_ignore" ||
		gotExp.CompleteInserts == nil || *gotExp.CompleteInserts ||
		!gotExp.SingleTransaction ||
		gotExp.IncludeAutoInc == nil || *gotExp.IncludeAutoInc {
		t.Fatalf("unexpected parsed ExportRequest: %+v", gotExp)
	}

	// Browser export with exportId populates retained progress SSE stream and supports cancel endpoint.
	expProgReq := httptest.NewRequest(http.MethodGet, "/api/v1/transfer/export?database=bayan_dev&format=sql&exportId=exp-test-1", nil)
	expProgReq.Host = "127.0.0.1:8080"
	expProgReq.AddCookie(sessCookie)
	expProgRec := httptest.NewRecorder()
	h.ServeHTTP(expProgRec, expProgReq)
	if expProgRec.Code != http.StatusOK {
		t.Fatalf("export with exportId status = %d body=%s", expProgRec.Code, expProgRec.Body.String())
	}

	sseReq := httptest.NewRequest(http.MethodGet, "/api/v1/transfer/export/exp-test-1/progress", nil)
	sseReq.Host = "127.0.0.1:8080"
	sseReq.AddCookie(sessCookie)
	sseRec := httptest.NewRecorder()
	h.ServeHTTP(sseRec, sseReq)
	if sseRec.Code != http.StatusOK {
		t.Fatalf("export progress SSE status = %d body=%s", sseRec.Code, sseRec.Body.String())
	}
	sseBody := sseRec.Body.String()
	if !strings.Contains(sseBody, "event: complete") || !strings.Contains(sseBody, `"phase":"done"`) {
		t.Fatalf("expected SSE done snapshot, got: %s", sseBody)
	}

	cancelExpReq := httptest.NewRequest(http.MethodPost, "/api/v1/transfer/export/exp-test-1/cancel", nil)
	cancelExpReq.Host = "127.0.0.1:8080"
	cancelExpReq.AddCookie(sessCookie)
	cancelExpReq.Header.Set("X-Bayan-CSRF", authResp.CSRFToken)
	cancelExpRec := httptest.NewRecorder()
	h.ServeHTTP(cancelExpRec, cancelExpReq)
	if cancelExpRec.Code != http.StatusOK || !strings.Contains(cancelExpRec.Body.String(), `"cancelled":true`) {
		t.Fatalf("cancel export status = %d body=%s", cancelExpRec.Code, cancelExpRec.Body.String())
	}
}

func TestQueryColumnValuesEndpoint(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})
	cfg := &config.Config{Mode: config.ModeLocal, ReadOnly: true}
	sessions := session.NewManager(15*time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandlerWithSecrets(cfg, sessions, secrets.DisabledStore{}, nil)

	// Log in as read-only session
	loginBody := `{"engine":"mysql","host":"127.0.0.1","port":3306,"username":"ro"}`
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(loginBody))
	loginReq.Host = "127.0.0.1:8080"
	loginReq.Header.Set("Content-Type", "application/json")
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	var authResp struct {
		CSRFToken string `json:"csrfToken"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &authResp); err != nil {
		t.Fatal(err)
	}
	var sessCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessCookie = c
		}
	}
	if sessCookie == nil {
		t.Fatal("missing session cookie")
	}

	payload := `{
		"schema": "public",
		"search": "ac",
		"limit": 50,
		"displayColumn": "code",
		"rawWhere": "id > 0",
		"filters": [{"column":"status","operator":"=","value":"paid","includeNull":true}],
		"lookupValues": ["1","2"]
	}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/databases/app/tables/invoices/columns/account_id/values", strings.NewReader(payload))
	req.Host = "127.0.0.1:8080"
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Bayan-CSRF", authResp.CSRFToken)
	req.AddCookie(sessCookie)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}

	got := fc.lastColValuesReq
	if got.Database != "app" || got.Schema != "public" || got.Table != "invoices" || got.Column != "account_id" ||
		got.Search != "ac" || got.Limit != 50 || got.DisplayColumn != "code" || got.RawWhere != "id > 0" ||
		len(got.Filters) != 1 || !got.Filters[0].IncludeNull || len(got.LookupValues) != 2 {
		t.Fatalf("unexpected ColumnValuesRequest forwarded: %+v", got)
	}

	var resp db.ColumnValuesResult
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.Related == nil || resp.Related.DisplayColumn != "code" || resp.NullCount != 1 || len(resp.Values) != 2 {
		t.Fatalf("unexpected response payload: %+v", resp)
	}

	// Empty POST body is also allowed
	emptyReq := httptest.NewRequest(http.MethodPost, "/api/v1/databases/app/tables/invoices/columns/status/values", nil)
	emptyReq.Host = "127.0.0.1:8080"
	emptyReq.Header.Set("X-Bayan-CSRF", authResp.CSRFToken)
	emptyReq.AddCookie(sessCookie)
	emptyRec := httptest.NewRecorder()
	h.ServeHTTP(emptyRec, emptyReq)
	if emptyRec.Code != http.StatusOK {
		t.Fatalf("empty POST status = %d body=%s", emptyRec.Code, emptyRec.Body.String())
	}
}

func TestHandleQueryRowsGroupByAndAggregates(t *testing.T) {
	fc := &fakeConn{}
	db.Register("mysql", &fakeDriver{conn: fc})
	cfg := &config.Config{Mode: config.ModeLocal, ReadOnly: true}
	sessions := session.NewManager(15*time.Minute, time.Minute)
	defer sessions.CloseAll()

	h := NewHandlerWithSecrets(cfg, sessions, secrets.DisabledStore{}, nil)

	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"engine":"mysql","host":"127.0.0.1","port":3306,"username":"ro"}`))
	loginReq.Host = "127.0.0.1:8080"
	loginReq.Header.Set("Content-Type", "application/json")
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", loginRec.Code, loginRec.Body.String())
	}
	var sessCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessCookie = c
		}
	}
	if sessCookie == nil {
		t.Fatal("missing session cookie")
	}

	// Valid groupBy & aggregates params are forwarded
	req := httptest.NewRequest(
		http.MethodGet,
		`/api/v1/databases/app/tables/orders/rows?page=1&pageSize=25&groupBy=%5B%7B%22column%22%3A%22created_at%22%2C%22granularity%22%3A%22month%22%7D%5D&aggregates=%5B%7B%22fn%22%3A%22SUM%22%2C%22column%22%3A%22amount%22%7D%5D`,
		nil,
	)
	req.Host = "127.0.0.1:8080"
	req.AddCookie(sessCookie)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	got := fc.lastRowQueryReq
	if len(got.GroupBy) != 1 || got.GroupBy[0].Column != "created_at" || got.GroupBy[0].Granularity != "month" {
		t.Fatalf("unexpected groupBy forwarded: %+v", got.GroupBy)
	}
	if len(got.Aggregates) != 1 || got.Aggregates[0].Fn != "SUM" || got.Aggregates[0].Column != "amount" {
		t.Fatalf("unexpected aggregates forwarded: %+v", got.Aggregates)
	}

	// Malformed groupBy -> 400
	badGB := httptest.NewRequest(http.MethodGet, `/api/v1/databases/app/tables/orders/rows?groupBy=not-json`, nil)
	badGB.Host = "127.0.0.1:8080"
	badGB.AddCookie(sessCookie)
	badGBRec := httptest.NewRecorder()
	h.ServeHTTP(badGBRec, badGB)
	if badGBRec.Code != http.StatusBadRequest || !strings.Contains(badGBRec.Body.String(), "invalid_group_by") {
		t.Fatalf("expected 400 invalid_group_by, got %d %s", badGBRec.Code, badGBRec.Body.String())
	}

	// Malformed aggregates -> 400
	badAgg := httptest.NewRequest(http.MethodGet, `/api/v1/databases/app/tables/orders/rows?aggregates=not-json`, nil)
	badAgg.Host = "127.0.0.1:8080"
	badAgg.AddCookie(sessCookie)
	badAggRec := httptest.NewRecorder()
	h.ServeHTTP(badAggRec, badAgg)
	if badAggRec.Code != http.StatusBadRequest || !strings.Contains(badAggRec.Body.String(), "invalid_aggregates") {
		t.Fatalf("expected 400 invalid_aggregates, got %d %s", badAggRec.Code, badAggRec.Body.String())
	}
}
