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

func normalizeSearchDatabases(dbs []string) []string {
	out := make([]string, 0, len(dbs))
	seen := make(map[string]struct{}, len(dbs))
	for _, dbName := range dbs {
		trimmed := strings.TrimSpace(dbName)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func buildSearchInPlaceholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.Repeat("?,", n-1) + "?"
}

func (c *Conn) GlobalSearch(ctx context.Context, query string, databases []string, limit int) ([]db.SearchResult, error) {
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

	openedDBs := normalizeSearchDatabases(databases)
	if len(openedDBs) == 0 || len(results) >= limit {
		return results, nil
	}

	inPlaceholders := buildSearchInPlaceholders(len(openedDBs))

	// 2. Tables and Views inside opened databases only
	tblQ := fmt.Sprintf(`SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, COALESCE(ENGINE, '')
		FROM INFORMATION_SCHEMA.TABLES
		WHERE TABLE_SCHEMA IN (%s)
		  AND TABLE_NAME LIKE ? ESCAPE '!'
		ORDER BY TABLE_SCHEMA, TABLE_NAME
		LIMIT ?`, inPlaceholders)
	tblArgs := make([]any, 0, len(openedDBs)+2)
	for _, dbName := range openedDBs {
		tblArgs = append(tblArgs, dbName)
	}
	tblArgs = append(tblArgs, likePattern, limit-len(results))
	if rows, err := c.db.QueryContext(ctx, tblQ, tblArgs...); err == nil {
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

	// 3. Routines inside opened databases only (columns are intentionally excluded)
	routineQ := fmt.Sprintf(`SELECT ROUTINE_SCHEMA, ROUTINE_NAME, LOWER(ROUTINE_TYPE)
		FROM INFORMATION_SCHEMA.ROUTINES
		WHERE ROUTINE_SCHEMA IN (%s)
		  AND ROUTINE_NAME LIKE ? ESCAPE '!'
		ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME
		LIMIT ?`, inPlaceholders)
	routineArgs := make([]any, 0, len(openedDBs)+2)
	for _, dbName := range openedDBs {
		routineArgs = append(routineArgs, dbName)
	}
	routineArgs = append(routineArgs, likePattern, limit-len(results))
	if rows, err := c.db.QueryContext(ctx, routineQ, routineArgs...); err == nil {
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
