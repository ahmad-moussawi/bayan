package mysql

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"woodb/internal/db"
)

const (
	defaultExportBatchSize = 250
	maxExportBatchSize     = 2000
	csvImportBatchSize     = 200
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

func (c *countingReader) Count() int64 {
	return c.n.Load()
}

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

func (c *countingWriter) Count() int64 {
	return c.n.Load()
}

type exportReporter struct {
	onProgress      func(db.ExportProgress)
	cw              *countingWriter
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
	now := time.Now()
	if !force && r.rowsSinceEmit < 250 && now.Sub(r.lastEmit) < 120*time.Millisecond {
		return
	}
	r.lastEmit = now
	r.rowsSinceEmit = 0
	r.onProgress(db.ExportProgress{
		Phase:           "running",
		CurrentTable:    r.currentTable,
		TablesDone:      r.tablesDone,
		TotalTables:     r.totalTables,
		RowsExported:    r.rowsExported,
		ApproxTotalRows: r.approxTotalRows,
		BytesWritten:    r.cw.Count(),
	})
}

func (r *exportReporter) rowWritten() {
	if r == nil {
		return
	}
	r.rowsExported++
	r.rowsSinceEmit++
	r.emit(false)
}

func formatSQLLiteral(val any, isBinary bool) string {
	if val == nil {
		return "NULL"
	}
	switch v := val.(type) {
	case []byte:
		if isBinary || !utf8.Valid(v) {
			if len(v) == 0 {
				return "''"
			}
			return "0x" + hex.EncodeToString(v)
		}
		return quoteSQLString(string(v))
	case string:
		return quoteSQLString(v)
	case bool:
		if v {
			return "1"
		}
		return "0"
	case int:
		return strconv.Itoa(v)
	case int8:
		return strconv.FormatInt(int64(v), 10)
	case int16:
		return strconv.FormatInt(int64(v), 10)
	case int32:
		return strconv.FormatInt(int64(v), 10)
	case int64:
		return strconv.FormatInt(v, 10)
	case uint:
		return strconv.FormatUint(uint64(v), 10)
	case uint8:
		return strconv.FormatUint(uint64(v), 10)
	case uint16:
		return strconv.FormatUint(uint64(v), 10)
	case uint32:
		return strconv.FormatUint(uint64(v), 10)
	case uint64:
		return strconv.FormatUint(v, 10)
	case float32:
		return strconv.FormatFloat(float64(v), 'f', -1, 32)
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case time.Time:
		return "'" + v.Format("2006-01-02 15:04:05") + "'"
	default:
		return quoteSQLString(fmt.Sprint(v))
	}
}

func quoteSQLString(s string) string {
	var sb strings.Builder
	sb.Grow(len(s) + 4)
	sb.WriteByte('\'')
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '\\':
			sb.WriteString(`\\`)
		case '\'':
			sb.WriteString(`''`)
		case '\n':
			sb.WriteString(`\n`)
		case '\r':
			sb.WriteString(`\r`)
		case '\x00':
			sb.WriteString(`\0`)
		default:
			sb.WriteByte(s[i])
		}
	}
	sb.WriteByte('\'')
	return sb.String()
}

func scanRawRowValues(rows *sql.Rows, cols []db.ResultColumn) ([]any, error) {
	dest := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}
	return dest, nil
}

func normalizeLineEnding(le string) string {
	if strings.EqualFold(strings.TrimSpace(le), "crlf") {
		return "\r\n"
	}
	return "\n"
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

	tables := make([]string, 0, len(req.Tables))
	for _, t := range req.Tables {
		validTbl, err := validateIdentifier(t)
		if err != nil {
			return err
		}
		tables = append(tables, validTbl)
	}
	var approxTotalRows int64
	if len(tables) == 0 || req.OnProgress != nil {
		objs, listErr := c.ListObjects(ctx, dbName)
		if listErr != nil {
			if len(tables) == 0 {
				return listErr
			}
		} else {
			selected := make(map[string]bool, len(tables))
			for _, tbl := range tables {
				selected[tbl] = true
			}
			for _, o := range objs.Objects {
				if o.Type != "table" {
					continue
				}
				if len(tables) == 0 {
					tables = append(tables, o.Name)
					approxTotalRows += o.Rows
				} else if selected[o.Name] {
					approxTotalRows += o.Rows
				}
			}
		}
	}

	cw := &countingWriter{w: w}
	rep := &exportReporter{
		onProgress:      req.OnProgress,
		cw:              cw,
		totalTables:     len(tables),
		approxTotalRows: approxTotalRows,
	}
	rep.emit(true)

	nl := normalizeLineEnding(req.LineEnding)
	batchSize := req.BatchSize
	if batchSize <= 0 {
		batchSize = defaultExportBatchSize
	}
	if batchSize > maxExportBatchSize {
		batchSize = maxExportBatchSize
	}

	switch format {
	case "sql":
		return c.exportSQL(ctx, dbName, tables, req, batchSize, nl, cw, rep)
	case "csv":
		if len(tables) != 1 {
			return fmt.Errorf("%w: CSV export requires exactly one table", db.ErrInvalidInput)
		}
		rep.currentTable = tables[0]
		rep.emit(true)
		if err := c.exportCSV(ctx, dbName, tables[0], nl == "\r\n", cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	case "json":
		if len(tables) != 1 {
			return fmt.Errorf("%w: JSON export requires exactly one table", db.ErrInvalidInput)
		}
		rep.currentTable = tables[0]
		rep.emit(true)
		if err := c.exportJSON(ctx, dbName, tables[0], nl, cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	default:
		return fmt.Errorf("%w: unsupported export format %q", db.ErrInvalidInput, req.Format)
	}
}

var (
	reCreateTablePrefix = regexp.MustCompile(`(?is)^CREATE\s+(TEMPORARY\s+)?TABLE\s+`)
	reCreateIfNotExists = regexp.MustCompile(`(?is)^CREATE\s+(TEMPORARY\s+)?TABLE\s+IF\s+NOT\s+EXISTS\b`)
	reTrailingAutoInc   = regexp.MustCompile(`(?i)\s+AUTO_INCREMENT=\d+`)
)

func boolOrDefault(ptr *bool, def bool) bool {
	if ptr == nil {
		return def
	}
	return *ptr
}

func transformCreateTableDDL(ddl string, ifNotExists bool, includeAutoInc bool) string {
	out := ddl
	if ifNotExists && !reCreateIfNotExists.MatchString(out) {
		out = reCreateTablePrefix.ReplaceAllString(out, "CREATE ${1}TABLE IF NOT EXISTS ")
	}
	if !includeAutoInc {
		if idx := strings.LastIndex(out, ")"); idx != -1 {
			head := out[:idx+1]
			tail := reTrailingAutoInc.ReplaceAllString(out[idx+1:], "")
			out = head + tail
		}
	}
	return out
}

func normalizeInsertKeyword(insertMode string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(insertMode)) {
	case "", "insert":
		return "INSERT INTO", nil
	case "insert_ignore", "ignore":
		return "INSERT IGNORE INTO", nil
	case "replace":
		return "REPLACE INTO", nil
	default:
		return "", fmt.Errorf("%w: unsupported insertMode %q", db.ErrInvalidInput, insertMode)
	}
}

func (c *Conn) exportSQL(ctx context.Context, dbName string, tables []string, req db.ExportRequest, batchSize int, nl string, w io.Writer, rep *exportReporter) error {
	insertKeyword, err := normalizeInsertKeyword(req.InsertMode)
	if err != nil {
		return err
	}

	dropTable := boolOrDefault(req.DropTable, true)
	disableFK := boolOrDefault(req.DisableForeignKeys, true)
	completeInserts := boolOrDefault(req.CompleteInserts, true)
	includeAutoInc := boolOrDefault(req.IncludeAutoInc, true)

	bw := bufio.NewWriterSize(w, 64*1024)
	writeLine := func(s string) error {
		if _, err := bw.WriteString(s); err != nil {
			return err
		}
		_, err := bw.WriteString(nl)
		return err
	}

	if err := writeLine(fmt.Sprintf("-- WooDB SQL Export (%s)", time.Now().UTC().Format(time.RFC3339))); err != nil {
		return err
	}
	if err := writeLine(fmt.Sprintf("-- Database: %s%s", QuoteIdentifier(dbName), nl)); err != nil {
		return err
	}
	if disableFK {
		if err := writeLine("SET FOREIGN_KEY_CHECKS=0;"); err != nil {
			return err
		}
	}
	if req.CreateDatabase {
		if err := writeLine(fmt.Sprintf("CREATE DATABASE IF NOT EXISTS %s;", QuoteIdentifier(dbName))); err != nil {
			return err
		}
		if err := writeLine(fmt.Sprintf("USE %s;", QuoteIdentifier(dbName))); err != nil {
			return err
		}
	}
	if req.SingleTransaction {
		if err := writeLine("START TRANSACTION;"); err != nil {
			return err
		}
	}

	for _, tbl := range tables {
		if err := ctx.Err(); err != nil {
			return err
		}
		rep.currentTable = tbl
		rep.emit(true)
		if req.IncludeStructure {
			ddl, err := c.ShowCreateTable(ctx, dbName, tbl)
			if err != nil {
				return err
			}
			if err := writeLine(fmt.Sprintf("%s-- Structure for table %s", nl, QuoteIdentifier(tbl))); err != nil {
				return err
			}
			if dropTable {
				if err := writeLine(fmt.Sprintf("DROP TABLE IF EXISTS %s;", QuoteIdentifier(tbl))); err != nil {
					return err
				}
			}
			formattedDDL := transformCreateTableDDL(ddl, req.CreateIfNotExists, includeAutoInc)
			if err := writeLine(formattedDDL + ";"); err != nil {
				return err
			}
		}

		if req.IncludeData {
			if req.LockTables {
				if err := writeLine(fmt.Sprintf("%sLOCK TABLES %s WRITE;", nl, QuoteIdentifier(tbl))); err != nil {
					return err
				}
			}
			if err := c.streamTableInserts(ctx, dbName, tbl, batchSize, nl, insertKeyword, completeInserts, bw, rep); err != nil {
				return err
			}
			if req.LockTables {
				if err := writeLine("UNLOCK TABLES;"); err != nil {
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

	if req.SingleTransaction {
		if err := writeLine(nl + "COMMIT;"); err != nil {
			return err
		}
	}
	if disableFK {
		if err := writeLine(nl + "SET FOREIGN_KEY_CHECKS=1;"); err != nil {
			return err
		}
	}
	if err := bw.Flush(); err != nil {
		return err
	}
	rep.emit(true)
	return nil
}

func (c *Conn) streamTableInserts(ctx context.Context, dbName, tbl string, batchSize int, nl string, insertKeyword string, completeInserts bool, bw *bufio.Writer, rep *exportReporter) error {
	rows, err := c.db.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
	if err != nil {
		return fmt.Errorf("mysql: export select %s.%s: %w", dbName, tbl, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return err
	}
	cols := buildResultColumns(colTypes)
	if len(cols) == 0 {
		return nil
	}

	var insertPrefix string
	if completeInserts {
		quotedCols := make([]string, len(cols))
		for i, col := range cols {
			quotedCols[i] = QuoteIdentifier(col.Name)
		}
		insertPrefix = fmt.Sprintf("%s %s (%s) VALUES%s", insertKeyword, QuoteIdentifier(tbl), strings.Join(quotedCols, ", "), nl)
	} else {
		insertPrefix = fmt.Sprintf("%s %s VALUES%s", insertKeyword, QuoteIdentifier(tbl), nl)
	}

	inBatch := 0
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		rawVals, err := scanRawRowValues(rows, cols)
		if err != nil {
			return err
		}
		if inBatch == 0 {
			if _, err := bw.WriteString(nl + insertPrefix); err != nil {
				return err
			}
		} else {
			if _, err := bw.WriteString("," + nl); err != nil {
				return err
			}
		}

		literals := make([]string, len(cols))
		for i, val := range rawVals {
			literals[i] = formatSQLLiteral(val, cols[i].IsBinary)
		}
		if _, err := bw.WriteString("  (" + strings.Join(literals, ", ") + ")"); err != nil {
			return err
		}
		inBatch++
		rep.rowWritten()

		if inBatch >= batchSize {
			if _, err := bw.WriteString(";" + nl); err != nil {
				return err
			}
			inBatch = 0
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if inBatch > 0 {
		if _, err := bw.WriteString(";" + nl); err != nil {
			return err
		}
	}
	return nil
}

func (c *Conn) exportCSV(ctx context.Context, dbName, tbl string, useCRLF bool, w io.Writer, rep *exportReporter) error {
	rows, err := c.db.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
	if err != nil {
		return fmt.Errorf("mysql: export csv %s.%s: %w", dbName, tbl, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return err
	}
	cols := buildResultColumns(colTypes)

	cw := csv.NewWriter(w)
	cw.UseCRLF = useCRLF

	header := make([]string, len(cols))
	for i, col := range cols {
		header[i] = col.Name
	}
	if err := cw.Write(header); err != nil {
		return err
	}

	record := make([]string, len(cols))
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		vals, err := scanRowValues(rows, cols)
		if err != nil {
			return err
		}
		for i, v := range vals {
			if v == nil {
				record[i] = ""
			} else {
				record[i] = fmt.Sprint(v)
			}
		}
		if err := cw.Write(record); err != nil {
			return err
		}
		rep.rowWritten()
	}
	if err := rows.Err(); err != nil {
		return err
	}
	cw.Flush()
	return cw.Error()
}

func (c *Conn) exportJSON(ctx context.Context, dbName, tbl string, nl string, w io.Writer, rep *exportReporter) error {
	rows, err := c.db.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
	if err != nil {
		return fmt.Errorf("mysql: export json %s.%s: %w", dbName, tbl, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return err
	}
	cols := buildResultColumns(colTypes)
	return writeJSONRowsStream(ctx, rows, cols, nl, w, rep)
}

func writeJSONRowsStream(ctx context.Context, rows *sql.Rows, cols []db.ResultColumn, nl string, w io.Writer, rep *exportReporter) error {
	bw := bufio.NewWriterSize(w, 64*1024)
	if _, err := bw.WriteString("[" + nl); err != nil {
		return err
	}

	first := true
	rowMap := make(map[string]any, len(cols))
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		vals, err := scanRowValues(rows, cols)
		if err != nil {
			return err
		}
		for i, col := range cols {
			rowMap[col.Name] = vals[i]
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
		rep.rowWritten()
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

// readStatements streams SQL statements incrementally from r without loading the whole dump into RAM.
func readStatements(r io.Reader, onStmt func(stmt string) error) error {
	br := bufio.NewReaderSize(r, 64*1024)
	delimiter := ";"
	var buf bytes.Buffer

	inSingle := false
	inDouble := false
	inBacktick := false
	inBlockComment := false
	inLineComment := false
	escaped := false

	flush := func() error {
		stmt := strings.TrimSpace(buf.String())
		buf.Reset()
		if stmt == "" {
			return nil
		}
		return onStmt(stmt)
	}

	for {
		line, err := br.ReadString('\n')
		if len(line) > 0 {
			if !inSingle && !inDouble && !inBacktick && !inBlockComment && !inLineComment {
				trimmed := strings.TrimSpace(line)
				if len(trimmed) >= 9 && strings.EqualFold(trimmed[:9], "DELIMITER") &&
					(len(trimmed) == 9 || unicode.IsSpace(rune(trimmed[9]))) {
					newDelim := strings.TrimSpace(trimmed[9:])
					if newDelim != "" {
						delimiter = newDelim
					}
					if err != nil {
						break
					}
					continue
				}
			}

			for i := 0; i < len(line); {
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
					if ch == '*' && i+1 < len(line) && line[i+1] == '/' {
						buf.WriteByte('/')
						i += 2
						inBlockComment = false
						continue
					}
					i++
					continue
				}

				if inSingle || inDouble {
					buf.WriteByte(ch)
					i++
					if escaped {
						escaped = false
						continue
					}
					if ch == '\\' {
						escaped = true
						continue
					}
					if (inSingle && ch == '\'') || (inDouble && ch == '"') {
						if i < len(line) && line[i] == ch {
							buf.WriteByte(line[i])
							i++
							continue
						}
						inSingle = false
						inDouble = false
					}
					continue
				}

				if inBacktick {
					buf.WriteByte(ch)
					i++
					if ch == '`' {
						if i < len(line) && line[i] == '`' {
							buf.WriteByte(line[i])
							i++
							continue
						}
						inBacktick = false
					}
					continue
				}

				if delimiter != "" && strings.HasPrefix(line[i:], delimiter) {
					if flushErr := flush(); flushErr != nil {
						return flushErr
					}
					i += len(delimiter)
					continue
				}

				if ch == '#' || (ch == '-' && i+1 < len(line) && line[i+1] == '-' && (i+2 == len(line) || unicode.IsSpace(rune(line[i+2])))) {
					buf.WriteString(line[i:])
					inLineComment = !strings.HasSuffix(line, "\n")
					break
				}

				if ch == '/' && i+1 < len(line) && line[i+1] == '*' {
					buf.WriteString("/*")
					i += 2
					inBlockComment = true
					continue
				}

				if ch == '\'' {
					inSingle = true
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
				if ch == '`' {
					inBacktick = true
					buf.WriteByte(ch)
					i++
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

	pinned, err := c.db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("mysql: acquire connection for import: %w", err)
	}
	defer pinned.Close()

	if _, err := pinned.ExecContext(ctx, "USE "+QuoteIdentifier(dbName)); err != nil {
		return fmt.Errorf("mysql: select database %q: %w", dbName, err)
	}

	processed := 0
	var rowsAffected int64
	lastEmit := time.Now()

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
	err = readStatements(stream, func(stmt string) error {
		if ctrl != nil {
			if waitErr := ctrl.Wait(ctx, func() { emit("paused", "") }, func() { emit("running", "") }); waitErr != nil {
				return waitErr
			}
		} else if err := ctx.Err(); err != nil {
			return err
		}
		res, execErr := pinned.ExecContext(ctx, stmt)
		processed++
		if execErr != nil {
			if stopOnError {
				return fmt.Errorf("statement #%d failed: %w", processed, execErr)
			}
		} else if res != nil {
			if aff, _ := res.RowsAffected(); aff > 0 {
				rowsAffected += aff
			}
		}

		if processed%10 == 0 || time.Since(lastEmit) >= 200*time.Millisecond {
			emit("running", "")
			lastEmit = time.Now()
		}
		return nil
	})
	if err != nil {
		emit("error", err.Error())
		return err
	}

	emit("done", "")
	return nil
}

func (c *Conn) ImportCSV(ctx context.Context, database, table string, r io.Reader, totalBytes int64, hasHeader bool, onProgress func(db.ImportProgress)) error {
	schema, err := c.GetTableSchema(ctx, database, table)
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
			return fmt.Errorf("mysql: read CSV header: %w", err)
		}
		for _, h := range hdr {
			col := strings.TrimSpace(h)
			if !validCols[col] {
				return fmt.Errorf("%w: CSV header column %q not found in %s.%s", db.ErrInvalidInput, col, database, table)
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
	rowPlaceholder := "(" + strings.Repeat("?, ", len(targetCols)-1) + "?)"
	tbl := qualifiedTable(schema.Database, schema.Name)

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("mysql: begin csv import tx: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	processed := 0
	var rowsAffected int64
	lastEmit := time.Now()
	batchArgs := make([]any, 0, csvImportBatchSize*len(targetCols))
	batchRows := 0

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

	flushBatch := func() error {
		if batchRows == 0 {
			return nil
		}
		placeholders := strings.Repeat(rowPlaceholder+", ", batchRows-1) + rowPlaceholder
		sqlStr := fmt.Sprintf("INSERT INTO %s (%s) VALUES %s", tbl, strings.Join(quotedCols, ", "), placeholders)
		res, execErr := tx.ExecContext(ctx, sqlStr, batchArgs...)
		if execErr != nil {
			return fmt.Errorf("mysql: insert CSV batch: %w", execErr)
		}
		aff, _ := res.RowsAffected()
		rowsAffected += aff
		batchArgs = batchArgs[:0]
		batchRows = 0
		return nil
	}

	ctrl := db.ImportControllerFromContext(ctx)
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
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			emit("error", readErr.Error())
			return fmt.Errorf("mysql: parse CSV row %d: %w", processed+1, readErr)
		}
		if len(rec) != len(targetCols) {
			msg := fmt.Sprintf("CSV row %d has %d fields, expected %d", processed+1, len(rec), len(targetCols))
			emit("error", msg)
			return fmt.Errorf("%w: %s", db.ErrInvalidInput, msg)
		}
		for _, v := range rec {
			batchArgs = append(batchArgs, v)
		}
		batchRows++
		processed++

		if batchRows >= csvImportBatchSize {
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
	if err := tx.Commit(); err != nil {
		emit("error", err.Error())
		return fmt.Errorf("mysql: commit csv import: %w", err)
	}

	emit("done", "")
	return nil
}
