package postgres

import (
	"bufio"
	"bytes"
	"testing"

	"woodb/internal/db"
)

func TestPostgresSQLValueAndInsertModes(t *testing.T) {
	for mode, want := range map[string]string{
		"":                    "insert",
		"insert":              "insert",
		"on_conflict_nothing": "on_conflict_nothing",
		"copy":                "copy",
	} {
		got, err := normalizePGInsertMode(mode)
		if err != nil || got != want {
			t.Fatalf("normalizePGInsertMode(%q) = (%q, %v), want %q", mode, got, err, want)
		}
	}
	if _, err := normalizePGInsertMode("replace"); err == nil {
		t.Fatal("expected unsupported insertMode replace to return error")
	}

	var buf bytes.Buffer
	bw := bufio.NewWriter(&buf)
	scratch := make([]byte, 256)

	if err := writePGSQLValue(bw, "O'Reilly\nLine2", db.ResultColumn{Name: "txt"}, scratch); err != nil {
		t.Fatal(err)
	}
	_ = bw.WriteByte('|')
	if err := writePGSQLValue(bw, []byte{0xff, 0x00, 0xab}, db.ResultColumn{Name: "bin", IsBinary: true}, scratch); err != nil {
		t.Fatal(err)
	}
	_ = bw.WriteByte('|')
	if err := writePGSQLValue(bw, [16]byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}, db.ResultColumn{Name: "id"}, scratch); err != nil {
		t.Fatal(err)
	}
	_ = bw.Flush()

	want := `E'O\'Reilly\nLine2'|'\xff00ab'::bytea|'01020304-0506-0708-090a-0b0c0d0e0f10'`
	if buf.String() != want {
		t.Fatalf("got %q, want %q", buf.String(), want)
	}
}
