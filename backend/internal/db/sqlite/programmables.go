package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"strings"

	"woodb/internal/db"
)

var (
	reTriggerTiming = regexp.MustCompile(`(?i)\b(BEFORE|AFTER|INSTEAD\s+OF)\b`)
	reTriggerEvent  = regexp.MustCompile(`(?i)\b(INSERT|UPDATE|DELETE)\b`)
)

func (c *Conn) ListProgrammables(ctx context.Context, database string) (*db.DatabaseProgrammables, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return nil, err
	}

	out := &db.DatabaseProgrammables{
		Database: dbName,
		Views:    []db.ProgrammableSummary{},
		Triggers: []db.ProgrammableSummary{},
		Routines: []db.ProgrammableSummary{},
		Events:   []db.ProgrammableSummary{},
	}

	master := sqliteMasterTable(dbName)
	q := fmt.Sprintf(`SELECT type, name, tbl_name, COALESCE(sql, '')
		FROM %s
		WHERE type IN ('view', 'trigger')
		ORDER BY type, name`, master)

	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("sqlite: list programmables in %s: %w", dbName, err)
	}
	defer rows.Close()

	for rows.Next() {
		var kind, name, tblName, sqlText string
		if err := rows.Scan(&kind, &name, &tblName, &sqlText); err != nil {
			return nil, fmt.Errorf("sqlite: scan programmable: %w", err)
		}
		if kind == "view" {
			out.Views = append(out.Views, db.ProgrammableSummary{
				Name:   name,
				Kind:   "view",
				Status: "VALID",
			})
		} else {
			timing := ""
			if m := reTriggerTiming.FindString(sqlText); m != "" {
				timing = strings.ToUpper(strings.Join(strings.Fields(m), " "))
			}
			event := ""
			if matches := reTriggerEvent.FindAllString(sqlText, 1); len(matches) > 0 {
				event = strings.ToUpper(matches[0])
			}
			out.Triggers = append(out.Triggers, db.ProgrammableSummary{
				Name:   name,
				Kind:   "trigger",
				Table:  tblName,
				Timing: timing,
				Event:  event,
			})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("sqlite: list programmables: %w", err)
	}
	return out, nil
}

func (c *Conn) ShowCreateProgrammable(ctx context.Context, database, kind, name string) (string, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return "", err
	}
	objName, err := validateIdentifier(name)
	if err != nil {
		return "", err
	}
	normKind := strings.ToLower(strings.TrimSpace(kind))
	if normKind != "view" && normKind != "trigger" {
		return "", fmt.Errorf("%w: SQLite does not support programmable kind %q", db.ErrInvalidInput, kind)
	}

	var ddl string
	q := fmt.Sprintf("SELECT COALESCE(sql, '') FROM %s WHERE type = ? AND name = ?", sqliteMasterTable(dbName))
	if err := c.db.QueryRowContext(ctx, q, normKind, objName).Scan(&ddl); err != nil {
		if err == sql.ErrNoRows {
			return "", fmt.Errorf("%w: %s %s.%s not found", db.ErrInvalidInput, normKind, dbName, objName)
		}
		return "", fmt.Errorf("sqlite: show %s %s.%s: %w", normKind, dbName, objName, err)
	}
	return strings.TrimRight(ddl, "; \r\n\t") + ";", nil
}

func (c *Conn) DropProgrammable(ctx context.Context, database, kind, name string, preview bool) (*db.DDLResult, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return nil, err
	}
	objName, err := validateIdentifier(name)
	if err != nil {
		return nil, err
	}

	var sqlStr string
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "view":
		sqlStr = fmt.Sprintf("DROP VIEW %s", qualifiedRelation(dbName, objName))
	case "trigger":
		sqlStr = fmt.Sprintf("DROP TRIGGER %s", qualifiedRelation(dbName, objName))
	default:
		return nil, fmt.Errorf("%w: SQLite does not support programmable kind %q", db.ErrInvalidInput, kind)
	}

	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("sqlite: %s: %w", sqlStr, err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}
