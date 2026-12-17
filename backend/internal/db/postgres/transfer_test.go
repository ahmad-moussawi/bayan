package postgres

import (
	"bufio"
	"bytes"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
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

func TestWritePGRawSQLValueAndCopyOutCSVNewlines(t *testing.T) {
	var buf bytes.Buffer
	bw := bufio.NewWriter(&buf)

	cases := []struct {
		raw  []byte
		oid  uint32
		want string
	}{
		{nil, pgtype.TextOID, "NULL"},
		{[]byte("t"), pgtype.BoolOID, "true"},
		{[]byte("{a,b}"), pgtype.TextArrayOID, "'{a,b}'"},
		{[]byte(`"hello"`), pgtype.JSONBOID, `'"hello"'`},
		{[]byte("42"), pgtype.Int4OID, "42"},
		{[]byte("NaN"), pgtype.NumericOID, "'NaN'"},
		{[]byte(`\xdeadbeef`), pgtype.ByteaOID, `'\xdeadbeef'::bytea`},
		{[]byte("it's\n2 lines"), pgtype.TextOID, `E'it\'s\n2 lines'`},
	}

	for i, tc := range cases {
		if i > 0 {
			_ = bw.WriteByte('|')
		}
		if err := writePGRawSQLValue(bw, tc.raw, tc.oid); err != nil {
			t.Fatalf("case %d err: %v", i, err)
		}
	}
	_ = bw.Flush()

	var wantParts []string
	for _, tc := range cases {
		wantParts = append(wantParts, tc.want)
	}
	if got, want := buf.String(), strings.Join(wantParts, "|"); got != want {
		t.Fatalf("writePGRawSQLValue = %q, want %q", got, want)
	}

	// Verify CSV mode preserves quoted newlines without normalizing internal \n or double-counting rows.
	var csvOut bytes.Buffer
	cbw := bufio.NewWriter(&csvOut)
	rep := &exportReporter{}
	cw := &copyOutWriter{bw: cbw, nl: "\r\n", rep: rep, csvMode: true}
	inputCSV := "id,note\n1,\"hello\nworld\"\n2,\"ok\"\n"
	if _, err := cw.Write([]byte(inputCSV)); err != nil {
		t.Fatal(err)
	}
	if err := cw.FlushRemainder(); err != nil {
		t.Fatal(err)
	}
	_ = cbw.Flush()

	wantCSV := "id,note\r\n1,\"hello\nworld\"\r\n2,\"ok\"\r\n"
	if csvOut.String() != wantCSV {
		t.Fatalf("copyOutWriter csvOut = %q, want %q", csvOut.String(), wantCSV)
	}
	if rep.rowsExported != 3 {
		t.Fatalf("rowsExported = %d, want 3 (quoted newline should not count as an extra row)", rep.rowsExported)
	}
}
