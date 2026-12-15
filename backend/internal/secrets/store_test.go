package secrets

import (
	"errors"
	"testing"
)

func TestKeyHelpers(t *testing.T) {
	if got := DBPasswordKey(" c1 "); got != "conn:c1:db" {
		t.Errorf("DBPasswordKey = %q, want conn:c1:db", got)
	}
	if got := SSHSecretKey(" c1 "); got != "conn:c1:ssh" {
		t.Errorf("SSHSecretKey = %q, want conn:c1:ssh", got)
	}
}

func TestMemoryAndDisabledStores(t *testing.T) {
	mem := NewMemoryStore()
	if !mem.Available() {
		t.Fatal("MemoryStore.Available() = false, want true")
	}
	if _, err := mem.Get(DBPasswordKey("abc")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound, got %v", err)
	}
	if err := mem.Set(DBPasswordKey("abc"), "pw-123"); err != nil {
		t.Fatalf("Set error: %v", err)
	}
	if val, err := mem.Get(DBPasswordKey("abc")); err != nil || val != "pw-123" {
		t.Fatalf("Get = (%q, %v), want (pw-123, nil)", val, err)
	}
	if err := mem.Delete(DBPasswordKey("abc")); err != nil {
		t.Fatalf("Delete error: %v", err)
	}
	if err := mem.Delete(DBPasswordKey("abc")); err != nil {
		t.Fatalf("idempotent Delete error: %v", err)
	}
	if _, err := mem.Get(DBPasswordKey("abc")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound after delete, got %v", err)
	}

	disabled := NewDefaultStore(false)
	if disabled.Available() {
		t.Fatal("DisabledStore.Available() = true, want false")
	}
	if err := disabled.Set("k", "v"); !errors.Is(err, ErrUnavailable) {
		t.Errorf("expected ErrUnavailable on Set, got %v", err)
	}
	if _, err := disabled.Get("k"); !errors.Is(err, ErrUnavailable) {
		t.Errorf("expected ErrUnavailable on Get, got %v", err)
	}
	if err := disabled.Delete("k"); err != nil {
		t.Errorf("expected nil on DisabledStore.Delete, got %v", err)
	}
}
