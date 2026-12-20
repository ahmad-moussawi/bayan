package db

import (
	"errors"
	"reflect"
	"testing"
)

func quoteBacktick(s string) string { return "`" + s + "`" }
func quoteDouble(s string) string   { return `"` + s + `"` }

func TestBuildGroupByPlan(t *testing.T) {
	schema := &TableSchema{
		Database: "app",
		Name:     "orders",
		Columns: []ColumnInfo{
			{Name: "id", Type: "bigint", Key: "PRI"},
			{Name: "category", Type: "varchar(64)"},
			{Name: "amount", Type: "decimal(10,2)"},
			{Name: "created_at", Type: "timestamp"},
			{Name: "occurred_on", Type: "date"},
			{Name: "raw_ts", Type: "text"},
			{Name: "meta", Type: "json"},
		},
	}

	// Empty groupBy -> nil plan
	plan, err := BuildGroupByPlan(EngineMySQL, schema, quoteBacktick, nil, nil, false)
	if err != nil || plan != nil {
		t.Fatalf("empty groupBy = (%v, %v), want (nil, nil)", plan, err)
	}

	// MySQL category + month + aggregates + dedupe
	plan, err = BuildGroupByPlan(
		EngineMySQL,
		schema,
		quoteBacktick,
		[]GroupBySpec{
			{Column: "category"},
			{Column: "created_at", Granularity: "month"},
			{Column: "category", Granularity: "exact"}, // duplicate of category
		},
		[]GroupAggregate{
			{Fn: "COUNT", Column: "*"}, // skipped (auto included)
			{Fn: "SUM", Column: "amount"},
			{Fn: "sum", Column: "amount"}, // deduped
			{Fn: "AVG", Column: "amount"},
		},
		false,
	)
	if err != nil {
		t.Fatalf("mysql plan err: %v", err)
	}
	wantSelect := []string{
		"`category` AS `category`",
		"DATE_FORMAT(`created_at`, '%Y-%m') AS `created_at_month`",
		"COUNT(*) AS `count`",
		"SUM(`amount`) AS `sum_amount`",
		"AVG(`amount`) AS `avg_amount`",
	}
	if !reflect.DeepEqual(plan.SelectExprs, wantSelect) {
		t.Fatalf("mysql SelectExprs = %#v, want %#v", plan.SelectExprs, wantSelect)
	}
	wantGroup := []string{"`category`", "DATE_FORMAT(`created_at`, '%Y-%m')"}
	if !reflect.DeepEqual(plan.GroupExprs, wantGroup) {
		t.Fatalf("mysql GroupExprs = %#v, want %#v", plan.GroupExprs, wantGroup)
	}
	if plan.DefaultOrder != "`count` DESC" {
		t.Fatalf("mysql DefaultOrder = %q, want %q", plan.DefaultOrder, "`count` DESC")
	}

	// Postgres json, date, timestamptz, and text cast + date-first default ordering
	pgPlan, err := BuildGroupByPlan(
		EnginePostgres,
		schema,
		quoteDouble,
		[]GroupBySpec{
			{Column: "created_at", Granularity: "year"},
			{Column: "occurred_on", Granularity: "day"},
			{Column: "raw_ts", Granularity: "month"},
			{Column: "meta"},
		},
		nil,
		false,
	)
	if err != nil {
		t.Fatalf("postgres plan err: %v", err)
	}
	wantPGSelect := []string{
		`to_char("created_at", 'YYYY') AS "created_at_year"`,
		`to_char("occurred_on", 'YYYY-MM-DD') AS "occurred_on_day"`,
		`to_char(CAST("raw_ts" AS timestamp), 'YYYY-MM') AS "raw_ts_month"`,
		`CAST("meta" AS TEXT) AS "meta"`,
		`COUNT(*) AS "count"`,
	}
	if !reflect.DeepEqual(pgPlan.SelectExprs, wantPGSelect) {
		t.Fatalf("pg SelectExprs = %#v, want %#v", pgPlan.SelectExprs, wantPGSelect)
	}
	if pgPlan.DefaultOrder != `"created_at_year" DESC` {
		t.Fatalf("pg DefaultOrder = %q, want %q", pgPlan.DefaultOrder, `"created_at_year" DESC`)
	}

	// SQLite day/month/year
	sqPlan, err := BuildGroupByPlan(
		EngineSQLite,
		schema,
		quoteDouble,
		[]GroupBySpec{{Column: "created_at", Granularity: "day"}},
		nil,
		false,
	)
	if err != nil {
		t.Fatalf("sqlite plan err: %v", err)
	}
	if sqPlan.GroupExprs[0] != `strftime('%Y-%m-%d', "created_at")` {
		t.Fatalf("sqlite GroupExprs[0] = %q", sqPlan.GroupExprs[0])
	}

	// Alias collision when table already has a "count" column
	collSchema := &TableSchema{
		Columns: []ColumnInfo{
			{Name: "category", Type: "text"},
			{Name: "count", Type: "int"},
			{Name: "row_count", Type: "int"},
		},
	}
	collPlan, err := BuildGroupByPlan(
		EngineMySQL,
		collSchema,
		quoteBacktick,
		[]GroupBySpec{{Column: "category"}},
		nil,
		false,
	)
	if err != nil {
		t.Fatalf("collision plan err: %v", err)
	}
	if !collPlan.OutputAliases["_group_count"] || collPlan.DefaultOrder != "`_group_count` DESC" {
		t.Fatalf("expected _group_count fallback alias, got aliases=%v order=%q", collPlan.OutputAliases, collPlan.DefaultOrder)
	}

	// skipDefaultMetrics=true (e.g. DISTINCT rawSelect) skips COUNT(*), aggregates, and DefaultOrder
	rawPlan, err := BuildGroupByPlan(
		EngineMySQL,
		schema,
		quoteBacktick,
		[]GroupBySpec{{Column: "category"}},
		[]GroupAggregate{{Fn: "SUM", Column: "amount"}},
		true,
	)
	if err != nil {
		t.Fatalf("skipDefaultMetrics plan err: %v", err)
	}
	if rawPlan.DefaultOrder != "" || len(rawPlan.SelectExprs) != 1 {
		t.Fatalf("unexpected skipDefaultMetrics plan: %+v", rawPlan)
	}

	// skipDefaultMetrics=false keeps group keys, COUNT(*), and DefaultOrder so aggregate rawSelect can be appended
	rawWithMetrics, err := BuildGroupByPlan(
		EngineMySQL,
		schema,
		quoteBacktick,
		[]GroupBySpec{{Column: "category"}},
		nil,
		false,
	)
	if err != nil {
		t.Fatalf("rawWithMetrics plan err: %v", err)
	}
	if rawWithMetrics.DefaultOrder != "`count` DESC" || len(rawWithMetrics.SelectExprs) != 2 {
		t.Fatalf("unexpected rawWithMetrics plan: %+v", rawWithMetrics)
	}

	// Validation errors
	cases := []struct {
		name string
		gb   []GroupBySpec
		agg  []GroupAggregate
	}{
		{"unknown group col", []GroupBySpec{{Column: "nope"}}, nil},
		{"bad granularity", []GroupBySpec{{Column: "created_at", Granularity: "decade"}}, nil},
		{"bad agg fn", []GroupBySpec{{Column: "category"}}, []GroupAggregate{{Fn: "DROP", Column: "amount"}}},
		{"unknown agg col", []GroupBySpec{{Column: "category"}}, []GroupAggregate{{Fn: "SUM", Column: "nope"}}},
	}
	for _, tc := range cases {
		if _, err := BuildGroupByPlan(EngineMySQL, schema, quoteBacktick, tc.gb, tc.agg, false); !errors.Is(err, ErrInvalidInput) {
			t.Errorf("%s: got err=%v, want ErrInvalidInput", tc.name, err)
		}
	}
}
