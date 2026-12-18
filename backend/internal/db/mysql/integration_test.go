//go:build integration

package mysql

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

	"bayan/internal/db"
)

func integrationConfig(t *testing.T) db.ConnectionConfig {
	t.Helper()

	host := strings.TrimSpace(os.Getenv("BAYAN_INTEGRATION_HOST"))
	if host == "" {
		host = "127.0.0.1"
	}
	port := 3306
	if rawPort := strings.TrimSpace(os.Getenv("BAYAN_INTEGRATION_PORT")); rawPort != "" {
		parsed, err := strconv.Atoi(rawPort)
		if err != nil {
			t.Fatalf("invalid BAYAN_INTEGRATION_PORT %q: %v", rawPort, err)
		}
		port = parsed
	}
	user := strings.TrimSpace(os.Getenv("BAYAN_INTEGRATION_USER"))
	if user == "" {
		user = "root"
	}
	pass, hasPass := os.LookupEnv("BAYAN_INTEGRATION_PASS")
	if !hasPass {
		pass = "bayan"
	}
	engine := strings.ToLower(strings.TrimSpace(os.Getenv("BAYAN_INTEGRATION_ENGINE")))
	if engine == "" {
		engine = db.EngineMySQL
	}

	return db.ConnectionConfig{
		Engine:   engine,
		Host:     host,
		Port:     port,
		Username: user,
		Password: pass,
		TLS:      "preferred",
	}
}

func TestLiveMySQLAndMariaDBWorkflow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	cfg := integrationConfig(t)
	drv, err := db.Get(cfg.Engine)
	if err != nil {
		t.Fatalf("db.Get(%q) failed: %v", cfg.Engine, err)
	}

	conn, err := drv.Open(ctx, cfg)
	if err != nil {
		t.Fatalf("Open() failed: %v", err)
	}
	defer func() { _ = conn.Close() }()

	if err := conn.Ping(ctx); err != nil {
		t.Fatalf("Ping() failed: %v", err)
	}

	versionStr, err := conn.ServerVersion(ctx)
	if err != nil || versionStr == "" {
		t.Fatalf("ServerVersion() = %q, err=%v", versionStr, err)
	}

	caps := conn.Capabilities()
	if !caps.SupportsExplain || !caps.SupportsProcessList || !caps.SupportsUsers {
		t.Fatalf("unexpected capabilities: %+v", caps)
	}

	testDB := fmt.Sprintf("bayan_it_%d", time.Now().UnixNano())
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cleanupCancel()
		_, _ = conn.DropDatabase(cleanupCtx, testDB, false)
	})

	// Create and verify database.
	if res, err := conn.CreateDatabase(ctx, db.CreateDatabaseRequest{Name: testDB, Charset: "utf8mb4"}); err != nil || !res.Executed {
		t.Fatalf("CreateDatabase failed: res=%+v err=%v", res, err)
	}
	dbs, err := conn.ListDatabases(ctx)
	if err != nil {
		t.Fatalf("ListDatabases failed: %v", err)
	}
	if !slices.ContainsFunc(dbs, func(d db.DatabaseInfo) bool { return d.Name == testDB }) {
		t.Fatalf("created database %q missing from ListDatabases", testDB)
	}

	// Create table (preview + execute).
	tableReq := db.CreateTableRequest{
		Database: testDB,
		Name:     "orders",
		Engine:   "InnoDB",
		Columns: []db.ColumnSpec{
			{Name: "id", Type: "BIGINT", AutoIncrement: true, PrimaryKey: true},
			{Name: "customer", Type: "VARCHAR(120)", Nullable: false},
			{Name: "status", Type: "VARCHAR(32)", Nullable: false},
			{Name: "total", Type: "DECIMAL(10,2)", Nullable: false},
		},
	}
	previewRes, err := conn.CreateTable(ctx, func() db.CreateTableRequest {
		r := tableReq
		r.Preview = true
		return r
	}())
	if err != nil || previewRes.Executed || !strings.Contains(previewRes.SQL, "CREATE TABLE") {
		t.Fatalf("CreateTable preview failed: res=%+v err=%v", previewRes, err)
	}
	if createRes, err := conn.CreateTable(ctx, tableReq); err != nil || !createRes.Executed {
		t.Fatalf("CreateTable execute failed: res=%+v err=%v", createRes, err)
	}

	schema, err := conn.GetTableSchema(ctx, testDB, "orders")
	if err != nil || len(schema.Columns) != 4 {
		t.Fatalf("GetTableSchema failed: schema=%+v err=%v", schema, err)
	}
	if ddl, err := conn.ShowCreateTable(ctx, testDB, "orders"); err != nil || !strings.Contains(ddl, "CREATE TABLE") {
		t.Fatalf("ShowCreateTable failed: ddl=%q err=%v", ddl, err)
	}

	// CRUD + multi-value filter query.
	for _, r := range []map[string]any{
		{"customer": "Alice", "status": "active", "total": "42.50"},
		{"customer": "Bob", "status": "pending", "total": "15.00"},
		{"customer": "Charlie", "status": "cancelled", "total": "9.99"},
	} {
		if _, err := conn.InsertRow(ctx, testDB, "orders", r); err != nil {
			t.Fatalf("InsertRow failed: %v", err)
		}
	}

	page, err := conn.QueryRows(ctx, db.RowQueryRequest{
		Database:   testDB,
		Table:      "orders",
		Page:       1,
		PageSize:   25,
		SortColumn: "id",
		SortDir:    "ASC",
		Filters: []db.RowFilter{
			{Column: "status", Operator: "=", Values: []string{"active", "pending"}, Combiner: "OR"},
		},
	})
	if err != nil || page.TotalRows != 2 || len(page.Rows) != 2 {
		t.Fatalf("QueryRows filtered = %+v, err=%v", page, err)
	}

	if _, err := conn.UpdateRow(ctx, testDB, "orders", map[string]any{"id": page.Rows[0][0]}, map[string]any{"status": "shipped"}); err != nil {
		t.Fatalf("UpdateRow failed: %v", err)
	}
	if _, err := conn.DeleteRows(ctx, testDB, "orders", []map[string]any{{"id": page.Rows[1][0]}}); err != nil {
		t.Fatalf("DeleteRows failed: %v", err)
	}

	// SQL Execute + EXPLAIN + GlobalSearch.
	execRes, err := conn.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: testDB,
		SQL:      "SELECT id, customer, status FROM orders ORDER BY id; SELECT COUNT(*) AS cnt FROM orders;",
		MaxRows:  100,
	}, nil)
	if err != nil || len(execRes.Results) != 2 || execRes.Results[0].Error != "" {
		t.Fatalf("ExecuteQuery failed: res=%+v err=%v", execRes, err)
	}

	explainRes, err := conn.ExplainQuery(ctx, testDB, "SELECT * FROM orders WHERE status = 'shipped'")
	if err != nil || len(explainRes.Rows) == 0 {
		t.Fatalf("ExplainQuery failed: res=%+v err=%v", explainRes, err)
	}

	searchRes, err := conn.GlobalSearch(ctx, "orders", []string{testDB}, 20)
	if err != nil || !slices.ContainsFunc(searchRes, func(s db.SearchResult) bool { return s.Name == "orders" && s.Database == testDB }) {
		t.Fatalf("GlobalSearch failed: res=%+v err=%v", searchRes, err)
	}

	// Export (SQL, CSV, JSON) + ImportSQL with Pause/Resume + ImportCSV.
	for _, format := range []string{"sql", "csv", "json"} {
		var buf bytes.Buffer
		err := conn.Export(ctx, db.ExportRequest{
			Database:         testDB,
			Tables:           []string{"orders"},
			Format:           format,
			IncludeStructure: true,
			IncludeData:      true,
		}, &buf)
		if err != nil || buf.Len() == 0 {
			t.Fatalf("Export(%s) failed: len=%d err=%v", format, buf.Len(), err)
		}
	}

	ctrl := db.NewImportController()
	ctrl.Pause()
	impCtx := db.WithImportController(ctx, ctrl)
	pausedSeen := make(chan struct{})
	go func() {
		<-pausedSeen
		ctrl.Resume()
	}()
	sqlImport := "INSERT INTO orders (customer, status, total) VALUES ('Diana', 'active', 77.00);"
	var gotPaused, gotDone bool
	err = conn.ImportSQL(impCtx, testDB, strings.NewReader(sqlImport), int64(len(sqlImport)), true, func(p db.ImportProgress) {
		if p.Phase == "paused" && !gotPaused {
			gotPaused = true
			close(pausedSeen)
		}
		if p.Phase == "done" {
			gotDone = true
		}
	})
	if err != nil || !gotPaused || !gotDone {
		t.Fatalf("ImportSQL pause/resume failed: err=%v paused=%v done=%v", err, gotPaused, gotDone)
	}

	csvData := "customer,status,total\nEve,active,19.50\n"
	if err := conn.ImportCSV(ctx, testDB, "orders", strings.NewReader(csvData), int64(len(csvData)), true, nil); err != nil {
		t.Fatalf("ImportCSV failed: %v", err)
	}

	// Server status / processes / variables.
	if st, err := conn.ServerStatus(ctx); err != nil || st.UptimeSec <= 0 {
		t.Fatalf("ServerStatus failed: st=%+v err=%v", st, err)
	}
	if procs, err := conn.ListProcesses(ctx); err != nil || len(procs) == 0 {
		t.Fatalf("ListProcesses failed: procs=%d err=%v", len(procs), err)
	}
	if vars, err := conn.ListVariables(ctx, "max_connections"); err != nil || len(vars) == 0 {
		t.Fatalf("ListVariables failed: vars=%+v err=%v", vars, err)
	}
}
