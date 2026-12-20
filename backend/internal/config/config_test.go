package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadDefaults(t *testing.T) {
	tmp := t.TempDir()
	t.Chdir(tmp)
	t.Setenv("BAYAN_CONFIG", "")
	t.Setenv("BAYAN_MODE", "")
	t.Setenv("BAYAN_ADDR", "")
	t.Setenv("BAYAN_READ_ONLY", "")

	cfg, err := Load("", Overrides{})
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if cfg.Mode != ModeLocal {
		t.Errorf("Mode = %q, want %q", cfg.Mode, ModeLocal)
	}
	if cfg.Addr != defaultLocalAddr {
		t.Errorf("Addr = %q, want %q", cfg.Addr, defaultLocalAddr)
	}
	if cfg.ReadOnly {
		t.Error("ReadOnly = true, want false")
	}
}

func TestLoadYAMLAndPrecedence(t *testing.T) {
	tmp := t.TempDir()
	cfgFile := filepath.Join(tmp, "bayan.yaml")
	content := `
mode: server
addr: 0.0.0.0:9090
read_only: false
allowed_hosts:
  - db1.internal
servers:
  - id: primary
    name: Primary MySQL
    engine: mysql
    host: 127.0.0.1
    port: 3306
`
	if err := os.WriteFile(cfgFile, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	t.Setenv("BAYAN_ADDR", "127.0.0.1:9191")
	t.Setenv("BAYAN_READ_ONLY", "true")

	flagAddr := "127.0.0.1:9292"
	cfg, err := Load(cfgFile, Overrides{Addr: &flagAddr})
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}

	if cfg.Mode != ModeServer {
		t.Errorf("Mode = %q, want %q", cfg.Mode, ModeServer)
	}
	if cfg.Addr != flagAddr {
		t.Errorf("Addr = %q, want CLI flag override %q", cfg.Addr, flagAddr)
	}
	if !cfg.ReadOnly {
		t.Error("ReadOnly = false, want true from env")
	}
	if len(cfg.Servers) != 1 || cfg.Servers[0].ID != "primary" {
		t.Fatalf("Servers = %+v, want 1 preset 'primary'", cfg.Servers)
	}
}

func TestLoadValidationErrors(t *testing.T) {
	tmp := t.TempDir()
	t.Chdir(tmp)

	badMode := "cluster"
	if _, err := Load("", Overrides{Mode: &badMode}); err == nil {
		t.Fatal("expected error for invalid mode, got nil")
	}

	badYAML := filepath.Join(tmp, "bad.yaml")
	if err := os.WriteFile(badYAML, []byte("servers:\n  - id: pg\n    engine: oracle\n    host: localhost\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(badYAML, Overrides{}); err == nil {
		t.Fatal("expected error for unsupported engine, got nil")
	}
}

func TestDefaultConfigDir(t *testing.T) {
	dir := DefaultConfigDir()
	if !strings.HasSuffix(dir, "bayan") {
		t.Errorf("DefaultConfigDir() = %q, expected suffix 'bayan'", dir)
	}

	localCfg := DefaultConfig()
	localCfg.Mode = ModeLocal
	if got := localCfg.EffectiveConnectionsFile(); !strings.HasSuffix(got, filepath.Join("bayan", "connections.yaml")) {
		t.Errorf("local EffectiveConnectionsFile() = %q", got)
	}

	serverCfg := DefaultConfig()
	serverCfg.Mode = ModeServer
	if got := serverCfg.EffectiveConnectionsFile(); got != "" {
		t.Errorf("server EffectiveConnectionsFile() = %q, want empty", got)
	}

	serverCfg.ConnectionsFile = "/tmp/bayan-custom.yaml"
	if got := serverCfg.EffectiveConnectionsFile(); got != "/tmp/bayan-custom.yaml" {
		t.Errorf("explicit EffectiveConnectionsFile() = %q", got)
	}
}

func TestNativeHTTPSConfig(t *testing.T) {
	tmp := t.TempDir()
	t.Chdir(tmp)

	certOnly := "/tmp/cert.pem"
	if _, err := Load("", Overrides{TLSCert: &certOnly}); err == nil {
		t.Fatal("expected error when only tls_cert is provided")
	}

	t.Setenv("BAYAN_TLS_CERT", "/env/cert.pem")
	t.Setenv("BAYAN_TLS_KEY", "/env/key.pem")
	flagCert := "/flag/cert.pem"
	cfg, err := Load("", Overrides{TLSCert: &flagCert})
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if !cfg.TLSEnabled() {
		t.Fatal("TLSEnabled() = false, want true")
	}
	if cfg.TLSCert != flagCert || cfg.TLSKey != "/env/key.pem" {
		t.Fatalf("unexpected TLS fields: cert=%q key=%q", cfg.TLSCert, cfg.TLSKey)
	}
}

func TestValidateSQLitePathServerPolicy(t *testing.T) {
	root := t.TempDir()
	allowedDir := filepath.Join(root, "allowed")
	outsideDir := filepath.Join(root, "outside")
	if err := os.MkdirAll(allowedDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatal(err)
	}

	goodFile := filepath.Join(allowedDir, "app.sqlite")
	badExtFile := filepath.Join(allowedDir, "notes.txt")
	outsideFile := filepath.Join(outsideDir, "secret.sqlite")
	for _, f := range []string{goodFile, badExtFile, outsideFile} {
		if err := os.WriteFile(f, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}

	// Symlink inside allowedDir pointing outside must be rejected.
	escapeLink := filepath.Join(allowedDir, "escape.sqlite")
	if err := os.Symlink(outsideFile, escapeLink); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}

	cfg := DefaultConfig()
	cfg.Mode = ModeServer
	if _, err := cfg.ValidateSQLitePath(goodFile, false); err == nil {
		t.Fatal("expected error when allowed_sqlite_dirs is empty in server mode")
	}

	cfg.AllowedSQLiteDirs = []string{allowedDir}
	cfg.AllowedSQLitePatterns = []string{"*.sqlite", "*.sqlite3"}

	if got, err := cfg.ValidateSQLitePath(goodFile, false); err != nil || got == "" {
		t.Fatalf("expected whitelisted *.sqlite path to pass, got (%q, %v)", got, err)
	}
	if _, err := cfg.ValidateSQLitePath(":memory:", false); err == nil {
		t.Fatal("expected :memory: to be rejected in server mode")
	}
	if _, err := cfg.ValidateSQLitePath(badExtFile, false); err == nil {
		t.Fatal("expected non-matching pattern notes.txt to be rejected")
	}
	if _, err := cfg.ValidateSQLitePath(outsideFile, false); err == nil {
		t.Fatal("expected path outside allowed_sqlite_dirs to be rejected")
	}
	if _, err := cfg.ValidateSQLitePath(escapeLink, false); err == nil {
		t.Fatal("expected symlink escaping allowed_sqlite_dirs to be rejected")
	}
	newAllowedFile := filepath.Join(allowedDir, "brand_new.sqlite3")
	if _, err := cfg.ValidateSQLitePath(newAllowedFile, true); err != nil {
		t.Fatalf("expected missing file with createIfMissing=true in allowed dir to pass, got %v", err)
	}
}

func TestSQLiteServerPathValidation(t *testing.T) {
	tmp := t.TempDir()
	allowedDir := filepath.Join(tmp, "dbs")
	otherDir := filepath.Join(tmp, "other")
	if err := os.MkdirAll(allowedDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(otherDir, 0o755); err != nil {
		t.Fatal(err)
	}

	validFile := filepath.Join(allowedDir, "app.sqlite")
	outsideFile := filepath.Join(otherDir, "secret.sqlite")
	wrongExtFile := filepath.Join(allowedDir, "notes.txt")
	for _, f := range []string{validFile, outsideFile, wrongExtFile} {
		if err := os.WriteFile(f, []byte{}, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	symlinkEscape := filepath.Join(allowedDir, "escape.sqlite")
	if err := os.Symlink(outsideFile, symlinkEscape); err != nil {
		t.Fatal(err)
	}

	cfg := DefaultConfig()
	cfg.Mode = ModeServer
	if _, err := cfg.ValidateSQLitePath(validFile, false); err == nil {
		t.Fatal("expected error when allowed_sqlite_dirs is empty in server mode")
	}

	cfg.AllowedSQLiteDirs = []string{allowedDir}
	cfg.AllowedSQLitePatterns = []string{"*.sqlite", "*.db"}

	if _, err := cfg.ValidateSQLitePath(":memory:", false); err == nil {
		t.Fatal("expected :memory: to be rejected in server mode")
	}
	if _, err := cfg.ValidateSQLitePath(outsideFile, false); err == nil {
		t.Fatal("expected file outside allowed_sqlite_dirs to be rejected")
	}
	if _, err := cfg.ValidateSQLitePath(wrongExtFile, false); err == nil {
		t.Fatal("expected non-matching extension to be rejected")
	}
	if _, err := cfg.ValidateSQLitePath(symlinkEscape, false); err == nil {
		t.Fatal("expected symlink escaping allowed_sqlite_dirs to be rejected")
	}

	resolved, err := cfg.ValidateSQLitePath(validFile, false)
	if err != nil {
		t.Fatalf("expected valid SQLite path to pass: %v", err)
	}
	if resolved == "" {
		t.Fatal("expected non-empty resolved path")
	}

	missingFile := filepath.Join(allowedDir, "new.sqlite")
	if _, err := cfg.ValidateSQLitePath(missingFile, false); err == nil {
		t.Fatal("expected missing SQLite path without createIfMissing to fail")
	}
	if _, err := cfg.ValidateSQLitePath(missingFile, true); err != nil {
		t.Fatalf("expected missing SQLite path with createIfMissing inside allowed dir to pass: %v", err)
	}

	// Dangling symlink pointing outside allowedDir must be rejected even when createIfMissing=true.
	danglingOutside := filepath.Join(allowedDir, "dangling.sqlite")
	if err := os.Symlink(filepath.Join(otherDir, "nonexistent_outside.sqlite"), danglingOutside); err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.ValidateSQLitePath(danglingOutside, true); err == nil {
		t.Fatal("expected dangling symlink to outside file to be rejected even when createIfMissing=true")
	}

	// Intra-directory symlink pointing to wrong extension must fail allowed_sqlite_patterns check.
	intraPatternBypass := filepath.Join(allowedDir, "disguised.sqlite")
	if err := os.Symlink(wrongExtFile, intraPatternBypass); err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.ValidateSQLitePath(intraPatternBypass, false); err == nil {
		t.Fatal("expected intra-directory symlink to non-matching extension to be rejected")
	}

	// Directory matching pattern must be rejected.
	dirWithExt := filepath.Join(allowedDir, "folder.sqlite")
	if err := os.MkdirAll(dirWithExt, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := cfg.ValidateSQLitePath(dirWithExt, false); err == nil {
		t.Fatal("expected directory path to be rejected as SQLite database")
	}

	// ReadOnly server preset with CreateIfMissing=true on missing file must fail validate().
	roYAML := filepath.Join(tmp, "ro_sqlite.yaml")
	roCfgContent := "mode: server\nallowed_sqlite_dirs:\n  - " + allowedDir + "\nservers:\n  - id: ro-missing\n    engine: sqlite\n    database: " + filepath.Join(allowedDir, "ro_new.sqlite") + "\n    read_only: true\n    create_if_missing: true\n"
	if err := os.WriteFile(roYAML, []byte(roCfgContent), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(roYAML, Overrides{}); err == nil {
		t.Fatal("expected validate() to reject read_only SQLite preset pointing to missing file even when create_if_missing=true")
	}
}

func TestDevAPIEnabled(t *testing.T) {
	localCfg := DefaultConfig()
	localCfg.Mode = ModeLocal
	if !localCfg.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=true in local mode")
	}

	serverCfg := DefaultConfig()
	serverCfg.Mode = ModeServer
	if serverCfg.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=false in server mode by default")
	}
	serverCfg.EnableDevAPI = true
	if !serverCfg.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=true in server mode when enable_dev_api=true")
	}

	var nilCfg *Config
	if nilCfg.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=false for nil config")
	}

	tmp := t.TempDir()
	t.Chdir(tmp)
	t.Setenv("BAYAN_MODE", ModeServer)
	t.Setenv("BAYAN_ENABLE_DEV_API", "true")
	loaded, err := Load("", Overrides{})
	if err != nil {
		t.Fatalf("Load() unexpected error: %v", err)
	}
	if !loaded.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=true when BAYAN_ENABLE_DEV_API=true")
	}

	t.Setenv("BAYAN_ENABLE_DEV_API", "")
	trueVal := true
	overridden, err := Load("", Overrides{EnableDevAPI: &trueVal})
	if err != nil {
		t.Fatalf("Load() override unexpected error: %v", err)
	}
	if !overridden.DevAPIEnabled() {
		t.Error("expected DevAPIEnabled()=true when Overrides.EnableDevAPI=true in server mode")
	}
}
