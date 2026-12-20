package sqlite

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bayan/internal/db"
)

func openTestSQLite(t *testing.T, dbPath string, createIfMissing, readOnly bool) *Conn {
	t.Helper()
	drv := &Driver{}
	conn, err := drv.Open(context.Background(), db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        dbPath,
		CreateIfMissing: createIfMissing,
		ReadOnly:        readOnly,
	})
	if err != nil {
		t.Fatalf("Open(%q, create=%v, ro=%v): %v", dbPath, createIfMissing, readOnly, err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn.(*Conn)
}

func TestOpenCreateIfMissingAndReadOnly(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()
	missingPath := filepath.Join(tmpDir, "missing.sqlite")

	drv := &Driver{}
	if _, err := drv.Open(ctx, db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        missingPath,
		CreateIfMissing: false,
	}); !errors.Is(err, db.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for missing file when createIfMissing=false, got %v", err)
	}
	if _, statErr := os.Stat(missingPath); !os.IsNotExist(statErr) {
		t.Fatalf("expected missing file not to be created when createIfMissing=false")
	}

	c := openTestSQLite(t, missingPath, true, false)
	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL); INSERT INTO items(name) VALUES ('one');`,
	}, nil); err != nil {
		t.Fatalf("seed writable db: %v", err)
	}
	_ = c.Close()

	ro := openTestSQLite(t, missingPath, false, true)
	if _, err := ro.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `INSERT INTO items(name) VALUES ('blocked');`,
		ReadOnly: true,
	}, nil); !errors.Is(err, db.ErrReadOnly) {
		t.Fatalf("expected ErrReadOnly on INSERT in read-only mode, got %v", err)
	}

	// Even if ExecuteQuery is invoked without req.ReadOnly on a read-only connection, ExecuteQuery enforces ErrReadOnly
	// and PRAGMA query_only=1 also rejects direct writes on the underlying sql.DB.
	if _, err := ro.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `INSERT INTO items(name) VALUES ('blocked2');`,
	}, nil); !errors.Is(err, db.ErrReadOnly) {
		t.Fatalf("expected ErrReadOnly on INSERT on read-only connection even with req.ReadOnly=false, got %v", err)
	}
	if _, err := ro.db.ExecContext(ctx, `INSERT INTO items(name) VALUES ('blocked3')`); err == nil {
		t.Fatal("expected PRAGMA query_only=1 to reject direct write on read-only connection")
	}
}

func TestSplitStatementsTriggerAndNestedCase(t *testing.T) {
	script := `
-- Leading comment
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, note TEXT);
CREATE TRIGGER trg_after_item AFTER INSERT ON items
BEGIN
  INSERT INTO audit_log(note)
  SELECT CASE WHEN NEW.id > 0 THEN 'pos;semi' ELSE 'zero' END;
  UPDATE audit_log SET note = note || ';done' WHERE id = last_insert_rowid();
END;
/* Trailing block comment; ignored */
SELECT COUNT(*) FROM audit_log;
`
	stmts := SplitStatements(script)
	if len(stmts) != 3 {
		t.Fatalf("got %d statements, want 3: %#v", len(stmts), stmts)
	}
	if !strings.Contains(stmts[1], "CREATE TRIGGER trg_after_item") || !strings.Contains(stmts[1], "END") {
		t.Fatalf("trigger statement split prematurely: %q", stmts[1])
	}
}

func TestMetadataCRUDAndWithoutRowID(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "crud.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	res, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE users (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				email TEXT NOT NULL UNIQUE,
				status TEXT NOT NULL DEFAULT 'active',
				full_label TEXT GENERATED ALWAYS AS (email || ':' || status) VIRTUAL,
				raw_bin BLOB
			);
			CREATE TABLE kv (
				k TEXT PRIMARY KEY,
				v TEXT NOT NULL
			) WITHOUT ROWID;
			CREATE TABLE logs (
				msg TEXT,
				payload BLOB
			);
			INSERT INTO users(email, raw_bin) VALUES ('a@example.com', X'deadbeef');
			INSERT INTO kv(k, v) VALUES ('theme', 'dark');
			INSERT INTO logs(msg, payload) VALUES ('boot', X'01020304');
		`,
	}, nil)
	if err != nil {
		t.Fatalf("ExecuteQuery setup err: %v", err)
	}
	for _, r := range res.Results {
		if r.Error != "" {
			t.Fatalf("setup stmt error in %q: %s", r.Statement, r.Error)
		}
	}

	dbs, err := c.ListDatabases(ctx)
	if err != nil || len(dbs) == 0 || dbs[0].Name != "main" {
		t.Fatalf("ListDatabases = (%+v, %v)", dbs, err)
	}
	objs, err := c.ListObjects(ctx, "main")
	if err != nil || len(objs.Objects) < 3 {
		t.Fatalf("ListObjects = (%+v, %v)", objs, err)
	}
	schema, err := c.GetTableSchema(ctx, "main", "users")
	if err != nil {
		t.Fatalf("GetTableSchema users: %v", err)
	}
	var sawAutoInc, sawGen bool
	for _, col := range schema.Columns {
		if col.Name == "id" && col.AutoIncrement && col.Key == "PRI" {
			sawAutoInc = true
		}
		if col.Name == "full_label" && strings.Contains(col.Extra, "GENERATED") {
			sawGen = true
		}
	}
	if !sawAutoInc || !sawGen {
		t.Fatalf("expected AutoInc and GENERATED column in users schema: %+v", schema.Columns)
	}

	// Row CRUD on PK table
	if n, err := c.InsertRow(ctx, "main", "users", map[string]any{"email": "b@example.com", "status": "pending"}); err != nil || n != 1 {
		t.Fatalf("InsertRow users: n=%d err=%v", n, err)
	}
	if n, err := c.UpdateRow(ctx, "main", "users", map[string]any{"id": int64(1)}, map[string]any{"status": "verified"}); err != nil || n != 1 {
		t.Fatalf("UpdateRow users: n=%d err=%v", n, err)
	}
	page, err := c.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "users", Page: 1, PageSize: 10, SortColumn: "id", SortDir: "ASC"})
	if err != nil || page.TotalRows != 2 {
		t.Fatalf("QueryRows users: page=%+v err=%v", page, err)
	}

	// Row CRUD on PK-less table with BLOB placeholder key fallback via rowid
	if n, err := c.UpdateRow(ctx, "main", "logs", map[string]any{"msg": "boot", "payload": "[BLOB 4 bytes]"}, map[string]any{"msg": "updated"}); err != nil || n != 1 {
		t.Fatalf("UpdateRow logs rowid fallback: n=%d err=%v", n, err)
	}
	if n, err := c.DeleteRows(ctx, "main", "kv", []map[string]any{{"k": "theme"}}); err != nil || n != 1 {
		t.Fatalf("DeleteRows kv WITHOUT ROWID: n=%d err=%v", n, err)
	}
}

func TestTwelveStepRebuildAndForeignKeyRollback(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "rebuild.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	setup, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE parents (id INTEGER PRIMARY KEY);
			INSERT INTO parents VALUES (1), (2);
			CREATE TABLE orders (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				parent_id INTEGER,
				code TEXT NOT NULL DEFAULT 'active',
				amount INTEGER NOT NULL DEFAULT 0,
				CONSTRAINT fk_orders_parent FOREIGN KEY (parent_id) REFERENCES parents(id) ON DELETE CASCADE
			);
			CREATE INDEX idx_orders_code ON orders(code);
			CREATE TABLE audit (msg TEXT);
			CREATE TRIGGER trg_orders_ins AFTER INSERT ON orders
			BEGIN
				INSERT INTO audit VALUES (NEW.code);
			END;
			INSERT INTO orders(parent_id, code, amount) VALUES (1, 'ord-1', 100);
		`,
	}, nil)
	if err != nil {
		t.Fatalf("setup rebuild db: %v", err)
	}
	for _, r := range setup.Results {
		if r.Error != "" {
			t.Fatalf("setup stmt error: %s", r.Error)
		}
	}

	// 1) Pure column rename uses fast RENAME COLUMN
	renameRes, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database: "main",
		Table:    "orders",
		Action:   "modify_column",
		Column: &db.ColumnSpec{
			Name:     "amount",
			NewName:  "total_cents",
			Type:     "INTEGER",
			Nullable: false,
			Default:  ptrString("0"),
		},
		Preview: true,
	})
	if err != nil || !strings.Contains(renameRes.SQL, `RENAME COLUMN "amount" TO "total_cents"`) {
		t.Fatalf("expected fast RENAME COLUMN preview, got (%+v, %v)", renameRes, err)
	}

	// 2) Modify column type + nullable while keeping existing `'active'` default intact via 12-step rebuild!
	rebuildPreview, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database: "main",
		Table:    "orders",
		Action:   "modify_column",
		Column: &db.ColumnSpec{
			Name:     "code",
			Type:     "VARCHAR(64)",
			Nullable: true,
			Default:  ptrString(`'active'`),
		},
		Preview: true,
	})
	if err != nil || !strings.Contains(rebuildPreview.SQL, "-- 12-step SQLite table rebuild") {
		t.Fatalf("expected 12-step rebuild preview, got (%+v, %v)", rebuildPreview, err)
	}
	if strings.Contains(rebuildPreview.SQL, `'''active'''`) {
		t.Fatalf("default literal was double-quoted in rebuild DDL:\n%s", rebuildPreview.SQL)
	}

	execRes, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database: "main",
		Table:    "orders",
		Action:   "modify_column",
		Column: &db.ColumnSpec{
			Name:     "code",
			Type:     "VARCHAR(64)",
			Nullable: true,
			Default:  ptrString(`'active'`),
		},
	})
	if err != nil || !execRes.Executed {
		t.Fatalf("execute 12-step rebuild err=%v res=%+v", err, execRes)
	}

	// Verify data, index, trigger, and FK survived rebuild cleanly.
	afterSchema, err := c.GetTableSchema(ctx, "main", "orders")
	if err != nil {
		t.Fatalf("GetTableSchema after rebuild: %v", err)
	}
	var sawVarchar, sawIdx bool
	for _, col := range afterSchema.Columns {
		if col.Name == "code" && col.Type == "VARCHAR(64)" && col.Nullable && col.Default != nil && *col.Default == `'active'` {
			sawVarchar = true
		}
	}
	for _, idx := range afterSchema.Indexes {
		if idx.Name == "idx_orders_code" {
			sawIdx = true
		}
	}
	if !sawVarchar || !sawIdx || len(afterSchema.ForeignKeys) != 1 {
		t.Fatalf("rebuild lost schema metadata: cols=%+v idx=%+v fks=%+v", afterSchema.Columns, afterSchema.Indexes, afterSchema.ForeignKeys)
	}
	progs, err := c.ListProgrammables(ctx, "main")
	if err != nil || len(progs.Triggers) != 1 {
		t.Fatalf("expected trigger preserved after 12-step rebuild, got %+v err=%v", progs, err)
	}

	// 3) Adding a foreign key that existing rows violate must fail & roll back cleanly!
	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE cats (id INTEGER PRIMARY KEY); ALTER TABLE orders ADD COLUMN cat_id INTEGER; UPDATE orders SET cat_id = 999;`,
	}, nil); err != nil {
		t.Fatalf("prepare invalid FK row: %v", err)
	}
	if _, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database: "main",
		Table:    "orders",
		Action:   "add_fk",
		ForeignKey: &db.ForeignKeySpec{
			Name:             "fk_orders_cat",
			Column:           "cat_id",
			ReferencedTable:  "cats",
			ReferencedColumn: "id",
			OnDelete:         "RESTRICT",
		},
	}); err == nil {
		t.Fatal("expected add_fk on orphaned cat_id=999 to fail and roll back")
	}
	// Original row must still exist after failed rebuild rollback.
	rowPage, err := c.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "orders", Page: 1, PageSize: 10})
	if err != nil || rowPage.TotalRows != 1 {
		t.Fatalf("expected row intact after rolled-back rebuild, got page=%+v err=%v", rowPage, err)
	}

	// 4) Drop FK via 12-step rebuild succeeds.
	if _, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database:       "main",
		Table:          "orders",
		Action:         "drop_fk",
		ForeignKeyName: afterSchema.ForeignKeys[0].Name,
	}); err != nil {
		t.Fatalf("drop_fk rebuild err: %v", err)
	}
}

func TestEmulatedTruncateMaintenanceAndTransferRoundTrip(t *testing.T) {
	ctx := context.Background()
	srcFile := filepath.Join(t.TempDir(), "src.sqlite")
	src := openTestSQLite(t, srcFile, true, false)

	caps := src.Capabilities()
	if !caps.TableOps.SupportsTruncate || !caps.TableOps.RestartIdentity || caps.TableOps.TruncateNote == "" {
		t.Fatalf("expected SQLite TableOps Truncate emulation capabilities & note, got %+v", caps.TableOps)
	}

	if _, err := src.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL, data BLOB);
			CREATE VIEW v_notes AS SELECT id, body FROM notes;
			INSERT INTO notes(body, data) VALUES ('hello', X'cafe'), ('world', X'babe');
		`,
	}, nil); err != nil {
		t.Fatalf("seed transfer db: %v", err)
	}

	// Export SQL (with triggers/views/sequences/BLOBs), CSV, and JSON
	var sqlDump, csvDump, jsonDump bytes.Buffer
	if err := src.Export(ctx, db.ExportRequest{
		Database:         "main",
		Format:           "sql",
		IncludeStructure: true,
		IncludeData:      true,
		InsertMode:       "insert_ignore",
	}, &sqlDump); err != nil {
		t.Fatalf("Export SQL: %v", err)
	}
	if !strings.Contains(sqlDump.String(), "INSERT OR IGNORE INTO") || !strings.Contains(sqlDump.String(), "X'cafe'") || !strings.Contains(sqlDump.String(), "sqlite_sequence") {
		t.Fatalf("unexpected SQLite export:\n%s", sqlDump.String())
	}

	if err := src.Export(ctx, db.ExportRequest{Database: "main", Tables: []string{"notes"}, Format: "csv"}, &csvDump); err != nil {
		t.Fatalf("Export CSV: %v", err)
	}
	if err := src.Export(ctx, db.ExportRequest{Database: "main", Tables: []string{"notes"}, Format: "json"}, &jsonDump); err != nil {
		t.Fatalf("Export JSON: %v", err)
	}
	var parsedJSON []map[string]any
	if err := json.Unmarshal(jsonDump.Bytes(), &parsedJSON); err != nil || len(parsedJSON) != 2 {
		t.Fatalf("JSON export invalid: len=%d err=%v body=%s", len(parsedJSON), err, jsonDump.String())
	}

	// Emulated Truncate with RestartIdentity clears rows AND sqlite_sequence.
	truncPreview, err := src.TableOperation(ctx, db.TableOperationRequest{
		Database:        "main",
		Table:           "notes",
		Action:          "truncate",
		RestartIdentity: true,
		Preview:         true,
	})
	if err != nil || !strings.Contains(truncPreview.SQL, "Emulated TRUNCATE") || !strings.Contains(truncPreview.SQL, "sqlite_sequence") {
		t.Fatalf("unexpected truncate preview: (%+v, %v)", truncPreview, err)
	}
	if _, err := src.TableOperation(ctx, db.TableOperationRequest{
		Database:        "main",
		Table:           "notes",
		Action:          "truncate",
		RestartIdentity: true,
	}); err != nil {
		t.Fatalf("execute emulated truncate: %v", err)
	}
	if _, err := src.InsertRow(ctx, "main", "notes", map[string]any{"body": "reset"}); err != nil {
		t.Fatalf("insert after sequence reset: %v", err)
	}
	afterReset, err := src.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "notes", Page: 1, PageSize: 10})
	if err != nil || afterReset.TotalRows != 1 || afterReset.Rows[0][0] != int64(1) {
		t.Fatalf("expected row id=1 after RestartIdentity truncate, got %+v err=%v", afterReset, err)
	}

	// Import exported SQL into a fresh database
	dstFile := filepath.Join(t.TempDir(), "dst.sqlite")
	dst := openTestSQLite(t, dstFile, true, false)
	if err := dst.ImportSQL(ctx, "main", bytes.NewReader(sqlDump.Bytes()), int64(sqlDump.Len()), true, nil); err != nil {
		t.Fatalf("ImportSQL: %v", err)
	}
	imported, err := dst.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "notes", Page: 1, PageSize: 10})
	if err != nil || imported.TotalRows != 2 {
		t.Fatalf("expected 2 imported rows, got %+v err=%v", imported, err)
	}

	// Database maintenance, EXPLAIN QUERY PLAN, GlobalSearch, ServerStatus & PRAGMAs
	for _, op := range []string{"vacuum", "analyze", "reindex", "optimize", "integrity_check", "quick_check", "foreign_key_check"} {
		if _, err := dst.DatabaseOperation(ctx, db.DatabaseOperationRequest{Database: "main", Action: op}); err != nil {
			t.Fatalf("DatabaseOperation(%s): %v", op, err)
		}
	}
	exp, err := dst.ExplainQuery(ctx, "main", "SELECT * FROM notes WHERE id = 1")
	if err != nil || len(exp.Rows) == 0 {
		t.Fatalf("ExplainQuery: (%+v, %v)", exp, err)
	}
	srch, err := dst.GlobalSearch(ctx, "notes", []string{"main"}, 20)
	if err != nil || len(srch) == 0 {
		t.Fatalf("GlobalSearch: (%+v, %v)", srch, err)
	}
	if st, err := dst.ServerStatus(ctx); err != nil || st.Metrics["sqlite_version"] == "" && st.Metrics["version"] == "" {
		t.Fatalf("ServerStatus: (%+v, %v)", st, err)
	}
	vars, err := dst.ListVariables(ctx, "cache")
	if err != nil || len(vars) == 0 {
		t.Fatalf("ListVariables: (%+v, %v)", vars, err)
	}
	if _, err := dst.SetGlobalVariable(ctx, "cache_size", "-4000", false); err != nil {
		t.Fatalf("SetGlobalVariable PRAGMA: %v", err)
	}
}

func TestCorruptFileAndMemoryIsolation(t *testing.T) {
	ctx := context.Background()
	corruptPath := filepath.Join(t.TempDir(), "corrupt.sqlite")
	if err := os.WriteFile(corruptPath, []byte("this is definitely not a sqlite file"), 0o600); err != nil {
		t.Fatal(err)
	}
	drv := &Driver{}
	if _, err := drv.Open(ctx, db.ConnectionConfig{
		Engine:   db.EngineSQLite,
		Database: corruptPath,
	}); err == nil {
		t.Fatal("expected Open on corrupt non-SQLite file to fail")
	}

	// Two concurrent :memory: connections must be isolated from each other.
	mem1 := openTestSQLite(t, ":memory:", false, false)
	mem2 := openTestSQLite(t, ":memory:", false, false)
	if _, err := mem1.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE iso_only (id INTEGER PRIMARY KEY); INSERT INTO iso_only VALUES (1);`,
	}, nil); err != nil {
		t.Fatalf("create in mem1: %v", err)
	}
	objs, err := mem2.ListObjects(ctx, "main")
	if err != nil {
		t.Fatalf("ListObjects mem2: %v", err)
	}
	if len(objs.Objects) != 0 {
		t.Fatalf("expected isolated :memory: db for mem2, got objects: %+v", objs.Objects)
	}
}

func TestBlobPrimaryKeyAndReadOnlyPragmaGuard(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "guard.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE blob_pk (id BLOB PRIMARY KEY, label TEXT);
			INSERT INTO blob_pk VALUES (X'01020304', 'first'), (X'05060708', 'second');
			CREATE TABLE blob_pk_norowid (id BLOB PRIMARY KEY, label TEXT) WITHOUT ROWID, STRICT;
			INSERT INTO blob_pk_norowid VALUES (X'aabb', 'one'), (X'ccdd', 'two');
		`,
	}, nil); err != nil {
		t.Fatalf("seed blob tables: %v", err)
	}

	// Update/delete using "[BLOB 4 bytes]" on a BLOB PK rowid table must affect only 1 row, not all 4-byte PKs.
	n, err := c.UpdateRow(ctx, "main", "blob_pk", map[string]any{"id": "[BLOB 4 bytes]"}, map[string]any{"label": "updated-once"})
	if err != nil || n != 1 {
		t.Fatalf("UpdateRow blob_pk: n=%d err=%v", n, err)
	}
	n, err = c.DeleteRows(ctx, "main", "blob_pk", []map[string]any{{"id": "[BLOB 4 bytes]"}})
	if err != nil || n != 1 {
		t.Fatalf("DeleteRows blob_pk: n=%d err=%v", n, err)
	}
	rem, err := c.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "blob_pk", Page: 1, PageSize: 10})
	if err != nil || rem.TotalRows != 1 {
		t.Fatalf("expected 1 row left in blob_pk, got %+v err=%v", rem, err)
	}

	// WITHOUT ROWID table with binary placeholder must return ErrInvalidInput rather than deleting all same-length PKs.
	if _, err := c.UpdateRow(ctx, "main", "blob_pk_norowid", map[string]any{"id": "[BLOB 2 bytes]"}, map[string]any{"label": "nope"}); !errors.Is(err, db.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for WITHOUT ROWID BLOB placeholder update, got %v", err)
	}

	// Check combined WITHOUT ROWID, STRICT engine detection.
	s, err := c.GetTableSchema(ctx, "main", "blob_pk_norowid")
	if err != nil || s.Engine != "WITHOUT ROWID, STRICT" {
		t.Fatalf("expected WITHOUT ROWID, STRICT engine label, got (%+v, %v)", s, err)
	}

	// ReadOnly query guard must block mutating PRAGMAs & function-syntax writes, while allowing dotted/equals string args.
	for _, blocked := range []string{
		"PRAGMA optimize",
		"PRAGMA wal_checkpoint",
		"PRAGMA user_version(42)",
		"PRAGMA foreign_keys(0)",
		"PRAGMA main.journal_mode(DELETE)",
	} {
		if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{Database: "main", SQL: blocked, ReadOnly: true}, nil); !errors.Is(err, db.ErrReadOnly) {
			t.Fatalf("expected ErrReadOnly for %q, got %v", blocked, err)
		}
	}
	for _, allowed := range []string{
		"PRAGMA table_info('blob_pk')",
		"PRAGMA table_info('a.b')",
		"PRAGMA table_info('a=b')",
		"PRAGMA journal_mode",
	} {
		res, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{Database: "main", SQL: allowed, ReadOnly: true}, nil)
		if err != nil || len(res.Results) != 1 || res.Results[0].Error != "" {
			t.Fatalf("expected read-only PRAGMA %q to succeed cleanly, got res=%+v err=%v", allowed, res, err)
		}
	}

	// Connection-level ReadOnly also blocks mutating SQL even when req.ReadOnly is false.
	roConn := openTestSQLite(t, dbFile, false, true)
	if _, err := roConn.ExecuteQuery(ctx, db.ExecuteQueryRequest{Database: "main", SQL: "PRAGMA optimize", ReadOnly: false}, nil); !errors.Is(err, db.ErrReadOnly) {
		t.Fatalf("expected ErrReadOnly on ReadOnly connection even with req.ReadOnly=false, got %v", err)
	}
}

func TestRebuildFidelityInboundFKCheckTriggerParserAndBatchMaintenance(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "fidelity.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE parents (
				id INTEGER PRIMARY KEY,
				a INTEGER NOT NULL,
				b INTEGER NOT NULL,
				status TEXT NOT NULL DEFAULT 'open',
				CONSTRAINT chk_pos CHECK (a > 0),
				UNIQUE (a, b)
			);
			CREATE INDEX idx_parents_partial ON parents(status DESC) WHERE status <> 'closed';
			CREATE TABLE children (
				id INTEGER PRIMARY KEY,
				pa INTEGER NOT NULL,
				pb INTEGER NOT NULL,
				FOREIGN KEY (pa, pb) REFERENCES parents(a, b)
			);
			CREATE TRIGGER after_insert_audit BEFORE DELETE ON parents
			BEGIN
				SELECT 1;
			END;
			INSERT INTO parents VALUES (1, 10, 20, 'open');
			INSERT INTO children VALUES (1, 10, 20);
		`,
	}, nil); err != nil {
		t.Fatalf("setup fidelity db: %v", err)
	}

	// Trigger name starting with "after_insert" must still report BEFORE DELETE.
	progs, err := c.ListProgrammables(ctx, "main")
	if err != nil || len(progs.Triggers) != 1 || progs.Triggers[0].Timing != "BEFORE" || progs.Triggers[0].Event != "DELETE" {
		t.Fatalf("expected BEFORE DELETE trigger metadata, got %+v err=%v", progs, err)
	}

	// Rebuilding parents succeeds when child FKs remain satisfied, and preserves CHECK + partial index.
	if _, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database: "main",
		Table:    "parents",
		Action:   "modify_column",
		Column: &db.ColumnSpec{
			Name:     "status",
			Type:     "VARCHAR(32)",
			Nullable: false,
			Default:  ptrString("open"),
		},
	}); err != nil {
		t.Fatalf("rebuild parents: %v", err)
	}
	ddlOut, err := c.ShowCreateTable(ctx, "main", "parents")
	if err != nil || !strings.Contains(ddlOut, "CHECK (a > 0)") || !strings.Contains(ddlOut, "WHERE status <> 'closed'") {
		t.Fatalf("expected CHECK and partial index preserved in DDL:\n%s\nerr=%v", ddlOut, err)
	}

	// DB-wide foreign_key_check must catch inbound broken FK when dropping a referenced column!
	if _, err := c.AlterTable(ctx, db.AlterTableRequest{
		Database:   "main",
		Table:      "parents",
		Action:     "drop_column",
		ColumnName: "b",
	}); err == nil {
		t.Fatal("expected dropping referenced parent column b while children reference it to fail via DB-wide foreign_key_check")
	}

	// Batch maintenance mixing clean and FK-violating tables keeps Columns and Rows aligned.
	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `PRAGMA foreign_keys = OFF; CREATE TABLE bad_child (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parents(id)); INSERT INTO bad_child VALUES (1, 999); PRAGMA foreign_keys = ON;`,
	}, nil); err != nil {
		t.Fatalf("seed bad_child: %v", err)
	}
	batchRes, err := c.BatchTableOperation(ctx, db.BatchTableOperationRequest{
		Database: "main",
		Tables:   []string{"parents", "bad_child"},
		Action:   "foreign_key_check",
	})
	if err != nil {
		t.Fatalf("BatchTableOperation foreign_key_check: %v", err)
	}
	if len(batchRes.Rows) != 1 || len(batchRes.Columns) != 4 || len(batchRes.Rows[0]) != len(batchRes.Columns) {
		t.Fatalf("expected 4-col FK violation row with aligned Columns, got cols=%+v rows=%+v", batchRes.Columns, batchRes.Rows)
	}
}

func TestSplitterCommentsAndGzipImportErrorProgress(t *testing.T) {
	ctx := context.Background()

	// Comment-only semicolon segments must not produce empty statements.
	stmts := SplitStatements("-- header comment\n;\n/* block */;\nSELECT 1;\n-- trailing\n;")
	if len(stmts) != 1 || stmts[0] != "SELECT 1" {
		t.Fatalf("unexpected SplitStatements output for comment-only semicolons: %#v", stmts)
	}

	srcFile := filepath.Join(t.TempDir(), "src.sqlite")
	src := openTestSQLite(t, srcFile, true, false)
	if _, err := src.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE items (id INTEGER PRIMARY KEY, payload ANY); INSERT INTO items VALUES (1, CAST('hello' AS BLOB));`,
	}, nil); err != nil {
		t.Fatalf("seed items: %v", err)
	}
	var sqlDump bytes.Buffer
	if err := src.Export(ctx, db.ExportRequest{Database: "main", Format: "sql", IncludeStructure: true, IncludeData: true}, &sqlDump); err != nil {
		t.Fatalf("Export sql: %v", err)
	}
	// BLOB values on ANY columns must stay X'...' hex literals so storage class isn't downgraded to TEXT.
	if !strings.Contains(sqlDump.String(), "X'68656c6c6f'") {
		t.Fatalf("expected X'...' hex literal for BLOB value on ANY column, got:\n%s", sqlDump.String())
	}

	// Gzip-compressed SQL import must work transparently.
	var gzSQL bytes.Buffer
	gw := gzip.NewWriter(&gzSQL)
	if _, err := gw.Write(sqlDump.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := gw.Close(); err != nil {
		t.Fatal(err)
	}
	dstFile := filepath.Join(t.TempDir(), "dst_gz.sqlite")
	dst := openTestSQLite(t, dstFile, true, false)
	if err := dst.ImportSQL(ctx, "main", &gzSQL, int64(gzSQL.Len()), true, nil); err != nil {
		t.Fatalf("ImportSQL gzip: %v", err)
	}
	rows, err := dst.QueryRows(ctx, db.RowQueryRequest{Database: "main", Table: "items", Page: 1, PageSize: 10})
	if err != nil || rows.TotalRows != 1 {
		t.Fatalf("expected 1 row from gzip SQL import, got %+v err=%v", rows, err)
	}

	// Gzip CSV import + ImportController pause/resume + error phase reporting.
	var gzCSV bytes.Buffer
	gcw := gzip.NewWriter(&gzCSV)
	if _, err := gcw.Write([]byte("id,payload\n2,world\n")); err != nil {
		t.Fatal(err)
	}
	if err := gcw.Close(); err != nil {
		t.Fatal(err)
	}
	ctrl := &db.ImportController{}
	var phases []string
	if err := dst.ImportCSV(db.WithImportController(ctx, ctrl), "main", "items", &gzCSV, int64(gzCSV.Len()), true, func(p db.ImportProgress) {
		phases = append(phases, p.Phase)
	}); err != nil {
		t.Fatalf("ImportCSV gzip: %v", err)
	}
	if len(phases) == 0 || phases[len(phases)-1] != "done" {
		t.Fatalf("expected progress phases ending in done, got %v", phases)
	}

	// Import error must emit Phase="error".
	var errEvents []db.ImportProgress
	err = dst.ImportSQL(ctx, "main", strings.NewReader("INVALID SQL SYNTAX;"), 19, true, func(p db.ImportProgress) {
		if p.Phase == "error" {
			errEvents = append(errEvents, p)
		}
	})
	if err == nil || len(errEvents) == 0 || errEvents[0].Error == "" {
		t.Fatalf("expected ImportSQL failure to emit Phase='error', got err=%v events=%+v", err, errEvents)
	}
}

func TestQueryColumnValuesAndFKLookup(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "colvals.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	_, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE accounts (
				id INTEGER PRIMARY KEY,
				name TEXT NOT NULL,
				code TEXT NOT NULL
			);
			INSERT INTO accounts VALUES (1, 'Acme Corp', 'ACM'), (2, 'Beta LLC', 'BET'), (3, 'Gamma Inc', 'GAM');
			CREATE TABLE invoices (
				id INTEGER PRIMARY KEY,
				account_id INTEGER REFERENCES accounts(id),
				status TEXT NOT NULL
			);
			INSERT INTO invoices VALUES
				(1, 1, 'paid'),
				(2, 1, 'paid'),
				(3, 2, 'pending'),
				(4, 3, 'paid'),
				(5, NULL, 'paid'),
				(6, NULL, 'pending');
		`,
	}, nil)
	if err != nil {
		t.Fatalf("setup schema: %v", err)
	}

	// 1. Cascading filter exclusion:
	// Filtering status = 'paid' narrows account_id options to {1, 3} + nullCount=1.
	// Passing an existing filter on account_id itself still returns all sibling account_ids.
	res, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database: "main",
		Table:    "invoices",
		Column:   "account_id",
		Filters: []db.RowFilter{
			{Column: "status", Operator: "=", Value: "paid"},
			{Column: "account_id", Operator: "=", Values: []string{"1"}, Combiner: "OR"},
		},
	})
	if err != nil {
		t.Fatalf("QueryColumnValues account_id: %v", err)
	}
	if res.Related == nil || res.Related.Table != "accounts" || res.Related.DisplayColumn != "name" {
		t.Fatalf("unexpected Related metadata: %+v", res.Related)
	}
	wantCols := []string{"id", "name", "code"}
	if strings.Join(res.Related.Columns, ",") != strings.Join(wantCols, ",") {
		t.Fatalf("related columns = %v, want %v", res.Related.Columns, wantCols)
	}
	if res.NullCount != 1 {
		t.Fatalf("NullCount = %d, want 1", res.NullCount)
	}
	if len(res.Values) != 2 || res.Values[0].Value != "1" || res.Values[0].Label != "Acme Corp" || res.Values[0].Count != 2 ||
		res.Values[1].Value != "3" || res.Values[1].Label != "Gamma Inc" || res.Values[1].Count != 1 {
		t.Fatalf("unexpected values: %+v", res.Values)
	}

	// 2. Search matches related FK label ('gam') as well as raw FK value ('2').
	byLabel, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database: "main",
		Table:    "invoices",
		Column:   "account_id",
		Search:   "gam",
	})
	if err != nil || len(byLabel.Values) != 1 || byLabel.Values[0].Value != "3" {
		t.Fatalf("search by FK label failed: res=%+v err=%v", byLabel, err)
	}
	byID, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database: "main",
		Table:    "invoices",
		Column:   "account_id",
		Search:   "2",
	})
	if err != nil || len(byID.Values) != 1 || byID.Values[0].Label != "Beta LLC" {
		t.Fatalf("search by FK id failed: res=%+v err=%v", byID, err)
	}

	// 3. Switching DisplayColumn to 'code'.
	byCode, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database:      "main",
		Table:         "invoices",
		Column:        "account_id",
		DisplayColumn: "code",
	})
	if err != nil || byCode.Related == nil || byCode.Related.DisplayColumn != "code" || byCode.Values[0].Label != "ACM" {
		t.Fatalf("displayColumn switch failed: res=%+v err=%v", byCode, err)
	}

	// 4. IncludeNull + multi-value '=' with OR via QueryRows.
	page, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database: "main",
		Table:    "invoices",
		Page:     1,
		PageSize: 10,
		Filters: []db.RowFilter{
			{Column: "account_id", Operator: "=", Values: []string{"1"}, Combiner: "OR", IncludeNull: true},
		},
	})
	if err != nil || page.TotalRows != 4 {
		t.Fatalf("QueryRows IncludeNull failed: total=%d err=%v", page.TotalRows, err)
	}

	// 5. Multi-value '=' with OR and multiple values.
	multi, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database: "main",
		Table:    "invoices",
		Page:     1,
		PageSize: 10,
		Filters: []db.RowFilter{
			{Column: "account_id", Operator: "=", Values: []string{"1", "2"}, Combiner: "OR"},
		},
	})
	if err != nil || multi.TotalRows != 3 {
		t.Fatalf("QueryRows multi-value OR failed: total=%d err=%v", multi.TotalRows, err)
	}

	// 6. LookupValues fast path.
	lk, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database:      "main",
		Table:         "invoices",
		Column:        "account_id",
		DisplayColumn: "code",
		LookupValues:  []string{"1", "3", "1"},
	})
	if err != nil || len(lk.Values) != 2 {
		t.Fatalf("LookupValues failed: res=%+v err=%v", lk, err)
	}
	found := map[string]string{}
	for _, v := range lk.Values {
		found[v.Value] = v.Label
	}
	if found["1"] != "ACM" || found["3"] != "GAM" {
		t.Fatalf("LookupValues labels = %+v", found)
	}

	// 7. HasMore detection with Limit=1.
	limited, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{
		Database: "main",
		Table:    "invoices",
		Column:   "account_id",
		Limit:    1,
	})
	if err != nil || !limited.HasMore || len(limited.Values) != 1 {
		t.Fatalf("HasMore failed: res=%+v err=%v", limited, err)
	}

	// 8. Invalid column / displayColumn rejected.
	if _, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{Database: "main", Table: "invoices", Column: "nonexistent"}); err == nil {
		t.Fatal("expected error for unknown column")
	}
	if _, err := c.QueryColumnValues(ctx, db.ColumnValuesRequest{Database: "main", Table: "invoices", Column: "account_id", DisplayColumn: "nonexistent"}); err == nil {
		t.Fatal("expected error for unknown displayColumn")
	}

	// 9. IncludeNull with != and empty value produces valid SQL (no NOT IN ()).
	neSQL, neArgs, err := buildWhereClause(&db.TableSchema{
		Columns: []db.ColumnInfo{{Name: "account_id", Type: "INTEGER"}},
	}, []db.RowFilter{{Column: "account_id", Operator: "!=", IncludeNull: true}}, "")
	if err != nil {
		t.Fatalf("buildWhereClause != IncludeNull err: %v", err)
	}
	if neSQL != `("account_id" != ? OR "account_id" IS NULL)` || len(neArgs) != 1 || neArgs[0] != "" {
		t.Fatalf("neSQL=%q neArgs=%#v", neSQL, neArgs)
	}
}

func TestSQLiteQueryRowsRawSelect(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "rawselect.db")
	c := openTestSQLite(t, dbPath, true, false)
	defer c.Close()

	_, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT NOT NULL, amount INTEGER NOT NULL);
		INSERT INTO orders (id, status, amount) VALUES (1, 'paid', 100), (2, 'paid', 200), (3, 'open', 50);`,
	}, nil)
	if err != nil {
		t.Fatalf("seed orders: %v", err)
	}

	// Custom projection including PK keeps PK for inline editing and marks computed alias ReadOnly.
	page, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:  "main",
		Table:     "orders",
		Page:      1,
		PageSize:  10,
		RawSelect: "SELECT id, UPPER(status) AS upper_status",
		RawWhere:  "amount >= 100",
	})
	if err != nil {
		t.Fatalf("QueryRows rawSelect: %v", err)
	}
	if len(page.PrimaryKey) != 1 || page.PrimaryKey[0] != "id" {
		t.Fatalf("expected PrimaryKey [id] with rawSelect including PK, got %v", page.PrimaryKey)
	}
	if len(page.Columns) != 2 || page.Columns[0].Name != "id" || page.Columns[1].Name != "upper_status" {
		t.Fatalf("unexpected columns: %+v", page.Columns)
	}
	if page.Columns[0].ReadOnly {
		t.Fatalf("expected id column to be editable, got ReadOnly=true")
	}
	if !page.Columns[1].ReadOnly {
		t.Fatalf("expected upper_status alias column to be ReadOnly=true")
	}
	if page.TotalRows != 2 || len(page.Rows) != 2 || page.Rows[0][1] != "PAID" {
		t.Fatalf("unexpected rows/total: total=%d rows=%+v", page.TotalRows, page.Rows)
	}

	// DISTINCT wraps COUNT(*) and stays read-only.
	dist, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:  "main",
		Table:     "orders",
		Page:      1,
		PageSize:  10,
		RawSelect: "DISTINCT status",
	})
	if err != nil {
		t.Fatalf("QueryRows distinct: %v", err)
	}
	if len(dist.PrimaryKey) != 0 || !dist.Columns[0].ReadOnly {
		t.Fatalf("expected DISTINCT query to be read-only, got pk=%v cols=%+v", dist.PrimaryKey, dist.Columns)
	}
	if dist.TotalRows != 2 || len(dist.Rows) != 2 {
		t.Fatalf("distinct total=%d rows=%+v", dist.TotalRows, dist.Rows)
	}

	// Aggregate clamps TotalRows to actual row count on page 1 and stays read-only.
	agg, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:  "main",
		Table:     "orders",
		Page:      1,
		PageSize:  10,
		RawSelect: "COUNT(*) AS cnt, SUM(amount) AS total_amount",
	})
	if err != nil {
		t.Fatalf("QueryRows agg: %v", err)
	}
	if len(agg.PrimaryKey) != 0 || !agg.Columns[0].ReadOnly || !agg.Columns[1].ReadOnly {
		t.Fatalf("expected aggregate query to be read-only, got pk=%v cols=%+v", agg.PrimaryKey, agg.Columns)
	}
	if agg.TotalRows != 1 || len(agg.Rows) != 1 || agg.Rows[0][0] != int64(3) || agg.Rows[0][1] != int64(350) {
		t.Fatalf("agg total=%d rows=%#v", agg.TotalRows, agg.Rows)
	}

	// Top-level FROM or semicolon rejected.
	for _, bad := range []string{"id FROM orders", "id; DROP TABLE orders", "id -- comment", "SELECT"} {
		if _, err := c.QueryRows(ctx, db.RowQueryRequest{
			Database:  "main",
			Table:     "orders",
			RawSelect: bad,
		}); err == nil {
			t.Errorf("expected error for rawSelect=%q", bad)
		}
	}
}

func TestQueryRowsGroupByAndDateBuckets(t *testing.T) {
	ctx := context.Background()
	dbFile := filepath.Join(t.TempDir(), "groupby.sqlite")
	c := openTestSQLite(t, dbFile, true, false)

	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `
			CREATE TABLE sales (
				id INTEGER PRIMARY KEY,
				category TEXT NOT NULL,
				amount INTEGER NOT NULL,
				created_at TEXT NOT NULL
			);
			INSERT INTO sales (category, amount, created_at) VALUES
				('books', 20, '2025-11-10 09:00:00'),
				('books', 30, '2025-11-22 14:00:00'),
				('games', 50, '2025-11-22 16:00:00'),
				('games', 100, '2026-01-05 08:30:00'),
				('books', 10, '2026-01-12 10:00:00');
		`,
	}, nil); err != nil {
		t.Fatalf("seed sales: %v", err)
	}

	// Group by category with SUM & AVG, sorted by sum_amount DESC
	catRes, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:   "main",
		Table:      "sales",
		Page:       1,
		PageSize:   10,
		GroupBy:    []db.GroupBySpec{{Column: "category"}},
		Aggregates: []db.GroupAggregate{{Fn: "SUM", Column: "amount"}, {Fn: "AVG", Column: "amount"}},
		SortColumn: "sum_amount",
		SortDir:    "desc",
	})
	if err != nil {
		t.Fatalf("group by category err: %v", err)
	}
	if len(catRes.PrimaryKey) != 0 || catRes.TotalRows != 2 || len(catRes.Rows) != 2 {
		t.Fatalf("unexpected catRes meta: pk=%v total=%d rows=%d", catRes.PrimaryKey, catRes.TotalRows, len(catRes.Rows))
	}
	if catRes.Columns[0].Name != "category" || catRes.Columns[1].Name != "count" || catRes.Columns[2].Name != "sum_amount" || catRes.Columns[3].Name != "avg_amount" {
		t.Fatalf("unexpected catRes cols: %+v", catRes.Columns)
	}
	if catRes.Rows[0][0] != "games" || catRes.Rows[0][1] != int64(2) || catRes.Rows[0][2] != int64(150) {
		t.Fatalf("unexpected top category row: %#v", catRes.Rows[0])
	}

	// Group by month (default DESC by date bucket) with filter and pagination
	monthRes, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:   "main",
		Table:      "sales",
		Page:       1,
		PageSize:   1,
		GroupBy:    []db.GroupBySpec{{Column: "created_at", Granularity: "month"}},
		Aggregates: []db.GroupAggregate{{Fn: "SUM", Column: "amount"}},
	})
	if err != nil {
		t.Fatalf("group by month err: %v", err)
	}
	if monthRes.TotalRows != 2 || len(monthRes.Rows) != 1 {
		t.Fatalf("monthRes total=%d len=%d", monthRes.TotalRows, len(monthRes.Rows))
	}
	if monthRes.Columns[0].Name != "created_at_month" || monthRes.Rows[0][0] != "2026-01" || monthRes.Rows[0][1] != int64(2) || monthRes.Rows[0][2] != int64(110) {
		t.Fatalf("unexpected monthRes: cols=%+v row=%#v", monthRes.Columns, monthRes.Rows[0])
	}

	// Group by year and day
	yearRes, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database: "main",
		Table:    "sales",
		Page:     1,
		PageSize: 10,
		GroupBy:  []db.GroupBySpec{{Column: "created_at", Granularity: "year"}},
	})
	if err != nil || yearRes.TotalRows != 2 || yearRes.Rows[0][0] != "2026" || yearRes.Rows[1][0] != "2025" {
		t.Fatalf("yearRes err=%v res=%+v", err, yearRes)
	}

	dayRes, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database: "main",
		Table:    "sales",
		Page:     1,
		PageSize: 10,
		Filters:  []db.RowFilter{{Column: "category", Operator: "=", Value: "books"}},
		GroupBy:  []db.GroupBySpec{{Column: "created_at", Granularity: "day"}},
	})
	if err != nil || dayRes.TotalRows != 3 || dayRes.Rows[0][0] != "2026-01-12" {
		t.Fatalf("dayRes err=%v res=%+v", err, dayRes)
	}

	// Group by category + aggregate rawSelect returns [category, count, revenue]
	rawGrpRes, err := c.QueryRows(ctx, db.RowQueryRequest{
		Database:  "main",
		Table:     "sales",
		Page:      1,
		PageSize:  10,
		GroupBy:   []db.GroupBySpec{{Column: "category"}},
		RawSelect: "SUM(amount) AS revenue",
	})
	if err != nil {
		t.Fatalf("groupBy + rawSelect err: %v", err)
	}
	if rawGrpRes.TotalRows != 2 || len(rawGrpRes.Columns) != 3 {
		t.Fatalf("unexpected rawGrpRes shape: total=%d cols=%+v", rawGrpRes.TotalRows, rawGrpRes.Columns)
	}
	if rawGrpRes.Columns[0].Name != "category" || rawGrpRes.Columns[1].Name != "count" || rawGrpRes.Columns[2].Name != "revenue" {
		t.Fatalf("unexpected rawGrpRes cols: %+v", rawGrpRes.Columns)
	}
	if rawGrpRes.Rows[0][0] != "books" || rawGrpRes.Rows[0][1] != int64(3) || rawGrpRes.Rows[0][2] != int64(60) {
		t.Fatalf("unexpected rawGrpRes row 0: %#v", rawGrpRes.Rows[0])
	}
	if rawGrpRes.Rows[1][0] != "games" || rawGrpRes.Rows[1][1] != int64(2) || rawGrpRes.Rows[1][2] != int64(150) {
		t.Fatalf("unexpected rawGrpRes row 1: %#v", rawGrpRes.Rows[1])
	}
}

func TestInsertRowReturning(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "ret.sqlite")
	c := openTestSQLite(t, dbPath, true, false)

	if _, err := c.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL: `CREATE TABLE notes (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			title TEXT NOT NULL DEFAULT 'untitled',
			count INTEGER NOT NULL DEFAULT 0
		);`,
	}, nil); err != nil {
		t.Fatalf("create table: %v", err)
	}

	row, err := c.InsertRowReturning(ctx, "main", "notes", map[string]any{
		"title": "hello",
	})
	if err != nil {
		t.Fatalf("InsertRowReturning: %v", err)
	}
	if row["id"] != int64(1) || row["title"] != "hello" || row["count"] != int64(0) {
		t.Fatalf("unexpected returned row: %#v", row)
	}

	emptyRow, err := c.InsertRowReturning(ctx, "main", "notes", map[string]any{})
	if err != nil {
		t.Fatalf("InsertRowReturning empty: %v", err)
	}
	if emptyRow["id"] != int64(2) || emptyRow["title"] != "untitled" || emptyRow["count"] != int64(0) {
		t.Fatalf("unexpected returned empty row: %#v", emptyRow)
	}

	ro := openTestSQLite(t, dbPath, false, true)
	if _, err := ro.InsertRowReturning(ctx, "main", "notes", map[string]any{"title": "nope"}); !errors.Is(err, db.ErrReadOnly) {
		t.Fatalf("expected ErrReadOnly on read-only connection, got %v", err)
	}
}

func ptrString(s string) *string { return &s }
