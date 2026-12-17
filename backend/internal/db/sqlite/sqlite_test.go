package sqlite

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"woodb/internal/db"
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

	// Even if ExecuteQuery is invoked without req.ReadOnly on a read-only connection, PRAGMA query_only=1 blocks writes.
	resp, err := ro.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `INSERT INTO items(name) VALUES ('blocked2');`,
	}, nil)
	if err != nil {
		t.Fatalf("unexpected outer error: %v", err)
	}
	if len(resp.Results) == 0 || resp.Results[0].Error == "" {
		t.Fatalf("expected PRAGMA query_only=1 to reject write on read-only connection, got %+v", resp)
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

func ptrString(s string) *string { return &s }
