//go:build integration

package postgres

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"woodb/internal/db"
)

func pgIntegrationConfig(t *testing.T) db.ConnectionConfig {
	t.Helper()

	host := strings.TrimSpace(os.Getenv("WOODB_INTEGRATION_PG_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}
	port := 5432
	if rawPort := strings.TrimSpace(os.Getenv("WOODB_INTEGRATION_PG_PORT")); rawPort != "" {
		parsed, err := strconv.Atoi(rawPort)
		if err != nil {
			t.Fatalf("invalid WOODB_INTEGRATION_PG_PORT %q: %v", rawPort, err)
		}
		port = parsed
	}
	user := strings.TrimSpace(os.Getenv("WOODB_INTEGRATION_PG_USER"))
	if user == "" {
		user = "postgres"
	}
	pass, hasPass := os.LookupEnv("WOODB_INTEGRATION_PG_PASS")
	if !hasPass {
		pass = "woodb"
	}
	dbName := strings.TrimSpace(os.Getenv("WOODB_INTEGRATION_PG_DB"))
	if dbName == "" {
		dbName = "woodb_dev"
	}

	return db.ConnectionConfig{
		Engine:   db.EnginePostgres,
		Host:     host,
		Port:     port,
		Username: user,
		Password: pass,
		Database: dbName,
		TLS:      "preferred",
	}
}

func TestLivePostgresWorkflow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()

	drv := &Driver{}
	conn, err := drv.Open(ctx, pgIntegrationConfig(t))
	if err != nil {
		t.Fatalf("Open live PostgreSQL: %v", err)
	}
	defer func() { _ = conn.Close() }()

	pgConn := conn.(*Conn)

	if err := conn.Ping(ctx); err != nil {
		t.Fatalf("Ping: %v", err)
	}
	ver, err := conn.ServerVersion(ctx)
	if err != nil || ver == "" {
		t.Fatalf("ServerVersion = %q, err=%v", ver, err)
	}

	testDB := fmt.Sprintf("woodb_pg_it_%d", time.Now().UnixNano()%1_000_000)
	if _, err := conn.CreateDatabase(ctx, db.CreateDatabaseRequest{Name: testDB}); err != nil {
		t.Fatalf("CreateDatabase: %v", err)
	}
	defer func() {
		_, _ = pgConn.DropDatabaseWithOptions(context.Background(), testDB, true, false)
	}()

	dbs, err := conn.ListDatabases(ctx)
	if err != nil {
		t.Fatalf("ListDatabases: %v", err)
	}
	var foundDB bool
	for _, d := range dbs {
		if d.Name == testDB {
			foundDB = true
			break
		}
	}
	if !foundDB {
		t.Fatalf("created DB %q not found in ListDatabases", testDB)
	}

	if _, err := pgConn.CreateSchema(ctx, db.CreateSchemaRequest{
		Database: testDB,
		Name:     "analytics",
	}); err != nil {
		t.Fatalf("CreateSchema: %v", err)
	}

	// Create table with identity PK, jsonb, and GIN index in custom schema.
	if _, err := conn.CreateTable(ctx, db.CreateTableRequest{
		Database: testDB,
		Schema:   "analytics",
		Name:     "orders",
		Comment:  "customer orders",
		Columns: []db.ColumnSpec{
			{Name: "id", Type: "bigint", PrimaryKey: true, AutoIncrement: true},
			{Name: "customer", Type: "text", Nullable: false},
			{Name: "meta", Type: "jsonb", Nullable: true},
		},
		Indexes: []db.IndexSpec{
			{Name: "idx_orders_meta", Columns: []string{"meta"}, Type: "GIN"},
		},
	}); err != nil {
		t.Fatalf("CreateTable: %v", err)
	}

	// PK-less table for ctid update/delete verification.
	if _, err := conn.CreateTable(ctx, db.CreateTableRequest{
		Database: testDB,
		Schema:   "analytics",
		Name:     "audit_log",
		Columns: []db.ColumnSpec{
			{Name: "msg", Type: "text", Nullable: false},
		},
	}); err != nil {
		t.Fatalf("CreateTable audit_log: %v", err)
	}

	schemaCtx := db.WithSchema(ctx, "analytics")
	if _, err := conn.InsertRow(schemaCtx, testDB, "orders", map[string]any{
		"customer": "Alice",
		"meta":     `{"tier":"gold"}`,
	}); err != nil {
		t.Fatalf("InsertRow orders: %v", err)
	}
	if _, err := conn.InsertRow(schemaCtx, testDB, "audit_log", map[string]any{
		"msg": "first entry",
	}); err != nil {
		t.Fatalf("InsertRow audit_log: %v", err)
	}
	if _, err := conn.UpdateRow(schemaCtx, testDB, "audit_log", map[string]any{"msg": "first entry"}, map[string]any{"msg": "updated entry"}); err != nil {
		t.Fatalf("UpdateRow ctid: %v", err)
	}

	page, err := conn.QueryRows(schemaCtx, db.RowQueryRequest{
		Database: testDB,
		Table:    "orders",
		Filters:  []db.RowFilter{{Column: "customer", Operator: "CONTAINS", Value: "ali"}},
	})
	if err != nil || len(page.Rows) != 1 {
		t.Fatalf("QueryRows orders = %+v, err=%v", page, err)
	}

	// Materialized View + Refresh.
	if _, err := conn.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: testDB,
		Schema:   "analytics",
		SQL:      `CREATE MATERIALIZED VIEW "analytics"."mv_orders" AS SELECT id, customer FROM "analytics"."orders"`,
	}, nil); err != nil {
		t.Fatalf("CREATE MATERIALIZED VIEW: %v", err)
	}
	if _, err := pgConn.RefreshMaterializedView(ctx, testDB, "analytics", "mv_orders", false, false); err != nil {
		t.Fatalf("RefreshMaterializedView: %v", err)
	}

	// Maintenance operations (table + database).
	if _, err := conn.TableOperation(schemaCtx, db.TableOperationRequest{
		Database: testDB,
		Table:    "orders",
		Action:   "vacuum_analyze",
	}); err != nil {
		t.Fatalf("TableOperation vacuum_analyze: %v", err)
	}
	if _, err := pgConn.DatabaseOperation(ctx, db.DatabaseOperationRequest{
		Database: testDB,
		Action:   "analyze",
	}); err != nil {
		t.Fatalf("DatabaseOperation analyze: %v", err)
	}

	// Export batched INSERT + COPY, then ImportSQL round-trip.
	var sqlDump bytes.Buffer
	if err := conn.Export(ctx, db.ExportRequest{
		Database:         testDB,
		Schema:           "analytics",
		Tables:           []string{"orders"},
		Format:           "sql",
		IncludeStructure: true,
		IncludeData:      true,
		InsertMode:       "insert",
	}, &sqlDump); err != nil {
		t.Fatalf("Export SQL insert: %v", err)
	}
	if !strings.Contains(sqlDump.String(), `INSERT INTO "analytics"."orders"`) {
		t.Fatalf("expected batched INSERT in dump:\n%s", sqlDump.String())
	}

	var copyDump bytes.Buffer
	dropTbl := true
	if err := conn.Export(ctx, db.ExportRequest{
		Database:         testDB,
		Schema:           "analytics",
		Tables:           []string{"orders"},
		Format:           "sql",
		IncludeStructure: true,
		IncludeData:      true,
		DropTable:        &dropTbl,
		DropCascade:      true,
		InsertMode:       "copy",
	}, &copyDump); err != nil {
		t.Fatalf("Export SQL copy: %v", err)
	}
	if !strings.Contains(copyDump.String(), `FROM stdin;`) {
		t.Fatalf("expected COPY ... FROM stdin in dump:\n%s", copyDump.String())
	}

	if err := conn.ImportSQL(ctx, testDB, bytes.NewReader(copyDump.Bytes()), int64(copyDump.Len()), true, nil); err != nil {
		t.Fatalf("ImportSQL COPY round-trip: %v", err)
	}

	progs, err := conn.ListObjects(ctx, testDB)
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}
	var names []string
	for _, o := range progs.Objects {
		if o.Schema == "analytics" {
			names = append(names, o.Name)
		}
	}
	if !slices.Contains(names, "orders") {
		t.Fatalf("expected analytics orders in %v", names)
	}

	// Verify Explain + Admin Status.
	exp, err := conn.ExplainQuery(schemaCtx, testDB, `SELECT * FROM "analytics"."orders"`)
	if err != nil || len(exp.Rows) == 0 || exp.RawJSON == "" {
		t.Fatalf("ExplainQuery: %+v, err=%v", exp, err)
	}
	if st, err := conn.ServerStatus(ctx); err != nil || st.UptimeSec < 0 {
		t.Fatalf("ServerStatus: %+v, err=%v", st, err)
	}
}
