package mysql

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
	"unicode"

	"bayan/internal/db"
)

var allowedFKActions = map[string]bool{
	"":            true,
	"RESTRICT":    true,
	"CASCADE":     true,
	"SET NULL":    true,
	"NO ACTION":   true,
	"SET DEFAULT": true,
}

var allowedIndexTypes = map[string]bool{
	"":         true,
	"BTREE":    true,
	"HASH":     true,
	"FULLTEXT": true,
	"SPATIAL":  true,
}

func validateIdentifier(name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "", fmt.Errorf("%w: identifier must not be empty", db.ErrInvalidInput)
	}
	if len(trimmed) > 64 {
		return "", fmt.Errorf("%w: identifier %q exceeds 64 characters", db.ErrInvalidInput, trimmed)
	}
	if strings.ContainsRune(trimmed, 0) {
		return "", fmt.Errorf("%w: identifier contains NUL byte", db.ErrInvalidInput)
	}
	return trimmed, nil
}

func validateSafeToken(val, label string) (string, error) {
	trimmed := strings.TrimSpace(val)
	if trimmed == "" {
		return "", nil
	}
	for _, r := range trimmed {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' {
			return "", fmt.Errorf("%w: invalid %s %q", db.ErrInvalidInput, label, trimmed)
		}
	}
	return trimmed, nil
}

func validateColumnType(colType string) (string, error) {
	trimmed := strings.TrimSpace(colType)
	if trimmed == "" {
		return "", fmt.Errorf("%w: column type is required", db.ErrInvalidInput)
	}
	if strings.ContainsRune(trimmed, 0) ||
		strings.Contains(trimmed, ";") ||
		strings.Contains(trimmed, "--") ||
		strings.Contains(trimmed, "/*") ||
		strings.Contains(trimmed, "*/") {
		return "", fmt.Errorf("%w: invalid column type %q", db.ErrInvalidInput, trimmed)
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
	escaped := strings.ReplaceAll(s, `\`, `\\`)
	escaped = strings.ReplaceAll(escaped, `'`, `''`)
	return "'" + escaped + "'"
}

func formatDefaultClause(col db.ColumnSpec) (string, error) {
	if col.Default == nil {
		return "", nil
	}
	val := *col.Default
	if col.DefaultExpr {
		upper := strings.ToUpper(strings.TrimSpace(val))
		switch upper {
		case "CURRENT_TIMESTAMP", "CURRENT_TIMESTAMP()", "NULL":
			return "DEFAULT " + upper, nil
		default:
			if strings.HasPrefix(upper, "CURRENT_TIMESTAMP(") && strings.HasSuffix(upper, ")") && len(upper) <= 22 {
				return "DEFAULT " + upper, nil
			}
			return "", fmt.Errorf("%w: unsupported default expression %q", db.ErrInvalidInput, val)
		}
	}
	return "DEFAULT " + quoteStringLiteral(val), nil
}

func buildColumnDefinitionSQL(col db.ColumnSpec) (string, error) {
	name, err := validateIdentifier(col.Name)
	if err != nil {
		return "", err
	}
	colType, err := validateColumnType(col.Type)
	if err != nil {
		return "", err
	}

	var parts []string
	parts = append(parts, QuoteIdentifier(name), colType)

	if col.Nullable {
		parts = append(parts, "NULL")
	} else {
		parts = append(parts, "NOT NULL")
	}

	if defClause, err := formatDefaultClause(col); err != nil {
		return "", err
	} else if defClause != "" {
		parts = append(parts, defClause)
	}

	if col.AutoIncrement {
		parts = append(parts, "AUTO_INCREMENT")
	}

	if strings.TrimSpace(col.Comment) != "" {
		parts = append(parts, "COMMENT "+quoteStringLiteral(col.Comment))
	}

	return strings.Join(parts, " "), nil
}

func buildIndexClauseSQL(idx db.IndexSpec, forAlter bool) (string, error) {
	if len(idx.Columns) == 0 {
		return "", fmt.Errorf("%w: index must include at least one column", db.ErrInvalidInput)
	}
	quotedCols := make([]string, len(idx.Columns))
	for i, c := range idx.Columns {
		validCol, err := validateIdentifier(c)
		if err != nil {
			return "", err
		}
		quotedCols[i] = QuoteIdentifier(validCol)
	}

	idxType := strings.ToUpper(strings.TrimSpace(idx.Type))
	if !allowedIndexTypes[idxType] {
		return "", fmt.Errorf("%w: unsupported index type %q", db.ErrInvalidInput, idx.Type)
	}

	prefix := ""
	if forAlter {
		prefix = "ADD "
	}

	if idx.Primary {
		return fmt.Sprintf("%sPRIMARY KEY (%s)", prefix, strings.Join(quotedCols, ", ")), nil
	}

	kind := "INDEX"
	if idxType == "FULLTEXT" {
		kind = "FULLTEXT INDEX"
	} else if idxType == "SPATIAL" {
		kind = "SPATIAL INDEX"
	} else if idx.Unique {
		kind = "UNIQUE INDEX"
	}

	namePart := ""
	if strings.TrimSpace(idx.Name) != "" {
		validName, err := validateIdentifier(idx.Name)
		if err != nil {
			return "", err
		}
		namePart = " " + QuoteIdentifier(validName)
	}

	usingPart := ""
	if idxType == "BTREE" || idxType == "HASH" {
		usingPart = " USING " + idxType
	}

	return fmt.Sprintf("%s%s%s (%s)%s", prefix, kind, namePart, strings.Join(quotedCols, ", "), usingPart), nil
}

func buildForeignKeyClauseSQL(fk db.ForeignKeySpec, forAlter bool) (string, error) {
	col, err := validateIdentifier(fk.Column)
	if err != nil {
		return "", err
	}
	refTable, err := validateIdentifier(fk.ReferencedTable)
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

	constraintPart := ""
	if strings.TrimSpace(fk.Name) != "" {
		fkName, err := validateIdentifier(fk.Name)
		if err != nil {
			return "", err
		}
		constraintPart = "CONSTRAINT " + QuoteIdentifier(fkName) + " "
	}

	prefix := ""
	if forAlter {
		prefix = "ADD "
	}

	clause := fmt.Sprintf("%s%sFOREIGN KEY (%s) REFERENCES %s (%s)",
		prefix,
		constraintPart,
		QuoteIdentifier(col),
		QuoteIdentifier(refTable),
		QuoteIdentifier(refCol),
	)
	if onDelete != "" {
		clause += " ON DELETE " + onDelete
	}
	if onUpdate != "" {
		clause += " ON UPDATE " + onUpdate
	}
	return clause, nil
}

func buildCreateDatabaseSQL(req db.CreateDatabaseRequest) (string, error) {
	name, err := validateIdentifier(req.Name)
	if err != nil {
		return "", err
	}
	charset, err := validateSafeToken(req.Charset, "charset")
	if err != nil {
		return "", err
	}
	collation, err := validateSafeToken(req.Collation, "collation")
	if err != nil {
		return "", err
	}

	var sb strings.Builder
	sb.WriteString("CREATE DATABASE ")
	sb.WriteString(QuoteIdentifier(name))
	if charset != "" {
		sb.WriteString(" CHARACTER SET ")
		sb.WriteString(charset)
	}
	if collation != "" {
		sb.WriteString(" COLLATE ")
		sb.WriteString(collation)
	}
	return sb.String(), nil
}

func buildDropDatabaseSQL(database string) (string, error) {
	name, err := validateIdentifier(database)
	if err != nil {
		return "", err
	}
	return "DROP DATABASE " + QuoteIdentifier(name), nil
}

func buildCreateTableSQL(req db.CreateTableRequest) (string, error) {
	dbName, err := validateIdentifier(req.Database)
	if err != nil {
		return "", err
	}
	tblName, err := validateIdentifier(req.Name)
	if err != nil {
		return "", err
	}
	if len(req.Columns) == 0 {
		return "", fmt.Errorf("%w: at least one column is required", db.ErrInvalidInput)
	}

	engine, err := validateSafeToken(req.Engine, "engine")
	if err != nil {
		return "", err
	}
	charset, err := validateSafeToken(req.Charset, "charset")
	if err != nil {
		return "", err
	}
	collation, err := validateSafeToken(req.Collation, "collation")
	if err != nil {
		return "", err
	}

	var lines []string
	var pkCols []string
	for _, col := range req.Columns {
		def, err := buildColumnDefinitionSQL(col)
		if err != nil {
			return "", err
		}
		lines = append(lines, "  "+def)
		if col.PrimaryKey {
			pkCols = append(pkCols, QuoteIdentifier(strings.TrimSpace(col.Name)))
		}
	}

	hasExplicitPK := false
	for _, idx := range req.Indexes {
		if idx.Primary {
			hasExplicitPK = true
		}
	}
	if len(pkCols) > 0 && !hasExplicitPK {
		lines = append(lines, fmt.Sprintf("  PRIMARY KEY (%s)", strings.Join(pkCols, ", ")))
	}

	for _, idx := range req.Indexes {
		clause, err := buildIndexClauseSQL(idx, false)
		if err != nil {
			return "", err
		}
		lines = append(lines, "  "+clause)
	}

	for _, fk := range req.ForeignKeys {
		clause, err := buildForeignKeyClauseSQL(fk, false)
		if err != nil {
			return "", err
		}
		lines = append(lines, "  "+clause)
	}

	var opts []string
	if engine != "" {
		opts = append(opts, "ENGINE="+engine)
	}
	if charset != "" {
		opts = append(opts, "DEFAULT CHARSET="+charset)
	}
	if collation != "" {
		opts = append(opts, "COLLATE="+collation)
	}
	if strings.TrimSpace(req.Comment) != "" {
		opts = append(opts, "COMMENT="+quoteStringLiteral(req.Comment))
	}

	optStr := ""
	if len(opts) > 0 {
		optStr = " " + strings.Join(opts, " ")
	}

	return fmt.Sprintf("CREATE TABLE %s (\n%s\n)%s",
		qualifiedTable(dbName, tblName),
		strings.Join(lines, ",\n"),
		optStr,
	), nil
}

func buildAlterTableSQL(req db.AlterTableRequest) (string, error) {
	dbName, err := validateIdentifier(req.Database)
	if err != nil {
		return "", err
	}
	tblName, err := validateIdentifier(req.Table)
	if err != nil {
		return "", err
	}
	tbl := qualifiedTable(dbName, tblName)

	switch req.Action {
	case "add_column":
		if req.Column == nil {
			return "", fmt.Errorf("%w: column spec is required", db.ErrInvalidInput)
		}
		def, err := buildColumnDefinitionSQL(*req.Column)
		if err != nil {
			return "", err
		}
		afterClause := ""
		if strings.TrimSpace(req.Column.After) != "" {
			afterCol, err := validateIdentifier(req.Column.After)
			if err != nil {
				return "", err
			}
			afterClause = " AFTER " + QuoteIdentifier(afterCol)
		}
		return fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s%s", tbl, def, afterClause), nil

	case "modify_column":
		if req.Column == nil {
			return "", fmt.Errorf("%w: column spec is required", db.ErrInvalidInput)
		}
		origName, err := validateIdentifier(req.Column.Name)
		if err != nil {
			return "", err
		}
		newSpec := *req.Column
		renameTo := strings.TrimSpace(req.Column.NewName)
		if renameTo != "" && renameTo != origName {
			newSpec.Name = renameTo
			def, err := buildColumnDefinitionSQL(newSpec)
			if err != nil {
				return "", err
			}
			return fmt.Sprintf("ALTER TABLE %s CHANGE COLUMN %s %s", tbl, QuoteIdentifier(origName), def), nil
		}
		def, err := buildColumnDefinitionSQL(newSpec)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("ALTER TABLE %s MODIFY COLUMN %s", tbl, def), nil

	case "drop_column":
		colName, err := validateIdentifier(req.ColumnName)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("ALTER TABLE %s DROP COLUMN %s", tbl, QuoteIdentifier(colName)), nil

	case "add_index":
		if req.Index == nil {
			return "", fmt.Errorf("%w: index spec is required", db.ErrInvalidInput)
		}
		clause, err := buildIndexClauseSQL(*req.Index, true)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("ALTER TABLE %s %s", tbl, clause), nil

	case "drop_index":
		idxName, err := validateIdentifier(req.IndexName)
		if err != nil {
			return "", err
		}
		if strings.EqualFold(idxName, "PRIMARY") {
			return fmt.Sprintf("ALTER TABLE %s DROP PRIMARY KEY", tbl), nil
		}
		return fmt.Sprintf("ALTER TABLE %s DROP INDEX %s", tbl, QuoteIdentifier(idxName)), nil

	case "add_fk":
		if req.ForeignKey == nil {
			return "", fmt.Errorf("%w: foreignKey spec is required", db.ErrInvalidInput)
		}
		clause, err := buildForeignKeyClauseSQL(*req.ForeignKey, true)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("ALTER TABLE %s %s", tbl, clause), nil

	case "drop_fk":
		fkName, err := validateIdentifier(req.ForeignKeyName)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("ALTER TABLE %s DROP FOREIGN KEY %s", tbl, QuoteIdentifier(fkName)), nil

	default:
		return "", fmt.Errorf("%w: unsupported alter action %q", db.ErrInvalidInput, req.Action)
	}
}

func buildTableOperationSQL(req db.TableOperationRequest) (string, error) {
	dbName, err := validateIdentifier(req.Database)
	if err != nil {
		return "", err
	}
	tblName, err := validateIdentifier(req.Table)
	if err != nil {
		return "", err
	}
	tbl := qualifiedTable(dbName, tblName)

	switch req.Action {
	case "rename":
		newName, err := validateIdentifier(req.NewName)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("RENAME TABLE %s TO %s", tbl, qualifiedTable(dbName, newName)), nil
	case "truncate":
		return "TRUNCATE TABLE " + tbl, nil
	case "drop":
		return "DROP TABLE " + tbl, nil
	case "optimize":
		return "OPTIMIZE TABLE " + tbl, nil
	case "analyze":
		return "ANALYZE TABLE " + tbl, nil
	case "check":
		return "CHECK TABLE " + tbl, nil
	case "repair":
		return "REPAIR TABLE " + tbl, nil
	default:
		return "", fmt.Errorf("%w: unsupported table operation %q", db.ErrInvalidInput, req.Action)
	}
}

func buildBatchTableOperationStatements(req db.BatchTableOperationRequest) (stmts []string, preview string, isQuery bool, err error) {
	dbName, err := validateIdentifier(req.Database)
	if err != nil {
		return nil, "", false, err
	}
	if req.Cascade {
		return nil, "", false, fmt.Errorf("%w: cascade is not supported by mysql", db.ErrInvalidInput)
	}
	if req.RestartIdentity {
		return nil, "", false, fmt.Errorf("%w: restartIdentity is not supported by mysql", db.ErrInvalidInput)
	}

	seen := make(map[string]struct{}, len(req.Tables))
	qualified := make([]string, 0, len(req.Tables))
	for _, raw := range req.Tables {
		tblName, err := validateIdentifier(raw)
		if err != nil {
			return nil, "", false, err
		}
		if _, exists := seen[tblName]; exists {
			continue
		}
		seen[tblName] = struct{}{}
		qualified = append(qualified, qualifiedTable(dbName, tblName))
	}
	if len(qualified) == 0 {
		return nil, "", false, fmt.Errorf("%w: at least one table is required", db.ErrInvalidInput)
	}

	action := strings.ToLower(strings.TrimSpace(req.Action))
	switch action {
	case "truncate":
		for _, tbl := range qualified {
			stmts = append(stmts, "TRUNCATE TABLE "+tbl)
		}
	case "drop":
		prefix := "DROP TABLE "
		if req.IfExists {
			prefix = "DROP TABLE IF EXISTS "
		}
		stmts = []string{prefix + strings.Join(qualified, ", ")}
	case "optimize":
		stmts = []string{"OPTIMIZE TABLE " + strings.Join(qualified, ", ")}
		isQuery = true
	case "analyze":
		stmts = []string{"ANALYZE TABLE " + strings.Join(qualified, ", ")}
		isQuery = true
	case "check":
		stmts = []string{"CHECK TABLE " + strings.Join(qualified, ", ")}
		isQuery = true
	case "repair":
		stmts = []string{"REPAIR TABLE " + strings.Join(qualified, ", ")}
		isQuery = true
	default:
		return nil, "", false, fmt.Errorf("%w: unsupported batch table operation %q", db.ErrInvalidInput, req.Action)
	}

	var previewLines []string
	if req.IgnoreForeignKeys && !isQuery {
		previewLines = append(previewLines, "SET FOREIGN_KEY_CHECKS = 0;")
	}
	for _, stmt := range stmts {
		previewLines = append(previewLines, stmt+";")
	}
	if req.IgnoreForeignKeys && !isQuery {
		previewLines = append(previewLines, "SET FOREIGN_KEY_CHECKS = 1;")
	}
	return stmts, strings.Join(previewLines, "\n"), isQuery, nil
}

func (c *Conn) ListCharsets(ctx context.Context) ([]db.CharsetInfo, error) {
	const csQ = `SELECT CHARACTER_SET_NAME, DEFAULT_COLLATE_NAME, COALESCE(DESCRIPTION, '')
		FROM INFORMATION_SCHEMA.CHARACTER_SETS
		ORDER BY CHARACTER_SET_NAME`
	rows, err := c.db.QueryContext(ctx, csQ)
	if err != nil {
		return nil, fmt.Errorf("mysql: list charsets: %w", err)
	}
	defer rows.Close()

	byName := make(map[string]*db.CharsetInfo)
	var order []string
	for rows.Next() {
		var cs db.CharsetInfo
		if err := rows.Scan(&cs.Charset, &cs.DefaultCollation, &cs.Description); err != nil {
			return nil, fmt.Errorf("mysql: scan charset: %w", err)
		}
		cs.Collations = []string{}
		byName[cs.Charset] = &cs
		order = append(order, cs.Charset)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate charsets: %w", err)
	}

	const colQ = `SELECT CHARACTER_SET_NAME, COLLATION_NAME
		FROM INFORMATION_SCHEMA.COLLATIONS
		ORDER BY CHARACTER_SET_NAME, COLLATION_NAME`
	colRows, err := c.db.QueryContext(ctx, colQ)
	if err != nil {
		return nil, fmt.Errorf("mysql: list collations: %w", err)
	}
	defer colRows.Close()

	for colRows.Next() {
		var csName, colName string
		if err := colRows.Scan(&csName, &colName); err != nil {
			return nil, fmt.Errorf("mysql: scan collation: %w", err)
		}
		if entry, ok := byName[csName]; ok {
			entry.Collations = append(entry.Collations, colName)
		}
	}
	if err := colRows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate collations: %w", err)
	}

	out := make([]db.CharsetInfo, 0, len(order))
	for _, name := range order {
		out = append(out, *byName[name])
	}
	return out, nil
}

func (c *Conn) CreateDatabase(ctx context.Context, req db.CreateDatabaseRequest) (*db.DDLResult, error) {
	sqlStr, err := buildCreateDatabaseSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: create database: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) DropDatabase(ctx context.Context, database string, preview bool) (*db.DDLResult, error) {
	sqlStr, err := buildDropDatabaseSQL(database)
	if err != nil {
		return nil, err
	}
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: drop database: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) CreateTable(ctx context.Context, req db.CreateTableRequest) (*db.DDLResult, error) {
	sqlStr, err := buildCreateTableSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: create table: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) AlterTable(ctx context.Context, req db.AlterTableRequest) (*db.DDLResult, error) {
	sqlStr, err := buildAlterTableSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: alter table: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) TableOperation(ctx context.Context, req db.TableOperationRequest) (*db.DDLResult, error) {
	sqlStr, err := buildTableOperationSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}

	if req.Action == "optimize" || req.Action == "analyze" || req.Action == "check" || req.Action == "repair" {
		return c.execMaintenanceQuery(ctx, req.Action, sqlStr)
	}

	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: %s table: %w", req.Action, err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) BatchTableOperation(ctx context.Context, req db.BatchTableOperationRequest) (*db.DDLResult, error) {
	stmts, previewSQL, isQuery, err := buildBatchTableOperationStatements(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: previewSQL, Executed: false}, nil
	}

	if isQuery {
		res, err := c.execMaintenanceQuery(ctx, req.Action, stmts[0])
		if err != nil {
			return nil, err
		}
		res.SQL = previewSQL
		return res, nil
	}

	if req.IgnoreForeignKeys {
		pinned, err := c.db.Conn(ctx)
		if err != nil {
			return nil, fmt.Errorf("mysql: acquire connection for batch %s: %w", req.Action, err)
		}
		defer func() {
			resetCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = pinned.ExecContext(resetCtx, "SET FOREIGN_KEY_CHECKS = 1")
			_ = pinned.Close()
		}()

		if _, err := pinned.ExecContext(ctx, "SET FOREIGN_KEY_CHECKS = 0"); err != nil {
			return nil, fmt.Errorf("mysql: disable foreign key checks: %w", err)
		}
		for _, stmt := range stmts {
			if _, err := pinned.ExecContext(ctx, stmt); err != nil {
				return nil, fmt.Errorf("mysql: %s: %w", stmt, err)
			}
		}
		return &db.DDLResult{SQL: previewSQL, Executed: true}, nil
	}

	for _, stmt := range stmts {
		if _, err := c.db.ExecContext(ctx, stmt); err != nil {
			return nil, fmt.Errorf("mysql: %s: %w", stmt, err)
		}
	}
	return &db.DDLResult{SQL: previewSQL, Executed: true}, nil
}

func (c *Conn) execMaintenanceQuery(ctx context.Context, action, sqlStr string) (*db.DDLResult, error) {
	rows, err := c.db.QueryContext(ctx, sqlStr)
	if err != nil {
		return nil, fmt.Errorf("mysql: %s table: %w", action, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, fmt.Errorf("mysql: column types: %w", err)
	}
	cols := buildResultColumns(colTypes)
	var data [][]any
	for rows.Next() {
		vals, scanErr := scanRowValues(rows, cols)
		if scanErr != nil {
			return nil, fmt.Errorf("mysql: scan operation row: %w", scanErr)
		}
		data = append(data, vals)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate operation rows: %w", err)
	}
	return &db.DDLResult{
		SQL:      sqlStr,
		Executed: true,
		Columns:  cols,
		Rows:     data,
	}, nil
}

func (c *Conn) ShowCreateTable(ctx context.Context, database, table string) (string, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return "", err
	}
	tblName, err := validateIdentifier(table)
	if err != nil {
		return "", err
	}
	return showCreateTableWithDB(ctx, c.db, dbName, tblName)
}

func showCreateTableWithDB(ctx context.Context, dbHandle *sql.DB, dbName, tblName string) (string, error) {
	rows, err := dbHandle.QueryContext(ctx, "SHOW CREATE TABLE "+qualifiedTable(dbName, tblName))
	if err != nil {
		return "", fmt.Errorf("mysql: show create table: %w", err)
	}
	defer rows.Close()

	cols, err := rows.Columns()
	if err != nil {
		return "", err
	}
	if !rows.Next() {
		return "", sql.ErrNoRows
	}
	vals := make([]sql.NullString, len(cols))
	ptrs := make([]any, len(cols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return "", fmt.Errorf("mysql: scan show create table: %w", err)
	}
	for i, name := range cols {
		if strings.HasPrefix(strings.ToLower(name), "create ") {
			return vals[i].String, nil
		}
	}
	if len(vals) >= 2 {
		return vals[1].String, nil
	}
	return "", fmt.Errorf("mysql: unexpected SHOW CREATE TABLE output")
}
