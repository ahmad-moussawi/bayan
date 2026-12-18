package postgres

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"bayan/internal/db"
)

var (
	rePGNumericLiteral = regexp.MustCompile(`^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$`)

	allowedPGDatabasePrivileges = map[string]bool{
		"ALL PRIVILEGES": true,
		"CONNECT":        true,
		"CREATE":         true,
		"TEMPORARY":      true,
	}
	allowedPGSchemaPrivileges = map[string]bool{
		"ALL PRIVILEGES": true,
		"USAGE":          true,
		"CREATE":         true,
	}
	allowedPGTablePrivileges = map[string]bool{
		"ALL PRIVILEGES": true,
		"SELECT":         true,
		"INSERT":         true,
		"UPDATE":         true,
		"DELETE":         true,
		"TRUNCATE":       true,
		"REFERENCES":     true,
		"TRIGGER":        true,
	}
)

func buildCreateUserSQL(req db.CreateUserRequest, maskPassword bool) (string, error) {
	roleName, err := validateIdentifier(req.User)
	if err != nil {
		return "", err
	}

	var attrs []string
	login := true
	if req.Login != nil {
		login = *req.Login
	}
	if login {
		attrs = append(attrs, "LOGIN")
	} else {
		attrs = append(attrs, "NOLOGIN")
	}
	if req.Superuser {
		attrs = append(attrs, "SUPERUSER")
	}
	if req.CreateDB {
		attrs = append(attrs, "CREATEDB")
	}
	if req.CreateRole {
		attrs = append(attrs, "CREATEROLE")
	}
	if req.Password != "" {
		if maskPassword {
			attrs = append(attrs, "PASSWORD '***'")
		} else {
			attrs = append(attrs, "PASSWORD "+quoteStringLiteral(req.Password))
		}
	}

	return fmt.Sprintf("CREATE ROLE %s WITH %s", QuoteIdentifier(roleName), strings.Join(attrs, " ")), nil
}

func buildDropUserSQL(user string) (string, error) {
	roleName, err := validateIdentifier(user)
	if err != nil {
		return "", err
	}
	return "DROP ROLE " + QuoteIdentifier(roleName), nil
}

func buildPrivilegeSQL(req db.PrivilegeChangeRequest) (sqlStr string, targetDB string, err error) {
	action := strings.ToUpper(strings.TrimSpace(req.Action))
	if action != "GRANT" && action != "REVOKE" {
		return "", "", fmt.Errorf("%w: action must be grant or revoke", db.ErrInvalidInput)
	}
	if len(req.Privileges) == 0 {
		return "", "", fmt.Errorf("%w: at least one privilege is required", db.ErrInvalidInput)
	}
	roleName, err := validateIdentifier(req.User)
	if err != nil {
		return "", "", err
	}

	privs := make([]string, len(req.Privileges))
	hasSchemaOnly := false
	hasDBOnly := false
	hasTableOnly := false
	for i, p := range req.Privileges {
		upper := strings.ToUpper(strings.TrimSpace(p))
		switch upper {
		case "ALL":
			upper = "ALL PRIVILEGES"
		case "TEMP":
			upper = "TEMPORARY"
		}
		switch {
		case upper == "ALL PRIVILEGES":
		case upper == "USAGE":
			hasSchemaOnly = true
		case upper == "CONNECT" || upper == "TEMPORARY":
			hasDBOnly = true
		case upper == "CREATE":
			// Valid on both DATABASE and SCHEMA.
		case allowedPGTablePrivileges[upper]:
			hasTableOnly = true
		default:
			return "", "", fmt.Errorf("%w: unsupported privilege %q", db.ErrInvalidInput, p)
		}
		privs[i] = upper
	}

	dbPart := strings.TrimSpace(req.Database)
	schemaPart := strings.TrimSpace(req.Schema)
	tblPart := strings.TrimSpace(req.Table)
	if dbPart == "" || dbPart == "*" {
		return "", "", fmt.Errorf("%w: database is required for PostgreSQL privileges", db.ErrInvalidInput)
	}
	validDB, err := validateIdentifier(dbPart)
	if err != nil {
		return "", "", err
	}

	var (
		targetClause string
		allowedSet   map[string]bool
	)
	if tblPart != "" && tblPart != "*" {
		sch := schemaPart
		if sch == "" {
			sch = defaultSchema
		}
		if _, err := validateIdentifier(sch); err != nil {
			return "", "", err
		}
		validTbl, err := validateIdentifier(tblPart)
		if err != nil {
			return "", "", err
		}
		targetClause = "TABLE " + qualifiedRelation(sch, validTbl)
		allowedSet = allowedPGTablePrivileges
		targetDB = validDB
	} else if schemaPart != "" {
		if hasDBOnly {
			return "", "", fmt.Errorf("%w: CONNECT/TEMPORARY privileges cannot target a schema", db.ErrInvalidInput)
		}
		validSch, err := validateIdentifier(schemaPart)
		if err != nil {
			return "", "", err
		}
		if hasSchemaOnly || (!hasTableOnly && containsPrivilege(privs, "CREATE")) {
			targetClause = "SCHEMA " + QuoteIdentifier(validSch)
			allowedSet = allowedPGSchemaPrivileges
		} else {
			targetClause = "ALL TABLES IN SCHEMA " + QuoteIdentifier(validSch)
			allowedSet = allowedPGTablePrivileges
		}
		targetDB = validDB
	} else {
		targetClause = "DATABASE " + QuoteIdentifier(validDB)
		allowedSet = allowedPGDatabasePrivileges
		targetDB = ""
	}

	for _, p := range privs {
		if !allowedSet[p] {
			return "", "", fmt.Errorf("%w: privilege %q cannot be combined with target %s", db.ErrInvalidInput, p, targetClause)
		}
	}

	privList := strings.Join(privs, ", ")
	if action == "GRANT" {
		stmt := fmt.Sprintf("GRANT %s ON %s TO %s", privList, targetClause, QuoteIdentifier(roleName))
		if req.WithGrantOption {
			stmt += " WITH GRANT OPTION"
		}
		return stmt, targetDB, nil
	}
	return fmt.Sprintf("REVOKE %s ON %s FROM %s", privList, targetClause, QuoteIdentifier(roleName)), targetDB, nil
}

func containsPrivilege(privs []string, target string) bool {
	for _, p := range privs {
		if p == target {
			return true
		}
	}
	return false
}

func quoteQualifiedGUC(name string) (string, error) {
	parts := strings.Split(name, ".")
	quoted := make([]string, len(parts))
	for i, part := range parts {
		valid, err := validateIdentifier(part)
		if err != nil {
			return "", err
		}
		quoted[i] = QuoteIdentifier(valid)
	}
	return strings.Join(quoted, "."), nil
}

func buildAlterSystemSQL(name, value string) (string, error) {
	varName, err := validateSafeToken(name, "setting name")
	if err != nil {
		return "", err
	}
	if varName == "" {
		return "", fmt.Errorf("%w: setting name is required", db.ErrInvalidInput)
	}
	qualifiedName, err := quoteQualifiedGUC(varName)
	if err != nil {
		return "", err
	}

	trimmed := strings.TrimSpace(value)
	upper := strings.ToUpper(trimmed)
	var literal string
	switch {
	case upper == "DEFAULT":
		return fmt.Sprintf("ALTER SYSTEM RESET %s", qualifiedName), nil
	case upper == "ON" || upper == "OFF" || upper == "TRUE" || upper == "FALSE":
		literal = strings.ToLower(upper)
	case isNumericLiteral(trimmed):
		literal = trimmed
	default:
		literal = quoteStringLiteral(value)
	}
	return fmt.Sprintf("ALTER SYSTEM SET %s = %s", qualifiedName, literal), nil
}

func isNumericLiteral(s string) bool {
	return rePGNumericLiteral.MatchString(s)
}

func (c *Conn) ListUsers(ctx context.Context) ([]db.UserAccount, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	const q = `SELECT rolname,
		       rolsuper,
		       rolcreatedb,
		       rolcreaterole,
		       rolcanlogin,
		       rolreplication,
		       rolbypassrls
		FROM pg_roles
		WHERE rolname NOT LIKE 'pg_%'
		ORDER BY rolname`

	rows, err := p.Query(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("postgres: list roles: %w", err)
	}
	defer rows.Close()

	out := make([]db.UserAccount, 0)
	for rows.Next() {
		var name string
		var super, createDB, createRole, canLogin, repl, bypass bool
		if err := rows.Scan(&name, &super, &createDB, &createRole, &canLogin, &repl, &bypass); err != nil {
			return nil, fmt.Errorf("postgres: scan role: %w", err)
		}
		var attrs []string
		if super {
			attrs = append(attrs, "SUPERUSER")
		}
		if canLogin {
			attrs = append(attrs, "LOGIN")
		} else {
			attrs = append(attrs, "NOLOGIN")
		}
		if createDB {
			attrs = append(attrs, "CREATEDB")
		}
		if createRole {
			attrs = append(attrs, "CREATEROLE")
		}
		if repl {
			attrs = append(attrs, "REPLICATION")
		}
		if bypass {
			attrs = append(attrs, "BYPASSRLS")
		}
		out = append(out, db.UserAccount{
			User:       name,
			Host:       "",
			Plugin:     strings.Join(attrs, ", "),
			Locked:     !canLogin,
			Attributes: attrs,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate roles: %w", err)
	}
	return out, nil
}

func (c *Conn) ShowUserGrants(ctx context.Context, user, _ string) ([]string, error) {
	roleName, err := validateIdentifier(user)
	if err != nil {
		return nil, err
	}
	targetDB := strings.TrimSpace(db.DatabaseFromContext(ctx))
	if targetDB == "" || targetDB == "*" {
		targetDB = c.defaultDB
	} else {
		targetDB, err = validateIdentifier(targetDB)
		if err != nil {
			return nil, err
		}
	}
	p, err := c.poolForDB(ctx, targetDB)
	if err != nil {
		return nil, err
	}

	var grants []string

	// Role attributes summary
	var super, createDB, createRole, canLogin, repl, bypass bool
	err = p.QueryRow(ctx, `SELECT rolsuper, rolcreatedb, rolcreaterole, rolcanlogin, rolreplication, rolbypassrls
		FROM pg_roles WHERE rolname = $1`, roleName).Scan(&super, &createDB, &createRole, &canLogin, &repl, &bypass)
	if err == nil {
		var attrs []string
		if super {
			attrs = append(attrs, "SUPERUSER")
		}
		if canLogin {
			attrs = append(attrs, "LOGIN")
		} else {
			attrs = append(attrs, "NOLOGIN")
		}
		if createDB {
			attrs = append(attrs, "CREATEDB")
		}
		if createRole {
			attrs = append(attrs, "CREATEROLE")
		}
		if repl {
			attrs = append(attrs, "REPLICATION")
		}
		if bypass {
			attrs = append(attrs, "BYPASSRLS")
		}
		grants = append(grants, fmt.Sprintf("-- Role %s attributes: %s", QuoteIdentifier(roleName), strings.Join(attrs, " ")))
	}

	// Role memberships
	const memQ = `SELECT r.rolname, m.admin_option
		FROM pg_auth_members m
		JOIN pg_roles r ON r.oid = m.roleid
		JOIN pg_roles u ON u.oid = m.member
		WHERE u.rolname = $1
		ORDER BY r.rolname`
	memRows, qErr := p.Query(ctx, memQ, roleName)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: show role memberships: %w", qErr)
	}
	for memRows.Next() {
		var parent string
		var adminOpt bool
		if err := memRows.Scan(&parent, &adminOpt); err != nil {
			memRows.Close()
			return nil, fmt.Errorf("postgres: scan role membership: %w", err)
		}
		line := fmt.Sprintf("GRANT %s TO %s", QuoteIdentifier(parent), QuoteIdentifier(roleName))
		if adminOpt {
			line += " WITH ADMIN OPTION"
		}
		grants = append(grants, line+";")
	}
	if err := memRows.Err(); err != nil {
		memRows.Close()
		return nil, fmt.Errorf("postgres: show role memberships: %w", err)
	}
	memRows.Close()

	// Database-level ACLs
	const dbAclQ = `SELECT d.datname,
		       array_to_string(ARRAY[
		         CASE WHEN has_database_privilege($1, d.oid, 'CONNECT') THEN 'CONNECT' END,
		         CASE WHEN has_database_privilege($1, d.oid, 'CREATE') THEN 'CREATE' END,
		         CASE WHEN has_database_privilege($1, d.oid, 'TEMP') THEN 'TEMPORARY' END
		       ], ', ')
		FROM pg_database d
		WHERE NOT d.datistemplate
		ORDER BY d.datname`
	dbRows, qErr := p.Query(ctx, dbAclQ, roleName)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: show database grants: %w", qErr)
	}
	for dbRows.Next() {
		var dbName, privs string
		if err := dbRows.Scan(&dbName, &privs); err != nil {
			dbRows.Close()
			return nil, fmt.Errorf("postgres: scan database grant: %w", err)
		}
		if privs != "" {
			grants = append(grants, fmt.Sprintf("GRANT %s ON DATABASE %s TO %s;", privs, QuoteIdentifier(dbName), QuoteIdentifier(roleName)))
		}
	}
	if err := dbRows.Err(); err != nil {
		dbRows.Close()
		return nil, fmt.Errorf("postgres: show database grants: %w", err)
	}
	dbRows.Close()

	// Table grants in target database
	const tblGrantsQ = `SELECT table_schema, table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type)
		FROM information_schema.role_table_grants
		WHERE grantee = $1
		  AND table_schema NOT IN ('pg_catalog', 'information_schema')
		GROUP BY table_schema, table_name
		ORDER BY table_schema, table_name
		LIMIT 100`
	tblRows, qErr := p.Query(ctx, tblGrantsQ, roleName)
	if qErr != nil {
		return nil, fmt.Errorf("postgres: show table grants in %s: %w", targetDB, qErr)
	}
	for tblRows.Next() {
		var sch, tbl, privs string
		if err := tblRows.Scan(&sch, &tbl, &privs); err != nil {
			tblRows.Close()
			return nil, fmt.Errorf("postgres: scan table grant in %s: %w", targetDB, err)
		}
		grants = append(grants, fmt.Sprintf("-- DB %s\nGRANT %s ON TABLE %s TO %s;", QuoteIdentifier(targetDB), privs, qualifiedRelation(sch, tbl), QuoteIdentifier(roleName)))
	}
	if err := tblRows.Err(); err != nil {
		tblRows.Close()
		return nil, fmt.Errorf("postgres: show table grants in %s: %w", targetDB, err)
	}
	tblRows.Close()

	if grants == nil {
		grants = []string{}
	}
	return grants, nil
}

func (c *Conn) CreateUser(ctx context.Context, req db.CreateUserRequest) (*db.DDLResult, error) {
	if req.Preview {
		sqlStr, err := buildCreateUserSQL(req, true)
		if err != nil {
			return nil, err
		}
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	sqlStr, err := buildCreateUserSQL(req, false)
	if err != nil {
		return nil, err
	}
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}
	if _, err := p.Exec(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("postgres: create role: %w", err)
	}
	masked, _ := buildCreateUserSQL(req, true)
	return &db.DDLResult{SQL: masked, Executed: true}, nil
}

func (c *Conn) DropUser(ctx context.Context, user, _ string, preview bool) (*db.DDLResult, error) {
	sqlStr, err := buildDropUserSQL(user)
	if err != nil {
		return nil, err
	}
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}
	if _, err := p.Exec(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("postgres: drop role: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) ChangePrivileges(ctx context.Context, req db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	sqlStr, targetDB, err := buildPrivilegeSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	p, err := c.poolForDB(ctx, targetDB)
	if err != nil {
		return nil, err
	}
	if _, err := p.Exec(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("postgres: change privileges: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) ListProcesses(ctx context.Context) ([]db.ProcessInfo, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	const q = `SELECT pid,
		       COALESCE(usename, ''),
		       COALESCE(host(client_addr), 'local'),
		       COALESCE(datname, ''),
		       COALESCE(backend_type, ''),
		       GREATEST(COALESCE(EXTRACT(EPOCH FROM (now() - COALESCE(query_start, backend_start)))::bigint, 0), 0),
		       COALESCE(state, ''),
		       COALESCE(query, '')
		FROM pg_stat_activity
		ORDER BY pid`

	rows, err := p.Query(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("postgres: list activity: %w", err)
	}
	defer rows.Close()

	out := make([]db.ProcessInfo, 0)
	for rows.Next() {
		var pid int32
		var proc db.ProcessInfo
		if err := rows.Scan(&pid, &proc.User, &proc.Host, &proc.Database, &proc.Command, &proc.Time, &proc.State, &proc.Info); err != nil {
			return nil, fmt.Errorf("postgres: scan activity: %w", err)
		}
		if pid > 0 {
			proc.ID = uint64(pid)
		}
		out = append(out, proc)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate activity: %w", err)
	}
	return out, nil
}

func (c *Conn) KillProcess(ctx context.Context, id uint64, queryOnly bool) error {
	if id == 0 {
		return fmt.Errorf("%w: process pid must be positive", db.ErrInvalidInput)
	}
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return err
	}
	fn := "pg_terminate_backend"
	if queryOnly {
		fn = "pg_cancel_backend"
	}
	var ok bool
	if err := p.QueryRow(ctx, "SELECT "+fn+"($1)", int32(id)).Scan(&ok); err != nil {
		return fmt.Errorf("postgres: %s: %w", fn, err)
	}
	return nil
}

func (c *Conn) ServerStatus(ctx context.Context) (*db.ServerStatus, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	var uptimeSec, totalConns, activeConns int64
	_ = p.QueryRow(ctx, "SELECT GREATEST(EXTRACT(EPOCH FROM (now() - pg_postmaster_start_time()))::bigint, 0)").Scan(&uptimeSec)
	_ = p.QueryRow(ctx, `SELECT COUNT(*), COUNT(*) FILTER (WHERE state = 'active') FROM pg_stat_activity`).Scan(&totalConns, &activeConns)

	var xactCommit, xactRollback, blksHit, blksRead, deadlocks, tempBytes int64
	_ = p.QueryRow(ctx, `SELECT COALESCE(SUM(xact_commit), 0),
		       COALESCE(SUM(xact_rollback), 0),
		       COALESCE(SUM(blks_hit), 0),
		       COALESCE(SUM(blks_read), 0),
		       COALESCE(SUM(deadlocks), 0),
		       COALESCE(SUM(temp_bytes), 0)
		FROM pg_stat_database`).Scan(&xactCommit, &xactRollback, &blksHit, &blksRead, &deadlocks, &tempBytes)

	totalTx := xactCommit + xactRollback
	cacheRatio := "0.00%"
	if blksHit+blksRead > 0 {
		ratio := float64(blksHit) * 100.0 / float64(blksHit+blksRead)
		cacheRatio = fmt.Sprintf("%.2f%%", ratio)
	}

	metrics := map[string]string{
		"uptime_seconds":       strconv.FormatInt(uptimeSec, 10),
		"connections_total":    strconv.FormatInt(totalConns, 10),
		"connections_active":   strconv.FormatInt(activeConns, 10),
		"xact_commit":          strconv.FormatInt(xactCommit, 10),
		"xact_rollback":        strconv.FormatInt(xactRollback, 10),
		"blks_hit":             strconv.FormatInt(blksHit, 10),
		"blks_read":            strconv.FormatInt(blksRead, 10),
		"cache_hit_ratio":      cacheRatio,
		"deadlocks":            strconv.FormatInt(deadlocks, 10),
		"temp_bytes":           strconv.FormatInt(tempBytes, 10),
	}

	if c.serverVersionNum >= 170000 {
		var numTimed, numRequested, buffersWritten int64
		if p.QueryRow(ctx, `SELECT num_timed, num_requested, buffers_written FROM pg_stat_checkpointer`).Scan(&numTimed, &numRequested, &buffersWritten) == nil {
			metrics["checkpoints_timed"] = strconv.FormatInt(numTimed, 10)
			metrics["checkpoints_requested"] = strconv.FormatInt(numRequested, 10)
			metrics["checkpoint_buffers_written"] = strconv.FormatInt(buffersWritten, 10)
		}
	} else {
		var ckptTimed, ckptReq, buffersCkpt int64
		if p.QueryRow(ctx, `SELECT checkpoints_timed, checkpoints_req, buffers_checkpoint FROM pg_stat_bgwriter`).Scan(&ckptTimed, &ckptReq, &buffersCkpt) == nil {
			metrics["checkpoints_timed"] = strconv.FormatInt(ckptTimed, 10)
			metrics["checkpoints_requested"] = strconv.FormatInt(ckptReq, 10)
			metrics["checkpoint_buffers_written"] = strconv.FormatInt(buffersCkpt, 10)
		}
	}

	return &db.ServerStatus{
		Metrics:          metrics,
		UptimeSec:        uptimeSec,
		ThreadsConnected: totalConns,
		ThreadsRunning:   activeConns,
		Questions:        totalTx,
		SlowQueries:      deadlocks,
	}, nil
}

func (c *Conn) ListVariables(ctx context.Context, filter string) ([]db.ServerVariable, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	const q = `SELECT name, setting, COALESCE(unit, ''), COALESCE(context, ''), COALESCE(short_desc, '')
		FROM pg_settings
		WHERE ($1 = '' OR name ILIKE $2 ESCAPE '!')
		ORDER BY name`

	trimmed := strings.TrimSpace(filter)
	pattern := ""
	if trimmed != "" {
		pattern = "%" + escapeLike(trimmed) + "%"
	}

	rows, err := p.Query(ctx, q, trimmed, pattern)
	if err != nil {
		return nil, fmt.Errorf("postgres: list settings: %w", err)
	}
	defer rows.Close()

	out := make([]db.ServerVariable, 0)
	for rows.Next() {
		var v db.ServerVariable
		if err := rows.Scan(&v.Name, &v.Value, &v.Unit, &v.Context, &v.Description); err != nil {
			return nil, fmt.Errorf("postgres: scan setting: %w", err)
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate settings: %w", err)
	}
	return out, nil
}

func (c *Conn) SetGlobalVariable(ctx context.Context, name, value string, preview bool) (*db.DDLResult, error) {
	varName, err := validateSafeToken(name, "setting name")
	if err != nil {
		return nil, err
	}
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	var settingCtx string
	if err := p.QueryRow(ctx, "SELECT COALESCE(context, '') FROM pg_settings WHERE name = $1", varName).Scan(&settingCtx); err != nil {
		return nil, fmt.Errorf("%w: unknown setting %q", db.ErrInvalidInput, varName)
	}
	if settingCtx == "internal" {
		return nil, fmt.Errorf("%w: setting %q is read-only (internal)", db.ErrInvalidInput, varName)
	}

	alterStmt, err := buildAlterSystemSQL(varName, value)
	if err != nil {
		return nil, err
	}
	previewSQL := alterStmt + ";\nSELECT pg_reload_conf();"
	if settingCtx == "postmaster" {
		previewSQL += "\n-- Note: changing " + varName + " requires a PostgreSQL server restart to take effect."
	}
	if preview {
		return &db.DDLResult{SQL: previewSQL, Executed: false}, nil
	}

	if _, err := p.Exec(ctx, alterStmt); err != nil {
		return nil, fmt.Errorf("postgres: alter system set: %w", err)
	}
	if _, err := p.Exec(ctx, "SELECT pg_reload_conf()"); err != nil {
		return nil, fmt.Errorf("postgres: reload conf: %w", err)
	}
	return &db.DDLResult{SQL: previewSQL, Executed: true}, nil
}
