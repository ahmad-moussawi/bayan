package mysql

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"woodb/internal/db"
)

func buildDropProgrammableSQL(database, kind, name string) (string, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return "", err
	}
	objName, err := validateIdentifier(name)
	if err != nil {
		return "", err
	}

	var kw string
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "view":
		kw = "VIEW"
	case "trigger":
		kw = "TRIGGER"
	case "procedure":
		kw = "PROCEDURE"
	case "function":
		kw = "FUNCTION"
	case "event":
		kw = "EVENT"
	default:
		return "", fmt.Errorf("%w: unsupported programmable kind %q", db.ErrInvalidInput, kind)
	}
	return fmt.Sprintf("DROP %s %s", kw, qualifiedTable(dbName, objName)), nil
}

func (c *Conn) ListProgrammables(ctx context.Context, database string) (*db.DatabaseProgrammables, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}

	out := &db.DatabaseProgrammables{
		Database: dbName,
		Views:    make([]db.ProgrammableSummary, 0),
		Triggers: make([]db.ProgrammableSummary, 0),
		Routines: make([]db.ProgrammableSummary, 0),
		Events:   make([]db.ProgrammableSummary, 0),
	}

	// Views
	const viewsQ = `SELECT TABLE_NAME, COALESCE(DEFINER, '')
		FROM INFORMATION_SCHEMA.VIEWS
		WHERE TABLE_SCHEMA = ?
		ORDER BY TABLE_NAME`
	if rows, err := c.db.QueryContext(ctx, viewsQ, dbName); err == nil {
		for rows.Next() {
			var name, definer string
			if scanErr := rows.Scan(&name, &definer); scanErr == nil {
				out.Views = append(out.Views, db.ProgrammableSummary{
					Name:    name,
					Kind:    "view",
					Definer: definer,
				})
			}
		}
		_ = rows.Close()
	}

	// Triggers
	const triggersQ = `SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, COALESCE(DEFINER, '')
		FROM INFORMATION_SCHEMA.TRIGGERS
		WHERE TRIGGER_SCHEMA = ?
		ORDER BY TRIGGER_NAME`
	if rows, err := c.db.QueryContext(ctx, triggersQ, dbName); err == nil {
		for rows.Next() {
			var name, tbl, timing, event, definer string
			if scanErr := rows.Scan(&name, &tbl, &timing, &event, &definer); scanErr == nil {
				out.Triggers = append(out.Triggers, db.ProgrammableSummary{
					Name:    name,
					Kind:    "trigger",
					Table:   tbl,
					Timing:  timing,
					Event:   event,
					Definer: definer,
				})
			}
		}
		_ = rows.Close()
	}

	// Routines (Procedures & Functions)
	const routinesQ = `SELECT ROUTINE_NAME, LOWER(ROUTINE_TYPE), COALESCE(DEFINER, '')
		FROM INFORMATION_SCHEMA.ROUTINES
		WHERE ROUTINE_SCHEMA = ?
		ORDER BY ROUTINE_TYPE, ROUTINE_NAME`
	if rows, err := c.db.QueryContext(ctx, routinesQ, dbName); err == nil {
		for rows.Next() {
			var name, kind, definer string
			if scanErr := rows.Scan(&name, &kind, &definer); scanErr == nil {
				out.Routines = append(out.Routines, db.ProgrammableSummary{
					Name:    name,
					Kind:    kind,
					Definer: definer,
				})
			}
		}
		_ = rows.Close()
	}

	// Events (best-effort if user lacks EVENT privilege)
	const eventsQ = `SELECT EVENT_NAME, COALESCE(STATUS, ''), COALESCE(DEFINER, '')
		FROM INFORMATION_SCHEMA.EVENTS
		WHERE EVENT_SCHEMA = ?
		ORDER BY EVENT_NAME`
	if rows, err := c.db.QueryContext(ctx, eventsQ, dbName); err == nil {
		for rows.Next() {
			var name, status, definer string
			if scanErr := rows.Scan(&name, &status, &definer); scanErr == nil {
				out.Events = append(out.Events, db.ProgrammableSummary{
					Name:    name,
					Kind:    "event",
					Status:  status,
					Definer: definer,
				})
			}
		}
		_ = rows.Close()
	}

	return out, nil
}

func (c *Conn) ShowCreateProgrammable(ctx context.Context, database, kind, name string) (string, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return "", err
	}
	objName, err := validateIdentifier(name)
	if err != nil {
		return "", err
	}

	var stmt string
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "view":
		stmt = "SHOW CREATE VIEW " + qualifiedTable(dbName, objName)
	case "trigger":
		stmt = "SHOW CREATE TRIGGER " + qualifiedTable(dbName, objName)
	case "procedure":
		stmt = "SHOW CREATE PROCEDURE " + qualifiedTable(dbName, objName)
	case "function":
		stmt = "SHOW CREATE FUNCTION " + qualifiedTable(dbName, objName)
	case "event":
		stmt = "SHOW CREATE EVENT " + qualifiedTable(dbName, objName)
	default:
		return "", fmt.Errorf("%w: unsupported programmable kind %q", db.ErrInvalidInput, kind)
	}

	rows, err := c.db.QueryContext(ctx, stmt)
	if err != nil {
		return "", fmt.Errorf("mysql: show create %s: %w", kind, err)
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
		return "", fmt.Errorf("mysql: scan show create %s: %w", kind, err)
	}

	for i, colName := range cols {
		lower := strings.ToLower(colName)
		if strings.HasPrefix(lower, "create ") || strings.HasPrefix(lower, "sql original statement") {
			if vals[i].Valid {
				return vals[i].String, nil
			}
		}
	}
	if len(vals) >= 3 && vals[2].Valid {
		return vals[2].String, nil
	}
	if len(vals) >= 2 && vals[1].Valid {
		return vals[1].String, nil
	}
	return "", fmt.Errorf("mysql: unexpected SHOW CREATE %s output", kind)
}

func (c *Conn) DropProgrammable(ctx context.Context, database, kind, name string, preview bool) (*db.DDLResult, error) {
	sqlStr, err := buildDropProgrammableSQL(database, kind, name)
	if err != nil {
		return nil, err
	}
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: drop %s: %w", kind, err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}
