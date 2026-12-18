package sqlite

import (
	"bufio"
	"fmt"
	"io"
	"strings"
	"unicode"
	"unicode/utf8"

	"bayan/internal/db"
)

const maxImportStatementBytes = 64 * 1024 * 1024 // 64 MiB per statement guard

// SplitStatements splits a SQLite SQL script into individual statements while respecting
// comments, string/identifier literals, and CREATE TRIGGER ... BEGIN ... END blocks.
func SplitStatements(sqlText string) []string {
	var out []string
	_ = readSQLiteImportStream(strings.NewReader(sqlText), func(stmt string) error {
		out = append(out, stmt)
		return nil
	})
	return out
}

func readBoundedLine(br *bufio.Reader, maxBytes int) (string, error) {
	frag, err := br.ReadSlice('\n')
	if err != bufio.ErrBufferFull {
		return string(frag), err
	}
	var b strings.Builder
	b.Write(frag)
	for err == bufio.ErrBufferFull {
		if b.Len() > maxBytes {
			return "", fmt.Errorf("%w: SQL statement line exceeds %d bytes", db.ErrInvalidInput, maxBytes)
		}
		frag, err = br.ReadSlice('\n')
		b.Write(frag)
	}
	return b.String(), err
}

func readSQLiteImportStream(r io.Reader, onStmt func(string) error) error {
	br := bufio.NewReaderSize(r, 64*1024)
	var buf strings.Builder

	inLineComment := false
	inBlockComment := false
	inSingle := false
	inDouble := false
	inBacktick := false
	inBracket := false

	// Trigger BEGIN ... END tracking.
	stmtLeadChecked := false
	isCreateTrigger := false
	inTriggerBody := false
	caseDepth := 0

	resetTriggerState := func() {
		stmtLeadChecked = false
		isCreateTrigger = false
		inTriggerBody = false
		caseDepth = 0
	}

	flush := func() error {
		stmt := strings.TrimSpace(buf.String())
		buf.Reset()
		resetTriggerState()
		if !hasSQLContent(stmt) {
			return nil
		}
		return onStmt(stmt)
	}

	var wordBuf strings.Builder
	var headerWords []string

	flushWord := func() {
		if wordBuf.Len() == 0 {
			return
		}
		word := strings.ToUpper(wordBuf.String())
		wordBuf.Reset()

		if !stmtLeadChecked {
			headerWords = append(headerWords, word)
			if len(headerWords) >= 2 {
				switch {
				case headerWords[0] == "CREATE" && headerWords[1] == "TRIGGER":
					isCreateTrigger = true
					stmtLeadChecked = true
				case headerWords[0] == "CREATE" && (headerWords[1] == "TEMP" || headerWords[1] == "TEMPORARY"):
					if len(headerWords) >= 3 {
						isCreateTrigger = headerWords[2] == "TRIGGER"
						stmtLeadChecked = true
					}
				default:
					stmtLeadChecked = true
				}
			} else if word != "CREATE" {
				stmtLeadChecked = true
			}
		}

		if !isCreateTrigger {
			return
		}

		if !inTriggerBody {
			if word == "BEGIN" {
				inTriggerBody = true
			}
			return
		}

		switch word {
		case "CASE":
			caseDepth++
		case "END":
			if caseDepth > 0 {
				caseDepth--
			} else {
				inTriggerBody = false
			}
		}
	}

	for {
		line, err := readBoundedLine(br, maxImportStatementBytes)
		if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
			if len(line) == 0 {
				return err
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

			if inBlockComment {
				buf.WriteByte(ch)
				if ch == '*' && i+1 < n && line[i+1] == '/' {
					buf.WriteByte('/')
					i += 2
					inBlockComment = false
					continue
				}
				i++
				continue
			}

			if inSingle {
				buf.WriteByte(ch)
				if ch == '\'' {
					if i+1 < n && line[i+1] == '\'' {
						buf.WriteByte('\'')
						i += 2
						continue
					}
					inSingle = false
				}
				i++
				continue
			}

			if inDouble {
				buf.WriteByte(ch)
				if ch == '"' {
					if i+1 < n && line[i+1] == '"' {
						buf.WriteByte('"')
						i += 2
						continue
					}
					inDouble = false
				}
				i++
				continue
			}

			if inBacktick {
				buf.WriteByte(ch)
				if ch == '`' {
					if i+1 < n && line[i+1] == '`' {
						buf.WriteByte('`')
						i += 2
						continue
					}
					inBacktick = false
				}
				i++
				continue
			}

			if inBracket {
				buf.WriteByte(ch)
				if ch == ']' {
					inBracket = false
				}
				i++
				continue
			}

			if ch == '-' && i+1 < n && line[i+1] == '-' {
				flushWord()
				buf.WriteString("--")
				inLineComment = true
				i += 2
				continue
			}

			if ch == '/' && i+1 < n && line[i+1] == '*' {
				flushWord()
				buf.WriteString("/*")
				inBlockComment = true
				i += 2
				continue
			}

			switch ch {
			case '\'':
				flushWord()
				buf.WriteByte(ch)
				inSingle = true
				i++
				continue
			case '"':
				flushWord()
				buf.WriteByte(ch)
				inDouble = true
				i++
				continue
			case '`':
				flushWord()
				buf.WriteByte(ch)
				inBacktick = true
				i++
				continue
			case '[':
				flushWord()
				buf.WriteByte(ch)
				inBracket = true
				i++
				continue
			}

			if isWordByte(ch) {
				wordBuf.WriteByte(ch)
				buf.WriteByte(ch)
				i++
				continue
			}

			flushWord()

			if ch == ';' && !inTriggerBody {
				headerWords = headerWords[:0]
				if fErr := flush(); fErr != nil {
					return fErr
				}
				i++
				continue
			}

			buf.WriteByte(ch)
			i++
		}

		if buf.Len() > maxImportStatementBytes {
			return fmt.Errorf("%w: SQL statement exceeds %d bytes", db.ErrInvalidInput, maxImportStatementBytes)
		}

		if err != nil {
			if err == io.EOF {
				break
			}
			return err
		}
	}

	flushWord()
	if hasSQLContent(buf.String()) {
		if fErr := flush(); fErr != nil {
			return fErr
		}
	}
	return nil
}

func isWordByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

func hasSQLContent(s string) bool {
	return strings.TrimSpace(stripLeadingComments(s)) != ""
}

func stripLeadingComments(s string) string {
	idx := skipSpaceAndComments(s, 0)
	if idx >= len(s) {
		return ""
	}
	return s[idx:]
}

// skipSpaceAndComments advances pos past whitespace, `-- ...` line comments, and `/* ... */` block comments.
func skipSpaceAndComments(s string, pos int) int {
	n := len(s)
	for pos < n {
		r, w := utf8.DecodeRuneInString(s[pos:])
		if unicode.IsSpace(r) {
			pos += w
			continue
		}
		if s[pos] == '-' && pos+1 < n && s[pos+1] == '-' {
			pos += 2
			for pos < n && s[pos] != '\n' {
				pos++
			}
			continue
		}
		if s[pos] == '/' && pos+1 < n && s[pos+1] == '*' {
			end := strings.Index(s[pos+2:], "*/")
			if end < 0 {
				return n
			}
			pos = pos + 2 + end + 2
			continue
		}
		break
	}
	return pos
}

// skipQuotedToken advances past a `'...'`, `"..."`, `` `...` ``, or `[...]` token starting at pos.
func skipQuotedToken(s string, pos int) (int, bool) {
	n := len(s)
	if pos >= n {
		return pos, false
	}
	switch s[pos] {
	case '\'', '"', '`':
		q := s[pos]
		i := pos + 1
		for i < n {
			if s[i] == q {
				if i+1 < n && s[i+1] == q {
					i += 2
					continue
				}
				return i + 1, true
			}
			i++
		}
		return n, true
	case '[':
		i := pos + 1
		for i < n {
			if s[i] == ']' {
				return i + 1, true
			}
			i++
		}
		return n, true
	default:
		return pos, false
	}
}

// readSQLiteIdentToken skips leading whitespace/comments and reads an unquoted or quoted SQLite identifier.
func readSQLiteIdentToken(s string, pos int) (string, int, bool) {
	pos = skipSpaceAndComments(s, pos)
	n := len(s)
	if pos >= n {
		return "", pos, false
	}
	switch s[pos] {
	case '"', '`':
		q := s[pos]
		end, _ := skipQuotedToken(s, pos)
		if end <= pos+1 || s[end-1] != q {
			return "", pos, false
		}
		inner := s[pos+1 : end-1]
		return strings.ReplaceAll(inner, string([]byte{q, q}), string(q)), end, true
	case '[':
		end, _ := skipQuotedToken(s, pos)
		if end <= pos+1 || s[end-1] != ']' {
			return "", pos, false
		}
		return s[pos+1 : end-1], end, true
	default:
		if !isWordByte(s[pos]) {
			return "", pos, false
		}
		start := pos
		for pos < n && isWordByte(s[pos]) {
			pos++
		}
		return s[start:pos], pos, true
	}
}

// stripSQLiteQuotesAndComments replaces string literals, quoted identifiers, and comments with spaces
// so keyword matching inspects only unquoted SQL structure.
func stripSQLiteQuotesAndComments(sqlText string) string {
	var b strings.Builder
	b.Grow(len(sqlText))
	n := len(sqlText)
	for i := 0; i < n; {
		if sqlText[i] == '-' && i+1 < n && sqlText[i+1] == '-' {
			b.WriteByte(' ')
			i += 2
			for i < n && sqlText[i] != '\n' {
				i++
			}
			continue
		}
		if sqlText[i] == '/' && i+1 < n && sqlText[i+1] == '*' {
			b.WriteByte(' ')
			end := strings.Index(sqlText[i+2:], "*/")
			if end < 0 {
				break
			}
			i = i + 2 + end + 2
			continue
		}
		if next, ok := skipQuotedToken(sqlText, i); ok {
			b.WriteByte(' ')
			i = next
			continue
		}
		b.WriteByte(sqlText[i])
		i++
	}
	return b.String()
}
