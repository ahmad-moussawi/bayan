package postgres

import (
	"testing"

	"woodb/internal/db"
)

func TestDriverBasicsAndCapabilities(t *testing.T) {
	d := &Driver{}
	if d.Engine() != db.EnginePostgres {
		t.Fatalf("Engine() = %q, want %q", d.Engine(), db.EnginePostgres)
	}

	caps := Capabilities()
	if caps.Engine != db.EnginePostgres {
		t.Fatalf("Capabilities.Engine = %q", caps.Engine)
	}
	if caps.Hierarchy != "db-schema-table" {
		t.Fatalf("Hierarchy = %q, want db-schema-table", caps.Hierarchy)
	}
	if caps.DefaultPort != 5432 {
		t.Fatalf("DefaultPort = %d, want 5432", caps.DefaultPort)
	}
	if !caps.SupportsSchemas || !caps.SupportsMaterializedViews || caps.SupportsUserHost {
		t.Fatalf("unexpected capability flags: %+v", caps)
	}
	if len(caps.DatabaseMaintenanceActions) == 0 {
		t.Fatal("expected databaseMaintenanceActions to be populated")
	}
	if !caps.ExportOptions.OnConflictDoNothing || !caps.ExportOptions.CopyData || !caps.ExportOptions.ResetSequences {
		t.Fatalf("expected PostgreSQL export options to be populated: %+v", caps.ExportOptions)
	}
}

func TestQuoteIdentifierAndQualifiedRelation(t *testing.T) {
	if got := QuoteIdentifier(`my"tbl`); got != `"my""tbl"` {
		t.Fatalf("QuoteIdentifier = %q", got)
	}
	if got := qualifiedRelation("", "orders"); got != `"public"."orders"` {
		t.Fatalf("qualifiedRelation default schema = %q", got)
	}
	if got := qualifiedRelation("analytics", "events"); got != `"analytics"."events"` {
		t.Fatalf("qualifiedRelation explicit schema = %q", got)
	}
}

func TestBuildDSNAndHelpers(t *testing.T) {
	if got := normalizeSocketDir("/var/run/postgresql/.s.PGSQL.5432"); got != "/var/run/postgresql" {
		t.Fatalf("normalizeSocketDir = %q", got)
	}
	for tc, want := range map[string]string{
		"":            "prefer",
		"skip-verify": "require",
		"verify-full": "verify-full",
		"disabled":    "disable",
		"required":    "verify-ca",
	} {
		got, err := mapTLSMode(tc)
		if err != nil {
			t.Fatalf("mapTLSMode(%q) unexpected err: %v", tc, err)
		}
		if got != want {
			t.Fatalf("mapTLSMode(%q) = %q, want %q", tc, got, want)
		}
	}

	dsn, err := BuildDSN(db.ConnectionConfig{
		Engine:   db.EnginePostgres,
		Host:     "127.0.0.1",
		Port:     5432,
		Username: "postgres",
		Password: "secret 'pw'",
		Database: "appdb",
		TLS:      "preferred",
	}, "")
	if err != nil {
		t.Fatalf("BuildDSN error: %v", err)
	}
	for _, want := range []string{"host='127.0.0.1'", "port=5432", "dbname='appdb'", "sslmode=prefer"} {
		if !containsSubstr(dsn, want) {
			t.Fatalf("BuildDSN output %q missing %q", dsn, want)
		}
	}

	cands := initialDatabaseCandidates(db.ConnectionConfig{Username: "alice"})
	if len(cands) != 3 || cands[0] != "postgres" || cands[1] != "alice" || cands[2] != "template1" {
		t.Fatalf("initialDatabaseCandidates = %v", cands)
	}
}

func containsSubstr(s, sub string) bool {
	return len(sub) == 0 || (len(s) >= len(sub) && indexSubstr(s, sub) >= 0)
}

func indexSubstr(s, sub string) int {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}
