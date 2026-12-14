package mysql

import (
	"testing"

	"woodb/internal/db"
)

func TestBuildUserAndPrivilegeSQL(t *testing.T) {
	masked, err := buildCreateUserSQL(db.CreateUserRequest{
		User:     "app_user",
		Host:     "10.0.%",
		Password: "p@ss'word",
	}, true)
	if err != nil {
		t.Fatal(err)
	}
	if masked != "CREATE USER 'app_user'@'10.0.%' IDENTIFIED BY '***'" {
		t.Errorf("masked = %q", masked)
	}

	unmasked, err := buildCreateUserSQL(db.CreateUserRequest{
		User:     "app_user",
		Host:     "10.0.%",
		Password: "p@ss'word",
	}, false)
	if err != nil {
		t.Fatal(err)
	}
	if unmasked != "CREATE USER 'app_user'@'10.0.%' IDENTIFIED BY 'p@ss''word'" {
		t.Errorf("unmasked = %q", unmasked)
	}

	dropGot, err := buildDropUserSQL("app_user", "localhost")
	if err != nil || dropGot != "DROP USER 'app_user'@'localhost'" {
		t.Errorf("dropGot = %q err=%v", dropGot, err)
	}

	grantGot, err := buildPrivilegeSQL(db.PrivilegeChangeRequest{
		Action:          "grant",
		User:            "app_user",
		Host:            "%",
		Privileges:      []string{"SELECT", "INSERT", "UPDATE"},
		Database:        "woodb_dev",
		Table:           "*",
		WithGrantOption: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if grantGot != "GRANT SELECT, INSERT, UPDATE ON `woodb_dev`.* TO 'app_user'@'%' WITH GRANT OPTION" {
		t.Errorf("grantGot = %q", grantGot)
	}

	revokeGot, err := buildPrivilegeSQL(db.PrivilegeChangeRequest{
		Action:     "revoke",
		User:       "app_user",
		Host:       "%",
		Privileges: []string{"DELETE"},
		Database:   "woodb_dev",
		Table:      "orders",
	})
	if err != nil {
		t.Fatal(err)
	}
	if revokeGot != "REVOKE DELETE ON `woodb_dev`.`orders` FROM 'app_user'@'%'" {
		t.Errorf("revokeGot = %q", revokeGot)
	}

	if _, err := buildPrivilegeSQL(db.PrivilegeChangeRequest{
		Action:     "grant",
		User:       "u",
		Privileges: []string{"SELECT; DROP DATABASE mysql"},
	}); err == nil {
		t.Fatal("expected error for invalid privilege")
	}
}

func TestBuildSetGlobalVariableSQL(t *testing.T) {
	numSQL, err := buildSetGlobalVariableSQL("max_connections", "500")
	if err != nil || numSQL != "SET GLOBAL `max_connections` = 500" {
		t.Errorf("numSQL = %q err=%v", numSQL, err)
	}

	strSQL, err := buildSetGlobalVariableSQL("time_zone", "+00:00")
	if err != nil || strSQL != "SET GLOBAL `time_zone` = '+00:00'" {
		t.Errorf("strSQL = %q err=%v", strSQL, err)
	}

	onSQL, err := buildSetGlobalVariableSQL("slow_query_log", "on")
	if err != nil || onSQL != "SET GLOBAL `slow_query_log` = ON" {
		t.Errorf("onSQL = %q err=%v", onSQL, err)
	}

	if _, err := buildSetGlobalVariableSQL("bad;var", "1"); err == nil {
		t.Fatal("expected error for unsafe variable name")
	}
}
