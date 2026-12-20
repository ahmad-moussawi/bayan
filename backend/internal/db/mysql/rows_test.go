package mysql

import (
	"reflect"
	"strings"
	"testing"

	"bayan/internal/db"
)

func sampleSchema(withPK bool) *db.TableSchema {
	cols := []db.ColumnInfo{
		{Name: "id", Type: "bigint", Key: ""},
		{Name: "email", Type: "varchar(255)", Nullable: false},
		{Name: "bio", Type: "text", Nullable: true},
	}
	var indexes []db.IndexInfo
	if withPK {
		cols[0].Key = "PRI"
		indexes = []db.IndexInfo{{Name: "PRIMARY", Columns: []string{"id"}, Primary: true, Unique: true}}
	}
	return &db.TableSchema{
		Database: "app",
		Name:     "users",
		Columns:  cols,
		Indexes:  indexes,
	}
}

func TestBuildSelectRowsSQL(t *testing.T) {
	schema := sampleSchema(true)

	countSQL, dataSQL, args, page, pageSize, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Database:   "app",
		Table:      "users",
		Page:       2,
		PageSize:   25,
		SortColumn: "email",
		SortDir:    "desc",
		Filters: []db.RowFilter{
			{Column: "email", Operator: "LIKE", Value: "%@example.com"},
			{Column: "bio", Operator: "IS NOT NULL"},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if page != 2 || pageSize != 25 {
		t.Fatalf("page=%d pageSize=%d, want 2/25", page, pageSize)
	}
	if countSQL != "SELECT COUNT(*) FROM `app`.`users` WHERE `email` LIKE ? AND `bio` IS NOT NULL" {
		t.Errorf("countSQL = %q", countSQL)
	}
	wantData := "SELECT * FROM `app`.`users` WHERE `email` LIKE ? AND `bio` IS NOT NULL ORDER BY `email` DESC LIMIT 25 OFFSET 25"
	if dataSQL != wantData {
		t.Errorf("dataSQL = %q, want %q", dataSQL, wantData)
	}
	if !reflect.DeepEqual(args, []any{"%@example.com"}) {
		t.Errorf("args = %#v", args)
	}

	// Reject invalid column or operator
	if _, _, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		SortColumn: "nonexistent; DROP TABLE users",
	}); err == nil {
		t.Fatal("expected error for unknown sort column")
	}

	if _, _, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Filters: []db.RowFilter{{Column: "email", Operator: "OR 1=1", Value: "x"}},
	}); err == nil {
		t.Fatal("expected error for invalid operator")
	}
}

func TestBuildInsertUpdateDeleteSQL(t *testing.T) {
	pkSchema := sampleSchema(true)

	insSQL, insArgs, err := buildInsertSQL(pkSchema, map[string]any{
		"email": "a@b.com",
		"bio":   nil,
	})
	if err != nil {
		t.Fatal(err)
	}
	if insSQL != "INSERT INTO `app`.`users` (`bio`, `email`) VALUES (?, ?)" {
		t.Errorf("insSQL = %q", insSQL)
	}
	if !reflect.DeepEqual(insArgs, []any{nil, "a@b.com"}) {
		t.Errorf("insArgs = %#v", insArgs)
	}

	updSQL, updArgs, err := buildUpdateSQL(pkSchema, map[string]any{"id": 42}, map[string]any{"email": "new@b.com"})
	if err != nil {
		t.Fatal(err)
	}
	if updSQL != "UPDATE `app`.`users` SET `email` = ? WHERE `id` = ?" {
		t.Errorf("updSQL = %q", updSQL)
	}
	if !reflect.DeepEqual(updArgs, []any{"new@b.com", 42}) {
		t.Errorf("updArgs = %#v", updArgs)
	}

	// Table without PK should append LIMIT 1 and emit IS NULL for nil key columns
	noPKSchema := sampleSchema(false)
	delSQL, delArgs, err := buildDeleteSQL(noPKSchema, map[string]any{"email": "x@y.com", "bio": nil})
	if err != nil {
		t.Fatal(err)
	}
	if delSQL != "DELETE FROM `app`.`users` WHERE `bio` IS NULL AND `email` = ? LIMIT 1" {
		t.Errorf("delSQL = %q", delSQL)
	}
	if !reflect.DeepEqual(delArgs, []any{"x@y.com"}) {
		t.Errorf("delArgs = %#v", delArgs)
	}

	// Unknown column rejected
	if _, _, err := buildUpdateSQL(pkSchema, map[string]any{"id": 1}, map[string]any{"bad": "x"}); err == nil || !strings.Contains(err.Error(), "unknown column") {
		t.Fatalf("expected unknown column error, got %v", err)
	}
}

func TestBuildWhereClauseMultiValue(t *testing.T) {
	schema := sampleSchema(true)

	tests := []struct {
		name     string
		filters  []db.RowFilter
		wantSQL  string
		wantArgs []any
		wantErr  bool
	}{
		{
			name: "equals OR uses IN",
			filters: []db.RowFilter{
				{Column: "email", Operator: "=", Values: []string{"a@x.com", "b@x.com"}, Combiner: "OR"},
			},
			wantSQL:  " WHERE `email` IN (?, ?)",
			wantArgs: []any{"a@x.com", "b@x.com"},
		},
		{
			name: "equals AND parenthesizes",
			filters: []db.RowFilter{
				{Column: "email", Operator: "=", Values: []string{"a@x.com", "b@x.com"}, Combiner: "AND"},
			},
			wantSQL:  " WHERE (`email` = ? AND `email` = ?)",
			wantArgs: []any{"a@x.com", "b@x.com"},
		},
		{
			name: "not equals AND uses NOT IN",
			filters: []db.RowFilter{
				{Column: "email", Operator: "!=", Values: []string{"a@x.com", "b@x.com"}, Combiner: "AND"},
			},
			wantSQL:  " WHERE `email` NOT IN (?, ?)",
			wantArgs: []any{"a@x.com", "b@x.com"},
		},
		{
			name: "not equals OR parenthesizes",
			filters: []db.RowFilter{
				{Column: "email", Operator: "!=", Values: []string{"a@x.com", "b@x.com"}, Combiner: "OR"},
			},
			wantSQL:  " WHERE (`email` != ? OR `email` != ?)",
			wantArgs: []any{"a@x.com", "b@x.com"},
		},
		{
			name: "CONTAINS OR escapes wildcards",
			filters: []db.RowFilter{
				{Column: "bio", Operator: "CONTAINS", Values: []string{"100%_!done", "admin"}, Combiner: "OR"},
			},
			wantSQL:  " WHERE (`bio` LIKE ? ESCAPE '!' OR `bio` LIKE ? ESCAPE '!')",
			wantArgs: []any{"%100!%!_!!done%", "%admin%"},
		},
		{
			name: "CONTAINS AND",
			filters: []db.RowFilter{
				{Column: "bio", Operator: "CONTAINS", Values: []string{"go", "sql"}, Combiner: "AND"},
			},
			wantSQL:  " WHERE (`bio` LIKE ? ESCAPE '!' AND `bio` LIKE ? ESCAPE '!')",
			wantArgs: []any{"%go%", "%sql%"},
		},
		{
			name: "NOT CONTAINS AND with outer filter",
			filters: []db.RowFilter{
				{Column: "bio", Operator: "NOT CONTAINS", Values: []string{"spam", "bot"}, Combiner: "AND"},
				{Column: "email", Operator: "LIKE", Values: []string{"%@a.com", "%@b.com"}, Combiner: "OR"},
				{Column: "id", Operator: "NOT LIKE", Values: []string{"0%", "9%"}, Combiner: "AND"},
			},
			wantSQL:  " WHERE (`bio` NOT LIKE ? ESCAPE '!' AND `bio` NOT LIKE ? ESCAPE '!') AND (`email` LIKE ? OR `email` LIKE ?) AND (`id` NOT LIKE ? AND `id` NOT LIKE ?)",
			wantArgs: []any{"%spam%", "%bot%", "%@a.com", "%@b.com", "0%", "9%"},
		},
		{
			name: "invalid combiner rejected",
			filters: []db.RowFilter{
				{Column: "email", Operator: "=", Values: []string{"a", "b"}, Combiner: "OR 1=1"},
			},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotSQL, gotArgs, err := buildWhereClause(schema, tc.filters, "")
			if tc.wantErr {
				if err == nil {
					t.Fatal("expected error, got nil")
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotSQL != tc.wantSQL {
				t.Errorf("SQL = %q, want %q", gotSQL, tc.wantSQL)
			}
			if !(len(gotArgs) == 0 && len(tc.wantArgs) == 0) && !reflect.DeepEqual(gotArgs, tc.wantArgs) {
				t.Errorf("args = %#v, want %#v", gotArgs, tc.wantArgs)
			}
		})
	}
}

func TestBuildSelectRowsRawWhere(t *testing.T) {
	schema := sampleSchema(true)

	tests := []struct {
		name     string
		filters  []db.RowFilter
		rawWhere string
		wantSQL  string
		wantArgs []any
		wantErr  bool
	}{
		{
			name:     "simple compound condition",
			rawWhere: "id > 5 or id < 100",
			wantSQL:  "SELECT * FROM `app`.`users` WHERE (id > 5 or id < 100) LIMIT 50 OFFSET 0",
		},
		{
			name:     "strips leading WHERE keyword",
			rawWhere: "  WHERE id > 5  ",
			wantSQL:  "SELECT * FROM `app`.`users` WHERE (id > 5) LIMIT 50 OFFSET 0",
		},
		{
			name:     "combines structured filters and rawWhere with AND",
			filters:  []db.RowFilter{{Column: "email", Operator: "=", Value: "a@b.com"}},
			rawWhere: "id > 5 or id < 100",
			wantSQL:  "SELECT * FROM `app`.`users` WHERE `email` = ? AND (id > 5 or id < 100) LIMIT 50 OFFSET 0",
			wantArgs: []any{"a@b.com"},
		},
		{
			name:     "allows nested parenthesized subquery and quoted special chars",
			rawWhere: "id IN (SELECT id FROM other LIMIT 5) AND bio = 'a;b -- c'",
			wantSQL:  "SELECT * FROM `app`.`users` WHERE (id IN (SELECT id FROM other LIMIT 5) AND bio = 'a;b -- c') LIMIT 50 OFFSET 0",
		},
		{
			name:     "rejects bare WHERE",
			rawWhere: "WHERE   ",
			wantErr:  true,
		},
		{
			name:     "rejects semicolons",
			rawWhere: "id = 1; DROP TABLE users",
			wantErr:  true,
		},
		{
			name:     "rejects double dash comments",
			rawWhere: "id = 1 -- trailing",
			wantErr:  true,
		},
		{
			name:     "rejects hash comments",
			rawWhere: "id = 1 # trailing",
			wantErr:  true,
		},
		{
			name:     "rejects block comments",
			rawWhere: "id = 1 /* comment */",
			wantErr:  true,
		},
		{
			name:     "rejects unbalanced parentheses",
			rawWhere: "id = 1) OR (1=1",
			wantErr:  true,
		},
		{
			name:     "rejects unclosed quote",
			rawWhere: "email = 'unterminated",
			wantErr:  true,
		},
		{
			name:     "rejects top-level UNION",
			rawWhere: "id = 1 UNION SELECT 1,2,3",
			wantErr:  true,
		},
		{
			name:     "rejects top-level ORDER BY",
			rawWhere: "id > 0 ORDER BY id DESC",
			wantErr:  true,
		},
		{
			name:     "rejects top-level LIMIT",
			rawWhere: "id > 0 LIMIT 1",
			wantErr:  true,
		},
		{
			name:     "rejects top-level FOR UPDATE",
			rawWhere: "id = 1 FOR UPDATE",
			wantErr:  true,
		},
		{
			name:     "rejects INTO OUTFILE",
			rawWhere: "id = 1 INTO OUTFILE '/tmp/x'",
			wantErr:  true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			_, gotSQL, gotArgs, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
				Database: "app",
				Table:    "users",
				Filters:  tc.filters,
				RawWhere: tc.rawWhere,
			})
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for rawWhere %q, got SQL %q", tc.rawWhere, gotSQL)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if gotSQL != tc.wantSQL {
				t.Errorf("dataSQL = %q, want %q", gotSQL, tc.wantSQL)
			}
			if !(len(gotArgs) == 0 && len(tc.wantArgs) == 0) && !reflect.DeepEqual(gotArgs, tc.wantArgs) {
				t.Errorf("args = %#v, want %#v", gotArgs, tc.wantArgs)
			}
		})
	}
}

func TestBuildWhereIncludeNullAndColumnValuesSQL(t *testing.T) {
	schema := &db.TableSchema{
		Database: "app",
		Name:     "invoices",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "account_id", Type: "bigint", Nullable: true},
			{Name: "status", Type: "varchar(32)", Nullable: false},
		},
	}

	// IncludeNull combined with values
	w1, args1, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "=", Values: []string{"1", "2"}, Combiner: "OR", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w1 != " WHERE (`account_id` IN (?, ?) OR `account_id` IS NULL)" {
		t.Fatalf("w1 = %q", w1)
	}
	if !reflect.DeepEqual(args1, []any{"1", "2"}) {
		t.Fatalf("args1 = %#v", args1)
	}

	// IncludeNull alone
	w2, args2, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "=", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w2 != " WHERE `account_id` IS NULL" || len(args2) != 0 {
		t.Fatalf("w2 = %q args2 = %#v", w2, args2)
	}

	// IncludeNull with != and empty value must not emit invalid NOT IN ()
	w3, args3, err := buildWhereClause(schema, []db.RowFilter{
		{Column: "account_id", Operator: "!=", IncludeNull: true},
	}, "")
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if w3 != " WHERE (`account_id` != ? OR `account_id` IS NULL)" || !reflect.DeepEqual(args3, []any{""}) {
		t.Fatalf("w3 = %q args3 = %#v", w3, args3)
	}

	// Distinct values without FK
	nullSQL, nullArgs, valSQL, valArgs, err := buildColumnValuesSQL(
		schema, "status",
		[]db.RowFilter{{Column: "account_id", Operator: "=", Value: "42"}},
		"", "pa%", 50, "", "", "",
	)
	if err != nil {
		t.Fatalf("buildColumnValuesSQL no-FK err: %v", err)
	}
	if !strings.Contains(nullSQL, "`account_id` = ? AND `status` IS NULL") || !reflect.DeepEqual(nullArgs, []any{"42"}) {
		t.Fatalf("nullSQL=%q nullArgs=%#v", nullSQL, nullArgs)
	}
	if !strings.Contains(valSQL, "LOWER(CAST(`status` AS CHAR)) LIKE LOWER(?) ESCAPE '!'") || !strings.Contains(valSQL, "LIMIT 51") {
		t.Fatalf("valSQL=%q", valSQL)
	}
	if !reflect.DeepEqual(valArgs, []any{"42", "%pa!%%"}) {
		t.Fatalf("valArgs=%#v", valArgs)
	}

	// Distinct values with FK LEFT JOIN
	_, _, fkValSQL, fkValArgs, err := buildColumnValuesSQL(
		schema, "account_id",
		[]db.RowFilter{{Column: "status", Operator: "=", Value: "paid"}},
		"id > 0", "acme", 20, "`app`.`accounts`", "id", "name",
	)
	if err != nil {
		t.Fatalf("buildColumnValuesSQL FK err: %v", err)
	}
	if !strings.Contains(fkValSQL, "FROM (SELECT `account_id` AS _val, COUNT(*) AS _cnt FROM `app`.`invoices` WHERE `status` = ? AND (id > 0) AND `account_id` IS NOT NULL GROUP BY `account_id`) AS _g LEFT JOIN `app`.`accounts` AS _r ON _g._val = _r.`id`") {
		t.Fatalf("fkValSQL = %q", fkValSQL)
	}
	if !strings.Contains(fkValSQL, "MIN(CAST(_r.`name` AS CHAR)) AS _lbl") || !strings.Contains(fkValSQL, "LIMIT 21") {
		t.Fatalf("fkValSQL missing label/limit: %q", fkValSQL)
	}
	if !reflect.DeepEqual(fkValArgs, []any{"paid", "%acme%", "%acme%"}) {
		t.Fatalf("fkValArgs = %#v", fkValArgs)
	}

	// Fast FK lookup SQL
	lkSQL, lkArgs := buildFKLookupSQL("`app`.`accounts`", "id", "name", []string{"1", "2"})
	if lkSQL != "SELECT _r.`id`, CAST(_r.`name` AS CHAR) FROM `app`.`accounts` AS _r WHERE _r.`id` IN (?, ?)" {
		t.Fatalf("lkSQL = %q", lkSQL)
	}
	if !reflect.DeepEqual(lkArgs, []any{"1", "2"}) {
		t.Fatalf("lkArgs = %#v", lkArgs)
	}
}

func TestValidateRawSelectAndBuildSQL(t *testing.T) {
	schema := &db.TableSchema{
		Database: "app",
		Name:     "orders",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "status", Type: "varchar(32)"},
			{Name: "created_at", Type: "datetime"},
		},
	}

	// Leading SELECT keyword is stripped; EXTRACT(... FROM ...) inside parens is allowed.
	cleaned, err := validateRawSelect("SELECT id, EXTRACT(YEAR FROM created_at) AS yr")
	if err != nil || cleaned != "id, EXTRACT(YEAR FROM created_at) AS yr" {
		t.Fatalf("validateRawSelect valid = (%q, %v)", cleaned, err)
	}

	for _, bad := range []string{
		"SELECT",
		"id; DROP TABLE orders",
		"id -- comment",
		"id /* block */",
		"id FROM other_table",
		"id WHERE 1=1",
		"id UNION SELECT 1",
		"id LIMIT 1",
		"id INTO OUTFILE '/tmp/x'",
		"'unclosed",
		"COUNT(id",
	} {
		if _, err := validateRawSelect(bad); err == nil {
			t.Errorf("expected validateRawSelect(%q) to fail", bad)
		}
	}

	// Normal custom SELECT keeps simple COUNT(*) and custom data projection.
	countSQL, dataSQL, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:      1,
		PageSize:  25,
		RawSelect: "id, UPPER(status) AS upper_status",
	})
	if err != nil {
		t.Fatalf("buildSelectRowsSQL custom err: %v", err)
	}
	if countSQL != "SELECT COUNT(*) FROM `app`.`orders`" {
		t.Fatalf("countSQL = %q", countSQL)
	}
	if dataSQL != "SELECT id, UPPER(status) AS upper_status FROM `app`.`orders` LIMIT 25 OFFSET 0" {
		t.Fatalf("dataSQL = %q", dataSQL)
	}

	// DISTINCT wraps COUNT(*).
	distCount, distData, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:      1,
		PageSize:  25,
		RawSelect: "DISTINCT status",
		RawWhere:  "id > 0",
	})
	if err != nil {
		t.Fatalf("buildSelectRowsSQL distinct err: %v", err)
	}
	if distCount != "SELECT COUNT(*) FROM (SELECT DISTINCT status FROM `app`.`orders` WHERE (id > 0)) AS _bayan_cnt" {
		t.Fatalf("distCount = %q", distCount)
	}
	if distData != "SELECT DISTINCT status FROM `app`.`orders` WHERE (id > 0) LIMIT 25 OFFSET 0" {
		t.Fatalf("distData = %q", distData)
	}
}

func TestBuildSelectRowsSQLGroupBy(t *testing.T) {
	schema := &db.TableSchema{
		Database: "app",
		Name:     "orders",
		Columns: []db.ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "category", Type: "varchar(64)"},
			{Name: "amount", Type: "decimal(10,2)"},
			{Name: "created_at", Type: "datetime"},
		},
	}

	countSQL, dataSQL, args, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:     2,
		PageSize: 20,
		Filters:  []db.RowFilter{{Column: "category", Operator: "!=", Value: "test"}},
		GroupBy: []db.GroupBySpec{
			{Column: "created_at", Granularity: "month"},
			{Column: "category"},
		},
		Aggregates: []db.GroupAggregate{{Fn: "SUM", Column: "amount"}},
	})
	if err != nil {
		t.Fatalf("buildSelectRowsSQL groupBy err: %v", err)
	}
	wantCount := "SELECT COUNT(*) FROM (SELECT 1 FROM `app`.`orders` WHERE `category` != ? GROUP BY DATE_FORMAT(`created_at`, '%Y-%m'), `category`) AS _bayan_grp_cnt"
	if countSQL != wantCount {
		t.Fatalf("countSQL = %q, want %q", countSQL, wantCount)
	}
	wantData := "SELECT DATE_FORMAT(`created_at`, '%Y-%m') AS `created_at_month`, `category` AS `category`, COUNT(*) AS `count`, SUM(`amount`) AS `sum_amount` FROM `app`.`orders` WHERE `category` != ? GROUP BY DATE_FORMAT(`created_at`, '%Y-%m'), `category` ORDER BY `created_at_month` DESC LIMIT 20 OFFSET 20"
	if dataSQL != wantData {
		t.Fatalf("dataSQL = %q, want %q", dataSQL, wantData)
	}
	if !reflect.DeepEqual(args, []any{"test"}) {
		t.Fatalf("args = %#v", args)
	}

	// Sorting by computed alias works
	_, sortedData, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:       1,
		PageSize:   10,
		GroupBy:    []db.GroupBySpec{{Column: "category"}},
		Aggregates: []db.GroupAggregate{{Fn: "SUM", Column: "amount"}},
		SortColumn: "sum_amount",
		SortDir:    "asc",
	})
	if err != nil {
		t.Fatalf("sort by alias err: %v", err)
	}
	if !strings.HasSuffix(sortedData, "ORDER BY `sum_amount` ASC LIMIT 10 OFFSET 0") {
		t.Fatalf("sortedData = %q", sortedData)
	}

	// Sorting by ungrouped column is rejected
	if _, _, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:       1,
		PageSize:   10,
		GroupBy:    []db.GroupBySpec{{Column: "category"}},
		SortColumn: "amount",
	}); err == nil {
		t.Fatal("expected error sorting by ungrouped column")
	}

	// Aggregate rawSelect combines cleanly with GROUP BY, preserving group keys, COUNT(*), and default order
	rawCount, rawData, _, _, _, err := buildSelectRowsSQL(schema, db.RowQueryRequest{
		Page:      1,
		PageSize:  10,
		GroupBy:   []db.GroupBySpec{{Column: "created_at", Granularity: "month"}},
		RawSelect: "SUM(amount) AS revenue",
	})
	if err != nil {
		t.Fatalf("groupBy + rawSelect err: %v", err)
	}
	wantRawCount := "SELECT COUNT(*) FROM (SELECT 1 FROM `app`.`orders` GROUP BY DATE_FORMAT(`created_at`, '%Y-%m')) AS _bayan_grp_cnt"
	if rawCount != wantRawCount {
		t.Fatalf("rawCount = %q, want %q", rawCount, wantRawCount)
	}
	wantRawData := "SELECT DATE_FORMAT(`created_at`, '%Y-%m') AS `created_at_month`, COUNT(*) AS `count`, SUM(amount) AS revenue FROM `app`.`orders` GROUP BY DATE_FORMAT(`created_at`, '%Y-%m') ORDER BY `created_at_month` DESC LIMIT 10 OFFSET 0"
	if rawData != wantRawData {
		t.Fatalf("rawData = %q, want %q", rawData, wantRawData)
	}
}
