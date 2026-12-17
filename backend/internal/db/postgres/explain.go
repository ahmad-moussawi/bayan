package postgres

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
	case "SELECT", "WITH", "TABLE", "VALUES", "DELETE", "INSERT", "UPDATE", "MERGE":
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

	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return nil, err
	}
	conn, err := p.Acquire(ctx)
	if err != nil {
		return nil, fmt.Errorf("postgres: acquire connection for explain: %w", err)
	}
	defer func() {
		if db.SchemaFromContext(ctx) != "" {
			_, _ = conn.Exec(context.Background(), "RESET search_path")
		}
		conn.Release()
	}()

	if schemaName := strings.TrimSpace(db.SchemaFromContext(ctx)); schemaName != "" {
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

	cols, rows, _, _, err := execSelectStatement(ctx, conn, "EXPLAIN (FORMAT TEXT) "+stmt, 400)
	if err != nil {
		return nil, fmt.Errorf("postgres: explain query: %w", err)
	}

	var rawJSON string
	var jsonBytes []byte
	if scanErr := conn.QueryRow(ctx, "EXPLAIN (FORMAT JSON) "+stmt).Scan(&jsonBytes); scanErr == nil {
		var pretty any
		if json.Unmarshal(jsonBytes, &pretty) == nil {
			if formatted, fmtErr := json.MarshalIndent(pretty, "", "  "); fmtErr == nil {
				rawJSON = string(formatted)
			}
		}
		if rawJSON == "" {
			rawJSON = string(jsonBytes)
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

func escapeLike(s string) string {
	return likeLiteralReplacer.Replace(s)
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

	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	// 1. Databases
	const dbQ = `SELECT datname
		FROM pg_database
		WHERE NOT datistemplate AND datname ILIKE $1 ESCAPE '!'
		ORDER BY datname
		LIMIT $2`
	rows, qErr := p.Query(ctx, dbQ, likePattern, limit)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: search databases: %w", qErr)
	}
	for rows.Next() && len(results) < limit {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			return nil, fmt.Errorf("postgres: scan searched database: %w", err)
		}
		results = append(results, db.SearchResult{
			Kind:     "database",
			Database: name,
			Name:     name,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("postgres: search databases: %w", err)
	}
	rows.Close()

	openedDBs := normalizeSearchDatabases(databases)
	for _, dbName := range openedDBs {
		if len(results) >= limit {
			break
		}
		dbPool, pErr := c.poolForDB(ctx, dbName)
		if pErr != nil {
			return nil, fmt.Errorf("postgres: open search pool %s: %w", dbName, pErr)
		}

		// 2. Tables, Views, Materialized Views
		const relQ = `SELECT n.nspname, c.relname, c.relkind::text
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
			  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
			  AND n.nspname NOT LIKE 'pg_toast%'
			  AND n.nspname NOT LIKE 'pg_temp_%'
			  AND c.relname ILIKE $1 ESCAPE '!'
			ORDER BY n.nspname, c.relname
			LIMIT $2`
		relRows, qErr := dbPool.Query(ctx, relQ, likePattern, limit-len(results))
		if qErr != nil {
			return nil, fmt.Errorf("postgres: search relations in %s: %w", dbName, qErr)
		}
		for relRows.Next() && len(results) < limit {
			var schName, relName, relKind string
			if err := relRows.Scan(&schName, &relName, &relKind); err != nil {
				relRows.Close()
				return nil, fmt.Errorf("postgres: scan searched relation in %s: %w", dbName, err)
			}
			kind := "table"
			switch relKind {
			case "v":
				kind = "view"
			case "m":
				kind = "materialized_view"
			}
			results = append(results, db.SearchResult{
				Kind:     kind,
				Database: dbName,
				Schema:   schName,
				Table:    relName,
				Name:     relName,
				Detail:   schName,
			})
		}
		if err := relRows.Err(); err != nil {
			relRows.Close()
			return nil, fmt.Errorf("postgres: search relations in %s: %w", dbName, err)
		}
		relRows.Close()

		if len(results) >= limit {
			break
		}

		// 3. Functions & Procedures
		const procQ = `SELECT n.nspname, pr.proname, pg_get_function_identity_arguments(pr.oid), pr.prokind::text
			FROM pg_proc pr
			JOIN pg_namespace n ON n.oid = pr.pronamespace
			WHERE pr.prokind IN ('f', 'p')
			  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
			  AND n.nspname NOT LIKE 'pg_toast%'
			  AND n.nspname NOT LIKE 'pg_temp_%'
			  AND pr.proname ILIKE $1 ESCAPE '!'
			ORDER BY n.nspname, pr.proname
			LIMIT $2`
		procRows, qErr := dbPool.Query(ctx, procQ, likePattern, limit-len(results))
		if qErr != nil {
			return nil, fmt.Errorf("postgres: search routines in %s: %w", dbName, qErr)
		}
		for procRows.Next() && len(results) < limit {
			var schName, rName, args, proKind string
			if err := procRows.Scan(&schName, &rName, &args, &proKind); err != nil {
				procRows.Close()
				return nil, fmt.Errorf("postgres: scan searched routine in %s: %w", dbName, err)
			}
			rType := "function"
			if proKind == "p" {
				rType = "procedure"
			}
			results = append(results, db.SearchResult{
				Kind:     "routine",
				Database: dbName,
				Schema:   schName,
				Name:     formatRoutineSignatureName(rName, args),
				Detail:   schName + " · " + rType,
			})
		}
		if err := procRows.Err(); err != nil {
			procRows.Close()
			return nil, fmt.Errorf("postgres: search routines in %s: %w", dbName, err)
		}
		procRows.Close()
	}

	return results, nil
}
