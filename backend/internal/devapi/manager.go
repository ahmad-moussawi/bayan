package devapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log/slog"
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
	requestCount   atomic.Int64
	closing        bool
	inFlight       sync.WaitGroup

	mu       sync.RWMutex
	snapshot *SchemaSnapshot
}

func (inst *Instance) getSnapshot() *SchemaSnapshot {
	inst.mu.RLock()
	defer inst.mu.RUnlock()
	return inst.snapshot
}

func (inst *Instance) info() EndpointInfo {
	inst.mu.RLock()
	snap := inst.snapshot
	inst.mu.RUnlock()

	cors := make([]string, len(inst.cfg.CORSOrigins))
	copy(cors, inst.cfg.CORSOrigins)
	return EndpointInfo{
		ID:           inst.id,
		Database:     snap.Database,
		Schema:       snap.Schema,
		Engine:       snap.Engine,
		Addr:         inst.addr,
		BaseURL:      inst.baseURL,
		RestBaseURL:  inst.baseURL + "/rest",
		OpenAPIURL:   inst.baseURL + "/openapi.json",
		DocsURL:      inst.baseURL + "/docs",
		ReadOnly:     inst.cfg.ReadOnly,
		Mounted:      inst.cfg.MountedOnly,
		HasAPIKey:    inst.cfg.APIKey != "",
		CORSOrigins:  cors,
		Tables:       snap.Summaries(),
		StartedAt:    inst.startedAt,
		RefreshedAt:  snap.RefreshedAt,
		RequestCount: inst.requestCount.Load(),
	}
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

	// Introspect before binding so invalid DB/schema/table names fail cleanly without touching ports.
	snap, err := Introspect(ctx, conn, cfg.Database, cfg.Schema, cfg.Tables, cfg.ReadOnly)
	if err != nil {
		return nil, err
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
		snapshot:       snap,
	}

	restSrv := &restServer{
		conn:             conn,
		readOnly:         cfg.ReadOnly,
		apiKey:           cfg.APIKey,
		corsOrigins:      cfg.CORSOrigins,
		allowNonLoopback: cfg.AllowNonLoopback,
		mountedOnly:      cfg.MountedOnly,
		logger:           m.logger,
		getSnapshot:      inst.getSnapshot,
		getInfo:          inst.info,
		requestCount:     &inst.requestCount,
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
func (m *Manager) Refresh(ctx context.Context, ownerSessionID, id string) (*EndpointInfo, error) {
	m.mu.RLock()
	inst, ok := m.items[id]
	m.mu.RUnlock()
	if !ok || inst.ownerSessionID != ownerSessionID {
		return nil, ErrNotFound
	}

	snap, err := Introspect(ctx, inst.conn, inst.cfg.Database, inst.cfg.Schema, inst.cfg.Tables, inst.cfg.ReadOnly)
	if err != nil {
		return nil, err
	}
	inst.mu.Lock()
	inst.snapshot = snap
	inst.mu.Unlock()

	info := inst.info()
	return &info, nil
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
