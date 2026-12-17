package postgres

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/netip"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"woodb/internal/db"
)

const (
	defaultExportBatchSize = 250
	maxExportBatchSize     = 2000
	csvImportBatchSize     = 500
	exportBufferSize       = 256 * 1024
)

type countingReader struct {
	r io.Reader
	n atomic.Int64
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	if n > 0 {
		c.n.Add(int64(n))
	}
	return n, err
}

func (c *countingReader) Count() int64 { return c.n.Load() }

type countingWriter struct {
	w io.Writer
	n atomic.Int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	if n > 0 {
		c.n.Add(int64(n))
	}
	return n, err
}

func (c *countingWriter) Count() int64 { return c.n.Load() }

type exportReporter struct {
	onProgress      func(db.ExportProgress)
	cw              *countingWriter
	buffered        func() int
	totalTables     int
	tablesDone      int
	currentTable    string
	rowsExported    int64
	approxTotalRows int64
	lastEmit        time.Time
	rowsSinceEmit   int64
}

func (r *exportReporter) emit(force bool) {
	if r == nil || r.onProgress == nil {
		return
	}
	if !force && r.rowsSinceEmit < 250 {
		if r.rowsSinceEmit&31 != 0 {
			return
		}
		if time.Since(r.lastEmit) < 120*time.Millisecond {
			return
		}
	}
	r.lastEmit = time.Now()
	r.rowsSinceEmit = 0
	bytesWritten := r.cw.Count()
	if r.buffered != nil {
		bytesWritten += int64(r.buffered())
	}
	r.onProgress(db.ExportProgress{
		Phase:           "running",
		CurrentTable:    r.currentTable,
		TablesDone:      r.tablesDone,
		TotalTables:     r.totalTables,
		RowsExported:    r.rowsExported,
		ApproxTotalRows: r.approxTotalRows,
		BytesWritten:    bytesWritten,
	})
}

func (r *exportReporter) rowWritten() {
	r.rowsAdded(1)
}

func (r *exportReporter) rowsAdded(n int64) {
	if r == nil || n <= 0 {
		return
	}
	r.rowsExported += n
	r.rowsSinceEmit += n
	r.emit(false)
}

type exportTableTarget struct {
	Schema     string
	Name       string
	OID        uint32
	PartKey    string
	Comment    string
	ApproxRows int64
}

type tableExportColumn struct {
	Name        string
	IsIdentityA bool
}

func boolOrDefault(ptr *bool, def bool) bool {
	if ptr == nil {
		return def
	}
	return *ptr
}

func normalizeLineEnding(le string) string {
	if strings.EqualFold(strings.TrimSpace(le), "crlf") {
		return "\r\n"
	}
	return "\n"
}

func normalizePGInsertMode(insertMode string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(insertMode)) {
	case "", "insert":
		return "insert", nil
	case "on_conflict_nothing":
		return "on_conflict_nothing", nil
	case "copy":
		return "copy", nil
	default:
		return "", fmt.Errorf("%w: unsupported PostgreSQL insertMode %q", db.ErrInvalidInput, insertMode)
	}
}

func writeBWLine(bw *bufio.Writer, s, nl string) error {
	if _, err := bw.WriteString(s); err != nil {
		return err
	}
	_, err := bw.WriteString(nl)
	return err
}

func writePGQuotedText(bw *bufio.Writer, s string) error {
	if strings.ContainsAny(s, "\n\r\x00") {
		if _, err := bw.WriteString("E'"); err != nil {
			return err
		}
		for i := 0; i < len(s); i++ {
			switch s[i] {
			case '\\':
				if _, err := bw.WriteString(`\\`); err != nil {
					return err
				}
			case '\'':
				if _, err := bw.WriteString(`\'`); err != nil {
					return err
				}
			case '\n':
				if _, err := bw.WriteString(`\n`); err != nil {
					return err
				}
			case '\r':
				if _, err := bw.WriteString(`\r`); err != nil {
					return err
				}
			case '\x00':
				// PostgreSQL text columns cannot contain NUL bytes.
			default:
				if err := bw.WriteByte(s[i]); err != nil {
					return err
				}
			}
		}
		return bw.WriteByte('\'')
	}

	if err := bw.WriteByte('\''); err != nil {
		return err
	}
	start := 0
	for i := 0; i < len(s); i++ {
		if s[i] == '\'' {
			if i > start {
				if _, err := bw.WriteString(s[start:i]); err != nil {
					return err
				}
			}
			if _, err := bw.WriteString("''"); err != nil {
				return err
			}
			start = i + 1
		}
	}
	if start < len(s) {
		if _, err := bw.WriteString(s[start:]); err != nil {
			return err
		}
	}
	return bw.WriteByte('\'')
}

func writePGHexBytea(bw *bufio.Writer, b []byte, hexScratch []byte) error {
	if _, err := bw.WriteString(`'\x`); err != nil {
		return err
	}
	chunkRawLen := len(hexScratch) / 2
	if chunkRawLen <= 0 {
		hexScratch = make([]byte, 256)
		chunkRawLen = 128
	}
	for off := 0; off < len(b); off += chunkRawLen {
		end := off + chunkRawLen
		if end > len(b) {
			end = len(b)
		}
		n := hex.Encode(hexScratch, b[off:end])
		if _, err := bw.Write(hexScratch[:n]); err != nil {
			return err
		}
	}
	_, err := bw.WriteString(`'::bytea`)
	return err
}

func writePGSQLValue(bw *bufio.Writer, val any, col db.ResultColumn, hexScratch []byte) error {
	if val == nil {
		_, err := bw.WriteString("NULL")
		return err
	}
	var numBuf [64]byte
	switch v := val.(type) {
	case []byte:
		if v == nil {
			_, err := bw.WriteString("NULL")
			return err
		}
		if col.IsBinary || !utf8.Valid(v) {
			return writePGHexBytea(bw, v, hexScratch)
		}
		return writePGQuotedText(bw, string(v))
	case string:
		return writePGQuotedText(bw, v)
	case bool:
		if v {
			_, err := bw.WriteString("true")
			return err
		}
		_, err := bw.WriteString("false")
		return err
	case [16]byte:
		u := fmt.Sprintf("'%08x-%04x-%04x-%04x-%012x'", v[0:4], v[4:6], v[6:8], v[8:10], v[10:16])
		_, err := bw.WriteString(u)
		return err
	case int:
		_, err := bw.Write(strconv.AppendInt(numBuf[:0], int64(v), 10))
		return err
	case int8:
		_, err := bw.Write(strconv.AppendInt(numBuf[:0], int64(v), 10))
		return err
	case int16:
		_, err := bw.Write(strconv.AppendInt(numBuf[:0], int64(v), 10))
		return err
	case int32:
		_, err := bw.Write(strconv.AppendInt(numBuf[:0], int64(v), 10))
		return err
	case int64:
		_, err := bw.Write(strconv.AppendInt(numBuf[:0], v, 10))
		return err
	case uint:
		_, err := bw.Write(strconv.AppendUint(numBuf[:0], uint64(v), 10))
		return err
	case uint8:
		_, err := bw.Write(strconv.AppendUint(numBuf[:0], uint64(v), 10))
		return err
	case uint16:
		_, err := bw.Write(strconv.AppendUint(numBuf[:0], uint64(v), 10))
		return err
	case uint32:
		_, err := bw.Write(strconv.AppendUint(numBuf[:0], uint64(v), 10))
		return err
	case uint64:
		_, err := bw.Write(strconv.AppendUint(numBuf[:0], v, 10))
		return err
	case float32:
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return writePGQuotedText(bw, fmt.Sprint(v))
		}
		_, err := bw.Write(strconv.AppendFloat(numBuf[:0], float64(v), 'g', -1, 32))
		return err
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return writePGQuotedText(bw, fmt.Sprint(v))
		}
		_, err := bw.Write(strconv.AppendFloat(numBuf[:0], v, 'g', -1, 64))
		return err
	case pgtype.Numeric:
		if !v.Valid {
			_, err := bw.WriteString("NULL")
			return err
		}
		if v.NaN || v.InfinityModifier != pgtype.Finite {
			return writePGQuotedText(bw, formatPGNumeric(v))
		}
		_, err := bw.WriteString(formatPGNumeric(v))
		return err
	case pgtype.Interval:
		if !v.Valid {
			_, err := bw.WriteString("NULL")
			return err
		}
		return writePGQuotedText(bw, formatPGInterval(v))
	case pgtype.Time:
		if !v.Valid {
			_, err := bw.WriteString("NULL")
			return err
		}
		return writePGQuotedText(bw, fmt.Sprint(normalizePGValue(v, col)))
	case time.Time:
		lowerType := strings.ToLower(col.Type)
		layout := "2006-01-02 15:04:05.999999"
		if lowerType == "date" {
			layout = "2006-01-02"
		} else if strings.Contains(lowerType, "timestamptz") || strings.Contains(lowerType, "with time zone") {
			layout = "2006-01-02 15:04:05.999999Z07:00"
		}
		var tsBuf [48]byte
		if err := bw.WriteByte('\''); err != nil {
			return err
		}
		if _, err := bw.Write(v.AppendFormat(tsBuf[:0], layout)); err != nil {
			return err
		}
		return bw.WriteByte('\'')
	case netip.Addr:
		return writePGQuotedText(bw, v.String())
	case netip.Prefix:
		return writePGQuotedText(bw, v.String())
	case map[string]any, []any:
		encoded, err := json.Marshal(v)
		if err == nil {
			return writePGQuotedText(bw, string(encoded))
		}
		return writePGQuotedText(bw, fmt.Sprint(v))
	default:
		normalized := normalizePGValue(v, col)
		return writePGQuotedText(bw, fmt.Sprint(normalized))
	}
}

func (c *Conn) resolveExportTargets(ctx context.Context, q queryRunner, req db.ExportRequest) ([]exportTableTarget, int64, error) {
	schemaFilter := strings.TrimSpace(req.Schema)
	if schemaFilter == "" {
		schemaFilter = strings.TrimSpace(db.SchemaFromContext(ctx))
	}

	if len(req.Tables) == 0 {
		const listQ = `SELECT n.nspname,
			       c.relname,
			       c.oid,
			       COALESCE(pg_get_partkeydef(c.oid), ''),
			       COALESCE(obj_description(c.oid, 'pg_class'), ''),
			       GREATEST(COALESCE(s.n_live_tup, c.reltuples::bigint, 0), 0)
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
			WHERE c.relkind IN ('r', 'p')
			  AND NOT c.relispartition
			  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
			  AND n.nspname NOT LIKE 'pg_toast%'
			  AND n.nspname NOT LIKE 'pg_temp_%'
			  AND ($1 = '' OR n.nspname = $1)
			ORDER BY n.nspname, c.relname`

		rows, err := q.Query(ctx, listQ, schemaFilter)
		if err != nil {
			return nil, 0, fmt.Errorf("postgres: list export tables: %w", err)
		}
		defer rows.Close()

		var targets []exportTableTarget
		var approxTotal int64
		for rows.Next() {
			var t exportTableTarget
			if err := rows.Scan(&t.Schema, &t.Name, &t.OID, &t.PartKey, &t.Comment, &t.ApproxRows); err != nil {
				return nil, 0, err
			}
			approxTotal += t.ApproxRows
			targets = append(targets, t)
		}
		return targets, approxTotal, rows.Err()
	}

	defaultSch := schemaFilter
	if defaultSch == "" {
		defaultSch = defaultSchema
	}

	targets := make([]exportTableTarget, 0, len(req.Tables))
	var approxTotal int64
	for _, raw := range req.Tables {
		sch, tbl, err := parseTableRef(raw, defaultSch)
		if err != nil {
			return nil, 0, err
		}
		const oneQ = `SELECT c.oid,
			       COALESCE(pg_get_partkeydef(c.oid), ''),
			       COALESCE(obj_description(c.oid, 'pg_class'), ''),
			       GREATEST(COALESCE(s.n_live_tup, c.reltuples::bigint, 0), 0)
			FROM pg_class c
			JOIN pg_namespace n ON n.oid = c.relnamespace
			LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
			WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`
		var t exportTableTarget
		t.Schema = sch
		t.Name = tbl
		rows, qErr := q.Query(ctx, oneQ, sch, tbl)
		if qErr != nil {
			return nil, 0, qErr
		}
		found := false
		if rows.Next() {
			if scanErr := rows.Scan(&t.OID, &t.PartKey, &t.Comment, &t.ApproxRows); scanErr != nil {
				rows.Close()
				return nil, 0, scanErr
			}
			found = true
		}
		rows.Close()
		if rErr := rows.Err(); rErr != nil {
			return nil, 0, rErr
		}
		if !found {
			return nil, 0, fmt.Errorf("%w: table %s.%s not found", db.ErrInvalidInput, sch, tbl)
		}
		approxTotal += t.ApproxRows
		targets = append(targets, t)
	}
	return targets, approxTotal, nil
}

func (c *Conn) Export(ctx context.Context, req db.ExportRequest, w io.Writer) error {
	dbName, err := validateIdentifier(req.Database)
	if err != nil {
		return err
	}

	format := strings.ToLower(strings.TrimSpace(req.Format))
	if format == "" {
		format = "sql"
	}

	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return err
	}

	nl := normalizeLineEnding(req.LineEnding)
	batchSize := req.BatchSize
	if batchSize <= 0 {
		batchSize = defaultExportBatchSize
	}
	if batchSize > maxExportBatchSize {
		batchSize = maxExportBatchSize
	}

	cw := &countingWriter{w: w}
	rep := &exportReporter{
		onProgress: req.OnProgress,
		cw:         cw,
	}

	switch format {
	case "sql":
		return c.exportSQL(ctx, p, dbName, req, batchSize, nl, cw, rep)
	case "csv":
		targets, approxTotal, err := c.resolveExportTargets(ctx, p, req)
		if err != nil {
			return err
		}
		if len(targets) != 1 {
			return fmt.Errorf("%w: CSV export requires exactly one table", db.ErrInvalidInput)
		}
		rep.totalTables = 1
		rep.approxTotalRows = approxTotal
		rep.currentTable = targets[0].Schema + "." + targets[0].Name
		rep.emit(true)
		if err := c.exportCSV(ctx, p, targets[0], nl == "\r\n", cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	case "json":
		targets, approxTotal, err := c.resolveExportTargets(ctx, p, req)
		if err != nil {
			return err
		}
		if len(targets) != 1 {
			return fmt.Errorf("%w: JSON export requires exactly one table", db.ErrInvalidInput)
		}
		rep.totalTables = 1
		rep.approxTotalRows = approxTotal
		rep.currentTable = targets[0].Schema + "." + targets[0].Name
		rep.emit(true)
		if err := c.exportJSON(ctx, p, targets[0], nl, cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	default:
		return fmt.Errorf("%w: unsupported export format %q", db.ErrInvalidInput, req.Format)
	}
}

func isPlainSQLNumberLiteral(s string) bool {
	if s == "" {
		return false
	}
	i := 0
	if s[i] == '-' || s[i] == '+' {
		i++
		if i >= len(s) {
			return false
		}
	}
	hasDigit := false
	hasDot := false
	hasExp := false
	for i < len(s) {
		ch := s[i]
		switch {
		case ch >= '0' && ch <= '9':
			hasDigit = true
		case ch == '.' && !hasDot && !hasExp:
			hasDot = true
		case (ch == 'e' || ch == 'E') && hasDigit && !hasExp:
			hasExp = true
			if i+1 < len(s) && (s[i+1] == '+' || s[i+1] == '-') {
				i++
			}
			if i+1 >= len(s) {
				return false
			}
		default:
			return false
		}
		i++
	}
	return hasDigit
}

func writePGRawSQLValue(bw *bufio.Writer, raw []byte, oid uint32) error {
	if raw == nil {
		_, err := bw.WriteString("NULL")
		return err
	}
	switch oid {
	case pgtype.BoolOID:
		s := string(raw)
		if s == "t" || strings.EqualFold(s, "true") {
			_, err := bw.WriteString("true")
			return err
		}
		if s == "f" || strings.EqualFold(s, "false") {
			_, err := bw.WriteString("false")
			return err
		}
		return writePGQuotedText(bw, s)
	case pgtype.Int2OID, pgtype.Int4OID, pgtype.Int8OID, pgtype.Float4OID, pgtype.Float8OID, pgtype.NumericOID, pgtype.OIDOID:
		s := string(raw)
		if isPlainSQLNumberLiteral(s) {
			_, err := bw.WriteString(s)
			return err
		}
		return writePGQuotedText(bw, s)
	case pgtype.ByteaOID:
		if err := writePGQuotedText(bw, string(raw)); err != nil {
			return err
		}
		_, err := bw.WriteString("::bytea")
		return err
	default:
		return writePGQuotedText(bw, string(raw))
	}
}

func fetchExportColumns(ctx context.Context, q queryRunner, relOID uint32) ([]tableExportColumn, bool, bool, error) {
	const qCols = `SELECT a.attname, a.attidentity::text, a.attgenerated::text
		FROM pg_attribute a
		WHERE a.attrelid = $1
		  AND a.attnum > 0
		  AND NOT a.attisdropped
		ORDER BY a.attnum`
	rows, err := q.Query(ctx, qCols, relOID)
	if err != nil {
		return nil, false, false, err
	}
	defer rows.Close()

	var cols []tableExportColumn
	hasAlwaysIdentity := false
	hasGenerated := false
	for rows.Next() {
		var col tableExportColumn
		var ident, generated string
		if err := rows.Scan(&col.Name, &ident, &generated); err != nil {
			return nil, false, false, err
		}
		if generated != "" {
			hasGenerated = true
			continue
		}
		if ident == "a" {
			col.IsIdentityA = true
			hasAlwaysIdentity = true
		}
		cols = append(cols, col)
	}
	return cols, hasAlwaysIdentity, hasGenerated, rows.Err()
}

type ownedSequenceSpec struct {
	PreStmt  string
	PostStmt string
}

func fetchTableOwnedSequences(ctx context.Context, q queryRunner, relOID uint32) ([]ownedSequenceSpec, error) {
	const seqQ = `SELECT ns.nspname,
		       seq.relname,
		       nt.nspname,
		       tbl.relname,
		       a.attname,
		       pg_catalog.format_type(s.seqtypid, NULL),
		       s.seqincrement,
		       s.seqmin,
		       s.seqmax,
		       s.seqstart,
		       s.seqcache,
		       s.seqcycle
		FROM pg_depend d
		JOIN pg_class seq ON seq.oid = d.objid AND seq.relkind = 'S'
		JOIN pg_namespace ns ON ns.oid = seq.relnamespace
		JOIN pg_sequence s ON s.seqrelid = seq.oid
		JOIN pg_class tbl ON tbl.oid = d.refobjid
		JOIN pg_namespace nt ON nt.oid = tbl.relnamespace
		JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
		WHERE d.refobjid = $1
		  AND d.deptype = 'a'
		  AND a.attidentity = ''
		ORDER BY ns.nspname, seq.relname`

	rows, err := q.Query(ctx, seqQ, relOID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []ownedSequenceSpec
	for rows.Next() {
		var seqSch, seqName, tblSch, tblName, colName, dataType string
		var inc, minVal, maxVal, startVal, cacheVal int64
		var cycle bool
		if err := rows.Scan(&seqSch, &seqName, &tblSch, &tblName, &colName, &dataType, &inc, &minVal, &maxVal, &startVal, &cacheVal, &cycle); err != nil {
			return nil, err
		}
		qualSeq := qualifiedRelation(seqSch, seqName)
		cycleClause := "NO CYCLE"
		if cycle {
			cycleClause = "CYCLE"
		}
		pre := fmt.Sprintf("CREATE SEQUENCE IF NOT EXISTS %s AS %s INCREMENT BY %d MINVALUE %d MAXVALUE %d START WITH %d CACHE %d %s;",
			qualSeq, dataType, inc, minVal, maxVal, startVal, cacheVal, cycleClause)
		post := fmt.Sprintf("ALTER SEQUENCE %s OWNED BY %s.%s;",
			qualSeq, qualifiedRelation(tblSch, tblName), QuoteIdentifier(colName))
		out = append(out, ownedSequenceSpec{PreStmt: pre, PostStmt: post})
	}
	return out, rows.Err()
}

func emitReferencedEnums(ctx context.Context, q queryRunner, targets []exportTableTarget, bw *bufio.Writer, nl string) error {
	if len(targets) == 0 {
		return nil
	}
	oids := make([]uint32, len(targets))
	for i, t := range targets {
		oids[i] = t.OID
	}

	const enumQ = `SELECT DISTINCT ns.nspname,
		       t.typname,
		       array_agg(e.enumlabel ORDER BY e.enumsortorder)
		FROM pg_attribute a
		JOIN pg_type t ON t.oid = a.atttypid
		JOIN pg_namespace ns ON ns.oid = t.typnamespace
		JOIN pg_enum e ON e.enumtypid = t.oid
		WHERE a.attrelid = ANY($1)
		  AND a.attnum > 0
		  AND NOT a.attisdropped
		  AND t.typtype = 'e'
		GROUP BY ns.nspname, t.typname
		ORDER BY ns.nspname, t.typname`

	rows, err := q.Query(ctx, enumQ, oids)
	if err != nil {
		return nil
	}
	defer rows.Close()

	wroteHeader := false
	for rows.Next() {
		var sch, typeName string
		var labels []string
		if err := rows.Scan(&sch, &typeName, &labels); err != nil {
			return err
		}
		if !wroteHeader {
			wroteHeader = true
			if err := writeBWLine(bw, nl+"-- Custom ENUM types", nl); err != nil {
				return err
			}
		}
		quotedLabels := make([]string, len(labels))
		for i, lbl := range labels {
			quotedLabels[i] = quoteStringLiteral(lbl)
		}
		stmt := fmt.Sprintf("DO $$ BEGIN CREATE TYPE %s AS ENUM (%s); EXCEPTION WHEN duplicate_object THEN NULL; END $$;",
			qualifiedRelation(sch, typeName),
			strings.Join(quotedLabels, ", "),
		)
		if err := writeBWLine(bw, stmt, nl); err != nil {
			return err
		}
	}
	return rows.Err()
}

func emitSequenceResets(ctx context.Context, q queryRunner, targets []exportTableTarget, bw *bufio.Writer, nl string) error {
	if len(targets) == 0 {
		return nil
	}
	oids := make([]uint32, len(targets))
	for i, t := range targets {
		oids[i] = t.OID
	}

	const seqQ = `SELECT n.nspname, c.relname, a.attname
		FROM pg_attribute a
		JOIN pg_class c ON c.oid = a.attrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
		WHERE a.attrelid = ANY($1)
		  AND a.attnum > 0
		  AND NOT a.attisdropped
		  AND (a.attidentity IN ('a', 'd') OR pg_get_expr(d.adbin, d.adrelid) LIKE 'nextval(%')
		ORDER BY n.nspname, c.relname, a.attnum`

	rows, err := q.Query(ctx, seqQ, oids)
	if err != nil {
		return nil
	}
	defer rows.Close()

	wroteHeader := false
	for rows.Next() {
		var sch, tbl, col string
		if err := rows.Scan(&sch, &tbl, &col); err != nil {
			return err
		}
		if !wroteHeader {
			wroteHeader = true
			if err := writeBWLine(bw, nl+"-- Synchronize sequences", nl); err != nil {
				return err
			}
		}
		qualTbl := qualifiedRelation(sch, tbl)
		stmt := fmt.Sprintf(
			"SELECT pg_catalog.setval(pg_get_serial_sequence(%s, %s), COALESCE((SELECT MAX(%s) FROM %s), 1), (SELECT COUNT(*) > 0 FROM %s));",
			quoteStringLiteral(qualTbl),
			quoteStringLiteral(col),
			QuoteIdentifier(col),
			qualTbl,
			qualTbl,
		)
		if err := writeBWLine(bw, stmt, nl); err != nil {
			return err
		}
	}
	return rows.Err()
}

type copyOutWriter struct {
	bw          *bufio.Writer
	nl          string
	rep         *exportReporter
	stripHeader bool
	sawHeader   bool
	csvMode     bool
	inQuote     bool
	lineBuf     []byte
}

func (w *copyOutWriter) Write(p []byte) (int, error) {
	total := len(p)
	for _, b := range p {
		w.lineBuf = append(w.lineBuf, b)
		if w.csvMode && b == '"' {
			w.inQuote = !w.inQuote
		}
		if b == '\n' && (!w.csvMode || !w.inQuote) {
			line := w.lineBuf[:len(w.lineBuf)-1]
			w.lineBuf = w.lineBuf[:0]
			if w.stripHeader && !w.sawHeader {
				w.sawHeader = true
				continue
			}
			if len(line) > 0 && line[len(line)-1] == '\r' {
				line = line[:len(line)-1]
			}
			if _, err := w.bw.Write(line); err != nil {
				return 0, err
			}
			if _, err := w.bw.WriteString(w.nl); err != nil {
				return 0, err
			}
			if w.rep != nil {
				w.rep.rowWritten()
			}
		}
	}
	return total, nil
}

func (w *copyOutWriter) FlushRemainder() error {
	if len(w.lineBuf) > 0 {
		line := w.lineBuf
		w.lineBuf = nil
		if w.stripHeader && !w.sawHeader {
			w.sawHeader = true
			return nil
		}
		if _, err := w.bw.Write(line); err != nil {
			return err
		}
		if _, err := w.bw.WriteString(w.nl); err != nil {
			return err
		}
		if w.rep != nil {
			w.rep.rowWritten()
		}
	}
	return nil
}

func (c *Conn) exportSQL(
	ctx context.Context,
	p *pgxpool.Pool,
	dbName string,
	req db.ExportRequest,
	batchSize int,
	nl string,
	w io.Writer,
	rep *exportReporter,
) error {
	insertMode, err := normalizePGInsertMode(req.InsertMode)
	if err != nil {
		return err
	}

	dropTable := boolOrDefault(req.DropTable, true)
	disableFK := boolOrDefault(req.DisableForeignKeys, false)
	completeInserts := boolOrDefault(req.CompleteInserts, true)
	resetSequences := boolOrDefault(req.ResetSequences, true)

	conn, err := p.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("postgres: acquire export connection: %w", err)
	}
	defer conn.Release()

	var (
		q  queryRunner = conn
		tx pgx.Tx
	)
	if req.SingleTransaction {
		tx, err = conn.BeginTx(ctx, pgx.TxOptions{
			IsoLevel:   pgx.RepeatableRead,
			AccessMode: pgx.ReadOnly,
		})
		if err != nil {
			return fmt.Errorf("postgres: begin export snapshot tx: %w", err)
		}
		defer func() { _ = tx.Rollback(context.Background()) }()
		q = tx
	}

	targets, approxTotal, err := c.resolveExportTargets(ctx, q, req)
	if err != nil {
		return err
	}
	rep.totalTables = len(targets)
	rep.approxTotalRows = approxTotal
	rep.emit(true)

	bw := bufio.NewWriterSize(w, exportBufferSize)
	rep.buffered = bw.Buffered
	defer func() { rep.buffered = nil }()

	if err := writeBWLine(bw, fmt.Sprintf("-- WooDB PostgreSQL Export (%s)", time.Now().UTC().Format(time.RFC3339)), nl); err != nil {
		return err
	}
	if err := writeBWLine(bw, fmt.Sprintf("-- Database: %s", QuoteIdentifier(dbName)), nl); err != nil {
		return err
	}
	if err := writeBWLine(bw, "SET client_encoding = 'UTF8';", nl); err != nil {
		return err
	}
	if err := writeBWLine(bw, "SET standard_conforming_strings = on;", nl); err != nil {
		return err
	}
	if disableFK {
		if err := writeBWLine(bw, "-- Note: session_replication_role = 'replica' requires superuser/rds_superuser privileges", nl); err != nil {
			return err
		}
		if err := writeBWLine(bw, "SET session_replication_role = 'replica';", nl); err != nil {
			return err
		}
	}
	if req.SingleTransaction {
		if err := writeBWLine(bw, "BEGIN;", nl); err != nil {
			return err
		}
	}

	var allPostData []string

	if req.IncludeStructure {
		if req.CreateSchema {
			seenSch := make(map[string]bool)
			for _, t := range targets {
				if t.Schema != "" && t.Schema != "pg_catalog" && !seenSch[t.Schema] {
					seenSch[t.Schema] = true
					if err := writeBWLine(bw, fmt.Sprintf("CREATE SCHEMA IF NOT EXISTS %s;", QuoteIdentifier(t.Schema)), nl); err != nil {
						return err
					}
				}
			}
		}
		if err := emitReferencedEnums(ctx, q, targets, bw, nl); err != nil {
			return err
		}
	}

	for _, t := range targets {
		if err := ctx.Err(); err != nil {
			return err
		}
		rep.currentTable = t.Schema + "." + t.Name
		rep.emit(true)

		if req.IncludeStructure {
			if err := writeBWLine(bw, fmt.Sprintf("%s-- Structure for table %s", nl, qualifiedRelation(t.Schema, t.Name)), nl); err != nil {
				return err
			}
			if dropTable {
				dropStmt := fmt.Sprintf("DROP TABLE IF EXISTS %s", qualifiedRelation(t.Schema, t.Name))
				if req.DropCascade {
					dropStmt += " CASCADE"
				}
				if err := writeBWLine(bw, dropStmt+";", nl); err != nil {
					return err
				}
			}
			ownedSeqs, seqErr := fetchTableOwnedSequences(ctx, q, t.OID)
			if seqErr != nil {
				return seqErr
			}
			for _, seqSpec := range ownedSeqs {
				if err := writeBWLine(bw, seqSpec.PreStmt, nl); err != nil {
					return err
				}
			}
			preData, postData, err := synthesizeTableDDLParts(ctx, q, t.OID, t.Schema, t.Name, t.PartKey, t.Comment, req.CreateIfNotExists, true)
			if err != nil {
				return err
			}
			for _, stmt := range preData {
				if err := writeBWLine(bw, stmt, nl); err != nil {
					return err
				}
			}
			for _, seqSpec := range ownedSeqs {
				if err := writeBWLine(bw, seqSpec.PostStmt, nl); err != nil {
					return err
				}
			}
			allPostData = append(allPostData, postData...)
		}

		if req.IncludeData {
			if insertMode == "copy" {
				if err := streamPGCopyData(ctx, q, conn, t, nl, bw, rep); err != nil {
					return err
				}
			} else {
				if err := streamPGTableInserts(ctx, q, t, batchSize, nl, insertMode == "on_conflict_nothing", completeInserts, bw, rep); err != nil {
					return err
				}
			}
		}

		if err := bw.Flush(); err != nil {
			return err
		}
		rep.tablesDone++
		rep.emit(true)
	}

	if req.IncludeStructure && len(allPostData) > 0 {
		if err := writeBWLine(bw, nl+"-- Indexes and Foreign Keys", nl); err != nil {
			return err
		}
		for _, stmt := range allPostData {
			if err := writeBWLine(bw, stmt, nl); err != nil {
				return err
			}
		}
	}

	if req.IncludeData && resetSequences {
		if err := emitSequenceResets(ctx, q, targets, bw, nl); err != nil {
			return err
		}
	}

	if req.SingleTransaction {
		if err := writeBWLine(bw, nl+"COMMIT;", nl); err != nil {
			return err
		}
	}
	if disableFK {
		if err := writeBWLine(bw, nl+"SET session_replication_role = 'origin';", nl); err != nil {
			return err
		}
	}

	if err := bw.Flush(); err != nil {
		return err
	}
	rep.emit(true)
	return nil
}

func streamPGCopyData(ctx context.Context, q queryRunner, conn *pgxpool.Conn, t exportTableTarget, nl string, bw *bufio.Writer, rep *exportReporter) error {
	cols, _, _, err := fetchExportColumns(ctx, q, t.OID)
	if err != nil {
		return err
	}
	if len(cols) == 0 {
		return nil
	}
	quotedCols := make([]string, len(cols))
	for i, c := range cols {
		quotedCols[i] = QuoteIdentifier(c.Name)
	}
	colList := strings.Join(quotedCols, ", ")
	qualTbl := qualifiedRelation(t.Schema, t.Name)

	if err := writeBWLine(bw, fmt.Sprintf("%sCOPY %s (%s) FROM stdin;", nl, qualTbl, colList), nl); err != nil {
		return err
	}
	cw := &copyOutWriter{bw: bw, nl: nl, rep: rep, csvMode: true}
	copySQL := fmt.Sprintf("COPY (SELECT %s FROM %s) TO STDOUT", colList, qualTbl)
	if _, err := conn.Conn().PgConn().CopyTo(ctx, cw, copySQL); err != nil {
		return fmt.Errorf("postgres: copy export %s: %w", qualTbl, err)
	}
	if err := cw.FlushRemainder(); err != nil {
		return err
	}
	return writeBWLine(bw, `\.`, nl)
}

func streamPGTableInserts(
	ctx context.Context,
	q queryRunner,
	t exportTableTarget,
	batchSize int,
	nl string,
	onConflictDoNothing bool,
	completeInserts bool,
	bw *bufio.Writer,
	rep *exportReporter,
) error {
	exportCols, hasAlwaysIdentity, hasGenerated, err := fetchExportColumns(ctx, q, t.OID)
	if err != nil {
		return err
	}
	if len(exportCols) == 0 {
		return nil
	}

	quotedCols := make([]string, len(exportCols))
	for i, col := range exportCols {
		quotedCols[i] = QuoteIdentifier(col.Name)
	}
	selectSQL := fmt.Sprintf("SELECT %s FROM %s", strings.Join(quotedCols, ", "), qualifiedRelation(t.Schema, t.Name))

	rows, err := q.Query(ctx, selectSQL, pgx.QueryResultFormats{pgx.TextFormatCode})
	if err != nil {
		return fmt.Errorf("postgres: export select %s.%s: %w", t.Schema, t.Name, err)
	}
	defer rows.Close()

	fds := rows.FieldDescriptions()
	if len(fds) == 0 {
		return nil
	}

	qualTbl := qualifiedRelation(t.Schema, t.Name)
	overriding := ""
	if hasAlwaysIdentity {
		overriding = " OVERRIDING SYSTEM VALUE"
	}
	var insertPrefix string
	if completeInserts || hasGenerated {
		insertPrefix = fmt.Sprintf("INSERT INTO %s (%s)%s VALUES%s", qualTbl, strings.Join(quotedCols, ", "), overriding, nl)
	} else {
		insertPrefix = fmt.Sprintf("INSERT INTO %s%s VALUES%s", qualTbl, overriding, nl)
	}
	insertSuffix := ";"
	if onConflictDoNothing {
		insertSuffix = " ON CONFLICT DO NOTHING;"
	}

	inBatch := 0
	var rowCount int64

	for rows.Next() {
		if rowCount&255 == 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
		}
		rowCount++

		rawVals := rows.RawValues()

		if inBatch == 0 {
			if _, err := bw.WriteString(nl); err != nil {
				return err
			}
			if _, err := bw.WriteString(insertPrefix); err != nil {
				return err
			}
		} else {
			if _, err := bw.WriteString(","); err != nil {
				return err
			}
			if _, err := bw.WriteString(nl); err != nil {
				return err
			}
		}

		if _, err := bw.WriteString("  ("); err != nil {
			return err
		}
		for i, fd := range fds {
			if i > 0 {
				if _, err := bw.WriteString(", "); err != nil {
					return err
				}
			}
			var raw []byte
			if i < len(rawVals) {
				raw = rawVals[i]
			}
			if err := writePGRawSQLValue(bw, raw, fd.DataTypeOID); err != nil {
				return err
			}
		}
		if err := bw.WriteByte(')'); err != nil {
			return err
		}
		inBatch++
		if rep != nil {
			rep.rowWritten()
		}

		if inBatch >= batchSize {
			if _, err := bw.WriteString(insertSuffix); err != nil {
				return err
			}
			if _, err := bw.WriteString(nl); err != nil {
				return err
			}
			inBatch = 0
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if inBatch > 0 {
		if _, err := bw.WriteString(insertSuffix); err != nil {
			return err
		}
		if _, err := bw.WriteString(nl); err != nil {
			return err
		}
	}
	return nil
}

func (c *Conn) exportCSV(ctx context.Context, p *pgxpool.Pool, t exportTableTarget, useCRLF bool, w io.Writer, rep *exportReporter) error {
	conn, err := p.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("postgres: acquire csv export conn: %w", err)
	}
	defer conn.Release()

	bw := bufio.NewWriterSize(w, exportBufferSize)
	if rep != nil {
		rep.buffered = bw.Buffered
		defer func() { rep.buffered = nil }()
	}

	nl := "\n"
	if useCRLF {
		nl = "\r\n"
	}

	cw := &copyOutWriter{bw: bw, nl: nl, rep: rep, csvMode: true}
	qualTbl := qualifiedRelation(t.Schema, t.Name)
	copySQL := fmt.Sprintf("COPY %s TO STDOUT WITH (FORMAT csv, HEADER true)", qualTbl)
	if _, err := conn.Conn().PgConn().CopyTo(ctx, cw, copySQL); err != nil {
		return fmt.Errorf("postgres: export csv %s: %w", qualTbl, err)
	}
	if err := cw.FlushRemainder(); err != nil {
		return err
	}
	if rep != nil && rep.rowsExported > 0 {
		rep.rowsExported--
	}
	return bw.Flush()
}

func (c *Conn) exportJSON(ctx context.Context, p *pgxpool.Pool, t exportTableTarget, nl string, w io.Writer, rep *exportReporter) error {
	qualTbl := qualifiedRelation(t.Schema, t.Name)
	rows, err := p.Query(ctx, "SELECT * FROM "+qualTbl)
	if err != nil {
		return fmt.Errorf("postgres: export json %s: %w", qualTbl, err)
	}
	defer rows.Close()

	cols := buildResultColumns(rows.FieldDescriptions(), rows.TypeMap())

	bw := bufio.NewWriterSize(w, exportBufferSize)
	if rep != nil {
		rep.buffered = bw.Buffered
		defer func() { rep.buffered = nil }()
	}
	if _, err := bw.WriteString("[" + nl); err != nil {
		return err
	}

	first := true
	rowMap := make(map[string]any, len(cols))
	var rowCount int64
	for rows.Next() {
		if rowCount&255 == 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
		}
		rowCount++

		vals, err := rows.Values()
		if err != nil {
			return err
		}
		for i, col := range cols {
			var raw any
			if i < len(vals) {
				raw = vals[i]
			}
			rowMap[col.Name] = normalizePGValue(raw, col)
		}
		encoded, err := json.Marshal(rowMap)
		if err != nil {
			return err
		}
		if !first {
			if _, err := bw.WriteString("," + nl); err != nil {
				return err
			}
		}
		first = false
		if _, err := bw.WriteString("  "); err != nil {
			return err
		}
		if _, err := bw.Write(encoded); err != nil {
			return err
		}
		if rep != nil {
			rep.rowWritten()
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if _, err := bw.WriteString(nl + "]" + nl); err != nil {
		return err
	}
	return bw.Flush()
}

func openOptionalGzipReader(r io.Reader) (*countingReader, io.Reader, func(), error) {
	cr := &countingReader{r: r}
	br := bufio.NewReaderSize(cr, 64*1024)
	hdr, err := br.Peek(2)
	if err == nil && len(hdr) == 2 && hdr[0] == 0x1f && hdr[1] == 0x8b {
		gz, gzErr := gzip.NewReader(br)
		if gzErr != nil {
			return cr, nil, func() {}, fmt.Errorf("open gzip stream: %w", gzErr)
		}
		return cr, gz, func() { _ = gz.Close() }, nil
	}
	return cr, br, func() {}, nil
}

func (c *Conn) ImportSQL(ctx context.Context, database string, r io.Reader, totalBytes int64, stopOnError bool, onProgress func(db.ImportProgress)) error {
	dbName, err := validateIdentifier(database)
	if err != nil {
		return err
	}

	cr, stream, closeStream, err := openOptionalGzipReader(r)
	if err != nil {
		return err
	}
	defer closeStream()

	p, err := c.poolForDB(ctx, dbName)
	if err != nil {
		return err
	}
	conn, err := p.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("postgres: acquire connection for import: %w", err)
	}
	defer resetPooledConn(conn)

	if schemaName := strings.TrimSpace(db.SchemaFromContext(ctx)); schemaName != "" {
		validSch, err := validateIdentifier(schemaName)
		if err != nil {
			return err
		}
		spSQL := fmt.Sprintf("SET search_path TO %s, public", QuoteIdentifier(validSch))
		if validSch == defaultSchema {
			spSQL = "SET search_path TO public"
		}
		if _, err := conn.Exec(ctx, spSQL); err != nil {
			return fmt.Errorf("postgres: set search_path: %w", err)
		}
	}

	processed := 0
	var rowsAffected int64
	lastEmit := time.Now()
	inExplicitTx := false

	emit := func(phase, errMsg string) {
		if onProgress == nil {
			return
		}
		onProgress(db.ImportProgress{
			Phase:        phase,
			Processed:    processed,
			RowsAffected: rowsAffected,
			BytesRead:    cr.Count(),
			TotalBytes:   totalBytes,
			Error:        errMsg,
		})
	}

	ctrl := db.ImportControllerFromContext(ctx)
	waitCtrl := func() error {
		if ctrl != nil {
			return ctrl.Wait(ctx, func() { emit("paused", "") }, func() { emit("running", "") })
		}
		return ctx.Err()
	}

	err = readPGImportStream(
		stream,
		func(stmt string) error {
			if waitErr := waitCtrl(); waitErr != nil {
				return waitErr
			}
			kw := firstKeyword(stmt)
			useSavepoint := !stopOnError && inExplicitTx && kw != "COMMIT" && kw != "END" && kw != "ROLLBACK" && kw != "ABORT"
			if useSavepoint {
				_, _ = conn.Exec(ctx, "SAVEPOINT woodb_import_sp")
			}

			tag, execErr := conn.Exec(ctx, stmt)
			processed++
			if execErr != nil {
				if useSavepoint {
					_, _ = conn.Exec(ctx, "ROLLBACK TO SAVEPOINT woodb_import_sp")
				}
				if stopOnError {
					return fmt.Errorf("statement #%d failed: %w", processed, execErr)
				}
			} else {
				if useSavepoint {
					_, _ = conn.Exec(ctx, "RELEASE SAVEPOINT woodb_import_sp")
				}
				switch kw {
				case "BEGIN", "START":
					inExplicitTx = true
				case "COMMIT", "END", "ROLLBACK", "ABORT":
					inExplicitTx = false
				}
				if aff := tag.RowsAffected(); aff > 0 {
					rowsAffected += aff
				}
			}

			if processed%10 == 0 || time.Since(lastEmit) >= 200*time.Millisecond {
				emit("running", "")
				lastEmit = time.Now()
			}
			return nil
		},
		func(copySQL string, data io.Reader) error {
			if waitErr := waitCtrl(); waitErr != nil {
				return waitErr
			}
			useSavepoint := !stopOnError && inExplicitTx
			if useSavepoint {
				_, _ = conn.Exec(ctx, "SAVEPOINT woodb_import_sp")
			}
			tag, copyErr := conn.Conn().PgConn().CopyFrom(ctx, data, copySQL)
			processed++
			if copyErr != nil {
				if useSavepoint {
					_, _ = conn.Exec(ctx, "ROLLBACK TO SAVEPOINT woodb_import_sp")
				}
				if stopOnError {
					return fmt.Errorf("COPY statement #%d failed: %w", processed, copyErr)
				}
			} else {
				if useSavepoint {
					_, _ = conn.Exec(ctx, "RELEASE SAVEPOINT woodb_import_sp")
				}
				if aff := tag.RowsAffected(); aff > 0 {
					rowsAffected += aff
				}
			}
			emit("running", "")
			lastEmit = time.Now()
			return nil
		},
	)
	if err != nil {
		emit("error", err.Error())
		return err
	}

	emit("done", "")
	return nil
}

func (c *Conn) ImportCSV(ctx context.Context, database, table string, r io.Reader, totalBytes int64, hasHeader bool, onProgress func(db.ImportProgress)) error {
	schemaName := resolveSchema(ctx, "")
	sch, tbl, err := parseTableRef(table, schemaName)
	if err != nil {
		return err
	}
	schema, err := c.GetTableSchema(db.WithSchema(ctx, sch), database, tbl)
	if err != nil {
		return err
	}

	cr, stream, closeStream, err := openOptionalGzipReader(r)
	if err != nil {
		return err
	}
	defer closeStream()

	csvReader := csv.NewReader(stream)
	csvReader.ReuseRecord = false

	validCols := schemaColumnSet(schema)
	var targetCols []string

	if hasHeader {
		hdr, err := csvReader.Read()
		if err != nil {
			if errors.Is(err, io.EOF) {
				return fmt.Errorf("%w: CSV file is empty", db.ErrInvalidInput)
			}
			return fmt.Errorf("postgres: read CSV header: %w", err)
		}
		for _, h := range hdr {
			col := strings.TrimSpace(h)
			if !validCols[col] {
				return fmt.Errorf("%w: CSV header column %q not found in %s.%s", db.ErrInvalidInput, col, schema.Schema, schema.Name)
			}
			targetCols = append(targetCols, col)
		}
	} else {
		for _, col := range schema.Columns {
			targetCols = append(targetCols, col.Name)
		}
	}

	if len(targetCols) == 0 {
		return fmt.Errorf("%w: no target columns for CSV import", db.ErrInvalidInput)
	}

	quotedCols := make([]string, len(targetCols))
	for i, col := range targetCols {
		quotedCols[i] = QuoteIdentifier(col)
	}
	copySQL := fmt.Sprintf("COPY %s (%s) FROM STDIN WITH (FORMAT csv)",
		qualifiedRelation(schema.Schema, schema.Name),
		strings.Join(quotedCols, ", "),
	)

	p, err := c.poolForDB(ctx, database)
	if err != nil {
		return err
	}
	conn, err := p.Acquire(ctx)
	if err != nil {
		return fmt.Errorf("postgres: acquire csv import connection: %w", err)
	}
	defer conn.Release()

	tx, err := conn.Begin(ctx)
	if err != nil {
		return fmt.Errorf("postgres: begin csv import tx: %w", err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	processed := 0
	var rowsAffected int64
	lastEmit := time.Now()
	batch := make([][]string, 0, csvImportBatchSize)

	emit := func(phase, errMsg string) {
		if onProgress == nil {
			return
		}
		onProgress(db.ImportProgress{
			Phase:        phase,
			Processed:    processed,
			RowsAffected: rowsAffected,
			BytesRead:    cr.Count(),
			TotalBytes:   totalBytes,
			Error:        errMsg,
		})
	}

	ctrl := db.ImportControllerFromContext(ctx)
	flushBatch := func() error {
		if len(batch) == 0 {
			return nil
		}
		var buf bytes.Buffer
		cw := csv.NewWriter(&buf)
		for _, rec := range batch {
			if err := cw.Write(rec); err != nil {
				return err
			}
		}
		cw.Flush()
		if err := cw.Error(); err != nil {
			return err
		}
		tag, copyErr := tx.Conn().PgConn().CopyFrom(ctx, &buf, copySQL)
		if copyErr != nil {
			return fmt.Errorf("postgres: csv copy batch failed: %w", copyErr)
		}
		rowsAffected += tag.RowsAffected()
		batch = batch[:0]
		return nil
	}

	for {
		if ctrl != nil {
			if waitErr := ctrl.Wait(ctx, func() { emit("paused", "") }, func() { emit("running", "") }); waitErr != nil {
				emit("error", waitErr.Error())
				return waitErr
			}
		} else if err := ctx.Err(); err != nil {
			emit("error", err.Error())
			return err
		}

		rec, readErr := csvReader.Read()
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			emit("error", readErr.Error())
			return fmt.Errorf("postgres: parse CSV row: %w", readErr)
		}
		if len(rec) != len(targetCols) {
			err := fmt.Errorf("%w: CSV row %d has %d columns, expected %d", db.ErrInvalidInput, processed+1, len(rec), len(targetCols))
			emit("error", err.Error())
			return err
		}

		processed++
		batch = append(batch, rec)

		if len(batch) >= csvImportBatchSize {
			if err := flushBatch(); err != nil {
				emit("error", err.Error())
				return err
			}
			if time.Since(lastEmit) >= 200*time.Millisecond {
				emit("running", "")
				lastEmit = time.Now()
			}
		}
	}

	if err := flushBatch(); err != nil {
		emit("error", err.Error())
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		emit("error", err.Error())
		return fmt.Errorf("postgres: commit csv import tx: %w", err)
	}

	emit("done", "")
	return nil
}
