package sqlite

import (
	"bufio"
	"io"
	"strings"
	"unicode"
)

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
		if stmt == "" {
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
		line, err := br.ReadString('\n')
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
	for {
		s = strings.TrimLeftFunc(s, unicode.IsSpace)
		switch {
		case strings.HasPrefix(s, "--"):
			idx := strings.IndexByte(s, '\n')
			if idx == -1 {
				return ""
			}
			s = s[idx+1:]
		case strings.HasPrefix(s, "/*"):
			end := strings.Index(s[2:], "*/")
			if end == -1 {
				return ""
			}
			s = s[2+end+2:]
		default:
			return s
		}
	}
}
