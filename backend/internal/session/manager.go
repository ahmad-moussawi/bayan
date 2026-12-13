package session

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"

	"woodb/internal/db"
)

var (
	ErrSessionNotFound = errors.New("session not found or expired")
	ErrQueryNotFound   = errors.New("query not found")
)

// Meta stores non-secret connection details for a session.
type Meta struct {
	Label         string          `json:"label"`
	Engine        string          `json:"engine"`
	Host          string          `json:"host,omitempty"`
	Port          int             `json:"port,omitempty"`
	Socket        string          `json:"socket,omitempty"`
	Username      string          `json:"username"`
	Database      string          `json:"database,omitempty"`
	ReadOnly      bool            `json:"readOnly"`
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
	CSRFToken  string
	Meta       Meta
	Conn       db.Conn
	CreatedAt  time.Time
	LastUsedAt time.Time

	qmu           sync.Mutex
	activeQueries map[string]*ActiveQuery
}

// Manager manages active database sessions, idle reaping, and query cancellation.
type Manager struct {
	ttl    time.Duration
	mu     sync.RWMutex
	items  map[string]*Session
	stopCh chan struct{}
	doneCh chan struct{}
	once   sync.Once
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
		ttl:    ttl,
		items:  make(map[string]*Session),
		stopCh: make(chan struct{}),
		doneCh: make(chan struct{}),
	}
	go m.reapLoop(reaperInterval)
	return m
}

// Create registers a new session with cryptographically random ID and CSRF token.
func (m *Manager) Create(meta Meta, conn db.Conn) (*Session, error) {
	if conn == nil {
		return nil, errors.New("session: conn is nil")
	}
	id, err := randomToken(32)
	if err != nil {
		return nil, err
	}
	csrf, err := randomToken(32)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	sess := &Session{
		ID:            id,
		CSRFToken:     csrf,
		Meta:          meta,
		Conn:          conn,
		CreatedAt:     now,
		LastUsedAt:    now,
		activeQueries: make(map[string]*ActiveQuery),
	}

	m.mu.Lock()
	m.items[id] = sess
	m.mu.Unlock()
	return sess, nil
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
		m.mu.Unlock()
		sess.cancelAllQueries()
		_ = sess.Conn.Close()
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
	m.mu.Unlock()
	if ok {
		sess.cancelAllQueries()
		_ = sess.Conn.Close()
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
		m.mu.Unlock()

		for _, s := range all {
			s.cancelAllQueries()
			_ = s.Conn.Close()
		}
	})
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
	m.mu.Unlock()

	for _, sess := range expired {
		sess.cancelAllQueries()
		_ = sess.Conn.Close()
	}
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
}

func randomToken(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
