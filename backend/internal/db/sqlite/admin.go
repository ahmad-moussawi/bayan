package sqlite

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"

	"woodb/internal/db"
)

type pragmaSpec struct {
	name    string
	unit    string
	desc    string
	kind    string // "enum" | "int" | "bool"
	options []string
}

var allowedSQLitePragmas = []pragmaSpec{
	{name: "journal_mode", desc: "Journal mode (DELETE, TRUNCATE, PERSIST, MEMORY, WAL, OFF)", kind: "enum", options: []string{"DELETE", "TRUNCATE", "PERSIST", "MEMORY", "WAL", "OFF"}},
	{name: "synchronous", desc: "Disk synchronization mode (0=OFF, 1=NORMAL, 2=FULL, 3=EXTRA)", kind: "int"},
	{name: "foreign_keys", desc: "Enforce foreign key constraints on this connection (0/1)", kind: "bool"},
	{name: "cache_size", unit: "pages/KiB", desc: "Maximum pages in page cache (negative = KiB)", kind: "int"},
	{name: "temp_store", desc: "Storage for temporary tables/indexes (0=DEFAULT, 1=FILE, 2=MEMORY)", kind: "int"},
	{name: "busy_timeout", unit: "ms", desc: "Lock retry timeout in milliseconds", kind: "int"},
	{name: "auto_vacuum", desc: "Auto-vacuum mode (0=NONE, 1=FULL, 2=INCREMENTAL)", kind: "int"},
	{name: "mmap_size", unit: "bytes", desc: "Maximum memory-mapped I/O region size", kind: "int"},
	{name: "wal_autocheckpoint", unit: "pages", desc: "WAL auto-checkpoint interval in pages", kind: "int"},
	{name: "secure_delete", desc: "Overwrite deleted content with zeros (0=OFF, 1=ON, 2=FAST)", kind: "int"},
	{name: "recursive_triggers", desc: "Allow triggers to fire recursively (0/1)", kind: "bool"},
	{name: "user_version", desc: "Application-defined 32-bit schema version integer", kind: "int"},
	{name: "application_id", desc: "Application-defined 32-bit database magic ID", kind: "int"},
}

var pragmaLookup = func() map[string]pragmaSpec {
	m := make(map[string]pragmaSpec, len(allowedSQLitePragmas))
	for _, p := range allowedSQLitePragmas {
		m[p.name] = p
	}
	return m
}()

func (c *Conn) ListUsers(_ context.Context) ([]db.UserAccount, error) {
	return []db.UserAccount{}, nil
}

func (c *Conn) ShowUserGrants(_ context.Context, _, _ string) ([]string, error) {
	return []string{}, nil
}

func (c *Conn) CreateUser(_ context.Context, _ db.CreateUserRequest) (*db.DDLResult, error) {
	return nil, fmt.Errorf("%w: SQLite is embedded and does not support user accounts", db.ErrInvalidInput)
}

func (c *Conn) DropUser(_ context.Context, _, _ string, _ bool) (*db.DDLResult, error) {
	return nil, fmt.Errorf("%w: SQLite is embedded and does not support user accounts", db.ErrInvalidInput)
}

func (c *Conn) ChangePrivileges(_ context.Context, _ db.PrivilegeChangeRequest) (*db.DDLResult, error) {
	return nil, fmt.Errorf("%w: SQLite is embedded and does not support GRANT/REVOKE", db.ErrInvalidInput)
}

func (c *Conn) ListProcesses(_ context.Context) ([]db.ProcessInfo, error) {
	return []db.ProcessInfo{}, nil
}

func (c *Conn) KillProcess(_ context.Context, _ uint64, _ bool) error {
	return fmt.Errorf("%w: SQLite has no server process list", db.ErrInvalidInput)
}

func (c *Conn) ServerStatus(ctx context.Context) (*db.ServerStatus, error) {
	metrics := map[string]string{
		"engine":  "sqlite",
		"version": c.version,
		"path":    c.filePath,
	}
	if c.filePath != ":memory:" {
		if info, err := os.Stat(c.filePath); err == nil {
			metrics["file_bytes"] = strconv.FormatInt(info.Size(), 10)
		}
	}
	for _, p := range []string{"page_size", "page_count", "freelist_count", "journal_mode", "encoding", "foreign_keys", "synchronous", "cache_size"} {
		var val string
		if c.db.QueryRowContext(ctx, "PRAGMA "+p).Scan(&val) == nil {
			metrics[p] = val
		}
	}
	return &db.ServerStatus{
		Metrics:          metrics,
		ThreadsConnected: 1,
		ThreadsRunning:   1,
	}, nil
}

func (c *Conn) ListVariables(ctx context.Context, filter string) ([]db.ServerVariable, error) {
	needle := strings.ToLower(strings.TrimSpace(filter))
	vars := make([]db.ServerVariable, 0, len(allowedSQLitePragmas))
	for _, spec := range allowedSQLitePragmas {
		if needle != "" && !strings.Contains(spec.name, needle) && !strings.Contains(strings.ToLower(spec.desc), needle) {
			continue
		}
		var val string
		if c.db.QueryRowContext(ctx, "PRAGMA "+spec.name).Scan(&val) != nil {
			continue
		}
		vars = append(vars, db.ServerVariable{
			Name:        spec.name,
			Value:       val,
			Unit:        spec.unit,
			Context:     "PRAGMA",
			Description: spec.desc,
		})
	}
	sort.Slice(vars, func(i, j int) bool { return vars[i].Name < vars[j].Name })
	return vars, nil
}

func (c *Conn) SetGlobalVariable(ctx context.Context, name, value string, preview bool) (*db.DDLResult, error) {
	key := strings.ToLower(strings.TrimSpace(name))
	spec, ok := pragmaLookup[key]
	if !ok {
		return nil, fmt.Errorf("%w: PRAGMA %q is read-only or not allowlisted", db.ErrInvalidInput, name)
	}
	val := strings.TrimSpace(value)
	var formatted string
	switch spec.kind {
	case "enum":
		upper := strings.ToUpper(val)
		allowed := false
		for _, opt := range spec.options {
			if upper == opt {
				allowed = true
				break
			}
		}
		if !allowed {
			return nil, fmt.Errorf("%w: %s must be one of %s", db.ErrInvalidInput, key, strings.Join(spec.options, ", "))
		}
		formatted = upper
	case "bool":
		switch strings.ToLower(val) {
		case "1", "on", "true":
			formatted = "ON"
		case "0", "off", "false":
			formatted = "OFF"
		default:
			return nil, fmt.Errorf("%w: %s requires ON/OFF or 1/0", db.ErrInvalidInput, key)
		}
	case "int":
		n, err := strconv.ParseInt(val, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("%w: %s requires an integer value", db.ErrInvalidInput, key)
		}
		formatted = strconv.FormatInt(n, 10)
	}

	sqlStr := fmt.Sprintf("PRAGMA %s = %s", key, formatted)
	if preview {
		return &db.DDLResult{SQL: sqlStr, Executed: false}, nil
	}
	if _, err := c.db.ExecContext(ctx, sqlStr); err != nil {
		return nil, fmt.Errorf("sqlite: %s: %w", sqlStr, err)
	}
	return &db.DDLResult{SQL: sqlStr, Executed: true}, nil
}
