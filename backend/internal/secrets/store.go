package secrets

import (
	"errors"
	"strings"
	"sync"

	"github.com/zalando/go-keyring"
)

const ServiceName = "bayan"

var (
	ErrNotFound    = errors.New("secret not found")
	ErrUnavailable = errors.New("OS keychain is unavailable in this environment")
)

// Store abstracts credential storage backed by the OS keychain, memory, or disabled mode.
type Store interface {
	Available() bool
	Get(key string) (string, error)
	Set(key, value string) error
	Delete(key string) error
}

// DBPasswordKey returns the keychain account key for a saved connection's DB password.
func DBPasswordKey(connID string) string {
	return "conn:" + strings.TrimSpace(connID) + ":db"
}

// SSHSecretKey returns the keychain account key for a saved connection's SSH passphrase/password.
func SSHSecretKey(connID string) string {
	return "conn:" + strings.TrimSpace(connID) + ":ssh"
}

// NewDefaultStore returns an OS-keychain Store in local mode, or DisabledStore in server mode.
func NewDefaultStore(localMode bool) Store {
	if !localMode {
		return DisabledStore{}
	}
	return &KeyringStore{}
}

// KeyringStore delegates secret operations to the OS keychain via go-keyring.
type KeyringStore struct{}

func (k *KeyringStore) Available() bool {
	return isPlatformKeyringAvailable()
}

func (k *KeyringStore) Get(key string) (string, error) {
	if !k.Available() {
		return "", ErrUnavailable
	}
	val, err := keyring.Get(ServiceName, key)
	if err != nil {
		if errors.Is(err, keyring.ErrNotFound) {
			return "", ErrNotFound
		}
		return "", err
	}
	return val, nil
}

func (k *KeyringStore) Set(key, value string) error {
	if !k.Available() {
		return ErrUnavailable
	}
	return keyring.Set(ServiceName, key, value)
}

func (k *KeyringStore) Delete(key string) error {
	if !k.Available() {
		return ErrUnavailable
	}
	err := keyring.Delete(ServiceName, key)
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	return err
}

// DisabledStore disables keychain persistence (e.g., server mode or headless testing).
type DisabledStore struct{}

func (DisabledStore) Available() bool           { return false }
func (DisabledStore) Get(string) (string, error) { return "", ErrUnavailable }
func (DisabledStore) Set(string, string) error   { return ErrUnavailable }
func (DisabledStore) Delete(string) error        { return nil }

// MemoryStore is an in-memory Store intended for unit tests without touching the host OS keychain.
type MemoryStore struct {
	mu   sync.RWMutex
	data map[string]string
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{data: make(map[string]string)}
}

func (m *MemoryStore) Available() bool { return true }

func (m *MemoryStore) Get(key string) (string, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	val, ok := m.data[key]
	if !ok {
		return "", ErrNotFound
	}
	return val, nil
}

func (m *MemoryStore) Set(key, value string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.data[key] = value
	return nil
}

func (m *MemoryStore) Delete(key string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.data, key)
	return nil
}
