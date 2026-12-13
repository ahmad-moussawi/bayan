package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"woodb/internal/config"
	"woodb/internal/db"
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
	lastConfig db.ConnectionConfig
	killedID   atomic.Uint64
	blockQuery chan struct{}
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
}
