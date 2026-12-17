package postgres

import (
	"io"
	"strings"
	"testing"
)

func TestSplitStatementsPostgreSQLSyntax(t *testing.T) {
	input := `
-- line comment; ignored
SELECT 'a;b', E'line1\';still string', payload #>> '{a,b}' AS val FROM docs;
/* outer /* nested ; comment */ still outer comment */
CREATE FUNCTION fn_test() RETURNS text LANGUAGE plpgsql AS $body$
BEGIN
  RETURN 'semi;colon';
END;
$body$;
SELECT $$dollar;quote$$ AS q;
`
	stmts := SplitStatements(input)
	if len(stmts) != 3 {
		t.Fatalf("got %d statements, want 3: %#v", len(stmts), stmts)
	}
	if !strings.Contains(stmts[0], `#>> '{a,b}'`) {
		t.Fatalf("expected #>> operator preserved, got %q", stmts[0])
	}
	if !strings.Contains(stmts[1], "$body$") || !strings.Contains(stmts[1], "RETURN 'semi;colon'") {
		t.Fatalf("dollar-quoted function split prematurely: %q", stmts[1])
	}
	if !strings.Contains(stmts[2], "$$dollar;quote$$") {
		t.Fatalf("anonymous dollar quote unexpected: %q", stmts[2])
	}
}

func TestReadPGImportStreamWithCopyAndMetaCommands(t *testing.T) {
	dump := strings.Join([]string{
		`\restrict abcdef`,
		`-- pg_dump header`,
		`CREATE TABLE public.users (id int, name text);`,
		`COPY public.users (id, name) FROM stdin;`,
		"1\tAlice",
		"2\tBob\\nSmith",
		`\.`,
		`INSERT INTO public.users VALUES (3, 'Charlie');`,
		`\unrestrict abcdef`,
	}, "\n") + "\n"

	var stmts []string
	var copies []string
	var copyPayloads []string

	err := readPGImportStream(
		strings.NewReader(dump),
		func(stmt string) error {
			stmts = append(stmts, stmt)
			return nil
		},
		func(copySQL string, data io.Reader) error {
			copies = append(copies, copySQL)
			b, err := io.ReadAll(data)
			if err != nil {
				return err
			}
			copyPayloads = append(copyPayloads, string(b))
			return nil
		},
	)
	if err != nil {
		t.Fatalf("readPGImportStream failed: %v", err)
	}

	if len(stmts) != 2 {
		t.Fatalf("got %d SQL statements, want 2: %#v", len(stmts), stmts)
	}
	if len(copies) != 1 || !strings.HasPrefix(copies[0], "COPY public.users") {
		t.Fatalf("got copies = %#v", copies)
	}
	wantPayload := "1\tAlice\n2\tBob\\nSmith\n"
	if copyPayloads[0] != wantPayload {
		t.Fatalf("copy payload = %q, want %q", copyPayloads[0], wantPayload)
	}
}
