package db

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync"
)

const (
	EngineMySQL    = "mysql"
	EngineMariaDB  = "mariadb"
	EnginePostgres = "postgres"
	EngineSQLite   = "sqlite"
)

var (
	ErrReadOnly     = errors.New("db: operation not permitted in read-only mode")
	ErrInvalidInput = errors.New("db: invalid input")
)

// Capabilities describes what features an active database connection supports.
type Capabilities struct {
	Engine              string `json:"engine"`
	Hierarchy           string `json:"hierarchy"`
	SupportsUsers       bool   `json:"supportsUsers"`
	SupportsProcessList bool   `json:"supportsProcessList"`
	SupportsRoutines    bool   `json:"supportsRoutines"`
	SupportsExplain     bool   `json:"supportsExplain"`
}

// ConnectionConfig carries parameters required to establish a DB session.
type ConnectionConfig struct {
	Engine   string `json:"engine"`
	Host     string `json:"host"`
	Port     int    `json:"port"`
	Socket   string `json:"socket"`
	Username string `json:"username"`
	Password string `json:"-"`
	Database string `json:"database"`
	TLS      string `json:"tls"`
	ReadOnly bool   `json:"readOnly"`
}

// DatabaseInfo represents a logical database/catalog.
type DatabaseInfo struct {
	Name      string `json:"name"`
	Charset   string `json:"charset,omitempty"`
	Collation string `json:"collation,omitempty"`
}

// ObjectSummary represents a table or view in a database.
type ObjectSummary struct {
	Name   string `json:"name"`
	Type   string `json:"type"` // "table" | "view"
	Engine string `json:"engine,omitempty"`
	Rows   int64  `json:"rows,omitempty"`
}

// DatabaseObjects holds tables/views and a column lookup map for autocomplete.
type DatabaseObjects struct {
	Database string              `json:"database"`
	Objects  []ObjectSummary     `json:"objects"`
	Columns  map[string][]string `json:"columns"`
}

// ColumnInfo describes a table column.
type ColumnInfo struct {
	Name          string  `json:"name"`
	Type          string  `json:"type"`
	Nullable      bool    `json:"nullable"`
	Default       *string `json:"default,omitempty"`
	Key           string  `json:"key,omitempty"`
	Extra         string  `json:"extra,omitempty"`
	Comment       string  `json:"comment,omitempty"`
	AutoIncrement bool    `json:"autoIncrement,omitempty"`
}

// IndexInfo describes a table index.
type IndexInfo struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Unique  bool     `json:"unique"`
	Primary bool     `json:"primary"`
	Type    string   `json:"type,omitempty"`
}

// ForeignKeyInfo describes a foreign key constraint.
type ForeignKeyInfo struct {
	Name             string `json:"name"`
	Column           string `json:"column"`
	ReferencedTable  string `json:"referencedTable"`
	ReferencedColumn string `json:"referencedColumn"`
	OnUpdate         string `json:"onUpdate,omitempty"`
	OnDelete         string `json:"onDelete,omitempty"`
}

// TableSchema groups structural metadata for a table.
type TableSchema struct {
	Database    string           `json:"database"`
	Name        string           `json:"name"`
	Engine      string           `json:"engine,omitempty"`
	Collation   string           `json:"collation,omitempty"`
	Comment     string           `json:"comment,omitempty"`
	Columns     []ColumnInfo     `json:"columns"`
	Indexes     []IndexInfo      `json:"indexes"`
	ForeignKeys []ForeignKeyInfo `json:"foreignKeys"`
}

// RowFilter defines a single WHERE condition on a column.
type RowFilter struct {
	Column   string `json:"column"`
	Operator string `json:"operator"`
	Value    string `json:"value"`
}

// RowQueryRequest specifies pagination, sorting, and filters for browsing rows.
type RowQueryRequest struct {
	Database   string      `json:"database"`
	Table      string      `json:"table"`
	Page       int         `json:"page"`
	PageSize   int         `json:"pageSize"`
	SortColumn string      `json:"sortColumn,omitempty"`
	SortDir    string      `json:"sortDir,omitempty"`
	Filters    []RowFilter `json:"filters,omitempty"`
}

// ResultColumn describes a column returned from a row browse or SQL query.
type ResultColumn struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	IsBinary bool   `json:"isBinary,omitempty"`
}

// RowPage holds paginated table rows and metadata.
type RowPage struct {
	Columns    []ResultColumn `json:"columns"`
	Rows       [][]any        `json:"rows"`
	TotalRows  int64          `json:"totalRows"`
	Page       int            `json:"page"`
	PageSize   int            `json:"pageSize"`
	PrimaryKey []string       `json:"primaryKey"`
}

// ExecuteQueryRequest configures multi-statement SQL execution.
type ExecuteQueryRequest struct {
	Database string `json:"database"`
	SQL      string `json:"sql"`
	MaxRows  int    `json:"maxRows"`
	ReadOnly bool   `json:"readOnly"`
}

// StatementResult holds the outcome of a single SQL statement.
type StatementResult struct {
	Index        int            `json:"index"`
	Statement    string         `json:"statement"`
	Columns      []ResultColumn `json:"columns,omitempty"`
	Rows         [][]any        `json:"rows,omitempty"`
	RowsAffected int64          `json:"rowsAffected,omitempty"`
	DurationMs   int64          `json:"durationMs"`
	Truncated    bool           `json:"truncated,omitempty"`
	Error        string         `json:"error,omitempty"`
}

// ExecuteQueryResponse returns all statement outcomes for a query batch.
type ExecuteQueryResponse struct {
	QueryID         string            `json:"queryId"`
	Results         []StatementResult `json:"results"`
	TotalDurationMs int64             `json:"totalDurationMs"`
}

// QueryResult represents the result of executing a single SQL statement.
type QueryResult struct {
	Columns      []string `json:"columns,omitempty"`
	Rows         [][]any  `json:"rows,omitempty"`
	RowsAffected int64    `json:"rowsAffected,omitempty"`
	DurationMs   int64    `json:"durationMs"`
}

// Driver opens connections for a specific database engine.
type Driver interface {
	Engine() string
	Open(ctx context.Context, cfg ConnectionConfig) (Conn, error)
}

// Conn represents an active, engine-abstracted database session.
type Conn interface {
	Ping(ctx context.Context) error
	Close() error
	Capabilities() Capabilities
	ServerVersion(ctx context.Context) (string, error)
	SetPoolLimits(maxOpen, maxIdle int)
	ListDatabases(ctx context.Context) ([]DatabaseInfo, error)
	ListObjects(ctx context.Context, database string) (*DatabaseObjects, error)
	GetTableSchema(ctx context.Context, database, table string) (*TableSchema, error)
	QueryRows(ctx context.Context, req RowQueryRequest) (*RowPage, error)
	InsertRow(ctx context.Context, database, table string, values map[string]any) (int64, error)
	UpdateRow(ctx context.Context, database, table string, key map[string]any, changes map[string]any) (int64, error)
	DeleteRows(ctx context.Context, database, table string, keys []map[string]any) (int64, error)
	ExecuteQuery(ctx context.Context, req ExecuteQueryRequest, onConnID func(uint64)) (*ExecuteQueryResponse, error)
	KillQuery(ctx context.Context, connID uint64) error
	QuoteIdentifier(ident string) string
}

var (
	registryMu sync.RWMutex
	drivers    = make(map[string]Driver)
)

// Register makes a database driver available by engine name.
func Register(engine string, drv Driver) {
	registryMu.Lock()
	defer registryMu.Unlock()
	if drv == nil {
		panic("db: Register driver is nil")
	}
	drivers[engine] = drv
}

// Get returns a registered driver by engine name.
func Get(engine string) (Driver, error) {
	registryMu.RLock()
	defer registryMu.RUnlock()
	drv, ok := drivers[engine]
	if !ok {
		return nil, fmt.Errorf("db: unsupported engine %q", engine)
	}
	return drv, nil
}

// SupportedEngines returns a sorted slice of registered engine names.
func SupportedEngines() []string {
	registryMu.RLock()
	defer registryMu.RUnlock()
	out := make([]string, 0, len(drivers))
	for name := range drivers {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}
