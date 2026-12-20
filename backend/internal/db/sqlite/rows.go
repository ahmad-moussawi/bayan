package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"bayan/internal/db"
)

const (
	defaultBrowsePageSize = 50
	maxBrowsePageSize     = 1000
)

var (
	reBlobPlaceholder = regexp.MustCompile(`^\[BLOB (\d+) bytes\]$`)
	likeEscaper       = strings.NewReplacer(`!`, `!!`, `%`, `!%`, `_`, `!_`)
)

func escapeLikePattern(s string) string {
	return likeEscaper.Replace(s)
}

func validateRawWhere(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if strings.ContainsRune(trimmed, 0) {
		return "", fmt.Errorf("%w: raw WHERE contains invalid characters", db.ErrInvalidInput)
	}
	inSingle := false
	inDouble := false
	inBacktick := false
	inBracket := false
	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if inSingle {
			if ch == '\'' {
				if i+1 < len(trimmed) && trimmed[i+1] == '\'' {
					i++
					continue
				}
				inSingle = false
			}
			continue
		}
		if inDouble {
			if ch == '"' {
				if i+1 < len(trimmed) && trimmed[i+1] == '"' {
					i++
					continue
				}
				inDouble = false
			}
			continue
		}
		if inBacktick {
			if ch == '`' {
				if i+1 < len(trimmed) && trimmed[i+1] == '`' {
					i++
					continue
				}
				inBacktick = false
			}
			continue
		}
		if inBracket {
			if ch == ']' {
				inBracket = false
			}
			continue
		}

		switch ch {
		case '\'':
			inSingle = true
		case '"':
			inDouble = true
		case '`':
			inBacktick = true
		case '[':
			inBracket = true
		case ';':
			return "", fmt.Errorf("%w: semicolons are not permitted in WHERE filter", db.ErrInvalidInput)
		case '-':
			if i+1 < len(trimmed) && trimmed[i+1] == '-' {
				return "", fmt.Errorf("%w: SQL line comments are not permitted in WHERE filter", db.ErrInvalidInput)
			}
		case '/':
			if i+1 < len(trimmed) && trimmed[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not permitted in WHERE filter", db.ErrInvalidInput)
			}
		case '*':
			if i+1 < len(trimmed) && trimmed[i+1] == '/' {
				return "", fmt.Errorf("%w: block comments are not permitted in WHERE filter", db.ErrInvalidInput)
			}
		}
	}
	if inSingle || inDouble || inBacktick || inBracket {
		return "", fmt.Errorf("%w: unterminated string or identifier in WHERE filter", db.ErrInvalidInput)
	}
	return trimmed, nil
}

func isSQLiteIdentChar(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

func validateRawSelect(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if strings.ContainsRune(trimmed, 0) {
		return "", fmt.Errorf("%w: SELECT clause contains invalid characters", db.ErrInvalidInput)
	}
	if len(trimmed) >= 6 && strings.EqualFold(trimmed[:6], "SELECT") &&
		(len(trimmed) == 6 || trimmed[6] == ' ' || trimmed[6] == '\t' || trimmed[6] == '\n' || trimmed[6] == '\r') {
		trimmed = strings.TrimSpace(trimmed[6:])
		if trimmed == "" {
			return "", fmt.Errorf("%w: SELECT clause is incomplete", db.ErrInvalidInput)
		}
	}

	inSingle := false
	inDouble := false
	inBacktick := false
	inBracket := false
	depth := 0
	n := len(trimmed)
	for i := 0; i < n; {
		ch := trimmed[i]
		if inSingle {
			if ch == '\'' {
				if i+1 < n && trimmed[i+1] == '\'' {
					i += 2
					continue
				}
				inSingle = false
			}
			i++
			continue
		}
		if inDouble {
			if ch == '"' {
				if i+1 < n && trimmed[i+1] == '"' {
					i += 2
					continue
				}
				inDouble = false
			}
			i++
			continue
		}
		if inBacktick {
			if ch == '`' {
				if i+1 < n && trimmed[i+1] == '`' {
					i += 2
					continue
				}
				inBacktick = false
			}
			i++
			continue
		}
		if inBracket {
			if ch == ']' {
				inBracket = false
			}
			i++
			continue
		}

		switch ch {
		case '\'':
			inSingle = true
			i++
			continue
		case '"':
			inDouble = true
			i++
			continue
		case '`':
			inBacktick = true
			i++
			continue
		case '[':
			inBracket = true
			i++
			continue
		case '(':
			depth++
			i++
			continue
		case ')':
			depth--
			if depth < 0 {
				return "", fmt.Errorf("%w: unbalanced parentheses in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case ';':
			return "", fmt.Errorf("%w: semicolons are not permitted in SELECT clause", db.ErrInvalidInput)
		case '-':
			if i+1 < n && trimmed[i+1] == '-' {
				return "", fmt.Errorf("%w: SQL line comments are not permitted in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '/':
			if i+1 < n && trimmed[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not permitted in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '*':
			if i+1 < n && trimmed[i+1] == '/' {
				return "", fmt.Errorf("%w: block comments are not permitted in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		}

		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
			qualified := i > 0 && trimmed[i-1] == '.'
			start := i
			for i < n && isSQLiteIdentChar(trimmed[i]) {
				i++
			}
			if !qualified {
				word := strings.ToUpper(trimmed[start:i])
				switch word {
				case "INTO":
					return "", fmt.Errorf("%w: %s is not permitted in SELECT clause", db.ErrInvalidInput, word)
				case "FROM", "WHERE", "UNION", "ORDER", "GROUP", "HAVING", "LIMIT", "OFFSET", "JOIN", "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "PRAGMA", "ATTACH", "DETACH":
					if depth == 0 {
						return "", fmt.Errorf("%w: top-level %s clause is not permitted in SELECT clause", db.ErrInvalidInput, word)
					}
				}
			}
			continue
		}

		i++
	}
	if inSingle || inDouble || inBacktick || inBracket {
		return "", fmt.Errorf("%w: unterminated string or identifier in SELECT clause", db.ErrInvalidInput)
	}
	if depth != 0 {
		return "", fmt.Errorf("%w: unbalanced parentheses in SELECT clause", db.ErrInvalidInput)
	}
	return trimmed, nil
}

func buildSingleSQLitePredicate(qCol, op, value string) (string, any, error) {
	switch op {
	case "", "=":
		return qCol + " = ?", value, nil
	case "!=", "<>":
		return qCol + " != ?", value, nil
	case "<", "<=", ">", ">=":
		return qCol + " " + op + " ?", value, nil
	case "LIKE", "NOT LIKE":
		return fmt.Sprintf("CAST(%s AS TEXT) %s ?", qCol, op), value, nil
	case "CONTAINS":
		return fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(?) ESCAPE '!'", qCol), "%" + escapeLikePattern(value) + "%", nil
	case "NOT CONTAINS":
		return fmt.Sprintf("LOWER(CAST(%s AS TEXT)) NOT LIKE LOWER(?) ESCAPE '!'", qCol), "%" + escapeLikePattern(value) + "%", nil
	case "STARTS WITH", "STARTS_WITH":
		return fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(?) ESCAPE '!'", qCol), escapeLikePattern(value) + "%", nil
	case "ENDS WITH", "ENDS_WITH":
		return fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(?) ESCAPE '!'", qCol), "%" + escapeLikePattern(value), nil
	default:
		return "", nil, fmt.Errorf("%w: unsupported filter operator %q", db.ErrInvalidInput, op)
	}
}

func buildWhereClause(schema *db.TableSchema, filters []db.RowFilter, rawWhere string) (string, []any, error) {
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	var (
		parts []string
		args  []any
	)

	for _, f := range filters {
		col, ok := colSet[f.Column]
		if !ok {
			return "", nil, fmt.Errorf("%w: unknown filter column %q", db.ErrInvalidInput, f.Column)
		}
		qCol := QuoteIdentifier(col.Name)
		op := strings.ToUpper(strings.TrimSpace(f.Operator))

		if op == "IS NULL" || op == "IS NOT NULL" {
			parts = append(parts, qCol+" "+op)
			continue
		}

		if op == "IN" {
			if len(f.Values) == 0 {
				if f.IncludeNull {
					parts = append(parts, qCol+" IS NULL")
					continue
				}
				return "", nil, fmt.Errorf("%w: IN filter requires at least one value", db.ErrInvalidInput)
			}
			phs := make([]string, len(f.Values))
			for i, v := range f.Values {
				phs[i] = "?"
				args = append(args, v)
			}
			pred := fmt.Sprintf("%s IN (%s)", qCol, strings.Join(phs, ", "))
			if f.IncludeNull {
				parts = append(parts, "("+pred+" OR "+qCol+" IS NULL)")
			} else {
				parts = append(parts, pred)
			}
			continue
		}

		if op == "" {
			op = "="
		} else if op == "<>" {
			op = "!="
		}

		vals := f.Values
		if f.IncludeNull && op == "=" && len(vals) == 0 && f.Value == "" {
			parts = append(parts, qCol+" IS NULL")
			continue
		}
		if len(vals) == 0 {
			vals = []string{f.Value}
		}

		combiner := strings.ToUpper(strings.TrimSpace(f.Combiner))
		if combiner == "" {
			combiner = "OR"
		}
		if combiner != "OR" && combiner != "AND" {
			return "", nil, fmt.Errorf("%w: unsupported combiner %q", db.ErrInvalidInput, f.Combiner)
		}

		var expr string
		switch {
		case len(vals) == 1:
			predSQL, arg, err := buildSingleSQLitePredicate(qCol, op, vals[0])
			if err != nil {
				return "", nil, err
			}
			expr = predSQL
			args = append(args, arg)
		case op == "=" && combiner == "OR":
			phs := make([]string, len(vals))
			for i, v := range vals {
				phs[i] = "?"
				args = append(args, v)
			}
			expr = fmt.Sprintf("%s IN (%s)", qCol, strings.Join(phs, ", "))
		case op == "!=" && combiner == "AND":
			phs := make([]string, len(vals))
			for i, v := range vals {
				phs[i] = "?"
				args = append(args, v)
			}
			expr = fmt.Sprintf("%s NOT IN (%s)", qCol, strings.Join(phs, ", "))
		default:
			subParts := make([]string, 0, len(vals))
			for _, v := range vals {
				predSQL, arg, err := buildSingleSQLitePredicate(qCol, op, v)
				if err != nil {
					return "", nil, err
				}
				subParts = append(subParts, predSQL)
				args = append(args, arg)
			}
			expr = "(" + strings.Join(subParts, " "+combiner+" ") + ")"
		}

		if f.IncludeNull && (op == "=" || op == "!=") {
			parts = append(parts, "("+expr+" OR "+qCol+" IS NULL)")
		} else {
			parts = append(parts, expr)
		}
	}

	clause := strings.Join(parts, " AND ")

	safeRaw, err := validateRawWhere(rawWhere)
	if err != nil {
		return "", nil, err
	}
	if safeRaw != "" {
		if clause == "" {
			clause = "(" + safeRaw + ")"
		} else {
			clause = "(" + clause + ") AND (" + safeRaw + ")"
		}
	}

	return clause, args, nil
}

func (c *Conn) QueryRows(ctx context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	schema, err := c.GetTableSchema(ctx, req.Database, req.Table)
	if err != nil {
		return nil, err
	}

	page := req.Page
	if page < 1 {
		page = 1
	}
	pageSize := req.PageSize
	if pageSize <= 0 {
		pageSize = defaultBrowsePageSize
	}
	if pageSize > maxBrowsePageSize {
		pageSize = maxBrowsePageSize
	}
	offset := (page - 1) * pageSize

	cleanedSelect, err := validateRawSelect(req.RawSelect)
	if err != nil {
		return nil, err
	}

	whereSQL, whereArgs, err := buildWhereClause(schema, req.Filters, req.RawWhere)
	if err != nil {
		return nil, err
	}

	hasDistinctSelect := cleanedSelect != "" && db.HasTopLevelDistinct(cleanedSelect)
	groupPlan, err := db.BuildGroupByPlan(db.EngineSQLite, schema, QuoteIdentifier, req.GroupBy, req.Aggregates, hasDistinctSelect)
	if err != nil {
		return nil, err
	}

	colNames := make([]string, len(schema.Columns))
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for i, col := range schema.Columns {
		colNames[i] = QuoteIdentifier(col.Name)
		colSet[col.Name] = col
	}

	orderSQL := ""
	if sortCol := strings.TrimSpace(req.SortColumn); sortCol != "" {
		_, isSchemaCol := colSet[sortCol]
		validSort := isSchemaCol
		if groupPlan != nil {
			validSort = groupPlan.OutputAliases[sortCol] || (cleanedSelect != "" && isSchemaCol)
		}
		if !validSort {
			return nil, fmt.Errorf("%w: unknown sort column %q", db.ErrInvalidInput, sortCol)
		}
		dir := "ASC"
		if strings.EqualFold(strings.TrimSpace(req.SortDir), "DESC") {
			dir = "DESC"
		}
		orderSQL = fmt.Sprintf(" ORDER BY %s %s", QuoteIdentifier(sortCol), dir)
	} else if groupPlan != nil && groupPlan.DefaultOrder != "" {
		orderSQL = " ORDER BY " + groupPlan.DefaultOrder
	}

	rel := qualifiedRelation(schema.Database, schema.Name)
	selectExpr := strings.Join(colNames, ", ")
	if groupPlan != nil {
		if cleanedSelect != "" && !hasDistinctSelect {
			selectExpr = strings.Join(groupPlan.SelectExprs, ", ") + ", " + cleanedSelect
		} else if cleanedSelect != "" {
			selectExpr = cleanedSelect
		} else {
			selectExpr = strings.Join(groupPlan.SelectExprs, ", ")
		}
	} else if cleanedSelect != "" {
		selectExpr = cleanedSelect
	}
	whereClause := ""
	if whereSQL != "" {
		whereClause = " WHERE " + whereSQL
	}

	groupSQL := ""
	countQ := "SELECT COUNT(*) FROM " + rel + whereClause
	if groupPlan != nil {
		groupByClause := strings.Join(groupPlan.GroupExprs, ", ")
		groupSQL = " GROUP BY " + groupByClause
		countQ = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT 1 FROM %s%s GROUP BY %s) AS _bayan_grp_cnt", rel, whereClause, groupByClause)
	} else if hasDistinctSelect {
		countQ = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT %s FROM %s%s) AS _bayan_cnt", cleanedSelect, rel, whereClause)
	}
	dataQ := fmt.Sprintf("SELECT %s FROM %s%s%s%s LIMIT %d OFFSET %d", selectExpr, rel, whereClause, groupSQL, orderSQL, pageSize, offset)

	var totalRows int64
	if err := c.db.QueryRowContext(ctx, countQ, whereArgs...).Scan(&totalRows); err != nil {
		return nil, fmt.Errorf("sqlite: count rows %s.%s: %w", schema.Database, schema.Name, err)
	}

	rows, err := c.db.QueryContext(ctx, dataQ, whereArgs...)
	if err != nil {
		return nil, fmt.Errorf("sqlite: query rows %s.%s: %w", schema.Database, schema.Name, err)
	}
	defer rows.Close()

	var resCols []db.ResultColumn
	var pkCols []string
	if cleanedSelect != "" || groupPlan != nil {
		colTypes, ctErr := rows.ColumnTypes()
		if ctErr != nil {
			return nil, fmt.Errorf("sqlite: column types: %w", ctErr)
		}
		resCols = make([]db.ResultColumn, len(colTypes))
		for i, ct := range colTypes {
			dbType := strings.TrimSpace(ct.DatabaseTypeName())
			if dbType == "" {
				if meta, ok := colSet[ct.Name()]; ok {
					dbType = meta.Type
				}
			}
			upperT := strings.ToUpper(dbType)
			resCols[i] = db.ResultColumn{
				Name:     ct.Name(),
				Type:     dbType,
				IsBinary: strings.Contains(upperT, "BLOB"),
			}
		}
		if cleanedSelect != "" && groupPlan == nil {
			pkCols, resCols = db.AnalyzeRawSelectEditability(cleanedSelect, schema, resCols, extractPrimaryKeyColumns(schema))
		} else {
			pkCols = nil
		}
	} else {
		resCols = make([]db.ResultColumn, len(schema.Columns))
		for i, col := range schema.Columns {
			upperT := strings.ToUpper(col.Type)
			resCols[i] = db.ResultColumn{
				Name:     col.Name,
				Type:     col.Type,
				IsBinary: strings.Contains(upperT, "BLOB"),
			}
		}
		pkCols = extractPrimaryKeyColumns(schema)
	}

	outRows := make([][]any, 0, pageSize)
	vals := make([]any, len(resCols))
	dest := make([]any, len(resCols))
	for i := range vals {
		dest[i] = &vals[i]
	}

	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return nil, fmt.Errorf("sqlite: scan row: %w", err)
		}
		row := make([]any, len(resCols))
		for i, v := range vals {
			row[i] = normalizeSQLiteValue(v, resCols[i])
		}
		outRows = append(outRows, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: query rows: %w", err)
	}

	if cleanedSelect != "" && page == 1 && len(outRows) < pageSize && int64(len(outRows)) != totalRows {
		totalRows = int64(len(outRows))
	}

	return &db.RowPage{
		Columns:    resCols,
		Rows:       outRows,
		TotalRows:  totalRows,
		Page:       page,
		PageSize:   pageSize,
		PrimaryKey: pkCols,
	}, nil
}

func (c *Conn) QueryColumnValues(ctx context.Context, req db.ColumnValuesRequest) (*db.ColumnValuesResult, error) {
	schema, err := c.GetTableSchema(ctx, req.Database, req.Table)
	if err != nil {
		return nil, err
	}
	var colMeta *db.ColumnInfo
	for i := range schema.Columns {
		if schema.Columns[i].Name == req.Column {
			colMeta = &schema.Columns[i]
			break
		}
	}
	if colMeta == nil {
		return nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, req.Column)
	}
	if db.IsBinaryColumnType(colMeta.Type) {
		return &db.ColumnValuesResult{Column: req.Column, Values: []db.ColumnValueOption{}}, nil
	}

	var (
		related           *db.RelatedTableInfo
		refTableQualified string
		refCol            string
		displayCol        string
		refColMeta        db.ResultColumn
	)
	if fk := db.FindForeignKeyForColumn(schema, req.Column); fk != nil {
		refDB, refTbl := db.SplitQualifiedTable(fk.ReferencedTable, schema.Database)
		if refSchema, refErr := c.GetTableSchema(ctx, refDB, refTbl); refErr == nil && refSchema != nil {
			disp, allCols, dispErr := db.ValidateDisplayColumn(refSchema, req.DisplayColumn, fk.ReferencedColumn)
			if dispErr != nil {
				return nil, dispErr
			}
			if disp != "" {
				related = &db.RelatedTableInfo{
					Table:            fk.ReferencedTable,
					ReferencedColumn: fk.ReferencedColumn,
					DisplayColumn:    disp,
					Columns:          allCols,
				}
				refTableQualified = qualifiedRelation(refDB, refTbl)
				refCol = fk.ReferencedColumn
				displayCol = disp
				for _, rc := range refSchema.Columns {
					if rc.Name == fk.ReferencedColumn {
						refColMeta = db.ResultColumn{Name: rc.Name, Type: rc.Type}
						break
					}
				}
			}
		}
	}

	if len(req.LookupValues) > 0 {
		if related == nil {
			return &db.ColumnValuesResult{Column: req.Column, Values: []db.ColumnValueOption{}}, nil
		}
		lookupVals := db.DedupeStrings(req.LookupValues, 500)
		qRefCol := QuoteIdentifier(refCol)
		qDispCol := QuoteIdentifier(displayCol)
		phs := make([]string, len(lookupVals))
		args := make([]any, len(lookupVals))
		for i, v := range lookupVals {
			phs[i] = "?"
			args[i] = v
		}
		lookupSQL := fmt.Sprintf(
			"SELECT _r.%s, CAST(_r.%s AS TEXT) FROM %s AS _r WHERE _r.%s IN (%s)",
			qRefCol, qDispCol, refTableQualified, qRefCol, strings.Join(phs, ", "),
		)
		rows, err := c.db.QueryContext(ctx, lookupSQL, args...)
		if err != nil {
			return nil, fmt.Errorf("sqlite: lookup foreign key labels: %w", err)
		}
		defer rows.Close()

		seen := make(map[string]struct{}, len(lookupVals))
		opts := make([]db.ColumnValueOption, 0, len(lookupVals))
		for rows.Next() {
			var rawKey any
			var rawLbl sql.NullString
			if err := rows.Scan(&rawKey, &rawLbl); err != nil {
				return nil, fmt.Errorf("sqlite: scan foreign key label: %w", err)
			}
			normKey := normalizeSQLiteValue(rawKey, refColMeta)
			keyStr := ""
			if normKey != nil {
				keyStr = fmt.Sprint(normKey)
			}
			if _, exists := seen[keyStr]; exists {
				continue
			}
			if rawLbl.Valid {
				seen[keyStr] = struct{}{}
				opts = append(opts, db.ColumnValueOption{Value: keyStr, Label: rawLbl.String})
			}
		}
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("sqlite: iterate foreign key labels: %w", err)
		}
		return &db.ColumnValuesResult{
			Column:  req.Column,
			Values:  opts,
			Related: related,
		}, nil
	}

	limit := db.NormalizeColumnValuesLimit(req.Limit)
	otherFilters := db.FilterExcludingColumn(req.Filters, req.Column)
	whereExpr, whereArgs, err := buildWhereClause(schema, otherFilters, req.RawWhere)
	if err != nil {
		return nil, err
	}

	rel := qualifiedRelation(schema.Database, schema.Name)
	qCol := QuoteIdentifier(req.Column)

	nullArgs := append([]any(nil), whereArgs...)
	var nullSQL string
	if whereExpr == "" {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE %s IS NULL", rel, qCol)
	} else {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE (%s) AND %s IS NULL", rel, whereExpr, qCol)
	}

	var nullCount int64
	if err := c.db.QueryRowContext(ctx, nullSQL, nullArgs...).Scan(&nullCount); err != nil {
		return nil, fmt.Errorf("sqlite: count null column values: %w", err)
	}

	notNullWhere := fmt.Sprintf(" WHERE %s IS NOT NULL", qCol)
	if whereExpr != "" {
		notNullWhere = fmt.Sprintf(" WHERE (%s) AND %s IS NOT NULL", whereExpr, qCol)
	}

	trimmedSearch := strings.TrimSpace(req.Search)
	valuesArgs := append([]any(nil), whereArgs...)
	limitPlusOne := limit + 1
	var valuesSQL string

	if related != nil {
		qRefCol := QuoteIdentifier(refCol)
		qDispCol := QuoteIdentifier(displayCol)
		searchClause := ""
		if trimmedSearch != "" {
			pattern := "%" + escapeLikePattern(trimmedSearch) + "%"
			searchClause = " WHERE LOWER(CAST(_g._val AS TEXT)) LIKE LOWER(?) ESCAPE '!' OR LOWER(CAST(_r." + qDispCol + " AS TEXT)) LIKE LOWER(?) ESCAPE '!'"
			valuesArgs = append(valuesArgs, pattern, pattern)
		}
		valuesSQL = fmt.Sprintf(
			"SELECT _g._val, MIN(CAST(_r.%s AS TEXT)) AS _lbl, _g._cnt FROM (SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s GROUP BY %s) AS _g LEFT JOIN %s AS _r ON _g._val = _r.%s%s GROUP BY _g._val, _g._cnt ORDER BY _g._val ASC LIMIT %d",
			qDispCol, qCol, rel, notNullWhere, qCol, refTableQualified, qRefCol, searchClause, limitPlusOne,
		)
	} else {
		searchClause := ""
		if trimmedSearch != "" {
			pattern := "%" + escapeLikePattern(trimmedSearch) + "%"
			searchClause = " AND LOWER(CAST(" + qCol + " AS TEXT)) LIKE LOWER(?) ESCAPE '!'"
			valuesArgs = append(valuesArgs, pattern)
		}
		valuesSQL = fmt.Sprintf(
			"SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s%s GROUP BY %s ORDER BY _val ASC LIMIT %d",
			qCol, rel, notNullWhere, searchClause, qCol, limitPlusOne,
		)
	}

	rows, err := c.db.QueryContext(ctx, valuesSQL, valuesArgs...)
	if err != nil {
		return nil, fmt.Errorf("sqlite: query distinct column values: %w", err)
	}
	defer rows.Close()

	valMeta := db.ResultColumn{Name: colMeta.Name, Type: colMeta.Type}
	opts := make([]db.ColumnValueOption, 0)
	for rows.Next() {
		var rawVal any
		var rawLbl sql.NullString
		var cnt int64
		if related != nil {
			if err := rows.Scan(&rawVal, &rawLbl, &cnt); err != nil {
				return nil, fmt.Errorf("sqlite: scan distinct column value: %w", err)
			}
		} else {
			if err := rows.Scan(&rawVal, &cnt); err != nil {
				return nil, fmt.Errorf("sqlite: scan distinct column value: %w", err)
			}
		}
		normVal := normalizeSQLiteValue(rawVal, valMeta)
		valStr := ""
		if normVal != nil {
			valStr = fmt.Sprint(normVal)
		}
		opt := db.ColumnValueOption{Value: valStr, Count: cnt}
		if rawLbl.Valid {
			opt.Label = rawLbl.String
		}
		opts = append(opts, opt)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: iterate distinct column values: %w", err)
	}

	hasMore := false
	if len(opts) > limit {
		hasMore = true
		opts = opts[:limit]
	}

	return &db.ColumnValuesResult{
		Column:    req.Column,
		Values:    opts,
		NullCount: nullCount,
		HasMore:   hasMore,
		Related:   related,
	}, nil
}

func extractPrimaryKeyColumns(schema *db.TableSchema) []string {
	for _, idx := range schema.Indexes {
		if idx.Primary {
			return idx.Columns
		}
	}
	var pk []string
	for _, col := range schema.Columns {
		if col.Key == "PRI" {
			pk = append(pk, col.Name)
		}
	}
	return pk
}

func (c *Conn) InsertRow(ctx context.Context, database, table string, values map[string]any) (int64, error) {
	if c.cfg.ReadOnly {
		return 0, db.ErrReadOnly
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	cols := make([]string, 0, len(values))
	phs := make([]string, 0, len(values))
	args := make([]any, 0, len(values))
	for k, v := range values {
		if _, ok := colSet[k]; !ok {
			return 0, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		cols = append(cols, QuoteIdentifier(k))
		phs = append(phs, "?")
		args = append(args, v)
	}

	rel := qualifiedRelation(schema.Database, schema.Name)
	var stmt string
	if len(cols) == 0 {
		stmt = fmt.Sprintf("INSERT INTO %s DEFAULT VALUES", rel)
	} else {
		stmt = fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)", rel, strings.Join(cols, ", "), strings.Join(phs, ", "))
	}

	res, err := c.db.ExecContext(ctx, stmt, args...)
	if err != nil {
		return 0, fmt.Errorf("sqlite: insert row: %w", err)
	}
	n, _ := res.RowsAffected()
	return n, nil
}

func (c *Conn) InsertRowReturning(ctx context.Context, database, table string, values map[string]any) (map[string]any, error) {
	if c.cfg.ReadOnly {
		return nil, db.ErrReadOnly
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return nil, err
	}
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	cols := make([]string, 0, len(values))
	phs := make([]string, 0, len(values))
	args := make([]any, 0, len(values))
	for k, v := range values {
		if _, ok := colSet[k]; !ok {
			return nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		cols = append(cols, QuoteIdentifier(k))
		phs = append(phs, "?")
		args = append(args, v)
	}

	rel := qualifiedRelation(schema.Database, schema.Name)
	var stmt string
	if len(cols) == 0 {
		stmt = fmt.Sprintf("INSERT INTO %s DEFAULT VALUES RETURNING *", rel)
	} else {
		stmt = fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s) RETURNING *", rel, strings.Join(cols, ", "), strings.Join(phs, ", "))
	}

	rows, err := c.db.QueryContext(ctx, stmt, args...)
	if err != nil {
		return nil, fmt.Errorf("sqlite: insert row returning: %w", err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, fmt.Errorf("sqlite: column types: %w", err)
	}
	resultCols := make([]db.ResultColumn, len(colTypes))
	for i, ct := range colTypes {
		t := ct.DatabaseTypeName()
		resultCols[i] = db.ResultColumn{
			Name:     ct.Name(),
			Type:     t,
			IsBinary: db.IsBinaryColumnType(t),
		}
	}

	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("sqlite: insert row returning: %w", err)
		}
		out := make(map[string]any, len(values))
		for k, v := range values {
			out[k] = v
		}
		return out, nil
	}

	dest := make([]any, len(resultCols))
	ptrs := make([]any, len(resultCols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, fmt.Errorf("sqlite: scan inserted row: %w", err)
	}
	out := make(map[string]any, len(resultCols))
	for i, col := range resultCols {
		out[col.Name] = normalizeSQLiteValue(dest[i], col)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: iterate inserted row: %w", err)
	}
	return out, nil
}

func buildKeyPredicate(schema *db.TableSchema, key map[string]any) (string, []any, bool, error) {
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	pkCols := extractPrimaryKeyColumns(schema)
	useCols := pkCols
	usedPK := len(pkCols) > 0
	if len(useCols) == 0 {
		for _, col := range schema.Columns {
			if _, ok := key[col.Name]; ok {
				useCols = append(useCols, col.Name)
			}
		}
	}
	if len(useCols) == 0 {
		return "", nil, false, fmt.Errorf("%w: row key is required", db.ErrInvalidInput)
	}

	var parts []string
	var args []any
	usedBlobPlaceholder := false
	for _, name := range useCols {
		if _, ok := colSet[name]; !ok {
			return "", nil, false, fmt.Errorf("%w: unknown key column %q", db.ErrInvalidInput, name)
		}
		val, ok := key[name]
		if !ok {
			return "", nil, false, fmt.Errorf("%w: missing key value for column %q", db.ErrInvalidInput, name)
		}
		if val == nil {
			parts = append(parts, QuoteIdentifier(name)+" IS NULL")
			continue
		}
		if s, isStr := val.(string); isStr {
			if m := reBlobPlaceholder.FindStringSubmatch(s); len(m) == 2 {
				if size, err := strconv.Atoi(m[1]); err == nil {
					usedBlobPlaceholder = true
					parts = append(parts, fmt.Sprintf("length(CAST(%s AS BLOB)) = ?", QuoteIdentifier(name)))
					args = append(args, size)
					continue
				}
			}
		}
		parts = append(parts, fmt.Sprintf("%s = ?", QuoteIdentifier(name)))
		args = append(args, val)
	}

	exactPK := usedPK && !usedBlobPlaceholder
	return strings.Join(parts, " AND "), args, exactPK, nil
}

func buildUpdateSQL(schema *db.TableSchema, key map[string]any, changes map[string]any) (string, []any, error) {
	if len(changes) == 0 {
		return "", nil, fmt.Errorf("%w: at least one updated column value is required", db.ErrInvalidInput)
	}
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	var setParts []string
	var args []any
	for k, v := range changes {
		if _, ok := colSet[k]; !ok {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		setParts = append(setParts, fmt.Sprintf("%s = ?", QuoteIdentifier(k)))
		args = append(args, v)
	}

	whereSQL, whereArgs, exactPK, err := buildKeyPredicate(schema, key)
	if err != nil {
		return "", nil, err
	}
	args = append(args, whereArgs...)

	rel := qualifiedRelation(schema.Database, schema.Name)
	isWithoutRowID := strings.Contains(strings.ToUpper(schema.Engine), "WITHOUT ROWID")
	var stmt string
	switch {
	case exactPK:
		stmt = fmt.Sprintf("UPDATE %s SET %s WHERE %s", rel, strings.Join(setParts, ", "), whereSQL)
	case isWithoutRowID:
		return "", nil, fmt.Errorf("%w: cannot target a single row on WITHOUT ROWID table using a binary placeholder key", db.ErrInvalidInput)
	default:
		stmt = fmt.Sprintf("UPDATE %s SET %s WHERE rowid = (SELECT rowid FROM %s WHERE %s LIMIT 1)", rel, strings.Join(setParts, ", "), rel, whereSQL)
	}
	return stmt, args, nil
}

func buildDeleteSQL(schema *db.TableSchema, key map[string]any) (string, []any, error) {
	whereSQL, args, exactPK, err := buildKeyPredicate(schema, key)
	if err != nil {
		return "", nil, err
	}
	rel := qualifiedRelation(schema.Database, schema.Name)
	isWithoutRowID := strings.Contains(strings.ToUpper(schema.Engine), "WITHOUT ROWID")
	switch {
	case exactPK:
		return fmt.Sprintf("DELETE FROM %s WHERE %s", rel, whereSQL), args, nil
	case isWithoutRowID:
		return "", nil, fmt.Errorf("%w: cannot target a single row on WITHOUT ROWID table using a binary placeholder key", db.ErrInvalidInput)
	default:
		return fmt.Sprintf("DELETE FROM %s WHERE rowid = (SELECT rowid FROM %s WHERE %s LIMIT 1)", rel, rel, whereSQL), args, nil
	}
}

func (c *Conn) UpdateRow(ctx context.Context, database, table string, key map[string]any, changes map[string]any) (int64, error) {
	if c.cfg.ReadOnly {
		return 0, db.ErrReadOnly
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	stmt, args, err := buildUpdateSQL(schema, key, changes)
	if err != nil {
		return 0, err
	}
	res, err := c.db.ExecContext(ctx, stmt, args...)
	if err != nil {
		return 0, fmt.Errorf("sqlite: update row: %w", err)
	}
	n, _ := res.RowsAffected()
	return n, nil
}

func (c *Conn) DeleteRows(ctx context.Context, database, table string, keys []map[string]any) (int64, error) {
	if c.cfg.ReadOnly {
		return 0, db.ErrReadOnly
	}
	if len(keys) == 0 {
		return 0, nil
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("sqlite: begin delete tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var total int64
	for _, key := range keys {
		stmt, args, err := buildDeleteSQL(schema, key)
		if err != nil {
			return 0, err
		}
		res, execErr := tx.ExecContext(ctx, stmt, args...)
		if execErr != nil {
			return 0, fmt.Errorf("sqlite: delete row: %w", execErr)
		}
		if n, rErr := res.RowsAffected(); rErr == nil {
			total += n
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("sqlite: commit delete: %w", err)
	}
	return total, nil
}

func normalizeSQLiteValue(val any, col db.ResultColumn) any {
	if val == nil {
		return nil
	}
	switch v := val.(type) {
	case []byte:
		if col.IsBinary || !utf8.Valid(v) || hasNUL(v) {
			return fmt.Sprintf("[BLOB %d bytes]", len(v))
		}
		return string(v)
	case time.Time:
		if v.Nanosecond() > 0 {
			return v.Format("2006-01-02 15:04:05.999999999Z07:00")
		}
		return v.Format("2006-01-02 15:04:05")
	default:
		return v
	}
}

func hasNUL(b []byte) bool {
	for _, c := range b {
		if c == 0 {
			return true
		}
	}
	return false
}
