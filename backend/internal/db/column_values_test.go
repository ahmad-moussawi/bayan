package db

import (
	"errors"
	"reflect"
	"testing"
)

func TestChooseDefaultDisplayColumn(t *testing.T) {
	// 1. Prefers exact priority names in order (name beats email/code).
	s1 := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "id", Type: "bigint"},
			{Name: "avatar", Type: "blob"},
			{Name: "email", Type: "varchar(255)"},
			{Name: "name", Type: "varchar(120)"},
			{Name: "code", Type: "varchar(32)"},
		},
	}
	got, cols := ChooseDefaultDisplayColumn(s1, "id")
	if got != "name" {
		t.Fatalf("got %q, want %q", got, "name")
	}
	wantCols := []string{"id", "email", "name", "code"}
	if !reflect.DeepEqual(cols, wantCols) {
		t.Fatalf("cols = %v, want %v", cols, wantCols)
	}

	// 2. Prefers text-like suffix columns over numeric suffix columns.
	s2 := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "id", Type: "int"},
			{Name: "ref_code", Type: "int"},
			{Name: "company_title", Type: "varchar(200)"},
		},
	}
	if got, _ := ChooseDefaultDisplayColumn(s2, "id"); got != "company_title" {
		t.Fatalf("got %q, want %q", got, "company_title")
	}

	// 3. Skips secret-looking columns when falling back to first text-like column.
	s3 := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "id", Type: "int"},
			{Name: "password_hash", Type: "varchar(255)"},
			{Name: "api_token", Type: "varchar(255)"},
			{Name: "handle", Type: "varchar(64)"},
		},
	}
	if got, _ := ChooseDefaultDisplayColumn(s3, "id"); got != "handle" {
		t.Fatalf("got %q, want %q", got, "handle")
	}

	// 4. Falls back to first non-ref column, or referenced col if single-column.
	s4 := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "id", Type: "int"},
			{Name: "sort_order", Type: "int"},
		},
	}
	if got, _ := ChooseDefaultDisplayColumn(s4, "id"); got != "sort_order" {
		t.Fatalf("got %q, want %q", got, "sort_order")
	}

	s5 := &TableSchema{
		Columns: []ColumnInfo{{Name: "id", Type: "int"}},
	}
	if got, _ := ChooseDefaultDisplayColumn(s5, "id"); got != "id" {
		t.Fatalf("got %q, want %q", got, "id")
	}
}

func TestValidateDisplayColumn(t *testing.T) {
	schema := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "id", Type: "bigint"},
			{Name: "name", Type: "varchar(120)"},
			{Name: "code", Type: "varchar(32)"},
			{Name: "raw", Type: "bytea"},
		},
	}

	col, cols, err := ValidateDisplayColumn(schema, "", "id")
	if err != nil || col != "name" || len(cols) != 3 {
		t.Fatalf("default: col=%q cols=%v err=%v", col, cols, err)
	}

	col, _, err = ValidateDisplayColumn(schema, "code", "id")
	if err != nil || col != "code" {
		t.Fatalf("explicit: col=%q err=%v", col, err)
	}

	if _, _, err := ValidateDisplayColumn(schema, "raw", "id"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for binary col, got %v", err)
	}
	if _, _, err := ValidateDisplayColumn(schema, "missing", "id"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for missing col, got %v", err)
	}
}

func TestFilterExcludingColumn(t *testing.T) {
	filters := []RowFilter{
		{Column: "status", Operator: "=", Value: "paid"},
		{Column: "account_id", Operator: "=", Values: []string{"1", "2"}},
		{Column: "amount", Operator: ">", Value: "10"},
	}
	out := FilterExcludingColumn(filters, "account_id")
	if len(out) != 2 || out[0].Column != "status" || out[1].Column != "amount" {
		t.Fatalf("unexpected filtered slice: %+v", out)
	}
	if FilterExcludingColumn(nil, "a") != nil {
		t.Fatalf("expected nil for empty input")
	}
}

func TestSplitQualifiedTable(t *testing.T) {
	ns, tbl := SplitQualifiedTable("other_schema.accounts", "public")
	if ns != "other_schema" || tbl != "accounts" {
		t.Fatalf("got (%q, %q)", ns, tbl)
	}
	ns, tbl = SplitQualifiedTable("accounts", "public")
	if ns != "public" || tbl != "accounts" {
		t.Fatalf("got (%q, %q)", ns, tbl)
	}
}

func TestDedupeStringsAndNormalizeLimit(t *testing.T) {
	got := DedupeStrings([]string{"a", "b", "a", "c", "b", "d"}, 3)
	want := []string{"a", "b", "c"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("DedupeStrings = %v, want %v", got, want)
	}
	if NormalizeColumnValuesLimit(0) != 100 {
		t.Fatalf("default limit want 100")
	}
	if NormalizeColumnValuesLimit(-5) != 100 {
		t.Fatalf("negative limit want 100")
	}
	if NormalizeColumnValuesLimit(9999) != 500 {
		t.Fatalf("max limit want 500")
	}
	if NormalizeColumnValuesLimit(50) != 50 {
		t.Fatalf("explicit limit want 50")
	}
}
