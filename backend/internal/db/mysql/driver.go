package mysql

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	mysqldrv "github.com/go-sql-driver/mysql"

	"woodb/internal/db"
	sshtunnel "woodb/internal/db/ssh"
)

const defaultPort = 3306

func init() {
	db.Register(db.EngineMySQL, &Driver{engine: db.EngineMySQL})
	db.Register(db.EngineMariaDB, &Driver{engine: db.EngineMariaDB})
}

// Driver implements db.Driver for MySQL and MariaDB.
type Driver struct {
	engine string
}

func (d *Driver) Engine() string {
	return d.engine
}

// BuildDSN converts a ConnectionConfig into a go-sql-driver/mysql DSN string.
func BuildDSN(cfg db.ConnectionConfig) (string, error) {
	return buildDSN(cfg, "")
}

func buildDSN(cfg db.ConnectionConfig, overrideNet string) (string, error) {
	return buildDSNWithOptions(cfg, overrideNet, true, 30*time.Second)
}

func buildExportDSN(cfg db.ConnectionConfig, overrideNet string) (string, error) {
	return buildDSNWithOptions(cfg, overrideNet, false, 5*time.Minute)
}

func buildDSNWithOptions(cfg db.ConnectionConfig, overrideNet string, parseTime bool, readTimeout time.Duration) (string, error) {
	mc := mysqldrv.NewConfig()
	mc.User = cfg.Username
	mc.Passwd = cfg.Password
	mc.DBName = cfg.Database
	mc.ParseTime = parseTime
	mc.Timeout = 10 * time.Second
	mc.ReadTimeout = readTimeout
	mc.WriteTimeout = 30 * time.Second
	mc.AllowNativePasswords = true

	if overrideNet != "" {
		host := strings.TrimSpace(cfg.Host)
		if host == "" {
			return "", errors.New("mysql: host is required when using SSH tunnel")
		}
		port := cfg.Port
		if port <= 0 {
			port = defaultPort
		}
		mc.Net = overrideNet
		mc.Addr = net.JoinHostPort(host, strconv.Itoa(port))
	} else if strings.TrimSpace(cfg.Socket) != "" {
		mc.Net = "unix"
		mc.Addr = strings.TrimSpace(cfg.Socket)
	} else {
		host := strings.TrimSpace(cfg.Host)
		if host == "" {
			return "", errors.New("mysql: host or socket is required")
		}
		port := cfg.Port
		if port <= 0 {
			port = defaultPort
		}
		mc.Net = "tcp"
		mc.Addr = net.JoinHostPort(host, strconv.Itoa(port))
	}

	switch strings.ToLower(strings.TrimSpace(cfg.TLS)) {
	case "", "preferred":
		mc.TLSConfig = "preferred"
	case "true", "required", "verify-ca", "verify-full":
		mc.TLSConfig = "true"
	case "skip-verify":
		mc.TLSConfig = "skip-verify"
	case "false", "disabled", "off":
		mc.TLSConfig = "false"
	default:
		return "", fmt.Errorf("mysql: unsupported tls mode %q", cfg.TLS)
	}

	return mc.FormatDSN(), nil
}

// Open dials and verifies a MySQL/MariaDB database pool, opening an SSH tunnel if configured.
func (d *Driver) Open(ctx context.Context, cfg db.ConnectionConfig) (db.Conn, error) {
	var (
		tunnel  *sshtunnel.Tunnel
		dialNet string
	)

	if cfg.SSH != nil && cfg.SSH.Enabled {
		var err error
		tunnel, err = sshtunnel.Open(ctx, *cfg.SSH)
		if err != nil {
			return nil, err
		}
		dialNet = uniqueSSHNetName()
		mysqldrv.RegisterDialContext(dialNet, tunnel.DialContext)
	}

	cleanupTunnel := func() {
		if dialNet != "" {
			mysqldrv.DeregisterDialContext(dialNet)
		}
		if tunnel != nil {
			_ = tunnel.Close()
		}
	}

	dsn, err := buildDSN(cfg, dialNet)
	if err != nil {
		cleanupTunnel()
		return nil, err
	}

	exportDSN, err := buildExportDSN(cfg, dialNet)
	if err != nil {
		cleanupTunnel()
		return nil, err
	}

	sqlDB, err := sql.Open("mysql", dsn)
	if err != nil {
		cleanupTunnel()
		return nil, fmt.Errorf("mysql: open: %w", err)
	}

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		cleanupTunnel()
		return nil, fmt.Errorf("mysql: ping: %w", err)
	}

	var versionStr string
	if err := sqlDB.QueryRowContext(ctx, "SELECT VERSION()").Scan(&versionStr); err != nil {
		_ = sqlDB.Close()
		cleanupTunnel()
		return nil, fmt.Errorf("mysql: detect version: %w", err)
	}

	conn := &Conn{
		db:        sqlDB,
		exportDSN: exportDSN,
		tunnel:    tunnel,
		dialNet:   dialNet,
		version:   versionStr,
		caps:      CapabilitiesFromVersion(versionStr),
	}
	conn.SetPoolLimits(10, 2)
	return conn, nil
}

func uniqueSSHNetName() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return "ssh-" + hex.EncodeToString(b[:])
}

// QuoteIdentifier wraps an identifier in MySQL backticks, escaping embedded backticks.
func QuoteIdentifier(ident string) string {
	return "`" + strings.ReplaceAll(ident, "`", "``") + "`"
}

// CapabilitiesFromVersion derives engine capabilities from SELECT VERSION() output.
func CapabilitiesFromVersion(version string) db.Capabilities {
	engine := db.EngineMySQL
	if strings.Contains(strings.ToLower(version), "mariadb") {
		engine = db.EngineMariaDB
	}
	return db.Capabilities{
		Engine:              engine,
		Hierarchy:           "db-table",
		IdentifierQuote:     "`",
		DefaultPort:         3306,
		SupportsUsers:       true,
		SupportsProcessList: true,
		SupportsRoutines:    true,
		SupportsExplain:     true,
		SupportsShowDDL:     true,
		SupportsUserHost:    true,
		DDLViewLabel:        "SHOW CREATE TABLE",
		SystemDatabases:     []string{"information_schema", "mysql", "performance_schema", "sys"},
		AvailablePrivileges: []string{
			"ALL PRIVILEGES", "SELECT", "INSERT", "UPDATE", "DELETE",
			"CREATE", "ALTER", "DROP", "INDEX", "REFERENCES",
			"CREATE VIEW", "SHOW VIEW", "CREATE ROUTINE", "ALTER ROUTINE",
			"EXECUTE", "TRIGGER", "EVENT",
		},
		MaintenanceActions: []db.MaintenanceAction{
			{ID: "optimize", Label: "Optimize Table", Description: "Reclaim unused space and defragment data/index pages"},
			{ID: "analyze", Label: "Analyze Table", Description: "Update index cardinality statistics for the query optimizer"},
			{ID: "check", Label: "Check Table", Description: "Verify table and index integrity", ReadOnly: true},
			{ID: "repair", Label: "Repair Table", Description: "Repair corrupted MyISAM/ARCHIVE/CSV tables"},
		},
		TableOps: db.TableOpCapabilities{
			IgnoreForeignKeys: true,
			IfExists:          true,
			SupportsTruncate:  true,
		},
		ExportOptions: db.ExportOptionCapabilities{
			DropTable:          true,
			CreateIfNotExists:  true,
			CreateDatabase:     true,
			DisableForeignKeys: true,
			LockTables:         true,
			InsertIgnore:       true,
			ReplaceInto:        true,
			CompleteInserts:    true,
			SingleTransaction:  true,
			IncludeAutoInc:     true,
		},
	}
}

// Conn wraps a *sql.DB connection pool for MySQL/MariaDB.
type Conn struct {
	db        *sql.DB
	exportDSN string
	tunnel    *sshtunnel.Tunnel
	dialNet   string
	mu        sync.RWMutex
	version   string
	caps      db.Capabilities
}

// openExportDB opens a dedicated raw-wire pool (ParseTime=false) for streaming exports.
// It falls back cleanly to c.db if exportDSN is unset or if opening extra connections fails.
func (c *Conn) openExportDB(ctx context.Context, maxConns int) (*sql.DB, bool, func()) {
	if c.exportDSN == "" {
		return c.db, true, func() {}
	}
	if maxConns <= 0 {
		maxConns = 1
	}
	edb, err := sql.Open("mysql", c.exportDSN)
	if err != nil {
		return c.db, true, func() {}
	}
	edb.SetMaxOpenConns(maxConns)
	edb.SetMaxIdleConns(maxConns)
	edb.SetConnMaxIdleTime(30 * time.Second)

	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	pingErr := edb.PingContext(pingCtx)
	cancel()
	if pingErr != nil {
		_ = edb.Close()
		return c.db, true, func() {}
	}
	return edb, false, func() { _ = edb.Close() }
}

func (c *Conn) Ping(ctx context.Context) error {
	return c.db.PingContext(ctx)
}

func (c *Conn) Close() error {
	err := c.db.Close()
	if c.dialNet != "" {
		mysqldrv.DeregisterDialContext(c.dialNet)
	}
	if c.tunnel != nil {
		if tErr := c.tunnel.Close(); err == nil {
			err = tErr
		}
	}
	return err
}

func (c *Conn) SetPoolLimits(maxOpen, maxIdle int) {
	if maxOpen > 0 {
		c.db.SetMaxOpenConns(maxOpen)
	}
	if maxIdle >= 0 {
		c.db.SetMaxIdleConns(maxIdle)
	}
	c.db.SetConnMaxIdleTime(5 * time.Minute)
}

func (c *Conn) Capabilities() db.Capabilities {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.caps
}

func (c *Conn) ServerVersion(ctx context.Context) (string, error) {
	var v string
	if err := c.db.QueryRowContext(ctx, "SELECT VERSION()").Scan(&v); err != nil {
		return "", err
	}
	return v, nil
}

func (c *Conn) ListDatabases(ctx context.Context) ([]db.DatabaseInfo, error) {
	const q = `SELECT SCHEMA_NAME, DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME
		FROM INFORMATION_SCHEMA.SCHEMATA
		ORDER BY SCHEMA_NAME`
	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("mysql: list databases: %w", err)
	}
	defer rows.Close()

	var out []db.DatabaseInfo
	for rows.Next() {
		var name, charset, collation sql.NullString
		if err := rows.Scan(&name, &charset, &collation); err != nil {
			return nil, fmt.Errorf("mysql: scan database: %w", err)
		}
		out = append(out, db.DatabaseInfo{
			Name:      name.String,
			Charset:   charset.String,
			Collation: collation.String,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate databases: %w", err)
	}
	return out, nil
}

func (c *Conn) ListObjects(ctx context.Context, database string) (*db.DatabaseObjects, error) {
	if strings.TrimSpace(database) == "" {
		return nil, fmt.Errorf("%w: database is required", db.ErrInvalidInput)
	}

	const tablesQuery = `SELECT TABLE_NAME,
		       TABLE_TYPE,
		       COALESCE(ENGINE, ''),
		       COALESCE(TABLE_ROWS, 0),
		       COALESCE(DATA_LENGTH, 0),
		       COALESCE(INDEX_LENGTH, 0),
		       COALESCE(DATA_FREE, 0),
		       COALESCE(TABLE_COLLATION, ''),
		       AUTO_INCREMENT,
		       COALESCE(DATE_FORMAT(CREATE_TIME, '%Y-%m-%d %H:%i:%s'), ''),
		       COALESCE(DATE_FORMAT(UPDATE_TIME, '%Y-%m-%d %H:%i:%s'), ''),
		       COALESCE(TABLE_COMMENT, '')
		FROM INFORMATION_SCHEMA.TABLES
		WHERE TABLE_SCHEMA = ?
		ORDER BY TABLE_NAME`

	rows, err := c.db.QueryContext(ctx, tablesQuery, database)
	if err != nil {
		return nil, fmt.Errorf("mysql: list objects: %w", err)
	}
	defer rows.Close()

	objects := make([]db.ObjectSummary, 0)
	for rows.Next() {
		var name, tableType, engine, collation, createTime, updateTime, comment string
		var rowCount, dataLen, indexLen, dataFree int64
		var autoInc sql.NullInt64
		if err := rows.Scan(
			&name,
			&tableType,
			&engine,
			&rowCount,
			&dataLen,
			&indexLen,
			&dataFree,
			&collation,
			&autoInc,
			&createTime,
			&updateTime,
			&comment,
		); err != nil {
			return nil, fmt.Errorf("mysql: scan object: %w", err)
		}
		objType := "table"
		totalSize := dataLen + indexLen
		if strings.EqualFold(tableType, "VIEW") {
			objType = "view"
			dataLen = 0
			indexLen = 0
			dataFree = 0
			totalSize = 0
		}
		var autoIncPtr *int64
		if autoInc.Valid {
			val := autoInc.Int64
			autoIncPtr = &val
		}
		objects = append(objects, db.ObjectSummary{
			Name:          name,
			Type:          objType,
			Engine:        engine,
			Rows:          rowCount,
			DataLength:    dataLen,
			IndexLength:   indexLen,
			DataFree:      dataFree,
			TotalSize:     totalSize,
			Collation:     collation,
			AutoIncrement: autoIncPtr,
			CreateTime:    createTime,
			UpdateTime:    updateTime,
			Comment:       comment,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate objects: %w", err)
	}

	const colsQuery = `SELECT TABLE_NAME, COLUMN_NAME
		FROM INFORMATION_SCHEMA.COLUMNS
		WHERE TABLE_SCHEMA = ?
		ORDER BY TABLE_NAME, ORDINAL_POSITION`

	colRows, err := c.db.QueryContext(ctx, colsQuery, database)
	if err != nil {
		return nil, fmt.Errorf("mysql: list columns for objects: %w", err)
	}
	defer colRows.Close()

	colsMap := make(map[string][]string)
	for colRows.Next() {
		var tblName, colName string
		if err := colRows.Scan(&tblName, &colName); err != nil {
			return nil, fmt.Errorf("mysql: scan object column: %w", err)
		}
		colsMap[tblName] = append(colsMap[tblName], colName)
	}
	if err := colRows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate object columns: %w", err)
	}

	return &db.DatabaseObjects{
		Database: database,
		Objects:  objects,
		Columns:  colsMap,
	}, nil
}

func (c *Conn) GetTableSchema(ctx context.Context, database, table string) (*db.TableSchema, error) {
	if strings.TrimSpace(database) == "" || strings.TrimSpace(table) == "" {
		return nil, fmt.Errorf("%w: database and table are required", db.ErrInvalidInput)
	}

	schema := &db.TableSchema{
		Database:    database,
		Name:        table,
		Columns:     make([]db.ColumnInfo, 0),
		Indexes:     make([]db.IndexInfo, 0),
		ForeignKeys: make([]db.ForeignKeyInfo, 0),
	}

	const tableMetaQ = `SELECT COALESCE(ENGINE, ''), COALESCE(TABLE_COLLATION, ''), COALESCE(TABLE_COMMENT, '')
		FROM INFORMATION_SCHEMA.TABLES
		WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`
	err := c.db.QueryRowContext(ctx, tableMetaQ, database, table).Scan(
		&schema.Engine,
		&schema.Collation,
		&schema.Comment,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: table %s.%s not found", db.ErrInvalidInput, database, table)
		}
		return nil, fmt.Errorf("mysql: get table metadata: %w", err)
	}

	const colsQ = `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT,
		       COALESCE(COLUMN_KEY, ''), COALESCE(EXTRA, ''), COALESCE(COLUMN_COMMENT, '')
		FROM INFORMATION_SCHEMA.COLUMNS
		WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
		ORDER BY ORDINAL_POSITION`
	colRows, err := c.db.QueryContext(ctx, colsQ, database, table)
	if err != nil {
		return nil, fmt.Errorf("mysql: get table columns: %w", err)
	}
	defer colRows.Close()

	for colRows.Next() {
		var col db.ColumnInfo
		var isNullable string
		var colDefault sql.NullString
		if err := colRows.Scan(
			&col.Name,
			&col.Type,
			&isNullable,
			&colDefault,
			&col.Key,
			&col.Extra,
			&col.Comment,
		); err != nil {
			return nil, fmt.Errorf("mysql: scan column: %w", err)
		}
		col.Nullable = strings.EqualFold(isNullable, "YES")
		if colDefault.Valid {
			val := colDefault.String
			col.Default = &val
		}
		col.AutoIncrement = strings.Contains(strings.ToLower(col.Extra), "auto_increment")
		schema.Columns = append(schema.Columns, col)
	}
	if err := colRows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate columns: %w", err)
	}

	const idxQ = `SELECT INDEX_NAME, COLUMN_NAME, NON_UNIQUE, COALESCE(INDEX_TYPE, '')
		FROM INFORMATION_SCHEMA.STATISTICS
		WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
		ORDER BY INDEX_NAME, SEQ_IN_INDEX`
	idxRows, err := c.db.QueryContext(ctx, idxQ, database, table)
	if err != nil {
		return nil, fmt.Errorf("mysql: get table indexes: %w", err)
	}
	defer idxRows.Close()

	idxByName := make(map[string]*db.IndexInfo)
	var idxOrder []string
	for idxRows.Next() {
		var name, colName, idxType string
		var nonUnique int
		if err := idxRows.Scan(&name, &colName, &nonUnique, &idxType); err != nil {
			return nil, fmt.Errorf("mysql: scan index: %w", err)
		}
		info, exists := idxByName[name]
		if !exists {
			info = &db.IndexInfo{
				Name:    name,
				Unique:  nonUnique == 0,
				Primary: strings.EqualFold(name, "PRIMARY"),
				Type:    idxType,
			}
			idxByName[name] = info
			idxOrder = append(idxOrder, name)
		}
		info.Columns = append(info.Columns, colName)
	}
	if err := idxRows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate indexes: %w", err)
	}
	for _, name := range idxOrder {
		schema.Indexes = append(schema.Indexes, *idxByName[name])
	}

	const fkQ = `SELECT kcu.CONSTRAINT_NAME, kcu.COLUMN_NAME,
		       kcu.REFERENCED_TABLE_NAME, kcu.REFERENCED_COLUMN_NAME,
		       COALESCE(rc.UPDATE_RULE, ''), COALESCE(rc.DELETE_RULE, '')
		FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS kcu
		LEFT JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS AS rc
		  ON rc.CONSTRAINT_SCHEMA = kcu.CONSTRAINT_SCHEMA
		 AND rc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
		 AND rc.TABLE_NAME = kcu.TABLE_NAME
		WHERE kcu.TABLE_SCHEMA = ?
		  AND kcu.TABLE_NAME = ?
		  AND kcu.REFERENCED_TABLE_NAME IS NOT NULL
		ORDER BY kcu.CONSTRAINT_NAME, kcu.ORDINAL_POSITION`
	fkRows, err := c.db.QueryContext(ctx, fkQ, database, table)
	if err != nil {
		return nil, fmt.Errorf("mysql: get foreign keys: %w", err)
	}
	defer fkRows.Close()

	for fkRows.Next() {
		var fk db.ForeignKeyInfo
		if err := fkRows.Scan(
			&fk.Name,
			&fk.Column,
			&fk.ReferencedTable,
			&fk.ReferencedColumn,
			&fk.OnUpdate,
			&fk.OnDelete,
		); err != nil {
			return nil, fmt.Errorf("mysql: scan foreign key: %w", err)
		}
		schema.ForeignKeys = append(schema.ForeignKeys, fk)
	}
	if err := fkRows.Err(); err != nil {
		return nil, fmt.Errorf("mysql: iterate foreign keys: %w", err)
	}

	return schema, nil
}

func (c *Conn) QuoteIdentifier(ident string) string {
	return QuoteIdentifier(ident)
}
