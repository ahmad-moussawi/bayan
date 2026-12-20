package db

import (
	"reflect"
	"testing"
)

func TestAnalyzeRawSelectEditability(t *testing.T) {
	ordersSchema := &TableSchema{
		Database: "app",
		Name:     "orders",
		Columns: []ColumnInfo{
			{Name: "id", Type: "bigint"},
			{Name: "status", Type: "varchar"},
			{Name: "note", Type: "text"},
			{Name: "amount", Type: "decimal"},
		},
	}

	compositeSchema := &TableSchema{
		Database: "app",
		Name:     "memberships",
		Columns: []ColumnInfo{
			{Name: "tenant_id", Type: "int"},
			{Name: "user_id", Type: "int"},
			{Name: "role", Type: "varchar"},
		},
	}

	tests := []struct {
		name         string
		schema       *TableSchema
		tablePK      []string
		rawSelect    string
		cols         []ResultColumn
		wantPK       []string
		wantReadOnly []bool
	}{
		{
			name:      "direct columns with PK are all editable",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "id, status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
			},
			wantPK:       []string{"id"},
			wantReadOnly: []bool{false, false},
		},
		{
			name:      "PK plus expression alias allows editing PK and marks alias read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "SELECT id, UPPER(status) AS upper_status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "upper_status", Type: "varchar"},
			},
			wantPK:       []string{"id"},
			wantReadOnly: []bool{false, true},
		},
		{
			name:      "wildcard plus expression keeps schema cols editable and expression read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "*, UPPER(status) AS upper_status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
				{Name: "note", Type: "text"},
				{Name: "amount", Type: "decimal"},
				{Name: "upper_status", Type: "varchar"},
			},
			wantPK:       []string{"id"},
			wantReadOnly: []bool{false, false, false, false, true},
		},
		{
			name:      "missing PK makes all columns read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "status, note",
			cols: []ResultColumn{
				{Name: "status", Type: "varchar"},
				{Name: "note", Type: "text"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true, true},
		},
		{
			name:      "computed PK is rejected as read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "id + 1 AS id, status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true, true},
		},
		{
			name:      "renamed PK is rejected as read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "id AS order_id, status",
			cols: []ResultColumn{
				{Name: "order_id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true, true},
		},
		{
			name:      "table-qualified column and redundant same-name alias stay editable",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "orders.id, status AS status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
			},
			wantPK:       []string{"id"},
			wantReadOnly: []bool{false, false},
		},
		{
			name:      "composite PK with both columns present is editable",
			schema:    compositeSchema,
			tablePK:   []string{"tenant_id", "user_id"},
			rawSelect: "tenant_id, user_id, role",
			cols: []ResultColumn{
				{Name: "tenant_id", Type: "int"},
				{Name: "user_id", Type: "int"},
				{Name: "role", Type: "varchar"},
			},
			wantPK:       []string{"tenant_id", "user_id"},
			wantReadOnly: []bool{false, false, false},
		},
		{
			name:      "composite PK missing one column is read-only",
			schema:    compositeSchema,
			tablePK:   []string{"tenant_id", "user_id"},
			rawSelect: "tenant_id, role",
			cols: []ResultColumn{
				{Name: "tenant_id", Type: "int"},
				{Name: "role", Type: "varchar"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true, true},
		},
		{
			name:      "aggregate query is read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "COUNT(*) AS cnt",
			cols: []ResultColumn{
				{Name: "cnt", Type: "bigint"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true},
		},
		{
			name:      "DISTINCT query is read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "DISTINCT status",
			cols: []ResultColumn{
				{Name: "status", Type: "varchar"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true},
		},
		{
			name:      "duplicate PK column is read-only",
			schema:    ordersSchema,
			tablePK:   []string{"id"},
			rawSelect: "id, id, status",
			cols: []ResultColumn{
				{Name: "id", Type: "bigint"},
				{Name: "id", Type: "bigint"},
				{Name: "status", Type: "varchar"},
			},
			wantPK:       nil,
			wantReadOnly: []bool{true, true, true},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotPK, gotCols := AnalyzeRawSelectEditability(tc.rawSelect, tc.schema, tc.cols, tc.tablePK)
			if !reflect.DeepEqual(gotPK, tc.wantPK) {
				t.Fatalf("pk = %v, want %v", gotPK, tc.wantPK)
			}
			if len(gotCols) != len(tc.wantReadOnly) {
				t.Fatalf("len(cols) = %d, want %d", len(gotCols), len(tc.wantReadOnly))
			}
			for i, wantRO := range tc.wantReadOnly {
				if gotCols[i].ReadOnly != wantRO {
					t.Errorf("col[%d] (%s).ReadOnly = %v, want %v", i, gotCols[i].Name, gotCols[i].ReadOnly, wantRO)
				}
			}
		})
	}
}
