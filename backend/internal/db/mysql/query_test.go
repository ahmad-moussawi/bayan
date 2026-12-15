package mysql

import (
	"context"
	"errors"
	"testing"

	"woodb/internal/db"
)

func TestIsReadOnlyStatement(t *testing.T) {
	allowed := []string{
		"SELECT 1",
		"  -- leading comment\n  SELECT * FROM users WHERE note = 'INTO OUTFILE /tmp/x'",
		"/* comment */ SHOW TABLES",
		"DESCRIBE users",
		"DESC users",
		"EXPLAIN SELECT * FROM users",
		"WITH cte AS (SELECT id FROM users) SELECT * FROM cte",
		"CHECK TABLE users",
		"(SELECT 1) UNION (SELECT 2)",
	}
	for _, sql := range allowed {
		if !isReadOnlyStatement(sql) {
			t.Errorf("isReadOnlyStatement(%q) = false, want true", sql)
		}
	}

	blocked := []string{
		"DROP TABLE users",
		"ALTER TABLE users ADD COLUMN x INT",
		"CREATE TABLE t2 (id INT)",
		"TRUNCATE TABLE users",
		"RENAME TABLE users TO users_old",
		"INSERT INTO users (email) VALUES ('a@b.com')",
		"UPDATE users SET email = 'x'",
		"DELETE FROM users WHERE id = 1",
		"SET GLOBAL max_connections = 100",
		"GRANT ALL ON *.* TO 'x'@'%'",
		"CALL dangerous_proc()",
		"/*!50000 DROP TABLE users */",
		"SELECT * FROM users /*!50000 INTO OUTFILE '/tmp/out' */",
		"SELECT * FROM users INTO OUTFILE '/tmp/out.csv'",
		"SELECT * FROM users INTO DUMPFILE '/tmp/out.bin'",
		"WITH cte AS (SELECT 1) DELETE FROM users",
		"EXPLAIN ANALYZE DELETE FROM users WHERE id = 1",
		"DESCRIBE ANALYZE DELETE FROM users",
		"DESC ANALYZE UPDATE users SET email = 'x'",
	}
	for _, sql := range blocked {
		if isReadOnlyStatement(sql) {
			t.Errorf("isReadOnlyStatement(%q) = true, want false", sql)
		}
	}
}

func TestExecuteQueryReadOnlyBlocksDDLBeforeDB(t *testing.T) {
	conn := &Conn{}
	_, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		SQL:      "SELECT 1; DROP TABLE users;",
		ReadOnly: true,
	}, nil)
	if !errors.Is(err, db.ErrReadOnly) {
		t.Fatalf("ExecuteQuery read-only DDL err = %v, want db.ErrReadOnly", err)
	}
}
