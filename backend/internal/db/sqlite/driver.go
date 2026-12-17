package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	_ "modernc.org/sqlite"

	"woodb/internal/db"
)

const defaultDatabaseName = "main"

var memDBCounter atomic.Uint64

func init() {
	db.Register(db.EngineSQLite, &Driver{})
}

// Driver implements db.Driver for embedded SQLite 3 databases via modernc.org/sqlite.
type Driver struct{}

func (d *Driver) Engine() string {
	return db.EngineSQLite
}

func (d *Driver) Open(ctx context.Context, cfg db.ConnectionConfig) (db.Conn, error) {
	dbPath := strings.TrimSpace(cfg.Database)
	if dbPath == "" {
		return nil, fmt.Errorf("%w: sqlite database file path is required", db.ErrInvalidInput)
	}
	if strings.ContainsRune(dbPath, 0) {
		return nil, fmt.Errorf("%w: sqlite database path contains NUL byte", db.ErrInvalidInput)
	}

	isMemory := strings.EqualFold(dbPath, ":memory:")
	if isMemory && cfg.ReadOnly {
		return nil, fmt.Errorf("%w: in-memory sqlite databases cannot be opened read-only", db.ErrInvalidInput)
	}

	resolvedPath := ":memory:"
	if !isMemory {
		absPath, err := filepath.Abs(dbPath)
		if err != nil {
			return nil, fmt.Errorf("sqlite: resolve path %q: %w", dbPath, err)
		}
		info, statErr := os.Stat(absPath)
		if statErr == nil {
			if info.IsDir() {
				return nil, fmt.Errorf("%w: sqlite path %q is a directory", db.ErrInvalidInput, absPath)
			}
		} else if errors.Is(statErr, os.ErrNotExist) {
			if cfg.ReadOnly {
				return nil, fmt.Errorf("%w: sqlite database file %q does not exist (cannot create in read-only mode)", db.ErrInvalidInput, absPath)
			}
			if !cfg.CreateIfMissing {
				return nil, fmt.Errorf("%w: sqlite database file %q does not exist (enable \"Create file if missing\" to create it)", db.ErrInvalidInput, absPath)
			}
			parent := filepath.Dir(absPath)
			pInfo, pErr := os.Stat(parent)
			if pErr != nil {
				return nil, fmt.Errorf("sqlite: parent directory %q: %w", parent, pErr)
			}
			if !pInfo.IsDir() {
				return nil, fmt.Errorf("%w: parent path %q is not a directory", db.ErrInvalidInput, parent)
			}
		} else {
			return nil, fmt.Errorf("sqlite: inspect path %q: %w", absPath, statErr)
		}
		resolvedPath = absPath
	}

	dsn := buildSQLiteDSN(resolvedPath, cfg.ReadOnly, cfg.CreateIfMissing)
	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("sqlite: open %q: %w", resolvedPath, err)
	}

	// SQLite handles concurrent writers best through a single serialized pool connection per session.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)

	if err := sqlDB.PingContext(ctx); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("sqlite: ping %q: %w", resolvedPath, err)
	}

	var version string
	if err := sqlDB.QueryRowContext(ctx, "SELECT sqlite_version()").Scan(&version); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("sqlite: read version: %w", err)
	}
	if !isMemory {
		var masterCount int
		if err := sqlDB.QueryRowContext(ctx, "SELECT COUNT(*) FROM sqlite_master").Scan(&masterCount); err != nil {
			_ = sqlDB.Close()
			return nil, fmt.Errorf("sqlite: verify database %q: %w", resolvedPath, err)
		}
	}

	return &Conn{
		db:       sqlDB,
		cfg:      cfg,
		filePath: resolvedPath,
		version:  version,
	}, nil
}

func buildSQLiteDSN(resolvedPath string, readOnly, createIfMissing bool) string {
	q := url.Values{}
	q.Add("_pragma", "foreign_keys(1)")
	q.Add("_pragma", "busy_timeout(5000)")
	if readOnly {
		q.Add("_pragma", "query_only(1)")
	}

	if resolvedPath == ":memory:" {
		id := memDBCounter.Add(1)
		q.Set("mode", "memory")
		q.Set("cache", "shared")
		return fmt.Sprintf("file:woodb_mem_%d?%s", id, q.Encode())
	}

	switch {
	case readOnly:
		q.Set("mode", "ro")
	case createIfMissing:
		q.Set("mode", "rwc")
	default:
		q.Set("mode", "rw")
	}

	slash := filepath.ToSlash(resolvedPath)
	if !strings.HasPrefix(slash, "/") {
		slash = "/" + slash
	}
	u := url.URL{
		Scheme:   "file",
		Path:     slash,
		RawQuery: q.Encode(),
	}
	return u.String()
}

// Conn implements db.Conn and db.DatabaseMaintenanceManager for SQLite 3.
type Conn struct {
	db       *sql.DB
	cfg      db.ConnectionConfig
	filePath string
	version  string

	mu     sync.RWMutex
	closed bool
}

func (c *Conn) Ping(ctx context.Context) error {
	c.mu.RLock()
	closed := c.closed
	c.mu.RUnlock()
	if closed {
		return errors.New("sqlite: connection closed")
	}
	return c.db.PingContext(ctx)
}

func (c *Conn) Close() error {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return nil
	}
	c.closed = true
	c.mu.Unlock()
	return c.db.Close()
}

func (c *Conn) ServerVersion(ctx context.Context) (string, error) {
	var ver string
	if err := c.db.QueryRowContext(ctx, "SELECT sqlite_version()").Scan(&ver); err != nil {
		return "", fmt.Errorf("sqlite: server version: %w", err)
	}
	return "SQLite " + ver, nil
}

func (c *Conn) SetPoolLimits(_, _ int) {
	// Keep SQLite serialized on 1 pooled connection to prevent SQLITE_BUSY across connections
	// and preserve per-connection PRAGMAs consistently.
	c.db.SetMaxOpenConns(1)
	c.db.SetMaxIdleConns(1)
}

func (c *Conn) Capabilities() db.Capabilities {
	return db.Capabilities{
		Engine:                    db.EngineSQLite,
		Hierarchy:                 "db-table",
		IdentifierQuote:           `"`,
		DefaultPort:               0,
		SupportsUsers:             false,
		SupportsProcessList:       false,
		SupportsRoutines:          false,
		SupportsExplain:           true,
		SupportsShowDDL:           true,
		SupportsSchemas:           false,
		SupportsMaterializedViews: false,
		SupportsUserHost:          false,
		DDLViewLabel:              "SQLite Schema DDL",
		SystemDatabases:           []string{"temp"},
		MaintenanceActions: []db.MaintenanceAction{
			{ID: "analyze", Label: "ANALYZE", Description: "Gather query planner statistics for this table"},
			{ID: "reindex", Label: "REINDEX", Description: "Rebuild all indexes on this table"},
			{ID: "integrity_check", Label: "Integrity Check", Description: "Run PRAGMA integrity_check on the database", ReadOnly: true},
			{ID: "foreign_key_check", Label: "Foreign Key Check", Description: "Check foreign key constraints on this table", ReadOnly: true},
		},
		DatabaseMaintenanceActions: []db.MaintenanceAction{
			{ID: "vacuum", Label: "VACUUM", Description: "Rebuild database file to reclaim unused space and defragment"},
			{ID: "analyze", Label: "ANALYZE", Description: "Update planner statistics across all tables"},
			{ID: "reindex", Label: "REINDEX", Description: "Rebuild all indexes across all tables"},
			{ID: "optimize", Label: "PRAGMA optimize", Description: "Run automatic query planner optimizations"},
			{ID: "wal_checkpoint", Label: "WAL Checkpoint", Description: "Checkpoint and truncate Write-Ahead Log (PRAGMA wal_checkpoint(TRUNCATE))"},
			{ID: "integrity_check", Label: "Integrity Check", Description: "Verify B-tree and constraint integrity across database", ReadOnly: true},
			{ID: "quick_check", Label: "Quick Check", Description: "Fast B-tree check without verifying index contents", ReadOnly: true},
			{ID: "foreign_key_check", Label: "Foreign Key Check", Description: "Scan all tables for foreign key violations", ReadOnly: true},
		},
		TableOps: db.TableOpCapabilities{
			IgnoreForeignKeys: true,
			IfExists:          true,
			RestartIdentity:   true,
			SupportsTruncate:  true,
			TruncateNote:      "SQLite has no TRUNCATE TABLE statement. WooDB emulates it with DELETE FROM (and deletes from sqlite_sequence when Restart Identity is checked).",
		},
		ExportOptions: db.ExportOptionCapabilities{
			DropTable:          true,
			CreateIfNotExists:  true,
			DisableForeignKeys: true,
			InsertIgnore:       true,
			ReplaceInto:        true,
			CompleteInserts:    true,
			SingleTransaction:  true,
			ResetSequences:     true,
		},
	}
}

func (c *Conn) QuoteIdentifier(ident string) string {
	return QuoteIdentifier(ident)
}

// QuoteIdentifier safely double-quotes a SQLite identifier.
func QuoteIdentifier(ident string) string {
	return `"` + strings.ReplaceAll(ident, `"`, `""`) + `"`
}
