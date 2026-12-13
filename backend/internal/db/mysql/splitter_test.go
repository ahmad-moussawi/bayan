package mysql

import (
	"reflect"
	"testing"
)

func TestSplitStatements(t *testing.T) {
	tests := []struct {
		name string
		sql  string
		want []string
	}{
		{
			name: "simple multi statements",
			sql:  "SELECT 1; SELECT 2;\n  ",
			want: []string{"SELECT 1", "SELECT 2"},
		},
		{
			name: "semicolon in strings and escaped quotes",
			sql:  `INSERT INTO t (a, b) VALUES ('hello; world', 'it\'s; ok'); SELECT "a;b", ''';''';`,
			want: []string{
				`INSERT INTO t (a, b) VALUES ('hello; world', 'it\'s; ok')`,
				`SELECT "a;b", ''';'''`,
			},
		},
		{
			name: "backtick identifier with semicolon",
			sql:  "SELECT `col;name` FROM `my``table`; SELECT 42;",
			want: []string{
				"SELECT `col;name` FROM `my``table`",
				"SELECT 42",
			},
		},
		{
			name: "comments containing semicolons",
			sql:  "-- comment; ignored\nSELECT 1; /* block; comment */ # hash; comment\nSELECT 2;",
			want: []string{
				"-- comment; ignored\nSELECT 1",
				"/* block; comment */ # hash; comment\nSELECT 2",
			},
		},
		{
			name: "delimiter directive for stored routine",
			sql: `DELIMITER //
CREATE PROCEDURE p()
BEGIN
  SELECT 1;
  SELECT 2;
END//
DELIMITER ;
SELECT 3;`,
			want: []string{
				"CREATE PROCEDURE p()\nBEGIN\n  SELECT 1;\n  SELECT 2;\nEND",
				"SELECT 3",
			},
		},
		{
			name: "empty input",
			sql:  "   ; \n ; ",
			want: nil,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := SplitStatements(tc.sql)
			if !reflect.DeepEqual(got, tc.want) {
				t.Errorf("SplitStatements() = %#v, want %#v", got, tc.want)
			}
		})
	}
}
