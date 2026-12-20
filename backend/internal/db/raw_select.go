package db

import (
	"regexp"
	"strings"
	"unicode"
)

var aggregateFnRE = regexp.MustCompile(`(?i)\b(?:COUNT|SUM|AVG|MIN|MAX|GROUP_CONCAT|STRING_AGG|ARRAY_AGG|JSON_ARRAYAGG|JSON_OBJECTAGG|JSON_GROUP_ARRAY|JSON_GROUP_OBJECT|TOTAL|STDDEV|STDDEV_POP|STDDEV_SAMP|VARIANCE|VAR_POP|VAR_SAMP|BOOL_AND|BOOL_OR|EVERY|BIT_AND|BIT_OR|BIT_XOR)\s*\(`)

// HasTopLevelDistinct reports whether selectExpr begins with a DISTINCT keyword
// (case-insensitive, followed by whitespace or '(').
func HasTopLevelDistinct(selectExpr string) bool {
	s := strings.TrimSpace(selectExpr)
	if len(s) < 8 || !strings.EqualFold(s[:8], "DISTINCT") {
		return false
	}
	if len(s) == 8 {
		return false
	}
	next := rune(s[8])
	return unicode.IsSpace(next) || next == '('
}

// HasTopLevelAggregate reports whether selectExpr contains an unquoted SQL
// aggregate function call (ignoring quoted literals, identifiers, and comments).
func HasTopLevelAggregate(selectExpr string) bool {
	if strings.TrimSpace(selectExpr) == "" {
		return false
	}
	return aggregateFnRE.MatchString(stripQuotedAndComments(selectExpr))
}

func stripQuotedAndComments(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); {
		ch := s[i]
		if ch == '-' && i+1 < len(s) && s[i+1] == '-' {
			i += 2
			for i < len(s) && s[i] != '\n' {
				i++
			}
			b.WriteByte(' ')
			continue
		}
		if ch == '/' && i+1 < len(s) && s[i+1] == '*' {
			i += 2
			for i+1 < len(s) && !(s[i] == '*' && s[i+1] == '/') {
				i++
			}
			if i+1 < len(s) {
				i += 2
			}
			b.WriteByte(' ')
			continue
		}
		if ch == '\'' || ch == '"' || ch == '`' {
			quote := ch
			i++
			for i < len(s) {
				if s[i] == '\\' && quote != '`' && i+1 < len(s) {
					i += 2
					continue
				}
				if s[i] == quote {
					if i+1 < len(s) && s[i+1] == quote {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			b.WriteByte(' ')
			continue
		}
		if ch == '[' {
			i++
			for i < len(s) {
				if s[i] == ']' {
					if i+1 < len(s) && s[i+1] == ']' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			b.WriteByte(' ')
			continue
		}
		b.WriteByte(ch)
		i++
	}
	return b.String()
}

func skipWSAndComments(s string, pos int) int {
	for pos < len(s) {
		ch := s[pos]
		if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' {
			pos++
			continue
		}
		if ch == '-' && pos+1 < len(s) && s[pos+1] == '-' {
			pos += 2
			for pos < len(s) && s[pos] != '\n' {
				pos++
			}
			continue
		}
		if ch == '/' && pos+1 < len(s) && s[pos+1] == '*' {
			pos += 2
			for pos+1 < len(s) && !(s[pos] == '*' && s[pos+1] == '/') {
				pos++
			}
			if pos+1 < len(s) {
				pos += 2
			}
			continue
		}
		break
	}
	return pos
}

func matchKeyword(s string, pos int, kw string) (int, bool) {
	pos = skipWSAndComments(s, pos)
	if pos+len(kw) > len(s) || !strings.EqualFold(s[pos:pos+len(kw)], kw) {
		return pos, false
	}
	end := pos + len(kw)
	if end < len(s) && isIdentContinue(s[end]) {
		return pos, false
	}
	return end, true
}

func stripLeadingSelectModifiers(raw string) (string, bool) {
	pos := skipWSAndComments(raw, 0)
	if end, ok := matchKeyword(raw, pos, "SELECT"); ok {
		pos = skipWSAndComments(raw, end)
	}
	if _, ok := matchKeyword(raw, pos, "DISTINCT"); ok {
		return "", false
	}
	if end, ok := matchKeyword(raw, pos, "ALL"); ok {
		pos = skipWSAndComments(raw, end)
	}
	return strings.TrimSpace(raw[pos:]), true
}

func splitTopLevelCommas(s string) []string {
	var parts []string
	start := 0
	depth := 0
	for i := 0; i < len(s); {
		ch := s[i]
		if ch == '-' && i+1 < len(s) && s[i+1] == '-' {
			i += 2
			for i < len(s) && s[i] != '\n' {
				i++
			}
			continue
		}
		if ch == '/' && i+1 < len(s) && s[i+1] == '*' {
			i += 2
			for i+1 < len(s) && !(s[i] == '*' && s[i+1] == '/') {
				i++
			}
			if i+1 < len(s) {
				i += 2
			}
			continue
		}
		if ch == '\'' || ch == '"' || ch == '`' {
			quote := ch
			i++
			for i < len(s) {
				if s[i] == '\\' && quote != '`' && i+1 < len(s) {
					i += 2
					continue
				}
				if s[i] == quote {
					if i+1 < len(s) && s[i+1] == quote {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if ch == '[' {
			i++
			for i < len(s) {
				if s[i] == ']' {
					if i+1 < len(s) && s[i+1] == ']' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			continue
		}
		if ch == '(' {
			depth++
			i++
			continue
		}
		if ch == ')' {
			if depth > 0 {
				depth--
			}
			i++
			continue
		}
		if ch == ',' && depth == 0 {
			parts = append(parts, s[start:i])
			start = i + 1
		}
		i++
	}
	parts = append(parts, s[start:])
	return parts
}

func isIdentStart(ch byte) bool {
	return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch == '_'
}

func isIdentContinue(ch byte) bool {
	return isIdentStart(ch) || (ch >= '0' && ch <= '9') || ch == '$'
}

func parseIdentifierToken(s string, pos int) (name string, endPos int, ok bool) {
	pos = skipWSAndComments(s, pos)
	if pos >= len(s) {
		return "", pos, false
	}
	ch := s[pos]
	if ch == '`' || ch == '"' {
		quote := ch
		i := pos + 1
		var b strings.Builder
		for i < len(s) {
			if s[i] == quote {
				if i+1 < len(s) && s[i+1] == quote {
					b.WriteByte(quote)
					i += 2
					continue
				}
				return b.String(), i + 1, true
			}
			b.WriteByte(s[i])
			i++
		}
		return "", pos, false
	}
	if ch == '[' {
		i := pos + 1
		var b strings.Builder
		for i < len(s) {
			if s[i] == ']' {
				if i+1 < len(s) && s[i+1] == ']' {
					b.WriteByte(']')
					i += 2
					continue
				}
				return b.String(), i + 1, true
			}
			b.WriteByte(s[i])
			i++
		}
		return "", pos, false
	}
	if !isIdentStart(ch) {
		return "", pos, false
	}
	i := pos + 1
	for i < len(s) && isIdentContinue(s[i]) {
		i++
	}
	return s[pos:i], i, true
}

func parsePlainColumnItem(
	item string,
	schema *TableSchema,
	schemaCols map[string]string,
) (isWildcard bool, colName string, ok bool) {
	pos := skipWSAndComments(item, 0)
	if pos >= len(item) {
		return false, "", false
	}
	if item[pos] == '*' {
		pos = skipWSAndComments(item, pos+1)
		if pos == len(item) {
			return true, "", true
		}
		return false, "", false
	}

	var segments []string
	for {
		tok, end, tokOK := parseIdentifierToken(item, pos)
		if !tokOK {
			return false, "", false
		}
		segments = append(segments, tok)
		pos = skipWSAndComments(item, end)
		if pos < len(item) && item[pos] == '.' {
			pos = skipWSAndComments(item, pos+1)
			if pos < len(item) && item[pos] == '*' {
				pos = skipWSAndComments(item, pos+1)
				if pos != len(item) {
					return false, "", false
				}
				if len(segments) == 1 && strings.EqualFold(segments[0], schema.Name) {
					return true, "", true
				}
				if len(segments) == 2 && strings.EqualFold(segments[1], schema.Name) {
					return true, "", true
				}
				return false, "", false
			}
			if len(segments) >= 3 {
				return false, "", false
			}
			continue
		}
		break
	}

	var rawCol string
	switch len(segments) {
	case 1:
		rawCol = segments[0]
	case 2:
		if !strings.EqualFold(segments[0], schema.Name) {
			return false, "", false
		}
		rawCol = segments[1]
	case 3:
		if !strings.EqualFold(segments[1], schema.Name) {
			return false, "", false
		}
		rawCol = segments[2]
	default:
		return false, "", false
	}

	canonicalCol, exists := schemaCols[strings.ToLower(rawCol)]
	if !exists {
		return false, "", false
	}

	if pos == len(item) {
		return false, canonicalCol, true
	}

	if afterAs, hasAs := matchKeyword(item, pos, "AS"); hasAs {
		pos = skipWSAndComments(item, afterAs)
	}
	alias, end, aliasOK := parseIdentifierToken(item, pos)
	if !aliasOK {
		return false, "", false
	}
	pos = skipWSAndComments(item, end)
	if pos != len(item) {
		return false, "", false
	}
	if !strings.EqualFold(alias, canonicalCol) {
		return false, "", false
	}
	return false, canonicalCol, true
}

// AnalyzeRawSelectEditability determines whether a custom SELECT projection can
// be edited inline. Editing is permitted only when the query has no DISTINCT or
// aggregate function, has a non-empty table primary key, and directly selects
// every primary key column without computation, renaming, or duplication.
// Non-direct output columns (expressions, aliases, duplicates) are marked ReadOnly.
func AnalyzeRawSelectEditability(
	rawSelect string,
	schema *TableSchema,
	cols []ResultColumn,
	tablePK []string,
) ([]string, []ResultColumn) {
	outCols := make([]ResultColumn, len(cols))
	copy(outCols, cols)

	allReadOnly := func() ([]string, []ResultColumn) {
		for i := range outCols {
			outCols[i].ReadOnly = true
		}
		return nil, outCols
	}

	if schema == nil || len(tablePK) == 0 || len(outCols) == 0 {
		return allReadOnly()
	}
	if strings.TrimSpace(rawSelect) == "" || HasTopLevelAggregate(rawSelect) {
		return allReadOnly()
	}

	body, ok := stripLeadingSelectModifiers(rawSelect)
	if !ok || body == "" {
		return allReadOnly()
	}

	items := splitTopLevelCommas(body)
	if len(items) == 0 {
		return allReadOnly()
	}

	schemaCols := make(map[string]string, len(schema.Columns))
	for _, c := range schema.Columns {
		schemaCols[strings.ToLower(c.Name)] = c.Name
	}

	type projectedCol struct {
		direct  bool
		colName string
	}
	expected := make([]projectedCol, 0, len(outCols))
	for _, rawItem := range items {
		item := strings.TrimSpace(rawItem)
		if item == "" {
			return allReadOnly()
		}
		isWild, colName, plain := parsePlainColumnItem(item, schema, schemaCols)
		if !plain {
			expected = append(expected, projectedCol{direct: false})
			continue
		}
		if isWild {
			for _, sc := range schema.Columns {
				expected = append(expected, projectedCol{direct: true, colName: sc.Name})
			}
		} else {
			expected = append(expected, projectedCol{direct: true, colName: colName})
		}
	}

	if len(expected) != len(outCols) {
		return allReadOnly()
	}

	nameCounts := make(map[string]int, len(outCols))
	for _, c := range outCols {
		nameCounts[strings.ToLower(c.Name)]++
	}

	editableCols := make(map[string]bool, len(outCols))
	for i := range outCols {
		lowerName := strings.ToLower(outCols[i].Name)
		isEditable := expected[i].direct &&
			strings.EqualFold(outCols[i].Name, expected[i].colName) &&
			nameCounts[lowerName] == 1
		outCols[i].ReadOnly = !isEditable
		if isEditable {
			editableCols[lowerName] = true
		}
	}

	for _, pk := range tablePK {
		if !editableCols[strings.ToLower(pk)] {
			return allReadOnly()
		}
	}

	pkCopy := make([]string, len(tablePK))
	copy(pkCopy, tablePK)
	return pkCopy, outCols
}
