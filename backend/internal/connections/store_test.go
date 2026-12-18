package connections

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"bayan/internal/secrets"
)

func TestStoreCRUDAndKeychainSecrets(t *testing.T) {
	path := filepath.Join(t.TempDir(), "sub", "connections.yaml")
	sec := secrets.NewMemoryStore()
	store := NewStoreWithSecrets(path, sec)

	// Lazy-on-write: directory & file should not exist on List before first write.
	initial, err := store.List()
	if err != nil {
		t.Fatalf("List empty error: %v", err)
	}
	if len(initial) != 0 {
		t.Fatalf("expected 0 initial connections, got %d", len(initial))
	}
	if _, statErr := os.Stat(path); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("expected file to not exist before write, statErr=%v", statErr)
	}

	// Upsert with RememberPassword=false must strip password from YAML and keychain.
	unremembered, err := store.Upsert(SavedConnection{
		Name:             "Prod Bastion",
		Color:            "rose",
		Engine:           "mysql",
		Transport:        "tcp",
		Host:             "10.0.1.20",
		Port:             3306,
		Username:         "reader",
		Password:         "top-secret-password",
		RememberPassword: false,
		ReadOnly:         true,
		SSH: &SavedSSH{
			Enabled:        true,
			Host:           "bastion.internal",
			Port:           2222,
			User:           "deploy",
			AuthMethod:     "key_file",
			PrivateKeyPath: "~/.ssh/id_ed25519",
			RememberSecret: true,
			Secret:         "ssh-key-passphrase",
		},
	})
	if err != nil {
		t.Fatalf("Upsert unremembered failed: %v", err)
	}
	if unremembered.ID == "" {
		t.Fatal("expected generated ID")
	}
	if unremembered.Password != "" || unremembered.HasSavedPassword {
		t.Errorf("expected no saved DB password, got password=%q hasSaved=%v", unremembered.Password, unremembered.HasSavedPassword)
	}
	if unremembered.SSH == nil || !unremembered.SSH.HasSavedSecret || unremembered.SSH.Secret != "" {
		t.Errorf("unexpected SSH state: %+v", unremembered.SSH)
	}
	if gotSSH, getErr := sec.Get(secrets.SSHSecretKey(unremembered.ID)); getErr != nil || gotSSH != "ssh-key-passphrase" {
		t.Errorf("SSH keychain value = (%q, %v), want (ssh-key-passphrase, nil)", gotSSH, getErr)
	}

	rawBytes, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile error: %v", err)
	}
	raw := string(rawBytes)
	if strings.Contains(raw, "top-secret-password") || strings.Contains(raw, "ssh-key-passphrase") {
		t.Errorf("YAML must never contain secrets:\n%s", raw)
	}
	if !strings.Contains(raw, "~/.ssh/id_ed25519") {
		t.Errorf("expected SSH private_key_path in YAML:\n%s", raw)
	}

	if runtime.GOOS != "windows" {
		info, statErr := os.Stat(path)
		if statErr != nil {
			t.Fatal(statErr)
		}
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Errorf("file perm = %o, want 0600", perm)
		}
	}

	// Upsert with RememberPassword=true stores DB secret in keychain only, never returning or writing it to YAML.
	remembered, err := store.Upsert(SavedConnection{
		Name:             "Local Dev",
		Color:            "emerald",
		Engine:           "mariadb",
		Transport:        "tcp",
		Host:             "127.0.0.1",
		Port:             3307,
		Username:         "root",
		Password:         "local-pw",
		RememberPassword: true,
	})
	if err != nil {
		t.Fatalf("Upsert remembered failed: %v", err)
	}
	if remembered.Password != "" || !remembered.HasSavedPassword {
		t.Errorf("expected empty returned Password and HasSavedPassword=true, got %+v", remembered)
	}
	if gotDB, getErr := sec.Get(secrets.DBPasswordKey(remembered.ID)); getErr != nil || gotDB != "local-pw" {
		t.Errorf("DB keychain value = (%q, %v), want (local-pw, nil)", gotDB, getErr)
	}

	yamlAfter, _ := os.ReadFile(path)
	if strings.Contains(string(yamlAfter), "local-pw") {
		t.Errorf("YAML must never contain DB password:\n%s", string(yamlAfter))
	}

	// Metadata update without re-entering password preserves existing keychain secret.
	remembered.Name = "Local MariaDB"
	updated, err := store.Upsert(remembered)
	if err != nil {
		t.Fatalf("Upsert update failed: %v", err)
	}
	if updated.ID != remembered.ID || updated.Name != "Local MariaDB" || !updated.HasSavedPassword {
		t.Errorf("unexpected updated record: %+v", updated)
	}
	if gotDB, getErr := sec.Get(secrets.DBPasswordKey(remembered.ID)); getErr != nil || gotDB != "local-pw" {
		t.Errorf("DB keychain secret lost on metadata update: (%q, %v)", gotDB, getErr)
	}

	// Duplicate clones keychain secrets onto new ID.
	dup, err := store.Duplicate(remembered.ID)
	if err != nil {
		t.Fatalf("Duplicate failed: %v", err)
	}
	if dup.ID == remembered.ID || dup.Name != "Local MariaDB (Copy)" || !dup.HasSavedPassword {
		t.Errorf("unexpected duplicate: %+v", dup)
	}
	if gotDup, getErr := sec.Get(secrets.DBPasswordKey(dup.ID)); getErr != nil || gotDup != "local-pw" {
		t.Errorf("duplicated keychain secret = (%q, %v), want (local-pw, nil)", gotDup, getErr)
	}

	// Delete cleans up keychain secret.
	if err := store.Delete(dup.ID); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	if _, getErr := sec.Get(secrets.DBPasswordKey(dup.ID)); !errors.Is(getErr, secrets.ErrNotFound) {
		t.Errorf("expected ErrNotFound in keychain after Delete, got %v", getErr)
	}
	if err := store.Delete("does-not-exist"); !errors.Is(err, ErrNotFound) {
		t.Errorf("expected ErrNotFound for missing delete, got %v", err)
	}

	// Saving with RememberPassword=true when keychain is unavailable returns secrets.ErrUnavailable.
	disabledStore := NewStore(filepath.Join(t.TempDir(), "disabled.yaml"))
	if _, err := disabledStore.Upsert(SavedConnection{
		Name:             "No Keychain",
		Host:             "127.0.0.1",
		Username:         "root",
		Password:         "pw",
		RememberPassword: true,
	}); !errors.Is(err, secrets.ErrUnavailable) {
		t.Errorf("expected secrets.ErrUnavailable, got %v", err)
	}
}
