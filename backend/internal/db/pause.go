package db

import (
	"context"
	"sync"
)

type importControllerCtxKey struct{}

// ImportController coordinates pause/resume signaling for a streaming database import.
type ImportController struct {
	mu       sync.Mutex
	paused   bool
	resumeCh chan struct{}
}

// NewImportController creates an unpaused ImportController.
func NewImportController() *ImportController {
	return &ImportController{}
}

// Pause pauses the import until Resume is called or the context is cancelled.
// It returns true if the state transitioned from running to paused.
func (c *ImportController) Pause() bool {
	if c == nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.paused {
		return false
	}
	c.paused = true
	c.resumeCh = make(chan struct{})
	return true
}

// Resume unblocks any goroutine waiting inside Wait.
// It returns true if the state transitioned from paused to running.
func (c *ImportController) Resume() bool {
	if c == nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.paused {
		return false
	}
	c.paused = false
	if c.resumeCh != nil {
		close(c.resumeCh)
		c.resumeCh = nil
	}
	return true
}

// IsPaused reports whether the import is currently paused.
func (c *ImportController) IsPaused() bool {
	if c == nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.paused
}

// Wait checks ctx and blocks while the controller is paused. If pausing occurs,
// onPaused is invoked once before blocking and onResumed is invoked upon resuming.
func (c *ImportController) Wait(ctx context.Context, onPaused, onResumed func()) error {
	if c == nil {
		return ctx.Err()
	}

	notifiedPaused := false
	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		c.mu.Lock()
		if !c.paused {
			c.mu.Unlock()
			if notifiedPaused && onResumed != nil {
				onResumed()
			}
			return nil
		}
		ch := c.resumeCh
		c.mu.Unlock()

		if !notifiedPaused {
			notifiedPaused = true
			if onPaused != nil {
				onPaused()
			}
		}

		select {
		case <-ch:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// WithImportController attaches ctrl to ctx for driver ImportSQL/ImportCSV loops.
func WithImportController(ctx context.Context, ctrl *ImportController) context.Context {
	if ctrl == nil {
		return ctx
	}
	return context.WithValue(ctx, importControllerCtxKey{}, ctrl)
}

// ImportControllerFromContext retrieves any ImportController attached to ctx.
func ImportControllerFromContext(ctx context.Context) *ImportController {
	if ctx == nil {
		return nil
	}
	ctrl, _ := ctx.Value(importControllerCtxKey{}).(*ImportController)
	return ctrl
}
