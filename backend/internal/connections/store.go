package connections

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"

	"bayan/internal/secrets"
)

// ErrNotFound is returned when a saved connection ID does not exist.
var ErrNotFound = errors.New("connection not found")

var allowedColors = []string{"slate", "emerald", "blue", "amber", "rose", "purple"}

// SavedSSH persists non-secret SSH bastion metadata and optional local key path.
// Secret is transient for HTTP save input only and is never written to YAML or returned to clients.
type SavedSSH struct {
	Enabled            bool   `yaml:"enabled" json:"enabled"`
	Host               string `yaml:"host,omitempty" json:"host,omitempty"`
	Port               int    `yaml:"port,omitempty" json:"port,omitempty"`
	User               string `yaml:"user,omitempty" json:"user,omitempty"`
	AuthMethod         string `yaml:"auth_method,omitempty" json:"authMethod,omitempty"`
	PrivateKeyPath     string `yaml:"private_key_path,omitempty" json:"privateKeyPath,omitempty"`
	RememberSecret     bool   `yaml:"remember_secret,omitempty" json:"rememberSecret,omitempty"`
	HasSavedSecret     bool   `yaml:"has_saved_secret,omitempty" json:"hasSavedSecret,omitempty"`
	Secret             string `yaml:"-" json:"secret,omitempty"`
	HostKeyFingerprint string `yaml:"host_key_fingerprint,omitempty" json:"hostKeyFingerprint,omitempty"`
}

// SavedConnection represents a user-defined connection profile stored in connections.yaml.
// Password is transient for HTTP save input only and is never written to YAML or returned to clients.
type SavedConnection struct {
	ID               string    `yaml:"id" json:"id"`
	Name             string    `yaml:"name" json:"name"`
	Color            string    `yaml:"color" json:"color"`
	Engine           string    `yaml:"engine" json:"engine"`
	Transport        string    `yaml:"transport" json:"transport"`
	Host             string    `yaml:"host,omitempty" json:"host,omitempty"`
	Port             int       `yaml:"port,omitempty" json:"port,omitempty"`
	Socket           string    `yaml:"socket,omitempty" json:"socket,omitempty"`
	Username         string    `yaml:"username" json:"username"`
	Password         string    `yaml:"-" json:"password,omitempty"`
	RememberPassword bool      `yaml:"remember_password,omitempty" json:"rememberPassword,omitempty"`
	HasSavedPassword bool      `yaml:"has_saved_password,omitempty" json:"hasSavedPassword,omitempty"`
	Database         string    `yaml:"database,omitempty" json:"database,omitempty"`
	CreateIfMissing  bool      `yaml:"create_if_missing,omitempty" json:"createIfMissing,omitempty"`
	TLS              string    `yaml:"tls,omitempty" json:"tls,omitempty"`
	ReadOnly         bool      `yaml:"read_only,omitempty" json:"readOnly,omitempty"`
	SSH              *SavedSSH `yaml:"ssh,omitempty" json:"ssh,omitempty"`
	CreatedAt        string    `yaml:"created_at" json:"createdAt"`
	UpdatedAt        string    `yaml:"updated_at" json:"updatedAt"`
	LastUsedAt       string    `yaml:"last_used_at,omitempty" json:"lastUsedAt,omitempty"`
}

type fileEnvelope struct {
	Version     int               `yaml:"version"`
	Connections []SavedConnection `yaml:"connections"`
}

// Store manages thread-safe atomic YAML persistence for saved connections and optional OS keychain secrets.
type Store struct {
	mu      sync.RWMutex
	path    string
	secrets secrets.Store
}

// NewStore creates a YAML connection store bound to path with keychain storage disabled.
func NewStore(path string) *Store {
	return NewStoreWithSecrets(path, secrets.DisabledStore{})
}

// NewStoreWithSecrets creates a YAML connection store backed by sec for password/passphrase persistence.
func NewStoreWithSecrets(path string, sec secrets.Store) *Store {
	if sec == nil {
		sec = secrets.DisabledStore{}
	}
	return &Store{
		path:    filepath.Clean(strings.TrimSpace(path)),
		secrets: sec,
	}
}

// Path returns the configured YAML file path.
func (s *Store) Path() string {
	return s.path
}

// List returns all saved connections from disk, or an empty slice if the file does not exist yet.
func (s *Store) List() ([]SavedConnection, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.readLocked()
}

// Get returns a single saved connection profile by ID without secrets.
func (s *Store) Get(id string) (SavedConnection, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	list, err := s.readLocked()
	if err != nil {
		return SavedConnection{}, err
	}
	for _, item := range list {
		if item.ID == id {
			return item, nil
		}
	}
	return SavedConnection{}, ErrNotFound
}

// Upsert inserts or updates a connection profile, storing secrets in OS keychain rather than YAML.
func (s *Store) Upsert(input SavedConnection) (SavedConnection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.readLocked()
	if err != nil {
		return SavedConnection{}, err
	}

	now := time.Now().UTC().Format(time.RFC3339)
	targetID := strings.TrimSpace(input.ID)
	idx := -1
	if targetID != "" {
		for i := range list {
			if list[i].ID == targetID {
				idx = i
				break
			}
		}
	}

	var existing *SavedConnection
	if idx >= 0 {
		existing = &list[idx]
	}
	sanitized := sanitizeConnection(input, existing, now)

	hadDBPassword := existing != nil && existing.HasSavedPassword
	hasDBPassword, err := syncKeychainSecret(
		s.secrets,
		secrets.DBPasswordKey(sanitized.ID),
		sanitized.RememberPassword,
		input.Password,
		hadDBPassword,
	)
	if err != nil {
		return SavedConnection{}, err
	}
	sanitized.HasSavedPassword = hasDBPassword
	sanitized.Password = ""

	if sanitized.SSH != nil && sanitized.SSH.Enabled {
		hadSSHSecret := existing != nil && existing.SSH != nil && existing.SSH.HasSavedSecret
		newSSHSecret := ""
		if input.SSH != nil {
			newSSHSecret = input.SSH.Secret
		}
		hasSSHSecret, sshErr := syncKeychainSecret(
			s.secrets,
			secrets.SSHSecretKey(sanitized.ID),
			sanitized.SSH.RememberSecret,
			newSSHSecret,
			hadSSHSecret,
		)
		if sshErr != nil {
			return SavedConnection{}, sshErr
		}
		sanitized.SSH.HasSavedSecret = hasSSHSecret
		sanitized.SSH.Secret = ""
	} else {
		_ = s.secrets.Delete(secrets.SSHSecretKey(sanitized.ID))
	}

	if idx >= 0 {
		list[idx] = sanitized
	} else {
		list = append([]SavedConnection{sanitized}, list...)
	}

	if err := s.writeLocked(list); err != nil {
		return SavedConnection{}, err
	}
	return sanitized, nil
}

// Duplicate clones an existing connection with a new ID and "(Copy)" suffix, cloning saved keychain secrets.
func (s *Store) Duplicate(id string) (SavedConnection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.readLocked()
	if err != nil {
		return SavedConnection{}, err
	}

	for _, item := range list {
		if item.ID == id {
			now := time.Now().UTC().Format(time.RFC3339)
			cloned := item
			cloned.ID = newID()
			cloned.Name = item.Name + " (Copy)"
			cloned.CreatedAt = now
			cloned.UpdatedAt = now
			cloned.LastUsedAt = ""
			cloned.Password = ""
			if cloned.HasSavedPassword {
				if val, getErr := s.secrets.Get(secrets.DBPasswordKey(item.ID)); getErr == nil {
					if setErr := s.secrets.Set(secrets.DBPasswordKey(cloned.ID), val); setErr != nil {
						cloned.HasSavedPassword = false
					}
				} else {
					cloned.HasSavedPassword = false
				}
			}
			if item.SSH != nil {
				sshCopy := *item.SSH
				sshCopy.Secret = ""
				if sshCopy.HasSavedSecret {
					if val, getErr := s.secrets.Get(secrets.SSHSecretKey(item.ID)); getErr == nil {
						if setErr := s.secrets.Set(secrets.SSHSecretKey(cloned.ID), val); setErr != nil {
							sshCopy.HasSavedSecret = false
						}
					} else {
						sshCopy.HasSavedSecret = false
					}
				}
				cloned.SSH = &sshCopy
			}
			list = append([]SavedConnection{cloned}, list...)
			if err := s.writeLocked(list); err != nil {
				return SavedConnection{}, err
			}
			return cloned, nil
		}
	}
	return SavedConnection{}, ErrNotFound
}

// MarkUsed updates lastUsedAt for id and persists it.
func (s *Store) MarkUsed(id string) (SavedConnection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.readLocked()
	if err != nil {
		return SavedConnection{}, err
	}

	now := time.Now().UTC().Format(time.RFC3339)
	for i := range list {
		if list[i].ID == id {
			list[i].LastUsedAt = now
			if err := s.writeLocked(list); err != nil {
				return SavedConnection{}, err
			}
			return list[i], nil
		}
	}
	return SavedConnection{}, ErrNotFound
}

// Delete removes id from the connection store and cleans up any keychain entries.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	list, err := s.readLocked()
	if err != nil {
		return err
	}

	idx := -1
	for i := range list {
		if list[i].ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ErrNotFound
	}

	_ = s.secrets.Delete(secrets.DBPasswordKey(id))
	_ = s.secrets.Delete(secrets.SSHSecretKey(id))

	list = append(list[:idx], list[idx+1:]...)
	return s.writeLocked(list)
}

func syncKeychainSecret(sec secrets.Store, key string, remember bool, newVal string, hadSaved bool) (bool, error) {
	if remember {
		if !sec.Available() {
			return false, secrets.ErrUnavailable
		}
		if newVal != "" {
			if err := sec.Set(key, newVal); err != nil {
				return false, err
			}
			return true, nil
		}
		return hadSaved, nil
	}
	_ = sec.Delete(key)
	return false, nil
}

func (s *Store) readLocked() ([]SavedConnection, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []SavedConnection{}, nil
		}
		return nil, fmt.Errorf("read connections %q: %w", s.path, err)
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return []SavedConnection{}, nil
	}

	var env fileEnvelope
	if err := yaml.Unmarshal(data, &env); err != nil {
		return nil, fmt.Errorf("parse connections %q: %w", s.path, err)
	}

	now := time.Now().UTC().Format(time.RFC3339)
	out := make([]SavedConnection, 0, len(env.Connections))
	for _, c := range env.Connections {
		san := sanitizeConnection(c, &c, now)
		san.HasSavedPassword = c.HasSavedPassword
		if san.SSH != nil && c.SSH != nil {
			san.SSH.HasSavedSecret = c.SSH.HasSavedSecret
		}
		out = append(out, san)
	}
	return out, nil
}

func (s *Store) writeLocked(list []SavedConnection) error {
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create connections dir %q: %w", dir, err)
	}

	payload, err := yaml.Marshal(fileEnvelope{
		Version:     1,
		Connections: list,
	})
	if err != nil {
		return fmt.Errorf("marshal connections: %w", err)
	}

	tmp, err := os.CreateTemp(dir, ".bayan-conns-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp connections file: %w", err)
	}
	tmpName := tmp.Name()
	cleanupTmp := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}

	if err := tmp.Chmod(0o600); err != nil {
		cleanupTmp()
		return fmt.Errorf("chmod temp connections file: %w", err)
	}
	if _, err := tmp.Write(payload); err != nil {
		cleanupTmp()
		return fmt.Errorf("write temp connections file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("close temp connections file: %w", err)
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("replace connections file %q: %w", s.path, err)
	}
	return nil
}

func sanitizeConnection(input SavedConnection, existing *SavedConnection, now string) SavedConnection {
	id := strings.TrimSpace(input.ID)
	if existing != nil && existing.ID != "" {
		id = existing.ID
	}
	if id == "" {
		id = newID()
	}

	color := strings.ToLower(strings.TrimSpace(input.Color))
	if !slices.Contains(allowedColors, color) {
		color = "blue"
	}

	engine := strings.ToLower(strings.TrimSpace(input.Engine))
	if engine == "" {
		engine = "mysql"
	}

	if engine == "sqlite" {
		dbPath := strings.TrimSpace(input.Database)
		name := strings.TrimSpace(input.Name)
		if name == "" {
			if dbPath != "" {
				name = filepath.Base(dbPath)
			} else {
				name = "SQLite Database"
			}
		}
		createdAt := strings.TrimSpace(input.CreatedAt)
		if existing != nil && strings.TrimSpace(existing.CreatedAt) != "" {
			createdAt = existing.CreatedAt
		}
		if createdAt == "" {
			createdAt = now
		}
		lastUsedAt := strings.TrimSpace(input.LastUsedAt)
		if lastUsedAt == "" && existing != nil {
			lastUsedAt = strings.TrimSpace(existing.LastUsedAt)
		}
		return SavedConnection{
			ID:              id,
			Name:            name,
			Color:           color,
			Engine:          engine,
			Transport:       "file",
			Database:        dbPath,
			CreateIfMissing: input.CreateIfMissing && !input.ReadOnly,
			ReadOnly:        input.ReadOnly,
			CreatedAt:       createdAt,
			UpdatedAt:       now,
			LastUsedAt:      lastUsedAt,
		}
	}

	transport := strings.ToLower(strings.TrimSpace(input.Transport))
	if transport != "socket" {
		transport = "tcp"
	}

	host := ""
	port := 0
	socket := ""
	if transport == "socket" {
		socket = strings.TrimSpace(input.Socket)
	} else {
		host = strings.TrimSpace(input.Host)
		if host == "" {
			host = "127.0.0.1"
		}
		port = input.Port
		if port <= 0 {
			port = defaultPortForEngine(engine)
		}
	}

	name := strings.TrimSpace(input.Name)
	if name == "" {
		if transport == "socket" {
			name = socket
		} else {
			name = fmt.Sprintf("%s:%d", host, port)
		}
		if name == "" {
			name = "Untitled Connection"
		}
	}

	tlsMode := strings.TrimSpace(input.TLS)
	if tlsMode == "" {
		tlsMode = "preferred"
	}

	createdAt := strings.TrimSpace(input.CreatedAt)
	if existing != nil && strings.TrimSpace(existing.CreatedAt) != "" {
		createdAt = existing.CreatedAt
	}
	if createdAt == "" {
		createdAt = now
	}

	lastUsedAt := strings.TrimSpace(input.LastUsedAt)
	if lastUsedAt == "" && existing != nil {
		lastUsedAt = strings.TrimSpace(existing.LastUsedAt)
	}

	return SavedConnection{
		ID:               id,
		Name:             name,
		Color:            color,
		Engine:           engine,
		Transport:        transport,
		Host:             host,
		Port:             port,
		Socket:           socket,
		Username:         strings.TrimSpace(input.Username),
		Password:         "",
		RememberPassword: input.RememberPassword,
		Database:         strings.TrimSpace(input.Database),
		TLS:              tlsMode,
		ReadOnly:         input.ReadOnly,
		SSH:              sanitizeSSH(input.SSH),
		CreatedAt:        createdAt,
		UpdatedAt:        now,
		LastUsedAt:       lastUsedAt,
	}
}

func sanitizeSSH(in *SavedSSH) *SavedSSH {
	if in == nil || !in.Enabled {
		return nil
	}
	port := in.Port
	if port <= 0 {
		port = 22
	}
	method := strings.TrimSpace(in.AuthMethod)
	switch method {
	case "key_file", "key", "password", "agent":
	default:
		method = "key_file"
	}
	return &SavedSSH{
		Enabled:            true,
		Host:               strings.TrimSpace(in.Host),
		Port:               port,
		User:               strings.TrimSpace(in.User),
		AuthMethod:         method,
		PrivateKeyPath:     strings.TrimSpace(in.PrivateKeyPath),
		RememberSecret:     in.RememberSecret,
		Secret:             "",
		HostKeyFingerprint: strings.TrimSpace(in.HostKeyFingerprint),
	}
}

func newID() string {
	var b [12]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func defaultPortForEngine(engine string) int {
	if strings.EqualFold(strings.TrimSpace(engine), "postgres") {
		return 5432
	}
	return 3306
}
