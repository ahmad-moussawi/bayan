package devapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
	"math"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"bayan/internal/db"
)

// Instance represents a running Dev API HTTP server bound to a local address.
type Instance struct {
	id             string
	ownerSessionID string
	conn           db.Conn
	cfg            Config
	addr           string
	baseURL        string
	startedAt      time.Time
	srv            *http.Server
	handler        http.Handler
	requestCount    atomic.Int64
	errorCount      atomic.Int64
	totalDurationMs atomic.Int64
	logs            *requestLogBuffer
	closing         bool
	inFlight        sync.WaitGroup

	mu             sync.RWMutex
	fullSnapshot   *SchemaSnapshot
	snapshot       *SchemaSnapshot
	gqlSchema      *gqlSchema
	allowlistMode  bool
	disabledTables map[string]bool
	readOnlyTables map[string]bool
}

type runtimeConfig struct {
	readOnly      bool
	enableREST    bool
	enableGraphQL bool
}

type runtimeState struct {
	snap      *SchemaSnapshot
	gqlSchema *gqlSchema
	cfg       runtimeConfig
}

func (inst *Instance) runtimeState() runtimeState {
	inst.mu.RLock()
	defer inst.mu.RUnlock()
	return runtimeState{
		snap:      inst.snapshot,
		gqlSchema: inst.gqlSchema,
		cfg: runtimeConfig{
			readOnly:      inst.cfg.ReadOnly,
			enableREST:    inst.cfg.EnableREST,
			enableGraphQL: inst.cfg.EnableGraphQL,
		},
	}
}

func (inst *Instance) recordLog(entry RequestLogEntry) {
	if entry.Status >= 400 || entry.HasGQLErrors {
		inst.errorCount.Add(1)
	}
	inst.totalDurationMs.Add(entry.DurationMs)
	if inst.logs != nil {
		inst.logs.Add(entry)
	}
}

func (inst *Instance) info() EndpointInfo {
	inst.mu.RLock()
	full := inst.fullSnapshot
	snap := inst.snapshot
	disabled := inst.disabledTables
	roTables := inst.readOnlyTables
	readOnly := inst.cfg.ReadOnly
	enableREST := inst.cfg.EnableREST
	enableGraphQL := inst.cfg.EnableGraphQL
	allSummaries := AllTableSummaries(full, disabled, roTables, readOnly)
	inst.mu.RUnlock()

	cors := make([]string, len(inst.cfg.CORSOrigins))
	copy(cors, inst.cfg.CORSOrigins)
	reqCount := inst.requestCount.Load()
	var avgLatency float64
	if reqCount > 0 {
		avgLatency = math.Round((float64(inst.totalDurationMs.Load())/float64(reqCount))*10) / 10
	}
	info := EndpointInfo{
		ID:            inst.id,
		Database:      snap.Database,
		Schema:        snap.Schema,
		Engine:        snap.Engine,
		Addr:          inst.addr,
		BaseURL:       inst.baseURL,
		EnableREST:    enableREST,
		EnableGraphQL: enableGraphQL,
		ReadOnly:      readOnly,
		Mounted:       inst.cfg.MountedOnly,
		HasAPIKey:     inst.cfg.APIKey != "",
		CORSOrigins:   cors,
		Tables:        snap.Summaries(),
		AllTables:     allSummaries,
		StartedAt:     inst.startedAt,
		RefreshedAt:   snap.RefreshedAt,
		RequestCount:  reqCount,
		ErrorCount:    inst.errorCount.Load(),
		AvgLatencyMs:  avgLatency,
	}
	if enableREST {
		info.RestBaseURL = inst.baseURL + "/rest"
		info.OpenAPIURL = inst.baseURL + "/openapi.json"
		info.DocsURL = inst.baseURL + "/docs"
	}
	if enableGraphQL {
		info.GraphQLURL = inst.baseURL + "/graphql"
		info.GraphQLSDLURL = inst.baseURL + "/graphql/schema.sdl"
	}
	return info
}

// Manager manages the lifecycle of running Dev API HTTP servers.
type Manager struct {
	logger *slog.Logger
	mu     sync.RWMutex
	items  map[string]*Instance
}

// NewManager creates a new Dev API lifecycle manager.
func NewManager(logger *slog.Logger) *Manager {
	if logger == nil {
		logger = slog.Default()
	}
	return &Manager{
		logger: logger,
		items:  make(map[string]*Instance),
	}
}

// Start introspects the target database/schema, binds an HTTP listener, and starts serving the REST API.
func (m *Manager) Start(ctx context.Context, ownerSessionID string, conn db.Conn, cfg Config) (*EndpointInfo, error) {
	if conn == nil {
		return nil, fmt.Errorf("%w: database connection is nil", ErrInvalidConfig)
	}

	var addr string
	if !cfg.MountedOnly {
		addr = strings.TrimSpace(cfg.Addr)
		if addr == "" {
			addr = "127.0.0.1:0"
		}
		host, _, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, fmt.Errorf("%w: invalid listen address %q: %v", ErrInvalidConfig, addr, err)
		}
		if !cfg.AllowNonLoopback && !isLoopbackBindHost(host) {
			return nil, fmt.Errorf("%w: non-loopback address %q is not permitted", ErrInvalidConfig, addr)
		}
	}

	if len(cfg.CORSOrigins) == 0 {
		cfg.CORSOrigins = []string{"*"}
	} else {
		cleaned := make([]string, 0, len(cfg.CORSOrigins))
		for _, o := range cfg.CORSOrigins {
			trimmed := strings.TrimSpace(o)
			if trimmed != "" {
				cleaned = append(cleaned, trimmed)
			}
		}
		if len(cleaned) == 0 {
			cleaned = []string{"*"}
		}
		cfg.CORSOrigins = cleaned
	}
	cfg.APIKey = strings.TrimSpace(cfg.APIKey)
	if !cfg.EnableREST && !cfg.EnableGraphQL {
		cfg.EnableREST = true
	}

	// Introspect all tables/views once so tables can be activated/deactivated live without re-binding.
	fullSnap, err := Introspect(ctx, conn, cfg.Database, cfg.Schema, nil, false)
	if err != nil {
		return nil, err
	}
	disabledTables, allowlistMode, err := computeDisabledTables(fullSnap, cfg.Tables)
	if err != nil {
		return nil, err
	}
	readOnlyTables := make(map[string]bool, len(cfg.ReadOnlyTables))
	for _, raw := range cfg.ReadOnlyTables {
		name := strings.TrimSpace(raw)
		if name != "" {
			if _, ok := fullSnap.ByName[name]; ok {
				readOnlyTables[name] = true
			}
		}
	}
	snap := BuildFilteredSnapshot(fullSnap, disabledTables, readOnlyTables, cfg.ReadOnly)
	var gqlSch *gqlSchema
	if cfg.EnableGraphQL {
		gqlSch = buildGraphQLSchema(snap, cfg.ReadOnly)
	}

	id, err := newEndpointID()
	if err != nil {
		return nil, err
	}

	inst := &Instance{
		id:             id,
		ownerSessionID: ownerSessionID,
		conn:           conn,
		cfg:            cfg,
		startedAt:      time.Now().UTC(),
		logs:           newRequestLogBuffer(defaultMaxRequestLogs),
		fullSnapshot:   fullSnap,
		snapshot:       snap,
		gqlSchema:      gqlSch,
		allowlistMode:  allowlistMode,
		disabledTables: disabledTables,
		readOnlyTables: readOnlyTables,
	}

	restSrv := &restServer{
		conn:             conn,
		apiKey:           cfg.APIKey,
		corsOrigins:      cfg.CORSOrigins,
		allowNonLoopback: cfg.AllowNonLoopback,
		mountedOnly:      cfg.MountedOnly,
		logger:           m.logger,
		getState:         inst.runtimeState,
		getInfo:          inst.info,
		requestCount:     &inst.requestCount,
		recordLog:        inst.recordLog,
	}
	inst.handler = restSrv.handler()

	if cfg.MountedOnly {
		prefix := strings.TrimRight(strings.TrimSpace(cfg.BaseURLPrefix), "/")
		if prefix == "" {
			prefix = "/dev-api"
		}
		inst.baseURL = prefix + "/" + id

		m.mu.Lock()
		m.items[id] = inst
		m.mu.Unlock()

		m.logger.Info("devapi mounted",
			"id", id,
			"baseUrl", inst.baseURL,
			"database", snap.Database,
			"schema", snap.Schema,
			"engine", snap.Engine,
			"readOnly", cfg.ReadOnly,
			"tables", len(snap.Tables),
		)

		info := inst.info()
		return &info, nil
	}

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, fmt.Errorf("bind %s: %w", addr, err)
	}

	inst.addr = ln.Addr().String()
	inst.baseURL = buildBaseURL(inst.addr)
	inst.srv = &http.Server{
		Handler:           inst.handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	m.mu.Lock()
	m.items[id] = inst
	m.mu.Unlock()

	go func() {
		m.logger.Info("devapi listening",
			"id", id,
			"addr", inst.addr,
			"database", snap.Database,
			"schema", snap.Schema,
			"engine", snap.Engine,
			"readOnly", cfg.ReadOnly,
			"tables", len(snap.Tables),
		)
		if serveErr := inst.srv.Serve(ln); serveErr != nil && serveErr != http.ErrServerClosed {
			m.logger.Error("devapi server exited with error", "id", id, "error", serveErr)
		}
	}()

	info := inst.info()
	return &info, nil
}

// Has reports whether a running, non-closing endpoint with the given ID exists.
func (m *Manager) Has(id string) bool {
	m.mu.RLock()
	inst, ok := m.items[id]
	exists := ok && !inst.closing && inst.handler != nil
	m.mu.RUnlock()
	return exists
}

// ServeMounted dispatches an HTTP request to a running endpoint by ID.
// Tracks in-flight calls so Stop/StopBySession/CloseAll wait before returning and closing the DB conn.
func (m *Manager) ServeMounted(id string, w http.ResponseWriter, r *http.Request) bool {
	m.mu.RLock()
	inst, ok := m.items[id]
	if !ok || inst.closing || inst.handler == nil {
		m.mu.RUnlock()
		return false
	}
	inst.inFlight.Add(1)
	m.mu.RUnlock()

	defer inst.inFlight.Done()
	inst.handler.ServeHTTP(w, r)
	return true
}

// List returns metadata for all running endpoints owned by ownerSessionID, sorted by StartedAt ascending.
func (m *Manager) List(ownerSessionID string) []EndpointInfo {
	m.mu.RLock()
	out := make([]EndpointInfo, 0)
	for _, inst := range m.items {
		if inst.ownerSessionID == ownerSessionID {
			out = append(out, inst.info())
		}
	}
	m.mu.RUnlock()

	sort.Slice(out, func(i, j int) bool {
		if !out[i].StartedAt.Equal(out[j].StartedAt) {
			return out[i].StartedAt.Before(out[j].StartedAt)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

// Get returns metadata for a single running endpoint owned by ownerSessionID.
func (m *Manager) Get(ownerSessionID, id string) (*EndpointInfo, bool) {
	m.mu.RLock()
	inst, ok := m.items[id]
	m.mu.RUnlock()
	if !ok || inst.ownerSessionID != ownerSessionID {
		return nil, false
	}
	info := inst.info()
	return &info, true
}

// Refresh re-introspects the database schema and atomically swaps the cached snapshot.
// Tracks in-flight execution so concurrent Stop/StopBySession waits before closing the DB connection.
func (m *Manager) Refresh(ctx context.Context, ownerSessionID, id string) (*EndpointInfo, error) {
	m.mu.RLock()
	inst, ok := m.items[id]
	if !ok || inst.closing || inst.ownerSessionID != ownerSessionID {
		m.mu.RUnlock()
		return nil, ErrNotFound
	}
	inst.inFlight.Add(1)
	m.mu.RUnlock()
	defer inst.inFlight.Done()

	fullSnap, err := Introspect(ctx, inst.conn, inst.cfg.Database, inst.cfg.Schema, nil, false)
	if err != nil {
		return nil, err
	}
	inst.mu.Lock()
	nextDisabled := make(map[string]bool, len(inst.disabledTables))
	if inst.allowlistMode {
		// In allowlist mode, keep newly discovered tables inactive until explicitly enabled.
		for _, tbl := range fullSnap.Tables {
			_, existed := inst.fullSnapshot.ByName[tbl.Name]
			if !existed || inst.disabledTables[tbl.Name] {
				nextDisabled[tbl.Name] = true
			}
		}
	} else {
		for name := range inst.disabledTables {
			if _, exists := fullSnap.ByName[name]; exists {
				nextDisabled[name] = true
			}
		}
	}
	nextRO := make(map[string]bool, len(inst.readOnlyTables))
	for name := range inst.readOnlyTables {
		if _, exists := fullSnap.ByName[name]; exists {
			nextRO[name] = true
		}
	}
	snap := BuildFilteredSnapshot(fullSnap, nextDisabled, nextRO, inst.cfg.ReadOnly)
	var gqlSch *gqlSchema
	if inst.cfg.EnableGraphQL {
		gqlSch = buildGraphQLSchema(snap, inst.cfg.ReadOnly)
	}
	inst.fullSnapshot = fullSnap
	inst.disabledTables = nextDisabled
	inst.readOnlyTables = nextRO
	inst.snapshot = snap
	inst.gqlSchema = gqlSch
	inst.mu.Unlock()

	info := inst.info()
	return &info, nil
}

// Update updates mutable settings (protocols, read-only mode, active tables, per-table read-only overrides)
// on a running endpoint without restarting its HTTP listener.
func (m *Manager) Update(ownerSessionID, id string, upd UpdateConfig) (*EndpointInfo, error) {
	m.mu.RLock()
	inst, ok := m.items[id]
	m.mu.RUnlock()
	if !ok || inst.ownerSessionID != ownerSessionID {
		return nil, ErrNotFound
	}

	inst.mu.Lock()
	nextRO := inst.cfg.ReadOnly
	if upd.ReadOnly != nil {
		nextRO = *upd.ReadOnly
	}
	nextREST := inst.cfg.EnableREST
	if upd.EnableREST != nil {
		nextREST = *upd.EnableREST
	}
	nextGQL := inst.cfg.EnableGraphQL
	if upd.EnableGraphQL != nil {
		nextGQL = *upd.EnableGraphQL
	}
	if !nextREST && !nextGQL {
		inst.mu.Unlock()
		return nil, fmt.Errorf("%w: at least one protocol (REST or GraphQL) must be enabled", ErrInvalidConfig)
	}

	nextDisabled := inst.disabledTables
	nextAllowlistMode := inst.allowlistMode
	if upd.ActiveTables != nil {
		activeSet := make(map[string]bool, len(*upd.ActiveTables))
		for _, raw := range *upd.ActiveTables {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			if _, exists := inst.fullSnapshot.ByName[name]; !exists {
				inst.mu.Unlock()
				return nil, fmt.Errorf("%w: table or view %q not found", ErrInvalidConfig, name)
			}
			activeSet[name] = true
		}
		nextDisabled = make(map[string]bool)
		for _, tbl := range inst.fullSnapshot.Tables {
			if !activeSet[tbl.Name] {
				nextDisabled[tbl.Name] = true
			}
		}
		nextAllowlistMode = len(nextDisabled) > 0
	}

	nextROTables := inst.readOnlyTables
	if upd.ReadOnlyTables != nil {
		nextROTables = make(map[string]bool, len(*upd.ReadOnlyTables))
		for _, raw := range *upd.ReadOnlyTables {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			if _, exists := inst.fullSnapshot.ByName[name]; !exists {
				inst.mu.Unlock()
				return nil, fmt.Errorf("%w: table or view %q not found", ErrInvalidConfig, name)
			}
			nextROTables[name] = true
		}
	}

	snap := BuildFilteredSnapshot(inst.fullSnapshot, nextDisabled, nextROTables, nextRO)
	var gqlSch *gqlSchema
	if nextGQL {
		gqlSch = buildGraphQLSchema(snap, nextRO)
	}
	inst.cfg.ReadOnly = nextRO
	inst.cfg.EnableREST = nextREST
	inst.cfg.EnableGraphQL = nextGQL
	inst.allowlistMode = nextAllowlistMode
	inst.disabledTables = nextDisabled
	inst.readOnlyTables = nextROTables
	inst.snapshot = snap
	inst.gqlSchema = gqlSch
	inst.mu.Unlock()

	info := inst.info()
	return &info, nil
}

// Logs returns recent request logs for an endpoint (newest first).
func (m *Manager) Logs(ownerSessionID, id string, limit int) ([]RequestLogEntry, error) {
	m.mu.RLock()
	inst, ok := m.items[id]
	m.mu.RUnlock()
	if !ok || inst.ownerSessionID != ownerSessionID {
		return nil, ErrNotFound
	}
	if inst.logs == nil {
		return []RequestLogEntry{}, nil
	}
	return inst.logs.List(limit), nil
}

// ClearLogs clears the in-memory request log buffer for an endpoint.
func (m *Manager) ClearLogs(ownerSessionID, id string) error {
	m.mu.RLock()
	inst, ok := m.items[id]
	m.mu.RUnlock()
	if !ok || inst.ownerSessionID != ownerSessionID {
		return ErrNotFound
	}
	if inst.logs != nil {
		inst.logs.Clear()
	}
	return nil
}

func computeDisabledTables(full *SchemaSnapshot, allowlist []string) (map[string]bool, bool, error) {
	disabled := make(map[string]bool)
	if len(allowlist) == 0 {
		return disabled, false, nil
	}
	allowSet := make(map[string]bool, len(allowlist))
	for _, raw := range allowlist {
		name := strings.TrimSpace(raw)
		if name == "" {
			continue
		}
		if _, exists := full.ByName[name]; !exists {
			if full.Schema != "" {
				return nil, false, fmt.Errorf("%w: table or view %q not found in %s.%s", ErrInvalidConfig, name, full.Database, full.Schema)
			}
			return nil, false, fmt.Errorf("%w: table or view %q not found in %q", ErrInvalidConfig, name, full.Database)
		}
		allowSet[name] = true
	}
	if len(allowSet) == 0 {
		return disabled, false, nil
	}
	for _, tbl := range full.Tables {
		if !allowSet[tbl.Name] {
			disabled[tbl.Name] = true
		}
	}
	return disabled, true, nil
}

// Stop gracefully shuts down and removes the endpoint with the given ID.
func (m *Manager) Stop(ctx context.Context, ownerSessionID, id string) error {
	m.mu.Lock()
	inst, ok := m.items[id]
	if !ok || inst.ownerSessionID != ownerSessionID {
		m.mu.Unlock()
		return ErrNotFound
	}
	inst.closing = true
	delete(m.items, id)
	m.mu.Unlock()

	return shutdownInstance(ctx, inst)
}

// StopBySession gracefully shuts down all endpoints owned by ownerSessionID.
func (m *Manager) StopBySession(ownerSessionID string) {
	m.mu.Lock()
	var targets []*Instance
	for id, inst := range m.items {
		if inst.ownerSessionID == ownerSessionID {
			inst.closing = true
			targets = append(targets, inst)
			delete(m.items, id)
		}
	}
	m.mu.Unlock()

	for _, inst := range targets {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := shutdownInstance(ctx, inst); err != nil {
			m.logger.Warn("devapi shutdown error", "id", inst.id, "error", err)
		}
		cancel()
	}
}

// CloseAll gracefully shuts down every running endpoint managed by m.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	targets := make([]*Instance, 0, len(m.items))
	for id, inst := range m.items {
		inst.closing = true
		targets = append(targets, inst)
		delete(m.items, id)
	}
	m.mu.Unlock()

	for _, inst := range targets {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := shutdownInstance(ctx, inst); err != nil {
			m.logger.Warn("devapi shutdown error", "id", inst.id, "error", err)
		}
		cancel()
	}
}

func shutdownInstance(ctx context.Context, inst *Instance) error {
	if inst == nil {
		return nil
	}
	var srvErr error
	if inst.srv != nil {
		srvErr = inst.srv.Shutdown(ctx)
	}
	done := make(chan struct{})
	go func() {
		inst.inFlight.Wait()
		close(done)
	}()
	select {
	case <-done:
		return srvErr
	case <-ctx.Done():
		if srvErr != nil {
			return srvErr
		}
		return ctx.Err()
	}
}

func isLoopbackBindHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func buildBaseURL(actualAddr string) string {
	host, port, err := net.SplitHostPort(actualAddr)
	if err != nil {
		return "http://" + actualAddr
	}
	switch host {
	case "", "0.0.0.0", "::":
		host = "127.0.0.1"
	}
	return "http://" + net.JoinHostPort(host, port)
}

func newEndpointID() (string, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}
