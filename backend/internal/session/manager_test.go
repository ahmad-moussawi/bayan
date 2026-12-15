package session

import (
	"context"
	"io"
	"sync/atomic"
	"testing"
	"time"

	"woodb/internal/db"
)

type stubConn struct {
	closed    atomic.Bool
	killedID  atomic.Uint64
	killCalls atomic.Int32
}

func (s *stubConn) Ping(context.Context) error                       { return nil }
func (s *stubConn) Close() error                                     { s.closed.Store(true); return nil }
func (s *stubConn) Capabilities() db.Capabilities                    { return db.Capabilities{Engine: "mysql"} }
func (s *stubConn) ServerVersion(context.Context) (string, error)    { return "8.4.0", nil }
func (s *stubConn) SetPoolLimits(int, int)                           {}
func (s *stubConn) ListDatabases(context.Context) ([]db.DatabaseInfo, error) {
	return nil, nil
}
func (s *stubConn) ListCharsets(context.Context) ([]db.CharsetInfo, error) {
	return nil, nil
}
func (s *stubConn) CreateDatabase(context.Context, db.CreateDatabaseRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) DropDatabase(context.Context, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) ListObjects(context.Context, string) (*db.DatabaseObjects, error) {
	return nil, nil
}
func (s *stubConn) GetTableSchema(context.Context, string, string) (*db.TableSchema, error) {
	return nil, nil
}
func (s *stubConn) CreateTable(context.Context, db.CreateTableRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) AlterTable(context.Context, db.AlterTableRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) TableOperation(context.Context, db.TableOperationRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) ShowCreateTable(context.Context, string, string) (string, error) {
	return "", nil
}
func (s *stubConn) ListProgrammables(context.Context, string) (*db.DatabaseProgrammables, error) {
	return nil, nil
}
func (s *stubConn) ShowCreateProgrammable(context.Context, string, string, string) (string, error) {
	return "", nil
}
func (s *stubConn) DropProgrammable(context.Context, string, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) QueryRows(context.Context, db.RowQueryRequest) (*db.RowPage, error) {
	return nil, nil
}
func (s *stubConn) InsertRow(context.Context, string, string, map[string]any) (int64, error) {
	return 0, nil
}
func (s *stubConn) UpdateRow(context.Context, string, string, map[string]any, map[string]any) (int64, error) {
	return 0, nil
}
func (s *stubConn) DeleteRows(context.Context, string, string, []map[string]any) (int64, error) {
	return 0, nil
}
func (s *stubConn) ExecuteQuery(context.Context, db.ExecuteQueryRequest, func(uint64)) (*db.ExecuteQueryResponse, error) {
	return nil, nil
}
func (s *stubConn) KillQuery(_ context.Context, connID uint64) error {
	s.killedID.Store(connID)
	s.killCalls.Add(1)
	return nil
}
func (s *stubConn) Export(context.Context, db.ExportRequest, io.Writer) error { return nil }
func (s *stubConn) ImportSQL(context.Context, string, io.Reader, int64, bool, func(db.ImportProgress)) error {
	return nil
}
func (s *stubConn) ImportCSV(context.Context, string, string, io.Reader, int64, bool, func(db.ImportProgress)) error {
	return nil
}
func (s *stubConn) ExplainQuery(context.Context, string, string) (*db.ExplainResult, error) {
	return nil, nil
}
func (s *stubConn) GlobalSearch(context.Context, string, []string, int) ([]db.SearchResult, error) {
	return nil, nil
}
func (s *stubConn) ListUsers(context.Context) ([]db.UserAccount, error) { return nil, nil }
func (s *stubConn) ShowUserGrants(context.Context, string, string) ([]string, error) {
	return nil, nil
}
func (s *stubConn) CreateUser(context.Context, db.CreateUserRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) DropUser(context.Context, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) ChangePrivileges(context.Context, db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) ListProcesses(context.Context) ([]db.ProcessInfo, error) { return nil, nil }
func (s *stubConn) KillProcess(context.Context, uint64, bool) error         { return nil }
func (s *stubConn) ServerStatus(context.Context) (*db.ServerStatus, error)  { return nil, nil }
func (s *stubConn) ListVariables(context.Context, string) ([]db.ServerVariable, error) {
	return nil, nil
}
func (s *stubConn) SetGlobalVariable(context.Context, string, string, bool) (*db.DDLResult, error) {
	return nil, nil
}
func (s *stubConn) QuoteIdentifier(ident string) string { return "`" + ident + "`" }

func TestManagerLifecycleAndReaper(t *testing.T) {
	mgr := NewManager(40*time.Millisecond, 15*time.Millisecond)
	defer mgr.CloseAll()

	conn := &stubConn{}
	sess, err := mgr.Create(Meta{Engine: "mysql", Username: "root"}, conn)
	if err != nil {
		t.Fatal(err)
	}
	if len(sess.ID) != 64 || len(sess.CSRFToken) != 64 {
		t.Fatalf("unexpected token lengths: id=%d csrf=%d", len(sess.ID), len(sess.CSRFToken))
	}

	if _, ok := mgr.Get(sess.ID); !ok {
		t.Fatal("expected session to exist")
	}

	// Wait past TTL for background reaper
	deadline := time.Now().Add(500 * time.Millisecond)
	for time.Now().Before(deadline) {
		if conn.closed.Load() {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !conn.closed.Load() {
		t.Fatal("expected reaper to close idle session connection")
	}
	if _, ok := mgr.Get(sess.ID); ok {
		t.Fatal("expected expired session to be removed")
	}
}

func TestManagerQueryCancellation(t *testing.T) {
	mgr := NewManager(time.Minute, time.Minute)
	defer mgr.CloseAll()

	conn := &stubConn{}
	sess, err := mgr.Create(Meta{Engine: "mysql", Username: "root"}, conn)
	if err != nil {
		t.Fatal(err)
	}

	qCtx, cancel := context.WithCancel(context.Background())
	if err := mgr.RegisterQuery(sess.ID, "q-1", cancel); err != nil {
		t.Fatal(err)
	}
	mgr.SetQueryConnID(sess.ID, "q-1", 9876)

	if err := mgr.CancelQuery(context.Background(), sess.ID, "q-1"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-qCtx.Done():
	default:
		t.Fatal("expected query context to be cancelled")
	}
	if conn.killedID.Load() != 9876 {
		t.Errorf("killedID = %d, want 9876", conn.killedID.Load())
	}

	mgr.UnregisterQuery(sess.ID, "q-1")
	if err := mgr.CancelQuery(context.Background(), sess.ID, "q-1"); err != ErrQueryNotFound {
		t.Errorf("CancelQuery after unregister = %v, want ErrQueryNotFound", err)
	}

	mgr.Delete(sess.ID)
	if !conn.closed.Load() {
		t.Error("expected Delete to close conn")
	}
}

func TestMultiSessionPerClient(t *testing.T) {
	mgr := NewManager(time.Minute, time.Minute)
	defer mgr.CloseAll()

	c1 := &stubConn{}
	s1, err := mgr.CreateForClient("client-a", Meta{ConnectionID: "conn-1", Label: "Conn 1", Engine: "mysql", Username: "root"}, c1)
	if err != nil {
		t.Fatal(err)
	}
	if s1.PublicID == "" || s1.PublicID == s1.ID || s1.Meta.ID != s1.PublicID {
		t.Fatalf("unexpected PublicID: public=%q id=%q meta=%q", s1.PublicID, s1.ID, s1.Meta.ID)
	}

	c2 := &stubConn{}
	s2, err := mgr.CreateForClient("client-a", Meta{ConnectionID: "conn-2", Label: "Conn 2", Engine: "mysql", Username: "root"}, c2)
	if err != nil {
		t.Fatal(err)
	}

	cOther := &stubConn{}
	sOther, err := mgr.CreateForClient("client-b", Meta{ConnectionID: "conn-1", Label: "Other", Engine: "mysql", Username: "root"}, cOther)
	if err != nil {
		t.Fatal(err)
	}

	// ListByClient preserves creation order and isolates across clients.
	listA := mgr.ListByClient("client-a")
	if len(listA) != 2 || listA[0].PublicID != s1.PublicID || listA[1].PublicID != s2.PublicID {
		t.Fatalf("ListByClient(client-a) = %+v, want [s1, s2]", listA)
	}
	if got := mgr.ListByClient("client-b"); len(got) != 1 || got[0].PublicID != sOther.PublicID {
		t.Fatalf("ListByClient(client-b) = %+v, want [sOther]", got)
	}

	// Replacing the same ConnectionID closes the previous connection for that client only.
	c1New := &stubConn{}
	s1New, err := mgr.CreateForClient("client-a", Meta{ConnectionID: "conn-1", Label: "Conn 1 Reopened", Engine: "mysql", Username: "root"}, c1New)
	if err != nil {
		t.Fatal(err)
	}
	if !c1.closed.Load() {
		t.Error("expected replaced connection c1 to be closed")
	}
	if cOther.closed.Load() {
		t.Error("did not expect other client's connection to close")
	}

	// Cross-client GetByPublicID is denied.
	if _, ok := mgr.GetByPublicID("client-b", s1New.PublicID); ok {
		t.Error("expected GetByPublicID across clients to fail")
	}
	if got, ok := mgr.GetByPublicID("client-a", s2.PublicID); !ok || got.ID != s2.ID {
		t.Fatalf("GetByPublicID(client-a, s2) = (%v, %v), want s2", got, ok)
	}

	// Eviction when exceeding MaxSessionsPerClient.
	for i := 0; i < MaxSessionsPerClient; i++ {
		c := &stubConn{}
		if _, err := mgr.CreateForClient("client-a", Meta{Label: "Extra", Engine: "mysql", Username: "root"}, c); err != nil {
			t.Fatal(err)
		}
	}
	if got := len(mgr.ListByClient("client-a")); got != MaxSessionsPerClient {
		t.Fatalf("client-a session count = %d, want MaxSessionsPerClient (%d)", got, MaxSessionsPerClient)
	}

	// DeleteByClient closes every session for client-a without touching client-b.
	if closed := mgr.DeleteByClient("client-a"); closed != MaxSessionsPerClient {
		t.Fatalf("DeleteByClient closed %d sessions, want %d", closed, MaxSessionsPerClient)
	}
	if len(mgr.ListByClient("client-a")) != 0 {
		t.Fatal("expected 0 remaining sessions for client-a")
	}
	if cOther.closed.Load() {
		t.Fatal("did not expect client-b session to be closed")
	}
}

func TestMultiSessionSiblingKeepAlive(t *testing.T) {
	mgr := NewManager(80*time.Millisecond, time.Minute)
	defer mgr.CloseAll()

	c1 := &stubConn{}
	s1, err := mgr.CreateForClient("client-a", Meta{ConnectionID: "conn-1", Label: "Conn 1", Engine: "mysql", Username: "root"}, c1)
	if err != nil {
		t.Fatal(err)
	}
	c2 := &stubConn{}
	s2, err := mgr.CreateForClient("client-a", Meta{ConnectionID: "conn-2", Label: "Conn 2", Engine: "mysql", Username: "root"}, c2)
	if err != nil {
		t.Fatal(err)
	}

	time.Sleep(50 * time.Millisecond)
	if _, ok := mgr.Get(s2.ID); !ok {
		t.Fatal("expected s2 to still be alive")
	}
	time.Sleep(50 * time.Millisecond)
	if _, ok := mgr.Get(s1.ID); !ok {
		t.Fatal("expected sibling s1 LastUsedAt to be refreshed by s2 usage")
	}
}
