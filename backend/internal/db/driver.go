package db

import (
	"context"
	"errors"
	"fmt"
	"io"
	"sort"
	"sync"

	sshtunnel "bayan/internal/db/ssh"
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

// MaintenanceAction describes an engine-specific table maintenance operation.
type MaintenanceAction struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
	ReadOnly    bool   `json:"readOnly,omitempty"`
}

// TableOpCapabilities describes supported batch/single table lifecycle options.
type TableOpCapabilities struct {
	IgnoreForeignKeys bool   `json:"ignoreForeignKeys,omitempty"`
	Cascade           bool   `json:"cascade,omitempty"`
	RestartIdentity   bool   `json:"restartIdentity,omitempty"`
	IfExists          bool   `json:"ifExists,omitempty"`
	SupportsTruncate  bool   `json:"supportsTruncate,omitempty"`
	TruncateNote      string `json:"truncateNote,omitempty"`
}

// ExportOptionCapabilities describes engine-supported SQL dump options.
type ExportOptionCapabilities struct {
	DropTable           bool `json:"dropTable,omitempty"`
	DropCascade         bool `json:"dropCascade,omitempty"`
	CreateIfNotExists   bool `json:"createIfNotExists,omitempty"`
	CreateSchema        bool `json:"createSchema,omitempty"`
	CreateDatabase      bool `json:"createDatabase,omitempty"`
	DisableForeignKeys  bool `json:"disableForeignKeys,omitempty"`
	LockTables          bool `json:"lockTables,omitempty"`
	InsertIgnore        bool `json:"insertIgnore,omitempty"`
	ReplaceInto         bool `json:"replaceInto,omitempty"`
	OnConflictDoNothing bool `json:"onConflictDoNothing,omitempty"`
	CopyData            bool `json:"copyData,omitempty"`
	CompleteInserts     bool `json:"completeInserts,omitempty"`
	SingleTransaction   bool `json:"singleTransaction,omitempty"`
	IncludeAutoInc      bool `json:"includeAutoInc,omitempty"`
	ResetSequences      bool `json:"resetSequences,omitempty"`
}

// Capabilities describes what features an active database connection supports.
type Capabilities struct {
	Engine                     string                   `json:"engine"`
	Hierarchy                  string                   `json:"hierarchy"`
	IdentifierQuote            string                   `json:"identifierQuote,omitempty"`
	DefaultPort                int                      `json:"defaultPort,omitempty"`
	SupportsUsers              bool                     `json:"supportsUsers"`
	SupportsProcessList        bool                     `json:"supportsProcessList"`
	SupportsRoutines           bool                     `json:"supportsRoutines"`
	SupportsExplain            bool                     `json:"supportsExplain"`
	SupportsShowDDL            bool                     `json:"supportsShowDDL,omitempty"`
	SupportsSchemas            bool                     `json:"supportsSchemas,omitempty"`
	SupportsMaterializedViews  bool                     `json:"supportsMaterializedViews,omitempty"`
	SupportsUserHost           bool                     `json:"supportsUserHost"`
	DDLViewLabel               string                   `json:"ddlViewLabel,omitempty"`
	SystemDatabases            []string                 `json:"systemDatabases,omitempty"`
	AvailablePrivileges        []string                 `json:"availablePrivileges,omitempty"`
	MaintenanceActions         []MaintenanceAction      `json:"maintenanceActions,omitempty"`
	DatabaseMaintenanceActions []MaintenanceAction      `json:"databaseMaintenanceActions,omitempty"`
	TableOps                   TableOpCapabilities      `json:"tableOps"`
	ExportOptions              ExportOptionCapabilities `json:"exportOptions"`
}

// ConnectionConfig carries parameters required to establish a DB session.
type ConnectionConfig struct {
	Engine          string            `json:"engine"`
	Host            string            `json:"host"`
	Port            int               `json:"port"`
	Socket          string            `json:"socket"`
	Username        string            `json:"username"`
	Password        string            `json:"-"`
	Database        string            `json:"database"`
	CreateIfMissing bool              `json:"createIfMissing,omitempty"`
	TLS             string            `json:"tls"`
	ReadOnly        bool              `json:"readOnly"`
	SSH             *sshtunnel.Config `json:"ssh,omitempty"`
}

// DatabaseInfo represents a logical database/catalog.
type DatabaseInfo struct {
	Name       string `json:"name"`
	Charset    string `json:"charset,omitempty"`
	Collation  string `json:"collation,omitempty"`
	Owner      string `json:"owner,omitempty"`
	Size       int64  `json:"size,omitempty"`
	IsTemplate bool   `json:"isTemplate,omitempty"`
}

// SchemaInfo represents a schema/namespace inside a database.
type SchemaInfo struct {
	Name     string `json:"name"`
	Owner    string `json:"owner,omitempty"`
	IsSystem bool   `json:"isSystem,omitempty"`
}

// CreateSchemaRequest defines parameters for creating a schema inside a database.
type CreateSchemaRequest struct {
	Database string `json:"database"`
	Name     string `json:"name"`
	Owner    string `json:"owner,omitempty"`
	Preview  bool   `json:"preview,omitempty"`
}

// DatabaseOperationRequest defines a database-level maintenance operation.
type DatabaseOperationRequest struct {
	Database string `json:"database"`
	Action   string `json:"action"`
	Preview  bool   `json:"preview,omitempty"`
}

// CharsetInfo describes an available character set and its collations.
type CharsetInfo struct {
	Charset          string   `json:"charset"`
	DefaultCollation string   `json:"defaultCollation"`
	Description      string   `json:"description,omitempty"`
	Collations       []string `json:"collations"`
}

// CreateDatabaseRequest defines parameters for creating a database.
type CreateDatabaseRequest struct {
	Name      string `json:"name"`
	Charset   string `json:"charset,omitempty"`
	Collation string `json:"collation,omitempty"`
	Owner     string `json:"owner,omitempty"`
	Template  string `json:"template,omitempty"`
	Preview   bool   `json:"preview,omitempty"`
}

// ObjectSummary represents a table, view, or materialized view in a database.
type ObjectSummary struct {
	Name          string `json:"name"`
	Schema        string `json:"schema,omitempty"`
	Type          string `json:"type"` // "table" | "view" | "materialized_view"
	Engine        string `json:"engine,omitempty"`
	Rows          int64  `json:"rows,omitempty"`
	DataLength    int64  `json:"dataLength,omitempty"`
	IndexLength   int64  `json:"indexLength,omitempty"`
	DataFree      int64  `json:"dataFree,omitempty"`
	TotalSize     int64  `json:"totalSize,omitempty"`
	DeadTuples    int64  `json:"deadTuples,omitempty"`
	LastVacuum    string `json:"lastVacuum,omitempty"`
	LastAnalyze   string `json:"lastAnalyze,omitempty"`
	Collation     string `json:"collation,omitempty"`
	AutoIncrement *int64 `json:"autoIncrement,omitempty"`
	CreateTime    string `json:"createTime,omitempty"`
	UpdateTime    string `json:"updateTime,omitempty"`
	Comment       string `json:"comment,omitempty"`
}

// DatabaseObjects holds schemas, tables/views, and a column lookup map for autocomplete.
type DatabaseObjects struct {
	Database string              `json:"database"`
	Schemas  []SchemaInfo        `json:"schemas,omitempty"`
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
	Schema      string           `json:"schema,omitempty"`
	Name        string           `json:"name"`
	Engine      string           `json:"engine,omitempty"`
	Collation   string           `json:"collation,omitempty"`
	Comment     string           `json:"comment,omitempty"`
	Columns     []ColumnInfo     `json:"columns"`
	Indexes     []IndexInfo      `json:"indexes"`
	ForeignKeys []ForeignKeyInfo `json:"foreignKeys"`
}

// ColumnSpec defines a column for CREATE TABLE or ALTER TABLE.
type ColumnSpec struct {
	Name          string  `json:"name"`
	NewName       string  `json:"newName,omitempty"`
	Type          string  `json:"type"`
	Nullable      bool    `json:"nullable"`
	Default       *string `json:"default,omitempty"`
	DefaultExpr   bool    `json:"defaultExpr,omitempty"`
	AutoIncrement bool    `json:"autoIncrement,omitempty"`
	PrimaryKey    bool    `json:"primaryKey,omitempty"`
	Comment       string  `json:"comment,omitempty"`
	After         string  `json:"after,omitempty"`
}

// IndexSpec defines an index for CREATE TABLE or ALTER TABLE.
type IndexSpec struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Unique  bool     `json:"unique,omitempty"`
	Primary bool     `json:"primary,omitempty"`
	Type    string   `json:"type,omitempty"`
}

// ForeignKeySpec defines a foreign key for CREATE TABLE or ALTER TABLE.
type ForeignKeySpec struct {
	Name             string `json:"name,omitempty"`
	Column           string `json:"column"`
	ReferencedTable  string `json:"referencedTable"`
	ReferencedColumn string `json:"referencedColumn"`
	OnUpdate         string `json:"onUpdate,omitempty"`
	OnDelete         string `json:"onDelete,omitempty"`
}

// CreateTableRequest defines parameters for creating a table.
type CreateTableRequest struct {
	Database    string           `json:"database"`
	Schema      string           `json:"schema,omitempty"`
	Name        string           `json:"name"`
	Engine      string           `json:"engine,omitempty"`
	Charset     string           `json:"charset,omitempty"`
	Collation   string           `json:"collation,omitempty"`
	Comment     string           `json:"comment,omitempty"`
	Columns     []ColumnSpec     `json:"columns"`
	Indexes     []IndexSpec      `json:"indexes,omitempty"`
	ForeignKeys []ForeignKeySpec `json:"foreignKeys,omitempty"`
	Preview     bool             `json:"preview,omitempty"`
}

// AlterTableRequest defines a structural alteration on an existing table.
type AlterTableRequest struct {
	Database       string          `json:"database"`
	Schema         string          `json:"schema,omitempty"`
	Table          string          `json:"table"`
	Action         string          `json:"action"` // add_column | modify_column | drop_column | add_index | drop_index | add_fk | drop_fk
	Column         *ColumnSpec     `json:"column,omitempty"`
	ColumnName     string          `json:"columnName,omitempty"`
	Index          *IndexSpec      `json:"index,omitempty"`
	IndexName      string          `json:"indexName,omitempty"`
	ForeignKey     *ForeignKeySpec `json:"foreignKey,omitempty"`
	ForeignKeyName string          `json:"foreignKeyName,omitempty"`
	Preview        bool            `json:"preview,omitempty"`
}

// TableOperationRequest defines maintenance or lifecycle operations on a table.
type TableOperationRequest struct {
	Database        string `json:"database"`
	Schema          string `json:"schema,omitempty"`
	Table           string `json:"table"`
	Action          string `json:"action"` // rename | truncate | drop | optimize | analyze | check | repair | vacuum | vacuum_analyze | vacuum_full | reindex
	NewName         string `json:"newName,omitempty"`
	Cascade         bool   `json:"cascade,omitempty"`
	RestartIdentity bool   `json:"restartIdentity,omitempty"`
	Preview         bool   `json:"preview,omitempty"`
}

// BatchTableOperationRequest defines multi-table maintenance, truncate, or drop operations.
type BatchTableOperationRequest struct {
	Database          string   `json:"database"`
	Schema            string   `json:"schema,omitempty"`
	Tables            []string `json:"tables"`
	Action            string   `json:"action"` // truncate | drop | optimize | analyze | check | repair | vacuum | vacuum_analyze | vacuum_full | reindex
	IgnoreForeignKeys bool     `json:"ignoreForeignKeys,omitempty"`
	Cascade           bool     `json:"cascade,omitempty"`
	RestartIdentity   bool     `json:"restartIdentity,omitempty"`
	IfExists          bool     `json:"ifExists,omitempty"`
	Preview           bool     `json:"preview,omitempty"`
}

// DDLResult reports generated SQL and whether it was executed.
type DDLResult struct {
	SQL      string         `json:"sql"`
	Executed bool           `json:"executed"`
	Columns  []ResultColumn `json:"columns,omitempty"`
	Rows     [][]any        `json:"rows,omitempty"`
}

// ProgrammableSummary describes a view, materialized view, trigger, routine, or event.
type ProgrammableSummary struct {
	Name    string `json:"name"`
	Schema  string `json:"schema,omitempty"`
	Kind    string `json:"kind"` // view | materialized_view | trigger | procedure | function | event
	Table   string `json:"table,omitempty"`
	Timing  string `json:"timing,omitempty"`
	Event   string `json:"event,omitempty"`
	Status  string `json:"status,omitempty"`
	Definer string `json:"definer,omitempty"`
}

// DatabaseProgrammables groups non-table schema objects in a database.
type DatabaseProgrammables struct {
	Database string                `json:"database"`
	Views    []ProgrammableSummary `json:"views"`
	Triggers []ProgrammableSummary `json:"triggers"`
	Routines []ProgrammableSummary `json:"routines"`
	Events   []ProgrammableSummary `json:"events"`
}

// ExportProgress reports streaming SQL, CSV, or JSON export progress.
type ExportProgress struct {
	ExportID        string `json:"exportId,omitempty"`
	Phase           string `json:"phase"` // running | done | error | cancelled
	CurrentTable    string `json:"currentTable,omitempty"`
	TablesDone      int    `json:"tablesDone"`
	TotalTables     int    `json:"totalTables"`
	RowsExported    int64  `json:"rowsExported"`
	ApproxTotalRows int64  `json:"approxTotalRows"`
	BytesWritten    int64  `json:"bytesWritten"`
	SavedPath       string `json:"savedPath,omitempty"`
	Error           string `json:"error,omitempty"`
}

// ExportRequest configures streaming SQL, CSV, or JSON export.
type ExportRequest struct {
	Database           string                `json:"database"`
	Schema             string                `json:"schema,omitempty"`
	Tables             []string              `json:"tables,omitempty"`
	Format             string                `json:"format"` // sql | csv | json
	IncludeStructure   bool                  `json:"includeStructure"`
	IncludeData        bool                  `json:"includeData"`
	BatchSize          int                   `json:"batchSize,omitempty"`
	LineEnding         string                `json:"lineEnding,omitempty"` // lf | crlf
	DropTable          *bool                 `json:"dropTable,omitempty"`
	DropCascade        bool                  `json:"dropCascade,omitempty"`
	CreateIfNotExists  bool                  `json:"createIfNotExists,omitempty"`
	CreateSchema       bool                  `json:"createSchema,omitempty"`
	CreateDatabase     bool                  `json:"createDatabase,omitempty"`
	DisableForeignKeys *bool                 `json:"disableForeignKeys,omitempty"`
	LockTables         bool                  `json:"lockTables,omitempty"`
	InsertMode         string                `json:"insertMode,omitempty"` // "" | "insert" | "insert_ignore" | "replace" | "on_conflict_nothing" | "copy"
	CompleteInserts    *bool                 `json:"completeInserts,omitempty"`
	SingleTransaction  bool                  `json:"singleTransaction,omitempty"`
	IncludeAutoInc     *bool                 `json:"includeAutoInc,omitempty"`
	ResetSequences     *bool                 `json:"resetSequences,omitempty"`
	OnProgress         func(ExportProgress) `json:"-"`
}

// ImportProgress reports streaming SQL or CSV import progress.
type ImportProgress struct {
	ImportID     string `json:"importId,omitempty"`
	Phase        string `json:"phase"` // running | paused | done | error
	Processed    int    `json:"processed"`
	RowsAffected int64  `json:"rowsAffected"`
	BytesRead    int64  `json:"bytesRead"`
	TotalBytes   int64  `json:"totalBytes"`
	Error        string `json:"error,omitempty"`
}

// ExplainResult holds tabular EXPLAIN output and optional EXPLAIN FORMAT=JSON.
type ExplainResult struct {
	SQL     string         `json:"sql"`
	Columns []ResultColumn `json:"columns"`
	Rows    [][]any        `json:"rows"`
	RawJSON string         `json:"rawJson,omitempty"`
}

// SearchResult represents an object or column match across accessible schemas.
type SearchResult struct {
	Kind     string `json:"kind"` // database | table | view | materialized_view | column | routine
	Database string `json:"database"`
	Schema   string `json:"schema,omitempty"`
	Table    string `json:"table,omitempty"`
	Name     string `json:"name"`
	Detail   string `json:"detail,omitempty"`
}

// UserAccount represents a database user account or role.
type UserAccount struct {
	User       string   `json:"user"`
	Host       string   `json:"host"`
	Plugin     string   `json:"plugin,omitempty"`
	Locked     bool     `json:"locked,omitempty"`
	Attributes []string `json:"attributes,omitempty"`
}

// CreateUserRequest defines parameters for creating a database user or role.
type CreateUserRequest struct {
	User       string `json:"user"`
	Host       string `json:"host"`
	Password   string `json:"-"`
	Superuser  bool   `json:"superuser,omitempty"`
	CreateDB   bool   `json:"createDb,omitempty"`
	CreateRole bool   `json:"createRole,omitempty"`
	Login      *bool  `json:"login,omitempty"`
	Preview    bool   `json:"preview,omitempty"`
}

// PrivilegeChangeRequest defines a GRANT or REVOKE operation.
type PrivilegeChangeRequest struct {
	Action          string   `json:"action"` // grant | revoke
	User            string   `json:"user"`
	Host            string   `json:"host"`
	Privileges      []string `json:"privileges"`
	Database        string   `json:"database"` // "*" or specific DB
	Schema          string   `json:"schema,omitempty"`
	Table           string   `json:"table"` // "*" or specific table
	WithGrantOption bool     `json:"withGrantOption,omitempty"`
	Preview         bool     `json:"preview,omitempty"`
}

// ProcessInfo describes an active server connection/thread.
type ProcessInfo struct {
	ID       uint64 `json:"id"`
	User     string `json:"user"`
	Host     string `json:"host"`
	Database string `json:"database,omitempty"`
	Command  string `json:"command"`
	Time     int64  `json:"time"`
	State    string `json:"state,omitempty"`
	Info     string `json:"info,omitempty"`
}

// ServerStatus summarizes live database server metrics.
type ServerStatus struct {
	Metrics          map[string]string `json:"metrics"`
	UptimeSec        int64             `json:"uptimeSec"`
	ThreadsConnected int64             `json:"threadsConnected"`
	ThreadsRunning   int64             `json:"threadsRunning"`
	Questions        int64             `json:"questions"`
	SlowQueries      int64             `json:"slowQueries"`
	BytesReceived    int64             `json:"bytesReceived"`
	BytesSent        int64             `json:"bytesSent"`
}

// ServerVariable describes a global server configuration variable.
type ServerVariable struct {
	Name        string `json:"name"`
	Value       string `json:"value"`
	Unit        string `json:"unit,omitempty"`
	Context     string `json:"context,omitempty"`
	Description string `json:"description,omitempty"`
}

// RowFilter defines one or more WHERE conditions on a column combined with OR or AND.
type RowFilter struct {
	Column      string   `json:"column"`
	Operator    string   `json:"operator"`
	Value       string   `json:"value,omitempty"`
	Values      []string `json:"values,omitempty"`
	Combiner    string   `json:"combiner,omitempty"` // "OR" | "AND"
	IncludeNull bool     `json:"includeNull,omitempty"`
}

// ColumnValuesRequest specifies parameters for fetching distinct column values
// (with optional cascading filters and FK lookup) or direct FK label lookups.
type ColumnValuesRequest struct {
	Database      string      `json:"database"`
	Schema        string      `json:"schema,omitempty"`
	Table         string      `json:"table"`
	Column        string      `json:"column"`
	Search        string      `json:"search,omitempty"`
	Limit         int         `json:"limit,omitempty"`
	Filters       []RowFilter `json:"filters,omitempty"`
	RawWhere      string      `json:"rawWhere,omitempty"`
	DisplayColumn string      `json:"displayColumn,omitempty"`
	LookupValues  []string    `json:"lookupValues,omitempty"`
}

// ColumnValueOption describes one distinct value option with optional FK label and count.
type ColumnValueOption struct {
	Value string `json:"value"`
	Label string `json:"label,omitempty"`
	Count int64  `json:"count"`
}

// RelatedTableInfo describes the foreign-key referenced table metadata for a column.
type RelatedTableInfo struct {
	Table            string   `json:"table"`
	ReferencedColumn string   `json:"referencedColumn"`
	DisplayColumn    string   `json:"displayColumn"`
	Columns          []string `json:"columns"`
}

// ColumnValuesResult returns distinct column values (or FK lookup labels) for filtering and hints.
type ColumnValuesResult struct {
	Column    string              `json:"column"`
	Values    []ColumnValueOption `json:"values"`
	NullCount int64               `json:"nullCount"`
	HasMore   bool                `json:"hasMore"`
	Related   *RelatedTableInfo   `json:"related,omitempty"`
}

// GroupBySpec defines one column (and optional date bucket granularity) in a GROUP BY clause.
type GroupBySpec struct {
	Column      string `json:"column"`
	Granularity string `json:"granularity,omitempty"` // "" | "day" | "month" | "year"
}

// GroupAggregate defines an optional aggregate projection when grouping rows.
type GroupAggregate struct {
	Fn     string `json:"fn"`     // "COUNT" | "SUM" | "AVG" | "MIN" | "MAX"
	Column string `json:"column"` // "*" (for COUNT) or valid schema column
}

// RowQueryRequest specifies pagination, sorting, filters, and grouping for browsing rows.
type RowQueryRequest struct {
	Database   string           `json:"database"`
	Schema     string           `json:"schema,omitempty"`
	Table      string           `json:"table"`
	Page       int              `json:"page"`
	PageSize   int              `json:"pageSize"`
	SortColumn string           `json:"sortColumn,omitempty"`
	SortDir    string           `json:"sortDir,omitempty"`
	Filters    []RowFilter      `json:"filters,omitempty"`
	RawSelect  string           `json:"rawSelect,omitempty"`
	RawWhere   string           `json:"rawWhere,omitempty"`
	GroupBy    []GroupBySpec    `json:"groupBy,omitempty"`
	Aggregates []GroupAggregate `json:"aggregates,omitempty"`
}

// ResultColumn describes a column returned from a row browse or SQL query.
type ResultColumn struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	IsBinary bool   `json:"isBinary,omitempty"`
	ReadOnly bool   `json:"readOnly,omitempty"`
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
	Schema   string `json:"schema,omitempty"`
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
	ListCharsets(ctx context.Context) ([]CharsetInfo, error)
	CreateDatabase(ctx context.Context, req CreateDatabaseRequest) (*DDLResult, error)
	DropDatabase(ctx context.Context, database string, preview bool) (*DDLResult, error)
	ListObjects(ctx context.Context, database string) (*DatabaseObjects, error)
	GetTableSchema(ctx context.Context, database, table string) (*TableSchema, error)
	CreateTable(ctx context.Context, req CreateTableRequest) (*DDLResult, error)
	AlterTable(ctx context.Context, req AlterTableRequest) (*DDLResult, error)
	TableOperation(ctx context.Context, req TableOperationRequest) (*DDLResult, error)
	BatchTableOperation(ctx context.Context, req BatchTableOperationRequest) (*DDLResult, error)
	ShowCreateTable(ctx context.Context, database, table string) (string, error)
	ListProgrammables(ctx context.Context, database string) (*DatabaseProgrammables, error)
	ShowCreateProgrammable(ctx context.Context, database, kind, name string) (string, error)
	DropProgrammable(ctx context.Context, database, kind, name string, preview bool) (*DDLResult, error)
	QueryRows(ctx context.Context, req RowQueryRequest) (*RowPage, error)
	QueryColumnValues(ctx context.Context, req ColumnValuesRequest) (*ColumnValuesResult, error)
	InsertRow(ctx context.Context, database, table string, values map[string]any) (int64, error)
	UpdateRow(ctx context.Context, database, table string, key map[string]any, changes map[string]any) (int64, error)
	DeleteRows(ctx context.Context, database, table string, keys []map[string]any) (int64, error)
	ExecuteQuery(ctx context.Context, req ExecuteQueryRequest, onConnID func(uint64)) (*ExecuteQueryResponse, error)
	KillQuery(ctx context.Context, connID uint64) error
	Export(ctx context.Context, req ExportRequest, w io.Writer) error
	ImportSQL(ctx context.Context, database string, r io.Reader, totalBytes int64, stopOnError bool, onProgress func(ImportProgress)) error
	ImportCSV(ctx context.Context, database, table string, r io.Reader, totalBytes int64, hasHeader bool, onProgress func(ImportProgress)) error
	ExplainQuery(ctx context.Context, database, sqlText string) (*ExplainResult, error)
	GlobalSearch(ctx context.Context, query string, databases []string, limit int) ([]SearchResult, error)
	ListUsers(ctx context.Context) ([]UserAccount, error)
	ShowUserGrants(ctx context.Context, user, host string) ([]string, error)
	CreateUser(ctx context.Context, req CreateUserRequest) (*DDLResult, error)
	DropUser(ctx context.Context, user, host string, preview bool) (*DDLResult, error)
	ChangePrivileges(ctx context.Context, req PrivilegeChangeRequest) (*DDLResult, error)
	ListProcesses(ctx context.Context) ([]ProcessInfo, error)
	KillProcess(ctx context.Context, id uint64, queryOnly bool) error
	ServerStatus(ctx context.Context) (*ServerStatus, error)
	ListVariables(ctx context.Context, filter string) ([]ServerVariable, error)
	SetGlobalVariable(ctx context.Context, name, value string, preview bool) (*DDLResult, error)
	QuoteIdentifier(ident string) string
}

// SchemaManager is an optional capability interface for engines with schemas inside databases (e.g. PostgreSQL).
type SchemaManager interface {
	CreateSchema(ctx context.Context, req CreateSchemaRequest) (*DDLResult, error)
	DropSchema(ctx context.Context, database, schema string, cascade, preview bool) (*DDLResult, error)
}

// DatabaseMaintenanceManager is an optional capability interface for database-wide maintenance (e.g. VACUUM, REINDEX DATABASE).
type DatabaseMaintenanceManager interface {
	DatabaseOperation(ctx context.Context, req DatabaseOperationRequest) (*DDLResult, error)
}

// MaterializedViewManager is an optional capability interface for refreshing materialized views.
type MaterializedViewManager interface {
	RefreshMaterializedView(ctx context.Context, database, schema, name string, concurrently, preview bool) (*DDLResult, error)
}

// ForceDropDatabaseManager is an optional capability interface for dropping a database with active connection termination.
type ForceDropDatabaseManager interface {
	DropDatabaseWithOptions(ctx context.Context, database string, force, preview bool) (*DDLResult, error)
}

// RowReturningInserter is an optional capability interface for drivers that can return
// the inserted row (including auto-generated primary keys and defaults).
type RowReturningInserter interface {
	InsertRowReturning(ctx context.Context, database, table string, values map[string]any) (map[string]any, error)
}

type (
	schemaCtxKey   struct{}
	tableCtxKey    struct{}
	databaseCtxKey struct{}
)

// WithSchema attaches a target schema name to ctx for schema-aware drivers.
func WithSchema(ctx context.Context, schema string) context.Context {
	if schema == "" {
		return ctx
	}
	return context.WithValue(ctx, schemaCtxKey{}, schema)
}

// SchemaFromContext retrieves any schema name attached to ctx via WithSchema.
func SchemaFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	v, _ := ctx.Value(schemaCtxKey{}).(string)
	return v
}

// WithTable attaches a target table name to ctx for table-scoped operations.
func WithTable(ctx context.Context, table string) context.Context {
	if table == "" {
		return ctx
	}
	return context.WithValue(ctx, tableCtxKey{}, table)
}

// TableFromContext retrieves any table name attached to ctx via WithTable.
func TableFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	v, _ := ctx.Value(tableCtxKey{}).(string)
	return v
}

// WithDatabase attaches a target database name to ctx for database-scoped operations.
func WithDatabase(ctx context.Context, database string) context.Context {
	if database == "" {
		return ctx
	}
	return context.WithValue(ctx, databaseCtxKey{}, database)
}

// DatabaseFromContext retrieves any database name attached to ctx via WithDatabase.
func DatabaseFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	v, _ := ctx.Value(databaseCtxKey{}).(string)
	return v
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
