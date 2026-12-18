package postgres

import (
	"context"
	"errors"
	"fmt"
	"net"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"bayan/internal/db"
	sshtunnel "bayan/internal/db/ssh"
)

const (
	defaultPort   = 5432
	defaultSchema = "public"
)

func init() {
	db.Register(db.EnginePostgres, &Driver{})
}

// Driver implements db.Driver for PostgreSQL.
type Driver struct{}

func (d *Driver) Engine() string {
	return db.EnginePostgres
}

func resolveSchema(ctx context.Context, explicit string) string {
	if s := strings.TrimSpace(explicit); s != "" {
		return s
	}
	if s := strings.TrimSpace(db.SchemaFromContext(ctx)); s != "" {
		return s
	}
	return defaultSchema
}

func normalizeSocketDir(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	base := filepath.Base(trimmed)
	if strings.HasPrefix(base, ".s.PGSQL.") {
		return filepath.Dir(trimmed)
	}
	return trimmed
}

func mapTLSMode(tlsMode string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(tlsMode)) {
	case "", "preferred", "prefer":
		return "prefer", nil
	case "require", "skip-verify":
		return "require", nil
	case "true", "required", "verify-ca":
		return "verify-ca", nil
	case "verify-full":
		return "verify-full", nil
	case "false", "disabled", "off", "disable":
		return "disable", nil
	default:
		return "", fmt.Errorf("postgres: unsupported tls mode %q", tlsMode)
	}
}

func formatDSNValue(v string) string {
	repl := strings.NewReplacer(`\`, `\\`, `'`, `\'`)
	return "'" + repl.Replace(v) + "'"
}

// BuildDSN builds a libpq keyword/value connection string from cfg.
func BuildDSN(cfg db.ConnectionConfig, databaseOverride string) (string, error) {
	sslMode, err := mapTLSMode(cfg.TLS)
	if err != nil {
		return "", err
	}

	var parts []string
	if sock := normalizeSocketDir(cfg.Socket); sock != "" {
		parts = append(parts, "host="+formatDSNValue(sock))
		if cfg.Port > 0 {
			parts = append(parts, "port="+strconv.Itoa(cfg.Port))
		} else {
			parts = append(parts, "port="+strconv.Itoa(defaultPort))
		}
	} else {
		host := strings.TrimSpace(cfg.Host)
		if host == "" {
			return "", errors.New("postgres: host or socket is required")
		}
		port := cfg.Port
		if port <= 0 {
			port = defaultPort
		}
		parts = append(parts, "host="+formatDSNValue(host), "port="+strconv.Itoa(port))
	}

	dbName := strings.TrimSpace(databaseOverride)
	if dbName == "" {
		dbName = strings.TrimSpace(cfg.Database)
	}
	if dbName == "" {
		dbName = "postgres"
	}
	parts = append(parts, "dbname="+formatDSNValue(dbName))

	if u := strings.TrimSpace(cfg.Username); u != "" {
		parts = append(parts, "user="+formatDSNValue(u))
	}
	if cfg.Password != "" {
		parts = append(parts, "password="+formatDSNValue(cfg.Password))
	}

	parts = append(parts, "sslmode="+sslMode, "connect_timeout=10", "application_name=Bayan")
	return strings.Join(parts, " "), nil
}

// BuildPoolConfig creates a pgxpool.Config configured for optional SSH tunneling and Bayan TLS modes.
func BuildPoolConfig(cfg db.ConnectionConfig, databaseOverride string, tunnel *sshtunnel.Tunnel) (*pgxpool.Config, error) {
	if tunnel != nil && strings.TrimSpace(cfg.Host) == "" {
		return nil, errors.New("postgres: host is required when using SSH tunnel")
	}

	dsn, err := BuildDSN(cfg, databaseOverride)
	if err != nil {
		return nil, err
	}

	poolCfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("postgres: parse config: %w", err)
	}

	if tunnel != nil {
		dialFn := func(ctx context.Context, _ string, addr string) (net.Conn, error) {
			return tunnel.DialContext(ctx, addr)
		}
		lookupFn := func(_ context.Context, host string) ([]string, error) {
			return []string{host}, nil
		}
		poolCfg.ConnConfig.DialFunc = dialFn
		poolCfg.ConnConfig.LookupFunc = lookupFn
	}

	return poolCfg, nil
}

// Open dials and verifies a PostgreSQL connection pool, opening an SSH tunnel if configured.
func (d *Driver) Open(ctx context.Context, cfg db.ConnectionConfig) (db.Conn, error) {
	var tunnel *sshtunnel.Tunnel
	if cfg.SSH != nil && cfg.SSH.Enabled {
		var err error
		tunnel, err = sshtunnel.Open(ctx, *cfg.SSH)
		if err != nil {
			return nil, err
		}
	}

	cleanupTunnel := func() {
		if tunnel != nil {
			_ = tunnel.Close()
		}
	}

	candidates := initialDatabaseCandidates(cfg)
	var (
		pool       *pgxpool.Pool
		selectedDB string
		lastErr    error
	)

	for _, candidate := range candidates {
		poolCfg, err := BuildPoolConfig(cfg, candidate, tunnel)
		if err != nil {
			cleanupTunnel()
			return nil, err
		}
		poolCfg.MaxConns = 10
		poolCfg.MinConns = 0
		poolCfg.MaxConnIdleTime = 5 * time.Minute

		p, err := pgxpool.NewWithConfig(ctx, poolCfg)
		if err != nil {
			lastErr = err
			continue
		}
		if pingErr := p.Ping(ctx); pingErr != nil {
			p.Close()
			lastErr = pingErr
			var pgErr *pgconn.PgError
			if strings.TrimSpace(cfg.Database) == "" && errors.As(pingErr, &pgErr) && pgErr.Code == "3D000" {
				continue
			}
			cleanupTunnel()
			return nil, fmt.Errorf("postgres: ping: %w", pingErr)
		}
		pool = p
		selectedDB = candidate
		break
	}

	if pool == nil {
		cleanupTunnel()
		if lastErr != nil {
			return nil, fmt.Errorf("postgres: open: %w", lastErr)
		}
		return nil, errors.New("postgres: unable to connect to any database")
	}

	var versionStr string
	if err := pool.QueryRow(ctx, "SELECT version()").Scan(&versionStr); err != nil {
		pool.Close()
		cleanupTunnel()
		return nil, fmt.Errorf("postgres: detect version: %w", err)
	}

	var versionNum int
	_ = pool.QueryRow(ctx, "SHOW server_version_num").Scan(&versionNum)
	if versionNum == 0 {
		var verNumStr string
		if pool.QueryRow(ctx, "SELECT current_setting('server_version_num')").Scan(&verNumStr) == nil {
			versionNum, _ = strconv.Atoi(strings.TrimSpace(verNumStr))
		}
	}

	conn := &Conn{
		baseCfg:          cfg,
		tunnel:           tunnel,
		defaultDB:        selectedDB,
		maxOpen:          10,
		maxIdle:          2,
		pools:            map[string]*pgxpool.Pool{selectedDB: pool},
		version:          versionStr,
		serverVersionNum: versionNum,
		caps:             Capabilities(),
	}
	return conn, nil
}

func initialDatabaseCandidates(cfg db.ConnectionConfig) []string {
	if explicit := strings.TrimSpace(cfg.Database); explicit != "" {
		return []string{explicit}
	}
	seen := map[string]bool{}
	var out []string
	for _, c := range []string{"postgres", strings.TrimSpace(cfg.Username), "template1"} {
		if c != "" && !seen[c] {
			seen[c] = true
			out = append(out, c)
		}
	}
	return out
}

// QuoteIdentifier wraps an identifier in PostgreSQL double quotes, escaping embedded double quotes.
func QuoteIdentifier(ident string) string {
	return `"` + strings.ReplaceAll(ident, `"`, `""`) + `"`
}

func qualifiedRelation(schema, name string) string {
	s := strings.TrimSpace(schema)
	if s == "" {
		s = defaultSchema
	}
	return QuoteIdentifier(s) + "." + QuoteIdentifier(name)
}

// Capabilities returns the feature capability descriptor for PostgreSQL.
func Capabilities() db.Capabilities {
	return db.Capabilities{
		Engine:                    db.EnginePostgres,
		Hierarchy:                 "db-schema-table",
		IdentifierQuote:           `"`,
		DefaultPort:               defaultPort,
		SupportsUsers:             true,
		SupportsProcessList:       true,
		SupportsRoutines:          true,
		SupportsExplain:           true,
		SupportsShowDDL:           true,
		SupportsSchemas:           true,
		SupportsMaterializedViews: true,
		SupportsUserHost:          false,
		DDLViewLabel:              "Table DDL",
		SystemDatabases:           []string{"template0", "template1"},
		AvailablePrivileges: []string{
			"ALL PRIVILEGES", "SELECT", "INSERT", "UPDATE", "DELETE",
			"TRUNCATE", "REFERENCES", "TRIGGER", "USAGE", "CREATE",
			"CONNECT", "TEMPORARY",
		},
		MaintenanceActions: []db.MaintenanceAction{
			{ID: "vacuum", Label: "VACUUM", Description: "Reclaim dead tuple space for reuse without blocking concurrent queries"},
			{ID: "vacuum_analyze", Label: "VACUUM ANALYZE", Description: "Reclaim dead tuples and update planner statistics"},
			{ID: "vacuum_full", Label: "VACUUM FULL", Description: "Compact table and return disk space to OS (acquires exclusive lock)"},
			{ID: "analyze", Label: "ANALYZE", Description: "Update planner statistics for the query optimizer"},
			{ID: "reindex", Label: "REINDEX", Description: "Rebuild all indexes on the table to remove index bloat"},
		},
		DatabaseMaintenanceActions: []db.MaintenanceAction{
			{ID: "vacuum", Label: "VACUUM Database", Description: "Reclaim dead tuple space across all accessible tables"},
			{ID: "vacuum_analyze", Label: "VACUUM ANALYZE Database", Description: "Reclaim dead tuples and update planner statistics across the database"},
			{ID: "analyze", Label: "ANALYZE Database", Description: "Update planner statistics across the database"},
			{ID: "reindex", Label: "REINDEX Database", Description: "Rebuild all indexes in the database"},
		},
		TableOps: db.TableOpCapabilities{
			IgnoreForeignKeys: false,
			Cascade:           true,
			RestartIdentity:   true,
			IfExists:          true,
			SupportsTruncate:  true,
		},
		ExportOptions: db.ExportOptionCapabilities{
			DropTable:           true,
			DropCascade:         true,
			CreateIfNotExists:   true,
			CreateSchema:        true,
			CreateDatabase:      false,
			DisableForeignKeys:  true,
			LockTables:          false,
			InsertIgnore:        false,
			ReplaceInto:         false,
			OnConflictDoNothing: true,
			CopyData:            true,
			CompleteInserts:     true,
			SingleTransaction:   true,
			IncludeAutoInc:      false,
			ResetSequences:      true,
		},
	}
}

// Conn manages lazy per-database pgxpool connections over an optional SSH tunnel.
type Conn struct {
	baseCfg          db.ConnectionConfig
	tunnel           *sshtunnel.Tunnel
	defaultDB        string
	version          string
	serverVersionNum int
	caps             db.Capabilities

	mu      sync.RWMutex
	closed  bool
	maxOpen int
	maxIdle int
	pools   map[string]*pgxpool.Pool
}

func (c *Conn) resolveDBName(database string) string {
	trimmed := strings.TrimSpace(database)
	if trimmed != "" {
		return trimmed
	}
	return c.defaultDB
}

func (c *Conn) poolForDB(ctx context.Context, database string) (*pgxpool.Pool, error) {
	dbName := c.resolveDBName(database)

	c.mu.RLock()
	closed := c.closed
	p, ok := c.pools[dbName]
	maxOpen := c.maxOpen
	maxIdle := c.maxIdle
	c.mu.RUnlock()
	if closed {
		return nil, errors.New("postgres: connection closed")
	}
	if ok && p != nil {
		return p, nil
	}

	poolCfg, err := BuildPoolConfig(c.baseCfg, dbName, c.tunnel)
	if err != nil {
		return nil, err
	}
	if maxOpen > 0 {
		poolCfg.MaxConns = int32(maxOpen)
	}
	if maxIdle >= 0 {
		poolCfg.MinConns = int32(min(maxIdle, max(1, maxOpen)))
	}
	poolCfg.MaxConnIdleTime = 5 * time.Minute

	created, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return nil, fmt.Errorf("postgres: open database %q: %w", dbName, err)
	}
	if err := created.Ping(ctx); err != nil {
		created.Close()
		return nil, fmt.Errorf("postgres: connect database %q: %w", dbName, err)
	}

	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		created.Close()
		return nil, errors.New("postgres: connection closed")
	}
	if existing, exists := c.pools[dbName]; exists && existing != nil {
		c.mu.Unlock()
		created.Close()
		return existing, nil
	}
	c.pools[dbName] = created
	c.mu.Unlock()
	return created, nil
}

func (c *Conn) closePoolForDB(database string) {
	dbName := strings.TrimSpace(database)
	if dbName == "" {
		return
	}
	c.mu.Lock()
	p := c.pools[dbName]
	delete(c.pools, dbName)
	c.mu.Unlock()
	if p != nil {
		p.Close()
	}
}

func (c *Conn) maintenancePool(ctx context.Context, excludeDB string) (*pgxpool.Pool, error) {
	seen := map[string]bool{}
	candidates := []string{c.defaultDB, "postgres", "template1", strings.TrimSpace(c.baseCfg.Username)}
	var lastErr error
	for _, cand := range candidates {
		if cand == "" || cand == excludeDB || seen[cand] {
			continue
		}
		seen[cand] = true
		p, err := c.poolForDB(ctx, cand)
		if err == nil {
			return p, nil
		}
		lastErr = err
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return nil, fmt.Errorf("postgres: no maintenance database available")
}

// openDedicatedConn opens a short-lived *pgx.Conn with custom OnNotice handling (e.g. for VACUUM VERBOSE).
func (c *Conn) openDedicatedConn(ctx context.Context, database string, onNotice func(pgconn.Notice)) (*pgx.Conn, error) {
	dbName := c.resolveDBName(database)
	poolCfg, err := BuildPoolConfig(c.baseCfg, dbName, c.tunnel)
	if err != nil {
		return nil, err
	}
	connCfg := poolCfg.ConnConfig.Copy()
	if onNotice != nil {
		connCfg.OnNotice = func(_ *pgconn.PgConn, n *pgconn.Notice) {
			if n != nil {
				onNotice(*n)
			}
		}
	}
	return pgx.ConnectConfig(ctx, connCfg)
}

func (c *Conn) Ping(ctx context.Context) error {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return err
	}
	return p.Ping(ctx)
}

func (c *Conn) Close() error {
	c.mu.Lock()
	c.closed = true
	pools := make([]*pgxpool.Pool, 0, len(c.pools))
	for k, p := range c.pools {
		if p != nil {
			pools = append(pools, p)
		}
		delete(c.pools, k)
	}
	c.mu.Unlock()

	for _, p := range pools {
		p.Close()
	}
	if c.tunnel != nil {
		return c.tunnel.Close()
	}
	return nil
}

func (c *Conn) SetPoolLimits(maxOpen, maxIdle int) {
	c.mu.Lock()
	if maxOpen > 0 {
		c.maxOpen = maxOpen
	}
	if maxIdle >= 0 {
		c.maxIdle = maxIdle
	}
	c.mu.Unlock()
}

func (c *Conn) Capabilities() db.Capabilities {
	return c.caps
}

func (c *Conn) ServerVersion(ctx context.Context) (string, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return "", err
	}
	var v string
	if err := p.QueryRow(ctx, "SELECT version()").Scan(&v); err != nil {
		return "", err
	}
	return v, nil
}

func (c *Conn) QuoteIdentifier(ident string) string {
	return QuoteIdentifier(ident)
}

func (c *Conn) ListDatabases(ctx context.Context) ([]db.DatabaseInfo, error) {
	p, err := c.poolForDB(ctx, c.defaultDB)
	if err != nil {
		return nil, err
	}

	const q = `SELECT d.datname,
		       pg_encoding_to_char(d.encoding),
		       COALESCE(d.datcollate, ''),
		       COALESCE(pg_get_userbyid(d.datdba), ''),
		       CASE WHEN has_database_privilege(d.oid, 'CONNECT') THEN COALESCE(pg_database_size(d.oid), 0) ELSE 0 END,
		       d.datistemplate
		FROM pg_database d
		ORDER BY d.datistemplate, d.datname`

	rows, err := p.Query(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("postgres: list databases: %w", err)
	}
	defer rows.Close()

	out := make([]db.DatabaseInfo, 0)
	for rows.Next() {
		var info db.DatabaseInfo
		if err := rows.Scan(&info.Name, &info.Charset, &info.Collation, &info.Owner, &info.Size, &info.IsTemplate); err != nil {
			return nil, fmt.Errorf("postgres: scan database: %w", err)
		}
		out = append(out, info)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate databases: %w", err)
	}
	return out, nil
}

func (c *Conn) ListObjects(ctx context.Context, database string) (*db.DatabaseObjects, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}
	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return nil, err
	}

	const schemasQ = `SELECT n.nspname,
		       COALESCE(pg_get_userbyid(n.nspowner), ''),
		       (n.nspname IN ('pg_catalog', 'information_schema') OR n.nspname LIKE 'pg_%') AS is_sys
		FROM pg_namespace n
		WHERE n.nspname NOT LIKE 'pg_toast%'
		  AND n.nspname NOT LIKE 'pg_temp_%'
		ORDER BY CASE WHEN n.nspname = 'public' THEN 0 WHEN n.nspname IN ('pg_catalog', 'information_schema') THEN 2 ELSE 1 END, n.nspname`

	sRows, err := p.Query(ctx, schemasQ)
	if err != nil {
		return nil, fmt.Errorf("postgres: list schemas: %w", err)
	}
	defer sRows.Close()

	schemas := make([]db.SchemaInfo, 0)
	for sRows.Next() {
		var s db.SchemaInfo
		if err := sRows.Scan(&s.Name, &s.Owner, &s.IsSystem); err != nil {
			return nil, fmt.Errorf("postgres: scan schema: %w", err)
		}
		schemas = append(schemas, s)
	}
	if err := sRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate schemas: %w", err)
	}

	const objectsQ = `SELECT n.nspname,
		       c.relname,
		       c.relkind::text,
		       GREATEST(COALESCE(s.n_live_tup, c.reltuples::bigint, 0), 0),
		       COALESCE(s.n_dead_tup, 0),
		       CASE WHEN c.relkind IN ('r', 'p', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		            THEN COALESCE(pg_table_size(c.oid), 0) ELSE 0 END,
		       CASE WHEN c.relkind IN ('r', 'p', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		            THEN COALESCE(pg_indexes_size(c.oid), 0) ELSE 0 END,
		       CASE WHEN c.relkind IN ('r', 'p', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		            THEN COALESCE(pg_total_relation_size(c.oid), 0) ELSE 0 END,
		       COALESCE(to_char(GREATEST(s.last_vacuum, s.last_autovacuum) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), ''),
		       COALESCE(to_char(GREATEST(s.last_analyze, s.last_autoanalyze) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'), ''),
		       COALESCE(obj_description(c.oid, 'pg_class'), '')
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
		WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
		  AND n.nspname NOT LIKE 'pg_toast%'
		  AND n.nspname NOT LIKE 'pg_temp_%'
		ORDER BY n.nspname, c.relname`

	oRows, err := p.Query(ctx, objectsQ)
	if err != nil {
		return nil, fmt.Errorf("postgres: list objects: %w", err)
	}
	defer oRows.Close()

	objects := make([]db.ObjectSummary, 0)
	for oRows.Next() {
		var (
			schemaName, objName, relKind string
			rowCount, deadTuples         int64
			dataLen, indexLen, totalSize int64
			lastVac, lastAnl, comment    string
		)
		if err := oRows.Scan(
			&schemaName, &objName, &relKind,
			&rowCount, &deadTuples,
			&dataLen, &indexLen, &totalSize,
			&lastVac, &lastAnl, &comment,
		); err != nil {
			return nil, fmt.Errorf("postgres: scan object: %w", err)
		}
		objType := "table"
		switch relKind {
		case "v":
			objType = "view"
			rowCount = 0
		case "m":
			objType = "materialized_view"
		}
		objects = append(objects, db.ObjectSummary{
			Name:        objName,
			Schema:      schemaName,
			Type:        objType,
			Rows:        rowCount,
			DataLength:  dataLen,
			IndexLength: indexLen,
			TotalSize:   totalSize,
			DeadTuples:  deadTuples,
			LastVacuum:  lastVac,
			LastAnalyze: lastAnl,
			Comment:     comment,
		})
	}
	if err := oRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate objects: %w", err)
	}

	const colsQ = `SELECT n.nspname, c.relname, a.attname
		FROM pg_attribute a
		JOIN pg_class c ON c.oid = a.attrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
		  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
		  AND n.nspname NOT LIKE 'pg_toast%'
		  AND n.nspname NOT LIKE 'pg_temp_%'
		  AND a.attnum > 0
		  AND NOT a.attisdropped
		ORDER BY n.nspname, c.relname, a.attnum`

	cRows, err := p.Query(ctx, colsQ)
	if err != nil {
		return nil, fmt.Errorf("postgres: list columns: %w", err)
	}
	defer cRows.Close()

	colsMap := make(map[string][]string)
	for cRows.Next() {
		var schemaName, tblName, colName string
		if err := cRows.Scan(&schemaName, &tblName, &colName); err != nil {
			return nil, fmt.Errorf("postgres: scan column: %w", err)
		}
		qualKey := schemaName + "." + tblName
		colsMap[qualKey] = append(colsMap[qualKey], colName)
		if schemaName == defaultSchema {
			colsMap[tblName] = append(colsMap[tblName], colName)
		}
	}
	if err := cRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate columns: %w", err)
	}

	return &db.DatabaseObjects{
		Database: dbName,
		Schemas:  schemas,
		Objects:  objects,
		Columns:  colsMap,
	}, nil
}

func (c *Conn) GetTableSchema(ctx context.Context, database, table string) (*db.TableSchema, error) {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return nil, err
	}
	tblName, err := validateIdentifier(table)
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

	schema := &db.TableSchema{
		Database:    dbName,
		Schema:      schemaName,
		Name:        tblName,
		Columns:     make([]db.ColumnInfo, 0),
		Indexes:     make([]db.IndexInfo, 0),
		ForeignKeys: make([]db.ForeignKeyInfo, 0),
	}

	var relOID uint32
	var relKind string
	const metaQ = `SELECT c.oid, c.relkind::text, COALESCE(obj_description(c.oid, 'pg_class'), '')
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')`
	if err := p.QueryRow(ctx, metaQ, schemaName, tblName).Scan(&relOID, &relKind, &schema.Comment); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fmt.Errorf("%w: relation %s.%s not found in database %s", db.ErrInvalidInput, schemaName, tblName, dbName)
		}
		return nil, fmt.Errorf("postgres: get table metadata: %w", err)
	}

	const colsQ = `SELECT a.attname,
		       pg_catalog.format_type(a.atttypid, a.atttypmod),
		       NOT a.attnotnull,
		       pg_get_expr(d.adbin, d.adrelid),
		       a.attidentity::text,
		       a.attgenerated::text,
		       COALESCE(col_description(a.attrelid, a.attnum), '')
		FROM pg_attribute a
		LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
		WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
		ORDER BY a.attnum`

	colRows, err := p.Query(ctx, colsQ, relOID)
	if err != nil {
		return nil, fmt.Errorf("postgres: get columns: %w", err)
	}
	defer colRows.Close()

	for colRows.Next() {
		var col db.ColumnInfo
		var defExpr *string
		var identity, generated string
		if err := colRows.Scan(&col.Name, &col.Type, &col.Nullable, &defExpr, &identity, &generated, &col.Comment); err != nil {
			return nil, fmt.Errorf("postgres: scan column: %w", err)
		}
		if defExpr != nil {
			col.Default = defExpr
		}
		switch identity {
		case "a":
			col.AutoIncrement = true
			col.Extra = "GENERATED ALWAYS AS IDENTITY"
		case "d":
			col.AutoIncrement = true
			col.Extra = "GENERATED BY DEFAULT AS IDENTITY"
		default:
			if defExpr != nil && strings.HasPrefix(strings.ToLower(strings.TrimSpace(*defExpr)), "nextval(") {
				col.AutoIncrement = true
				col.Extra = "serial"
			}
		}
		if generated == "s" {
			col.Extra = "GENERATED ALWAYS AS (...) STORED"
		}
		schema.Columns = append(schema.Columns, col)
	}
	if err := colRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate columns: %w", err)
	}

	const idxQ = `SELECT ic.relname,
		       i.indisunique,
		       i.indisprimary,
		       UPPER(am.amname),
		       COALESCE(
		         (SELECT array_agg(COALESCE(a.attname, pg_get_indexdef(i.indexrelid, k.ord::int, true)) ORDER BY k.ord)
		          FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
		          LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum AND k.attnum > 0),
		         ARRAY[]::text[]
		       )
		FROM pg_index i
		JOIN pg_class ic ON ic.oid = i.indexrelid
		JOIN pg_am am ON am.oid = ic.relam
		WHERE i.indrelid = $1
		ORDER BY i.indisprimary DESC, ic.relname`

	idxRows, err := p.Query(ctx, idxQ, relOID)
	if err != nil {
		return nil, fmt.Errorf("postgres: get indexes: %w", err)
	}
	defer idxRows.Close()

	pkCols := make(map[string]bool)
	for idxRows.Next() {
		var idx db.IndexInfo
		if err := idxRows.Scan(&idx.Name, &idx.Unique, &idx.Primary, &idx.Type, &idx.Columns); err != nil {
			return nil, fmt.Errorf("postgres: scan index: %w", err)
		}
		if idx.Primary {
			for _, colName := range idx.Columns {
				pkCols[colName] = true
			}
		}
		schema.Indexes = append(schema.Indexes, idx)
	}
	if err := idxRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate indexes: %w", err)
	}

	for i := range schema.Columns {
		if pkCols[schema.Columns[i].Name] {
			schema.Columns[i].Key = "PRI"
		}
	}

	const fkQ = `SELECT con.conname,
		       src_att.attname,
		       ref_ns.nspname,
		       ref_cls.relname,
		       ref_att.attname,
		       con.confupdtype::text,
		       con.confdeltype::text
		FROM pg_constraint con
		JOIN pg_class ref_cls ON ref_cls.oid = con.confrelid
		JOIN pg_namespace ref_ns ON ref_ns.oid = ref_cls.relnamespace
		JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS cols(src_attnum, ref_attnum, ord) ON true
		JOIN pg_attribute src_att ON src_att.attrelid = con.conrelid AND src_att.attnum = cols.src_attnum
		JOIN pg_attribute ref_att ON ref_att.attrelid = con.confrelid AND ref_att.attnum = cols.ref_attnum
		WHERE con.conrelid = $1 AND con.contype = 'f'
		ORDER BY con.conname, cols.ord`

	fkRows, err := p.Query(ctx, fkQ, relOID)
	if err != nil {
		return nil, fmt.Errorf("postgres: get foreign keys: %w", err)
	}
	defer fkRows.Close()

	for fkRows.Next() {
		var fk db.ForeignKeyInfo
		var refSchema, refTable, updCode, delCode string
		if err := fkRows.Scan(&fk.Name, &fk.Column, &refSchema, &refTable, &fk.ReferencedColumn, &updCode, &delCode); err != nil {
			return nil, fmt.Errorf("postgres: scan foreign key: %w", err)
		}
		if refSchema != "" && refSchema != schemaName {
			fk.ReferencedTable = refSchema + "." + refTable
		} else {
			fk.ReferencedTable = refTable
		}
		fk.OnUpdate = decodeFKAction(updCode)
		fk.OnDelete = decodeFKAction(delCode)
		schema.ForeignKeys = append(schema.ForeignKeys, fk)
	}
	if err := fkRows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate foreign keys: %w", err)
	}

	return schema, nil
}

func decodeFKAction(code string) string {
	switch code {
	case "a":
		return "NO ACTION"
	case "r":
		return "RESTRICT"
	case "c":
		return "CASCADE"
	case "n":
		return "SET NULL"
	case "d":
		return "SET DEFAULT"
	default:
		return ""
	}
}
