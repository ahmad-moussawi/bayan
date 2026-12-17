package session

import (
	"context"
	"sync"
	"time"

	"woodb/internal/db"
)

const (
	exportTrackerTTL      = 60 * time.Second
	maxRetainedExports    = 64
	exportSubChannelDepth = 16
)

// ExportTracker stores the latest progress snapshot of an active or recently
// completed streaming export and broadcasts updates to SSE subscribers.
type ExportTracker struct {
	mu        sync.Mutex
	latest    *db.ExportProgress
	cancel    context.CancelFunc
	cancelled bool
	done      bool
	doneAt    time.Time
	nextSubID uint64
	subs      map[uint64]chan db.ExportProgress
}

func newExportTracker() *ExportTracker {
	return &ExportTracker{
		subs: make(map[uint64]chan db.ExportProgress),
	}
}

// SetCancel registers the context cancellation function for the active export.
// If Cancel was already requested before SetCancel ran, cancel is invoked immediately.
func (t *ExportTracker) SetCancel(cancel context.CancelFunc) {
	t.mu.Lock()
	t.cancel = cancel
	alreadyCancelled := t.cancelled
	t.mu.Unlock()
	if alreadyCancelled && cancel != nil {
		cancel()
	}
}

// Update stores a progress snapshot and notifies all active subscribers.
func (t *ExportTracker) Update(p db.ExportProgress) {
	t.mu.Lock()
	snapshot := p
	t.latest = &snapshot
	isTerminal := p.Phase == "done" || p.Phase == "error" || p.Phase == "cancelled"
	if isTerminal && !t.done {
		t.done = true
		t.doneAt = time.Now()
	}
	for id, ch := range t.subs {
		select {
		case ch <- snapshot:
		default:
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- snapshot:
			default:
			}
		}
		if isTerminal {
			close(ch)
			delete(t.subs, id)
		}
	}
	t.mu.Unlock()
}

// Cancel marks the export cancelled and invokes its registered cancel function.
func (t *ExportTracker) Cancel() {
	t.mu.Lock()
	t.cancelled = true
	cancel := t.cancel
	t.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// IsCancelled reports whether cancellation has been requested for this export.
func (t *ExportTracker) IsCancelled() bool {
	t.mu.Lock()
	c := t.cancelled
	t.mu.Unlock()
	return c
}

// Subscribe returns the current snapshot (if any), a live update channel (nil when
// already terminal), whether the export is already complete, and an unsubscribe callback.
func (t *ExportTracker) Subscribe() (initial *db.ExportProgress, ch <-chan db.ExportProgress, done bool, unsubscribe func()) {
	t.mu.Lock()
	defer t.mu.Unlock()

	if t.latest != nil {
		cp := *t.latest
		initial = &cp
	}
	if t.done {
		return initial, nil, true, func() {}
	}

	subID := t.nextSubID
	t.nextSubID++
	subCh := make(chan db.ExportProgress, exportSubChannelDepth)
	t.subs[subID] = subCh

	return initial, subCh, false, func() {
		t.mu.Lock()
		if existing, ok := t.subs[subID]; ok {
			delete(t.subs, subID)
			close(existing)
		}
		t.mu.Unlock()
	}
}

// GetOrCreateExport returns an existing ExportTracker for exportID or creates one,
// pruning finished trackers older than 60s so late SSE subscribers don't miss fast exports.
func (m *Manager) GetOrCreateExport(sessionID, exportID string) (*ExportTracker, error) {
	sess, ok := m.Get(sessionID)
	if !ok {
		return nil, ErrSessionNotFound
	}

	now := time.Now()
	sess.qmu.Lock()
	defer sess.qmu.Unlock()

	for id, tr := range sess.activeExports {
		if id == exportID {
			continue
		}
		tr.mu.Lock()
		expired := tr.done && now.Sub(tr.doneAt) > exportTrackerTTL
		tr.mu.Unlock()
		if expired {
			delete(sess.activeExports, id)
		}
	}

	if existing, exists := sess.activeExports[exportID]; exists {
		return existing, nil
	}

	if len(sess.activeExports) >= maxRetainedExports {
		var oldestID string
		var oldestAt time.Time
		for id, tr := range sess.activeExports {
			tr.mu.Lock()
			isDone := tr.done
			doneAt := tr.doneAt
			tr.mu.Unlock()
			if isDone && (oldestID == "" || doneAt.Before(oldestAt)) {
				oldestID = id
				oldestAt = doneAt
			}
		}
		if oldestID != "" {
			delete(sess.activeExports, oldestID)
		}
	}

	tr := newExportTracker()
	sess.activeExports[exportID] = tr
	return tr, nil
}

// CancelExport cancels an active export belonging to sessionID.
func (m *Manager) CancelExport(sessionID, exportID string) error {
	sess, ok := m.Get(sessionID)
	if !ok {
		return ErrSessionNotFound
	}

	sess.qmu.Lock()
	tr, exists := sess.activeExports[exportID]
	sess.qmu.Unlock()
	if !exists {
		return ErrExportNotFound
	}

	tr.Cancel()
	return nil
}
