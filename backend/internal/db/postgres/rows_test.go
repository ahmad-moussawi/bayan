package postgres

import (
	"strings"
	"testing"
	"time"

	"woodb/internal/db"
)

func TestBuildWhereAndRowSQL(t *testing.T) {
	schema := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "orders",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "customer", Type: "text", Nullable: true},
		},
	}

	whereSQL, args, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "customer", Operator: "CONTAINS", Value: "ali%ce"},
		{Column: "id", Operator: "=", Value: "42", Combiner: "AND"},
	}, "")
	if err != nil {
		t.Fatalf("buildWhereClause err: %v", err)
	}
	if !strings.Contains(whereSQL, `ILIKE $1 ESCAPE '!'`) || !strings.Contains(whereSQL, `"id" = $2`) {
		t.Fatalf("unexpected whereSQL: %q", whereSQL)
	}
	if len(args) != 2 || args[0] != `%ali\%ce%` && args[0] != `%ali!%ce%` || args[1] != "42" {
		t.Fatalf("unexpected args: %#v", args)
	}

	if _, err := validateRawWhere("1=1; DROP TABLE orders"); err == nil {
		t.Fatal("expected semicolon in raw WHERE to be rejected")
	}

	// PK update uses PK column directly
	upSQL, upArgs, err := buildUpdateSQL(schema, map[string]any{"id": 7}, map[string]any{"customer": "Bob"})
	if err != nil {
		t.Fatalf("buildUpdateSQL PK err: %v", err)
	}
	if upSQL != `UPDATE "public"."orders" SET "customer" = $1 WHERE "id" = $2` || len(upArgs) != 2 {
		t.Fatalf("unexpected PK update: %q args=%#v", upSQL, upArgs)
	}

	// PK-less update uses (tableoid, ctid) subquery
	pkless := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "logs",
		Columns:  []db.ColumnInfo{{Name: "msg", Type: "text", Nullable: true}},
	}
	ctidUp, _, err := buildUpdateSQL(pkless, map[string]any{"msg": "old"}, map[string]any{"msg": "new"})
	if err != nil {
		t.Fatalf("buildUpdateSQL ctid err: %v", err)
	}
	if !strings.Contains(ctidUp, `WHERE (tableoid, ctid) = (SELECT tableoid, ctid FROM "public"."logs" WHERE`) || !strings.Contains(ctidUp, "LIMIT 1)") {
		t.Fatalf("expected (tableoid, ctid) single-row update fallback, got %q", ctidUp)
	}

	ctidDel, _, err := buildDeleteSQL(pkless, map[string]any{"msg": nil})
	if err != nil {
		t.Fatalf("buildDeleteSQL ctid err: %v", err)
	}
	if !strings.Contains(ctidDel, `"msg" IS NULL`) || !strings.Contains(ctidDel, "LIMIT 1)") {
		t.Fatalf("expected ctid delete with IS NULL, got %q", ctidDel)
	}
}

func TestQueryClassification(t *testing.T) {
	if !expectsRows("INSERT INTO t(a) VALUES (1) RETURNING id") {
		t.Fatal("expected INSERT ... RETURNING to expect rows")
	}
	if expectsRows("INSERT INTO t(a) VALUES (1)") {
		t.Fatal("plain INSERT should not expect rows")
	}
	if !isReadOnlyStatement("WITH cte AS (SELECT 1) SELECT * FROM cte") {
		t.Fatal("expected CTE SELECT to be read-only")
	}
	if isReadOnlyStatement("WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d") {
		t.Fatal("expected writable CTE to be rejected in read-only mode")
	}
	if isReadOnlyStatement("SELECT * INTO tmp FROM t") {
		t.Fatal("expected SELECT INTO to be rejected in read-only mode")
	}
	if isReadOnlyStatement("EXPLAIN ANALYZE DELETE FROM t") {
		t.Fatal("expected EXPLAIN ANALYZE DELETE to be rejected in read-only mode")
	}
}

func TestValidateRawWhereAndKeyPredicates(t *testing.T) {
	// Safe E'...' escaped single quote
	safeWhere, err := validateRawWhere(`msg = E'foo\'bar'`)
	if err != nil || safeWhere != `msg = E'foo\'bar'` {
		t.Fatalf("validateRawWhere safe E-string = (%q, %v)", safeWhere, err)
	}
	// Semicolon inside unclosed E-string after trailing backslash must fail; escaped quote before injection must also fail
	if _, err := validateRawWhere(`msg = E'a\\'; DROP TABLE users`); err == nil {
		t.Fatal("expected injected semicolon after escaped backslash in E-string to be rejected")
	}

	// json columns compare as text, and synthetic "[BLOB N bytes]" keys match octet_length
	schema := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "events",
		Columns: []db.ColumnInfo{
			{Name: "meta", Type: "json"},
			{Name: "payload", Type: "bytea"},
		},
	}
	delSQL, args, err := buildDeleteSQL(schema, map[string]any{
		"meta":    `{"a":1}`,
		"payload": "[BLOB 12 bytes]",
	})
	if err != nil {
		t.Fatalf("buildDeleteSQL err: %v", err)
	}
	if !strings.Contains(delSQL, `CAST("meta" AS TEXT) = $`) {
		t.Fatalf("expected CAST(\"meta\" AS TEXT) for json column, got %q", delSQL)
	}
	if !strings.Contains(delSQL, `octet_length("payload") = $`) {
		t.Fatalf("expected octet_length(\"payload\") for synthetic bytea placeholder, got %q", delSQL)
	}
	if len(args) != 2 {
		t.Fatalf("expected 2 args, got %#v", args)
	}

	// normalizePGValue preserves fractional microseconds and timezones
	tsWithZone := time.Date(2026, 12, 17, 14, 5, 6, 123456000, time.UTC)
	gotTS := normalizePGValue(tsWithZone, db.ResultColumn{Name: "created_at", Type: "timestamptz"})
	if gotStr, ok := gotTS.(string); !ok || !strings.Contains(gotStr, "2026-12-17 14:05:06.123456") {
		t.Fatalf("normalizePGValue timestamptz = %#v, want microsecond precision", gotTS)
	}
}
