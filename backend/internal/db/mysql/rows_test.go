package mysql

import (
	"reflect"
	"strings"
	"testing"

	"woodb/internal/db"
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
			gotSQL, gotArgs, err := buildWhereClause(schema, tc.filters)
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
			if !reflect.DeepEqual(gotArgs, tc.wantArgs) {
				t.Errorf("args = %#v, want %#v", gotArgs, tc.wantArgs)
			}
		})
	}
}
