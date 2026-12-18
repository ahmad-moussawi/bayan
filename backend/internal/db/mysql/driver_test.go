package mysql

import (
	"slices"
	"strings"
	"testing"

	"bayan/internal/db"
)

func TestRegisteredEngines(t *testing.T) {
	engines := db.SupportedEngines()
	if !slices.Contains(engines, db.EngineMySQL) || !slices.Contains(engines, db.EngineMariaDB) {
		t.Fatalf("SupportedEngines() = %v, expected mysql and mariadb", engines)
	}
}

func TestBuildDSN(t *testing.T) {
	tests := []struct {
		name      string
		cfg       db.ConnectionConfig
		wantParts []string
		wantErr   bool
	}{
		{
			name: "tcp default port and tls preferred",
			cfg: db.ConnectionConfig{
				Host:     "127.0.0.1",
				Username: "root",
				Password: "secret",
				Database: "bayan_dev",
			},
			wantParts: []string{"root:secret@tcp(127.0.0.1:3306)/bayan_dev", "tls=preferred", "parseTime=true"},
		},
		{
			name: "tcp custom port and skip-verify",
			cfg: db.ConnectionConfig{
				Host:     "db.local",
				Port:     3307,
				Username: "admin",
				TLS:      "skip-verify",
			},
			wantParts: []string{"admin@tcp(db.local:3307)/", "tls=skip-verify"},
		},
		{
			name: "unix socket",
			cfg: db.ConnectionConfig{
				Socket:   "/var/run/mysqld/mysqld.sock",
				Username: "root",
				TLS:      "false",
			},
			wantParts: []string{"root@unix(/var/run/mysqld/mysqld.sock)/", "tls=false"},
		},
		{
			name: "missing host and socket",
			cfg: db.ConnectionConfig{
				Username: "root",
			},
			wantErr: true,
		},
		{
			name: "invalid tls mode",
			cfg: db.ConnectionConfig{
				Host: "127.0.0.1",
				TLS:  "bogus",
			},
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := BuildDSN(tc.cfg)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got DSN %q", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			for _, part := range tc.wantParts {
				if !strings.Contains(got, part) {
					t.Errorf("DSN %q missing %q", got, part)
				}
			}
		})
	}
}

func TestQuoteIdentifier(t *testing.T) {
	if got := QuoteIdentifier("users"); got != "`users`" {
		t.Errorf("QuoteIdentifier(users) = %q, want `users`", got)
	}
	if got := QuoteIdentifier("we`ird`name"); got != "`we``ird``name`" {
		t.Errorf("QuoteIdentifier(we`ird`name) = %q, want `we``ird``name`", got)
	}
}

func TestCapabilitiesFromVersion(t *testing.T) {
	mysqlCaps := CapabilitiesFromVersion("8.4.3")
	if mysqlCaps.Engine != db.EngineMySQL {
		t.Errorf("Engine = %q, want %q", mysqlCaps.Engine, db.EngineMySQL)
	}
	if mysqlCaps.Hierarchy != "db-table" || !mysqlCaps.SupportsExplain || !mysqlCaps.SupportsUsers {
		t.Errorf("unexpected mysql caps: %+v", mysqlCaps)
	}

	mariaCaps := CapabilitiesFromVersion("11.4.2-MariaDB-ubu2404")
	if mariaCaps.Engine != db.EngineMariaDB {
		t.Errorf("Engine = %q, want %q", mariaCaps.Engine, db.EngineMariaDB)
	}
}
