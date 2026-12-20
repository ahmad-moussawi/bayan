package mysql

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"bayan/internal/db"
)

const (
	defaultPageSize = 50
	maxPageSize     = 500
)

var allowedOperators = map[string]bool{
	"=":            true,
	"!=":           true,
	">":            true,
	">=":           true,
	"<":            true,
	"<=":           true,
	"LIKE":         true,
	"NOT LIKE":     true,
	"CONTAINS":     true,
	"NOT CONTAINS": true,
	"IS NULL":      true,
	"IS NOT NULL":  true,
}

var likeLiteralReplacer = strings.NewReplacer("!", "!!", "%", "!%", "_", "!_")

func schemaColumnSet(schema *db.TableSchema) map[string]bool {
	cols := make(map[string]bool, len(schema.Columns))
	for _, c := range schema.Columns {
		cols[c.Name] = true
	}
	return cols
}

func primaryKeyColumns(schema *db.TableSchema) []string {
	for _, idx := range schema.Indexes {
		if idx.Primary && len(idx.Columns) > 0 {
			out := make([]string, len(idx.Columns))
			copy(out, idx.Columns)
			return out
		}
	}
	var pk []string
	for _, c := range schema.Columns {
		if strings.EqualFold(c.Key, "PRI") {
			pk = append(pk, c.Name)
		}
	}
	return pk
}

func qualifiedTable(database, table string) string {
	return QuoteIdentifier(database) + "." + QuoteIdentifier(table)
}

func buildSinglePredicate(quotedCol, op, value string) (string, any) {
	switch op {
	case "CONTAINS":
		return quotedCol + " LIKE ? ESCAPE '!'", "%" + likeLiteralReplacer.Replace(value) + "%"
	case "NOT CONTAINS":
		return quotedCol + " NOT LIKE ? ESCAPE '!'", "%" + likeLiteralReplacer.Replace(value) + "%"
	default:
		return quotedCol + " " + op + " ?", value
	}
}

func isRawWhereIdentChar(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

func validateRawWhere(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if len(cleaned) >= 5 && strings.EqualFold(cleaned[:5], "WHERE") &&
		(len(cleaned) == 5 || unicode.IsSpace(rune(cleaned[5]))) {
		cleaned = strings.TrimSpace(cleaned[5:])
		if cleaned == "" {
			return "", fmt.Errorf("%w: WHERE clause is incomplete", db.ErrInvalidInput)
		}
	}

	var quote byte
	depth := 0
	n := len(cleaned)
	for i := 0; i < n; {
		ch := cleaned[i]
		if quote != 0 {
			if quote != '`' && ch == '\\' && i+1 < n {
				i += 2
				continue
			}
			if ch == quote {
				quote = 0
			}
			i++
			continue
		}

		switch ch {
		case '\'', '"', '`':
			quote = ch
			i++
			continue
		case '(':
			depth++
			i++
			continue
		case ')':
			depth--
			if depth < 0 {
				return "", fmt.Errorf("%w: unbalanced parentheses in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		case ';':
			return "", fmt.Errorf("%w: semicolons are not allowed in WHERE clause", db.ErrInvalidInput)
		case '#':
			return "", fmt.Errorf("%w: comments are not allowed in WHERE clause", db.ErrInvalidInput)
		case '-':
			if i+1 < n && cleaned[i+1] == '-' && (i+2 == n || unicode.IsSpace(rune(cleaned[i+2]))) {
				return "", fmt.Errorf("%w: comments are not allowed in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '/':
			if i+1 < n && cleaned[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not allowed in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		}

		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
			qualified := i > 0 && cleaned[i-1] == '.'
			start := i
			for i < n && isRawWhereIdentChar(cleaned[i]) {
				i++
			}
			if !qualified {
				word := strings.ToUpper(cleaned[start:i])
				switch word {
				case "INTO", "OUTFILE", "DUMPFILE":
					return "", fmt.Errorf("%w: %s is not allowed in WHERE clause", db.ErrInvalidInput, word)
				case "UNION", "ORDER", "GROUP", "HAVING", "LIMIT", "FOR", "LOCK":
					if depth == 0 {
						return "", fmt.Errorf("%w: top-level %s clause is not allowed in WHERE clause", db.ErrInvalidInput, word)
					}
				}
			}
			continue
		}

		i++
	}

	if quote != 0 {
		return "", fmt.Errorf("%w: unclosed quote in WHERE clause", db.ErrInvalidInput)
	}
	if depth != 0 {
		return "", fmt.Errorf("%w: unbalanced parentheses in WHERE clause", db.ErrInvalidInput)
	}
	return cleaned, nil
}

func validateRawSelect(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if strings.ContainsRune(cleaned, 0) {
		return "", fmt.Errorf("%w: SELECT clause contains invalid characters", db.ErrInvalidInput)
	}
	if len(cleaned) >= 6 && strings.EqualFold(cleaned[:6], "SELECT") &&
		(len(cleaned) == 6 || unicode.IsSpace(rune(cleaned[6]))) {
		cleaned = strings.TrimSpace(cleaned[6:])
		if cleaned == "" {
			return "", fmt.Errorf("%w: SELECT clause is incomplete", db.ErrInvalidInput)
		}
	}

	var quote byte
	depth := 0
	n := len(cleaned)
	for i := 0; i < n; {
		ch := cleaned[i]
		if quote != 0 {
			if quote != '`' && ch == '\\' && i+1 < n {
				i += 2
				continue
			}
			if ch == quote {
				quote = 0
			}
			i++
			continue
		}

		switch ch {
		case '\'', '"', '`':
			quote = ch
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
			return "", fmt.Errorf("%w: semicolons are not allowed in SELECT clause", db.ErrInvalidInput)
		case '#':
			return "", fmt.Errorf("%w: comments are not allowed in SELECT clause", db.ErrInvalidInput)
		case '-':
			if i+1 < n && cleaned[i+1] == '-' && (i+2 == n || unicode.IsSpace(rune(cleaned[i+2]))) {
				return "", fmt.Errorf("%w: comments are not allowed in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '/':
			if i+1 < n && cleaned[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not allowed in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		}

		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
			qualified := i > 0 && cleaned[i-1] == '.'
			start := i
			for i < n && isRawWhereIdentChar(cleaned[i]) {
				i++
			}
			if !qualified {
				word := strings.ToUpper(cleaned[start:i])
				switch word {
				case "INTO", "OUTFILE", "DUMPFILE":
					return "", fmt.Errorf("%w: %s is not allowed in SELECT clause", db.ErrInvalidInput, word)
				case "FROM", "WHERE", "UNION", "ORDER", "GROUP", "HAVING", "LIMIT", "OFFSET", "FOR", "LOCK", "JOIN", "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "TRUNCATE", "CALL":
					if depth == 0 {
						return "", fmt.Errorf("%w: top-level %s clause is not allowed in SELECT clause", db.ErrInvalidInput, word)
					}
				}
			}
			continue
		}

		i++
	}

	if quote != 0 {
		return "", fmt.Errorf("%w: unclosed quote in SELECT clause", db.ErrInvalidInput)
	}
	if depth != 0 {
		return "", fmt.Errorf("%w: unbalanced parentheses in SELECT clause", db.ErrInvalidInput)
	}
	return cleaned, nil
}

func buildWhereClause(schema *db.TableSchema, filters []db.RowFilter, rawWhere string) (string, []any, error) {
	cleanedRaw, err := validateRawWhere(rawWhere)
	if err != nil {
		return "", nil, err
	}
	if len(filters) == 0 && cleanedRaw == "" {
		return "", nil, nil
	}
	validCols := schemaColumnSet(schema)
	parts := make([]string, 0, len(filters)+1)
	args := make([]any, 0, len(filters))

	for _, f := range filters {
		if !validCols[f.Column] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, f.Column)
		}
		op := strings.ToUpper(strings.TrimSpace(f.Operator))
		if !allowedOperators[op] {
			return "", nil, fmt.Errorf("%w: unsupported operator %q", db.ErrInvalidInput, f.Operator)
		}
		quotedCol := QuoteIdentifier(f.Column)
		if op == "IS NULL" || op == "IS NOT NULL" {
			parts = append(parts, quotedCol+" "+op)
			continue
		}

		vals := f.Values
		if f.IncludeNull && op == "=" && len(vals) == 0 && f.Value == "" {
			parts = append(parts, quotedCol+" IS NULL")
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

		var pred string
		switch {
		case len(vals) == 1:
			predSQL, arg := buildSinglePredicate(quotedCol, op, vals[0])
			pred = predSQL
			args = append(args, arg)
		case op == "=" && combiner == "OR":
			placeholders := make([]string, len(vals))
			for i, v := range vals {
				placeholders[i] = "?"
				args = append(args, v)
			}
			pred = quotedCol + " IN (" + strings.Join(placeholders, ", ") + ")"
		case op == "!=" && combiner == "AND":
			placeholders := make([]string, len(vals))
			for i, v := range vals {
				placeholders[i] = "?"
				args = append(args, v)
			}
			pred = quotedCol + " NOT IN (" + strings.Join(placeholders, ", ") + ")"
		default:
			subParts := make([]string, 0, len(vals))
			for _, v := range vals {
				predSQL, arg := buildSinglePredicate(quotedCol, op, v)
				subParts = append(subParts, predSQL)
				args = append(args, arg)
			}
			pred = "(" + strings.Join(subParts, " "+combiner+" ") + ")"
		}

		if f.IncludeNull && (op == "=" || op == "!=") {
			parts = append(parts, "("+pred+" OR "+quotedCol+" IS NULL)")
		} else {
			parts = append(parts, pred)
		}
	}
	if cleanedRaw != "" {
		parts = append(parts, "("+cleanedRaw+")")
	}
	return " WHERE " + strings.Join(parts, " AND "), args, nil
}

func normalizePagination(page, pageSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultPageSize
	}
	if pageSize > maxPageSize {
		pageSize = maxPageSize
	}
	return page, pageSize
}

func buildSelectRowsSQL(schema *db.TableSchema, req db.RowQueryRequest) (countSQL string, dataSQL string, args []any, page int, pageSize int, err error) {
	page, pageSize = normalizePagination(req.Page, req.PageSize)

	cleanedSelect, err := validateRawSelect(req.RawSelect)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	whereSQL, whereArgs, err := buildWhereClause(schema, req.Filters, req.RawWhere)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	hasDistinctSelect := cleanedSelect != "" && db.HasTopLevelDistinct(cleanedSelect)
	groupPlan, err := db.BuildGroupByPlan(db.EngineMySQL, schema, QuoteIdentifier, req.GroupBy, req.Aggregates, hasDistinctSelect)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	tbl := qualifiedTable(schema.Database, schema.Name)
	selectExpr := "*"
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

	groupSQL := ""
	if groupPlan != nil {
		groupByClause := strings.Join(groupPlan.GroupExprs, ", ")
		groupSQL = " GROUP BY " + groupByClause
		countSQL = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT 1 FROM %s%s GROUP BY %s) AS _bayan_grp_cnt", tbl, whereSQL, groupByClause)
	} else if hasDistinctSelect {
		countSQL = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT %s FROM %s%s) AS _bayan_cnt", cleanedSelect, tbl, whereSQL)
	} else {
		countSQL = "SELECT COUNT(*) FROM " + tbl + whereSQL
	}

	orderSQL := ""
	if sortCol := strings.TrimSpace(req.SortColumn); sortCol != "" {
		validCols := schemaColumnSet(schema)
		validSort := validCols[sortCol]
		if groupPlan != nil {
			validSort = groupPlan.OutputAliases[sortCol] || (cleanedSelect != "" && validCols[sortCol])
		}
		if !validSort {
			return "", "", nil, 0, 0, fmt.Errorf("%w: unknown sort column %q", db.ErrInvalidInput, sortCol)
		}
		dir := "ASC"
		if strings.EqualFold(strings.TrimSpace(req.SortDir), "desc") {
			dir = "DESC"
		}
		orderSQL = " ORDER BY " + QuoteIdentifier(sortCol) + " " + dir
	} else if groupPlan != nil && groupPlan.DefaultOrder != "" {
		orderSQL = " ORDER BY " + groupPlan.DefaultOrder
	}

	offset := (page - 1) * pageSize
	dataSQL = fmt.Sprintf("SELECT %s FROM %s%s%s%s LIMIT %d OFFSET %d", selectExpr, tbl, whereSQL, groupSQL, orderSQL, pageSize, offset)
	return countSQL, dataSQL, whereArgs, page, pageSize, nil
}

func buildInsertSQL(schema *db.TableSchema, values map[string]any) (string, []any, error) {
	if len(values) == 0 {
		return "", nil, fmt.Errorf("%w: values must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	keys := make([]string, 0, len(values))
	for k := range values {
		if !validCols[k] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	quotedCols := make([]string, len(keys))
	placeholders := make([]string, len(keys))
	args := make([]any, len(keys))
	for i, k := range keys {
		quotedCols[i] = QuoteIdentifier(k)
		placeholders[i] = "?"
		args[i] = values[k]
	}

	sqlStr := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)",
		qualifiedTable(schema.Database, schema.Name),
		strings.Join(quotedCols, ", "),
		strings.Join(placeholders, ", "),
	)
	return sqlStr, args, nil
}

func buildKeyPredicate(schema *db.TableSchema, key map[string]any) (string, []any, bool, error) {
	if len(key) == 0 {
		return "", nil, false, fmt.Errorf("%w: row key must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	keys := make([]string, 0, len(key))
	for k := range key {
		if !validCols[k] {
			return "", nil, false, fmt.Errorf("%w: unknown key column %q", db.ErrInvalidInput, k)
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	parts := make([]string, 0, len(keys))
	args := make([]any, 0, len(keys))
	for _, k := range keys {
		val := key[k]
		if val == nil {
			parts = append(parts, QuoteIdentifier(k)+" IS NULL")
		} else {
			parts = append(parts, QuoteIdentifier(k)+" = ?")
			args = append(args, val)
		}
	}

	hasPK := len(primaryKeyColumns(schema)) > 0
	return strings.Join(parts, " AND "), args, !hasPK, nil
}

func buildUpdateSQL(schema *db.TableSchema, key map[string]any, changes map[string]any) (string, []any, error) {
	if len(changes) == 0 {
		return "", nil, fmt.Errorf("%w: changes must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	changeCols := make([]string, 0, len(changes))
	for k := range changes {
		if !validCols[k] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		changeCols = append(changeCols, k)
	}
	sort.Strings(changeCols)

	setParts := make([]string, len(changeCols))
	args := make([]any, 0, len(changeCols)+len(key))
	for i, k := range changeCols {
		setParts[i] = QuoteIdentifier(k) + " = ?"
		args = append(args, changes[k])
	}

	whereSQL, whereArgs, needsLimit, err := buildKeyPredicate(schema, key)
	if err != nil {
		return "", nil, err
	}
	args = append(args, whereArgs...)

	limitSQL := ""
	if needsLimit {
		limitSQL = " LIMIT 1"
	}

	sqlStr := fmt.Sprintf("UPDATE %s SET %s WHERE %s%s",
		qualifiedTable(schema.Database, schema.Name),
		strings.Join(setParts, ", "),
		whereSQL,
		limitSQL,
	)
	return sqlStr, args, nil
}

func buildDeleteSQL(schema *db.TableSchema, key map[string]any) (string, []any, error) {
	whereSQL, whereArgs, needsLimit, err := buildKeyPredicate(schema, key)
	if err != nil {
		return "", nil, err
	}
	limitSQL := ""
	if needsLimit {
		limitSQL = " LIMIT 1"
	}
	sqlStr := fmt.Sprintf("DELETE FROM %s WHERE %s%s",
		qualifiedTable(schema.Database, schema.Name),
		whereSQL,
		limitSQL,
	)
	return sqlStr, whereArgs, nil
}

func isBinaryDBType(dbTypeName string) bool {
	upper := strings.ToUpper(dbTypeName)
	return strings.Contains(upper, "BLOB") ||
		strings.Contains(upper, "BINARY") ||
		upper == "BIT" ||
		upper == "GEOMETRY"
}

func buildResultColumns(colTypes []*sql.ColumnType) []db.ResultColumn {
	cols := make([]db.ResultColumn, len(colTypes))
	for i, ct := range colTypes {
		dbType := ct.DatabaseTypeName()
		cols[i] = db.ResultColumn{
			Name:     ct.Name(),
			Type:     dbType,
			IsBinary: isBinaryDBType(dbType),
		}
	}
	return cols
}

func scanRowValues(rows *sql.Rows, cols []db.ResultColumn) ([]any, error) {
	dest := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}

	out := make([]any, len(cols))
	for i, raw := range dest {
		if raw == nil {
			out[i] = nil
			continue
		}
		switch v := raw.(type) {
		case []byte:
			if cols[i].IsBinary || !utf8.Valid(v) {
				out[i] = fmt.Sprintf("[BLOB %d bytes]", len(v))
			} else {
				out[i] = string(v)
			}
		case time.Time:
			out[i] = v.Format("2006-01-02 15:04:05")
		default:
			out[i] = v
		}
	}
	return out, nil
}

func (c *Conn) QueryRows(ctx context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	schema, err := c.GetTableSchema(ctx, req.Database, req.Table)
	if err != nil {
		return nil, err
	}

	countSQL, dataSQL, args, page, pageSize, err := buildSelectRowsSQL(schema, req)
	if err != nil {
		return nil, err
	}

	var totalRows int64
	if err := c.db.QueryRowContext(ctx, countSQL, args...).Scan(&totalRows); err != nil {
		return nil, fmt.Errorf("mysql: count rows: %w", err)
	}

	rows, err := c.db.QueryContext(ctx, dataSQL, args...)
	if err != nil {
		return nil, fmt.Errorf("mysql: query rows: %w", err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, fmt.Errorf("mysql: column types: %w", err)
	}
	cols := buildResultColumns(colTypes)

	data := make([][]any, 0)
	for rows.Next() {
		rowVals, scanErr := scanRowValues(rows, cols)
		if scanErr != nil {
			return nil, fmt.Errorf("mysql: scan row: %w", scanErr)
		}
		data = append(data, rowVals)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate rows: %w", err)
	}

	var pkCols []string
	if strings.TrimSpace(req.RawSelect) != "" {
		if len(req.GroupBy) == 0 {
			if page == 1 && len(data) < pageSize && int64(len(data)) != totalRows {
				totalRows = int64(len(data))
			}
			pkCols, cols = db.AnalyzeRawSelectEditability(req.RawSelect, schema, cols, primaryKeyColumns(schema))
		}
	} else if len(req.GroupBy) == 0 {
		pkCols = primaryKeyColumns(schema)
	}

	return &db.RowPage{
		Columns:    cols,
		Rows:       data,
		TotalRows:  totalRows,
		Page:       page,
		PageSize:   pageSize,
		PrimaryKey: pkCols,
	}, nil
}

func formatMySQLColumnValue(raw any, isBinary bool) string {
	switch v := raw.(type) {
	case nil:
		return ""
	case []byte:
		if isBinary || !utf8.Valid(v) {
			return fmt.Sprintf("[BLOB %d bytes]", len(v))
		}
		return string(v)
	case time.Time:
		return v.Format("2006-01-02 15:04:05")
	default:
		return fmt.Sprint(v)
	}
}

func buildColumnValuesSQL(
	schema *db.TableSchema,
	column string,
	otherFilters []db.RowFilter,
	rawWhere string,
	search string,
	limit int,
	refTableQualified string,
	refCol string,
	displayCol string,
) (nullSQL string, nullArgs []any, valuesSQL string, valuesArgs []any, err error) {
	whereSQL, whereArgs, err := buildWhereClause(schema, otherFilters, rawWhere)
	if err != nil {
		return "", nil, "", nil, err
	}

	tbl := qualifiedTable(schema.Database, schema.Name)
	qCol := QuoteIdentifier(column)

	nullArgs = append([]any(nil), whereArgs...)
	if whereSQL == "" {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE %s IS NULL", tbl, qCol)
	} else {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s%s AND %s IS NULL", tbl, whereSQL, qCol)
	}

	notNullWhere := fmt.Sprintf(" WHERE %s IS NOT NULL", qCol)
	if whereSQL != "" {
		notNullWhere = fmt.Sprintf("%s AND %s IS NOT NULL", whereSQL, qCol)
	}

	trimmedSearch := strings.TrimSpace(search)
	limitPlusOne := limit + 1
	valuesArgs = append([]any(nil), whereArgs...)

	if refTableQualified != "" && refCol != "" && displayCol != "" {
		qRefCol := QuoteIdentifier(refCol)
		qDispCol := QuoteIdentifier(displayCol)
		searchClause := ""
		if trimmedSearch != "" {
			pattern := "%" + likeLiteralReplacer.Replace(trimmedSearch) + "%"
			searchClause = " WHERE LOWER(CAST(_g._val AS CHAR)) LIKE LOWER(?) ESCAPE '!' OR LOWER(CAST(_r." + qDispCol + " AS CHAR)) LIKE LOWER(?) ESCAPE '!'"
			valuesArgs = append(valuesArgs, pattern, pattern)
		}
		valuesSQL = fmt.Sprintf(
			"SELECT _g._val, MIN(CAST(_r.%s AS CHAR)) AS _lbl, _g._cnt FROM (SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s GROUP BY %s) AS _g LEFT JOIN %s AS _r ON _g._val = _r.%s%s GROUP BY _g._val, _g._cnt ORDER BY _g._val ASC LIMIT %d",
			qDispCol, qCol, tbl, notNullWhere, qCol, refTableQualified, qRefCol, searchClause, limitPlusOne,
		)
		return nullSQL, nullArgs, valuesSQL, valuesArgs, nil
	}

	searchClause := ""
	if trimmedSearch != "" {
		pattern := "%" + likeLiteralReplacer.Replace(trimmedSearch) + "%"
		searchClause = " AND LOWER(CAST(" + qCol + " AS CHAR)) LIKE LOWER(?) ESCAPE '!'"
		valuesArgs = append(valuesArgs, pattern)
	}
	valuesSQL = fmt.Sprintf(
		"SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s%s GROUP BY %s ORDER BY _val ASC LIMIT %d",
		qCol, tbl, notNullWhere, searchClause, qCol, limitPlusOne,
	)
	return nullSQL, nullArgs, valuesSQL, valuesArgs, nil
}

func buildFKLookupSQL(refTableQualified, refCol, displayCol string, values []string) (string, []any) {
	qRefCol := QuoteIdentifier(refCol)
	qDispCol := QuoteIdentifier(displayCol)
	phs := make([]string, len(values))
	args := make([]any, len(values))
	for i, v := range values {
		phs[i] = "?"
		args[i] = v
	}
	sqlStr := fmt.Sprintf(
		"SELECT _r.%s, CAST(_r.%s AS CHAR) FROM %s AS _r WHERE _r.%s IN (%s)",
		qRefCol, qDispCol, refTableQualified, qRefCol, strings.Join(phs, ", "),
	)
	return sqlStr, args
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
	)
	if fk := db.FindForeignKeyForColumn(schema, req.Column); fk != nil {
		refDB, refTbl := db.SplitQualifiedTable(fk.ReferencedTable, req.Database)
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
				refTableQualified = qualifiedTable(refDB, refTbl)
				refCol = fk.ReferencedColumn
				displayCol = disp
			}
		}
	}

	if len(req.LookupValues) > 0 {
		if related == nil {
			return &db.ColumnValuesResult{Column: req.Column, Values: []db.ColumnValueOption{}}, nil
		}
		lookupVals := db.DedupeStrings(req.LookupValues, 500)
		lookupSQL, lookupArgs := buildFKLookupSQL(refTableQualified, refCol, displayCol, lookupVals)
		rows, err := c.db.QueryContext(ctx, lookupSQL, lookupArgs...)
		if err != nil {
			return nil, fmt.Errorf("mysql: lookup foreign key labels: %w", err)
		}
		defer rows.Close()

		seen := make(map[string]struct{}, len(lookupVals))
		opts := make([]db.ColumnValueOption, 0, len(lookupVals))
		for rows.Next() {
			var rawKey any
			var rawLbl sql.NullString
			if err := rows.Scan(&rawKey, &rawLbl); err != nil {
				return nil, fmt.Errorf("mysql: scan foreign key label: %w", err)
			}
			keyStr := formatMySQLColumnValue(rawKey, false)
			if _, exists := seen[keyStr]; exists {
				continue
			}
			if rawLbl.Valid {
				seen[keyStr] = struct{}{}
				opts = append(opts, db.ColumnValueOption{Value: keyStr, Label: rawLbl.String})
			}
		}
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("mysql: iterate foreign key labels: %w", err)
		}
		return &db.ColumnValuesResult{
			Column:  req.Column,
			Values:  opts,
			Related: related,
		}, nil
	}

	limit := db.NormalizeColumnValuesLimit(req.Limit)
	otherFilters := db.FilterExcludingColumn(req.Filters, req.Column)
	nullSQL, nullArgs, valuesSQL, valuesArgs, err := buildColumnValuesSQL(
		schema, req.Column, otherFilters, req.RawWhere, req.Search, limit,
		refTableQualified, refCol, displayCol,
	)
	if err != nil {
		return nil, err
	}

	var nullCount int64
	if err := c.db.QueryRowContext(ctx, nullSQL, nullArgs...).Scan(&nullCount); err != nil {
		return nil, fmt.Errorf("mysql: count null column values: %w", err)
	}

	rows, err := c.db.QueryContext(ctx, valuesSQL, valuesArgs...)
	if err != nil {
		return nil, fmt.Errorf("mysql: query distinct column values: %w", err)
	}
	defer rows.Close()

	opts := make([]db.ColumnValueOption, 0)
	for rows.Next() {
		var rawVal any
		var cnt int64
		var rawLbl sql.NullString
		if related != nil {
			if err := rows.Scan(&rawVal, &rawLbl, &cnt); err != nil {
				return nil, fmt.Errorf("mysql: scan distinct column value: %w", err)
			}
		} else {
			if err := rows.Scan(&rawVal, &cnt); err != nil {
				return nil, fmt.Errorf("mysql: scan distinct column value: %w", err)
			}
		}
		opt := db.ColumnValueOption{
			Value: formatMySQLColumnValue(rawVal, false),
			Count: cnt,
		}
		if rawLbl.Valid {
			opt.Label = rawLbl.String
		}
		opts = append(opts, opt)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate distinct column values: %w", err)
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

func (c *Conn) InsertRow(ctx context.Context, database, table string, values map[string]any) (int64, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	sqlStr, args, err := buildInsertSQL(schema, values)
	if err != nil {
		return 0, err
	}
	res, err := c.db.ExecContext(ctx, sqlStr, args...)
	if err != nil {
		return 0, fmt.Errorf("mysql: insert row: %w", err)
	}
	affected, _ := res.RowsAffected()
	return affected, nil
}

func (c *Conn) InsertRowReturning(ctx context.Context, database, table string, values map[string]any) (map[string]any, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return nil, err
	}
	var (
		sqlStr string
		args   []any
	)
	if len(values) == 0 {
		sqlStr = fmt.Sprintf("INSERT INTO %s () VALUES ()", qualifiedTable(schema.Database, schema.Name))
	} else {
		sqlStr, args, err = buildInsertSQL(schema, values)
		if err != nil {
			return nil, err
		}
	}
	res, err := c.db.ExecContext(ctx, sqlStr, args...)
	if err != nil {
		return nil, fmt.Errorf("mysql: insert row: %w", err)
	}

	copyValues := func() map[string]any {
		out := make(map[string]any, len(values))
		for k, v := range values {
			out[k] = v
		}
		return out
	}

	pkCols := primaryKeyColumns(schema)
	if len(pkCols) == 0 {
		return copyValues(), nil
	}

	colMeta := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colMeta[col.Name] = col
	}

	lookupKey := make(map[string]any, len(pkCols))
	if len(pkCols) == 1 {
		pkCol := pkCols[0]
		v, ok := values[pkCol]
		isZeroAutoInc := colMeta[pkCol].AutoIncrement && isZeroNumber(v)
		if ok && v != nil && !isZeroAutoInc {
			lookupKey[pkCol] = v
		} else if id, idErr := res.LastInsertId(); idErr == nil && id > 0 {
			lookupKey[pkCol] = id
		} else {
			return copyValues(), nil
		}
	} else {
		for _, pkCol := range pkCols {
			v, ok := values[pkCol]
			if !ok {
				return copyValues(), nil
			}
			lookupKey[pkCol] = v
		}
	}

	whereSQL, whereArgs, _, err := buildKeyPredicate(schema, lookupKey)
	if err != nil {
		return nil, fmt.Errorf("mysql: build returning row predicate: %w", err)
	}
	selectSQL := fmt.Sprintf("SELECT * FROM %s WHERE %s LIMIT 1",
		qualifiedTable(schema.Database, schema.Name),
		whereSQL,
	)
	rows, err := c.db.QueryContext(ctx, selectSQL, whereArgs...)
	if err != nil {
		return nil, fmt.Errorf("mysql: fetch inserted row: %w", err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, fmt.Errorf("mysql: inserted row column types: %w", err)
	}
	cols := buildResultColumns(colTypes)
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("mysql: iterate inserted row: %w", err)
		}
		return copyValues(), nil
	}
	rowVals, err := scanRowValues(rows, cols)
	if err != nil {
		return nil, fmt.Errorf("mysql: scan inserted row: %w", err)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate inserted row: %w", err)
	}
	out := make(map[string]any, len(cols))
	for i, col := range cols {
		out[col.Name] = rowVals[i]
	}
	return out, nil
}

func isZeroNumber(v any) bool {
	switch n := v.(type) {
	case int:
		return n == 0
	case int32:
		return n == 0
	case int64:
		return n == 0
	case uint:
		return n == 0
	case uint32:
		return n == 0
	case uint64:
		return n == 0
	case float32:
		return n == 0
	case float64:
		return n == 0
	case string:
		return strings.TrimSpace(n) == "0"
	default:
		return false
	}
}

func (c *Conn) UpdateRow(ctx context.Context, database, table string, key map[string]any, changes map[string]any) (int64, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	sqlStr, args, err := buildUpdateSQL(schema, key, changes)
	if err != nil {
		return 0, err
	}
	res, err := c.db.ExecContext(ctx, sqlStr, args...)
	if err != nil {
		return 0, fmt.Errorf("mysql: update row: %w", err)
	}
	affected, _ := res.RowsAffected()
	return affected, nil
}

func (c *Conn) DeleteRows(ctx context.Context, database, table string, keys []map[string]any) (int64, error) {
	if len(keys) == 0 {
		return 0, fmt.Errorf("%w: keys must not be empty", db.ErrInvalidInput)
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("mysql: begin delete tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var total int64
	for _, key := range keys {
		sqlStr, args, err := buildDeleteSQL(schema, key)
		if err != nil {
			return 0, err
		}
		res, err := tx.ExecContext(ctx, sqlStr, args...)
		if err != nil {
			return 0, fmt.Errorf("mysql: delete row: %w", err)
		}
		affected, _ := res.RowsAffected()
		total += affected
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("mysql: commit delete tx: %w", err)
	}
	return total, nil
}
