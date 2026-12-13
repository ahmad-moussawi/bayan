package mysql

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"woodb/internal/db"
)

func validateExplainableStatement(sqlText string) (string, error) {
	stmts := SplitStatements(sqlText)
	if len(stmts) == 0 {
		return "", fmt.Errorf("%w: sql must not be empty", db.ErrInvalidInput)
	}
	stmt := stmts[0]
	kw := firstKeyword(stmt)
	switch kw {
	case "SELECT", "WITH", "TABLE", "DELETE", "INSERT", "REPLACE", "UPDATE":
		return stmt, nil
	default:
		return "", fmt.Errorf("%w: EXPLAIN does not support %q statements", db.ErrInvalidInput, kw)
	}
}

func (c *Conn) ExplainQuery(ctx context.Context, database, sqlText string) (*db.ExplainResult, error) {
	stmt, err := validateExplainableStatement(sqlText)
	if err != nil {
		return nil, err
	}

	pinned, err := c.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("mysql: acquire connection for explain: %w", err)
	}
	defer pinned.Close()

	if dbName := strings.TrimSpace(database); dbName != "" {
		if _, err := pinned.ExecContext(ctx, "USE "+QuoteIdentifier(dbName)); err != nil {
			return nil, fmt.Errorf("mysql: select database %q: %w", dbName, err)
		}
	}

	cols, rows, _, err := execSelectStatement(ctx, pinned, "EXPLAIN "+stmt, 200)
	if err != nil {
		return nil, fmt.Errorf("mysql: explain query: %w", err)
	}

	var rawJSON string
	var jsonBuf string
	if scanErr := pinned.QueryRowContext(ctx, "EXPLAIN FORMAT=JSON "+stmt).Scan(&jsonBuf); scanErr == nil {
		var pretty any
		if json.Unmarshal([]byte(jsonBuf), &pretty) == nil {
			if formatted, err := json.MarshalIndent(pretty, "", "  "); err == nil {
				rawJSON = string(formatted)
			}
		}
		if rawJSON == "" {
			rawJSON = jsonBuf
		}
	}

	return &db.ExplainResult{
		SQL:     stmt,
		Columns: cols,
		Rows:    rows,
		RawJSON: rawJSON,
	}, nil
}

func (c *Conn) GlobalSearch(ctx context.Context, query string, limit int) ([]db.SearchResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []db.SearchResult{}, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}

	likePattern := "%" + escapeLike(q) + "%"
	results := make([]db.SearchResult, 0, limit)

	// 1. Databases
	const dbQ = `SELECT SCHEMA_NAME
		FROM INFORMATION_SCHEMA.SCHEMATA
		WHERE SCHEMA_NAME LIKE ? ESCAPE '!'
		ORDER BY SCHEMA_NAME
		LIMIT ?`
	if rows, err := c.db.QueryContext(ctx, dbQ, likePattern, limit); err == nil {
		for rows.Next() && len(results) < limit {
			var name string
			if rows.Scan(&name) == nil {
				results = append(results, db.SearchResult{
					Kind:     "database",
					Database: name,
					Name:     name,
				})
			}
		}
		_ = rows.Close()
	}

	if len(results) >= limit {
		return results, nil
	}

	// 2. Tables and Views (exclude built-in system schemas)
	const tblQ = `SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, COALESCE(ENGINE, '')
		FROM INFORMATION_SCHEMA.TABLES
		WHERE TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
		  AND TABLE_NAME LIKE ? ESCAPE '!'
		ORDER BY TABLE_SCHEMA, TABLE_NAME
		LIMIT ?`
	if rows, err := c.db.QueryContext(ctx, tblQ, likePattern, limit-len(results)); err == nil {
		for rows.Next() && len(results) < limit {
			var schemaName, tblName, tblType, engine string
			if rows.Scan(&schemaName, &tblName, &tblType, &engine) == nil {
				kind := "table"
				if strings.EqualFold(tblType, "VIEW") {
					kind = "view"
				}
				results = append(results, db.SearchResult{
					Kind:     kind,
					Database: schemaName,
					Table:    tblName,
					Name:     tblName,
					Detail:   engine,
				})
			}
		}
		_ = rows.Close()
	}

	if len(results) >= limit {
		return results, nil
	}

	// 3. Columns
	const colQ = `SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
		FROM INFORMATION_SCHEMA.COLUMNS
		WHERE TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
		  AND COLUMN_NAME LIKE ? ESCAPE '!'
		ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
		LIMIT ?`
	if rows, err := c.db.QueryContext(ctx, colQ, likePattern, limit-len(results)); err == nil {
		for rows.Next() && len(results) < limit {
			var schemaName, tblName, colName, colType string
			if rows.Scan(&schemaName, &tblName, &colName, &colType) == nil {
				results = append(results, db.SearchResult{
					Kind:     "column",
					Database: schemaName,
					Table:    tblName,
					Name:     colName,
					Detail:   colType,
				})
			}
		}
		_ = rows.Close()
	}

	if len(results) >= limit {
		return results, nil
	}

	// 4. Routines
	const routineQ = `SELECT ROUTINE_SCHEMA, ROUTINE_NAME, LOWER(ROUTINE_TYPE)
		FROM INFORMATION_SCHEMA.ROUTINES
		WHERE ROUTINE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
		  AND ROUTINE_NAME LIKE ? ESCAPE '!'
		ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME
		LIMIT ?`
	if rows, err := c.db.QueryContext(ctx, routineQ, likePattern, limit-len(results)); err == nil {
		for rows.Next() && len(results) < limit {
			var schemaName, rName, rType string
			if rows.Scan(&schemaName, &rName, &rType) == nil {
				results = append(results, db.SearchResult{
					Kind:     "routine",
					Database: schemaName,
					Name:     rName,
					Detail:   rType,
				})
			}
		}
		_ = rows.Close()
	}

	return results, nil
}

func escapeLike(s string) string {
	r := strings.NewReplacer("!", "!!", "%", "!%", "_", "!_")
	return r.Replace(s)
}
