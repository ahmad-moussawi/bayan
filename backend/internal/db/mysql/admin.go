package mysql

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
	"strings"

	"bayan/internal/db"
)

var allowedPrivileges = map[string]bool{
	"ALL PRIVILEGES":          true,
	"SELECT":                  true,
	"INSERT":                  true,
	"UPDATE":                  true,
	"DELETE":                  true,
	"CREATE":                  true,
	"ALTER":                   true,
	"DROP":                    true,
	"INDEX":                   true,
	"REFERENCES":              true,
	"CREATE VIEW":             true,
	"SHOW VIEW":               true,
	"CREATE ROUTINE":          true,
	"ALTER ROUTINE":           true,
	"EXECUTE":                 true,
	"TRIGGER":                 true,
	"EVENT":                   true,
	"LOCK TABLES":             true,
	"CREATE TEMPORARY TABLES": true,
	"PROCESS":                 true,
	"REPLICATION SLAVE":       true,
	"REPLICATION CLIENT":      true,
	"SHOW DATABASES":          true,
	"USAGE":                   true,
}

func formatAccountTarget(user, host string) (string, error) {
	u := strings.TrimSpace(user)
	if u == "" || strings.ContainsRune(u, 0) {
		return "", fmt.Errorf("%w: user is required", db.ErrInvalidInput)
	}
	h := strings.TrimSpace(host)
	if h == "" {
		h = "%"
	}
	if strings.ContainsRune(h, 0) {
		return "", fmt.Errorf("%w: invalid host", db.ErrInvalidInput)
	}
	return quoteSQLString(u) + "@" + quoteSQLString(h), nil
}

func buildCreateUserSQL(req db.CreateUserRequest, maskPassword bool) (string, error) {
	acct, err := formatAccountTarget(req.User, req.Host)
	if err != nil {
		return "", err
	}
	if req.Password == "" {
		return "CREATE USER " + acct, nil
	}
	if maskPassword {
		return "CREATE USER " + acct + " IDENTIFIED BY '***'", nil
	}
	return "CREATE USER " + acct + " IDENTIFIED BY " + quoteSQLString(req.Password), nil
}

func buildDropUserSQL(user, host string) (string, error) {
	acct, err := formatAccountTarget(user, host)
	if err != nil {
		return "", err
	}
	return "DROP USER " + acct, nil
}

func buildPrivilegeSQL(req db.PrivilegeChangeRequest) (string, error) {
	action := strings.ToUpper(strings.TrimSpace(req.Action))
	if action != "GRANT" && action != "REVOKE" {
		return "", fmt.Errorf("%w: action must be grant or revoke", db.ErrInvalidInput)
	}
	if len(req.Privileges) == 0 {
		return "", fmt.Errorf("%w: at least one privilege is required", db.ErrInvalidInput)
	}

	privs := make([]string, len(req.Privileges))
	for i, p := range req.Privileges {
		upper := strings.ToUpper(strings.TrimSpace(p))
		if upper == "ALL" {
			upper = "ALL PRIVILEGES"
		}
		if !allowedPrivileges[upper] {
			return "", fmt.Errorf("%w: unsupported privilege %q", db.ErrInvalidInput, p)
		}
		privs[i] = upper
	}

	dbPart := strings.TrimSpace(req.Database)
	tblPart := strings.TrimSpace(req.Table)
	if dbPart == "" {
		dbPart = "*"
	}
	if tblPart == "" {
		tblPart = "*"
	}

	var target string
	if dbPart == "*" {
		target = "*.*"
	} else {
		validDB, err := validateIdentifier(dbPart)
		if err != nil {
			return "", err
		}
		if tblPart == "*" {
			target = QuoteIdentifier(validDB) + ".*"
		} else {
			validTbl, err := validateIdentifier(tblPart)
			if err != nil {
				return "", err
			}
			target = qualifiedTable(validDB, validTbl)
		}
	}

	acct, err := formatAccountTarget(req.User, req.Host)
	if err != nil {
		return "", err
	}

	if action == "GRANT" {
		stmt := fmt.Sprintf("GRANT %s ON %s TO %s", strings.Join(privs, ", "), target, acct)
		if req.WithGrantOption {
			stmt += " WITH GRANT OPTION"
		}
		return stmt, nil
	}

	return fmt.Sprintf("REVOKE %s ON %s FROM %s", strings.Join(privs, ", "), target, acct), nil
}

func buildSetGlobalVariableSQL(name, value string) (string, error) {
	varName, err := validateSafeToken(name, "variable name")
	if err != nil {
		return "", err
	}
	if varName == "" {
		return "", fmt.Errorf("%w: variable name is required", db.ErrInvalidInput)
	}

	trimmedVal := strings.TrimSpace(value)
	var literal string
	upperVal := strings.ToUpper(trimmedVal)
	switch {
	case upperVal == "ON" || upperVal == "OFF" || upperVal == "DEFAULT":
		literal = upperVal
	case isNumericLiteral(trimmedVal):
		literal = trimmedVal
	default:
		literal = quoteSQLString(value)
	}

	return fmt.Sprintf("SET GLOBAL %s = %s", QuoteIdentifier(varName), literal), nil
}

func isNumericLiteral(s string) bool {
	if s == "" {
		return false
	}
	_, err := strconv.ParseInt(s, 10, 64)
	return err == nil
}

func (c *Conn) ListUsers(ctx context.Context) ([]db.UserAccount, error) {
	const qWithLock = `SELECT User, Host, COALESCE(plugin, ''), COALESCE(account_locked, 'N')
		FROM mysql.user
		ORDER BY User, Host`
	rows, err := c.db.QueryContext(ctx, qWithLock)
	if err != nil {
		// Fallback for older MariaDB versions without account_locked column.
		const qFallback = `SELECT User, Host, COALESCE(plugin, ''), 'N'
			FROM mysql.user
			ORDER BY User, Host`
		rows, err = c.db.QueryContext(ctx, qFallback)
		if err != nil {
			return nil, fmt.Errorf("mysql: list users: %w", err)
		}
	}
	defer rows.Close()

	out := make([]db.UserAccount, 0)
	for rows.Next() {
		var u db.UserAccount
		var locked string
		if err := rows.Scan(&u.User, &u.Host, &u.Plugin, &locked); err != nil {
			return nil, fmt.Errorf("mysql: scan user: %w", err)
		}
		u.Locked = strings.EqualFold(locked, "Y")
		out = append(out, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate users: %w", err)
	}
	return out, nil
}

func (c *Conn) ShowUserGrants(ctx context.Context, user, host string) ([]string, error) {
	acct, err := formatAccountTarget(user, host)
	if err != nil {
		return nil, err
	}
	rows, err := c.db.QueryContext(ctx, "SHOW GRANTS FOR "+acct)
	if err != nil {
		return nil, fmt.Errorf("mysql: show grants: %w", err)
	}
	defer rows.Close()

	grants := make([]string, 0)
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			return nil, fmt.Errorf("mysql: scan grant: %w", err)
		}
		grants = append(grants, line)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate grants: %w", err)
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
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: create user: %w", err)
	}
	masked, _ := buildCreateUserSQL(req, true)
	return &db.DDLResult{SQL: masked, Executed: true}, nil
}

func (c *Conn) DropUser(ctx context.Context, user, host string, preview bool) (*db.DDLResult, error) {
	sqlStr, err := buildDropUserSQL(user, host)
	if err != nil {
		return nil, err
	}
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: drop user: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) ChangePrivileges(ctx context.Context, req db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	sqlStr, err := buildPrivilegeSQL(req)
	if err != nil {
		return nil, err
	}
	if req.Preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: change privileges: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}

func (c *Conn) ListProcesses(ctx context.Context) ([]db.ProcessInfo, error) {
	rows, err := c.db.QueryContext(ctx, "SHOW FULL PROCESSLIST")
	if err != nil {
		return nil, fmt.Errorf("mysql: processlist: %w", err)
	}
	defer rows.Close()

	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}

	out := make([]db.ProcessInfo, 0)
	vals := make([]sql.NullString, len(cols))
	ptrs := make([]any, len(cols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}

	for rows.Next() {
		if err := rows.Scan(ptrs...); err != nil {
			return nil, fmt.Errorf("mysql: scan process row: %w", err)
		}
		var proc db.ProcessInfo
		for i, colName := range cols {
			v := vals[i].String
			switch strings.ToLower(colName) {
			case "id":
				proc.ID, _ = strconv.ParseUint(v, 10, 64)
			case "user":
				proc.User = v
			case "host":
				proc.Host = v
			case "db":
				proc.Database = v
			case "command":
				proc.Command = v
			case "time":
				proc.Time, _ = strconv.ParseInt(v, 10, 64)
			case "state":
				proc.State = v
			case "info":
				proc.Info = v
			}
		}
		out = append(out, proc)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate processlist: %w", err)
	}
	return out, nil
}

func (c *Conn) KillProcess(ctx context.Context, id uint64, queryOnly bool) error {
	if id == 0 {
		return fmt.Errorf("%w: process id must be positive", db.ErrInvalidInput)
	}
	stmt := fmt.Sprintf("KILL %d", id)
	if queryOnly {
		stmt = fmt.Sprintf("KILL QUERY %d", id)
	}
	if _, err := c.db.ExecContext(ctx, stmt); err != nil {
		return fmt.Errorf("mysql: kill process: %w", err)
	}
	return nil
}

func (c *Conn) ServerStatus(ctx context.Context) (*db.ServerStatus, error) {
	rows, err := c.db.QueryContext(ctx, "SHOW GLOBAL STATUS")
	if err != nil {
		return nil, fmt.Errorf("mysql: server status: %w", err)
	}
	defer rows.Close()

	metrics := make(map[string]string)
	for rows.Next() {
		var name, val string
		if err := rows.Scan(&name, &val); err != nil {
			return nil, fmt.Errorf("mysql: scan status: %w", err)
		}
		metrics[name] = val
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate status: %w", err)
	}

	parseMetric := func(key string) int64 {
		v, _ := strconv.ParseInt(metrics[key], 10, 64)
		return v
	}

	keySubset := map[string]string{}
	for _, k := range []string{
		"Uptime",
		"Threads_connected",
		"Threads_running",
		"Questions",
		"Queries",
		"Slow_queries",
		"Bytes_received",
		"Bytes_sent",
		"Connections",
		"Aborted_connects",
		"Innodb_buffer_pool_reads",
		"Innodb_buffer_pool_read_requests",
		"Open_tables",
	} {
		if val, ok := metrics[k]; ok {
			keySubset[k] = val
		}
	}

	return &db.ServerStatus{
		Metrics:          keySubset,
		UptimeSec:        parseMetric("Uptime"),
		ThreadsConnected: parseMetric("Threads_connected"),
		ThreadsRunning:   parseMetric("Threads_running"),
		Questions:        parseMetric("Questions"),
		SlowQueries:      parseMetric("Slow_queries"),
		BytesReceived:    parseMetric("Bytes_received"),
		BytesSent:        parseMetric("Bytes_sent"),
	}, nil
}

func (c *Conn) ListVariables(ctx context.Context, filter string) ([]db.ServerVariable, error) {
	// MySQL rejects `SHOW GLOBAL VARIABLES LIKE ?` in server-side prepared statements (Error 1064).
	// Fetch via text protocol and filter case-insensitively in Go.
	rows, err := c.db.QueryContext(ctx, "SHOW GLOBAL VARIABLES")
	if err != nil {
		return nil, fmt.Errorf("mysql: list variables: %w", err)
	}
	defer rows.Close()

	lowerFilter := strings.ToLower(strings.TrimSpace(filter))
	out := make([]db.ServerVariable, 0)
	for rows.Next() {
		var v db.ServerVariable
		if err := rows.Scan(&v.Name, &v.Value); err != nil {
			return nil, fmt.Errorf("mysql: scan variable: %w", err)
		}
		if lowerFilter != "" && !strings.Contains(strings.ToLower(v.Name), lowerFilter) {
			continue
		}
		out = append(out, v)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate variables: %w", err)
	}
	return out, nil
}

func (c *Conn) SetGlobalVariable(ctx context.Context, name, value string, preview bool) (*db.DDLResult, error) {
	sqlStr, err := buildSetGlobalVariableSQL(name, value)
	if err != nil {
		return nil, err
	}
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("mysql: set global variable: %w", err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}
