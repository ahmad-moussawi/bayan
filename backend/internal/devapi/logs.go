package devapi

import (
	"context"
	"strings"
	"sync"
)

const (
	defaultMaxRequestLogs = 200
	maxLogFieldBytes      = 512
)

func truncateLogField(s string, maxBytes int) string {
	if maxBytes <= 0 || len(s) <= maxBytes {
		return s
	}
	return s[:maxBytes] + "..."
}

type requestLogMeta struct {
	protocol     string
	operation    string
	errMsg       string
	hasGQLErrors bool
}

type requestLogMetaKey struct{}

func withRequestLogMeta(ctx context.Context) (context.Context, *requestLogMeta) {
	meta := &requestLogMeta{}
	return context.WithValue(ctx, requestLogMetaKey{}, meta), meta
}

func requestLogMetaFromContext(ctx context.Context) *requestLogMeta {
	if ctx == nil {
		return nil
	}
	meta, _ := ctx.Value(requestLogMetaKey{}).(*requestLogMeta)
	return meta
}

func classifyProtocol(path string) string {
	switch {
	case path == "/graphql" || strings.HasPrefix(path, "/graphql/"):
		return "graphql"
	case path == "/rest" || strings.HasPrefix(path, "/rest/") || path == "/openapi.json" || path == "/docs":
		return "rest"
	default:
		return "system"
	}
}

type requestLogBuffer struct {
	mu      sync.Mutex
	max     int
	nextID  int64
	entries []RequestLogEntry
}

func newRequestLogBuffer(max int) *requestLogBuffer {
	if max <= 0 {
		max = defaultMaxRequestLogs
	}
	return &requestLogBuffer{
		max:     max,
		entries: make([]RequestLogEntry, 0, max),
	}
}

func (b *requestLogBuffer) Add(entry RequestLogEntry) {
	b.mu.Lock()
	b.nextID++
	entry.ID = b.nextID
	if len(b.entries) >= b.max {
		copy(b.entries, b.entries[1:])
		b.entries[len(b.entries)-1] = entry
	} else {
		b.entries = append(b.entries, entry)
	}
	b.mu.Unlock()
}

// List returns up to limit entries in newest-first order.
func (b *requestLogBuffer) List(limit int) []RequestLogEntry {
	b.mu.Lock()
	defer b.mu.Unlock()
	if limit <= 0 || limit > len(b.entries) {
		limit = len(b.entries)
	}
	out := make([]RequestLogEntry, 0, limit)
	for i := len(b.entries) - 1; i >= 0 && len(out) < limit; i-- {
		out = append(out, b.entries[i])
	}
	return out
}

func (b *requestLogBuffer) Clear() {
	b.mu.Lock()
	b.entries = b.entries[:0]
	b.mu.Unlock()
}
