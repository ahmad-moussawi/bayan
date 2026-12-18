package postgres

import (
	"strings"
	"testing"

	"bayan/internal/db"
)

func TestBuildUserAndPrivilegeSQL(t *testing.T) {
	previewSQL, err := buildCreateUserSQL(db.CreateUserRequest{
		User:      "analyst",
		Password:  "s3cr3t",
		CreateDB:  true,
		Superuser: false,
	}, true)
	if err != nil {
		t.Fatalf("buildCreateUserSQL preview err: %v", err)
	}
	if !strings.Contains(previewSQL, `CREATE ROLE "analyst" WITH LOGIN CREATEDB PASSWORD '***'`) {
		t.Fatalf("unexpected masked CREATE ROLE SQL: %q", previewSQL)
	}

	grantSQL, targetDB, err := buildPrivilegeSQL(db.PrivilegeChangeRequest{
		Action:          "grant",
		User:            "analyst",
		Database:        "appdb",
		Schema:          "reporting",
		Table:           "*",
		Privileges:      []string{"SELECT", "INSERT"},
		WithGrantOption: true,
	})
	if err != nil {
		t.Fatalf("buildPrivilegeSQL err: %v", err)
	}
	if targetDB != "appdb" {
		t.Fatalf("targetDB = %q, want appdb", targetDB)
	}
	if grantSQL != `GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA "reporting" TO "analyst" WITH GRANT OPTION` {
		t.Fatalf("grantSQL = %q", grantSQL)
	}

	if _, _, err := buildPrivilegeSQL(db.PrivilegeChangeRequest{
		Action:     "grant",
		User:       "analyst",
		Privileges: []string{"DROP DATABASE"},
	}); err == nil {
		t.Fatal("expected invalid privilege to fail")
	}

	sysSQL, err := buildAlterSystemSQL("work_mem", "64MB")
	if err != nil || sysSQL != `ALTER SYSTEM SET "work_mem" = '64MB'` {
		t.Fatalf("buildAlterSystemSQL = %q, err=%v", sysSQL, err)
	}
	numSysSQL, err := buildAlterSystemSQL("max_connections", "200")
	if err != nil || numSysSQL != `ALTER SYSTEM SET "max_connections" = 200` {
		t.Fatalf("buildAlterSystemSQL numeric = %q, err=%v", numSysSQL, err)
	}

	dottedSysSQL, err := buildAlterSystemSQL("pg_stat_statements.max", "5000")
	if err != nil || dottedSysSQL != `ALTER SYSTEM SET "pg_stat_statements"."max" = 5000` {
		t.Fatalf("buildAlterSystemSQL dotted = %q, err=%v", dottedSysSQL, err)
	}

	for _, nonNumeric := range []string{"NaN", "Inf", "1_000"} {
		s, err := buildAlterSystemSQL("custom.setting", nonNumeric)
		want := `ALTER SYSTEM SET "custom"."setting" = '` + nonNumeric + `'`
		if err != nil || s != want {
			t.Fatalf("buildAlterSystemSQL(%q) = (%q, %v), want %q", nonNumeric, s, err, want)
		}
	}

	for _, badReq := range []db.PrivilegeChangeRequest{
		{Action: "grant", User: "analyst", Database: "appdb", Schema: "public", Table: "orders", Privileges: []string{"USAGE"}},
		{Action: "grant", User: "analyst", Database: "appdb", Privileges: []string{"SELECT"}},
		{Action: "grant", User: "analyst", Database: "appdb", Schema: "public", Privileges: []string{"USAGE", "SELECT"}},
		{Action: "grant", User: "analyst", Database: "appdb", Schema: "public", Privileges: []string{"CONNECT"}},
	} {
		if _, _, err := buildPrivilegeSQL(badReq); err == nil {
			t.Errorf("expected invalid privilege/target combo %+v to fail", badReq)
		}
	}
}
