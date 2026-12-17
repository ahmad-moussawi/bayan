package mysql

import (
	"bytes"
	"compress/gzip"
	"reflect"
	"strings"
	"testing"
	"time"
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
