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
	EnableREST       bool
	AllowNonLoopback bool
	MountedOnly      bool
	BaseURLPrefix    string
}

// TableSummary describes an exposed table, view, or materialized view.
type TableSummary struct {
	Name            string   `json:"name"`
	Schema          string   `json:"schema,omitempty"`
	Type            string   `json:"type"`
	PrimaryKey      []string `json:"primaryKey"`
	Writable        bool     `json:"writable"`
	RowPath         string   `json:"rowPath"`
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
	BaseURL      string         `json:"baseUrl"`
	RestBaseURL  string         `json:"restBaseUrl"`
	OpenAPIURL   string         `json:"openApiUrl"`
	DocsURL      string         `json:"docsUrl"`
	ReadOnly     bool           `json:"readOnly"`
	Mounted      bool           `json:"mounted,omitempty"`
	HasAPIKey    bool           `json:"hasApiKey"`
	CORSOrigins  []string       `json:"corsOrigins"`
	Tables       []TableSummary `json:"tables"`
	StartedAt    time.Time      `json:"startedAt"`
	RefreshedAt  time.Time      `json:"refreshedAt"`
	RequestCount int64          `json:"requestCount"`
}
