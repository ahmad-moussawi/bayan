package sqlite

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"woodb/internal/db"
)

func (c *Conn) ExplainQuery(ctx context.Context, _ string, sqlText string) (*db.ExplainResult, error) {
	stmts := SplitStatements(sqlText)
	if len(stmts) == 0 {
		return nil, fmt.Errorf("%w: sql statement is required for EXPLAIN", db.ErrInvalidInput)
	}
	target := stripLeadingComments(stmts[0])
	if !isReadOnlyStatement(target) {
		return nil, fmt.Errorf("%w: EXPLAIN is only permitted on read-only SELECT/WITH/VALUES statements", db.ErrInvalidInput)
	}

	planStmt := "EXPLAIN QUERY PLAN " + target
	sqlConn, err := c.db.Conn(ctx)
	if err != nil {
		return nil, fmt.Errorf("sqlite: acquire connection for explain: %w", err)
	}
	defer sqlConn.Close()

	cols, rows, _, err := execSelectStatement(ctx, sqlConn, planStmt, 500)
	if err != nil {
		return nil, fmt.Errorf("sqlite: explain query plan: %w", err)
	}

	type eqpNode struct {
		ID     any    `json:"id"`
		Parent any    `json:"parent"`
		Detail string `json:"detail"`
	}
	var nodes []eqpNode
	for _, r := range rows {
		if len(r) >= 4 {
			nodes = append(nodes, eqpNode{
				ID:     r[0],
				Parent: r[1],
				Detail: fmt.Sprint(r[3]),
			})
		}
	}
	rawJSON := ""
	if b, mErr := json.MarshalIndent(map[string]any{"queryPlan": nodes}, "", "  "); mErr == nil {
		rawJSON = string(b)
	}

	return &db.ExplainResult{
		SQL:     planStmt,
		Columns: cols,
		Rows:    rows,
		RawJSON: rawJSON,
	}, nil
}

func (c *Conn) GlobalSearch(ctx context.Context, query string, databases []string, limit int) ([]db.SearchResult, error) {
	needle := strings.TrimSpace(query)
	if needle == "" {
		return []db.SearchResult{}, nil
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}

	if len(databases) == 0 {
		dbs, err := c.ListDatabases(ctx)
		if err != nil {
			return nil, err
		}
		for _, d := range dbs {
			databases = append(databases, d.Name)
		}
	}

	likePattern := "%" + escapeLikePattern(needle) + "%"
	lowerNeedle := strings.ToLower(needle)
	var results []db.SearchResult

	for _, rawDB := range databases {
		dbName, err := resolveDBName(rawDB)
		if err != nil {
			continue
		}
		if strings.Contains(strings.ToLower(dbName), lowerNeedle) {
			results = append(results, db.SearchResult{
				Kind:     "database",
				Database: dbName,
				Name:     dbName,
			})
			if len(results) >= limit {
				return results, nil
			}
		}

		q := fmt.Sprintf(`SELECT type, name, COALESCE(tbl_name, '')
			FROM %s
			WHERE type IN ('table', 'view', 'trigger')
			  AND name NOT LIKE 'sqlite_%%'
			  AND name LIKE ? ESCAPE '!'
			ORDER BY type, name
			LIMIT ?`, sqliteMasterTable(dbName))
		rows, qErr := c.db.QueryContext(ctx, q, likePattern, limit-len(results))
		if qErr != nil {
			return nil, fmt.Errorf("sqlite: search %s: %w", dbName, qErr)
		}
		for rows.Next() && len(results) < limit {
			var tp, name, tbl string
			if err := rows.Scan(&tp, &name, &tbl); err != nil {
				rows.Close()
				return nil, fmt.Errorf("sqlite: scan search result: %w", err)
			}
			res := db.SearchResult{
				Kind:     tp,
				Database: dbName,
				Name:     name,
			}
			if tp == "table" || tp == "trigger" {
				res.Table = tbl
			}
			if tp == "trigger" && tbl != "" {
				res.Detail = "on " + tbl
			}
			results = append(results, res)
		}
		if rErr := rows.Err(); rErr != nil {
			rows.Close()
			return nil, fmt.Errorf("sqlite: search %s: %w", dbName, rErr)
		}
		rows.Close()

		if len(results) >= limit {
			break
		}
	}

	if results == nil {
		results = []db.SearchResult{}
	}
	return results, nil
}
