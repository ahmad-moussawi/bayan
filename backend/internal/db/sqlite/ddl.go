package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"sort"
	"strings"

	"bayan/internal/db"
)

var (
	reSQLiteColumnType = regexp.MustCompile(`(?i)^(?:"[A-Za-z_][A-Za-z0-9_$]*"|[A-Za-z_][A-Za-z0-9_$]*(?:\s+[A-Za-z_][A-Za-z0-9_$]*){0,4})(?:\s*\(\s*-?\d+(?:\s*,\s*-?\d+)?\s*\))?$`)
	allowedFKActions   = map[string]bool{
		"":            true,
		"NO ACTION":   true,
		"RESTRICT":    true,
		"SET NULL":    true,
		"SET DEFAULT": true,
		"CASCADE":     true,
	}
)

func validateIdentifier(name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "", fmt.Errorf("%w: identifier must not be empty", db.ErrInvalidInput)
	}
	if len(trimmed) > 128 {
		return "", fmt.Errorf("%w: identifier %q exceeds 128 characters", db.ErrInvalidInput, trimmed)
	}
	if strings.ContainsRune(trimmed, 0) {
		return "", fmt.Errorf("%w: identifier contains NUL byte", db.ErrInvalidInput)
	}
	return trimmed, nil
}

func validateColumnType(colType string) (string, error) {
	trimmed := strings.TrimSpace(colType)
	if trimmed == "" {
		return "TEXT", nil
	}
	if !reSQLiteColumnType.MatchString(trimmed) {
		return "", fmt.Errorf("%w: invalid SQLite column type %q", db.ErrInvalidInput, trimmed)
	}
	return trimmed, nil
}

func validateFKAction(action string) (string, error) {
	upper := strings.ToUpper(strings.TrimSpace(action))
	if !allowedFKActions[upper] {
		return "", fmt.Errorf("%w: unsupported foreign key action %q", db.ErrInvalidInput, action)
	}
	return upper, nil
}

func quoteStringLiteral(s string) string {
	return "'" + strings.ReplaceAll(s, `'`, `''`) + "'"
}

func formatDefaultExpr(col db.ColumnSpec) (string, error) {
	if col.Default == nil {
		return "", nil
	}
	val := strings.TrimSpace(*col.Default)
	if !col.DefaultExpr {
		if strings.HasPrefix(val, "(") && strings.HasSuffix(val, ")") {
			// Allow callers passing SQLite expressions returned by PRAGMA table_xinfo when untouched.
			if !strings.ContainsAny(val, ";\r\n") && !strings.Contains(val, "--") && !strings.Contains(val, "/*") {
				return quoteStringLiteral(*col.Default), nil
			}
		}
		return quoteStringLiteral(*col.Default), nil
	}
	upper := strings.ToUpper(val)
	switch upper {
	case "CURRENT_TIMESTAMP", "CURRENT_DATE", "CURRENT_TIME", "NULL", "TRUE", "FALSE":
		return val, nil
	}
	if !strings.ContainsAny(val, ";\r\n") && !strings.Contains(val, "--") && !strings.Contains(val, "/*") {
		if strings.HasPrefix(val, "(") && strings.HasSuffix(val, ")") {
			return val, nil
		}
		// Numeric literal default
		if isPlainNumericString(val) {
			return val, nil
		}
		// Function call expression like datetime('now') / lower('abc')
		if reSafeFuncExpr.MatchString(val) {
			return "(" + val + ")", nil
		}
	}
	return "", fmt.Errorf("%w: unsupported default expression %q", db.ErrInvalidInput, *col.Default)
}

var reSafeFuncExpr = regexp.MustCompile(`(?i)^[a-z_][a-z0-9_]*\([^;]*\)$`)

func isPlainNumericString(s string) bool {
	if s == "" {
		return false
	}
	i := 0
	if s[i] == '+' || s[i] == '-' {
		i++
		if i >= len(s) {
			return false
		}
	}
	hasDigit := false
	hasDot := false
	for ; i < len(s); i++ {
		c := s[i]
		if c >= '0' && c <= '9' {
			hasDigit = true
		} else if c == '.' && !hasDot {
			hasDot = true
		} else {
			return false
		}
	}
	return hasDigit
}

func (c *Conn) ShowCreateTable(ctx context.Context, database, table string) (string, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return "", err
	}
	tblName, err := validateIdentifier(table)
	if err != nil {
		return "", err
	}

	var tableDDL string
	master := sqliteMasterTable(dbName)
	q := fmt.Sprintf("SELECT COALESCE(sql, '') FROM %s WHERE name = ? AND type IN ('table', 'view')", master)
	if err := c.db.QueryRowContext(ctx, q, tblName).Scan(&tableDDL); err != nil {
		if err == sql.ErrNoRows {
			return "", fmt.Errorf("%w: object %s.%s not found", db.ErrInvalidInput, dbName, tblName)
		}
		return "", fmt.Errorf("sqlite: show create %s.%s: %w", dbName, tblName, err)
	}

	var parts []string
	if strings.TrimSpace(tableDDL) != "" {
		parts = append(parts, strings.TrimRight(tableDDL, "; \n\r\t")+";")
	}

	// Include explicit indexes and triggers bound to this table.
	extraQ := fmt.Sprintf(`SELECT type, sql
		FROM %s
		WHERE tbl_name = ?
		  AND type IN ('index', 'trigger')
		  AND sql IS NOT NULL
		ORDER BY CASE type WHEN 'index' THEN 1 ELSE 2 END, name`, master)
	if rows, qErr := c.db.QueryContext(ctx, extraQ, tblName); qErr == nil {
		for rows.Next() {
			var tp, s string
			if rows.Scan(&tp, &s) == nil && strings.TrimSpace(s) != "" {
				parts = append(parts, strings.TrimRight(s, "; \n\r\t")+";")
			}
		}
		rows.Close()
	}

	return strings.Join(parts, "\n\n"), nil
}

func buildCreateTableStatements(req db.CreateTableRequest, qualifyWithDB bool) ([]string, error) {
	tblName, err := validateIdentifier(req.Name)
	if err != nil {
		return nil, err
	}
	dbName := defaultDatabaseName
	if strings.TrimSpace(req.Database) != "" {
		dbName, err = resolveDBName(req.Database)
		if err != nil {
			return nil, err
		}
	}
	if len(req.Columns) == 0 {
		return nil, fmt.Errorf("%w: at least one column is required", db.ErrInvalidInput)
	}

	var pkCols []string
	for _, col := range req.Columns {
		name, err := validateIdentifier(col.Name)
		if err != nil {
			return nil, err
		}
		if col.PrimaryKey || col.AutoIncrement {
			pkCols = append(pkCols, name)
		}
	}

	var colDefs []string
	for _, col := range req.Columns {
		name, _ := validateIdentifier(col.Name)
		colType, err := validateColumnType(col.Type)
		if err != nil {
			return nil, err
		}

		var def strings.Builder
		def.WriteString(QuoteIdentifier(name))
		def.WriteByte(' ')

		isSingleAutoInc := col.AutoIncrement && len(pkCols) == 1
		if isSingleAutoInc {
			// SQLite AUTOINCREMENT requires INTEGER PRIMARY KEY AUTOINCREMENT.
			def.WriteString("INTEGER PRIMARY KEY AUTOINCREMENT")
		} else {
			def.WriteString(colType)
			if !col.Nullable {
				def.WriteString(" NOT NULL")
			}
			if col.Default != nil {
				dflt, err := formatDefaultExpr(col)
				if err != nil {
					return nil, err
				}
				if dflt != "" {
					def.WriteString(" DEFAULT ")
					def.WriteString(dflt)
				}
			}
		}
		colDefs = append(colDefs, def.String())
	}

	// Table-level PRIMARY KEY unless handled inline by AUTOINCREMENT.
	if len(pkCols) > 0 && !(len(pkCols) == 1 && req.Columns[findColIndex(req.Columns, pkCols[0])].AutoIncrement) {
		qPK := make([]string, len(pkCols))
		for i, c := range pkCols {
			qPK[i] = QuoteIdentifier(c)
		}
		colDefs = append(colDefs, fmt.Sprintf("PRIMARY KEY (%s)", strings.Join(qPK, ", ")))
	}

	for _, fk := range req.ForeignKeys {
		fkClause, err := buildForeignKeyConstraintSQL(fk)
		if err != nil {
			return nil, err
		}
		colDefs = append(colDefs, fkClause)
	}

	tblTarget := QuoteIdentifier(tblName)
	if qualifyWithDB {
		tblTarget = qualifiedRelation(dbName, tblName)
	}

	var stmts []string
	stmts = append(stmts, fmt.Sprintf("CREATE TABLE %s (\n  %s\n)", tblTarget, strings.Join(colDefs, ",\n  ")))

	for _, idx := range req.Indexes {
		if idx.Primary {
			continue
		}
		idxStmt, err := buildIndexStatementSQL(dbName, tblName, idx, qualifyWithDB)
		if err != nil {
			return nil, err
		}
		stmts = append(stmts, idxStmt)
	}

	return stmts, nil
}

func findColIndex(cols []db.ColumnSpec, name string) int {
	for i, c := range cols {
		if strings.TrimSpace(c.Name) == name {
			return i
		}
	}
	return 0
}

func buildForeignKeyConstraintSQL(fk db.ForeignKeySpec) (string, error) {
	col, err := validateIdentifier(fk.Column)
	if err != nil {
		return "", err
	}
	refTbl, err := validateIdentifier(fk.ReferencedTable)
	if err != nil {
		return "", err
	}
	refCol, err := validateIdentifier(fk.ReferencedColumn)
	if err != nil {
		return "", err
	}
	onUpdate, err := validateFKAction(fk.OnUpdate)
	if err != nil {
		return "", err
	}
	onDelete, err := validateFKAction(fk.OnDelete)
	if err != nil {
		return "", err
	}

	return buildMultiColForeignKeySQL(
		fk.Name,
		[]string{col},
		refTbl,
		[]string{refCol},
		onDelete,
		onUpdate,
	)
}

func buildMultiColForeignKeySQL(fkName string, fromCols []string, refTbl string, toCols []string, onDelete, onUpdate string) (string, error) {
	if len(fromCols) == 0 || len(fromCols) != len(toCols) {
		return "", fmt.Errorf("%w: foreign key column count mismatch", db.ErrInvalidInput)
	}
	vFrom := make([]string, len(fromCols))
	for i, c := range fromCols {
		vc, err := validateIdentifier(c)
		if err != nil {
			return "", err
		}
		vFrom[i] = QuoteIdentifier(vc)
	}
	vRefTbl, err := validateIdentifier(refTbl)
	if err != nil {
		return "", err
	}
	vTo := make([]string, len(toCols))
	for i, c := range toCols {
		vc, err := validateIdentifier(c)
		if err != nil {
			return "", err
		}
		vTo[i] = QuoteIdentifier(vc)
	}
	delAct, err := validateFKAction(onDelete)
	if err != nil {
		return "", err
	}
	updAct, err := validateFKAction(onUpdate)
	if err != nil {
		return "", err
	}

	var b strings.Builder
	if strings.TrimSpace(fkName) != "" {
		vName, err := validateIdentifier(fkName)
		if err != nil {
			return "", err
		}
		b.WriteString("CONSTRAINT ")
		b.WriteString(QuoteIdentifier(vName))
		b.WriteByte(' ')
	}
	fmt.Fprintf(&b, "FOREIGN KEY (%s) REFERENCES %s (%s)", strings.Join(vFrom, ", "), QuoteIdentifier(vRefTbl), strings.Join(vTo, ", "))
	if delAct != "" && delAct != "NO ACTION" {
		b.WriteString(" ON DELETE ")
		b.WriteString(delAct)
	}
	if updAct != "" && updAct != "NO ACTION" {
		b.WriteString(" ON UPDATE ")
		b.WriteString(updAct)
	}
	return b.String(), nil
}

func buildIndexStatementSQL(dbName, tblName string, idx db.IndexSpec, qualifyWithDB bool) (string, error) {
	idxName, err := validateIdentifier(idx.Name)
	if err != nil {
		return "", err
	}
	if len(idx.Columns) == 0 {
		return "", fmt.Errorf("%w: index %q requires at least one column", db.ErrInvalidInput, idxName)
	}
	qCols := make([]string, len(idx.Columns))
	for i, c := range idx.Columns {
		vc, err := validateIdentifier(c)
		if err != nil {
			return "", err
		}
		qCols[i] = QuoteIdentifier(vc)
	}
	uniqueKw := ""
	if idx.Unique {
		uniqueKw = "UNIQUE "
	}
	idxTarget := QuoteIdentifier(idxName)
	if qualifyWithDB {
		idxTarget = qualifiedRelation(dbName, idxName)
	}
	return fmt.Sprintf("CREATE %sINDEX %s ON %s (%s)", uniqueKw, idxTarget, QuoteIdentifier(tblName), strings.Join(qCols, ", ")), nil
}

func (c *Conn) CreateTable(ctx context.Context, req db.CreateTableRequest) (*db.DDLResult, error) {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return nil, err
	}
	req.Database = dbName
	stmts, err := buildCreateTableStatements(req, true)
	if err != nil {
		return nil, err
	}
	previewSQL := strings.Join(stmts, ";\n") + ";"
	if req.Preview {
		return &db.DDLResult{SQL: previewSQL, Executed: false}, nil
	}

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("sqlite: begin create table tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return nil, fmt.Errorf("sqlite: %s: %w", stmt, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("sqlite: commit create table tx: %w", err)
	}
	return &db.DDLResult{SQL: previewSQL, Executed: true}, nil
}

func (c *Conn) AlterTable(ctx context.Context, req db.AlterTableRequest) (*db.DDLResult, error) {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return nil, err
	}
	tblName, err := validateIdentifier(req.Table)
	if err != nil {
		return nil, err
	}
	schema, err := c.GetTableSchema(ctx, dbName, tblName)
	if err != nil {
		return nil, err
	}
	tblRef := qualifiedRelation(dbName, tblName)

	action := strings.ToLower(strings.TrimSpace(req.Action))
	switch action {
	case "add_column":
		if req.Column == nil {
			return nil, fmt.Errorf("%w: column spec is required", db.ErrInvalidInput)
		}
		if req.Column.PrimaryKey || req.Column.AutoIncrement {
			return c.executeOrPreviewRebuild(ctx, dbName, schema, req)
		}
		colName, err := validateIdentifier(req.Column.Name)
		if err != nil {
			return nil, err
		}
		colType, err := validateColumnType(req.Column.Type)
		if err != nil {
			return nil, err
		}
		var def strings.Builder
		fmt.Fprintf(&def, "ALTER TABLE %s ADD COLUMN %s %s", tblRef, QuoteIdentifier(colName), colType)
		if !req.Column.Nullable {
			if req.Column.Default == nil {
				// Adding NOT NULL without a default requires a rebuild unless filled; SQLite rejects ADD COLUMN NOT NULL without non-NULL DEFAULT.
				return nil, fmt.Errorf("%w: SQLite ADD COLUMN with NOT NULL requires a default value", db.ErrInvalidInput)
			}
			def.WriteString(" NOT NULL")
		}
		if req.Column.Default != nil {
			dflt, err := formatDefaultExpr(*req.Column)
			if err != nil {
				return nil, err
			}
			if dflt != "" {
				def.WriteString(" DEFAULT ")
				def.WriteString(dflt)
			}
		}
		return c.execSimpleDDL(ctx, []string{def.String()}, req.Preview)

	case "add_index":
		if req.Index == nil {
			return nil, fmt.Errorf("%w: index spec is required", db.ErrInvalidInput)
		}
		stmt, err := buildIndexStatementSQL(dbName, tblName, *req.Index, true)
		if err != nil {
			return nil, err
		}
		return c.execSimpleDDL(ctx, []string{stmt}, req.Preview)

	case "drop_index":
		idxName, err := validateIdentifier(req.IndexName)
		if err != nil {
			return nil, err
		}
		if strings.EqualFold(idxName, "PRIMARY") {
			return nil, fmt.Errorf("%w: drop primary key via Modify Column instead", db.ErrInvalidInput)
		}
		stmt := fmt.Sprintf("DROP INDEX %s", qualifiedRelation(dbName, idxName))
		return c.execSimpleDDL(ctx, []string{stmt}, req.Preview)

	case "modify_column":
		if req.Column == nil {
			return nil, fmt.Errorf("%w: column spec is required", db.ErrInvalidInput)
		}
		origName, err := validateIdentifier(req.Column.Name)
		if err != nil {
			return nil, err
		}
		existing := findSchemaColumn(schema, origName)
		if existing == nil {
			return nil, fmt.Errorf("%w: column %q not found", db.ErrInvalidInput, origName)
		}
		newName := origName
		if strings.TrimSpace(req.Column.NewName) != "" {
			newName, err = validateIdentifier(req.Column.NewName)
			if err != nil {
				return nil, err
			}
		}
		newType, err := validateColumnType(req.Column.Type)
		if err != nil {
			return nil, err
		}
		onlyRename := newName != origName &&
			strings.EqualFold(strings.TrimSpace(existing.Type), newType) &&
			existing.Nullable == req.Column.Nullable &&
			existing.AutoIncrement == req.Column.AutoIncrement &&
			defaultValuesEqual(existing.Default, req.Column.Default)
		if onlyRename {
			stmt := fmt.Sprintf("ALTER TABLE %s RENAME COLUMN %s TO %s", tblRef, QuoteIdentifier(origName), QuoteIdentifier(newName))
			return c.execSimpleDDL(ctx, []string{stmt}, req.Preview)
		}
		// Full 12-step table rebuild for type, nullability, default, or autoincrement changes.
		return c.executeOrPreviewRebuild(ctx, dbName, schema, req)

	case "drop_column":
		colName, err := validateIdentifier(req.ColumnName)
		if err != nil {
			return nil, err
		}
		if findSchemaColumn(schema, colName) == nil {
			return nil, fmt.Errorf("%w: column %q not found", db.ErrInvalidInput, colName)
		}
		if canDropColumnNatively(schema, colName) {
			stmt := fmt.Sprintf("ALTER TABLE %s DROP COLUMN %s", tblRef, QuoteIdentifier(colName))
			return c.execSimpleDDL(ctx, []string{stmt}, req.Preview)
		}
		return c.executeOrPreviewRebuild(ctx, dbName, schema, req)

	case "add_fk", "drop_fk":
		return c.executeOrPreviewRebuild(ctx, dbName, schema, req)

	default:
		return nil, fmt.Errorf("%w: unsupported alter action %q", db.ErrInvalidInput, req.Action)
	}
}

func findSchemaColumn(schema *db.TableSchema, name string) *db.ColumnInfo {
	for i := range schema.Columns {
		if schema.Columns[i].Name == name {
			return &schema.Columns[i]
		}
	}
	return nil
}

func defaultValuesEqual(a, b *string) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return strings.TrimSpace(*a) == strings.TrimSpace(*b)
}

func canDropColumnNatively(schema *db.TableSchema, colName string) bool {
	for _, col := range schema.Columns {
		if col.Name == colName && (col.Key == "PRI" || strings.Contains(col.Extra, "GENERATED")) {
			return false
		}
	}
	for _, idx := range schema.Indexes {
		for _, ic := range idx.Columns {
			if ic == colName {
				return false
			}
		}
	}
	for _, fk := range schema.ForeignKeys {
		if fk.Column == colName {
			return false
		}
	}
	return true
}

func (c *Conn) execSimpleDDL(ctx context.Context, stmts []string, preview bool) (*db.DDLResult, error) {
	sqlStr := strings.Join(stmts, ";\n") + ";"
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, fmt.Errorf("sqlite: begin alter tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return nil, fmt.Errorf("sqlite: %s: %w", stmt, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("sqlite: commit alter tx: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

type rebuildPlan struct {
	preTxPragmas  []string
	txStmts       []string
	postTxPragmas []string
	fkCheckSQL    string
	fullPreview   string
}

// buildTwelveStepRebuildPlan constructs SQLite's documented 12-step transactional table-rebuild script.
func (c *Conn) buildTwelveStepRebuildPlan(ctx context.Context, dbName string, schema *db.TableSchema, req db.AlterTableRequest) (*rebuildPlan, error) {
	tblName := schema.Name
	master := sqliteMasterTable(dbName)

	var origTableDDL string
	if err := c.db.QueryRowContext(ctx, fmt.Sprintf("SELECT COALESCE(sql, '') FROM %s WHERE type='table' AND name = ?", master), tblName).Scan(&origTableDDL); err != nil {
		return nil, fmt.Errorf("sqlite: load table DDL for rebuild: %w", err)
	}
	suffix := extractTableOptionsSuffix(origTableDDL)
	withoutRowID := reSQLiteWithoutRowID.MatchString(suffix)
	strictMode := reSQLiteStrict.MatchString(suffix)
	savedChecks := extractTableCheckConstraints(origTableDDL)

	type savedIndexEntry struct {
		spec             db.IndexSpec
		rawSQL           string
		affectedByRename bool
	}

	// Capture surviving explicit indexes, autoindex UNIQUE constraints, and triggers before dropping the original table.
	var savedIndexes []savedIndexEntry
	var savedUniqueConstraints [][]string
	for _, idx := range schema.Indexes {
		if idx.Primary {
			continue
		}
		var explicitSQL sql.NullString
		_ = c.db.QueryRowContext(ctx, fmt.Sprintf("SELECT sql FROM %s WHERE type='index' AND name = ?", master), idx.Name).Scan(&explicitSQL)
		if !explicitSQL.Valid && idx.Unique && len(idx.Columns) > 0 {
			// Autoindex backing a column- or table-level UNIQUE constraint; preserve as a UNIQUE(...) clause inside CREATE TABLE
			// because SQLite reserves sqlite_autoindex_* names and forbids CREATE UNIQUE INDEX sqlite_autoindex_*.
			savedUniqueConstraints = append(savedUniqueConstraints, append([]string(nil), idx.Columns...))
			continue
		}
		if explicitSQL.Valid {
			savedIndexes = append(savedIndexes, savedIndexEntry{
				spec: db.IndexSpec{
					Name:    idx.Name,
					Columns: append([]string(nil), idx.Columns...),
					Unique:  idx.Unique,
				},
				rawSQL: strings.TrimRight(explicitSQL.String, "; \r\n\t"),
			})
		}
	}

	var savedTriggers []string
	if tRows, tErr := c.db.QueryContext(ctx, fmt.Sprintf("SELECT sql FROM %s WHERE type='trigger' AND tbl_name = ? AND sql IS NOT NULL ORDER BY name", master), tblName); tErr == nil {
		for tRows.Next() {
			var s string
			if tRows.Scan(&s) == nil && strings.TrimSpace(s) != "" {
				savedTriggers = append(savedTriggers, strings.TrimRight(s, "; \r\n\t"))
			}
		}
		tRows.Close()
	}

	// Build mutable copies of columns and grouped FKs, plus source->destination copy mapping.
	type rebuildCol struct {
		spec      db.ColumnSpec
		srcName   string // empty for brand-new columns
		generated bool
	}
	cols := make([]rebuildCol, 0, len(schema.Columns)+1)
	for _, sc := range schema.Columns {
		isGen := strings.Contains(sc.Extra, "GENERATED")
		if isGen {
			return nil, fmt.Errorf("%w: table %s.%s has generated column %q; rebuild via SQL Editor to preserve expression", db.ErrInvalidInput, dbName, tblName, sc.Name)
		}
		var dfltPtr *string
		var dfltExpr bool
		if sc.Default != nil {
			v := strings.TrimSpace(*sc.Default)
			if unquoted, ok := unquoteSQLiteDefaultLiteral(v); ok {
				dfltPtr = &unquoted
				dfltExpr = false
			} else {
				dfltPtr = &v
				dfltExpr = looksLikeSQLiteDefaultExpr(v)
			}
		}
		cols = append(cols, rebuildCol{
			spec: db.ColumnSpec{
				Name:          sc.Name,
				Type:          sc.Type,
				Nullable:      sc.Nullable,
				Default:       dfltPtr,
				DefaultExpr:   dfltExpr,
				AutoIncrement: sc.AutoIncrement,
				PrimaryKey:    sc.Key == "PRI",
			},
			srcName: sc.Name,
		})
	}

	fks, err := c.loadRebuildForeignKeys(ctx, dbName, tblName)
	if err != nil {
		return nil, err
	}

	renamedCol := make(map[string]string)
	droppedColName := ""
	switch strings.ToLower(strings.TrimSpace(req.Action)) {
	case "add_column":
		cSpec := *req.Column
		cols = append(cols, rebuildCol{spec: cSpec, srcName: ""})
	case "modify_column":
		origName, err := validateIdentifier(req.Column.Name)
		if err != nil {
			return nil, err
		}
		idx := -1
		for i := range cols {
			if cols[i].srcName == origName {
				idx = i
				break
			}
		}
		if idx == -1 {
			return nil, fmt.Errorf("%w: column %q not found", db.ErrInvalidInput, origName)
		}
		newName := origName
		if strings.TrimSpace(req.Column.NewName) != "" {
			newName, err = validateIdentifier(req.Column.NewName)
			if err != nil {
				return nil, err
			}
		}
		wasPK := cols[idx].spec.PrimaryKey
		origRawDflt := findSchemaColumn(schema, origName).Default
		updated := *req.Column
		updated.Name = newName
		updated.NewName = ""
		updated.PrimaryKey = wasPK || req.Column.PrimaryKey
		if !updated.DefaultExpr && updated.Default != nil && origRawDflt != nil {
			trimmedNew := strings.TrimSpace(*updated.Default)
			trimmedOrig := strings.TrimSpace(*origRawDflt)
			if trimmedNew == trimmedOrig {
				if unquoted, ok := unquoteSQLiteDefaultLiteral(trimmedNew); ok {
					updated.Default = &unquoted
				}
			}
		}
		cols[idx].spec = updated
		if newName != origName {
			renamedCol[origName] = newName
		}
	case "drop_column":
		colName, err := validateIdentifier(req.ColumnName)
		if err != nil {
			return nil, err
		}
		droppedColName = colName
		kept := cols[:0]
		for _, c := range cols {
			if c.srcName != colName {
				kept = append(kept, c)
			}
		}
		if len(kept) == 0 {
			return nil, fmt.Errorf("%w: cannot drop the last remaining column", db.ErrInvalidInput)
		}
		cols = kept
		// Drop any FK or index bound to the dropped column.
		keptFKs := fks[:0]
		for _, fk := range fks {
			if !slicesContainsString(fk.fromCols, colName) {
				keptFKs = append(keptFKs, fk)
			}
		}
		fks = keptFKs
		keptIdxs := savedIndexes[:0]
		for _, ix := range savedIndexes {
			dropIdx := slicesContainsString(ix.spec.Columns, colName) || (ix.rawSQL != "" && containsSQLIdent(ix.rawSQL, colName))
			if !dropIdx {
				keptIdxs = append(keptIdxs, ix)
			}
		}
		savedIndexes = keptIdxs
		keptChecks := savedChecks[:0]
		for _, chk := range savedChecks {
			if !containsSQLIdent(chk, colName) {
				keptChecks = append(keptChecks, chk)
			}
		}
		savedChecks = keptChecks
		keptUniques := savedUniqueConstraints[:0]
		for _, uCols := range savedUniqueConstraints {
			if !slicesContainsString(uCols, colName) {
				keptUniques = append(keptUniques, uCols)
			}
		}
		savedUniqueConstraints = keptUniques
	case "add_fk":
		if req.ForeignKey == nil {
			return nil, fmt.Errorf("%w: foreignKey spec is required", db.ErrInvalidInput)
		}
		if _, err := buildForeignKeyConstraintSQL(*req.ForeignKey); err != nil {
			return nil, err
		}
		fks = append(fks, rebuildFK{
			name:     req.ForeignKey.Name,
			fromCols: []string{req.ForeignKey.Column},
			refTable: req.ForeignKey.ReferencedTable,
			toCols:   []string{req.ForeignKey.ReferencedColumn},
			onUpdate: req.ForeignKey.OnUpdate,
			onDelete: req.ForeignKey.OnDelete,
		})
	case "drop_fk":
		target := strings.TrimSpace(req.ForeignKeyName)
		if target == "" {
			return nil, fmt.Errorf("%w: foreignKeyName is required", db.ErrInvalidInput)
		}
		keptFKs := make([]rebuildFK, 0, len(fks))
		removed := false
		for _, fk := range fks {
			if fk.matchesName(target) {
				removed = true
				continue
			}
			keptFKs = append(keptFKs, fk)
		}
		if !removed {
			return nil, fmt.Errorf("%w: foreign key %q not found", db.ErrInvalidInput, target)
		}
		fks = keptFKs
	}

	// Update FKs & indexes if a column was renamed.
	for oldN, newN := range renamedCol {
		for i := range fks {
			for j := range fks[i].fromCols {
				if fks[i].fromCols[j] == oldN {
					fks[i].fromCols[j] = newN
				}
			}
		}
		for i := range savedIndexes {
			if savedIndexes[i].rawSQL != "" && containsSQLIdent(savedIndexes[i].rawSQL, oldN) {
				savedIndexes[i].affectedByRename = true
			}
			for j := range savedIndexes[i].spec.Columns {
				if savedIndexes[i].spec.Columns[j] == oldN {
					savedIndexes[i].spec.Columns[j] = newN
					savedIndexes[i].affectedByRename = true
				}
			}
		}
		for i := range savedUniqueConstraints {
			for j := range savedUniqueConstraints[i] {
				if savedUniqueConstraints[i][j] == oldN {
					savedUniqueConstraints[i][j] = newN
				}
			}
		}
		_ = droppedColName
	}

	tmpName := "__bayan_rebuild_" + tblName
	colSpecs := make([]db.ColumnSpec, len(cols))
	var dstCols, srcCols []string
	for i, c := range cols {
		colSpecs[i] = c.spec
		if c.srcName != "" && !c.generated {
			dstCols = append(dstCols, QuoteIdentifier(c.spec.Name))
			srcCols = append(srcCols, QuoteIdentifier(c.srcName))
		}
	}

	createParts, err := buildCreateTableStatements(db.CreateTableRequest{
		Database: dbName,
		Name:     tmpName,
		Columns:  colSpecs,
	}, true)
	if err != nil {
		return nil, err
	}
	var extraClauses []string
	for _, fk := range fks {
		fkClause, fkErr := buildMultiColForeignKeySQL(fk.name, fk.fromCols, fk.refTable, fk.toCols, fk.onDelete, fk.onUpdate)
		if fkErr != nil {
			return nil, fkErr
		}
		extraClauses = append(extraClauses, fkClause)
	}
	for _, uCols := range savedUniqueConstraints {
		qU := make([]string, len(uCols))
		for i, colName := range uCols {
			qU[i] = QuoteIdentifier(colName)
		}
		extraClauses = append(extraClauses, fmt.Sprintf("UNIQUE (%s)", strings.Join(qU, ", ")))
	}
	extraClauses = append(extraClauses, savedChecks...)

	createTempSQL := createParts[0]
	if len(extraClauses) > 0 {
		closeIdx := strings.LastIndex(createTempSQL, "\n)")
		if closeIdx >= 0 {
			createTempSQL = createTempSQL[:closeIdx] + ",\n  " + strings.Join(extraClauses, ",\n  ") + createTempSQL[closeIdx:]
		}
	}

	var suffixes []string
	if withoutRowID {
		suffixes = append(suffixes, "WITHOUT ROWID")
	}
	if strictMode {
		suffixes = append(suffixes, "STRICT")
	}
	if len(suffixes) > 0 {
		createTempSQL += " " + strings.Join(suffixes, ", ")
	}

	tmpRef := qualifiedRelation(dbName, tmpName)
	tblRef := qualifiedRelation(dbName, tblName)
	var txStmts []string
	txStmts = append(txStmts, fmt.Sprintf("DROP TABLE IF EXISTS %s", tmpRef))
	txStmts = append(txStmts, createTempSQL)
	if len(dstCols) > 0 {
		txStmts = append(txStmts, fmt.Sprintf("INSERT INTO %s (%s) SELECT %s FROM %s",
			tmpRef, strings.Join(dstCols, ", "), strings.Join(srcCols, ", "), tblRef))
	}
	txStmts = append(txStmts, fmt.Sprintf("DROP TABLE %s", tblRef))
	txStmts = append(txStmts, fmt.Sprintf("ALTER TABLE %s RENAME TO %s", tmpRef, QuoteIdentifier(tblName)))

	for _, ix := range savedIndexes {
		if ix.rawSQL != "" && !ix.affectedByRename {
			txStmts = append(txStmts, qualifyCreateObjectSQL(ix.rawSQL, "INDEX", dbName))
			continue
		}
		idxStmt, idxErr := buildIndexStatementSQL(dbName, tblName, ix.spec, true)
		if idxErr != nil {
			return nil, idxErr
		}
		txStmts = append(txStmts, idxStmt)
	}
	for _, trigSQL := range savedTriggers {
		txStmts = append(txStmts, qualifyCreateObjectSQL(trigSQL, "TRIGGER", dbName))
	}

	// Database-wide foreign_key_check validates both outbound FKs and child tables referencing this table.
	fkCheckSQL := fmt.Sprintf("PRAGMA %s.foreign_key_check", QuoteIdentifier(dbName))

	var previewLines []string
	previewLines = append(previewLines, "-- 12-step SQLite table rebuild")
	previewLines = append(previewLines, "PRAGMA foreign_keys = OFF;")
	previewLines = append(previewLines, "BEGIN IMMEDIATE;")
	for _, s := range txStmts {
		previewLines = append(previewLines, s+";")
	}
	previewLines = append(previewLines, fkCheckSQL+";")
	previewLines = append(previewLines, "COMMIT;")
	previewLines = append(previewLines, "PRAGMA foreign_keys = ON;")

	return &rebuildPlan{
		preTxPragmas:  []string{"PRAGMA foreign_keys = OFF"},
		txStmts:       txStmts,
		fkCheckSQL:    fkCheckSQL,
		postTxPragmas: []string{"PRAGMA foreign_keys = ON"},
		fullPreview:   strings.Join(previewLines, "\n"),
	}, nil
}

type rebuildFK struct {
	id       int
	name     string
	fromCols []string
	refTable string
	toCols   []string
	onUpdate string
	onDelete string
	aliases  []string
}

func (f rebuildFK) matchesName(target string) bool {
	if f.name == target {
		return true
	}
	for _, a := range f.aliases {
		if a == target {
			return true
		}
	}
	return false
}

func (c *Conn) loadRebuildForeignKeys(ctx context.Context, dbName, tblName string) ([]rebuildFK, error) {
	q := fmt.Sprintf("PRAGMA %s.foreign_key_list(%s)", QuoteIdentifier(dbName), quoteStringLiteral(tblName))
	fkRows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return nil, nil
	}
	type rawRow struct {
		id, seq                               int
		refTable, fromCol, toCol, onUp, onDel string
	}
	var rows []rawRow
	for fkRows.Next() {
		var r rawRow
		var match string
		if fkRows.Scan(&r.id, &r.seq, &r.refTable, &r.fromCol, &r.toCol, &r.onUp, &r.onDel, &match) == nil {
			rows = append(rows, r)
		}
	}
	if err := fkRows.Err(); err != nil {
		fkRows.Close()
		return nil, fmt.Errorf("sqlite: inspect foreign keys %s.%s: %w", dbName, tblName, err)
	}
	fkRows.Close()

	grouped := make(map[int][]rawRow)
	var idOrder []int
	for _, r := range rows {
		if _, exists := grouped[r.id]; !exists {
			idOrder = append(idOrder, r.id)
		}
		grouped[r.id] = append(grouped[r.id], r)
	}

	out := make([]rebuildFK, 0, len(idOrder))
	for _, id := range idOrder {
		grp := grouped[id]
		sort.Slice(grp, func(i, j int) bool { return grp[i].seq < grp[j].seq })
		rfk := rebuildFK{
			id:       id,
			name:     fmt.Sprintf("fk_%s_%d", tblName, id),
			refTable: grp[0].refTable,
			onUpdate: grp[0].onUp,
			onDelete: grp[0].onDel,
			aliases:  []string{fmt.Sprintf("fk_%s_%d", tblName, id)},
		}
		for _, r := range grp {
			rfk.aliases = append(rfk.aliases, fmt.Sprintf("fk_%s_%d_%d", tblName, r.id, r.seq))
			toCol := r.toCol
			if toCol == "" {
				toCol = c.lookupPKColumnByPos(ctx, dbName, r.refTable, r.seq+1)
			}
			rfk.fromCols = append(rfk.fromCols, r.fromCol)
			rfk.toCols = append(rfk.toCols, toCol)
		}
		out = append(out, rfk)
	}
	return out, nil
}

func slicesContainsString(list []string, target string) bool {
	for _, s := range list {
		if s == target {
			return true
		}
	}
	return false
}

func containsSQLIdent(sqlText, targetIdent string) bool {
	n := len(sqlText)
	for i := 0; i < n; {
		i = skipSpaceAndComments(sqlText, i)
		if i >= n {
			return false
		}
		if sqlText[i] == '\'' {
			next, _ := skipQuotedToken(sqlText, i)
			i = next
			continue
		}
		if tok, next, ok := readSQLiteIdentToken(sqlText, i); ok {
			if strings.EqualFold(tok, targetIdent) {
				return true
			}
			i = next
			continue
		}
		i++
	}
	return false
}

func extractTableCheckConstraints(origDDL string) []string {
	// Locate outer (...) body of CREATE TABLE.
	n := len(origDDL)
	openIdx := -1
	closeIdx := -1
	depth := 0
	for i := 0; i < n; {
		if origDDL[i] == '-' && i+1 < n && origDDL[i+1] == '-' {
			i += 2
			for i < n && origDDL[i] != '\n' {
				i++
			}
			continue
		}
		if origDDL[i] == '/' && i+1 < n && origDDL[i+1] == '*' {
			end := strings.Index(origDDL[i+2:], "*/")
			if end < 0 {
				break
			}
			i = i + 2 + end + 2
			continue
		}
		if next, skipped := skipQuotedToken(origDDL, i); skipped {
			i = next
			continue
		}
		switch origDDL[i] {
		case '(':
			if depth == 0 && openIdx < 0 {
				openIdx = i
			}
			depth++
		case ')':
			if depth > 0 {
				depth--
				if depth == 0 && openIdx >= 0 {
					closeIdx = i
				}
			}
		}
		if closeIdx >= 0 {
			break
		}
		i++
	}
	if openIdx < 0 || closeIdx <= openIdx {
		return nil
	}

	body := origDDL[openIdx+1 : closeIdx]
	var items []string
	start := 0
	depth = 0
	for i := 0; i < len(body); {
		if body[i] == '-' && i+1 < len(body) && body[i+1] == '-' {
			i += 2
			for i < len(body) && body[i] != '\n' {
				i++
			}
			continue
		}
		if body[i] == '/' && i+1 < len(body) && body[i+1] == '*' {
			end := strings.Index(body[i+2:], "*/")
			if end < 0 {
				break
			}
			i = i + 2 + end + 2
			continue
		}
		if next, skipped := skipQuotedToken(body, i); skipped {
			i = next
			continue
		}
		switch body[i] {
		case '(':
			depth++
		case ')':
			if depth > 0 {
				depth--
			}
		case ',':
			if depth == 0 {
				items = append(items, strings.TrimSpace(body[start:i]))
				start = i + 1
			}
		}
		i++
	}
	if tail := strings.TrimSpace(body[start:]); tail != "" {
		items = append(items, tail)
	}

	var checks []string
	for _, item := range items {
		tok1, p1, ok1 := readSQLiteIdentToken(item, 0)
		if !ok1 {
			continue
		}
		if strings.EqualFold(tok1, "CHECK") {
			checks = append(checks, item)
			continue
		}
		if strings.EqualFold(tok1, "CONSTRAINT") {
			if _, p2, ok2 := readSQLiteIdentToken(item, p1); ok2 {
				if tok3, _, ok3 := readSQLiteIdentToken(item, p2); ok3 && strings.EqualFold(tok3, "CHECK") {
					checks = append(checks, item)
				}
			}
		}
	}
	return checks
}

// qualifyCreateObjectSQL prefixes CREATE [UNIQUE] INDEX / CREATE [TEMP] TRIGGER statements
// with dbName when operating on an attached SQLite database.
func qualifyCreateObjectSQL(rawSQL, kind, dbName string) string {
	if dbName == "" || strings.EqualFold(dbName, defaultDatabaseName) {
		return rawSQL
	}
	pos := 0
	for {
		tok, next, ok := readSQLiteIdentToken(rawSQL, pos)
		if !ok {
			return rawSQL
		}
		pos = next
		if strings.EqualFold(tok, kind) {
			break
		}
	}
	// Skip optional IF NOT EXISTS.
	tok, next, ok := readSQLiteIdentToken(rawSQL, pos)
	if !ok {
		return rawSQL
	}
	if strings.EqualFold(tok, "IF") {
		if notTok, p2, ok2 := readSQLiteIdentToken(rawSQL, next); ok2 && strings.EqualFold(notTok, "NOT") {
			if exTok, p3, ok3 := readSQLiteIdentToken(rawSQL, p2); ok3 && strings.EqualFold(exTok, "EXISTS") {
				pos = p3
			}
		}
	}
	nameStart := skipSpaceAndComments(rawSQL, pos)
	_, afterName, okName := readSQLiteIdentToken(rawSQL, nameStart)
	if !okName {
		return rawSQL
	}
	afterName = skipSpaceAndComments(rawSQL, afterName)
	if afterName < len(rawSQL) && rawSQL[afterName] == '.' {
		// Already schema-qualified.
		return rawSQL
	}
	return rawSQL[:nameStart] + QuoteIdentifier(dbName) + "." + rawSQL[nameStart:]
}

func unquoteSQLiteDefaultLiteral(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) < 2 || trimmed[0] != '\'' || trimmed[len(trimmed)-1] != '\'' {
		return "", false
	}
	inner := trimmed[1 : len(trimmed)-1]
	for i := 0; i < len(inner); i++ {
		if inner[i] == '\'' {
			if i+1 < len(inner) && inner[i+1] == '\'' {
				i++
				continue
			}
			return "", false
		}
	}
	return strings.ReplaceAll(inner, "''", "'"), true
}

func looksLikeSQLiteDefaultExpr(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	// String defaults in PRAGMA table_xinfo start and end with single quotes.
	if strings.HasPrefix(trimmed, "'") && strings.HasSuffix(trimmed, "'") {
		return false
	}
	upper := strings.ToUpper(trimmed)
	if upper == "CURRENT_TIMESTAMP" || upper == "CURRENT_DATE" || upper == "CURRENT_TIME" ||
		upper == "NULL" || upper == "TRUE" || upper == "FALSE" {
		return true
	}
	if strings.HasPrefix(trimmed, "(") && strings.HasSuffix(trimmed, ")") {
		return true
	}
	if isPlainNumericString(trimmed) {
		return true
	}
	return reSafeFuncExpr.MatchString(trimmed)
}

func (c *Conn) executeOrPreviewRebuild(ctx context.Context, dbName string, schema *db.TableSchema, req db.AlterTableRequest) (*db.DDLResult, error) {
	plan, err := c.buildTwelveStepRebuildPlan(ctx, dbName, schema, req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: plan.fullPreview, Executed: false}, nil
	}

	sqlConn, err := c.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("sqlite: acquire rebuild connection: %w", err)
	}
	defer sqlConn.Close()

	// Disable foreign_keys outside transaction (required by SQLite) and always re-enable.
	for _, p := range plan.preTxPragmas {
		if _, err := sqlConn.ExecContext(ctx, p); err != nil {
			return nil, fmt.Errorf("sqlite: %s: %w", p, err)
		}
	}
	defer func() {
		for _, p := range plan.postTxPragmas {
			_, _ = sqlConn.ExecContext(context.Background(), p)
		}
	}()

	if _, err := sqlConn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return nil, fmt.Errorf("sqlite: begin rebuild transaction: %w", err)
	}
	committed := false
	defer func() {
		if !committed {
			_, _ = sqlConn.ExecContext(context.Background(), "ROLLBACK")
		}
	}()

	for _, stmt := range plan.txStmts {
		if _, err := sqlConn.ExecContext(ctx, stmt); err != nil {
			return nil, fmt.Errorf("sqlite: rebuild step failed (%s): %w", stmt, err)
		}
	}

	// Verify foreign key integrity before committing.
	fkRows, err := sqlConn.QueryContext(ctx, plan.fkCheckSQL)
	if err != nil {
		return nil, fmt.Errorf("sqlite: foreign_key_check: %w", err)
	}
	hasViolation := fkRows.Next()
	fkRows.Close()
	if hasViolation {
		return nil, fmt.Errorf("%w: rebuild aborted because existing rows violate foreign key constraints", db.ErrInvalidInput)
	}

	if _, err := sqlConn.ExecContext(ctx, "COMMIT"); err != nil {
		return nil, fmt.Errorf("sqlite: commit rebuild transaction: %w", err)
	}
	committed = true

	return &db.DDLResult{SQL: plan.fullPreview, Executed: true}, nil
}

func (c *Conn) TableOperation(ctx context.Context, req db.TableOperationRequest) (*db.DDLResult, error) {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return nil, err
	}
	tblName, err := validateIdentifier(req.Table)
	if err != nil {
		return nil, err
	}
	tblRef := qualifiedRelation(dbName, tblName)
	action := strings.ToLower(strings.TrimSpace(req.Action))

	switch action {
	case "rename":
		newName, err := validateIdentifier(req.NewName)
		if err != nil {
			return nil, err
		}
		sqlStr := fmt.Sprintf("ALTER TABLE %s RENAME TO %s", tblRef, QuoteIdentifier(newName))
		if req.Preview {
			return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
		}
		if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
			return nil, fmt.Errorf("sqlite: rename table: %w", err)
		}
		return &db.DDLResult{SQL: sqlStr, Executed: true}, nil

	case "truncate":
		return c.execBatchTableOps(ctx, dbName, []string{tblName}, "truncate", false, req.RestartIdentity, false, req.Preview)

	case "drop":
		sqlStr := fmt.Sprintf("DROP TABLE %s", tblRef)
		if req.Preview {
			return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
		}
		if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
			return nil, fmt.Errorf("sqlite: drop table: %w", err)
		}
		return &db.DDLResult{SQL: sqlStr, Executed: true}, nil

	case "analyze":
		sqlStr := fmt.Sprintf("ANALYZE %s", tblRef)
		return c.execMaintenanceQuery(ctx, sqlStr, req.Preview)

	case "reindex":
		sqlStr := fmt.Sprintf("REINDEX %s", tblRef)
		return c.execMaintenanceQuery(ctx, sqlStr, req.Preview)

	case "integrity_check":
		sqlStr := fmt.Sprintf("PRAGMA %s.integrity_check(%s)", QuoteIdentifier(dbName), QuoteIdentifier(tblName))
		return c.execMaintenanceQuery(ctx, sqlStr, req.Preview)

	case "foreign_key_check":
		sqlStr := fmt.Sprintf("PRAGMA %s.foreign_key_check(%s)", QuoteIdentifier(dbName), QuoteIdentifier(tblName))
		return c.execMaintenanceQuery(ctx, sqlStr, req.Preview)

	default:
		return nil, fmt.Errorf("%w: unsupported table operation %q", db.ErrInvalidInput, req.Action)
	}
}

func (c *Conn) BatchTableOperation(ctx context.Context, req db.BatchTableOperationRequest) (*db.DDLResult, error) {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return nil, err
	}
	if len(req.Tables) == 0 {
		return nil, fmt.Errorf("%w: at least one table is required", db.ErrInvalidInput)
	}
	seen := make(map[string]struct{}, len(req.Tables))
	tables := make([]string, 0, len(req.Tables))
	for _, raw := range req.Tables {
		tblName, err := validateIdentifier(raw)
		if err != nil {
			return nil, err
		}
		if _, ok := seen[tblName]; ok {
			continue
		}
		seen[tblName] = struct{}{}
		tables = append(tables, tblName)
	}
	return c.execBatchTableOps(ctx, dbName, tables, strings.ToLower(strings.TrimSpace(req.Action)), req.IgnoreForeignKeys, req.RestartIdentity, req.IfExists, req.Preview)
}

func (c *Conn) execBatchTableOps(ctx context.Context, dbName string, tables []string, action string, ignoreFK, restartIdentity, ifExists, preview bool) (*db.DDLResult, error) {
	hasSeqTable := c.sqliteSequenceExists(ctx, dbName)

	var stmts []string
	var previewComments []string
	if action == "truncate" {
		previewComments = append(previewComments, "-- Emulated TRUNCATE: SQLite has no TRUNCATE TABLE statement (uses DELETE FROM)")
	}
	if ignoreFK && (action == "truncate" || action == "drop") {
		stmts = append(stmts, "PRAGMA foreign_keys = OFF")
	}

	switch action {
	case "truncate":
		for _, tbl := range tables {
			stmts = append(stmts, fmt.Sprintf("DELETE FROM %s", qualifiedRelation(dbName, tbl)))
			if restartIdentity && (preview || hasSeqTable) {
				stmts = append(stmts, fmt.Sprintf("DELETE FROM %s WHERE %s = %s",
					qualifiedRelation(dbName, "sqlite_sequence"), QuoteIdentifier("name"), quoteStringLiteral(tbl)))
			}
		}
	case "drop":
		prefix := "DROP TABLE "
		if ifExists {
			prefix = "DROP TABLE IF EXISTS "
		}
		for _, tbl := range tables {
			stmts = append(stmts, prefix+qualifiedRelation(dbName, tbl))
		}
	case "analyze":
		for _, tbl := range tables {
			stmts = append(stmts, fmt.Sprintf("ANALYZE %s", qualifiedRelation(dbName, tbl)))
		}
	case "reindex":
		for _, tbl := range tables {
			stmts = append(stmts, fmt.Sprintf("REINDEX %s", qualifiedRelation(dbName, tbl)))
		}
	case "integrity_check":
		for _, tbl := range tables {
			stmts = append(stmts, fmt.Sprintf("PRAGMA %s.integrity_check(%s)", QuoteIdentifier(dbName), QuoteIdentifier(tbl)))
		}
	case "foreign_key_check":
		for _, tbl := range tables {
			stmts = append(stmts, fmt.Sprintf("PRAGMA %s.foreign_key_check(%s)", QuoteIdentifier(dbName), QuoteIdentifier(tbl)))
		}
	default:
		return nil, fmt.Errorf("%w: unsupported batch action %q", db.ErrInvalidInput, action)
	}

	if ignoreFK && (action == "truncate" || action == "drop") {
		stmts = append(stmts, "PRAGMA foreign_keys = ON")
	}

	previewSQL := ""
	if len(previewComments) > 0 {
		previewSQL = strings.Join(previewComments, "\n") + "\n"
	}
	previewSQL += strings.Join(stmts, ";\n") + ";"

	if preview {
		return &db.DDLResult{SQL: previewSQL, Executed: false}, nil
	}

	if action == "truncate" || action == "drop" {
		sqlConn, err := c.db.Conn(ctx)
		if err != nil {
			return nil, fmt.Errorf("sqlite: acquire batch connection: %w", err)
		}
		defer sqlConn.Close()
		if ignoreFK {
			_, _ = sqlConn.ExecContext(ctx, "PRAGMA foreign_keys = OFF")
			defer func() { _, _ = sqlConn.ExecContext(context.Background(), "PRAGMA foreign_keys = ON") }()
		}
		if _, err := sqlConn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
			return nil, fmt.Errorf("sqlite: begin %s tx: %w", action, err)
		}
		committed := false
		defer func() {
			if !committed {
				_, _ = sqlConn.ExecContext(context.Background(), "ROLLBACK")
			}
		}()
		for _, s := range stmts {
			if strings.HasPrefix(s, "PRAGMA foreign_keys") {
				continue
			}
			if _, err := sqlConn.ExecContext(ctx, s); err != nil {
				// Ignore missing sqlite_sequence if user didn't have AUTOINCREMENT.
				if action == "truncate" && strings.Contains(s, "sqlite_sequence") && strings.Contains(strings.ToLower(err.Error()), "no such table") {
					continue
				}
				return nil, fmt.Errorf("sqlite: %s: %w", s, err)
			}
		}
		if _, err := sqlConn.ExecContext(ctx, "COMMIT"); err != nil {
			return nil, fmt.Errorf("sqlite: commit %s tx: %w", action, err)
		}
		committed = true
		return &db.DDLResult{SQL: previewSQL, Executed: true}, nil
	}

	var realRows [][]any
	var realCols []db.ResultColumn
	for _, s := range stmts {
		res, isRealRows, err := c.execMaintenanceQueryWithMeta(ctx, s, false)
		if err != nil {
			return nil, err
		}
		if isRealRows {
			if len(realCols) == 0 && len(res.Columns) > 0 {
				realCols = res.Columns
			}
			realRows = append(realRows, res.Rows...)
		}
	}
	if len(realRows) > 0 {
		return &db.DDLResult{
			SQL:      previewSQL,
			Executed: true,
			Columns:  realCols,
			Rows:     realRows,
		}, nil
	}
	return &db.DDLResult{
		SQL:      previewSQL,
		Executed: true,
		Columns:  []db.ResultColumn{{Name: "Status", Type: "TEXT"}},
		Rows:     [][]any{{"ok"}},
	}, nil
}

func (c *Conn) sqliteSequenceExists(ctx context.Context, dbName string) bool {
	var exists int
	q := fmt.Sprintf("SELECT 1 FROM %s WHERE type='table' AND name='sqlite_sequence'", sqliteMasterTable(dbName))
	return c.db.QueryRowContext(ctx, q).Scan(&exists) == nil
}

func (c *Conn) execMaintenanceQuery(ctx context.Context, stmt string, preview bool) (*db.DDLResult, error) {
	res, _, err := c.execMaintenanceQueryWithMeta(ctx, stmt, preview)
	return res, err
}

func (c *Conn) execMaintenanceQueryWithMeta(ctx context.Context, stmt string, preview bool) (*db.DDLResult, bool, error) {
	if preview {
		return &db.DDLResult{SQL: stmt + ";", Executed: false}, false, nil
	}
	if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(stmt)), "PRAGMA ") {
		sqlConn, err := c.db.Conn(ctx)
		if err != nil {
			return nil, false, fmt.Errorf("sqlite: acquire maintenance connection: %w", err)
		}
		defer sqlConn.Close()
		cols, rows, _, err := execSelectStatement(ctx, sqlConn, stmt, defaultQueryMaxRows)
		if err != nil {
			return nil, false, fmt.Errorf("sqlite: %s: %w", stmt, err)
		}
		if len(rows) == 0 {
			cols = []db.ResultColumn{{Name: "Status", Type: "TEXT"}}
			rows = [][]any{{"ok"}}
			return &db.DDLResult{SQL: stmt + ";", Executed: true, Columns: cols, Rows: rows}, false, nil
		}
		return &db.DDLResult{SQL: stmt + ";", Executed: true, Columns: cols, Rows: rows}, true, nil
	}

	if _, err := c.db.ExecContext(ctx, stmt); err != nil {
		return nil, false, fmt.Errorf("sqlite: %s: %w", stmt, err)
	}
	return &db.DDLResult{
		SQL:      stmt + ";",
		Executed: true,
		Columns:  []db.ResultColumn{{Name: "Status", Type: "TEXT"}},
		Rows:     [][]any{{"ok"}},
	}, false, nil
}

// DatabaseOperation executes database-wide SQLite maintenance operations.
func (c *Conn) DatabaseOperation(ctx context.Context, req db.DatabaseOperationRequest) (*db.DDLResult, error) {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return nil, err
	}
	qDB := QuoteIdentifier(dbName)
	action := strings.ToLower(strings.TrimSpace(req.Action))
	var sqlStr string
	switch action {
	case "vacuum":
		if strings.EqualFold(dbName, defaultDatabaseName) {
			sqlStr = "VACUUM"
		} else {
			sqlStr = "VACUUM " + qDB
		}
	case "analyze":
		sqlStr = "ANALYZE " + qDB
	case "reindex":
		sqlStr = "REINDEX"
	case "optimize":
		sqlStr = "PRAGMA optimize"
	case "wal_checkpoint":
		sqlStr = fmt.Sprintf("PRAGMA %s.wal_checkpoint(TRUNCATE)", qDB)
	case "integrity_check":
		sqlStr = fmt.Sprintf("PRAGMA %s.integrity_check", qDB)
	case "quick_check":
		sqlStr = fmt.Sprintf("PRAGMA %s.quick_check", qDB)
	case "foreign_key_check":
		sqlStr = fmt.Sprintf("PRAGMA %s.foreign_key_check", qDB)
	default:
		return nil, fmt.Errorf("%w: unsupported SQLite database action %q", db.ErrInvalidInput, req.Action)
	}
	return c.execMaintenanceQuery(ctx, sqlStr, req.Preview)
}
