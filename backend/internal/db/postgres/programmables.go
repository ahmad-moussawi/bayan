package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"bayan/internal/db"
)

func formatRoutineSignatureName(name, identityArgs string) string {
	trimmedArgs := strings.TrimSpace(identityArgs)
	return fmt.Sprintf("%s(%s)", name, trimmedArgs)
}

func splitRoutineSignatureName(raw string) (name string, identityArgs string, hasArgs bool) {
	trimmed := strings.TrimSpace(raw)
	if idx := strings.IndexByte(trimmed, '('); idx > 0 && strings.HasSuffix(trimmed, ")") {
		return strings.TrimSpace(trimmed[:idx]), strings.TrimSpace(trimmed[idx+1 : len(trimmed)-1]), true
	}
	return trimmed, "", false
}

func (c *Conn) ListProgrammables(ctx context.Context, database string) (*db.DatabaseProgrammables, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}
	p, err := c.poolForDB(ctx, dbName)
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

	// Views & Materialized Views
	const viewsQ = `SELECT n.nspname,
		       c.relname,
		       c.relkind::text,
		       COALESCE(pg_get_userbyid(c.relowner), ''),
		       CASE WHEN c.relkind = 'm' THEN
		         CASE WHEN c.relispopulated THEN 'populated' ELSE 'unpopulated' END
		       ELSE '' END
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind IN ('v', 'm')
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND n.nspname NOT LIKE 'pg_toast%'
		  AND n.nspname NOT LIKE 'pg_temp_%'
		ORDER BY n.nspname, c.relname`
	rows, qErr := p.Query(ctx, viewsQ)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: list views: %w", qErr)
	}
	for rows.Next() {
		var sch, name, relKind, owner, status string
		if err := rows.Scan(&sch, &name, &relKind, &owner, &status); err != nil {
			rows.Close()
			return nil, fmt.Errorf("postgres: scan view: %w", err)
		}
		kind := "view"
		if relKind == "m" {
			kind = "materialized_view"
		}
		out.Views = append(out.Views, db.ProgrammableSummary{
			Name:    name,
			Schema:  sch,
			Kind:    kind,
			Status:  status,
			Definer: owner,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("postgres: list views: %w", err)
	}
	rows.Close()

	// Triggers
	const trigQ = `SELECT n.nspname,
		       t.tgname,
		       c.relname,
		       CASE
		         WHEN (t.tgtype::int & 2) <> 0 THEN 'BEFORE'
		         WHEN (t.tgtype::int & 64) <> 0 THEN 'INSTEAD OF'
		         ELSE 'AFTER'
		       END AS timing,
		       array_to_string(ARRAY[
		         CASE WHEN (t.tgtype::int & 4) <> 0 THEN 'INSERT' END,
		         CASE WHEN (t.tgtype::int & 8) <> 0 THEN 'DELETE' END,
		         CASE WHEN (t.tgtype::int & 16) <> 0 THEN 'UPDATE' END,
		         CASE WHEN (t.tgtype::int & 32) <> 0 THEN 'TRUNCATE' END
		       ]::text[], ' OR ') AS event
		FROM pg_trigger t
		JOIN pg_class c ON c.oid = t.tgrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE NOT t.tgisinternal
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		ORDER BY n.nspname, c.relname, t.tgname`
	rows, qErr = p.Query(ctx, trigQ)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: list triggers: %w", qErr)
	}
	for rows.Next() {
		var sch, name, tbl, timing, event string
		if err := rows.Scan(&sch, &name, &tbl, &timing, &event); err != nil {
			rows.Close()
			return nil, fmt.Errorf("postgres: scan trigger: %w", err)
		}
		out.Triggers = append(out.Triggers, db.ProgrammableSummary{
			Name:   name,
			Schema: sch,
			Kind:   "trigger",
			Table:  tbl,
			Timing: timing,
			Event:  event,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("postgres: list triggers: %w", err)
	}
	rows.Close()

	// Functions & Procedures (with identity args so overloaded routines are uniquely addressable)
	const procQ = `SELECT n.nspname,
		       pr.proname,
		       pg_get_function_identity_arguments(pr.oid),
		       pr.prokind::text,
		       COALESCE(pg_get_userbyid(pr.proowner), '')
		FROM pg_proc pr
		JOIN pg_namespace n ON n.oid = pr.pronamespace
		WHERE pr.prokind IN ('f', 'p')
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND n.nspname NOT LIKE 'pg_toast%'
		  AND n.nspname NOT LIKE 'pg_temp_%'
		ORDER BY n.nspname, pr.prokind, pr.proname, pr.oid`
	rows, qErr = p.Query(ctx, procQ)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: list routines: %w", qErr)
	}
	for rows.Next() {
		var sch, name, args, proKind, owner string
		if err := rows.Scan(&sch, &name, &args, &proKind, &owner); err != nil {
			rows.Close()
			return nil, fmt.Errorf("postgres: scan routine: %w", err)
		}
		kind := "function"
		if proKind == "p" {
			kind = "procedure"
		}
		out.Routines = append(out.Routines, db.ProgrammableSummary{
			Name:    formatRoutineSignatureName(name, args),
			Schema:  sch,
			Kind:    kind,
			Definer: owner,
		})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("postgres: list routines: %w", err)
	}
	rows.Close()

	return out, nil
}

func (c *Conn) lookupRoutineOID(ctx context.Context, p interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, schemaName, rawName, kind string) (uint32, string, string, error) {
	baseName, idArgs, hasArgs := splitRoutineSignatureName(rawName)
	if _, err := validateIdentifier(baseName); err != nil {
		return 0, "", "", err
	}
	proKind := "f"
	if strings.EqualFold(kind, "procedure") {
		proKind = "p"
	}

	var oid uint32
	var actualArgs string
	if hasArgs {
		const q = `SELECT pr.oid, pg_get_function_identity_arguments(pr.oid)
			FROM pg_proc pr
			JOIN pg_namespace n ON n.oid = pr.pronamespace
			WHERE n.nspname = $1 AND pr.proname = $2 AND pr.prokind::text = $3
			  AND pg_get_function_identity_arguments(pr.oid) = $4
			LIMIT 1`
		err := p.QueryRow(ctx, q, schemaName, baseName, proKind, idArgs).Scan(&oid, &actualArgs)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, "", "", fmt.Errorf("%w: %s %s.%s not found", db.ErrInvalidInput, kind, schemaName, rawName)
			}
			return 0, "", "", err
		}
		return oid, baseName, actualArgs, nil
	}

	const qAny = `SELECT pr.oid, pg_get_function_identity_arguments(pr.oid)
		FROM pg_proc pr
		JOIN pg_namespace n ON n.oid = pr.pronamespace
		WHERE n.nspname = $1 AND pr.proname = $2 AND pr.prokind::text = $3
		ORDER BY pr.oid
		LIMIT 1`
	err := p.QueryRow(ctx, qAny, schemaName, baseName, proKind).Scan(&oid, &actualArgs)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, "", "", fmt.Errorf("%w: %s %s.%s not found", db.ErrInvalidInput, kind, schemaName, rawName)
		}
		return 0, "", "", err
	}
	return oid, baseName, actualArgs, nil
}

func (c *Conn) ShowCreateProgrammable(ctx context.Context, database, kind, name string) (string, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return "", err
	}
	schemaName := resolveSchema(ctx, "")
	if _, err := validateIdentifier(schemaName); err != nil {
		return "", err
	}
	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return "", err
	}

	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "view":
		objName, err := validateIdentifier(name)
		if err != nil {
			return "", err
		}
		var def string
		err = p.QueryRow(ctx, `SELECT pg_get_viewdef(c.oid, true)
			FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'v'`, schemaName, objName).Scan(&def)
		if err != nil {
			return "", fmt.Errorf("postgres: show view %s.%s: %w", schemaName, objName, err)
		}
		return fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s;", qualifiedRelation(schemaName, objName), strings.TrimRight(def, "; \n")), nil

	case "materialized_view":
		objName, err := validateIdentifier(name)
		if err != nil {
			return "", err
		}
		var def string
		err = p.QueryRow(ctx, `SELECT pg_get_viewdef(c.oid, true)
			FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind = 'm'`, schemaName, objName).Scan(&def)
		if err != nil {
			return "", fmt.Errorf("postgres: show materialized view %s.%s: %w", schemaName, objName, err)
		}
		return fmt.Sprintf("CREATE MATERIALIZED VIEW %s AS\n%s;", qualifiedRelation(schemaName, objName), strings.TrimRight(def, "; \n")), nil

	case "trigger":
		objName, err := validateIdentifier(name)
		if err != nil {
			return "", err
		}
		tblFilter := strings.TrimSpace(db.TableFromContext(ctx))
		if tblFilter != "" {
			tblName, err := validateIdentifier(tblFilter)
			if err != nil {
				return "", err
			}
			var def string
			err = p.QueryRow(ctx, `SELECT pg_get_triggerdef(t.oid, true)
				FROM pg_trigger t
				JOIN pg_class c ON c.oid = t.tgrelid
				JOIN pg_namespace n ON n.oid = c.relnamespace
				WHERE n.nspname = $1 AND t.tgname = $2 AND c.relname = $3 AND NOT t.tgisinternal`,
				schemaName, objName, tblName).Scan(&def)
			if err != nil {
				return "", fmt.Errorf("postgres: show trigger %s.%s on %s: %w", schemaName, objName, tblName, err)
			}
			return strings.TrimRight(def, "; ") + ";", nil
		}
		rows, err := p.Query(ctx, `SELECT c.relname, pg_get_triggerdef(t.oid, true)
			FROM pg_trigger t
			JOIN pg_class c ON c.oid = t.tgrelid
			JOIN pg_namespace n ON n.oid = c.relnamespace
			WHERE n.nspname = $1 AND t.tgname = $2 AND NOT t.tgisinternal
			ORDER BY c.relname`, schemaName, objName)
		if err != nil {
			return "", fmt.Errorf("postgres: show trigger %s.%s: %w", schemaName, objName, err)
		}
		defer rows.Close()
		var tables []string
		var def string
		for rows.Next() {
			var tblName, d string
			if err := rows.Scan(&tblName, &d); err != nil {
				return "", fmt.Errorf("postgres: scan trigger %s.%s: %w", schemaName, objName, err)
			}
			tables = append(tables, tblName)
			def = d
		}
		if err := rows.Err(); err != nil {
			return "", fmt.Errorf("postgres: show trigger %s.%s: %w", schemaName, objName, err)
		}
		if len(tables) == 0 {
			return "", fmt.Errorf("postgres: show trigger %s.%s: %w", schemaName, objName, pgx.ErrNoRows)
		}
		if len(tables) > 1 {
			return "", fmt.Errorf("%w: trigger %s.%s exists on multiple tables (%s); specify table", db.ErrInvalidInput, schemaName, objName, strings.Join(tables, ", "))
		}
		return strings.TrimRight(def, "; ") + ";", nil

	case "function", "procedure":
		oid, _, _, err := c.lookupRoutineOID(ctx, p, schemaName, name, kind)
		if err != nil {
			return "", err
		}
		var def string
		if err := p.QueryRow(ctx, "SELECT pg_get_functiondef($1)", oid).Scan(&def); err != nil {
			return "", fmt.Errorf("postgres: show %s: %w", kind, err)
		}
		return strings.TrimRight(def, "\n") + "\n", nil

	default:
		return "", fmt.Errorf("%w: unsupported programmable kind %q", db.ErrInvalidInput, kind)
	}
}

func (c *Conn) DropProgrammable(ctx context.Context, database, kind, name string, preview bool) (*db.DDLResult, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}
	schemaName := resolveSchema(ctx, "")
	if _, err := validateIdentifier(schemaName); err != nil {
		return nil, err
	}
	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return nil, err
	}

	var sqlStr string
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "view":
		objName, err := validateIdentifier(name)
		if err != nil {
			return nil, err
		}
		sqlStr = "DROP VIEW " + qualifiedRelation(schemaName, objName)

	case "materialized_view":
		objName, err := validateIdentifier(name)
		if err != nil {
			return nil, err
		}
		sqlStr = "DROP MATERIALIZED VIEW " + qualifiedRelation(schemaName, objName)

	case "trigger":
		objName, err := validateIdentifier(name)
		if err != nil {
			return nil, err
		}
		tblFilter := strings.TrimSpace(db.TableFromContext(ctx))
		var tblName string
		if tblFilter != "" {
			tblName, err = validateIdentifier(tblFilter)
			if err != nil {
				return nil, err
			}
			err = p.QueryRow(ctx, `SELECT c.relname
				FROM pg_trigger t
				JOIN pg_class c ON c.oid = t.tgrelid
				JOIN pg_namespace n ON n.oid = c.relnamespace
				WHERE n.nspname = $1 AND t.tgname = $2 AND c.relname = $3 AND NOT t.tgisinternal`,
				schemaName, objName, tblName).Scan(&tblName)
			if err != nil {
				return nil, fmt.Errorf("postgres: find trigger %s.%s on %s: %w", schemaName, objName, tblFilter, err)
			}
		} else {
			rows, qErr := p.Query(ctx, `SELECT c.relname
				FROM pg_trigger t
				JOIN pg_class c ON c.oid = t.tgrelid
				JOIN pg_namespace n ON n.oid = c.relnamespace
				WHERE n.nspname = $1 AND t.tgname = $2 AND NOT t.tgisinternal
				ORDER BY c.relname`, schemaName, objName)
			if qErr != nil {
				return nil, fmt.Errorf("postgres: find trigger table %s.%s: %w", schemaName, objName, qErr)
			}
			var tables []string
			for rows.Next() {
				var t string
				if sErr := rows.Scan(&t); sErr != nil {
					rows.Close()
					return nil, fmt.Errorf("postgres: scan trigger table %s.%s: %w", schemaName, objName, sErr)
				}
				tables = append(tables, t)
			}
			if rErr := rows.Err(); rErr != nil {
				rows.Close()
				return nil, fmt.Errorf("postgres: find trigger table %s.%s: %w", schemaName, objName, rErr)
			}
			rows.Close()
			if len(tables) == 0 {
				return nil, fmt.Errorf("postgres: find trigger table %s.%s: %w", schemaName, objName, pgx.ErrNoRows)
			}
			if len(tables) > 1 {
				return nil, fmt.Errorf("%w: trigger %s.%s exists on multiple tables (%s); specify table", db.ErrInvalidInput, schemaName, objName, strings.Join(tables, ", "))
			}
			tblName = tables[0]
		}
		sqlStr = fmt.Sprintf("DROP TRIGGER %s ON %s", QuoteIdentifier(objName), qualifiedRelation(schemaName, tblName))

	case "function":
		_, baseName, args, err := c.lookupRoutineOID(ctx, p, schemaName, name, "function")
		if err != nil {
			return nil, err
		}
		sqlStr = fmt.Sprintf("DROP FUNCTION %s(%s)", qualifiedRelation(schemaName, baseName), args)

	case "procedure":
		_, baseName, args, err := c.lookupRoutineOID(ctx, p, schemaName, name, "procedure")
		if err != nil {
			return nil, err
		}
		sqlStr = fmt.Sprintf("DROP PROCEDURE %s(%s)", qualifiedRelation(schemaName, baseName), args)

	default:
		return nil, fmt.Errorf("%w: unsupported programmable kind %q", db.ErrInvalidInput, kind)
	}

	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := p.Exec(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("postgres: drop %s: %w", kind, err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) RefreshMaterializedView(ctx context.Context, database, schema, name string, concurrently, preview bool) (*db.DDLResult, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}
	schemaName := resolveSchema(ctx, schema)
	if _, err := validateIdentifier(schemaName); err != nil {
		return nil, err
	}
	mvName, err := validateIdentifier(name)
	if err != nil {
		return nil, err
	}
	sqlStr := "REFRESH MATERIALIZED VIEW "
	if concurrently {
		sqlStr += "CONCURRENTLY "
	}
	sqlStr += qualifiedRelation(schemaName, mvName)
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return nil, err
	}
	if _, err := p.Exec(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("postgres: refresh materialized view: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}
