package db

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

func TestImportControllerPauseResumeAndContext(t *testing.T) {
	ctrl := NewImportController()
	ctx := WithImportController(context.Background(), ctrl)
	if ImportControllerFromContext(ctx) != ctrl {
		t.Fatal("expected controller from context")
	}

	if err := ctrl.Wait(ctx, nil, nil); err != nil {
		t.Fatalf("Wait while running unexpected error: %v", err)
	}

	if !ctrl.Pause() {
		t.Fatal("first Pause() = false, want true")
	}
	if ctrl.Pause() {
		t.Fatal("duplicate Pause() = true, want false")
	}

	var pausedCount, resumedCount atomic.Int32
	done := make(chan error, 1)
	go func() {
		done <- ctrl.Wait(
			ctx,
			func() { pausedCount.Add(1) },
			func() { resumedCount.Add(1) },
		)
	}()

	deadline := time.Now().Add(time.Second)
	for pausedCount.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if pausedCount.Load() != 1 {
		t.Fatalf("pausedCount = %d, want 1", pausedCount.Load())
	}

	if !ctrl.Resume() {
		t.Fatal("Resume() = false, want true")
	}
	if ctrl.Resume() {
		t.Fatal("duplicate Resume() = true, want false")
	}

	if err := <-done; err != nil {
		t.Fatalf("Wait after Resume error = %v", err)
	}
	if resumedCount.Load() != 1 {
		t.Fatalf("resumedCount = %d, want 1", resumedCount.Load())
	}

	cancelCtx, cancel := context.WithCancel(context.Background())
	ctrl.Pause()
	waitErrCh := make(chan error, 1)
	go func() {
		waitErrCh <- ctrl.Wait(cancelCtx, nil, nil)
	}()
	time.Sleep(15 * time.Millisecond)
	cancel()
	if err := <-waitErrCh; !errors.Is(err, context.Canceled) {
		t.Fatalf("Wait after cancel = %v, want context.Canceled", err)
	}
}
