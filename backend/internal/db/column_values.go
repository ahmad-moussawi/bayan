package db

import (
	"fmt"
	"strings"
)

const (
	defaultColumnValuesLimit = 100
	maxColumnValuesLimit     = 500
)

var preferredDisplayColumnNames = []string{
	"name",
	"full_name",
	"fullname",
	"display_name",
	"displayname",
	"title",
	"label",
	"username",
	"user_name",
	"email",
	"account_name",
	"company_name",
	"code",
	"slug",
	"description",
}

var preferredDisplayColumnSuffixes = []string{
	"_name",
	"_title",
	"_label",
	"_email",
	"_code",
	"_slug",
}

var secretColumnTokens = []string{
	"password",
	"password_hash",
	"secret",
	"token",
	"salt",
	"hash",
}

var textLikeColumnTokens = []string{
	"char",
	"varchar",
	"text",
	"citext",
	"enum",
	"string",
	"clob",
	"nvarchar",
}

// IsBinaryColumnType reports whether a column type represents binary/blob data.
func IsBinaryColumnType(colType string) bool {
	upper := strings.ToUpper(strings.TrimSpace(colType))
	return strings.Contains(upper, "BLOB") ||
		strings.Contains(upper, "BINARY") ||
		strings.Contains(upper, "BYTEA") ||
		strings.Contains(upper, "GEOMETRY") ||
		upper == "BIT"
}

// NormalizeColumnValuesLimit clamps the distinct-values limit to sensible bounds.
func NormalizeColumnValuesLimit(limit int) int {
	if limit <= 0 {
		return defaultColumnValuesLimit
	}
	if limit > maxColumnValuesLimit {
		return maxColumnValuesLimit
	}
	return limit
}

// FilterExcludingColumn returns all filters except those targeting column.
func FilterExcludingColumn(filters []RowFilter, column string) []RowFilter {
	if len(filters) == 0 {
		return nil
	}
	out := make([]RowFilter, 0, len(filters))
	for _, f := range filters {
		if f.Column == column {
			continue
		}
		out = append(out, f)
	}
	return out
}

// FindForeignKeyForColumn returns the first foreign key constraint on column, or nil.
func FindForeignKeyForColumn(schema *TableSchema, column string) *ForeignKeyInfo {
	if schema == nil {
		return nil
	}
	for i := range schema.ForeignKeys {
		if schema.ForeignKeys[i].Column == column {
			fk := schema.ForeignKeys[i]
			return &fk
		}
	}
	return nil
}

// SplitQualifiedTable splits a possibly schema/db-qualified table name on the first dot.
func SplitQualifiedTable(refTable, defaultNamespace string) (namespace, table string) {
	trimmed := strings.TrimSpace(refTable)
	if idx := strings.IndexByte(trimmed, '.'); idx >= 0 {
		return strings.TrimSpace(trimmed[:idx]), strings.TrimSpace(trimmed[idx+1:])
	}
	return strings.TrimSpace(defaultNamespace), trimmed
}

func isTextLikeColumnType(colType string) bool {
	lower := strings.ToLower(strings.TrimSpace(colType))
	for _, tok := range textLikeColumnTokens {
		if strings.Contains(lower, tok) {
			return true
		}
	}
	return false
}

func looksLikeSecretColumn(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	for _, tok := range secretColumnTokens {
		if lower == tok || strings.Contains(lower, tok) {
			return true
		}
	}
	return false
}

// ChooseDefaultDisplayColumn picks the best human-readable display column from refSchema
// and returns all non-binary column names in original order.
func ChooseDefaultDisplayColumn(refSchema *TableSchema, referencedCol string) (displayCol string, allCols []string) {
	if refSchema == nil {
		return "", nil
	}
	allCols = make([]string, 0, len(refSchema.Columns))
	nonRef := make([]ColumnInfo, 0, len(refSchema.Columns))
	for _, c := range refSchema.Columns {
		if IsBinaryColumnType(c.Type) {
			continue
		}
		allCols = append(allCols, c.Name)
		if !strings.EqualFold(c.Name, referencedCol) {
			nonRef = append(nonRef, c)
		}
	}

	// 1. Exact priority name match.
	for _, target := range preferredDisplayColumnNames {
		for _, c := range nonRef {
			if strings.EqualFold(c.Name, target) {
				return c.Name, allCols
			}
		}
	}

	// 2. Priority suffix match (prefer text-like column types first).
	for _, pass := range []bool{true, false} {
		for _, suffix := range preferredDisplayColumnSuffixes {
			for _, c := range nonRef {
				if pass && !isTextLikeColumnType(c.Type) {
					continue
				}
				if strings.HasSuffix(strings.ToLower(c.Name), suffix) {
					return c.Name, allCols
				}
			}
		}
	}

	// 3. First non-secret text-like column.
	for _, c := range nonRef {
		if isTextLikeColumnType(c.Type) && !looksLikeSecretColumn(c.Name) {
			return c.Name, allCols
		}
	}

	// 4. Fallback to first non-referenced non-binary column, or referencedCol itself.
	if len(nonRef) > 0 {
		return nonRef[0].Name, allCols
	}
	for _, name := range allCols {
		if strings.EqualFold(name, referencedCol) {
			return name, allCols
		}
	}
	if len(allCols) > 0 {
		return allCols[0], allCols
	}
	return "", allCols
}

// ValidateDisplayColumn validates a requested display column against refSchema's non-binary
// columns, or selects the default display column when requested is empty.
func ValidateDisplayColumn(refSchema *TableSchema, requested, referencedCol string) (displayCol string, columns []string, err error) {
	defCol, allCols := ChooseDefaultDisplayColumn(refSchema, referencedCol)
	req := strings.TrimSpace(requested)
	if req == "" {
		return defCol, allCols, nil
	}
	for _, name := range allCols {
		if name == req {
			return req, allCols, nil
		}
	}
	return "", allCols, fmt.Errorf("%w: invalid display column %q", ErrInvalidInput, req)
}

// DedupeStrings returns unique strings from vals preserving order, capped at max items.
func DedupeStrings(vals []string, max int) []string {
	if len(vals) == 0 || max <= 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(vals))
	out := make([]string, 0, min(len(vals), max))
	for _, v := range vals {
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
		if len(out) >= max {
			break
		}
	}
	return out
}
