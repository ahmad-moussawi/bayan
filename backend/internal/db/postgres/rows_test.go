package postgres

import (
	"strings"
	"testing"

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

	// PK-less update uses ctid subquery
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
	if !strings.Contains(ctidUp, `WHERE ctid = (SELECT ctid FROM "public"."logs" WHERE`) || !strings.Contains(ctidUp, "LIMIT 1)") {
		t.Fatalf("expected ctid single-row update fallback, got %q", ctidUp)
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
