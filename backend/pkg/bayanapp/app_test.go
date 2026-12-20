package bayanapp

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bayan/internal/api"
	"bayan/internal/config"
	"bayan/internal/db"
	"bayan/internal/secrets"
	"bayan/internal/session"
)

type noopDriver struct {
	conn db.Conn
}

func (d *noopDriver) Engine() string { return "mysql" }
func (d *noopDriver) Open(context.Context, db.ConnectionConfig) (db.Conn, error) {
	return d.conn, nil
}

type noopConn struct{}

func (noopConn) Ping(context.Context) error                    { return nil }
func (noopConn) Close() error                                  { return nil }
func (noopConn) SetPoolLimits(int, int)                        {}
func (noopConn) ServerVersion(context.Context) (string, error) { return "8.4.0", nil }
func (noopConn) QuoteIdentifier(ident string) string           { return "`" + ident + "`" }
func (noopConn) Capabilities() db.Capabilities {
	return db.Capabilities{Engine: "mysql", Hierarchy: "db-table"}
}
func (noopConn) ListDatabases(context.Context) ([]db.DatabaseInfo, error) { return nil, nil }
func (noopConn) ListCharsets(context.Context) ([]db.CharsetInfo, error)  { return nil, nil }
func (noopConn) CreateDatabase(context.Context, db.CreateDatabaseRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) DropDatabase(context.Context, string, bool) (*db.DDLResult, error) { return nil, nil }
func (noopConn) ListObjects(context.Context, string) (*db.DatabaseObjects, error) {
	return nil, nil
}
func (noopConn) GetTableSchema(context.Context, string, string) (*db.TableSchema, error) {
	return nil, nil
}
func (noopConn) CreateTable(context.Context, db.CreateTableRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) AlterTable(context.Context, db.AlterTableRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) TableOperation(context.Context, db.TableOperationRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) BatchTableOperation(context.Context, db.BatchTableOperationRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) ShowCreateTable(context.Context, string, string) (string, error) { return "", nil }
func (noopConn) ListProgrammables(context.Context, string) (*db.DatabaseProgrammables, error) {
	return nil, nil
}
func (noopConn) ShowCreateProgrammable(context.Context, string, string, string) (string, error) {
	return "", nil
}
func (noopConn) DropProgrammable(context.Context, string, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) QueryRows(context.Context, db.RowQueryRequest) (*db.RowPage, error) {
	return nil, nil
}
func (noopConn) QueryColumnValues(context.Context, db.ColumnValuesRequest) (*db.ColumnValuesResult, error) {
	return nil, nil
}
func (noopConn) InsertRow(context.Context, string, string, map[string]any) (int64, error) {
	return 0, nil
}
func (noopConn) UpdateRow(context.Context, string, string, map[string]any, map[string]any) (int64, error) {
	return 0, nil
}
func (noopConn) DeleteRows(context.Context, string, string, []map[string]any) (int64, error) {
	return 0, nil
}
func (noopConn) ExecuteQuery(context.Context, db.ExecuteQueryRequest, func(uint64)) (*db.ExecuteQueryResponse, error) {
	return nil, nil
}
func (noopConn) KillQuery(context.Context, uint64) error { return nil }
func (noopConn) Export(_ context.Context, req db.ExportRequest, w io.Writer) error {
	_, err := io.WriteString(w, "-- desktop export "+req.Database+"\n")
	return err
}
func (noopConn) ImportSQL(context.Context, string, io.Reader, int64, bool, func(db.ImportProgress)) error {
	return nil
}
func (noopConn) ImportCSV(context.Context, string, string, io.Reader, int64, bool, func(db.ImportProgress)) error {
	return nil
}
func (noopConn) ExplainQuery(context.Context, string, string) (*db.ExplainResult, error) {
	return nil, nil
}
func (noopConn) GlobalSearch(context.Context, string, []string, int) ([]db.SearchResult, error) {
	return nil, nil
}
func (noopConn) ListUsers(context.Context) ([]db.UserAccount, error)          { return nil, nil }
func (noopConn) ShowUserGrants(context.Context, string, string) ([]string, error) { return nil, nil }
func (noopConn) CreateUser(context.Context, db.CreateUserRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) DropUser(context.Context, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) ChangePrivileges(context.Context, db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (noopConn) ListProcesses(context.Context) ([]db.ProcessInfo, error)        { return nil, nil }
func (noopConn) KillProcess(context.Context, uint64, bool) error               { return nil }
func (noopConn) ServerStatus(context.Context) (*db.ServerStatus, error)        { return nil, nil }
func (noopConn) ListVariables(context.Context, string) ([]db.ServerVariable, error) {
	return nil, nil
}
func (noopConn) SetGlobalVariable(context.Context, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}

func TestDesktopSessionBridgeAndNativeTransfer(t *testing.T) {
	db.Register("mysql", &noopDriver{conn: noopConn{}})

	tmpDir := t.TempDir()
	saveTarget := filepath.Join(tmpDir, "export.sql")
	pickTarget := filepath.Join(tmpDir, "import.sql")
	if err := os.WriteFile(pickTarget, []byte("SELECT 1;"), 0o600); err != nil {
		t.Fatal(err)
	}

	cfg := config.DefaultConfig()
	cfg.Mode = config.ModeLocal
	cfg.ConnectionsFile = filepath.Join(tmpDir, "connections.yaml")

	sessions := session.NewManager(time.Minute, time.Minute)
	defer sessions.CloseAll()

	var openedURL string
	inner := api.NewHandlerWithOptions(&cfg, sessions, api.HandlerOptions{
		Secrets: secrets.DisabledStore{},
		Desktop: &api.DesktopHooks{
			SaveFile: func(string) (string, error) { return saveTarget, nil },
			OpenFile: func(string) (string, error) { return pickTarget, nil },
			OpenURL: func(target string) error {
				openedURL = target
				return nil
			},
		},
	}, nil)
	handler := newDesktopSessionBridge(inner)

	// External Host header and external Origin are rejected with 403.
	evilReq := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	evilReq.Host = "evil.example"
	evilRec := httptest.NewRecorder()
	handler.ServeHTTP(evilRec, evilReq)
	if evilRec.Code != http.StatusForbidden {
		t.Fatalf("evil host status = %d, want 403", evilRec.Code)
	}

	evilOriginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		bytes.NewBufferString(`{"label":"Evil","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`))
	evilOriginReq.Host = "wails"
	evilOriginReq.Header.Set("Origin", "https://evil.example")
	evilOriginRec := httptest.NewRecorder()
	handler.ServeHTTP(evilOriginRec, evilOriginReq)
	if evilOriginRec.Code != http.StatusForbidden {
		t.Fatalf("evil origin status = %d, want 403", evilOriginRec.Code)
	}

	// macOS/Linux Wails production host ("wails") and opaque "null" Origin are accepted.
	wailsHostReq := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	wailsHostReq.Host = "wails"
	wailsHostRec := httptest.NewRecorder()
	handler.ServeHTTP(wailsHostRec, wailsHostReq)
	if wailsHostRec.Code != http.StatusOK || !strings.Contains(wailsHostRec.Body.String(), `"desktop":true`) {
		t.Fatalf("wails host /config response: code=%d body=%s", wailsHostRec.Code, wailsHostRec.Body.String())
	}

	nullOriginLoginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		bytes.NewBufferString(`{"label":"Desktop","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`))
	nullOriginLoginReq.Host = "wails"
	nullOriginLoginReq.Header.Set("Origin", "null")
	nullOriginLoginRec := httptest.NewRecorder()
	handler.ServeHTTP(nullOriginLoginRec, nullOriginLoginReq)
	if nullOriginLoginRec.Code != http.StatusOK {
		t.Fatalf("null origin login status = %d body=%s", nullOriginLoginRec.Code, nullOriginLoginRec.Body.String())
	}

	// wails.localhost /config reports desktop=true.
	cfgReq := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	cfgReq.Host = "wails.localhost"
	cfgRec := httptest.NewRecorder()
	handler.ServeHTTP(cfgRec, cfgReq)
	if cfgRec.Code != http.StatusOK || !strings.Contains(cfgRec.Body.String(), `"desktop":true`) {
		t.Fatalf("unexpected /config response: code=%d body=%s", cfgRec.Code, cfgRec.Body.String())
	}

	// Login from wails://wails.localhost origin captures session cookie in bridge.
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login",
		bytes.NewBufferString(`{"label":"Desktop","engine":"mysql","host":"127.0.0.1","port":3306,"username":"root","password":"pw"}`))
	loginReq.Host = "wails.localhost"
	loginReq.Header.Set("Origin", "wails://wails.localhost")
	loginRec := httptest.NewRecorder()
	handler.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status = %d body=%s", loginRec.Code, loginRec.Body.String())
	}
	var loginPayload struct {
		CSRFToken string `json:"csrfToken"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginPayload); err != nil {
		t.Fatal(err)
	}

	// Subsequent desktop export works WITHOUT attaching browser Cookie header because bridge injects it.
	expReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/export",
		bytes.NewBufferString(`{"database":"app","format":"sql"}`))
	expReq.Host = "wails.localhost"
	expReq.Header.Set("Origin", "wails://wails.localhost")
	expReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	expRec := httptest.NewRecorder()
	handler.ServeHTTP(expRec, expReq)
	if expRec.Code != http.StatusOK || !strings.Contains(expRec.Body.String(), saveTarget) {
		t.Fatalf("desktop export = %d body=%s", expRec.Code, expRec.Body.String())
	}
	exportedBytes, err := os.ReadFile(saveTarget)
	if err != nil || !strings.Contains(string(exportedBytes), "-- desktop export app") {
		t.Fatalf("saved file content unexpected: %q err=%v", string(exportedBytes), err)
	}

	// Streaming desktop export (Accept: text/event-stream) emits SSE complete event with savedPath.
	streamExpReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/export",
		bytes.NewBufferString(`{"database":"app","format":"sql","exportId":"exp-desk-1","stream":true}`))
	streamExpReq.Host = "wails.localhost"
	streamExpReq.Header.Set("Origin", "wails://wails.localhost")
	streamExpReq.Header.Set("Accept", "text/event-stream")
	streamExpReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	streamExpRec := httptest.NewRecorder()
	handler.ServeHTTP(streamExpRec, streamExpReq)
	if streamExpRec.Code != http.StatusOK || !strings.Contains(streamExpRec.Body.String(), "event: complete") || !strings.Contains(streamExpRec.Body.String(), saveTarget) {
		t.Fatalf("streaming desktop export = %d body=%s", streamExpRec.Code, streamExpRec.Body.String())
	}

	// Desktop file picker returns token and size without sending multipart bytes.
	pickReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/pick-import-file", bytes.NewBufferString(`{}`))
	pickReq.Host = "wails.localhost"
	pickReq.Header.Set("Origin", "wails://wails.localhost")
	pickReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	pickRec := httptest.NewRecorder()
	handler.ServeHTTP(pickRec, pickReq)
	if pickRec.Code != http.StatusOK || !strings.Contains(pickRec.Body.String(), `"fileToken":"file-`) {
		t.Fatalf("pick-import-file = %d body=%s", pickRec.Code, pickRec.Body.String())
	}

	// Desktop open-url invokes OpenURL for valid http/https URLs and rejects unsafe schemes.
	openOkReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/open-url", bytes.NewBufferString(`{"url":"http://127.0.0.1:4000/docs"}`))
	openOkReq.Host = "wails.localhost"
	openOkReq.Header.Set("Origin", "wails://wails.localhost")
	openOkReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	openOkRec := httptest.NewRecorder()
	handler.ServeHTTP(openOkRec, openOkReq)
	if openOkRec.Code != http.StatusOK || openedURL != "http://127.0.0.1:4000/docs" {
		t.Fatalf("open-url ok = %d opened=%q body=%s", openOkRec.Code, openedURL, openOkRec.Body.String())
	}
	for _, bad := range []string{`{"url":"file:///etc/passwd"}`, `{"url":"javascript:alert(1)"}`} {
		badReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/open-url", bytes.NewBufferString(bad))
		badReq.Host = "wails.localhost"
		badReq.Header.Set("Origin", "wails://wails.localhost")
		badReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
		badRec := httptest.NewRecorder()
		handler.ServeHTTP(badRec, badReq)
		if badRec.Code != http.StatusBadRequest {
			t.Fatalf("open-url %s = %d, want 400", bad, badRec.Code)
		}
	}

	// Logout clears stored bridge cookie so follow-up /desktop/export returns 401.
	logoutReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", bytes.NewBufferString(`{}`))
	logoutReq.Host = "wails.localhost"
	logoutReq.Header.Set("Origin", "wails://wails.localhost")
	logoutReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	logoutRec := httptest.NewRecorder()
	handler.ServeHTTP(logoutRec, logoutReq)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("logout = %d body=%s", logoutRec.Code, logoutRec.Body.String())
	}

	unauthReq := httptest.NewRequest(http.MethodPost, "/api/v1/desktop/export",
		bytes.NewBufferString(`{"database":"app","format":"sql"}`))
	unauthReq.Host = "wails.localhost"
	unauthReq.Header.Set("X-Bayan-CSRF", loginPayload.CSRFToken)
	unauthRec := httptest.NewRecorder()
	handler.ServeHTTP(unauthRec, unauthReq)
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("post-logout export status = %d, want 401", unauthRec.Code)
	}
}
