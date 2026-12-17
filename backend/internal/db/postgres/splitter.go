package postgres

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"regexp"
	"strings"
	"unicode"
)

func matchDollarTag(s string) (string, bool) {
	if len(s) < 2 || s[0] != '$' {
		return "", false
	}
	if s[1] == '$' {
		return "$$", true
	}
	first := s[1]
	if !((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z') || first == '_') {
		return "", false
	}
	for i := 2; i < len(s); i++ {
		ch := s[i]
		if ch == '$' {
			return s[:i+1], true
		}
		if !((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_') {
			return "", false
		}
	}
	return "", false
}

// SplitStatements splits PostgreSQL SQL scripts into individual executable statements.
// It preserves dollar-quoted bodies ($$...$$, $tag$...$tag$), nested /* ... */ block comments,
// E'...' escape strings, standard '...' strings, and "..." identifiers.
func SplitStatements(sqlText string) []string {
	var statements []string
	var buf strings.Builder

	inSingle := false
	singleEscape := false
	inDouble := false
	inLineComment := false
	blockCommentDepth := 0
	dollarTag := ""

	flush := func() {
		stmt := strings.TrimSpace(buf.String())
		buf.Reset()
		if stmt != "" && !isCommentOnly(stmt) {
			statements = append(statements, stmt)
		}
	}

	n := len(sqlText)
	for i := 0; i < n; {
		ch := sqlText[i]

		if inLineComment {
			buf.WriteByte(ch)
			i++
			if ch == '\n' {
				inLineComment = false
			}
			continue
		}

		if blockCommentDepth > 0 {
			if ch == '/' && i+1 < n && sqlText[i+1] == '*' {
				buf.WriteString("/*")
				i += 2
				blockCommentDepth++
				continue
			}
			if ch == '*' && i+1 < n && sqlText[i+1] == '/' {
				buf.WriteString("*/")
				i += 2
				blockCommentDepth--
				continue
			}
			buf.WriteByte(ch)
			i++
			continue
		}

		if dollarTag != "" {
			if strings.HasPrefix(sqlText[i:], dollarTag) {
				buf.WriteString(dollarTag)
				i += len(dollarTag)
				dollarTag = ""
				continue
			}
			buf.WriteByte(ch)
			i++
			continue
		}

		if inSingle {
			buf.WriteByte(ch)
			i++
			if singleEscape && ch == '\\' && i < n {
				buf.WriteByte(sqlText[i])
				i++
				continue
			}
			if ch == '\'' {
				if i < n && sqlText[i] == '\'' {
					buf.WriteByte(sqlText[i])
					i++
					continue
				}
				inSingle = false
				singleEscape = false
			}
			continue
		}

		if inDouble {
			buf.WriteByte(ch)
			i++
			if ch == '"' {
				if i < n && sqlText[i] == '"' {
					buf.WriteByte(sqlText[i])
					i++
					continue
				}
				inDouble = false
			}
			continue
		}

		// Line comment: --
		if ch == '-' && i+1 < n && sqlText[i+1] == '-' {
			buf.WriteString("--")
			i += 2
			inLineComment = true
			continue
		}

		// Block comment: /* ... */ (nestable in PostgreSQL)
		if ch == '/' && i+1 < n && sqlText[i+1] == '*' {
			buf.WriteString("/*")
			i += 2
			blockCommentDepth = 1
			continue
		}

		// Escape string: E'...' or e'...'
		if (ch == 'E' || ch == 'e') && i+1 < n && sqlText[i+1] == '\'' &&
			(i == 0 || (!isIdentPart(sqlText[i-1]))) {
			inSingle = true
			singleEscape = true
			buf.WriteByte(ch)
			buf.WriteByte('\'')
			i += 2
			continue
		}

		if ch == '\'' {
			inSingle = true
			singleEscape = false
			buf.WriteByte(ch)
			i++
			continue
		}

		if ch == '"' {
			inDouble = true
			buf.WriteByte(ch)
			i++
			continue
		}

		if ch == '$' {
			if tag, ok := matchDollarTag(sqlText[i:]); ok {
				dollarTag = tag
				buf.WriteString(tag)
				i += len(tag)
				continue
			}
		}

		if ch == ';' {
			flush()
			i++
			continue
		}

		buf.WriteByte(ch)
		i++
	}

	flush()
	return statements
}

func isIdentPart(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_' || b == '$'
}

func stripLeadingComments(stmt string) string {
	i := 0
	n := len(stmt)
	for i < n {
		for i < n && unicode.IsSpace(rune(stmt[i])) {
			i++
		}
		if i+1 < n && stmt[i] == '-' && stmt[i+1] == '-' {
			for i < n && stmt[i] != '\n' {
				i++
			}
			continue
		}
		if i+1 < n && stmt[i] == '/' && stmt[i+1] == '*' {
			depth := 1
			i += 2
			for i < n && depth > 0 {
				if i+1 < n && stmt[i] == '/' && stmt[i+1] == '*' {
					depth++
					i += 2
					continue
				}
				if i+1 < n && stmt[i] == '*' && stmt[i+1] == '/' {
					depth--
					i += 2
					continue
				}
				i++
			}
			continue
		}
		break
	}
	return strings.TrimSpace(stmt[i:])
}

func isCommentOnly(stmt string) bool {
	return stripLeadingComments(stmt) == ""
}

var reCopyFromStdin = regexp.MustCompile(`(?is)^COPY\s+.+\s+FROM\s+stdin(?:\s+.*)?$`)

// copyStdinReader streams lines from br until a line matching `\.` (end-of-data marker) or EOF.
type copyStdinReader struct {
	br  *bufio.Reader
	buf []byte
	eof bool
}

func (c *copyStdinReader) Read(p []byte) (int, error) {
	for len(c.buf) == 0 {
		if c.eof {
			return 0, io.EOF
		}
		line, err := c.br.ReadBytes('\n')
		trimmed := strings.TrimRight(string(line), "\r\n")
		if trimmed == `\.` {
			c.eof = true
			return 0, io.EOF
		}
		if len(line) > 0 {
			c.buf = line
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				c.eof = true
				if len(c.buf) == 0 {
					return 0, io.EOF
				}
				break
			}
			return 0, err
		}
	}
	n := copy(p, c.buf)
	c.buf = c.buf[n:]
	return n, nil
}

func (c *copyStdinReader) drain() error {
	var scratch [4096]byte
	for !c.eof {
		if _, err := c.Read(scratch[:]); err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		}
	}
	return nil
}

// readPGImportStream streams PostgreSQL SQL statements and inline `COPY ... FROM stdin;` blocks
// from r without buffering the entire dump in memory.
func readPGImportStream(
	r io.Reader,
	onStmt func(stmt string) error,
	onCopy func(copySQL string, data io.Reader) error,
) error {
	br := bufio.NewReaderSize(r, 64*1024)
	var buf bytes.Buffer

	inSingle := false
	singleEscape := false
	inDouble := false
	inLineComment := false
	blockCommentDepth := 0
	dollarTag := ""

	flush := func() error {
		stmt := stripLeadingComments(buf.String())
		buf.Reset()
		if stmt == "" {
			return nil
		}
		if reCopyFromStdin.MatchString(stmt) && onCopy != nil {
			cr := &copyStdinReader{br: br}
			if err := onCopy(stmt, cr); err != nil {
				_ = cr.drain()
				return err
			}
			return cr.drain()
		}
		return onStmt(stmt)
	}

	for {
		line, err := br.ReadString('\n')
		if len(line) > 0 {
			if !inSingle && !inDouble && blockCommentDepth == 0 && !inLineComment && dollarTag == "" && (buf.Len() == 0 || isCommentOnly(buf.String())) {
				trimmed := strings.TrimSpace(line)
				// Skip psql meta-commands (e.g. \restrict, \unrestrict, \connect) if present in pg_dump files.
				if strings.HasPrefix(trimmed, `\`) {
					buf.Reset()
					if err != nil {
						break
					}
					continue
				}
			}

			n := len(line)
			for i := 0; i < n; {
				ch := line[i]

				if inLineComment {
					buf.WriteByte(ch)
					i++
					if ch == '\n' {
						inLineComment = false
					}
					continue
				}

				if blockCommentDepth > 0 {
					if ch == '/' && i+1 < n && line[i+1] == '*' {
						buf.WriteString("/*")
						i += 2
						blockCommentDepth++
						continue
					}
					if ch == '*' && i+1 < n && line[i+1] == '/' {
						buf.WriteString("*/")
						i += 2
						blockCommentDepth--
						continue
					}
					buf.WriteByte(ch)
					i++
					continue
				}

				if dollarTag != "" {
					if strings.HasPrefix(line[i:], dollarTag) {
						buf.WriteString(dollarTag)
						i += len(dollarTag)
						dollarTag = ""
						continue
					}
					buf.WriteByte(ch)
					i++
					continue
				}

				if inSingle {
					buf.WriteByte(ch)
					i++
					if singleEscape && ch == '\\' && i < n {
						buf.WriteByte(line[i])
						i++
						continue
					}
					if ch == '\'' {
						if i < n && line[i] == '\'' {
							buf.WriteByte(line[i])
							i++
							continue
						}
						inSingle = false
						singleEscape = false
					}
					continue
				}

				if inDouble {
					buf.WriteByte(ch)
					i++
					if ch == '"' {
						if i < n && line[i] == '"' {
							buf.WriteByte(line[i])
							i++
							continue
						}
						inDouble = false
					}
					continue
				}

				if ch == '-' && i+1 < n && line[i+1] == '-' {
					buf.WriteString(line[i:])
					inLineComment = !strings.HasSuffix(line, "\n")
					break
				}

				if ch == '/' && i+1 < n && line[i+1] == '*' {
					buf.WriteString("/*")
					i += 2
					blockCommentDepth = 1
					continue
				}

				if (ch == 'E' || ch == 'e') && i+1 < n && line[i+1] == '\'' &&
					(i == 0 || !isIdentPart(line[i-1])) {
					inSingle = true
					singleEscape = true
					buf.WriteByte(ch)
					buf.WriteByte('\'')
					i += 2
					continue
				}

				if ch == '\'' {
					inSingle = true
					singleEscape = false
					buf.WriteByte(ch)
					i++
					continue
				}

				if ch == '"' {
					inDouble = true
					buf.WriteByte(ch)
					i++
					continue
				}

				if ch == '$' {
					if tag, ok := matchDollarTag(line[i:]); ok {
						dollarTag = tag
						buf.WriteString(tag)
						i += len(tag)
						continue
					}
				}

				if ch == ';' {
					if flushErr := flush(); flushErr != nil {
						return flushErr
					}
					i++
					// If we just ran COPY FROM stdin, consume trailing whitespace/newline on the same line after `;`
					if i < n && strings.TrimSpace(line[i:]) == "" {
						break
					}
					continue
				}

				buf.WriteByte(ch)
				i++
			}
		}

		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return err
		}
	}

	return flush()
}
