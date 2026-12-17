package sqlite

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"woodb/internal/db"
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

func buildWhereClause(schema *db.TableSchema, filters []db.RowFilter, rawWhere string) (string, []any, error) {
	colSet := make(map[string]db.ColumnInfo, len(schema.Columns))
	for _, col := range schema.Columns {
		colSet[col.Name] = col
	}

	var (
		parts      []string
		combiners  []string
		args       []any
		placeholder = func() string { return "?" }
	)

	for _, f := range filters {
		col, ok := colSet[f.Column]
		if !ok {
			return "", nil, fmt.Errorf("%w: unknown filter column %q", db.ErrInvalidInput, f.Column)
		}
		qCol := QuoteIdentifier(col.Name)
		op := strings.ToUpper(strings.TrimSpace(f.Operator))

		var expr string
		switch op {
		case "", "=":
			expr = fmt.Sprintf("%s = %s", qCol, placeholder())
			args = append(args, f.Value)
		case "!=", "<>":
			expr = fmt.Sprintf("%s != %s", qCol, placeholder())
			args = append(args, f.Value)
		case "<", "<=", ">", ">=":
			expr = fmt.Sprintf("%s %s %s", qCol, op, placeholder())
			args = append(args, f.Value)
		case "CONTAINS":
			expr = fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(%s) ESCAPE '!'", qCol, placeholder())
			args = append(args, "%"+escapeLikePattern(f.Value)+"%")
		case "STARTS WITH", "STARTS_WITH":
			expr = fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(%s) ESCAPE '!'", qCol, placeholder())
			args = append(args, escapeLikePattern(f.Value)+"%")
		case "ENDS WITH", "ENDS_WITH":
			expr = fmt.Sprintf("LOWER(CAST(%s AS TEXT)) LIKE LOWER(%s) ESCAPE '!'", qCol, placeholder())
			args = append(args, "%"+escapeLikePattern(f.Value))
		case "IN":
			if len(f.Values) == 0 {
				return "", nil, fmt.Errorf("%w: IN filter requires at least one value", db.ErrInvalidInput)
			}
			phs := make([]string, len(f.Values))
			for i, v := range f.Values {
				phs[i] = placeholder()
				args = append(args, v)
			}
			expr = fmt.Sprintf("%s IN (%s)", qCol, strings.Join(phs, ", "))
		case "IS NULL":
			expr = qCol + " IS NULL"
		case "IS NOT NULL":
			expr = qCol + " IS NOT NULL"
		default:
			return "", nil, fmt.Errorf("%w: unsupported filter operator %q", db.ErrInvalidInput, f.Operator)
		}

		comb := strings.ToUpper(strings.TrimSpace(f.Combiner))
		if comb != "OR" {
			comb = "AND"
		}
		parts = append(parts, expr)
		combiners = append(combiners, comb)
	}

	var clause string
	for i, part := range parts {
		if i == 0 {
			clause = part
		} else {
			clause += " " + combiners[i] + " " + part
		}
	}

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

	whereSQL, whereArgs, err := buildWhereClause(schema, req.Filters, req.RawWhere)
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
		if _, ok := colSet[sortCol]; !ok {
			return nil, fmt.Errorf("%w: unknown sort column %q", db.ErrInvalidInput, sortCol)
		}
		dir := "ASC"
		if strings.EqualFold(strings.TrimSpace(req.SortDir), "DESC") {
			dir = "DESC"
		}
		orderSQL = fmt.Sprintf(" ORDER BY %s %s", QuoteIdentifier(sortCol), dir)
	}

	rel := qualifiedRelation(schema.Database, schema.Name)
	countQ := "SELECT COUNT(*) FROM " + rel
	dataQ := fmt.Sprintf("SELECT %s FROM %s", strings.Join(colNames, ", "), rel)
	if whereSQL != "" {
		countQ += " WHERE " + whereSQL
		dataQ += " WHERE " + whereSQL
	}
	dataQ += orderSQL + fmt.Sprintf(" LIMIT %d OFFSET %d", pageSize, offset)

	var totalRows int64
	if err := c.db.QueryRowContext(ctx, countQ, whereArgs...).Scan(&totalRows); err != nil {
		return nil, fmt.Errorf("sqlite: count rows %s.%s: %w", schema.Database, schema.Name, err)
	}

	rows, err := c.db.QueryContext(ctx, dataQ, whereArgs...)
	if err != nil {
		return nil, fmt.Errorf("sqlite: query rows %s.%s: %w", schema.Database, schema.Name, err)
	}
	defer rows.Close()

	resCols := make([]db.ResultColumn, len(schema.Columns))
	for i, col := range schema.Columns {
		upperT := strings.ToUpper(col.Type)
		resCols[i] = db.ResultColumn{
			Name:     col.Name,
			Type:     col.Type,
			IsBinary: strings.Contains(upperT, "BLOB"),
		}
	}

	pkCols := extractPrimaryKeyColumns(schema)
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

	return &db.RowPage{
		Columns:    resCols,
		Rows:       outRows,
		TotalRows:  totalRows,
		Page:       page,
		PageSize:   pageSize,
		PrimaryKey: pkCols,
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
