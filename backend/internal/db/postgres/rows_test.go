package postgres

import (
	"strings"
	"testing"
	"time"

	"bayan/internal/db"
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

func TestBuildWhereIncludeNullAndColumnValuesSQL(t *testing.T) {
	schema := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "invoices",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "account_id", Type: "uuid", Nullable: true},
			{Name: "status", Type: "text", Nullable: false},
			{Name: "meta", Type: "json", Nullable: true},
		},
	}

	// IncludeNull combined with values
	w1, args1, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "=", Values: []string{"u1", "u2"}, Combiner: "OR", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w1 != ` WHERE ("account_id" IN ($1, $2) OR "account_id" IS NULL)` || len(args1) != 2 {
		t.Fatalf("w1=%q args1=%#v", w1, args1)
	}

	// IncludeNull alone
	w2, args2, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "=", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w2 != ` WHERE "account_id" IS NULL` || len(args2) != 0 {
		t.Fatalf("w2=%q args2=%#v", w2, args2)
	}

	// IncludeNull with != and empty value must not emit invalid NOT IN ()
	w3, args3, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "!=", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w3 != ` WHERE ("account_id" != $1 OR "account_id" IS NULL)` || len(args3) != 1 || args3[0] != "" {
		t.Fatalf("w3=%q args3=%#v", w3, args3)
	}

	// json column casts to TEXT for GROUP BY
	_, _, jsonValSQL, _, err := buildColumnValuesSQL(
		schema, &schema.Columns[3], nil, "", "", 25, "", "", "",
	)
	if err != nil {
		t.Fatalf("json column values err: %v", err)
	}
	if !strings.Contains(jsonValSQL, `SELECT CAST("meta" AS TEXT) AS _val`) || !strings.Contains(jsonValSQL, `GROUP BY CAST("meta" AS TEXT)`) {
		t.Fatalf("jsonValSQL=%q", jsonValSQL)
	}

	// FK LEFT JOIN casts display column inside MIN(CAST(... AS TEXT)) and reuses search placeholder
	nullSQL, nullArgs, fkValSQL, fkValArgs, err := buildColumnValuesSQL(
		schema, &schema.Columns[1],
		[]db.RowFilter{{Column: "status", Operator: "=", Value: "paid"}},
		"", "acme", 50, `"public"."accounts"`, "id", "is_active",
	)
	if err != nil {
		t.Fatalf("fk column values err: %v", err)
	}
	if !strings.Contains(nullSQL, `"status" = $1 AND "account_id" IS NULL`) || len(nullArgs) != 1 || nullArgs[0] != "paid" {
		t.Fatalf("nullSQL=%q nullArgs=%#v", nullSQL, nullArgs)
	}
	if !strings.Contains(fkValSQL, `MIN(CAST(_r."is_active" AS TEXT)) AS _lbl`) {
		t.Fatalf("expected MIN(CAST(... AS TEXT)) in %q", fkValSQL)
	}
	if !strings.Contains(fkValSQL, `CAST(_g._val AS TEXT) ILIKE $2 ESCAPE '!' OR CAST(_r."is_active" AS TEXT) ILIKE $2 ESCAPE '!'`) {
		t.Fatalf("expected reused $2 ILIKE search in %q", fkValSQL)
	}
	if !strings.Contains(fkValSQL, "LIMIT 51") || len(fkValArgs) != 2 || fkValArgs[1] != "%acme%" {
		t.Fatalf("fkValSQL=%q fkValArgs=%#v", fkValSQL, fkValArgs)
	}

	// Fast FK lookup SQL
	lkSQL, lkArgs := buildFKLookupSQL(`"public"."accounts"`, "id", "name", []string{"a", "b"})
	if lkSQL != `SELECT _r."id", CAST(_r."name" AS TEXT) FROM "public"."accounts" AS _r WHERE _r."id" IN ($1, $2)` || len(lkArgs) != 2 {
		t.Fatalf("lkSQL=%q lkArgs=%#v", lkSQL, lkArgs)
	}
}

func TestValidateRawSelectAndBuildSQL(t *testing.T) {
	schema := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "invoices",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "status", Type: "text"},
			{Name: "meta", Type: "jsonb"},
		},
	}

	cleaned, err := validateRawSelect(`SELECT id, meta->>'plan' AS plan, E'a\'b' AS tag`)
	if err != nil || cleaned != `id, meta->>'plan' AS plan, E'a\'b' AS tag` {
		t.Fatalf("validateRawSelect valid = (%q, %v)", cleaned, err)
	}

	for _, bad := range []string{
		"SELECT",
		"id; DROP TABLE invoices",
		"id -- comment",
		"id /* block */",
		"id FROM pg_tables",
		"id WHERE true",
		"id UNION SELECT 1",
		"id INTO temp_t",
		"id COPY invoices TO '/tmp/x'",
		"$tag$unclosed",
	} {
		if _, err := validateRawSelect(bad); err == nil {
			t.Errorf("expected validateRawSelect(%q) to fail", bad)
		}
	}

	countSQL, dataSQL, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:      1,
		PageSize:  20,
		RawSelect: "DISTINCT ON (status) id, status",
	})
	if err != nil {
		t.Fatalf("buildSelectRowsSQL distinct on err: %v", err)
	}
	wantCount := `SELECT COUNT(*) FROM (SELECT DISTINCT ON (status) id, status FROM "public"."invoices") AS _bayan_cnt`
	if countSQL != wantCount {
		t.Fatalf("countSQL = %q, want %q", countSQL, wantCount)
	}
	wantData := `SELECT DISTINCT ON (status) id, status FROM "public"."invoices" LIMIT 20 OFFSET 0`
	if dataSQL != wantData {
		t.Fatalf("dataSQL = %q, want %q", dataSQL, wantData)
	}
}

func TestBuildSelectRowsSQLGroupBy(t *testing.T) {
	schema := &db.TableSchema{
		Database: "appdb",
		Schema:   "public",
		Name:     "invoices",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "category", Type: "text"},
			{Name: "total", Type: "numeric"},
			{Name: "issued_at", Type: "timestamptz"},
		},
	}

	countSQL, dataSQL, args, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:     1,
		PageSize: 15,
		Filters:  []db.RowFilter{{Column: "category", Operator: "=", Value: "saas"}},
		GroupBy: []db.GroupBySpec{
			{Column: "issued_at", Granularity: "year"},
			{Column: "category"},
		},
		Aggregates: []db.GroupAggregate{{Fn: "AVG", Column: "total"}},
	})
	if err != nil {
		t.Fatalf("postgres groupBy err: %v", err)
	}
	wantCount := `SELECT COUNT(*) FROM (SELECT 1 FROM "public"."invoices" WHERE "category" = $1 GROUP BY to_char("issued_at", 'YYYY'), "category") AS _bayan_grp_cnt`
	if countSQL != wantCount {
		t.Fatalf("countSQL = %q, want %q", countSQL, wantCount)
	}
	wantData := `SELECT to_char("issued_at", 'YYYY') AS "issued_at_year", "category" AS "category", COUNT(*) AS "count", AVG("total") AS "avg_total" FROM "public"."invoices" WHERE "category" = $1 GROUP BY to_char("issued_at", 'YYYY'), "category" ORDER BY "issued_at_year" DESC LIMIT 15 OFFSET 0`
	if dataSQL != wantData {
		t.Fatalf("dataSQL = %q, want %q", dataSQL, wantData)
	}
	if len(args) != 1 || args[0] != "saas" {
		t.Fatalf("args = %#v", args)
	}

	// Explicit sort by count alias
	_, countSorted, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:       1,
		PageSize:   10,
		GroupBy:    []db.GroupBySpec{{Column: "category"}},
		SortColumn: "count",
		SortDir:    "asc",
	})
	if err != nil {
		t.Fatalf("sort by count err: %v", err)
	}
	if !strings.HasSuffix(countSorted, `ORDER BY "count" ASC LIMIT 10 OFFSET 0`) {
		t.Fatalf("countSorted = %q", countSorted)
	}

	// Reject ungrouped sort column
	if _, _, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:       1,
		PageSize:   10,
		GroupBy:    []db.GroupBySpec{{Column: "category"}},
		SortColumn: "total",
	}); err == nil {
		t.Fatal("expected error sorting by ungrouped column")
	}

	// Aggregate rawSelect combines cleanly with GROUP BY
	rawCount, rawData, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:      1,
		PageSize:  10,
		GroupBy:   []db.GroupBySpec{{Column: "category"}},
		RawSelect: "SUM(total) AS revenue",
	})
	if err != nil {
		t.Fatalf("postgres groupBy + rawSelect err: %v", err)
	}
	wantRawCount := `SELECT COUNT(*) FROM (SELECT 1 FROM "public"."invoices" GROUP BY "category") AS _bayan_grp_cnt`
	if rawCount != wantRawCount {
		t.Fatalf("rawCount = %q, want %q", rawCount, wantRawCount)
	}
	wantRawData := `SELECT "category" AS "category", COUNT(*) AS "count", SUM(total) AS revenue FROM "public"."invoices" GROUP BY "category" ORDER BY "count" DESC LIMIT 10 OFFSET 0`
	if rawData != wantRawData {
		t.Fatalf("rawData = %q, want %q", rawData, wantRawData)
	}
}
