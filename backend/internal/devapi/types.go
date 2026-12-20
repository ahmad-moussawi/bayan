package devapi

import (
	"errors"
	"time"
)

var (
	// ErrNotFound is returned when an endpoint ID does not exist or is not owned by the caller.
	ErrNotFound = errors.New("devapi: endpoint not found")
	// ErrInvalidConfig is returned when a Dev API server configuration is invalid.
	ErrInvalidConfig = errors.New("devapi: invalid configuration")
)

// Config configures a local Dev API HTTP server for a single database (and optional schema).
type Config struct {
	Database         string
	Schema           string
	Addr             string
	ReadOnly         bool
	APIKey           string
	CORSOrigins      []string
	Tables           []string
	ReadOnlyTables   []string
	EnableREST       bool
	EnableGraphQL    bool
	AllowNonLoopback bool
	MountedOnly      bool
	BaseURLPrefix    string
}

// UpdateConfig updates mutable runtime settings for a running Dev API server without restarting its listener.
type UpdateConfig struct {
	ReadOnly       *bool
	EnableREST     *bool
	EnableGraphQL  *bool
	ActiveTables   *[]string
	ReadOnlyTables *[]string
}

// RequestLogEntry records a single HTTP/GraphQL request handled by a Dev API server.
// Sensitive headers (Authorization, X-API-Key) are intentionally never recorded.
type RequestLogEntry struct {
	ID           int64     `json:"id"`
	Timestamp    time.Time `json:"timestamp"`
	Protocol     string    `json:"protocol"`
	Method       string    `json:"method"`
	Path         string    `json:"path"`
	Query        string    `json:"query,omitempty"`
	Operation    string    `json:"operation,omitempty"`
	Status       int       `json:"status"`
	DurationMs   int64     `json:"durationMs"`
	Bytes        int64     `json:"bytes"`
	RemoteAddr   string    `json:"remoteAddr,omitempty"`
	Error        string    `json:"error,omitempty"`
	HasGQLErrors bool      `json:"hasGqlErrors,omitempty"`
}

// TableSummary describes an exposed table, view, or materialized view.
type TableSummary struct {
	Name            string   `json:"name"`
	Schema          string   `json:"schema,omitempty"`
	Type            string   `json:"type"`
	PrimaryKey       []string `json:"primaryKey"`
	Writable         bool     `json:"writable"`
	Active           bool     `json:"active"`
	ReadOnlyOverride bool     `json:"readOnlyOverride,omitempty"`
	RowPath          string   `json:"rowPath"`
	ColumnCount     int      `json:"columnCount"`
	ForeignKeyCount int      `json:"foreignKeyCount"`
}

// EndpointInfo reports the public runtime metadata of a running Dev API server.
// Raw API keys are intentionally omitted.
type EndpointInfo struct {
	ID           string         `json:"id"`
	Database     string         `json:"database"`
	Schema       string         `json:"schema,omitempty"`
	Engine       string         `json:"engine"`
	Addr         string         `json:"addr"`
	BaseURL       string         `json:"baseUrl"`
	EnableREST    bool           `json:"enableRest"`
	EnableGraphQL bool           `json:"enableGraphql"`
	RestBaseURL   string         `json:"restBaseUrl,omitempty"`
	OpenAPIURL    string         `json:"openApiUrl,omitempty"`
	DocsURL       string         `json:"docsUrl,omitempty"`
	GraphQLURL    string         `json:"graphqlUrl,omitempty"`
	GraphQLSDLURL string         `json:"graphqlSdlUrl,omitempty"`
	ReadOnly      bool           `json:"readOnly"`
	Mounted      bool           `json:"mounted,omitempty"`
	HasAPIKey    bool           `json:"hasApiKey"`
	CORSOrigins  []string       `json:"corsOrigins"`
	Tables        []TableSummary `json:"tables"`
	AllTables     []TableSummary `json:"allTables,omitempty"`
	StartedAt     time.Time      `json:"startedAt"`
	RefreshedAt   time.Time      `json:"refreshedAt"`
	RequestCount  int64          `json:"requestCount"`
	ErrorCount    int64          `json:"errorCount"`
	AvgLatencyMs  float64        `json:"avgLatencyMs"`
}
