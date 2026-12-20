package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	sshtunnel "bayan/internal/db/ssh"
)

const (
	ModeLocal  = "local"
	ModeServer = "server"

	defaultLocalAddr  = "127.0.0.1:8080"
	defaultServerAddr = "0.0.0.0:8080"
)

var (
	validServerEngines    = []string{"mysql", "mariadb", "postgres", "sqlite"}
	defaultSQLitePatterns = []string{"*.sqlite", "*.sqlite3", "*.db"}
)

// SSHPreset describes optional pre-configured SSH bastion target details.
type SSHPreset struct {
	Host               string `yaml:"host" json:"host"`
	Port               int    `yaml:"port,omitempty" json:"port,omitempty"`
	User               string `yaml:"user,omitempty" json:"user,omitempty"`
	PrivateKeyPath     string `yaml:"private_key_path,omitempty" json:"privateKeyPath,omitempty"`
	UseAgent           bool   `yaml:"use_agent,omitempty" json:"useAgent,omitempty"`
	HostKeyFingerprint string `yaml:"host_key_fingerprint,omitempty" json:"hostKeyFingerprint,omitempty"`
}

// ServerPreset describes a pre-configured database target exposed to the UI.
// Credentials are never stored in or serialized from ServerPreset.
type ServerPreset struct {
	ID              string     `yaml:"id" json:"id"`
	Name            string     `yaml:"name" json:"name"`
	Engine          string     `yaml:"engine" json:"engine"`
	Host            string     `yaml:"host,omitempty" json:"host,omitempty"`
	Port            int        `yaml:"port,omitempty" json:"port,omitempty"`
	Socket          string     `yaml:"socket,omitempty" json:"socket,omitempty"`
	Database        string     `yaml:"database,omitempty" json:"database,omitempty"`
	CreateIfMissing bool       `yaml:"create_if_missing,omitempty" json:"createIfMissing,omitempty"`
	TLS             string     `yaml:"tls,omitempty" json:"tls,omitempty"`
	ReadOnly        bool       `yaml:"read_only,omitempty" json:"readOnly,omitempty"`
	SSH             *SSHPreset `yaml:"ssh,omitempty" json:"ssh,omitempty"`
}

// Config holds runtime configuration for Bayan.
type Config struct {
	Mode                  string         `yaml:"mode"`
	Addr                  string         `yaml:"addr"`
	ReadOnly              bool           `yaml:"read_only"`
	OpenBrowser           bool           `yaml:"open_browser"`
	ConnectionsFile       string         `yaml:"connections_file,omitempty"`
	TLSCert               string         `yaml:"tls_cert,omitempty"`
	TLSKey                string         `yaml:"tls_key,omitempty"`
	AllowedHosts          []string       `yaml:"allowed_hosts"`
	AllowedSQLiteDirs     []string       `yaml:"allowed_sqlite_dirs,omitempty"`
	AllowedSQLitePatterns []string       `yaml:"allowed_sqlite_patterns,omitempty"`
	SessionTTL            time.Duration  `yaml:"session_ttl"`
	MaxOpenConns          int            `yaml:"max_open_conns"`
	MaxIdleConns          int            `yaml:"max_idle_conns"`
	EnableDevAPI          bool           `yaml:"enable_dev_api"`
	Servers               []ServerPreset `yaml:"servers"`
}

// Overrides carries explicit CLI flag values (nil means flag was not set).
type Overrides struct {
	Mode            *string
	Addr            *string
	ReadOnly        *bool
	OpenBrowser     *bool
	EnableDevAPI    *bool
	ConnectionsFile *string
	TLSCert         *string
	TLSKey          *string
}

// DefaultConfig returns baseline configuration values.
func DefaultConfig() Config {
	return Config{
		Mode:         ModeLocal,
		Addr:         "",
		ReadOnly:     false,
		OpenBrowser:  false,
		SessionTTL:   30 * time.Minute,
		MaxOpenConns: 10,
		MaxIdleConns: 2,
	}
}

// DefaultConfigDir returns the OS-appropriate user configuration directory for Bayan.
func DefaultConfigDir() string {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		return filepath.Join(".", ".bayan")
	}
	return filepath.Join(base, "bayan")
}

// EffectiveConnectionsFile returns the YAML connections store path, or "" when browser storage is used.
func (c *Config) EffectiveConnectionsFile() string {
	if explicit := strings.TrimSpace(c.ConnectionsFile); explicit != "" {
		if expanded, err := sshtunnel.ExpandPath(explicit); err == nil && expanded != "" {
			return expanded
		}
		return filepath.Clean(explicit)
	}
	if strings.EqualFold(strings.TrimSpace(c.Mode), ModeLocal) {
		return filepath.Join(DefaultConfigDir(), "connections.yaml")
	}
	return ""
}

// Load reads configuration with precedence:
// defaults -> YAML file -> environment variables -> CLI overrides.
func Load(configPath string, overrides Overrides) (*Config, error) {
	cfg := DefaultConfig()

	resolvedPath, explicit, err := resolveConfigPath(configPath)
	if err != nil {
		return nil, err
	}
	if resolvedPath != "" {
		if err := loadYAML(resolvedPath, &cfg, explicit); err != nil {
			return nil, err
		}
	}

	if err := applyEnv(&cfg); err != nil {
		return nil, err
	}

	applyOverrides(&cfg, overrides)

	cfg.Mode = strings.ToLower(strings.TrimSpace(cfg.Mode))
	if cfg.Addr == "" {
		if cfg.Mode == ModeServer {
			cfg.Addr = defaultServerAddr
		} else {
			cfg.Addr = defaultLocalAddr
		}
	}

	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	return &cfg, nil
}

// TLSEnabled reports whether native HTTPS listener certificates are configured.
func (c *Config) TLSEnabled() bool {
	return strings.TrimSpace(c.TLSCert) != "" && strings.TrimSpace(c.TLSKey) != ""
}

// DevAPIEnabled reports whether the UI-managed Dev API feature is permitted.
// Enabled by default in local mode; opt-in via enable_dev_api in server mode.
func (c *Config) DevAPIEnabled() bool {
	if c == nil {
		return false
	}
	return c.Mode == ModeLocal || c.EnableDevAPI
}

// Validate checks configuration values and normalizes server preset fields.
func (c *Config) Validate() error {
	if c.Mode != ModeLocal && c.Mode != ModeServer {
		return fmt.Errorf("invalid mode %q: must be %q or %q", c.Mode, ModeLocal, ModeServer)
	}
	if strings.TrimSpace(c.Addr) == "" {
		return errors.New("addr must not be empty")
	}
	hasCert := strings.TrimSpace(c.TLSCert) != ""
	hasKey := strings.TrimSpace(c.TLSKey) != ""
	if hasCert != hasKey {
		return errors.New("both tls_cert and tls_key must be set together")
	}
	if c.SessionTTL <= 0 {
		return errors.New("session_ttl must be positive")
	}
	if c.MaxOpenConns <= 0 {
		return errors.New("max_open_conns must be positive")
	}
	if c.MaxIdleConns < 0 || c.MaxIdleConns > c.MaxOpenConns {
		return errors.New("max_idle_conns must be between 0 and max_open_conns")
	}

	seenIDs := make(map[string]struct{}, len(c.Servers))
	for i := range c.Servers {
		srv := &c.Servers[i]
		srv.ID = strings.TrimSpace(srv.ID)
		srv.Name = strings.TrimSpace(srv.Name)
		srv.Engine = strings.ToLower(strings.TrimSpace(srv.Engine))
		if srv.Engine == "" {
			srv.Engine = "mysql"
		}
		if srv.ID == "" {
			return fmt.Errorf("servers[%d].id is required", i)
		}
		if _, dup := seenIDs[srv.ID]; dup {
			return fmt.Errorf("duplicate server id %q", srv.ID)
		}
		seenIDs[srv.ID] = struct{}{}
		if srv.Name == "" {
			srv.Name = srv.ID
		}
		if !slices.Contains(validServerEngines, srv.Engine) {
			return fmt.Errorf("servers[%d] (%s): unsupported engine %q", i, srv.ID, srv.Engine)
		}
		if srv.Engine == "sqlite" {
			if strings.TrimSpace(srv.Database) == "" {
				return fmt.Errorf("servers[%d] (%s): database file path is required for sqlite", i, srv.ID)
			}
			effectiveCreate := srv.CreateIfMissing && !srv.ReadOnly && !c.ReadOnly
			srv.CreateIfMissing = effectiveCreate
			if c.Mode == ModeServer {
				cleaned, err := c.ValidateSQLitePath(srv.Database, effectiveCreate)
				if err != nil {
					return fmt.Errorf("servers[%d] (%s): %w", i, srv.ID, err)
				}
				srv.Database = cleaned
			}
			continue
		}
		if srv.Host == "" && srv.Socket == "" {
			return fmt.Errorf("servers[%d] (%s): host or socket is required", i, srv.ID)
		}
	}
	return nil
}

// ValidateSQLitePath normalizes and enforces server-mode directory & pattern policies on SQLite file paths.
func (c *Config) ValidateSQLitePath(rawPath string, createIfMissing bool) (string, error) {
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		return "", errors.New("sqlite database path is required")
	}
	if strings.ContainsRune(trimmed, 0) {
		return "", errors.New("sqlite database path contains NUL byte")
	}

	if c == nil || c.Mode != ModeServer {
		if strings.EqualFold(trimmed, ":memory:") {
			return ":memory:", nil
		}
		absPath, err := filepath.Abs(trimmed)
		if err != nil {
			return "", fmt.Errorf("resolve sqlite path: %w", err)
		}
		return absPath, nil
	}

	if strings.EqualFold(trimmed, ":memory:") {
		return "", errors.New("in-memory sqlite databases are not allowed in server mode")
	}
	if len(c.AllowedSQLiteDirs) == 0 {
		return "", errors.New("SQLite requires allowed_sqlite_dirs to be configured in server mode")
	}

	absPath, err := filepath.Abs(trimmed)
	if err != nil {
		return "", fmt.Errorf("resolve sqlite path: %w", err)
	}

	resolvedPath, err := resolveSQLiteTargetForContainment(absPath, createIfMissing)
	if err != nil {
		return "", err
	}

	patterns := c.AllowedSQLitePatterns
	if len(patterns) == 0 {
		patterns = defaultSQLitePatterns
	}
	baseLower := strings.ToLower(filepath.Base(resolvedPath))
	slashPathLower := strings.ToLower(filepath.ToSlash(resolvedPath))
	matchedPattern := false
	for _, pat := range patterns {
		p := strings.ToLower(strings.TrimSpace(pat))
		if p == "" {
			continue
		}
		target := baseLower
		if strings.Contains(p, "/") {
			target = slashPathLower
		}
		if ok, matchErr := filepath.Match(p, target); matchErr == nil && ok {
			matchedPattern = true
			break
		}
	}
	if !matchedPattern {
		return "", fmt.Errorf("sqlite path %q does not match allowed_sqlite_patterns", filepath.Base(resolvedPath))
	}

	for _, rawDir := range c.AllowedSQLiteDirs {
		trimmedDir := strings.TrimSpace(rawDir)
		if trimmedDir == "" {
			continue
		}
		absDir, dirErr := filepath.Abs(trimmedDir)
		if dirErr != nil {
			continue
		}
		evalDir := absDir
		if resolvedDir, evalErr := filepath.EvalSymlinks(absDir); evalErr == nil {
			evalDir = resolvedDir
		}
		rel, relErr := filepath.Rel(evalDir, resolvedPath)
		if relErr == nil && rel != "." && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return resolvedPath, nil
		}
	}

	return "", fmt.Errorf("sqlite path %q is outside allowed_sqlite_dirs", absPath)
}

func resolveSQLiteTargetForContainment(absPath string, createIfMissing bool) (string, error) {
	linfo, lerr := os.Lstat(absPath)
	if lerr == nil {
		resolved, err := filepath.EvalSymlinks(absPath)
		if err != nil {
			if linfo.Mode()&os.ModeSymlink != 0 {
				return "", fmt.Errorf("sqlite path %q is a broken symlink", absPath)
			}
			return "", fmt.Errorf("inspect sqlite path %q: %w", absPath, err)
		}
		info, statErr := os.Stat(resolved)
		if statErr != nil {
			return "", fmt.Errorf("inspect sqlite path %q: %w", absPath, statErr)
		}
		if info.IsDir() {
			return "", fmt.Errorf("sqlite path %q is a directory", absPath)
		}
		return resolved, nil
	}
	if !os.IsNotExist(lerr) {
		return "", fmt.Errorf("inspect sqlite path %q: %w", absPath, lerr)
	}
	if !createIfMissing {
		return "", fmt.Errorf("sqlite path %q does not exist", absPath)
	}
	dir := filepath.Dir(absPath)
	resolvedDir, dirErr := filepath.EvalSymlinks(dir)
	if dirErr != nil {
		return "", fmt.Errorf("sqlite parent directory %q does not exist: %w", dir, dirErr)
	}
	dirInfo, dirStatErr := os.Stat(resolvedDir)
	if dirStatErr != nil || !dirInfo.IsDir() {
		return "", fmt.Errorf("sqlite parent path %q is not a directory", dir)
	}
	return filepath.Join(resolvedDir, filepath.Base(absPath)), nil
}

func resolveConfigPath(flagPath string) (path string, explicit bool, err error) {
	if p := strings.TrimSpace(flagPath); p != "" {
		return p, true, nil
	}
	if envPath := strings.TrimSpace(os.Getenv("BAYAN_CONFIG")); envPath != "" {
		return envPath, true, nil
	}

	candidates := []string{
		"bayan.yaml",
		"bayan.yml",
		filepath.Join(DefaultConfigDir(), "bayan.yaml"),
	}
	for _, candidate := range candidates {
		info, statErr := os.Stat(candidate)
		if statErr == nil && !info.IsDir() {
			return candidate, false, nil
		}
	}
	return "", false, nil
}

func loadYAML(path string, cfg *Config, explicit bool) error {
	data, err := os.ReadFile(path)
	if err != nil {
		if !explicit && errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("read config %q: %w", path, err)
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return nil
	}
	if err := yaml.Unmarshal(data, cfg); err != nil {
		return fmt.Errorf("parse config %q: %w", path, err)
	}
	return nil
}

func applyEnv(cfg *Config) error {
	if v := strings.TrimSpace(os.Getenv("BAYAN_MODE")); v != "" {
		cfg.Mode = v
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_ADDR")); v != "" {
		cfg.Addr = v
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_READ_ONLY")); v != "" {
		parsed, err := strconv.ParseBool(v)
		if err != nil {
			return fmt.Errorf("invalid BAYAN_READ_ONLY %q: %w", v, err)
		}
		cfg.ReadOnly = parsed
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_OPEN_BROWSER")); v != "" {
		parsed, err := strconv.ParseBool(v)
		if err != nil {
			return fmt.Errorf("invalid BAYAN_OPEN_BROWSER %q: %w", v, err)
		}
		cfg.OpenBrowser = parsed
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_CONNECTIONS_FILE")); v != "" {
		cfg.ConnectionsFile = v
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_TLS_CERT")); v != "" {
		cfg.TLSCert = v
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_TLS_KEY")); v != "" {
		cfg.TLSKey = v
	}
	if v, ok := os.LookupEnv("BAYAN_ALLOWED_HOSTS"); ok {
		cfg.AllowedHosts = splitCommaList(v)
	}
	if v, ok := os.LookupEnv("BAYAN_ALLOWED_SQLITE_DIRS"); ok {
		cfg.AllowedSQLiteDirs = splitCommaList(v)
	}
	if v, ok := os.LookupEnv("BAYAN_ALLOWED_SQLITE_PATTERNS"); ok {
		cfg.AllowedSQLitePatterns = splitCommaList(v)
	}
	if v := strings.TrimSpace(os.Getenv("BAYAN_ENABLE_DEV_API")); v != "" {
		parsed, err := strconv.ParseBool(v)
		if err != nil {
			return fmt.Errorf("invalid BAYAN_ENABLE_DEV_API %q: %w", v, err)
		}
		cfg.EnableDevAPI = parsed
	}
	return nil
}

func applyOverrides(cfg *Config, o Overrides) {
	if o.Mode != nil {
		cfg.Mode = *o.Mode
	}
	if o.Addr != nil {
		cfg.Addr = *o.Addr
	}
	if o.ReadOnly != nil {
		cfg.ReadOnly = *o.ReadOnly
	}
	if o.OpenBrowser != nil {
		cfg.OpenBrowser = *o.OpenBrowser
	}
	if o.EnableDevAPI != nil {
		cfg.EnableDevAPI = *o.EnableDevAPI
	}
	if o.ConnectionsFile != nil {
		cfg.ConnectionsFile = *o.ConnectionsFile
	}
	if o.TLSCert != nil {
		cfg.TLSCert = *o.TLSCert
	}
	if o.TLSKey != nil {
		cfg.TLSKey = *o.TLSKey
	}
}

func splitCommaList(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		trimmed := strings.TrimSpace(p)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
