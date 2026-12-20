package db

import (
	"strings"
	"unicode"
)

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
