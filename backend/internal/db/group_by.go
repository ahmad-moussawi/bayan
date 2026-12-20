package db

import (
	"fmt"
	"strings"
)

// GroupByPlan describes engine-specific SELECT projections, GROUP BY expressions,
// valid output aliases for ORDER BY, and a sensible default sort clause.
type GroupByPlan struct {
	SelectExprs   []string
	GroupExprs    []string
	OutputAliases map[string]bool
	DefaultOrder  string
}

var allowedAggregateFns = map[string]bool{
	"COUNT": true,
	"SUM":   true,
	"AVG":   true,
	"MIN":   true,
	"MAX":   true,
}

func isPGDateOrTimestampType(colType string) bool {
	t := strings.ToLower(strings.TrimSpace(colType))
	return strings.HasPrefix(t, "date") || strings.HasPrefix(t, "timestamp")
}

func buildDateBucketExpr(engine, quotedCol, colType, gran string) (string, error) {
	switch engine {
	case EngineMySQL, EngineMariaDB:
		switch gran {
		case "year":
			return fmt.Sprintf("DATE_FORMAT(%s, '%%Y')", quotedCol), nil
		case "month":
			return fmt.Sprintf("DATE_FORMAT(%s, '%%Y-%%m')", quotedCol), nil
		case "day":
			return fmt.Sprintf("DATE_FORMAT(%s, '%%Y-%%m-%%d')", quotedCol), nil
		}
	case EnginePostgres:
		dateExpr := quotedCol
		if !isPGDateOrTimestampType(colType) {
			dateExpr = fmt.Sprintf("CAST(%s AS timestamp)", quotedCol)
		}
		switch gran {
		case "year":
			return fmt.Sprintf("to_char(%s, 'YYYY')", dateExpr), nil
		case "month":
			return fmt.Sprintf("to_char(%s, 'YYYY-MM')", dateExpr), nil
		case "day":
			return fmt.Sprintf("to_char(%s, 'YYYY-MM-DD')", dateExpr), nil
		}
	case EngineSQLite:
		switch gran {
		case "year":
			return fmt.Sprintf("strftime('%%Y', %s)", quotedCol), nil
		case "month":
			return fmt.Sprintf("strftime('%%Y-%%m', %s)", quotedCol), nil
		case "day":
			return fmt.Sprintf("strftime('%%Y-%%m-%%d', %s)", quotedCol), nil
		}
	default:
		return "", fmt.Errorf("%w: unsupported engine %q for date grouping", ErrInvalidInput, engine)
	}
	return "", fmt.Errorf("%w: unsupported group granularity %q", ErrInvalidInput, gran)
}

// BuildGroupByPlan validates group-by specs and optional aggregates against schema
// and builds engine-specific expressions, unique output aliases, and default ordering.
func BuildGroupByPlan(
	engine string,
	schema *TableSchema,
	quoteIdent func(string) string,
	groupBy []GroupBySpec,
	aggregates []GroupAggregate,
	skipDefaultMetrics bool,
) (*GroupByPlan, error) {
	if len(groupBy) == 0 {
		return nil, nil
	}

	colByName := make(map[string]ColumnInfo, len(schema.Columns))
	for _, c := range schema.Columns {
		colByName[c.Name] = c
	}

	usedAliases := make(map[string]bool)
	uniqueGeneratedAlias := func(base string) string {
		if !usedAliases[base] && func() bool { _, exists := colByName[base]; return !exists }() {
			usedAliases[base] = true
			return base
		}
		for i := 2; ; i++ {
			cand := fmt.Sprintf("%s_%d", base, i)
			_, isCol := colByName[cand]
			if !usedAliases[cand] && !isCol {
				usedAliases[cand] = true
				return cand
			}
		}
	}

	plan := &GroupByPlan{
		SelectExprs:   make([]string, 0, len(groupBy)+1+len(aggregates)),
		GroupExprs:    make([]string, 0, len(groupBy)),
		OutputAliases: make(map[string]bool),
	}

	seenGroups := make(map[string]bool, len(groupBy))
	firstAlias := ""
	firstGran := ""

	for _, spec := range groupBy {
		colInfo, ok := colByName[spec.Column]
		if !ok {
			return nil, fmt.Errorf("%w: unknown group column %q", ErrInvalidInput, spec.Column)
		}

		gran := strings.ToLower(strings.TrimSpace(spec.Granularity))
		if gran == "exact" {
			gran = ""
		}
		if gran != "" && gran != "day" && gran != "month" && gran != "year" {
			return nil, fmt.Errorf("%w: unsupported group granularity %q", ErrInvalidInput, spec.Granularity)
		}

		dedupeKey := spec.Column + "\x00" + gran
		if seenGroups[dedupeKey] {
			continue
		}
		seenGroups[dedupeKey] = true

		qCol := quoteIdent(spec.Column)
		var (
			expr  string
			alias string
			err   error
		)
		if gran == "" {
			if engine == EnginePostgres && strings.EqualFold(strings.TrimSpace(colInfo.Type), "json") {
				expr = "CAST(" + qCol + " AS TEXT)"
			} else {
				expr = qCol
			}
			if !usedAliases[spec.Column] {
				alias = spec.Column
				usedAliases[alias] = true
			} else {
				alias = uniqueGeneratedAlias(spec.Column)
			}
		} else {
			expr, err = buildDateBucketExpr(engine, qCol, colInfo.Type, gran)
			if err != nil {
				return nil, err
			}
			alias = uniqueGeneratedAlias(spec.Column + "_" + gran)
		}

		plan.SelectExprs = append(plan.SelectExprs, fmt.Sprintf("%s AS %s", expr, quoteIdent(alias)))
		plan.GroupExprs = append(plan.GroupExprs, expr)
		plan.OutputAliases[alias] = true
		if firstAlias == "" {
			firstAlias = alias
			firstGran = gran
		}
	}

	if !skipDefaultMetrics {
		countAlias := ""
		for _, cand := range []string{"count", "row_count", "_group_count"} {
			_, isCol := colByName[cand]
			if !usedAliases[cand] && !isCol {
				countAlias = cand
				usedAliases[countAlias] = true
				break
			}
		}
		if countAlias == "" {
			countAlias = uniqueGeneratedAlias("row_count")
		}
		plan.SelectExprs = append(plan.SelectExprs, fmt.Sprintf("COUNT(*) AS %s", quoteIdent(countAlias)))
		plan.OutputAliases[countAlias] = true

		seenAggs := make(map[string]bool, len(aggregates))
		for _, agg := range aggregates {
			fn := strings.ToUpper(strings.TrimSpace(agg.Fn))
			if !allowedAggregateFns[fn] {
				return nil, fmt.Errorf("%w: unsupported aggregate function %q", ErrInvalidInput, agg.Fn)
			}
			colName := strings.TrimSpace(agg.Column)
			if fn == "COUNT" && (colName == "" || colName == "*") {
				continue
			}
			if _, ok := colByName[colName]; !ok {
				return nil, fmt.Errorf("%w: unknown aggregate column %q", ErrInvalidInput, agg.Column)
			}
			dedupeKey := fn + "\x00" + colName
			if seenAggs[dedupeKey] {
				continue
			}
			seenAggs[dedupeKey] = true

			alias := uniqueGeneratedAlias(strings.ToLower(fn) + "_" + colName)
			plan.SelectExprs = append(plan.SelectExprs, fmt.Sprintf("%s(%s) AS %s", fn, quoteIdent(colName), quoteIdent(alias)))
			plan.OutputAliases[alias] = true
		}

		if firstGran != "" {
			plan.DefaultOrder = quoteIdent(firstAlias) + " DESC"
		} else {
			plan.DefaultOrder = quoteIdent(countAlias) + " DESC"
		}
	}

	return plan, nil
}
