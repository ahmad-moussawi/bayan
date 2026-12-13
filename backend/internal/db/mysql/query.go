package mysql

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

	maxRows := req.MaxRows
	if maxRows <= 0 {
		maxRows = defaultQueryMaxRows
	}
	if maxRows > hardQueryMaxRows {
		maxRows = hardQueryMaxRows
	}

	pinned, err := c.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("mysql: acquire connection: %w", err)
	}
	defer func() {
		if req.ReadOnly {
			// Ensure pooled connection does not retain read-only transaction mode.
			_, _ = pinned.ExecContext(context.Background(), "SET SESSION TRANSACTION READ WRITE")
		}
		_ = pinned.Close()
	}()

	var connID uint64
	if err := pinned.QueryRowContext(ctx, "SELECT CONNECTION_ID()").Scan(&connID); err == nil && onConnID != nil {
		onConnID(connID)
	}

	if dbName := strings.TrimSpace(req.Database); dbName != "" {
		if _, err := pinned.ExecContext(ctx, "USE "+QuoteIdentifier(dbName)); err != nil {
			return nil, fmt.Errorf("mysql: select database %q: %w", dbName, err)
		}
	}

	if req.ReadOnly {
		if _, err := pinned.ExecContext(ctx, "SET SESSION TRANSACTION READ ONLY"); err != nil {
			return nil, fmt.Errorf("mysql: enable session read-only: %w", err)
		}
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
			cols, data, truncated, execErr := execSelectStatement(ctx, pinned, stmt, maxRows)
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
			execRes, execErr := pinned.ExecContext(ctx, stmt)
			res.DurationMs = time.Since(stmtStart).Milliseconds()
			if execErr != nil {
				res.Error = execErr.Error()
				results = append(results, res)
				break
			}
			affected, _ := execRes.RowsAffected()
			res.RowsAffected = affected
		}

		results = append(results, res)
	}

	return &db.ExecuteQueryResponse{
		Results:         results,
		TotalDurationMs: time.Since(batchStart).Milliseconds(),
	}, nil
}

func (c *Conn) KillQuery(ctx context.Context, connID uint64) error {
	if connID == 0 {
		return nil
	}
	_, err := c.db.ExecContext(ctx, fmt.Sprintf("KILL QUERY %d", connID))
	return err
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
	cols := buildResultColumns(colTypes)
	data := make([][]any, 0)
	truncated := false

	for rows.Next() {
		if len(data) >= maxRows {
			truncated = true
			break
		}
		rowVals, scanErr := scanRowValues(rows, cols)
		if scanErr != nil {
			return nil, nil, false, scanErr
		}
		data = append(data, rowVals)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, false, err
	}
	return cols, data, truncated, nil
}

func expectsRows(stmt string) bool {
	kw := firstKeyword(stmt)
	switch kw {
	case "SELECT", "SHOW", "DESCRIBE", "DESC", "EXPLAIN", "WITH", "TABLE", "VALUES", "CHECK", "ANALYZE", "OPTIMIZE", "REPAIR":
		return true
	default:
		return false
	}
}

func firstKeyword(stmt string) string {
	s := stmt
	i := 0
	n := len(s)
	for i < n {
		for i < n && (unicode.IsSpace(rune(s[i])) || s[i] == '(') {
			i++
		}
		if i < n && s[i] == '#' {
			for i < n && s[i] != '\n' {
				i++
			}
			continue
		}
		if i+1 < n && s[i] == '-' && s[i+1] == '-' && (i+2 == n || unicode.IsSpace(rune(s[i+2]))) {
			for i < n && s[i] != '\n' {
				i++
			}
			continue
		}
		if i+1 < n && s[i] == '/' && s[i+1] == '*' {
			end := strings.Index(s[i+2:], "*/")
			if end == -1 {
				return ""
			}
			i += 2 + end + 2
			continue
		}
		break
	}
	start := i
	for i < n && (unicode.IsLetter(rune(s[i])) || s[i] == '_') {
		i++
	}
	return strings.ToUpper(s[start:i])
}
