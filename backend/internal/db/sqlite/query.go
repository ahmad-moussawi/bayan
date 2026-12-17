package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"
	"unicode"

	"woodb/internal/db"
)

const (
	defaultQueryMaxRows = 1000
	hardQueryMaxRows    = 5000
)

func (c *Conn) ExecuteQuery(ctx context.Context, req db.ExecuteQueryRequest, onConnID func(uint64)) (*db.ExecuteQueryResponse, error) {
	statements := SplitStatements(req.SQL)
	if len(statements) == 0 {
		return nil, fmt.Errorf("%w: sql must not be empty", db.ErrInvalidInput)
	}

	if req.ReadOnly {
		for idx, stmt := range statements {
			if !isReadOnlyStatement(stmt) {
				return nil, fmt.Errorf("%w: statement %d is not permitted in read-only mode", db.ErrReadOnly, idx+1)
			}
		}
	}

	maxRows := req.MaxRows
	if maxRows <= 0 {
		maxRows = defaultQueryMaxRows
	}
	if maxRows > hardQueryMaxRows {
		maxRows = hardQueryMaxRows
	}

	sqlConn, err := c.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("sqlite: acquire connection: %w", err)
	}
	defer sqlConn.Close()

	if onConnID != nil {
		onConnID(1)
	}

	if req.ReadOnly && !c.cfg.ReadOnly {
		if _, err := sqlConn.ExecContext(ctx, "PRAGMA query_only = ON"); err != nil {
			return nil, fmt.Errorf("sqlite: enable query_only: %w", err)
		}
		defer func() {
			_, _ = sqlConn.ExecContext(context.Background(), "PRAGMA query_only = OFF")
		}()
	}

	batchStart := time.Now()
	results := make([]db.StatementResult, 0, len(statements))

	for idx, stmt := range statements {
		stmtStart := time.Now()
		res := db.StatementResult{
			Index:     idx,
			Statement: stmt,
		}

		if expectsRows(stmt) {
			cols, data, truncated, execErr := execSelectStatement(ctx, sqlConn, stmt, maxRows)
			res.DurationMs = time.Since(stmtStart).Milliseconds()
			if execErr != nil {
				res.Error = execErr.Error()
				results = append(results, res)
				break
			}
			res.Columns = cols
			res.Rows = data
			res.Truncated = truncated
		} else {
			execRes, execErr := sqlConn.ExecContext(ctx, stmt)
			res.DurationMs = time.Since(stmtStart).Milliseconds()
			if execErr != nil {
				res.Error = execErr.Error()
				results = append(results, res)
				break
			}
			if n, rErr := execRes.RowsAffected(); rErr == nil {
				res.RowsAffected = n
			}
		}

		results = append(results, res)
	}

	return &db.ExecuteQueryResponse{
		Results:         results,
		TotalDurationMs: time.Since(batchStart).Milliseconds(),
	}, nil
}

func (c *Conn) KillQuery(_ context.Context, _ uint64) error {
	// Query execution cancels via request context on sql.DB.
	return nil
}

func execSelectStatement(ctx context.Context, conn *sql.Conn, stmt string, maxRows int) ([]db.ResultColumn, [][]any, bool, error) {
	rows, err := conn.QueryContext(ctx, stmt)
	if err != nil {
		return nil, nil, false, err
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return nil, nil, false, err
	}

	cols := make([]db.ResultColumn, len(colTypes))
	for i, ct := range colTypes {
		dbType := strings.ToUpper(strings.TrimSpace(ct.DatabaseTypeName()))
		isBin := strings.Contains(dbType, "BLOB")
		cols[i] = db.ResultColumn{
			Name:     ct.Name(),
			Type:     dbType,
			IsBinary: isBin,
		}
	}

	data := make([][]any, 0, 32)
	truncated := false
	vals := make([]any, len(cols))
	dest := make([]any, len(cols))
	for i := range vals {
		dest[i] = &vals[i]
	}

	for rows.Next() {
		if len(data) >= maxRows {
			truncated = true
			break
		}
		if err := rows.Scan(dest...); err != nil {
			return nil, nil, false, err
		}
		row := make([]any, len(cols))
		for i, v := range vals {
			row[i] = normalizeSQLiteValue(v, cols[i])
		}
		data = append(data, row)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, false, err
	}
	return cols, data, truncated, nil
}

func expectsRows(stmt string) bool {
	cleaned := strings.TrimSpace(stripLeadingComments(stmt))
	if cleaned == "" {
		return false
	}
	upper := strings.ToUpper(cleaned)
	first := firstKeyword(upper)
	switch first {
	case "SELECT", "VALUES", "EXPLAIN":
		return true
	case "PRAGMA":
		return !strings.Contains(upper, "=")
	case "WITH":
		return true
	}
	return hasTopLevelKeyword(cleaned, "RETURNING")
}

func isReadOnlyStatement(stmt string) bool {
	cleaned := strings.TrimSpace(stripLeadingComments(stmt))
	if cleaned == "" {
		return true
	}
	upper := strings.ToUpper(cleaned)
	first := firstKeyword(upper)

	switch first {
	case "EXPLAIN":
		rest := strings.TrimSpace(cleaned[len("EXPLAIN"):])
		restUpper := strings.ToUpper(rest)
		if strings.HasPrefix(restUpper, "QUERY") {
			rest = strings.TrimSpace(rest[len("QUERY"):])
			restUpper = strings.ToUpper(rest)
			if strings.HasPrefix(restUpper, "PLAN") {
				rest = strings.TrimSpace(rest[len("PLAN"):])
			}
		}
		return !hasSQLiteWriteKeyword(rest)
	case "PRAGMA":
		return isReadOnlyPragma(cleaned)
	case "SELECT", "VALUES", "WITH":
		return !hasSQLiteWriteKeyword(cleaned)
	default:
		return false
	}
}

var readOnlyPragmaNames = map[string]bool{
	"TABLE_INFO":        true,
	"TABLE_XINFO":       true,
	"TABLE_LIST":        true,
	"INDEX_LIST":        true,
	"INDEX_INFO":        true,
	"INDEX_XINFO":       true,
	"FOREIGN_KEY_LIST":  true,
	"FOREIGN_KEY_CHECK": true,
	"INTEGRITY_CHECK":   true,
	"QUICK_CHECK":       true,
	"DATABASE_LIST":     true,
	"COMPILE_OPTIONS":   true,
	"COLLATION_LIST":  true,
	"FUNCTION_LIST":     true,
	"MODULE_LIST":       true,
	"PRAGMA_LIST":       true,
	"ENCODING":          true,
	"PAGE_COUNT":        true,
	"PAGE_SIZE":         true,
	"FREELIST_COUNT":    true,
	"JOURNAL_MODE":      true,
	"SYNCHRONOUS":       true,
	"FOREIGN_KEYS":      true,
	"CACHE_SIZE":        true,
	"TEMP_STORE":        true,
	"BUSY_TIMEOUT":      true,
	"AUTO_VACUUM":       true,
	"USER_VERSION":      true,
	"APPLICATION_ID":    true,
}

func isReadOnlyPragma(cleaned string) bool {
	rest := strings.TrimSpace(cleaned[len("PRAGMA"):])
	if strings.Contains(rest, "=") {
		return false
	}
	if dot := strings.IndexByte(rest, '.'); dot >= 0 {
		rest = strings.TrimSpace(rest[dot+1:])
	}
	paren := strings.IndexByte(rest, '(')
	name := rest
	if paren >= 0 {
		name = strings.TrimSpace(rest[:paren])
	}
	name = strings.ToUpper(strings.Trim(name, `"`))
	if paren < 0 {
		return true
	}
	return readOnlyPragmaNames[name]
}

func firstKeyword(upper string) string {
	i := 0
	for i < len(upper) && (unicode.IsLetter(rune(upper[i])) || upper[i] == '_') {
		i++
	}
	return upper[:i]
}

func hasSQLiteWriteKeyword(stmt string) bool {
	for _, kw := range []string{"INSERT", "UPDATE", "DELETE", "REPLACE", "CREATE", "DROP", "ALTER", "ATTACH", "DETACH", "VACUUM", "REINDEX", "ANALYZE", "PRAGMA"} {
		if hasTopLevelKeyword(stmt, kw) {
			return true
		}
	}
	return false
}

func hasTopLevelKeyword(stmt, keyword string) bool {
	n := len(stmt)
	kLen := len(keyword)
	inSingle := false
	inDouble := false
	inBacktick := false
	inBracket := false
	inLineComment := false
	inBlockComment := false

	for i := 0; i < n; {
		ch := stmt[i]
		if inLineComment {
			i++
			if ch == '\n' {
				inLineComment = false
			}
			continue
		}
		if inBlockComment {
			if ch == '*' && i+1 < n && stmt[i+1] == '/' {
				inBlockComment = false
				i += 2
				continue
			}
			i++
			continue
		}
		if inSingle {
			if ch == '\'' {
				if i+1 < n && stmt[i+1] == '\'' {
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
				if i+1 < n && stmt[i+1] == '"' {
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
				if i+1 < n && stmt[i+1] == '`' {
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

		if ch == '-' && i+1 < n && stmt[i+1] == '-' {
			inLineComment = true
			i += 2
			continue
		}
		if ch == '/' && i+1 < n && stmt[i+1] == '*' {
			inBlockComment = true
			i += 2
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
		}

		if isWordByte(ch) {
			start := i
			for i < n && isWordByte(stmt[i]) {
				i++
			}
			if i-start == kLen && strings.EqualFold(stmt[start:i], keyword) {
				return true
			}
			continue
		}
		i++
	}
	return false
}
