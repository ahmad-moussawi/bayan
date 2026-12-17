package mysql

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	mysqldrv "github.com/go-sql-driver/mysql"
	"woodb/internal/db"
)

func TestFormatSQLLiteral(t *testing.T) {
	if got := formatSQLLiteral(nil, false); got != "NULL" {
		t.Errorf("nil = %q, want NULL", got)
	}
	if got := formatSQLLiteral("it's\nnew\\line", false); got != `'it''s\nnew\\line'` {
		t.Errorf("string = %q", got)
	}
	if got := formatSQLLiteral([]byte{0xde, 0xad, 0xbe, 0xef}, true); got != "0xdeadbeef" {
		t.Errorf("binary = %q, want 0xdeadbeef", got)
	}
	if got := formatSQLLiteral(int64(42), false); got != "42" {
		t.Errorf("int64 = %q, want 42", got)
	}
	ts := time.Date(2026, 12, 14, 1, 2, 3, 0, time.UTC)
	if got := formatSQLLiteral(ts, false); got != "'2026-12-14 01:02:03'" {
		t.Errorf("time = %q", got)
	}
}

func TestReadStatementsStreaming(t *testing.T) {
	input := strings.Join([]string{
		"-- header; ignored",
		"CREATE TABLE `t` (`id` INT, `note` VARCHAR(64));",
		"INSERT INTO `t` VALUES (1, 'semi;colon\nnewline'), (2, 'it\\'s;fine');",
		"/* block; comment */",
		"DELIMITER $$",
		"CREATE PROCEDURE p() BEGIN SELECT 1; END$$",
		"DELIMITER ;",
		"SELECT 99;",
	}, "\r\n")

	var got []string
	err := readStatements(strings.NewReader(input), func(stmt string) error {
		got = append(got, stmt)
		return nil
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	want := []string{
		"-- header; ignored\r\nCREATE TABLE `t` (`id` INT, `note` VARCHAR(64))",
		"INSERT INTO `t` VALUES (1, 'semi;colon\nnewline'), (2, 'it\\'s;fine')",
		"/* block; comment */\r\nCREATE PROCEDURE p() BEGIN SELECT 1; END",
		"SELECT 99",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got:\n%#v\nwant:\n%#v", got, want)
	}
}

func TestOpenOptionalGzipReader(t *testing.T) {
	var gzBuf bytes.Buffer
	gw := gzip.NewWriter(&gzBuf)
	_, _ = gw.Write([]byte("SELECT 1;"))
	_ = gw.Close()

	cr, r, closer, err := openOptionalGzipReader(&gzBuf)
	if err != nil {
		t.Fatal(err)
	}
	defer closer()

	var out bytes.Buffer
	if _, err := out.ReadFrom(r); err != nil {
		t.Fatal(err)
	}
	if out.String() != "SELECT 1;" {
		t.Errorf("decompressed = %q, want 'SELECT 1;'", out.String())
	}
	if cr.Count() == 0 {
		t.Error("expected countingReader to track compressed bytes read")
	}
}

func TestValidateExplainableStatement(t *testing.T) {
	if stmt, err := validateExplainableStatement("  /* c */ SELECT * FROM users; SELECT 2;"); err != nil || stmt != "/* c */ SELECT * FROM users" {
		t.Errorf("valid SELECT failed: stmt=%q err=%v", stmt, err)
	}
	if _, err := validateExplainableStatement("WITH cte AS (SELECT 1) SELECT * FROM cte"); err != nil {
		t.Errorf("valid WITH failed: %v", err)
	}
	if _, err := validateExplainableStatement("DROP TABLE users"); err == nil {
		t.Error("expected error for DROP TABLE in EXPLAIN")
	}
	if _, err := validateExplainableStatement("   "); err == nil {
		t.Error("expected error for empty SQL in EXPLAIN")
	}
}

func TestTransformCreateTableDDLAndInsertMode(t *testing.T) {
	ddl := "CREATE TABLE `orders` (\n  `id` bigint NOT NULL AUTO_INCREMENT,\n  PRIMARY KEY (`id`)\n) ENGINE=InnoDB AUTO_INCREMENT=42 DEFAULT CHARSET=utf8mb4"

	gotIfNotExists := transformCreateTableDDL(ddl, true, true)
	if !strings.HasPrefix(gotIfNotExists, "CREATE TABLE IF NOT EXISTS `orders`") {
		t.Errorf("ifNotExists DDL = %q", gotIfNotExists)
	}
	if !strings.Contains(gotIfNotExists, "AUTO_INCREMENT=42") {
		t.Errorf("expected table AUTO_INCREMENT=42 preserved when includeAutoInc=true")
	}

	// Stripping table AUTO_INCREMENT=N must leave column AUTO_INCREMENT intact.
	gotNoAI := transformCreateTableDDL(ddl, true, false)
	if strings.Contains(gotNoAI, "AUTO_INCREMENT=42") {
		t.Errorf("expected AUTO_INCREMENT=42 stripped, got %q", gotNoAI)
	}
	if !strings.Contains(gotNoAI, "`id` bigint NOT NULL AUTO_INCREMENT") {
		t.Errorf("column AUTO_INCREMENT must remain intact, got %q", gotNoAI)
	}

	// Idempotent if CREATE TABLE IF NOT EXISTS already exists.
	if again := transformCreateTableDDL(gotIfNotExists, true, true); strings.Count(again, "IF NOT EXISTS") != 1 {
		t.Errorf("expected idempotent IF NOT EXISTS, got %q", again)
	}

	if kw, err := normalizeInsertKeyword(""); err != nil || kw != "INSERT INTO" {
		t.Errorf("empty insertMode = %q, err=%v", kw, err)
	}
	if kw, err := normalizeInsertKeyword("insert_ignore"); err != nil || kw != "INSERT IGNORE INTO" {
		t.Errorf("insert_ignore = %q, err=%v", kw, err)
	}
	if kw, err := normalizeInsertKeyword("replace"); err != nil || kw != "REPLACE INTO" {
		t.Errorf("replace = %q, err=%v", kw, err)
	}
	if _, err := normalizeInsertKeyword("upsert"); err == nil {
		t.Error("expected error for invalid insertMode")
	}
}

func TestBuildExportDSN(t *testing.T) {
	cfg := db.ConnectionConfig{
		Host:     "127.0.0.1",
		Port:     3306,
		Username: "root",
		Password: "secret",
		Database: "woodb_dev",
	}

	stdDSN, err := BuildDSN(cfg)
	if err != nil {
		t.Fatalf("BuildDSN failed: %v", err)
	}
	if !strings.Contains(stdDSN, "parseTime=true") {
		t.Errorf("BuildDSN = %q, want parseTime=true", stdDSN)
	}

	expDSN, err := buildExportDSN(cfg, "")
	if err != nil {
		t.Fatalf("buildExportDSN failed: %v", err)
	}
	if strings.Contains(expDSN, "parseTime=true") {
		t.Errorf("buildExportDSN = %q, must not enable parseTime", expDSN)
	}
	if !strings.Contains(expDSN, "readTimeout=5m0s") {
		t.Errorf("buildExportDSN = %q, want readTimeout=5m0s", expDSN)
	}
	parsed, err := mysqldrv.ParseDSN(expDSN)
	if err != nil {
		t.Fatalf("ParseDSN failed: %v", err)
	}
	if parsed.ParseTime {
		t.Errorf("parsed.ParseTime = true, want false")
	}
	if parsed.ReadTimeout != 5*time.Minute {
		t.Errorf("parsed.ReadTimeout = %v, want 5m", parsed.ReadTimeout)
	}
}

func renderRawSQLForTest(t *testing.T, raw sql.RawBytes, dbType string) string {
	t.Helper()
	kind, _ := classifyExportColumn(dbType)
	var out bytes.Buffer
	bw := bufio.NewWriter(&out)
	scratch := make([]byte, 4096)
	if err := writeRawSQLLiteral(bw, raw, kind, scratch); err != nil {
		t.Fatalf("writeRawSQLLiteral(%q, %q) failed: %v", dbType, string(raw), err)
	}
	if err := bw.Flush(); err != nil {
		t.Fatalf("bw.Flush failed: %v", err)
	}
	return out.String()
}

func TestClassifyExportColumnAndWriteRawSQLLiteral(t *testing.T) {
	if got := renderRawSQLForTest(t, nil, "VARCHAR"); got != "NULL" {
		t.Errorf("nil = %q, want NULL", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes{}, "VARCHAR"); got != "''" {
		t.Errorf("empty string = %q, want ''", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes("it's\n\r\\x\x00"), "TEXT"); got != `'it''s\n\r\\x\0'` {
		t.Errorf("escaped text = %q", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes("café 🚀"), "VARCHAR"); got != `'café 🚀'` {
		t.Errorf("utf8 text = %q", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes{0xff, 0xfe, 0x01}, "VARCHAR"); got != "0xfffe01" {
		t.Errorf("invalid utf8 text = %q, want 0xfffe01", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes{}, "BLOB"); got != "''" {
		t.Errorf("empty blob = %q, want ''", got)
	}
	if got := renderRawSQLForTest(t, sql.RawBytes{0xde, 0xad, 0xbe, 0xef}, "BLOB"); got != "0xdeadbeef" {
		t.Errorf("blob = %q, want 0xdeadbeef", got)
	}

	largeBlob := bytes.Repeat([]byte{0xab}, 9000)
	gotLarge := renderRawSQLForTest(t, sql.RawBytes(largeBlob), "LONGBLOB")
	if len(gotLarge) != 2+len(largeBlob)*2 || !strings.HasPrefix(gotLarge, "0xabab") {
		t.Errorf("large blob len=%d prefix=%q", len(gotLarge), gotLarge[:min(12, len(gotLarge))])
	}

	for _, tc := range []struct {
		raw    string
		dbType string
		want   string
	}{
		{"42", "INT", "42"},
		{"-123.45", "DECIMAL", "-123.45"},
		{"18446744073709551615", "UNSIGNED BIGINT", "18446744073709551615"},
		{"1.5e-3", "DOUBLE", "1.5e-3"},
		{"NaN", "DOUBLE", "'NaN'"},
		{"2026-12-17 14:05:06.123456", "DATETIME", "'2026-12-17 14:05:06.123456'"},
	} {
		if got := renderRawSQLForTest(t, sql.RawBytes(tc.raw), tc.dbType); got != tc.want {
			t.Errorf("writeRawSQLLiteral(%q, %q) = %q, want %q", tc.dbType, tc.raw, got, tc.want)
		}
	}

	ts := time.Date(2026, 12, 17, 14, 5, 6, 123000000, time.UTC)
	tsExact := time.Date(2026, 12, 17, 14, 5, 6, 0, time.UTC)
	for _, tc := range []struct {
		name     string
		val      any
		dbType   string
		expected string
	}{
		{"date", ts, "DATE", "'2026-12-17'"},
		{"datetime_frac", ts, "DATETIME", "'2026-12-17 14:05:06.123'"},
		{"datetime_zero_frac", tsExact, "DATETIME", "'2026-12-17 14:05:06'"},
	} {
		kind, dateOnly := classifyExportColumn(tc.dbType)
		var out bytes.Buffer
		bw := bufio.NewWriter(&out)
		if err := writeAnySQLLiteral(bw, tc.val, kind, dateOnly, make([]byte, 128)); err != nil {
			t.Fatalf("%s: writeAnySQLLiteral failed: %v", tc.name, err)
		}
		_ = bw.Flush()
		if out.String() != tc.expected {
			t.Errorf("%s: got %q, want %q", tc.name, out.String(), tc.expected)
		}
	}
}

type exportStubConnector struct {
	tables      []string
	rowsPerTbl  int
	delayPerRow time.Duration
}

func (c *exportStubConnector) Connect(context.Context) (driver.Conn, error) {
	return &exportStubConn{cfg: c}, nil
}

func (c *exportStubConnector) Driver() driver.Driver { return exportStubDriver{cfg: c} }

type exportStubDriver struct{ cfg *exportStubConnector }

func (d exportStubDriver) Open(string) (driver.Conn, error) {
	return &exportStubConn{cfg: d.cfg}, nil
}

type exportStubConn struct{ cfg *exportStubConnector }

func (c *exportStubConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("unsupported") }
func (c *exportStubConn) Close() error                        { return nil }
func (c *exportStubConn) Begin() (driver.Tx, error)           { return nil, errors.New("unsupported") }

func (c *exportStubConn) QueryContext(ctx context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	upper := strings.ToUpper(query)
	switch {
	case strings.Contains(upper, "INFORMATION_SCHEMA.TABLES"):
		data := make([][]driver.Value, len(c.cfg.tables))
		for i, tbl := range c.cfg.tables {
			data[i] = []driver.Value{
				tbl, "BASE TABLE", "InnoDB", int64(c.cfg.rowsPerTbl),
				int64(1024), int64(0), int64(0), "utf8mb4", nil, "", "", "",
			}
		}
		return &exportStubRows{
			cols:    []string{"TABLE_NAME", "TABLE_TYPE", "ENGINE", "TABLE_ROWS", "DATA_LENGTH", "INDEX_LENGTH", "DATA_FREE", "TABLE_COLLATION", "AUTO_INCREMENT", "CREATE_TIME", "UPDATE_TIME", "TABLE_COMMENT"},
			dbTypes: []string{"VARCHAR", "VARCHAR", "VARCHAR", "BIGINT", "BIGINT", "BIGINT", "BIGINT", "VARCHAR", "BIGINT", "VARCHAR", "VARCHAR", "VARCHAR"},
			data:    data,
		}, nil
	case strings.Contains(upper, "INFORMATION_SCHEMA.COLUMNS"):
		return &exportStubRows{
			cols:    []string{"TABLE_NAME", "COLUMN_NAME"},
			dbTypes: []string{"VARCHAR", "VARCHAR"},
		}, nil
	case strings.HasPrefix(upper, "SHOW CREATE TABLE "):
		parts := strings.Split(query, "`")
		tbl := "t"
		if len(parts) >= 4 {
			tbl = parts[3]
		}
		ddl := fmt.Sprintf("CREATE TABLE `%s` (`id` INT NOT NULL, `name` VARCHAR(64), `amount` DECIMAL(10,2), `payload` BLOB)", tbl)
		return &exportStubRows{
			cols:    []string{"Table", "Create Table"},
			dbTypes: []string{"VARCHAR", "TEXT"},
			data:    [][]driver.Value{{tbl, ddl}},
		}, nil
	case strings.HasPrefix(upper, "SELECT * FROM "):
		parts := strings.Split(query, "`")
		tbl := "t"
		if len(parts) >= 4 {
			tbl = parts[3]
		}
		data := make([][]driver.Value, c.cfg.rowsPerTbl)
		for i := 0; i < c.cfg.rowsPerTbl; i++ {
			data[i] = []driver.Value{
				[]byte(fmt.Sprintf("%d", i+1)),
				[]byte(fmt.Sprintf("%s's row_%d", tbl, i+1)),
				[]byte(fmt.Sprintf("%d.50", i+1)),
				[]byte{0xde, 0xad, byte(i + 1)},
			}
		}
		return &exportStubRows{
			cols:    []string{"id", "name", "amount", "payload"},
			dbTypes: []string{"INT", "VARCHAR", "DECIMAL", "BLOB"},
			data:    data,
			delay:   c.cfg.delayPerRow,
			ctx:     ctx,
		}, nil
	default:
		return nil, fmt.Errorf("unexpected stub query: %s", query)
	}
}

type exportStubRows struct {
	cols    []string
	dbTypes []string
	data    [][]driver.Value
	idx     int
	delay   time.Duration
	ctx     context.Context
}

func (r *exportStubRows) Columns() []string { return r.cols }
func (r *exportStubRows) Close() error      { return nil }
func (r *exportStubRows) ColumnTypeDatabaseTypeName(index int) string {
	return r.dbTypes[index]
}
func (r *exportStubRows) Next(dest []driver.Value) error {
	if r.delay > 0 && r.ctx != nil {
		select {
		case <-r.ctx.Done():
			return r.ctx.Err()
		case <-time.After(r.delay):
		}
	}
	if r.idx >= len(r.data) {
		return io.EOF
	}
	copy(dest, r.data[r.idx])
	r.idx++
	return nil
}

func TestExportSQLParallelMultiTableAndCancel(t *testing.T) {
	tables := []string{"t1", "t2", "t3", "t4", "t5", "t6"}
	sqlDB := sql.OpenDB(&exportStubConnector{
		tables:     tables,
		rowsPerTbl: 3,
	})
	defer sqlDB.Close()

	conn := &Conn{db: sqlDB}

	var (
		mu       sync.Mutex
		lastProg db.ExportProgress
		out      bytes.Buffer
	)
	err := conn.Export(context.Background(), db.ExportRequest{
		Database:         "appdb",
		Tables:           tables,
		Format:           "sql",
		IncludeStructure: true,
		IncludeData:      true,
		OnProgress: func(p db.ExportProgress) {
			mu.Lock()
			lastProg = p
			mu.Unlock()
		},
	}, &out)
	if err != nil {
		t.Fatalf("parallel Export failed: %v", err)
	}

	sqlText := out.String()
	prevIdx := -1
	for _, tbl := range tables {
		marker := "-- Structure for table `" + tbl + "`"
		idx := strings.Index(sqlText, marker)
		if idx == -1 || idx <= prevIdx {
			t.Fatalf("table %s out of order or missing in export output:\n%s", tbl, sqlText)
		}
		prevIdx = idx
		expectedRow := fmt.Sprintf("(1, '%s''s row_1', 1.50, 0xdead01)", tbl)
		if !strings.Contains(sqlText, expectedRow) {
			t.Errorf("missing formatted row %q in export", expectedRow)
		}
	}

	if lastProg.TablesDone != len(tables) || lastProg.TotalTables != len(tables) {
		t.Errorf("progress tables = %d/%d, want %d/%d", lastProg.TablesDone, lastProg.TotalTables, len(tables), len(tables))
	}
	wantRows := int64(len(tables) * 3)
	if lastProg.RowsExported != wantRows {
		t.Errorf("RowsExported = %d, want %d", lastProg.RowsExported, wantRows)
	}
	if lastProg.BytesWritten != int64(out.Len()) {
		t.Errorf("BytesWritten = %d, want %d", lastProg.BytesWritten, out.Len())
	}

	// Cancellation mid-stream must abort cleanly with context.Canceled and no deadlock/race.
	slowDB := sql.OpenDB(&exportStubConnector{
		tables:      tables,
		rowsPerTbl:  20,
		delayPerRow: 5 * time.Millisecond,
	})
	defer slowDB.Close()
	slowConn := &Conn{db: slowDB}

	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(25*time.Millisecond, cancel)

	var cancelOut bytes.Buffer
	cancelErr := slowConn.Export(ctx, db.ExportRequest{
		Database:         "appdb",
		Tables:           tables,
		Format:           "sql",
		IncludeStructure: true,
		IncludeData:      true,
	}, &cancelOut)
	if !errors.Is(cancelErr, context.Canceled) {
		t.Fatalf("cancelled Export error = %v, want context.Canceled", cancelErr)
	}

	// Many tables with immediate cancellation must return promptly (dispatcher closes remaining streams).
	manyTables := []string{"t01", "t02", "t03", "t04", "t05", "t06", "t07", "t08", "t09", "t10", "t11", "t12"}
	manyDB := sql.OpenDB(&exportStubConnector{
		tables:      manyTables,
		rowsPerTbl:  10,
		delayPerRow: 20 * time.Millisecond,
	})
	defer manyDB.Close()
	manyConn := &Conn{db: manyDB}

	fastCtx, fastCancel := context.WithCancel(context.Background())
	time.AfterFunc(5*time.Millisecond, fastCancel)
	doneCh := make(chan error, 1)
	go func() {
		var tmp bytes.Buffer
		doneCh <- manyConn.Export(fastCtx, db.ExportRequest{
			Database:         "appdb",
			Tables:           manyTables,
			Format:           "sql",
			IncludeStructure: true,
			IncludeData:      true,
		}, &tmp)
	}()
	select {
	case err := <-doneCh:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("fast cancel error = %v, want context.Canceled", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("Export deadlocked instead of finishing promptly after dispatcher cancellation")
	}
}

func BenchmarkWriteRawSQLLiteral(b *testing.B) {
	var discard bytes.Buffer
	bw := bufio.NewWriterSize(&discard, 256*1024)
	hexScratch := make([]byte, 4096)

	vals := []sql.RawBytes{
		sql.RawBytes("123456789"),
		sql.RawBytes("hello world simple ascii text"),
		sql.RawBytes("2026-12-17 13:55:00"),
		sql.RawBytes("98765.4321"),
		sql.RawBytes{0x01, 0x02, 0x03, 0x04, 0xaa, 0xbb, 0xcc, 0xdd},
	}
	kinds := []exportColKind{
		exportColNumeric,
		exportColText,
		exportColDateTime,
		exportColNumeric,
		exportColBinary,
	}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if bw.Available() < 256 {
			bw.Reset(&discard)
			discard.Reset()
		}
		for c := range vals {
			if err := writeRawSQLLiteral(bw, vals[c], kinds[c], hexScratch); err != nil {
				b.Fatal(err)
			}
		}
	}
}
