package session

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"

	"bayan/internal/db"
)

const DefaultMaxTotalSessions = 256

var (
	ErrSessionNotFound = errors.New("session not found or expired")
	ErrQueryNotFound   = errors.New("query not found")
	ErrImportNotFound  = errors.New("import not found")
	ErrExportNotFound  = errors.New("export not found")
)

// Meta stores non-secret connection details for a session.
type Meta struct {
	ID            string          `json:"id"`
	ConnectionID  string          `json:"connectionId,omitempty"`
	ServerID      string          `json:"serverId,omitempty"`
	Label         string          `json:"label"`
	Engine        string          `json:"engine"`
	Host          string          `json:"host,omitempty"`
	Port          int             `json:"port,omitempty"`
	Socket        string          `json:"socket,omitempty"`
	Username      string          `json:"username"`
	Database      string          `json:"database,omitempty"`
	ReadOnly      bool            `json:"readOnly"`
	SSHEnabled    bool            `json:"sshEnabled,omitempty"`
	Capabilities  db.Capabilities `json:"capabilities"`
	ServerVersion string          `json:"serverVersion"`
}

// ActiveQuery tracks a running SQL query for cancellation.
type ActiveQuery struct {
	Cancel context.CancelFunc
	ConnID uint64
}

// Session represents an authenticated database connection pool.
type Session struct {
	ID         string
	PublicID   string
	CSRFToken  string
	Meta       Meta
	Conn       db.Conn
	CreatedAt  time.Time
	LastUsedAt time.Time

	qmu           sync.Mutex
	activeQueries map[string]*ActiveQuery
	activeImports map[string]*db.ImportController
	activeExports map[string]*ExportTracker
}

// Manager manages active database sessions, idle reaping, and query cancellation.
type Manager struct {
	ttl         time.Duration
	maxSessions int
	mu          sync.RWMutex
	items       map[string]*Session
	onClose     func(*Session)
	stopCh      chan struct{}
	doneCh      chan struct{}
	once        sync.Once
}

// NewManager creates a session manager and starts a background idle reaper.
func NewManager(ttl, reaperInterval time.Duration) *Manager {
	if ttl <= 0 {
		ttl = 30 * time.Minute
	}
	if reaperInterval <= 0 {
		reaperInterval = time.Minute
	}
	m := &Manager{
		ttl:         ttl,
		maxSessions: DefaultMaxTotalSessions,
		items:       make(map[string]*Session),
		stopCh:      make(chan struct{}),
		doneCh:      make(chan struct{}),
	}
	go m.reapLoop(reaperInterval)
	return m
}

// SetMaxSessions configures the maximum concurrent sessions retained by the manager (<=0 disables cap).
func (m *Manager) SetMaxSessions(limit int) {
	m.mu.Lock()
	m.maxSessions = limit
	m.mu.Unlock()
}

// SetOnClose registers a callback invoked whenever a session is deleted, evicted, reaped, or closed.
func (m *Manager) SetOnClose(fn func(*Session)) {
	m.mu.Lock()
	m.onClose = fn
	m.mu.Unlock()
}

// Create registers a new session with cryptographically random ID, PublicID, and CSRF token.
func (m *Manager) Create(meta Meta, conn db.Conn) (*Session, error) {
	if conn == nil {
		return nil, errors.New("session: conn is nil")
	}
	id, err := randomToken(32)
	if err != nil {
		return nil, err
	}
	publicID, err := randomToken(16)
	if err != nil {
		return nil, err
	}
	csrf, err := randomToken(32)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	meta.ID = publicID
	sess := &Session{
		ID:            id,
		PublicID:      publicID,
		CSRFToken:     csrf,
		Meta:          meta,
		Conn:          conn,
		CreatedAt:     now,
		LastUsedAt:    now,
		activeQueries: make(map[string]*ActiveQuery),
		activeImports: make(map[string]*db.ImportController),
		activeExports: make(map[string]*ExportTracker),
	}

	var toClose []*Session
	m.mu.Lock()
	for existingID, existing := range m.items {
		if now.Sub(existing.LastUsedAt) > m.ttl {
			delete(m.items, existingID)
			toClose = append(toClose, existing)
		}
	}
	for m.maxSessions > 0 && len(m.items) >= m.maxSessions {
		var oldest *Session
		for _, candidate := range m.items {
			if oldest == nil || sessionOlder(candidate, oldest) {
				oldest = candidate
			}
		}
		if oldest == nil {
			break
		}
		delete(m.items, oldest.ID)
		toClose = append(toClose, oldest)
	}
	m.items[id] = sess
	onClose := m.onClose
	m.mu.Unlock()

	closeSessions(toClose, onClose)
	return sess, nil
}

func sessionOlder(a, b *Session) bool {
	if !a.LastUsedAt.Equal(b.LastUsedAt) {
		return a.LastUsedAt.Before(b.LastUsedAt)
	}
	if !a.CreatedAt.Equal(b.CreatedAt) {
		return a.CreatedAt.Before(b.CreatedAt)
	}
	return a.PublicID < b.PublicID
}

// Get retrieves an active session and refreshes its LastUsedAt timestamp.
func (m *Manager) Get(id string) (*Session, bool) {
	if id == "" {
		return nil, false
	}
	now := time.Now()

	m.mu.Lock()
	sess, ok := m.items[id]
	if !ok {
		m.mu.Unlock()
		return nil, false
	}
	if now.Sub(sess.LastUsedAt) > m.ttl {
		delete(m.items, id)
		onClose := m.onClose
		m.mu.Unlock()
		closeSessions([]*Session{sess}, onClose)
		return nil, false
	}
	sess.LastUsedAt = now
	m.mu.Unlock()

	return sess, true
}

// Delete closes and removes a session.
func (m *Manager) Delete(id string) {
	m.mu.Lock()
	sess, ok := m.items[id]
	if ok {
		delete(m.items, id)
	}
	onClose := m.onClose
	m.mu.Unlock()
	if ok {
		closeSessions([]*Session{sess}, onClose)
	}
}

// RegisterQuery tracks an active query for a session.
func (m *Manager) RegisterQuery(sessionID, queryID string, cancel context.CancelFunc) error {
	sess, ok := m.Get(sessionID)
	if !ok {
		return ErrSessionNotFound
	}
	sess.qmu.Lock()
	sess.activeQueries[queryID] = &ActiveQuery{Cancel: cancel}
	sess.qmu.Unlock()
	return nil
}

// SetQueryConnID records the database server connection ID for KILL QUERY.
func (m *Manager) SetQueryConnID(sessionID, queryID string, connID uint64) {
	m.mu.RLock()
	sess, ok := m.items[sessionID]
	m.mu.RUnlock()
	if !ok {
		return
	}
	sess.qmu.Lock()
	if q, exists := sess.activeQueries[queryID]; exists {
		q.ConnID = connID
	}
	sess.qmu.Unlock()
}

// UnregisterQuery removes a completed query from tracking.
func (m *Manager) UnregisterQuery(sessionID, queryID string) {
	m.mu.RLock()
	sess, ok := m.items[sessionID]
	m.mu.RUnlock()
	if !ok {
		return
	}
	sess.qmu.Lock()
	delete(sess.activeQueries, queryID)
	sess.qmu.Unlock()
}

// CancelQuery cancels the query context and issues KILL QUERY when a connID is known.
func (m *Manager) CancelQuery(ctx context.Context, sessionID, queryID string) error {
	sess, ok := m.Get(sessionID)
	if !ok {
		return ErrSessionNotFound
	}

	sess.qmu.Lock()
	q, exists := sess.activeQueries[queryID]
	if !exists {
		sess.qmu.Unlock()
		return ErrQueryNotFound
	}
	connID := q.ConnID
	cancel := q.Cancel
	sess.qmu.Unlock()

	if cancel != nil {
		cancel()
	}
	if connID > 0 {
		return sess.Conn.KillQuery(ctx, connID)
	}
	return nil
}

// RegisterImport tracks a controllable streaming import for a session.
func (m *Manager) RegisterImport(sessionID, importID string, ctrl *db.ImportController) error {
	if ctrl == nil {
		return errors.New("session: import controller is nil")
	}
	sess, ok := m.Get(sessionID)
	if !ok {
		return ErrSessionNotFound
	}
	sess.qmu.Lock()
	sess.activeImports[importID] = ctrl
	sess.qmu.Unlock()
	return nil
}

// UnregisterImport removes a finished streaming import from session tracking.
func (m *Manager) UnregisterImport(sessionID, importID string) {
	m.mu.RLock()
	sess, ok := m.items[sessionID]
	m.mu.RUnlock()
	if !ok {
		return
	}
	sess.qmu.Lock()
	delete(sess.activeImports, importID)
	sess.qmu.Unlock()
}

// PauseImport pauses an active streaming import belonging to sessionID.
func (m *Manager) PauseImport(sessionID, importID string) (bool, error) {
	sess, ok := m.Get(sessionID)
	if !ok {
		return false, ErrSessionNotFound
	}
	sess.qmu.Lock()
	ctrl, exists := sess.activeImports[importID]
	sess.qmu.Unlock()
	if !exists {
		return false, ErrImportNotFound
	}
	return ctrl.Pause(), nil
}

// ResumeImport resumes a paused streaming import belonging to sessionID.
func (m *Manager) ResumeImport(sessionID, importID string) (bool, error) {
	sess, ok := m.Get(sessionID)
	if !ok {
		return false, ErrSessionNotFound
	}
	sess.qmu.Lock()
	ctrl, exists := sess.activeImports[importID]
	sess.qmu.Unlock()
	if !exists {
		return false, ErrImportNotFound
	}
	return ctrl.Resume(), nil
}

// CloseAll stops the reaper and closes every active session pool.
func (m *Manager) CloseAll() {
	m.once.Do(func() {
		close(m.stopCh)
		<-m.doneCh

		m.mu.Lock()
		all := make([]*Session, 0, len(m.items))
		for k, s := range m.items {
			all = append(all, s)
			delete(m.items, k)
		}
		onClose := m.onClose
		m.mu.Unlock()

		closeSessions(all, onClose)
	})
}

func closeSessions(list []*Session, onClose func(*Session)) {
	for _, sess := range list {
		if sess == nil {
			continue
		}
		if onClose != nil {
			onClose(sess)
		}
		sess.cancelAllQueries()
		_ = sess.Conn.Close()
	}
}

func (m *Manager) reapLoop(interval time.Duration) {
	defer close(m.doneCh)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-m.stopCh:
			return
		case <-ticker.C:
			m.reapExpired()
		}
	}
}

func (m *Manager) reapExpired() {
	now := time.Now()
	var expired []*Session

	m.mu.Lock()
	for id, sess := range m.items {
		if now.Sub(sess.LastUsedAt) > m.ttl {
			expired = append(expired, sess)
			delete(m.items, id)
		}
	}
	onClose := m.onClose
	m.mu.Unlock()

	closeSessions(expired, onClose)
}

func (s *Session) cancelAllQueries() {
	s.qmu.Lock()
	defer s.qmu.Unlock()
	for id, q := range s.activeQueries {
		if q.Cancel != nil {
			q.Cancel()
		}
		delete(s.activeQueries, id)
	}
	for id, imp := range s.activeImports {
		if imp != nil {
			imp.Resume()
		}
		delete(s.activeImports, id)
	}
	for id, exp := range s.activeExports {
		if exp != nil {
			exp.Cancel()
		}
		delete(s.activeExports, id)
	}
}

func randomToken(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
