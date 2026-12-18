package mysql

import (
	"strings"
	"testing"

	"bayan/internal/db"
)

func strPtr(s string) *string { return &s }

func TestBuildCreateAndDropDatabaseSQL(t *testing.T) {
	got, err := buildCreateDatabaseSQL(db.CreateDatabaseRequest{
		Name:      "bayan_app",
		Charset:   "utf8mb4",
		Collation: "utf8mb4_unicode_ci",
	})
	if err != nil {
		t.Fatal(err)
	}
	want := "CREATE DATABASE `bayan_app` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
	if got != want {
		t.Errorf("got %q, want %q", got, want)
	}

	if _, err := buildCreateDatabaseSQL(db.CreateDatabaseRequest{Name: "app", Charset: "utf8mb4; DROP"}); err == nil {
		t.Fatal("expected error for unsafe charset")
	}

	dropGot, err := buildDropDatabaseSQL("bayan_app")
	if err != nil {
		t.Fatal(err)
	}
	if dropGot != "DROP DATABASE `bayan_app`" {
		t.Errorf("dropGot = %q", dropGot)
	}
}

func TestBuildCreateTableSQL(t *testing.T) {
	got, err := buildCreateTableSQL(db.CreateTableRequest{
		Database:  "app",
		Name:      "orders",
		Engine:    "InnoDB",
		Charset:   "utf8mb4",
		Collation: "utf8mb4_unicode_ci",
		Comment:   "Customer's orders",
		Columns: []db.ColumnSpec{
			{Name: "id", Type: "BIGINT UNSIGNED", Nullable: false, AutoIncrement: true, PrimaryKey: true},
			{Name: "user_id", Type: "BIGINT UNSIGNED", Nullable: false},
			{Name: "status", Type: "VARCHAR(32)", Nullable: false, Default: strPtr("pending")},
			{Name: "created_at", Type: "TIMESTAMP", Nullable: false, Default: strPtr("CURRENT_TIMESTAMP"), DefaultExpr: true},
		},
		Indexes: []db.IndexSpec{
			{Name: "idx_orders_status", Columns: []string{"status"}, Type: "BTREE"},
		},
		ForeignKeys: []db.ForeignKeySpec{
			{Name: "fk_orders_user", Column: "user_id", ReferencedTable: "users", ReferencedColumn: "id", OnDelete: "CASCADE", OnUpdate: "RESTRICT"},
		},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	checks := []string{
		"CREATE TABLE `app`.`orders`",
		"`id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT",
		"`status` VARCHAR(32) NOT NULL DEFAULT 'pending'",
		"`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
		"PRIMARY KEY (`id`)",
		"INDEX `idx_orders_status` (`status`) USING BTREE",
		"CONSTRAINT `fk_orders_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT",
		"ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Customer''s orders'",
	}
	for _, want := range checks {
		if !strings.Contains(got, want) {
			t.Errorf("CREATE TABLE SQL missing %q\nGot:\n%s", want, got)
		}
	}

	// Reject injection in column type or FK action
	if _, err := buildCreateTableSQL(db.CreateTableRequest{
		Database: "app",
		Name:     "bad",
		Columns:  []db.ColumnSpec{{Name: "a", Type: "INT; DROP TABLE users"}},
	}); err == nil {
		t.Fatal("expected error for semicolon in column type")
	}

	if _, err := buildCreateTableSQL(db.CreateTableRequest{
		Database: "app",
		Name:     "badfk",
		Columns:  []db.ColumnSpec{{Name: "a", Type: "INT"}},
		ForeignKeys: []db.ForeignKeySpec{
			{Column: "a", ReferencedTable: "u", ReferencedColumn: "id", OnDelete: "HACK"},
		},
	}); err == nil {
		t.Fatal("expected error for invalid FK action")
	}
}

func TestBuildAlterTableAndOperationsSQL(t *testing.T) {
	tests := []struct {
		name string
		req  db.AlterTableRequest
		want string
	}{
		{
			name: "add column with after",
			req: db.AlterTableRequest{
				Database: "app",
				Table:    "users",
				Action:   "add_column",
				Column:   &db.ColumnSpec{Name: "phone", Type: "VARCHAR(32)", Nullable: true, After: "email"},
			},
			want: "ALTER TABLE `app`.`users` ADD COLUMN `phone` VARCHAR(32) NULL AFTER `email`",
		},
		{
			name: "rename and modify column",
			req: db.AlterTableRequest{
				Database: "app",
				Table:    "users",
				Action:   "modify_column",
				Column:   &db.ColumnSpec{Name: "phone", NewName: "mobile", Type: "VARCHAR(40)", Nullable: false},
			},
			want: "ALTER TABLE `app`.`users` CHANGE COLUMN `phone` `mobile` VARCHAR(40) NOT NULL",
		},
		{
			name: "drop column",
			req: db.AlterTableRequest{
				Database:   "app",
				Table:      "users",
				Action:     "drop_column",
				ColumnName: "mobile",
			},
			want: "ALTER TABLE `app`.`users` DROP COLUMN `mobile`",
		},
		{
			name: "add unique index",
			req: db.AlterTableRequest{
				Database: "app",
				Table:    "users",
				Action:   "add_index",
				Index:    &db.IndexSpec{Name: "uq_email", Columns: []string{"email"}, Unique: true},
			},
			want: "ALTER TABLE `app`.`users` ADD UNIQUE INDEX `uq_email` (`email`)",
		},
		{
			name: "drop index and primary",
			req: db.AlterTableRequest{
				Database:  "app",
				Table:     "users",
				Action:    "drop_index",
				IndexName: "PRIMARY",
			},
			want: "ALTER TABLE `app`.`users` DROP PRIMARY KEY",
		},
		{
			name: "add fk",
			req: db.AlterTableRequest{
				Database:   "app",
				Table:      "orders",
				Action:     "add_fk",
				ForeignKey: &db.ForeignKeySpec{Name: "fk_user", Column: "user_id", ReferencedTable: "users", ReferencedColumn: "id", OnDelete: "SET NULL"},
			},
			want: "ALTER TABLE `app`.`orders` ADD CONSTRAINT `fk_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL",
		},
		{
			name: "drop fk",
			req: db.AlterTableRequest{
				Database:       "app",
				Table:          "orders",
				Action:         "drop_fk",
				ForeignKeyName: "fk_user",
			},
			want: "ALTER TABLE `app`.`orders` DROP FOREIGN KEY `fk_user`",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := buildAlterTableSQL(tc.req)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Errorf("got %q, want %q", got, tc.want)
			}
		})
	}

	opRename, err := buildTableOperationSQL(db.TableOperationRequest{
		Database: "app",
		Table:    "users",
		Action:   "rename",
		NewName:  "accounts",
	})
	if err != nil || opRename != "RENAME TABLE `app`.`users` TO `app`.`accounts`" {
		t.Errorf("rename = %q, err=%v", opRename, err)
	}

	dropProg, err := buildDropProgrammableSQL("app", "procedure", "sp_sync")
	if err != nil || dropProg != "DROP PROCEDURE `app`.`sp_sync`" {
		t.Errorf("dropProg = %q, err=%v", dropProg, err)
	}

	opRepair, err := buildTableOperationSQL(db.TableOperationRequest{
		Database: "app",
		Table:    "users",
		Action:   "repair",
	})
	if err != nil || opRepair != "REPAIR TABLE `app`.`users`" {
		t.Errorf("repair = %q, err=%v", opRepair, err)
	}
}

func TestBuildBatchTableOperationStatements(t *testing.T) {
	stmts, preview, isQuery, err := buildBatchTableOperationStatements(db.BatchTableOperationRequest{
		Database:          "app",
		Tables:            []string{"orders", "users", "orders"},
		Action:            "truncate",
		IgnoreForeignKeys: true,
	})
	if err != nil {
		t.Fatalf("batch truncate error: %v", err)
	}
	if isQuery || len(stmts) != 2 {
		t.Fatalf("unexpected stmts=%v isQuery=%v", stmts, isQuery)
	}
	wantPreview := "SET FOREIGN_KEY_CHECKS = 0;\nTRUNCATE TABLE `app`.`orders`;\nTRUNCATE TABLE `app`.`users`;\nSET FOREIGN_KEY_CHECKS = 1;"
	if preview != wantPreview {
		t.Errorf("truncate preview =\n%s\nwant:\n%s", preview, wantPreview)
	}

	_, dropPreview, isQuery, err := buildBatchTableOperationStatements(db.BatchTableOperationRequest{
		Database:          "app",
		Tables:            []string{"orders", "users"},
		Action:            "drop",
		IfExists:          true,
		IgnoreForeignKeys: true,
	})
	if err != nil || isQuery {
		t.Fatalf("batch drop error: %v isQuery=%v", err, isQuery)
	}
	wantDrop := "SET FOREIGN_KEY_CHECKS = 0;\nDROP TABLE IF EXISTS `app`.`orders`, `app`.`users`;\nSET FOREIGN_KEY_CHECKS = 1;"
	if dropPreview != wantDrop {
		t.Errorf("drop preview =\n%s\nwant:\n%s", dropPreview, wantDrop)
	}

	_, maintPreview, isQuery, err := buildBatchTableOperationStatements(db.BatchTableOperationRequest{
		Database: "app",
		Tables:   []string{"orders", "users"},
		Action:   "optimize",
	})
	if err != nil || !isQuery || maintPreview != "OPTIMIZE TABLE `app`.`orders`, `app`.`users`;" {
		t.Fatalf("batch optimize unexpected: preview=%q isQuery=%v err=%v", maintPreview, isQuery, err)
	}

	if _, _, _, err := buildBatchTableOperationStatements(db.BatchTableOperationRequest{
		Database: "app",
		Tables:   []string{"orders"},
		Action:   "drop",
		Cascade:  true,
	}); err == nil {
		t.Fatal("expected error for unsupported Cascade option in mysql")
	}
}
