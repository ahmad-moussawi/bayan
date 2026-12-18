package postgres

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"bayan/internal/db"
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

	p, err := c.poolForDB(ctx, req.Database)
	if err != nil {
		return nil, err
	}
	conn, err := p.Acquire(ctx)
	if err != nil {
		return nil, fmt.Errorf("postgres: acquire connection: %w", err)
	}
	defer resetPooledConn(conn)

	var pid int32
	if err := conn.QueryRow(ctx, "SELECT pg_backend_pid()").Scan(&pid); err == nil && pid > 0 && onConnID != nil {
		onConnID(uint64(pid))
	}

	if schemaName := strings.TrimSpace(req.Schema); schemaName != "" {
		validSch, err := validateIdentifier(schemaName)
		if err != nil {
			return nil, err
		}
		spSQL := fmt.Sprintf("SET search_path TO %s, public", QuoteIdentifier(validSch))
		if validSch == defaultSchema {
			spSQL = "SET search_path TO public"
		}
		if _, err := conn.Exec(ctx, spSQL); err != nil {
			return nil, fmt.Errorf("postgres: set search_path: %w", err)
		}
	}

	var runner queryExecRunner = conn
	if req.ReadOnly {
		tx, err := conn.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
		if err != nil {
			return nil, fmt.Errorf("postgres: begin read-only transaction: %w", err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		runner = tx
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
			cols, data, truncated, rowsAffected, execErr := execSelectStatement(ctx, runner, stmt, maxRows)
			res.DurationMs = time.Since(stmtStart).Milliseconds()
			if execErr != nil {
				res.Error = execErr.Error()
				results = append(results, res)
				break
			}
			res.Columns = cols
			res.Rows = data
			res.Truncated = truncated
			if len(cols) == 0 {
				res.RowsAffected = rowsAffected
			}
		} else {
			tag, execErr := runner.Exec(ctx, stmt)
			res.DurationMs = time.Since(stmtStart).Milliseconds()
			if execErr != nil {
				res.Error = execErr.Error()
				results = append(results, res)
				break
			}
			res.RowsAffected = tag.RowsAffected()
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
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return err
	}
	_, err = p.Exec(ctx, "SELECT pg_cancel_backend($1)", int32(connID))
	return err
}

type queryRunner interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

type queryExecRunner interface {
	queryRunner
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

func resetPooledConn(conn *pgxpool.Conn) {
	if conn == nil {
		return
	}
	bg := context.Background()
	if conn.Conn().PgConn().TxStatus() != 'I' {
		_, _ = conn.Exec(bg, "ROLLBACK")
	}
	if _, err := conn.Exec(bg, "DISCARD ALL"); err == nil {
		// DISCARD ALL deallocates server-side prepared statements; clear pgx's client cache too.
		_ = conn.Conn().DeallocateAll(bg)
	} else {
		_, _ = conn.Exec(bg, "RESET ALL")
	}
	conn.Release()
}

func execSelectStatement(ctx context.Context, q queryRunner, stmt string, maxRows int) ([]db.ResultColumn, [][]any, bool, int64, error) {
	rows, err := q.Query(ctx, stmt)
	if err != nil {
		return nil, nil, false, 0, err
	}
	defer rows.Close()

	cols := buildResultColumns(rows.FieldDescriptions(), rows.TypeMap())
	data := make([][]any, 0)
	truncated := false

	for rows.Next() {
		if len(data) >= maxRows {
			truncated = true
			break
		}
		rowVals, scanErr := scanRowValues(rows, cols)
		if scanErr != nil {
			return nil, nil, false, 0, scanErr
		}
		data = append(data, rowVals)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, false, 0, err
	}
	rows.Close()
	return cols, data, truncated, rows.CommandTag().RowsAffected(), nil
}

func expectsRows(stmt string) bool {
	tokens := scanUnquotedTokens(stmt)
	if len(tokens) == 0 {
		return false
	}
	switch tokens[0] {
	case "SELECT", "SHOW", "EXPLAIN", "WITH", "TABLE", "VALUES":
		return true
	case "INSERT", "UPDATE", "DELETE", "MERGE":
		for _, tok := range tokens[1:] {
			if tok == "RETURNING" {
				return true
			}
		}
		return false
	default:
		return false
	}
}

func isReadOnlyStatement(stmt string) bool {
	tokens := scanUnquotedTokens(stmt)
	if len(tokens) == 0 {
		return false
	}

	kw := tokens[0]
	switch kw {
	case "SELECT", "SHOW", "EXPLAIN", "WITH", "TABLE", "VALUES":
	default:
		return false
	}

	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		if tok == "INTO" {
			return false
		}
		if kw == "EXPLAIN" && tok == "ANALYZE" {
			for _, sub := range tokens[i+1:] {
				if isWriteKeyword(sub) {
					return false
				}
			}
		}
		if (kw == "WITH" || (kw == "EXPLAIN" && i > 0)) && isWriteKeyword(tok) {
			return false
		}
	}
	return true
}

func isWriteKeyword(tok string) bool {
	switch tok {
	case "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE", "ALTER", "DROP", "TRUNCATE",
		"COPY", "CALL", "DO", "SET", "GRANT", "REVOKE", "LOCK", "VACUUM", "REINDEX", "REFRESH":
		return true
	default:
		return false
	}
}

func scanUnquotedTokens(stmt string) []string {
	var tokens []string
	n := len(stmt)
	i := 0
	for i < n {
		ch := stmt[i]
		if unicode.IsSpace(rune(ch)) || ch == '(' || ch == ')' || ch == ',' || ch == ';' {
			i++
			continue
		}
		if ch == '-' && i+1 < n && stmt[i+1] == '-' {
			for i < n && stmt[i] != '\n' {
				i++
			}
			continue
		}
		if ch == '/' && i+1 < n && stmt[i+1] == '*' {
			depth := 1
			i += 2
			for i < n && depth > 0 {
				if i+1 < n && stmt[i] == '/' && stmt[i+1] == '*' {
					depth++
					i += 2
					continue
				}
				if i+1 < n && stmt[i] == '*' && stmt[i+1] == '/' {
					depth--
					i += 2
					continue
				}
				i++
			}
			continue
		}
		if ch == '$' {
			if tag, ok := matchDollarTag(stmt[i:]); ok {
				i += len(tag)
				end := strings.Index(stmt[i:], tag)
				if end == -1 {
					return tokens
				}
				i += end + len(tag)
				continue
			}
		}
		if (ch == 'E' || ch == 'e') && i+1 < n && stmt[i+1] == '\'' &&
			(i == 0 || !isIdentPart(stmt[i-1])) {
			i += 2
			for i < n {
				if stmt[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				if stmt[i] == '\'' {
					if i+1 < n && stmt[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if ch == '\'' || ch == '"' {
			quote := ch
			i++
			for i < n {
				if stmt[i] == quote {
					if i+1 < n && stmt[i+1] == quote {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if unicode.IsLetter(rune(ch)) || ch == '_' {
			start := i
			for i < n && (unicode.IsLetter(rune(stmt[i])) || unicode.IsDigit(rune(stmt[i])) || stmt[i] == '_') {
				i++
			}
			tokens = append(tokens, strings.ToUpper(stmt[start:i]))
			continue
		}
		i++
	}
	return tokens
}

func firstKeyword(stmt string) string {
	tokens := scanUnquotedTokens(stmt)
	if len(tokens) == 0 {
		return ""
	}
	return tokens[0]
}
