package session

import (
	"context"
	"io"
	"sync/atomic"
	"testing"
	"time"

	"bayan/internal/db"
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
func (s *stubConn) BatchTableOperation(context.Context, db.BatchTableOperationRequest) (*db.DDLResult, error) {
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
func (s *stubConn) QueryColumnValues(context.Context, db.ColumnValuesRequest) (*db.ColumnValuesResult, error) {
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

func TestManagerPublicIDAndGlobalCap(t *testing.T) {
	mgr := NewManager(time.Minute, time.Minute)
	defer mgr.CloseAll()
	mgr.SetMaxSessions(2)

	c1 := &stubConn{}
	s1, err := mgr.Create(Meta{ConnectionID: "conn-1", Label: "Conn 1", Engine: "mysql", Username: "root"}, c1)
	if err != nil {
		t.Fatal(err)
	}
	if s1.PublicID == "" || s1.PublicID == s1.ID || s1.Meta.ID != s1.PublicID {
		t.Fatalf("unexpected PublicID: public=%q id=%q meta=%q", s1.PublicID, s1.ID, s1.Meta.ID)
	}

	c2 := &stubConn{}
	s2, err := mgr.Create(Meta{ConnectionID: "conn-2", Label: "Conn 2", Engine: "mysql", Username: "root"}, c2)
	if err != nil {
		t.Fatal(err)
	}

	// Touch s1 so s2 becomes the least-recently-used session.
	time.Sleep(5 * time.Millisecond)
	if _, ok := mgr.Get(s1.ID); !ok {
		t.Fatal("expected s1 to be active")
	}

	c3 := &stubConn{}
	s3, err := mgr.Create(Meta{ConnectionID: "conn-3", Label: "Conn 3", Engine: "mysql", Username: "root"}, c3)
	if err != nil {
		t.Fatal(err)
	}

	if !c2.closed.Load() {
		t.Error("expected oldest session c2 to be evicted and closed when exceeding maxSessions")
	}
	if c1.closed.Load() || c3.closed.Load() {
		t.Error("did not expect s1 or newly created s3 to be evicted")
	}
	if _, ok := mgr.Get(s2.ID); ok {
		t.Error("expected evicted session s2 to be removed")
	}
	if _, ok := mgr.Get(s3.ID); !ok {
		t.Error("expected s3 to remain active")
	}
}

func TestExportTrackerProgressAndCancel(t *testing.T) {
	mgr := NewManager(time.Minute, time.Minute)
	defer mgr.CloseAll()

	sess, err := mgr.Create(Meta{Engine: "mysql", Username: "root"}, &stubConn{})
	if err != nil {
		t.Fatal(err)
	}

	tr, err := mgr.GetOrCreateExport(sess.ID, "exp-1")
	if err != nil {
		t.Fatal(err)
	}

	var cancelled atomic.Bool
	tr.SetCancel(func() { cancelled.Store(true) })

	_, ch, done, unsub := tr.Subscribe()
	defer unsub()
	if done {
		t.Fatal("expected tracker not to be done initially")
	}

	tr.Update(db.ExportProgress{
		ExportID:     "exp-1",
		Phase:        "running",
		CurrentTable: "orders",
		TablesDone:   0,
		TotalTables:  2,
		RowsExported: 150,
	})
	tr.Update(db.ExportProgress{
		ExportID:     "exp-1",
		Phase:        "done",
		CurrentTable: "users",
		TablesDone:   2,
		TotalTables:  2,
		RowsExported: 300,
		BytesWritten: 4096,
	})

	var phases []string
	for p := range ch {
		phases = append(phases, p.Phase)
	}
	if len(phases) != 2 || phases[0] != "running" || phases[1] != "done" {
		t.Fatalf("unexpected subscriber phases: %v", phases)
	}

	// Late subscriber gets retained terminal snapshot immediately.
	initial, ch2, done2, unsub2 := tr.Subscribe()
	defer unsub2()
	if !done2 || ch2 != nil || initial == nil || initial.Phase != "done" || initial.BytesWritten != 4096 {
		t.Fatalf("unexpected late subscriber state: initial=%+v ch=%v done=%v", initial, ch2, done2)
	}

	// CancelExport works on active exports and returns ErrExportNotFound for missing IDs.
	if err := mgr.CancelExport(sess.ID, "exp-1"); err != nil {
		t.Fatalf("CancelExport error: %v", err)
	}
	if !cancelled.Load() {
		t.Error("expected cancel callback to have fired")
	}
	if err := mgr.CancelExport(sess.ID, "does-not-exist"); err != ErrExportNotFound {
		t.Fatalf("CancelExport(missing) = %v, want ErrExportNotFound", err)
	}
}

func TestSetOnCloseCallback(t *testing.T) {
	mgr := NewManager(time.Minute, time.Minute)
	var closedIDs []string
	mgr.SetOnClose(func(s *Session) {
		closedIDs = append(closedIDs, s.ID)
	})

	s1, err := mgr.Create(Meta{Label: "one", Engine: "sqlite"}, &stubConn{})
	if err != nil {
		t.Fatal(err)
	}
	s2, err := mgr.Create(Meta{Label: "two", Engine: "sqlite"}, &stubConn{})
	if err != nil {
		t.Fatal(err)
	}

	mgr.Delete(s1.ID)
	if len(closedIDs) != 1 || closedIDs[0] != s1.ID {
		t.Fatalf("after Delete, closedIDs = %v, want [%s]", closedIDs, s1.ID)
	}

	mgr.CloseAll()
	if len(closedIDs) != 2 || closedIDs[1] != s2.ID {
		t.Fatalf("after CloseAll, closedIDs = %v, want [%s %s]", closedIDs, s1.ID, s2.ID)
	}
}
