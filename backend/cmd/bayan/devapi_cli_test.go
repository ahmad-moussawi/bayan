package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"bayan/internal/connections"
	"bayan/internal/db"
	_ "bayan/internal/db/sqlite"
	"bayan/internal/secrets"
)

func TestParseDatabaseDSN(t *testing.T) {
	t.Run("postgres", func(t *testing.T) {
		cfg, err := parseDatabaseDSN("postgres://alice:s3cr3t@db.local:5433/appdb?sslmode=require")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Engine != db.EnginePostgres || cfg.Host != "db.local" || cfg.Port != 5433 ||
			cfg.Username != "alice" || cfg.Password != "s3cr3t" || cfg.Database != "appdb" || cfg.TLS != "require" {
			t.Fatalf("unexpected postgres cfg: %+v", cfg)
		}
	})

	t.Run("mysql", func(t *testing.T) {
		cfg, err := parseDatabaseDSN("mysql://root:pass@127.0.0.1:3307/shop")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Engine != db.EngineMySQL || cfg.Host != "127.0.0.1" || cfg.Port != 3307 ||
			cfg.Username != "root" || cfg.Password != "pass" || cfg.Database != "shop" {
			t.Fatalf("unexpected mysql cfg: %+v", cfg)
		}
	})

	t.Run("mariadb", func(t *testing.T) {
		cfg, err := parseDatabaseDSN("mariadb://admin@127.0.0.1/blog")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Engine != db.EngineMariaDB || cfg.Port != 3306 || cfg.Database != "blog" {
			t.Fatalf("unexpected mariadb cfg: %+v", cfg)
		}
	})

	t.Run("sqlite", func(t *testing.T) {
		cfg, err := parseDatabaseDSN("sqlite:///tmp/test.sqlite")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Engine != db.EngineSQLite || cfg.Database != "/tmp/test.sqlite" {
			t.Fatalf("unexpected sqlite cfg: %+v", cfg)
		}
	})

	t.Run("sqlite relative path", func(t *testing.T) {
		cfg, err := parseDatabaseDSN("sqlite://./dev.sqlite")
		if err != nil {
			t.Fatal(err)
		}
		if cfg.Engine != db.EngineSQLite || cfg.Database != "./dev.sqlite" {
			t.Fatalf("unexpected relative sqlite cfg: %+v", cfg)
		}
		cfg2, err := parseDatabaseDSN("sqlite://data/dev.sqlite")
		if err != nil {
			t.Fatal(err)
		}
		if cfg2.Database != "data/dev.sqlite" {
			t.Fatalf("unexpected subdir sqlite cfg: %+v", cfg2)
		}
	})

	t.Run("unsupported", func(t *testing.T) {
		if _, err := parseDatabaseDSN("oracle://host/db"); err == nil {
			t.Fatal("expected error for unsupported DSN scheme")
		}
	})
}

func TestCLIResolveSavedConnectionAndStart(t *testing.T) {
	ctx := context.Background()
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "cli.sqlite")

	drv, err := db.Get(db.EngineSQLite)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := drv.Open(ctx, db.ConnectionConfig{
		Engine:          db.EngineSQLite,
		Database:        dbPath,
		CreateIfMissing: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecuteQuery(ctx, db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO items(id, name) VALUES (1, 'cli-item');`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	_ = conn.Close()

	connFile := filepath.Join(tmpDir, "connections.yaml")
	store := connections.NewStore(connFile)
	saved, err := store.Upsert(connections.SavedConnection{
		Name:     "Local Dev SQLite",
		Engine:   "sqlite",
		Database: dbPath,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Verify lookup by ID and by name
	if found, err := findSavedConnection(store, saved.ID); err != nil || found.ID != saved.ID {
		t.Fatalf("findSavedConnection by ID failed: found=%+v err=%v", found, err)
	}
	if found, err := findSavedConnection(store, "local dev sqlite"); err != nil || found.ID != saved.ID {
		t.Fatalf("findSavedConnection by name failed: found=%+v err=%v", found, err)
	}

	var buf bytes.Buffer
	running, _, err := startDevAPIFromArgs(
		ctx,
		"api",
		[]string{"--connection", "Local Dev SQLite", "--connections-file", connFile, "--addr", "127.0.0.1:0"},
		&buf,
		nil,
		secrets.DisabledStore{},
	)
	if err != nil {
		t.Fatalf("startDevAPIFromArgs: %v", err)
	}
	defer running.close()

	resp, err := http.Get(running.info.RestBaseURL + "/items")
	if err != nil {
		t.Fatalf("GET /rest/items: %v", err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.Contains(string(raw), `"cli-item"`) {
		t.Fatalf("unexpected CLI REST response: %d %s", resp.StatusCode, raw)
	}

	// Conflicting --read-only=true and --writable must return an error.
	if _, _, err := startDevAPIFromArgs(
		ctx,
		"api",
		[]string{"--engine", "sqlite", "--database", dbPath, "--read-only=true", "--writable"},
		&buf,
		nil,
		secrets.DisabledStore{},
	); err == nil {
		t.Fatal("expected error for conflicting --read-only=true and --writable")
	}

	// bayan graphql enables GraphQL only
	gqlRun, _, err := startDevAPIFromArgs(
		ctx,
		"graphql",
		[]string{"--engine", "sqlite", "--database", dbPath, "--addr", "127.0.0.1:0"},
		&buf,
		nil,
		secrets.DisabledStore{},
	)
	if err != nil {
		t.Fatalf("startDevAPIFromArgs graphql: %v", err)
	}
	defer gqlRun.close()
	if gqlRun.info.EnableREST || !gqlRun.info.EnableGraphQL {
		t.Fatalf("expected graphql-only flags for bayan graphql, got %+v", gqlRun.info)
	}
	gqlResp, err := http.Post(gqlRun.info.GraphQLURL, "application/json", strings.NewReader(`{"query":"{ items { id name } }"}`))
	if err != nil {
		t.Fatal(err)
	}
	gqlRaw, _ := io.ReadAll(gqlResp.Body)
	gqlResp.Body.Close()
	if gqlResp.StatusCode != http.StatusOK || !strings.Contains(string(gqlRaw), `"cli-item"`) {
		t.Fatalf("unexpected CLI GraphQL response: %d %s", gqlResp.StatusCode, gqlRaw)
	}

	// Both protocols disabled must fail
	if _, _, err := startDevAPIFromArgs(
		ctx,
		"api",
		[]string{"--engine", "sqlite", "--database", dbPath, "--rest=false", "--graphql=false"},
		&buf,
		nil,
		secrets.DisabledStore{},
	); err == nil {
		t.Fatal("expected error when both --rest=false and --graphql=false")
	}
}
