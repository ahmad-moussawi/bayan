package mysql

import (
	"strings"
	"unicode"
)

// SplitStatements splits a MySQL/MariaDB SQL script into individual statements.
// It respects single/double/backtick quotes, escape sequences, --/# line comments,
// /* ... */ block comments (preserving /*! ... */ conditional comments), and
// DELIMITER directives.
func SplitStatements(sqlText string) []string {
	delimiter := ";"
	var statements []string
	var buf strings.Builder

	n := len(sqlText)
	i := 0
	atLineStart := true

	flush := func() {
		stmt := strings.TrimSpace(buf.String())
		if stmt != "" {
			statements = append(statements, stmt)
		}
		buf.Reset()
	}

	for i < n {
		// Handle DELIMITER directive at the start of a line when no non-whitespace SQL precedes it.
		if atLineStart && strings.TrimSpace(buf.String()) == "" {
			j := i
			for j < n && (sqlText[j] == ' ' || sqlText[j] == '\t') {
				j++
			}
			if j+9 <= n && strings.EqualFold(sqlText[j:j+9], "DELIMITER") &&
				(j+9 == n || unicode.IsSpace(rune(sqlText[j+9]))) {
				k := j + 9
				for k < n && (sqlText[k] == ' ' || sqlText[k] == '\t') {
					k++
				}
				endLine := k
				for endLine < n && sqlText[endLine] != '\n' && sqlText[endLine] != '\r' {
					endLine++
				}
				newDelim := strings.TrimSpace(sqlText[k:endLine])
				if newDelim != "" {
					delimiter = newDelim
				}
				buf.Reset()
				i = endLine
				if i < n && sqlText[i] == '\r' {
					i++
				}
				if i < n && sqlText[i] == '\n' {
					i++
				}
				atLineStart = true
				continue
			}
		}

		// Check custom/standard delimiter outside quotes/comments.
		if delimiter != "" && strings.HasPrefix(sqlText[i:], delimiter) {
			flush()
			i += len(delimiter)
			atLineStart = false
			continue
		}

		ch := sqlText[i]

		// Line comment: -- followed by whitespace/control or EOF, or #
		if ch == '#' || (ch == '-' && i+1 < n && sqlText[i+1] == '-' && (i+2 == n || unicode.IsSpace(rune(sqlText[i+2])))) {
			start := i
			for i < n && sqlText[i] != '\n' {
				i++
			}
			buf.WriteString(sqlText[start:i])
			if i < n && sqlText[i] == '\n' {
				buf.WriteByte('\n')
				i++
				atLineStart = true
			}
			continue
		}

		// Block comment /* ... */
		if ch == '/' && i+1 < n && sqlText[i+1] == '*' {
			end := strings.Index(sqlText[i+2:], "*/")
			if end == -1 {
				buf.WriteString(sqlText[i:])
				break
			}
			chunk := sqlText[i : i+2+end+2]
			buf.WriteString(chunk)
			i += len(chunk)
			atLineStart = strings.HasSuffix(chunk, "\n")
			continue
		}

		// Quoted strings ('...', "...") and backtick identifiers (`...`)
		if ch == '\'' || ch == '"' || ch == '`' {
			quote := ch
			buf.WriteByte(quote)
			i++
			for i < n {
				c := sqlText[i]
				buf.WriteByte(c)
				i++
				if quote != '`' && c == '\\' && i < n {
					buf.WriteByte(sqlText[i])
					i++
					continue
				}
				if c == quote {
					// Doubled quote escape ('' or "" or ``)
					if i < n && sqlText[i] == quote {
						buf.WriteByte(sqlText[i])
						i++
						continue
					}
					break
				}
			}
			atLineStart = false
			continue
		}

		buf.WriteByte(ch)
		atLineStart = ch == '\n'
		i++
	}

	flush()
	return statements
}
