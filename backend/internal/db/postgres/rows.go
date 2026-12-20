package postgres

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"math/big"
	"net/netip"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"bayan/internal/db"
)

const (
	defaultPageSize = 50
	maxPageSize     = 500
)

var allowedOperators = map[string]bool{
	"=":            true,
	"!=":           true,
	">":            true,
	">=":           true,
	"<":            true,
	"<=":           true,
	"LIKE":         true,
	"NOT LIKE":     true,
	"CONTAINS":     true,
	"NOT CONTAINS": true,
	"IS NULL":      true,
	"IS NOT NULL":  true,
}

var likeLiteralReplacer = strings.NewReplacer("!", "!!", "%", "!%", "_", "!_")

func schemaColumnSet(schema *db.TableSchema) map[string]bool {
	cols := make(map[string]bool, len(schema.Columns))
	for _, c := range schema.Columns {
		cols[c.Name] = true
	}
	return cols
}

func schemaColumnTypes(schema *db.TableSchema) map[string]string {
	types := make(map[string]string, len(schema.Columns))
	for _, c := range schema.Columns {
		types[c.Name] = strings.ToLower(strings.TrimSpace(c.Type))
	}
	return types
}

func primaryKeyColumns(schema *db.TableSchema) []string {
	for _, idx := range schema.Indexes {
		if idx.Primary && len(idx.Columns) > 0 {
			out := make([]string, len(idx.Columns))
			copy(out, idx.Columns)
			return out
		}
	}
	var pk []string
	for _, c := range schema.Columns {
		if strings.EqualFold(c.Key, "PRI") {
			pk = append(pk, c.Name)
		}
	}
	return pk
}

func buildSinglePredicate(quotedCol, op, value string, argIdx int) (string, any) {
	placeholder := "$" + strconv.Itoa(argIdx)
	switch op {
	case "CONTAINS":
		return "CAST(" + quotedCol + " AS TEXT) ILIKE " + placeholder + " ESCAPE '!'", "%" + likeLiteralReplacer.Replace(value) + "%"
	case "NOT CONTAINS":
		return "CAST(" + quotedCol + " AS TEXT) NOT ILIKE " + placeholder + " ESCAPE '!'", "%" + likeLiteralReplacer.Replace(value) + "%"
	case "LIKE", "NOT LIKE":
		return "CAST(" + quotedCol + " AS TEXT) " + op + " " + placeholder, value
	default:
		return quotedCol + " " + op + " " + placeholder, value
	}
}

func isRawWhereIdentChar(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '_'
}

func validateRawWhere(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if len(cleaned) >= 5 && strings.EqualFold(cleaned[:5], "WHERE") &&
		(len(cleaned) == 5 || unicode.IsSpace(rune(cleaned[5]))) {
		cleaned = strings.TrimSpace(cleaned[5:])
		if cleaned == "" {
			return "", fmt.Errorf("%w: WHERE clause is incomplete", db.ErrInvalidInput)
		}
	}

	var quote byte
	var singleEscape bool
	var dollarTag string
	depth := 0
	blockCommentDepth := 0
	n := len(cleaned)
	for i := 0; i < n; {
		ch := cleaned[i]
		if blockCommentDepth > 0 {
			return "", fmt.Errorf("%w: block comments are not allowed in WHERE clause", db.ErrInvalidInput)
		}
		if dollarTag != "" {
			if strings.HasPrefix(cleaned[i:], dollarTag) {
				i += len(dollarTag)
				dollarTag = ""
				continue
			}
			i++
			continue
		}
		if quote != 0 {
			if singleEscape && ch == '\\' && i+1 < n {
				i += 2
				continue
			}
			if ch == quote {
				if i+1 < n && cleaned[i+1] == quote {
					i += 2
					continue
				}
				quote = 0
				singleEscape = false
			}
			i++
			continue
		}

		if (ch == 'E' || ch == 'e') && i+1 < n && cleaned[i+1] == '\'' && (i == 0 || !isRawWhereIdentChar(cleaned[i-1])) {
			quote = '\''
			singleEscape = true
			i += 2
			continue
		}

		switch ch {
		case '\'', '"':
			quote = ch
			singleEscape = false
			i++
			continue
		case '$':
			if tag, ok := matchDollarTag(cleaned[i:]); ok {
				dollarTag = tag
				i += len(tag)
				continue
			}
			i++
			continue
		case '(':
			depth++
			i++
			continue
		case ')':
			depth--
			if depth < 0 {
				return "", fmt.Errorf("%w: unbalanced parentheses in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		case ';':
			return "", fmt.Errorf("%w: semicolons are not allowed in WHERE clause", db.ErrInvalidInput)
		case '-':
			if i+1 < n && cleaned[i+1] == '-' {
				return "", fmt.Errorf("%w: comments are not allowed in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '/':
			if i+1 < n && cleaned[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not allowed in WHERE clause", db.ErrInvalidInput)
			}
			i++
			continue
		}

		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
			qualified := i > 0 && cleaned[i-1] == '.'
			start := i
			for i < n && isRawWhereIdentChar(cleaned[i]) {
				i++
			}
			if !qualified {
				word := strings.ToUpper(cleaned[start:i])
				switch word {
				case "INTO":
					return "", fmt.Errorf("%w: %s is not allowed in WHERE clause", db.ErrInvalidInput, word)
				case "UNION", "INTERSECT", "EXCEPT", "ORDER", "GROUP", "HAVING", "LIMIT", "OFFSET", "FETCH", "FOR", "LOCK":
					if depth == 0 {
						return "", fmt.Errorf("%w: top-level %s clause is not allowed in WHERE clause", db.ErrInvalidInput, word)
					}
				}
			}
			continue
		}

		i++
	}

	if quote != 0 || dollarTag != "" {
		return "", fmt.Errorf("%w: unclosed quote in WHERE clause", db.ErrInvalidInput)
	}
	if depth != 0 {
		return "", fmt.Errorf("%w: unbalanced parentheses in WHERE clause", db.ErrInvalidInput)
	}
	return cleaned, nil
}

func validateRawSelect(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return "", nil
	}
	if strings.ContainsRune(cleaned, 0) {
		return "", fmt.Errorf("%w: SELECT clause contains invalid characters", db.ErrInvalidInput)
	}
	if len(cleaned) >= 6 && strings.EqualFold(cleaned[:6], "SELECT") &&
		(len(cleaned) == 6 || unicode.IsSpace(rune(cleaned[6]))) {
		cleaned = strings.TrimSpace(cleaned[6:])
		if cleaned == "" {
			return "", fmt.Errorf("%w: SELECT clause is incomplete", db.ErrInvalidInput)
		}
	}

	var quote byte
	var singleEscape bool
	var dollarTag string
	depth := 0
	n := len(cleaned)
	for i := 0; i < n; {
		ch := cleaned[i]
		if dollarTag != "" {
			if strings.HasPrefix(cleaned[i:], dollarTag) {
				i += len(dollarTag)
				dollarTag = ""
				continue
			}
			i++
			continue
		}
		if quote != 0 {
			if singleEscape && ch == '\\' && i+1 < n {
				i += 2
				continue
			}
			if ch == quote {
				if i+1 < n && cleaned[i+1] == quote {
					i += 2
					continue
				}
				quote = 0
				singleEscape = false
			}
			i++
			continue
		}

		if (ch == 'E' || ch == 'e') && i+1 < n && cleaned[i+1] == '\'' && (i == 0 || !isRawWhereIdentChar(cleaned[i-1])) {
			quote = '\''
			singleEscape = true
			i += 2
			continue
		}

		switch ch {
		case '\'', '"':
			quote = ch
			singleEscape = false
			i++
			continue
		case '$':
			if tag, ok := matchDollarTag(cleaned[i:]); ok {
				dollarTag = tag
				i += len(tag)
				continue
			}
			i++
			continue
		case '(':
			depth++
			i++
			continue
		case ')':
			depth--
			if depth < 0 {
				return "", fmt.Errorf("%w: unbalanced parentheses in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case ';':
			return "", fmt.Errorf("%w: semicolons are not allowed in SELECT clause", db.ErrInvalidInput)
		case '-':
			if i+1 < n && cleaned[i+1] == '-' {
				return "", fmt.Errorf("%w: comments are not allowed in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '/':
			if i+1 < n && cleaned[i+1] == '*' {
				return "", fmt.Errorf("%w: block comments are not allowed in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		case '*':
			if i+1 < n && cleaned[i+1] == '/' {
				return "", fmt.Errorf("%w: block comments are not allowed in SELECT clause", db.ErrInvalidInput)
			}
			i++
			continue
		}

		if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' {
			qualified := i > 0 && cleaned[i-1] == '.'
			start := i
			for i < n && isRawWhereIdentChar(cleaned[i]) {
				i++
			}
			if !qualified {
				word := strings.ToUpper(cleaned[start:i])
				switch word {
				case "INTO", "OUTFILE", "DUMPFILE":
					return "", fmt.Errorf("%w: %s is not allowed in SELECT clause", db.ErrInvalidInput, word)
				case "FROM", "WHERE", "UNION", "ORDER", "GROUP", "HAVING", "LIMIT", "OFFSET", "FOR", "LOCK", "JOIN", "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "TRUNCATE", "COPY", "CALL", "EXECUTE":
					if depth == 0 {
						return "", fmt.Errorf("%w: top-level %s clause is not allowed in SELECT clause", db.ErrInvalidInput, word)
					}
				}
			}
			continue
		}

		i++
	}

	if quote != 0 || dollarTag != "" {
		return "", fmt.Errorf("%w: unclosed quote in SELECT clause", db.ErrInvalidInput)
	}
	if depth != 0 {
		return "", fmt.Errorf("%w: unbalanced parentheses in SELECT clause", db.ErrInvalidInput)
	}
	return cleaned, nil
}

func buildWhereClause(schema *db.TableSchema, filters []db.RowFilter, rawWhere string) (string, []any, error) {
	cleanedRaw, err := validateRawWhere(rawWhere)
	if err != nil {
		return "", nil, err
	}
	if len(filters) == 0 && cleanedRaw == "" {
		return "", nil, nil
	}
	validCols := schemaColumnSet(schema)
	parts := make([]string, 0, len(filters)+1)
	args := make([]any, 0, len(filters))

	for _, f := range filters {
		if !validCols[f.Column] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, f.Column)
		}
		op := strings.ToUpper(strings.TrimSpace(f.Operator))
		if !allowedOperators[op] {
			return "", nil, fmt.Errorf("%w: unsupported operator %q", db.ErrInvalidInput, f.Operator)
		}
		quotedCol := QuoteIdentifier(f.Column)
		if op == "IS NULL" || op == "IS NOT NULL" {
			parts = append(parts, quotedCol+" "+op)
			continue
		}

		vals := f.Values
		if f.IncludeNull && op == "=" && len(vals) == 0 && f.Value == "" {
			parts = append(parts, quotedCol+" IS NULL")
			continue
		}
		if len(vals) == 0 {
			vals = []string{f.Value}
		}

		combiner := strings.ToUpper(strings.TrimSpace(f.Combiner))
		if combiner == "" {
			combiner = "OR"
		}
		if combiner != "OR" && combiner != "AND" {
			return "", nil, fmt.Errorf("%w: unsupported combiner %q", db.ErrInvalidInput, f.Combiner)
		}

		var pred string
		switch {
		case len(vals) == 1:
			args = append(args, nil)
			predSQL, arg := buildSinglePredicate(quotedCol, op, vals[0], len(args))
			args[len(args)-1] = arg
			pred = predSQL
		case op == "=" && combiner == "OR":
			placeholders := make([]string, len(vals))
			for i, v := range vals {
				args = append(args, v)
				placeholders[i] = "$" + strconv.Itoa(len(args))
			}
			pred = quotedCol + " IN (" + strings.Join(placeholders, ", ") + ")"
		case op == "!=" && combiner == "AND":
			placeholders := make([]string, len(vals))
			for i, v := range vals {
				args = append(args, v)
				placeholders[i] = "$" + strconv.Itoa(len(args))
			}
			pred = quotedCol + " NOT IN (" + strings.Join(placeholders, ", ") + ")"
		default:
			subParts := make([]string, 0, len(vals))
			for _, v := range vals {
				args = append(args, nil)
				predSQL, arg := buildSinglePredicate(quotedCol, op, v, len(args))
				args[len(args)-1] = arg
				subParts = append(subParts, predSQL)
			}
			pred = "(" + strings.Join(subParts, " "+combiner+" ") + ")"
		}

		if f.IncludeNull && (op == "=" || op == "!=") {
			parts = append(parts, "("+pred+" OR "+quotedCol+" IS NULL)")
		} else {
			parts = append(parts, pred)
		}
	}
	if cleanedRaw != "" {
		parts = append(parts, "("+cleanedRaw+")")
	}
	return " WHERE " + strings.Join(parts, " AND "), args, nil
}

func normalizePagination(page, pageSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = defaultPageSize
	}
	if pageSize > maxPageSize {
		pageSize = maxPageSize
	}
	return page, pageSize
}

func buildSelectRowsSQL(schema *db.TableSchema, req db.RowQueryRequest) (countSQL string, dataSQL string, args []any, page int, pageSize int, err error) {
	page, pageSize = normalizePagination(req.Page, req.PageSize)

	cleanedSelect, err := validateRawSelect(req.RawSelect)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	whereSQL, whereArgs, err := buildWhereClause(schema, req.Filters, req.RawWhere)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	hasDistinctSelect := cleanedSelect != "" && db.HasTopLevelDistinct(cleanedSelect)
	groupPlan, err := db.BuildGroupByPlan(db.EnginePostgres, schema, QuoteIdentifier, req.GroupBy, req.Aggregates, hasDistinctSelect)
	if err != nil {
		return "", "", nil, 0, 0, err
	}

	tbl := qualifiedRelation(schema.Schema, schema.Name)
	selectExpr := "*"
	if groupPlan != nil {
		if cleanedSelect != "" && !hasDistinctSelect {
			selectExpr = strings.Join(groupPlan.SelectExprs, ", ") + ", " + cleanedSelect
		} else if cleanedSelect != "" {
			selectExpr = cleanedSelect
		} else {
			selectExpr = strings.Join(groupPlan.SelectExprs, ", ")
		}
	} else if cleanedSelect != "" {
		selectExpr = cleanedSelect
	}

	groupSQL := ""
	if groupPlan != nil {
		groupByClause := strings.Join(groupPlan.GroupExprs, ", ")
		groupSQL = " GROUP BY " + groupByClause
		countSQL = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT 1 FROM %s%s GROUP BY %s) AS _bayan_grp_cnt", tbl, whereSQL, groupByClause)
	} else if hasDistinctSelect {
		countSQL = fmt.Sprintf("SELECT COUNT(*) FROM (SELECT %s FROM %s%s) AS _bayan_cnt", cleanedSelect, tbl, whereSQL)
	} else {
		countSQL = "SELECT COUNT(*) FROM " + tbl + whereSQL
	}

	orderSQL := ""
	if sortCol := strings.TrimSpace(req.SortColumn); sortCol != "" {
		validCols := schemaColumnSet(schema)
		validSort := validCols[sortCol]
		if groupPlan != nil {
			validSort = groupPlan.OutputAliases[sortCol] || (cleanedSelect != "" && validCols[sortCol])
		}
		if !validSort {
			return "", "", nil, 0, 0, fmt.Errorf("%w: unknown sort column %q", db.ErrInvalidInput, sortCol)
		}
		dir := "ASC"
		if strings.EqualFold(strings.TrimSpace(req.SortDir), "desc") {
			dir = "DESC"
		}
		orderSQL = " ORDER BY " + QuoteIdentifier(sortCol) + " " + dir
	} else if groupPlan != nil && groupPlan.DefaultOrder != "" {
		orderSQL = " ORDER BY " + groupPlan.DefaultOrder
	}

	offset := (page - 1) * pageSize
	dataSQL = fmt.Sprintf("SELECT %s FROM %s%s%s%s LIMIT %d OFFSET %d", selectExpr, tbl, whereSQL, groupSQL, orderSQL, pageSize, offset)
	return countSQL, dataSQL, whereArgs, page, pageSize, nil
}

func buildInsertSQL(schema *db.TableSchema, values map[string]any) (string, []any, error) {
	if len(values) == 0 {
		return "", nil, fmt.Errorf("%w: values must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	keys := make([]string, 0, len(values))
	for k := range values {
		if !validCols[k] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	quotedCols := make([]string, len(keys))
	placeholders := make([]string, len(keys))
	args := make([]any, len(keys))
	for i, k := range keys {
		quotedCols[i] = QuoteIdentifier(k)
		placeholders[i] = "$" + strconv.Itoa(i+1)
		args[i] = values[k]
	}

	sqlStr := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)",
		qualifiedRelation(schema.Schema, schema.Name),
		strings.Join(quotedCols, ", "),
		strings.Join(placeholders, ", "),
	)
	return sqlStr, args, nil
}

func buildKeyPredicate(schema *db.TableSchema, key map[string]any, startArg int) (string, []any, bool, error) {
	if len(key) == 0 {
		return "", nil, false, fmt.Errorf("%w: row key must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	colTypes := schemaColumnTypes(schema)
	keys := make([]string, 0, len(key))
	for k := range key {
		if !validCols[k] {
			return "", nil, false, fmt.Errorf("%w: unknown key column %q", db.ErrInvalidInput, k)
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	parts := make([]string, 0, len(keys))
	args := make([]any, 0, len(keys))
	nextArg := startArg
	for _, k := range keys {
		val := key[k]
		if val == nil {
			parts = append(parts, QuoteIdentifier(k)+" IS NULL")
		} else if colTypes[k] == "json" {
			parts = append(parts, fmt.Sprintf("CAST(%s AS TEXT) = $%d", QuoteIdentifier(k), nextArg))
			args = append(args, fmt.Sprint(val))
			nextArg++
		} else if colTypes[k] == "bytea" {
			if s, ok := val.(string); ok && strings.HasPrefix(s, "[BLOB ") && strings.HasSuffix(s, " bytes]") {
				if nBytes, pErr := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(s, "[BLOB "), " bytes]")); pErr == nil {
					parts = append(parts, fmt.Sprintf("octet_length(%s) = $%d", QuoteIdentifier(k), nextArg))
					args = append(args, nBytes)
					nextArg++
					continue
				}
			}
			parts = append(parts, fmt.Sprintf("%s = $%d", QuoteIdentifier(k), nextArg))
			args = append(args, val)
			nextArg++
		} else {
			parts = append(parts, fmt.Sprintf("%s = $%d", QuoteIdentifier(k), nextArg))
			args = append(args, val)
			nextArg++
		}
	}

	hasPK := len(primaryKeyColumns(schema)) > 0
	return strings.Join(parts, " AND "), args, !hasPK, nil
}

func buildUpdateSQL(schema *db.TableSchema, key map[string]any, changes map[string]any) (string, []any, error) {
	if len(changes) == 0 {
		return "", nil, fmt.Errorf("%w: changes must not be empty", db.ErrInvalidInput)
	}
	validCols := schemaColumnSet(schema)
	changeCols := make([]string, 0, len(changes))
	for k := range changes {
		if !validCols[k] {
			return "", nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, k)
		}
		changeCols = append(changeCols, k)
	}
	sort.Strings(changeCols)

	setParts := make([]string, len(changeCols))
	args := make([]any, 0, len(changeCols)+len(key))
	for i, k := range changeCols {
		setParts[i] = fmt.Sprintf("%s = $%d", QuoteIdentifier(k), i+1)
		args = append(args, changes[k])
	}

	whereSQL, whereArgs, needsCTID, err := buildKeyPredicate(schema, key, len(args)+1)
	if err != nil {
		return "", nil, err
	}
	args = append(args, whereArgs...)

	tbl := qualifiedRelation(schema.Schema, schema.Name)
	var sqlStr string
	if needsCTID {
		sqlStr = fmt.Sprintf("UPDATE %s SET %s WHERE (tableoid, ctid) = (SELECT tableoid, ctid FROM %s WHERE %s LIMIT 1)",
			tbl,
			strings.Join(setParts, ", "),
			tbl,
			whereSQL,
		)
	} else {
		sqlStr = fmt.Sprintf("UPDATE %s SET %s WHERE %s",
			tbl,
			strings.Join(setParts, ", "),
			whereSQL,
		)
	}
	return sqlStr, args, nil
}

func buildDeleteSQL(schema *db.TableSchema, key map[string]any) (string, []any, error) {
	whereSQL, whereArgs, needsCTID, err := buildKeyPredicate(schema, key, 1)
	if err != nil {
		return "", nil, err
	}
	tbl := qualifiedRelation(schema.Schema, schema.Name)
	var sqlStr string
	if needsCTID {
		sqlStr = fmt.Sprintf("DELETE FROM %s WHERE (tableoid, ctid) = (SELECT tableoid, ctid FROM %s WHERE %s LIMIT 1)", tbl, tbl, whereSQL)
	} else {
		sqlStr = fmt.Sprintf("DELETE FROM %s WHERE %s", tbl, whereSQL)
	}
	return sqlStr, whereArgs, nil
}

func buildResultColumns(fds []pgconn.FieldDescription, tm *pgtype.Map) []db.ResultColumn {
	cols := make([]db.ResultColumn, len(fds))
	for i, fd := range fds {
		typeName := fmt.Sprintf("oid:%d", fd.DataTypeOID)
		if tm != nil {
			if dt, ok := tm.TypeForOID(fd.DataTypeOID); ok && dt.Name != "" {
				typeName = dt.Name
			}
		}
		isBinary := fd.DataTypeOID == pgtype.ByteaOID || strings.EqualFold(typeName, "bytea")
		cols[i] = db.ResultColumn{
			Name:     fd.Name,
			Type:     typeName,
			IsBinary: isBinary,
		}
	}
	return cols
}

func formatPGNumeric(n pgtype.Numeric) string {
	if !n.Valid {
		return ""
	}
	if n.NaN {
		return "NaN"
	}
	if n.InfinityModifier == pgtype.Infinity {
		return "Infinity"
	}
	if n.InfinityModifier == pgtype.NegativeInfinity {
		return "-Infinity"
	}
	if n.Int == nil {
		return "0"
	}
	if n.Exp == 0 {
		return n.Int.String()
	}
	if n.Exp > 0 {
		mul := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(n.Exp)), nil)
		return new(big.Int).Mul(n.Int, mul).String()
	}
	sign := ""
	absInt := new(big.Int).Abs(n.Int)
	if n.Int.Sign() < 0 {
		sign = "-"
	}
	digits := absInt.String()
	scale := int(-n.Exp)
	if len(digits) <= scale {
		return sign + "0." + strings.Repeat("0", scale-len(digits)) + digits
	}
	split := len(digits) - scale
	return sign + digits[:split] + "." + digits[split:]
}

func formatPGInterval(iv pgtype.Interval) string {
	if !iv.Valid {
		return ""
	}
	var parts []string
	if iv.Months != 0 {
		years := iv.Months / 12
		months := iv.Months % 12
		if years != 0 {
			parts = append(parts, fmt.Sprintf("%d year(s)", years))
		}
		if months != 0 {
			parts = append(parts, fmt.Sprintf("%d mon(s)", months))
		}
	}
	if iv.Days != 0 {
		parts = append(parts, fmt.Sprintf("%d day(s)", iv.Days))
	}
	us := iv.Microseconds
	if us != 0 || len(parts) == 0 {
		sign := ""
		if us < 0 {
			sign = "-"
			us = -us
		}
		totalSec := us / 1_000_000
		remUs := us % 1_000_000
		hours := totalSec / 3600
		mins := (totalSec % 3600) / 60
		secs := totalSec % 60
		if remUs > 0 {
			parts = append(parts, fmt.Sprintf("%s%02d:%02d:%02d.%06d", sign, hours, mins, secs, remUs))
		} else {
			parts = append(parts, fmt.Sprintf("%s%02d:%02d:%02d", sign, hours, mins, secs))
		}
	}
	return strings.Join(parts, " ")
}

func normalizePGValue(raw any, col db.ResultColumn) any {
	if raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case []byte:
		if col.IsBinary || !utf8.Valid(v) {
			return fmt.Sprintf("[BLOB %d bytes]", len(v))
		}
		return string(v)
	case [16]byte:
		return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", v[0:4], v[4:6], v[6:8], v[8:10], v[10:16])
	case time.Time:
		lowerType := strings.ToLower(col.Type)
		switch {
		case lowerType == "date":
			return v.Format("2006-01-02")
		case strings.Contains(lowerType, "timestamptz") || strings.Contains(lowerType, "with time zone"):
			return v.Format("2006-01-02 15:04:05.999999Z07:00")
		default:
			return v.Format("2006-01-02 15:04:05.999999")
		}
	case pgtype.Numeric:
		if !v.Valid {
			return nil
		}
		return formatPGNumeric(v)
	case pgtype.Interval:
		if !v.Valid {
			return nil
		}
		return formatPGInterval(v)
	case pgtype.Time:
		if !v.Valid {
			return nil
		}
		totalSec := v.Microseconds / 1_000_000
		remUs := v.Microseconds % 1_000_000
		h := totalSec / 3600
		m := (totalSec % 3600) / 60
		s := totalSec % 60
		if remUs > 0 {
			return fmt.Sprintf("%02d:%02d:%02d.%06d", h, m, s, remUs)
		}
		return fmt.Sprintf("%02d:%02d:%02d", h, m, s)
	case netip.Addr:
		return v.String()
	case netip.Prefix:
		return v.String()
	case float32:
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return fmt.Sprint(v)
		}
		return v
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return fmt.Sprint(v)
		}
		return v
	case map[string]any, []any:
		b, err := json.Marshal(v)
		if err == nil {
			return string(b)
		}
		return fmt.Sprint(v)
	case string, bool, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
		return v
	default:
		if b, err := json.Marshal(v); err == nil && len(b) > 0 && (b[0] == '{' || b[0] == '[') {
			return string(b)
		}
		return fmt.Sprint(v)
	}
}

func scanRowValues(rows pgx.Rows, cols []db.ResultColumn) ([]any, error) {
	vals, err := rows.Values()
	if err != nil {
		return nil, err
	}
	out := make([]any, len(cols))
	for i := range cols {
		if i < len(vals) {
			out[i] = normalizePGValue(vals[i], cols[i])
		}
	}
	return out, nil
}

func (c *Conn) QueryRows(ctx context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	schemaName := resolveSchema(ctx, req.Schema)
	schema, err := c.GetTableSchema(db.WithSchema(ctx, schemaName), req.Database, req.Table)
	if err != nil {
		return nil, err
	}

	countSQL, dataSQL, args, page, pageSize, err := buildSelectRowsSQL(schema, req)
	if err != nil {
		return nil, err
	}

	p, err := c.poolForDB(ctx, req.Database)
	if err != nil {
		return nil, err
	}

	var totalRows int64
	if err := p.QueryRow(ctx, countSQL, args...).Scan(&totalRows); err != nil {
		return nil, fmt.Errorf("postgres: count rows: %w", err)
	}

	rows, err := p.Query(ctx, dataSQL, args...)
	if err != nil {
		return nil, fmt.Errorf("postgres: query rows: %w", err)
	}
	defer rows.Close()

	cols := buildResultColumns(rows.FieldDescriptions(), rows.TypeMap())
	data := make([][]any, 0)
	for rows.Next() {
		rowVals, scanErr := scanRowValues(rows, cols)
		if scanErr != nil {
			return nil, fmt.Errorf("postgres: scan row: %w", scanErr)
		}
		data = append(data, rowVals)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate rows: %w", err)
	}

	var pkCols []string
	if strings.TrimSpace(req.RawSelect) != "" {
		if len(req.GroupBy) == 0 {
			if page == 1 && len(data) < pageSize && int64(len(data)) != totalRows {
				totalRows = int64(len(data))
			}
			pkCols, cols = db.AnalyzeRawSelectEditability(req.RawSelect, schema, cols, primaryKeyColumns(schema))
		}
	} else if len(req.GroupBy) == 0 {
		pkCols = primaryKeyColumns(schema)
	}

	return &db.RowPage{
		Columns:    cols,
		Rows:       data,
		TotalRows:  totalRows,
		Page:       page,
		PageSize:   pageSize,
		PrimaryKey: pkCols,
	}, nil
}

func pgColumnGroupExpr(colMeta *db.ColumnInfo) string {
	qCol := QuoteIdentifier(colMeta.Name)
	if strings.EqualFold(strings.TrimSpace(colMeta.Type), "json") {
		return "CAST(" + qCol + " AS TEXT)"
	}
	return qCol
}

func buildColumnValuesSQL(
	schema *db.TableSchema,
	colMeta *db.ColumnInfo,
	otherFilters []db.RowFilter,
	rawWhere string,
	search string,
	limit int,
	refTableQualified string,
	refCol string,
	displayCol string,
) (nullSQL string, nullArgs []any, valuesSQL string, valuesArgs []any, err error) {
	whereSQL, whereArgs, err := buildWhereClause(schema, otherFilters, rawWhere)
	if err != nil {
		return "", nil, "", nil, err
	}

	tbl := qualifiedRelation(schema.Schema, schema.Name)
	qCol := QuoteIdentifier(colMeta.Name)
	colExpr := pgColumnGroupExpr(colMeta)

	nullArgs = append([]any(nil), whereArgs...)
	if whereSQL == "" {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE %s IS NULL", tbl, qCol)
	} else {
		nullSQL = fmt.Sprintf("SELECT COUNT(*) FROM %s%s AND %s IS NULL", tbl, whereSQL, qCol)
	}

	notNullWhere := fmt.Sprintf(" WHERE %s IS NOT NULL", qCol)
	if whereSQL != "" {
		notNullWhere = fmt.Sprintf("%s AND %s IS NOT NULL", whereSQL, qCol)
	}

	trimmedSearch := strings.TrimSpace(search)
	limitPlusOne := limit + 1
	valuesArgs = append([]any(nil), whereArgs...)

	if refTableQualified != "" && refCol != "" && displayCol != "" {
		qRefCol := QuoteIdentifier(refCol)
		qDispCol := QuoteIdentifier(displayCol)
		searchClause := ""
		if trimmedSearch != "" {
			pattern := "%" + likeLiteralReplacer.Replace(trimmedSearch) + "%"
			valuesArgs = append(valuesArgs, pattern)
			ph := "$" + strconv.Itoa(len(valuesArgs))
			searchClause = fmt.Sprintf(
				" WHERE CAST(_g._val AS TEXT) ILIKE %s ESCAPE '!' OR CAST(_r.%s AS TEXT) ILIKE %s ESCAPE '!'",
				ph, qDispCol, ph,
			)
		}
		valuesSQL = fmt.Sprintf(
			"SELECT _g._val, MIN(CAST(_r.%s AS TEXT)) AS _lbl, _g._cnt FROM (SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s GROUP BY %s) AS _g LEFT JOIN %s AS _r ON _g._val = _r.%s%s GROUP BY _g._val, _g._cnt ORDER BY _g._val ASC LIMIT %d",
			qDispCol, colExpr, tbl, notNullWhere, colExpr, refTableQualified, qRefCol, searchClause, limitPlusOne,
		)
		return nullSQL, nullArgs, valuesSQL, valuesArgs, nil
	}

	searchClause := ""
	if trimmedSearch != "" {
		pattern := "%" + likeLiteralReplacer.Replace(trimmedSearch) + "%"
		valuesArgs = append(valuesArgs, pattern)
		ph := "$" + strconv.Itoa(len(valuesArgs))
		searchClause = fmt.Sprintf(" AND CAST(%s AS TEXT) ILIKE %s ESCAPE '!'", colExpr, ph)
	}
	valuesSQL = fmt.Sprintf(
		"SELECT %s AS _val, COUNT(*) AS _cnt FROM %s%s%s GROUP BY %s ORDER BY _val ASC LIMIT %d",
		colExpr, tbl, notNullWhere, searchClause, colExpr, limitPlusOne,
	)
	return nullSQL, nullArgs, valuesSQL, valuesArgs, nil
}

func buildFKLookupSQL(refTableQualified, refCol, displayCol string, values []string) (string, []any) {
	qRefCol := QuoteIdentifier(refCol)
	qDispCol := QuoteIdentifier(displayCol)
	phs := make([]string, len(values))
	args := make([]any, len(values))
	for i, v := range values {
		phs[i] = "$" + strconv.Itoa(i+1)
		args[i] = v
	}
	sqlStr := fmt.Sprintf(
		"SELECT _r.%s, CAST(_r.%s AS TEXT) FROM %s AS _r WHERE _r.%s IN (%s)",
		qRefCol, qDispCol, refTableQualified, qRefCol, strings.Join(phs, ", "),
	)
	return sqlStr, args
}

func (c *Conn) QueryColumnValues(ctx context.Context, req db.ColumnValuesRequest) (*db.ColumnValuesResult, error) {
	schemaName := resolveSchema(ctx, req.Schema)
	schemaCtx := db.WithSchema(ctx, schemaName)
	schema, err := c.GetTableSchema(schemaCtx, req.Database, req.Table)
	if err != nil {
		return nil, err
	}
	var colMeta *db.ColumnInfo
	for i := range schema.Columns {
		if schema.Columns[i].Name == req.Column {
			colMeta = &schema.Columns[i]
			break
		}
	}
	if colMeta == nil {
		return nil, fmt.Errorf("%w: unknown column %q", db.ErrInvalidInput, req.Column)
	}
	if db.IsBinaryColumnType(colMeta.Type) {
		return &db.ColumnValuesResult{Column: req.Column, Values: []db.ColumnValueOption{}}, nil
	}

	var (
		related           *db.RelatedTableInfo
		refTableQualified string
		refCol            string
		displayCol        string
		refColMeta        db.ResultColumn
	)
	if fk := db.FindForeignKeyForColumn(schema, req.Column); fk != nil {
		refSchemaName, refTbl := db.SplitQualifiedTable(fk.ReferencedTable, schema.Schema)
		refCtx := db.WithSchema(ctx, refSchemaName)
		if refSchema, refErr := c.GetTableSchema(refCtx, req.Database, refTbl); refErr == nil && refSchema != nil {
			disp, allCols, dispErr := db.ValidateDisplayColumn(refSchema, req.DisplayColumn, fk.ReferencedColumn)
			if dispErr != nil {
				return nil, dispErr
			}
			if disp != "" {
				related = &db.RelatedTableInfo{
					Table:            fk.ReferencedTable,
					ReferencedColumn: fk.ReferencedColumn,
					DisplayColumn:    disp,
					Columns:          allCols,
				}
				refTableQualified = qualifiedRelation(refSchemaName, refTbl)
				refCol = fk.ReferencedColumn
				displayCol = disp
				for _, rc := range refSchema.Columns {
					if rc.Name == fk.ReferencedColumn {
						refColMeta = db.ResultColumn{Name: rc.Name, Type: rc.Type}
						break
					}
				}
			}
		}
	}

	p, err := c.poolForDB(ctx, req.Database)
	if err != nil {
		return nil, err
	}

	if len(req.LookupValues) > 0 {
		if related == nil {
			return &db.ColumnValuesResult{Column: req.Column, Values: []db.ColumnValueOption{}}, nil
		}
		lookupVals := db.DedupeStrings(req.LookupValues, 500)
		lookupSQL, lookupArgs := buildFKLookupSQL(refTableQualified, refCol, displayCol, lookupVals)
		rows, err := p.Query(ctx, lookupSQL, lookupArgs...)
		if err != nil {
			return nil, fmt.Errorf("postgres: lookup foreign key labels: %w", err)
		}
		defer rows.Close()

		seen := make(map[string]struct{}, len(lookupVals))
		opts := make([]db.ColumnValueOption, 0, len(lookupVals))
		for rows.Next() {
			vals, scanErr := rows.Values()
			if scanErr != nil {
				return nil, fmt.Errorf("postgres: scan foreign key label: %w", scanErr)
			}
			if len(vals) < 2 {
				continue
			}
			normKey := normalizePGValue(vals[0], refColMeta)
			keyStr := ""
			if normKey != nil {
				keyStr = fmt.Sprint(normKey)
			}
			if _, exists := seen[keyStr]; exists {
				continue
			}
			if vals[1] != nil {
				seen[keyStr] = struct{}{}
				opts = append(opts, db.ColumnValueOption{Value: keyStr, Label: fmt.Sprint(vals[1])})
			}
		}
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("postgres: iterate foreign key labels: %w", err)
		}
		return &db.ColumnValuesResult{
			Column:  req.Column,
			Values:  opts,
			Related: related,
		}, nil
	}

	limit := db.NormalizeColumnValuesLimit(req.Limit)
	otherFilters := db.FilterExcludingColumn(req.Filters, req.Column)
	nullSQL, nullArgs, valuesSQL, valuesArgs, err := buildColumnValuesSQL(
		schema, colMeta, otherFilters, req.RawWhere, req.Search, limit,
		refTableQualified, refCol, displayCol,
	)
	if err != nil {
		return nil, err
	}

	var nullCount int64
	if err := p.QueryRow(ctx, nullSQL, nullArgs...).Scan(&nullCount); err != nil {
		return nil, fmt.Errorf("postgres: count null column values: %w", err)
	}

	rows, err := p.Query(ctx, valuesSQL, valuesArgs...)
	if err != nil {
		return nil, fmt.Errorf("postgres: query distinct column values: %w", err)
	}
	defer rows.Close()

	valMeta := db.ResultColumn{Name: colMeta.Name, Type: colMeta.Type}
	opts := make([]db.ColumnValueOption, 0)
	for rows.Next() {
		vals, scanErr := rows.Values()
		if scanErr != nil {
			return nil, fmt.Errorf("postgres: scan distinct column value: %w", scanErr)
		}
		normVal := normalizePGValue(vals[0], valMeta)
		valStr := ""
		if normVal != nil {
			valStr = fmt.Sprint(normVal)
		}
		opt := db.ColumnValueOption{Value: valStr}
		if related != nil && len(vals) >= 3 {
			if vals[1] != nil {
				opt.Label = fmt.Sprint(vals[1])
			}
			if cVal, ok := vals[2].(int64); ok {
				opt.Count = cVal
			} else if vals[2] != nil {
				opt.Count, _ = strconv.ParseInt(fmt.Sprint(vals[2]), 10, 64)
			}
		} else if len(vals) >= 2 {
			if cVal, ok := vals[1].(int64); ok {
				opt.Count = cVal
			} else if vals[1] != nil {
				opt.Count, _ = strconv.ParseInt(fmt.Sprint(vals[1]), 10, 64)
			}
		}
		opts = append(opts, opt)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate distinct column values: %w", err)
	}

	hasMore := false
	if len(opts) > limit {
		hasMore = true
		opts = opts[:limit]
	}

	return &db.ColumnValuesResult{
		Column:    req.Column,
		Values:    opts,
		NullCount: nullCount,
		HasMore:   hasMore,
		Related:   related,
	}, nil
}

func (c *Conn) InsertRow(ctx context.Context, database, table string, values map[string]any) (int64, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	sqlStr, args, err := buildInsertSQL(schema, values)
	if err != nil {
		return 0, err
	}
	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return 0, err
	}
	tag, err := p.Exec(ctx, sqlStr, args...)
	if err != nil {
		return 0, fmt.Errorf("postgres: insert row: %w", err)
	}
	return tag.RowsAffected(), nil
}

func (c *Conn) InsertRowReturning(ctx context.Context, database, table string, values map[string]any) (map[string]any, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return nil, err
	}
	var (
		sqlStr string
		args   []any
	)
	if len(values) == 0 {
		sqlStr = fmt.Sprintf("INSERT INTO %s DEFAULT VALUES RETURNING *", qualifiedRelation(schema.Schema, schema.Name))
	} else {
		sqlStr, args, err = buildInsertSQL(schema, values)
		if err != nil {
			return nil, err
		}
		sqlStr += " RETURNING *"
	}

	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return nil, err
	}
	rows, err := p.Query(ctx, sqlStr, args...)
	if err != nil {
		return nil, fmt.Errorf("postgres: insert row returning: %w", err)
	}
	defer rows.Close()

	cols := buildResultColumns(rows.FieldDescriptions(), rows.TypeMap())
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("postgres: insert row returning: %w", err)
		}
		out := make(map[string]any, len(values))
		for k, v := range values {
			out[k] = v
		}
		return out, nil
	}
	rowVals, err := scanRowValues(rows, cols)
	if err != nil {
		return nil, fmt.Errorf("postgres: scan inserted row: %w", err)
	}
	out := make(map[string]any, len(cols))
	for i, col := range cols {
		out[col.Name] = rowVals[i]
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("postgres: iterate inserted row: %w", err)
	}
	return out, nil
}

func (c *Conn) UpdateRow(ctx context.Context, database, table string, key map[string]any, changes map[string]any) (int64, error) {
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	sqlStr, args, err := buildUpdateSQL(schema, key, changes)
	if err != nil {
		return 0, err
	}
	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return 0, err
	}
	tag, err := p.Exec(ctx, sqlStr, args...)
	if err != nil {
		return 0, fmt.Errorf("postgres: update row: %w", err)
	}
	return tag.RowsAffected(), nil
}

func (c *Conn) DeleteRows(ctx context.Context, database, table string, keys []map[string]any) (int64, error) {
	if len(keys) == 0 {
		return 0, fmt.Errorf("%w: keys must not be empty", db.ErrInvalidInput)
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return 0, err
	}
	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return 0, err
	}

	tx, err := p.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("postgres: begin delete tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var total int64
	for _, key := range keys {
		sqlStr, args, err := buildDeleteSQL(schema, key)
		if err != nil {
			return 0, err
		}
		tag, err := tx.Exec(ctx, sqlStr, args...)
		if err != nil {
			return 0, fmt.Errorf("postgres: delete row: %w", err)
		}
		total += tag.RowsAffected()
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("postgres: commit delete tx: %w", err)
	}
	return total, nil
}
