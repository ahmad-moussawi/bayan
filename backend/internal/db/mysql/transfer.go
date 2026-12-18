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
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"bayan/internal/db"
)

const (
	defaultExportBatchSize = 250
	maxExportBatchSize     = 2000
	csvImportBatchSize     = 200

	exportBufferSize      = 256 * 1024
	exportChunkSize       = 64 * 1024
	exportTableWorkers    = 4
	exportTableChannelCap = 32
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

type exportColKind uint8

const (
	exportColText exportColKind = iota
	exportColNumeric
	exportColBinary
	exportColDateTime
)

func classifyExportColumn(dbTypeName string) (exportColKind, bool) {
	upper := strings.ToUpper(strings.TrimSpace(dbTypeName))
	if isBinaryDBType(upper) {
		return exportColBinary, false
	}
	switch upper {
	case "POINT", "LINESTRING", "POLYGON", "MULTIPOINT", "MULTILINESTRING", "MULTIPOLYGON", "GEOMETRYCOLLECTION":
		return exportColBinary, false
	case "DATE":
		return exportColDateTime, true
	case "DATETIME", "TIMESTAMP":
		return exportColDateTime, false
	}
	base := strings.TrimPrefix(upper, "UNSIGNED ")
	base = strings.TrimSuffix(base, " UNSIGNED")
	base = strings.TrimSpace(base)
	switch base {
	case "TINYINT", "SMALLINT", "MEDIUMINT", "INT", "INTEGER", "BIGINT",
		"FLOAT", "DOUBLE", "DECIMAL", "NUMERIC", "DEC", "FIXED", "REAL", "YEAR":
		return exportColNumeric, false
	default:
		return exportColText, false
	}
}

func isSafeASCIIUnquotedNumber(b []byte) bool {
	if len(b) == 0 {
		return false
	}
	hasDigit := false
	for _, ch := range b {
		switch {
		case ch >= '0' && ch <= '9':
			hasDigit = true
		case ch == '-', ch == '+', ch == '.', ch == 'e', ch == 'E':
		default:
			return false
		}
	}
	return hasDigit
}

func writeQuotedSQLBytes(bw *bufio.Writer, b []byte) error {
	if err := bw.WriteByte('\''); err != nil {
		return err
	}
	start := 0
	for i := 0; i < len(b); i++ {
		var esc string
		switch b[i] {
		case '\\':
			esc = `\\`
		case '\'':
			esc = `''`
		case '\n':
			esc = `\n`
		case '\r':
			esc = `\r`
		case '\x00':
			esc = `\0`
		default:
			continue
		}
		if i > start {
			if _, err := bw.Write(b[start:i]); err != nil {
				return err
			}
		}
		if _, err := bw.WriteString(esc); err != nil {
			return err
		}
		start = i + 1
	}
	if start < len(b) {
		if _, err := bw.Write(b[start:]); err != nil {
			return err
		}
	}
	return bw.WriteByte('\'')
}

func writeQuotedSQLString(bw *bufio.Writer, s string) error {
	if err := bw.WriteByte('\''); err != nil {
		return err
	}
	start := 0
	for i := 0; i < len(s); i++ {
		var esc string
		switch s[i] {
		case '\\':
			esc = `\\`
		case '\'':
			esc = `''`
		case '\n':
			esc = `\n`
		case '\r':
			esc = `\r`
		case '\x00':
			esc = `\0`
		default:
			continue
		}
		if i > start {
			if _, err := bw.WriteString(s[start:i]); err != nil {
				return err
			}
		}
		if _, err := bw.WriteString(esc); err != nil {
			return err
		}
		start = i + 1
	}
	if start < len(s) {
		if _, err := bw.WriteString(s[start:]); err != nil {
			return err
		}
	}
	return bw.WriteByte('\'')
}

func writeHexSQLBytes(bw *bufio.Writer, b []byte, hexScratch []byte) error {
	if len(b) == 0 {
		_, err := bw.WriteString("''")
		return err
	}
	if _, err := bw.WriteString("0x"); err != nil {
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
	return nil
}

func writeRawSQLLiteral(bw *bufio.Writer, raw sql.RawBytes, kind exportColKind, hexScratch []byte) error {
	if raw == nil {
		_, err := bw.WriteString("NULL")
		return err
	}
	switch kind {
	case exportColNumeric:
		if isSafeASCIIUnquotedNumber(raw) {
			_, err := bw.Write(raw)
			return err
		}
		return writeQuotedSQLBytes(bw, raw)
	case exportColBinary:
		return writeHexSQLBytes(bw, raw, hexScratch)
	default:
		if !utf8.Valid(raw) {
			return writeHexSQLBytes(bw, raw, hexScratch)
		}
		return writeQuotedSQLBytes(bw, raw)
	}
}

func writeAnySQLLiteral(bw *bufio.Writer, val any, kind exportColKind, dateOnly bool, hexScratch []byte) error {
	if val == nil {
		_, err := bw.WriteString("NULL")
		return err
	}
	var numBuf [64]byte
	switch v := val.(type) {
	case sql.RawBytes:
		return writeRawSQLLiteral(bw, v, kind, hexScratch)
	case []byte:
		if v == nil {
			_, err := bw.WriteString("NULL")
			return err
		}
		return writeRawSQLLiteral(bw, sql.RawBytes(v), kind, hexScratch)
	case string:
		return writeQuotedSQLString(bw, v)
	case bool:
		if v {
			return bw.WriteByte('1')
		}
		return bw.WriteByte('0')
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
		_, err := bw.Write(strconv.AppendFloat(numBuf[:0], float64(v), 'f', -1, 32))
		return err
	case float64:
		_, err := bw.Write(strconv.AppendFloat(numBuf[:0], v, 'f', -1, 64))
		return err
	case time.Time:
		var tsBuf [40]byte
		layout := "2006-01-02 15:04:05.999999"
		if dateOnly {
			layout = "2006-01-02"
		}
		if err := bw.WriteByte('\''); err != nil {
			return err
		}
		if _, err := bw.Write(v.AppendFormat(tsBuf[:0], layout)); err != nil {
			return err
		}
		return bw.WriteByte('\'')
	default:
		return writeQuotedSQLString(bw, fmt.Sprint(v))
	}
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

type exportChunk struct {
	buf     []byte
	poolPtr *[]byte
	rows    int64
}

type tableExportStream struct {
	ch  chan exportChunk
	err error
}

var exportChunkPool = sync.Pool{
	New: func() any {
		b := make([]byte, 0, exportChunkSize)
		return &b
	},
}

type exportChunkSink struct {
	ctx         context.Context
	ch          chan exportChunk
	pendingRows int64
}

func (s *exportChunkSink) Write(p []byte) (int, error) {
	total := len(p)
	if total == 0 {
		return 0, nil
	}
	for off := 0; off < len(p); {
		end := off + exportChunkSize
		if end > len(p) {
			end = len(p)
		}
		ptr := exportChunkPool.Get().(*[]byte)
		buf := (*ptr)[:0]
		buf = append(buf, p[off:end]...)

		var chunkRows int64
		if end == len(p) && s.pendingRows > 0 {
			chunkRows = s.pendingRows
			s.pendingRows = 0
		}

		select {
		case <-s.ctx.Done():
			*ptr = buf[:0]
			exportChunkPool.Put(ptr)
			return total - len(p) + off, s.ctx.Err()
		case s.ch <- exportChunk{buf: buf, poolPtr: ptr, rows: chunkRows}:
		}
		off = end
	}
	return total, nil
}

func writeBWLine(bw *bufio.Writer, s, nl string) error {
	if _, err := bw.WriteString(s); err != nil {
		return err
	}
	_, err := bw.WriteString(nl)
	return err
}

func (c *Conn) exportSingleTableSQL(
	ctx context.Context,
	dbHandle *sql.DB,
	parseTimeEnabled bool,
	dbName string,
	tbl string,
	req db.ExportRequest,
	batchSize int,
	nl string,
	insertKeyword string,
	completeInserts bool,
	dropTable bool,
	includeAutoInc bool,
	bw *bufio.Writer,
	onRow func(),
) error {
	if req.IncludeStructure {
		ddl, err := showCreateTableWithDB(ctx, dbHandle, dbName, tbl)
		if err != nil {
			return err
		}
		if err := writeBWLine(bw, fmt.Sprintf("%s-- Structure for table %s", nl, QuoteIdentifier(tbl)), nl); err != nil {
			return err
		}
		if dropTable {
			if err := writeBWLine(bw, fmt.Sprintf("DROP TABLE IF EXISTS %s;", QuoteIdentifier(tbl)), nl); err != nil {
				return err
			}
		}
		formattedDDL := transformCreateTableDDL(ddl, req.CreateIfNotExists, includeAutoInc)
		if err := writeBWLine(bw, formattedDDL+";", nl); err != nil {
			return err
		}
	}

	if req.IncludeData {
		if req.LockTables {
			if err := writeBWLine(bw, fmt.Sprintf("%sLOCK TABLES %s WRITE;", nl, QuoteIdentifier(tbl)), nl); err != nil {
				return err
			}
		}
		if err := c.streamTableInserts(ctx, dbHandle, parseTimeEnabled, dbName, tbl, batchSize, nl, insertKeyword, completeInserts, bw, onRow); err != nil {
			return err
		}
		if req.LockTables {
			if err := writeBWLine(bw, "UNLOCK TABLES;", nl); err != nil {
				return err
			}
		}
	}
	return nil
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

	bw := bufio.NewWriterSize(w, exportBufferSize)
	if rep != nil {
		rep.buffered = bw.Buffered
		defer func() { rep.buffered = nil }()
	}

	if err := writeBWLine(bw, fmt.Sprintf("-- Bayan SQL Export (%s)", time.Now().UTC().Format(time.RFC3339)), nl); err != nil {
		return err
	}
	if err := writeBWLine(bw, fmt.Sprintf("-- Database: %s%s", QuoteIdentifier(dbName), nl), nl); err != nil {
		return err
	}
	if disableFK {
		if err := writeBWLine(bw, "SET FOREIGN_KEY_CHECKS=0;", nl); err != nil {
			return err
		}
	}
	if req.CreateDatabase {
		if err := writeBWLine(bw, fmt.Sprintf("CREATE DATABASE IF NOT EXISTS %s;", QuoteIdentifier(dbName)), nl); err != nil {
			return err
		}
		if err := writeBWLine(bw, fmt.Sprintf("USE %s;", QuoteIdentifier(dbName)), nl); err != nil {
			return err
		}
	}
	if req.SingleTransaction {
		if err := writeBWLine(bw, "START TRANSACTION;", nl); err != nil {
			return err
		}
	}

	workers := min(exportTableWorkers, len(tables))
	exportDB, parseTimeEnabled, closeExportDB := c.openExportDB(ctx, max(1, workers))
	defer closeExportDB()

	if len(tables) <= 1 {
		for _, tbl := range tables {
			if err := ctx.Err(); err != nil {
				return err
			}
			rep.currentTable = tbl
			rep.emit(true)
			if err := c.exportSingleTableSQL(
				ctx, exportDB, parseTimeEnabled,
				dbName, tbl, req, batchSize, nl,
				insertKeyword, completeInserts, dropTable, includeAutoInc,
				bw, func() { rep.rowWritten() },
			); err != nil {
				return err
			}
			if err := bw.Flush(); err != nil {
				return err
			}
			rep.tablesDone++
			rep.emit(true)
		}
	} else {
		streams := make([]tableExportStream, len(tables))
		for i := range streams {
			streams[i].ch = make(chan exportChunk, exportTableChannelCap)
		}

		workCtx, workCancel := context.WithCancel(ctx)
		window := make(chan struct{}, workers)
		jobs := make(chan int, workers)

		var dispWG sync.WaitGroup
		dispWG.Add(1)
		go func() {
			defer dispWG.Done()
			defer close(jobs)
			dispatched := 0
			defer func() {
				for j := dispatched; j < len(tables); j++ {
					if streams[j].err == nil {
						streams[j].err = workCtx.Err()
					}
					close(streams[j].ch)
				}
			}()
			for i := 0; i < len(tables); i++ {
				select {
				case <-workCtx.Done():
					return
				case window <- struct{}{}:
				}
				select {
				case <-workCtx.Done():
					return
				case jobs <- i:
					dispatched = i + 1
				}
			}
		}()

		var wg sync.WaitGroup
		for wID := 0; wID < workers; wID++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for idx := range jobs {
					sink := &exportChunkSink{
						ctx: workCtx,
						ch:  streams[idx].ch,
					}
					tableBW := bufio.NewWriterSize(sink, exportChunkSize)
					tblErr := c.exportSingleTableSQL(
						workCtx, exportDB, parseTimeEnabled,
						dbName, tables[idx], req, batchSize, nl,
						insertKeyword, completeInserts, dropTable, includeAutoInc,
						tableBW,
						func() { sink.pendingRows++ },
					)
					if tblErr == nil {
						if flushErr := tableBW.Flush(); flushErr != nil {
							tblErr = flushErr
						}
					}
					streams[idx].err = tblErr
					close(streams[idx].ch)
				}
			}()
		}

		var loopErr error
		for i := 0; i < len(tables); i++ {
			rep.currentTable = tables[i]
			rep.emit(true)

		consumeStream:
			for {
				select {
				case <-workCtx.Done():
					if loopErr == nil {
						loopErr = workCtx.Err()
					}
					break consumeStream
				case chunk, ok := <-streams[i].ch:
					if !ok {
						break consumeStream
					}
					_, wErr := bw.Write(chunk.buf)
					if chunk.poolPtr != nil && cap(chunk.buf) <= exportChunkSize*2 {
						*chunk.poolPtr = chunk.buf[:0]
						exportChunkPool.Put(chunk.poolPtr)
					}
					if wErr != nil {
						loopErr = wErr
						break consumeStream
					}
					if chunk.rows > 0 {
						rep.rowsAdded(chunk.rows)
					}
				}
			}
			if loopErr != nil {
				break
			}
			if streams[i].err != nil {
				loopErr = streams[i].err
				break
			}
			if err := bw.Flush(); err != nil {
				loopErr = err
				break
			}
			rep.tablesDone++
			rep.emit(true)
			<-window
		}

		workCancel()
		dispWG.Wait()
		wg.Wait()

		for i := range streams {
			for {
				select {
				case chunk, ok := <-streams[i].ch:
					if !ok {
						goto nextStream
					}
					if chunk.poolPtr != nil && cap(chunk.buf) <= exportChunkSize*2 {
						*chunk.poolPtr = chunk.buf[:0]
						exportChunkPool.Put(chunk.poolPtr)
					}
				default:
					goto nextStream
				}
			}
		nextStream:
		}

		if loopErr != nil {
			return loopErr
		}
	}

	if req.SingleTransaction {
		if err := writeBWLine(bw, nl+"COMMIT;", nl); err != nil {
			return err
		}
	}
	if disableFK {
		if err := writeBWLine(bw, nl+"SET FOREIGN_KEY_CHECKS=1;", nl); err != nil {
			return err
		}
	}
	if err := bw.Flush(); err != nil {
		return err
	}
	rep.emit(true)
	return nil
}

func (c *Conn) streamTableInserts(
	ctx context.Context,
	dbHandle *sql.DB,
	parseTimeEnabled bool,
	dbName, tbl string,
	batchSize int,
	nl string,
	insertKeyword string,
	completeInserts bool,
	bw *bufio.Writer,
	onRow func(),
) error {
	rows, err := dbHandle.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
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

	kinds := make([]exportColKind, len(cols))
	dateOnly := make([]bool, len(cols))
	useAny := make([]bool, len(cols))
	rawVals := make([]sql.RawBytes, len(cols))
	anyVals := make([]any, len(cols))
	scanPtrs := make([]any, len(cols))
	for i, col := range cols {
		k, isDate := classifyExportColumn(col.Type)
		kinds[i] = k
		dateOnly[i] = isDate
		if parseTimeEnabled && k == exportColDateTime {
			useAny[i] = true
			scanPtrs[i] = &anyVals[i]
		} else {
			scanPtrs[i] = &rawVals[i]
		}
	}
	hexScratch := make([]byte, 4096)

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
	var rowCount int64
	for rows.Next() {
		if rowCount&255 == 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
		}
		rowCount++

		for i := range cols {
			if useAny[i] {
				anyVals[i] = nil
			} else {
				rawVals[i] = nil
			}
		}
		if err := rows.Scan(scanPtrs...); err != nil {
			return err
		}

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
		for i := range cols {
			if i > 0 {
				if _, err := bw.WriteString(", "); err != nil {
					return err
				}
			}
			if useAny[i] {
				if err := writeAnySQLLiteral(bw, anyVals[i], kinds[i], dateOnly[i], hexScratch); err != nil {
					return err
				}
			} else {
				if err := writeRawSQLLiteral(bw, rawVals[i], kinds[i], hexScratch); err != nil {
					return err
				}
			}
		}
		if err := bw.WriteByte(')'); err != nil {
			return err
		}
		inBatch++
		if onRow != nil {
			onRow()
		}

		if inBatch >= batchSize {
			if _, err := bw.WriteString(";"); err != nil {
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
		if _, err := bw.WriteString(";"); err != nil {
			return err
		}
		if _, err := bw.WriteString(nl); err != nil {
			return err
		}
	}
	return nil
}

func formatCSVCell(raw sql.RawBytes, kind exportColKind, anyVal any, useAny bool, dateOnly bool, tsBuf []byte) string {
	if useAny {
		if anyVal == nil {
			return ""
		}
		switch v := anyVal.(type) {
		case time.Time:
			layout := "2006-01-02 15:04:05"
			if dateOnly {
				layout = "2006-01-02"
			}
			return string(v.AppendFormat(tsBuf[:0], layout))
		case []byte:
			if v == nil {
				return ""
			}
			if kind == exportColBinary || !utf8.Valid(v) {
				return fmt.Sprintf("[BLOB %d bytes]", len(v))
			}
			return string(v)
		default:
			return fmt.Sprint(v)
		}
	}
	if raw == nil {
		return ""
	}
	if kind == exportColBinary || !utf8.Valid(raw) {
		return fmt.Sprintf("[BLOB %d bytes]", len(raw))
	}
	return string(raw)
}

func (c *Conn) exportCSV(ctx context.Context, dbName, tbl string, useCRLF bool, w io.Writer, rep *exportReporter) error {
	exportDB, parseTimeEnabled, closeExportDB := c.openExportDB(ctx, 1)
	defer closeExportDB()

	rows, err := exportDB.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
	if err != nil {
		return fmt.Errorf("mysql: export csv %s.%s: %w", dbName, tbl, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return err
	}
	cols := buildResultColumns(colTypes)

	bw := bufio.NewWriterSize(w, exportBufferSize)
	if rep != nil {
		rep.buffered = bw.Buffered
		defer func() { rep.buffered = nil }()
	}
	cw := csv.NewWriter(bw)
	cw.UseCRLF = useCRLF

	header := make([]string, len(cols))
	for i, col := range cols {
		header[i] = col.Name
	}
	if err := cw.Write(header); err != nil {
		return err
	}

	kinds := make([]exportColKind, len(cols))
	dateOnly := make([]bool, len(cols))
	useAny := make([]bool, len(cols))
	rawVals := make([]sql.RawBytes, len(cols))
	anyVals := make([]any, len(cols))
	scanPtrs := make([]any, len(cols))
	for i, col := range cols {
		k, isDate := classifyExportColumn(col.Type)
		kinds[i] = k
		dateOnly[i] = isDate
		if parseTimeEnabled && k == exportColDateTime {
			useAny[i] = true
			scanPtrs[i] = &anyVals[i]
		} else {
			scanPtrs[i] = &rawVals[i]
		}
	}

	var tsBuf [40]byte
	record := make([]string, len(cols))
	var rowCount int64
	for rows.Next() {
		if rowCount&255 == 0 {
			if err := ctx.Err(); err != nil {
				return err
			}
		}
		rowCount++

		for i := range cols {
			if useAny[i] {
				anyVals[i] = nil
			} else {
				rawVals[i] = nil
			}
		}
		if err := rows.Scan(scanPtrs...); err != nil {
			return err
		}
		for i := range cols {
			record[i] = formatCSVCell(rawVals[i], kinds[i], anyVals[i], useAny[i], dateOnly[i], tsBuf[:0])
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
	if err := cw.Error(); err != nil {
		return err
	}
	return bw.Flush()
}

func (c *Conn) exportJSON(ctx context.Context, dbName, tbl string, nl string, w io.Writer, rep *exportReporter) error {
	exportDB, _, closeExportDB := c.openExportDB(ctx, 1)
	defer closeExportDB()

	rows, err := exportDB.QueryContext(ctx, "SELECT * FROM "+qualifiedTable(dbName, tbl))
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
	bw := bufio.NewWriterSize(w, exportBufferSize)
	if rep != nil {
		rep.buffered = bw.Buffered
		defer func() { rep.buffered = nil }()
	}
	if _, err := bw.WriteString("[" + nl); err != nil {
		return err
	}

	dest := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range dest {
		ptrs[i] = &dest[i]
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

		for i := range dest {
			dest[i] = nil
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		for i, col := range cols {
			raw := dest[i]
			if raw == nil {
				rowMap[col.Name] = nil
				continue
			}
			switch v := raw.(type) {
			case []byte:
				if col.IsBinary || !utf8.Valid(v) {
					rowMap[col.Name] = fmt.Sprintf("[BLOB %d bytes]", len(v))
				} else {
					rowMap[col.Name] = string(v)
				}
			case time.Time:
				rowMap[col.Name] = v.Format("2006-01-02 15:04:05")
			default:
				rowMap[col.Name] = v
			}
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
