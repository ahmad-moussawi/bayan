package sqlite

import (
	"bufio"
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
	"unicode/utf8"

	"woodb/internal/db"
)

const (
	exportBufferSize       = 256 * 1024
	defaultExportBatchSize = 250
	maxExportBatchSize     = 5000
	defaultImportBatchSize = 250
)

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
	if r == nil {
		return
	}
	r.rowsExported++
	r.rowsSinceEmit++
	r.emit(false)
}

type exportTarget struct {
	Name string
	DDL  string
	Rows int64
}

func (c *Conn) resolveExportTargets(ctx context.Context, dbName string, requested []string) ([]exportTarget, int64, error) {
	master := sqliteMasterTable(dbName)
	var targets []exportTarget
	var totalRows int64

	if len(requested) == 0 {
		rows, err := c.db.QueryContext(ctx, fmt.Sprintf("SELECT name, COALESCE(sql, '') FROM %s WHERE type='table' AND name NOT LIKE 'sqlite_%%' ORDER BY name", master))
		if err != nil {
			return nil, 0, fmt.Errorf("sqlite: list export tables: %w", err)
		}
		for rows.Next() {
			var t exportTarget
			if err := rows.Scan(&t.Name, &t.DDL); err != nil {
				rows.Close()
				return nil, 0, err
			}
			targets = append(targets, t)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return nil, 0, err
		}
		rows.Close()
	} else {
		seen := make(map[string]struct{}, len(requested))
		for _, raw := range requested {
			tblName, err := validateIdentifier(raw)
			if err != nil {
				return nil, 0, err
			}
			if _, dup := seen[tblName]; dup {
				continue
			}
			seen[tblName] = struct{}{}
			var ddl string
			if err := c.db.QueryRowContext(ctx, fmt.Sprintf("SELECT COALESCE(sql, '') FROM %s WHERE type='table' AND name = ?", master), tblName).Scan(&ddl); err != nil {
				if err == sql.ErrNoRows {
					return nil, 0, fmt.Errorf("%w: table %s.%s not found", db.ErrInvalidInput, dbName, tblName)
				}
				return nil, 0, err
			}
			targets = append(targets, exportTarget{Name: tblName, DDL: ddl})
		}
	}

	statCounts := c.loadStat1Counts(ctx, dbName)
	for i := range targets {
		if n, ok := statCounts[targets[i].Name]; ok {
			targets[i].Rows = n
		}
		totalRows += targets[i].Rows
	}
	return targets, totalRows, nil
}

func (c *Conn) Export(ctx context.Context, req db.ExportRequest, w io.Writer) error {
	dbName, err := resolveDBName(req.Database)
	if err != nil {
		return err
	}
	format := strings.ToLower(strings.TrimSpace(req.Format))
	if format == "" {
		format = "sql"
	}
	nl := "\n"
	if strings.EqualFold(strings.TrimSpace(req.LineEnding), "crlf") {
		nl = "\r\n"
	}
	batchSize := req.BatchSize
	if batchSize <= 0 {
		batchSize = defaultExportBatchSize
	}
	if batchSize > maxExportBatchSize {
		batchSize = maxExportBatchSize
	}

	cw := &countingWriter{w: w}
	rep := &exportReporter{onProgress: req.OnProgress, cw: cw}

	targets, approxTotal, err := c.resolveExportTargets(ctx, dbName, req.Tables)
	if err != nil {
		return err
	}
	rep.totalTables = len(targets)
	rep.approxTotalRows = approxTotal

	switch format {
	case "sql":
		return c.exportSQL(ctx, dbName, targets, req, batchSize, nl, cw, rep)
	case "csv":
		if len(targets) != 1 {
			return fmt.Errorf("%w: CSV export requires exactly one table", db.ErrInvalidInput)
		}
		rep.currentTable = targets[0].Name
		rep.emit(true)
		if err := c.exportCSV(ctx, dbName, targets[0].Name, nl, cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	case "json":
		if len(targets) != 1 {
			return fmt.Errorf("%w: JSON export requires exactly one table", db.ErrInvalidInput)
		}
		rep.currentTable = targets[0].Name
		rep.emit(true)
		if err := c.exportJSON(ctx, dbName, targets[0].Name, nl, cw, rep); err != nil {
			return err
		}
		rep.tablesDone = 1
		rep.emit(true)
		return nil
	default:
		return fmt.Errorf("%w: unsupported export format %q", db.ErrInvalidInput, req.Format)
	}
}

func (c *Conn) exportSQL(
	ctx context.Context,
	dbName string,
	targets []exportTarget,
	req db.ExportRequest,
	batchSize int,
	nl string,
	w io.Writer,
	rep *exportReporter,
) error {
	insertKw := "INSERT INTO"
	switch strings.ToLower(strings.TrimSpace(req.InsertMode)) {
	case "", "insert":
	case "insert_ignore":
		insertKw = "INSERT OR IGNORE INTO"
	case "replace":
		insertKw = "INSERT OR REPLACE INTO"
	default:
		return fmt.Errorf("%w: unsupported SQLite insertMode %q", db.ErrInvalidInput, req.InsertMode)
	}

	dropTable := req.DropTable == nil || *req.DropTable
	disableFK := req.DisableForeignKeys == nil || *req.DisableForeignKeys
	completeInserts := req.CompleteInserts == nil || *req.CompleteInserts
	resetSequences := req.ResetSequences == nil || *req.ResetSequences

	bw := bufio.NewWriterSize(w, exportBufferSize)
	rep.buffered = bw.Buffered
	defer func() { rep.buffered = nil }()

	writeLine := func(s string) error {
		if _, err := bw.WriteString(s); err != nil {
			return err
		}
		_, err := bw.WriteString(nl)
		return err
	}

	if err := writeLine(fmt.Sprintf("-- WooDB SQLite Export (%s)", time.Now().UTC().Format(time.RFC3339))); err != nil {
		return err
	}
	if disableFK {
		if err := writeLine("PRAGMA foreign_keys = OFF;"); err != nil {
			return err
		}
	}
	if req.SingleTransaction {
		if err := writeLine("BEGIN TRANSACTION;"); err != nil {
			return err
		}
	}
	if err := writeLine(""); err != nil {
		return err
	}

	rep.emit(true)
	hexScratch := make([]byte, 4096)
	master := sqliteMasterTable(dbName)
	exportedSet := make(map[string]struct{}, len(targets))

	for i, tgt := range targets {
		if err := ctx.Err(); err != nil {
			return err
		}
		exportedSet[tgt.Name] = struct{}{}
		rep.currentTable = tgt.Name
		rep.emit(true)

		if err := writeLine(fmt.Sprintf("-- Table: %s", QuoteIdentifier(tgt.Name))); err != nil {
			return err
		}
		if req.IncludeStructure {
			if dropTable {
				if err := writeLine(fmt.Sprintf("DROP TABLE IF EXISTS %s;", QuoteIdentifier(tgt.Name))); err != nil {
					return err
				}
			}
			createDDL := strings.TrimRight(tgt.DDL, "; \r\n\t")
			if req.CreateIfNotExists {
				createDDL = addCreateTableIfNotExists(createDDL)
			}
			if err := writeLine(createDDL + ";"); err != nil {
				return err
			}
		}

		if req.IncludeData {
			if err := c.streamSQLiteInserts(ctx, dbName, tgt.Name, insertKw, batchSize, completeInserts, nl, bw, rep, hexScratch); err != nil {
				return err
			}
		}

		if req.IncludeStructure {
			// Indexes and triggers belonging to this table.
			extraQ := fmt.Sprintf(`SELECT sql FROM %s
				WHERE tbl_name = ? AND type IN ('index', 'trigger') AND sql IS NOT NULL
				ORDER BY CASE type WHEN 'index' THEN 1 ELSE 2 END, name`, master)
			eRows, eErr := c.db.QueryContext(ctx, extraQ, tgt.Name)
			if eErr != nil {
				return fmt.Errorf("sqlite: query indexes/triggers for %s: %w", tgt.Name, eErr)
			}
			for eRows.Next() {
				var s string
				if scanErr := eRows.Scan(&s); scanErr != nil {
					eRows.Close()
					return fmt.Errorf("sqlite: scan index/trigger for %s: %w", tgt.Name, scanErr)
				}
				if strings.TrimSpace(s) != "" {
					if err := writeLine(strings.TrimRight(s, "; \r\n\t") + ";"); err != nil {
						eRows.Close()
						return err
					}
				}
			}
			if rowErr := eRows.Err(); rowErr != nil {
				eRows.Close()
				return fmt.Errorf("sqlite: read indexes/triggers for %s: %w", tgt.Name, rowErr)
			}
			eRows.Close()
		}

		if err := writeLine(""); err != nil {
			return err
		}
		rep.tablesDone = i + 1
		rep.emit(true)
	}

	// Views (emitted when exporting schema structure cleanly)
	if req.IncludeStructure && len(req.Tables) == 0 {
		vQ := fmt.Sprintf("SELECT name, COALESCE(sql, '') FROM %s WHERE type = 'view' ORDER BY name", master)
		vRows, vErr := c.db.QueryContext(ctx, vQ)
		if vErr != nil {
			return fmt.Errorf("sqlite: query views: %w", vErr)
		}
		type viewDDL struct {
			name string
			sql  string
		}
		var views []viewDDL
		for vRows.Next() {
			var v viewDDL
			if scanErr := vRows.Scan(&v.name, &v.sql); scanErr != nil {
				vRows.Close()
				return fmt.Errorf("sqlite: scan view: %w", scanErr)
			}
			if strings.TrimSpace(v.sql) != "" {
				views = append(views, v)
			}
		}
		if rowErr := vRows.Err(); rowErr != nil {
			vRows.Close()
			return fmt.Errorf("sqlite: read views: %w", rowErr)
		}
		vRows.Close()
		for _, v := range views {
			if dropTable {
				if err := writeLine(fmt.Sprintf("DROP VIEW IF EXISTS %s;", QuoteIdentifier(v.name))); err != nil {
					return err
				}
			}
			if err := writeLine(strings.TrimRight(v.sql, "; \r\n\t") + ";"); err != nil {
				return err
			}
		}
		if len(views) > 0 {
			if err := writeLine(""); err != nil {
				return err
			}
		}
	}

	// Preserve sqlite_sequence values when AUTOINCREMENT tables exist.
	if resetSequences && (req.IncludeStructure || req.IncludeData) {
		seqs := c.loadSQLiteSequences(ctx, dbName)
		if len(seqs) > 0 {
			wroteSeq := false
			for tblName, seq := range seqs {
				if _, ok := exportedSet[tblName]; !ok {
					continue
				}
				wroteSeq = true
				if err := writeLine(fmt.Sprintf("DELETE FROM sqlite_sequence WHERE name = %s;", quoteStringLiteral(tblName))); err != nil {
					return err
				}
				if err := writeLine(fmt.Sprintf("INSERT INTO sqlite_sequence (name, seq) VALUES (%s, %d);", quoteStringLiteral(tblName), seq)); err != nil {
					return err
				}
			}
			if wroteSeq {
				if err := writeLine(""); err != nil {
					return err
				}
			}
		}
	}

	if req.SingleTransaction {
		if err := writeLine("COMMIT;"); err != nil {
			return err
		}
	}
	if disableFK {
		if err := writeLine("PRAGMA foreign_keys = ON;"); err != nil {
			return err
		}
	}

	if err := bw.Flush(); err != nil {
		return err
	}
	rep.emit(true)
	return nil
}

var reCreateTablePrefix = regexp.MustCompile(`(?i)^(\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+)(IF\s+NOT\s+EXISTS\s+)?`)

func isBinaryTypeName(typeName string) bool {
	return strings.Contains(strings.ToUpper(typeName), "BLOB")
}

func addCreateTableIfNotExists(ddl string) string {
	return reCreateTablePrefix.ReplaceAllString(ddl, "${1}IF NOT EXISTS ")
}

func (c *Conn) streamSQLiteInserts(
	ctx context.Context,
	dbName, tblName, insertKw string,
	batchSize int,
	completeInserts bool,
	nl string,
	bw *bufio.Writer,
	rep *exportReporter,
	hexScratch []byte,
) error {
	schema, err := c.GetTableSchema(ctx, dbName, tblName)
	if err != nil {
		return err
	}
	var insertCols []string
	var binaryCol []bool
	hasGenerated := false
	for _, col := range schema.Columns {
		if strings.Contains(col.Extra, "GENERATED") {
			hasGenerated = true
			continue
		}
		insertCols = append(insertCols, col.Name)
		binaryCol = append(binaryCol, isBinaryTypeName(col.Type))
	}
	if len(insertCols) == 0 {
		return nil
	}
	if hasGenerated {
		completeInserts = true
	}

	qSelectCols := make([]string, len(insertCols))
	for i, cName := range insertCols {
		qSelectCols[i] = QuoteIdentifier(cName)
	}
	selectQ := fmt.Sprintf("SELECT %s FROM %s", strings.Join(qSelectCols, ", "), qualifiedRelation(dbName, tblName))
	rows, err := c.db.QueryContext(ctx, selectQ)
	if err != nil {
		return fmt.Errorf("sqlite: export query %s: %w", tblName, err)
	}
	defer rows.Close()

	var insertHeader strings.Builder
	insertHeader.WriteString(insertKw)
	insertHeader.WriteByte(' ')
	insertHeader.WriteString(QuoteIdentifier(tblName))
	if completeInserts {
		insertHeader.WriteString(" (")
		insertHeader.WriteString(strings.Join(qSelectCols, ", "))
		insertHeader.WriteByte(')')
	}
	insertHeader.WriteString(" VALUES")
	headerStr := insertHeader.String()

	dest := make([]any, len(insertCols))
	ptrs := make([]any, len(insertCols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}

	inBatch := 0
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(ptrs...); err != nil {
			return fmt.Errorf("sqlite: scan export row: %w", err)
		}
		if inBatch == 0 {
			if _, err := bw.WriteString(headerStr); err != nil {
				return err
			}
			if _, err := bw.WriteString(nl); err != nil {
				return err
			}
		} else {
			if _, err := bw.WriteString("," + nl); err != nil {
				return err
			}
		}
		if _, err := bw.WriteString("  ("); err != nil {
			return err
		}
		for i, val := range dest {
			if i > 0 {
				if _, err := bw.WriteString(", "); err != nil {
					return err
				}
			}
			if err := writeSQLiteLiteral(bw, val, binaryCol[i], hexScratch); err != nil {
				return err
			}
		}
		if err := bw.WriteByte(')'); err != nil {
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
		return fmt.Errorf("sqlite: iterate export rows: %w", err)
	}
	if inBatch > 0 {
		if _, err := bw.WriteString(";" + nl); err != nil {
			return err
		}
	}
	return nil
}

func writeSQLiteLiteral(bw *bufio.Writer, val any, isBin bool, hexScratch []byte) error {
	if val == nil {
		_, err := bw.WriteString("NULL")
		return err
	}
	switch v := val.(type) {
	case int64:
		_, err := bw.WriteString(strconv.FormatInt(v, 10))
		return err
	case float64:
		_, err := bw.WriteString(strconv.FormatFloat(v, 'g', -1, 64))
		return err
	case bool:
		if v {
			_, err := bw.WriteString("1")
			return err
		}
		_, err := bw.WriteString("0")
		return err
	case []byte:
		return writeHexBlob(bw, v, hexScratch)
	case string:
		_, err := bw.WriteString(quoteStringLiteral(v))
		return err
	case time.Time:
		_, err := bw.WriteString(quoteStringLiteral(v.Format("2006-01-02 15:04:05.999999999Z07:00")))
		return err
	default:
		_, err := bw.WriteString(quoteStringLiteral(fmt.Sprint(v)))
		return err
	}
}

func writeHexBlob(bw *bufio.Writer, data []byte, scratch []byte) error {
	if _, err := bw.WriteString("X'"); err != nil {
		return err
	}
	need := hex.EncodedLen(len(data))
	if need <= len(scratch) {
		hex.Encode(scratch[:need], data)
		if _, err := bw.Write(scratch[:need]); err != nil {
			return err
		}
	} else {
		if _, err := bw.WriteString(hex.EncodeToString(data)); err != nil {
			return err
		}
	}
	return bw.WriteByte('\'')
}

func (c *Conn) exportCSV(ctx context.Context, dbName, tblName, nl string, w io.Writer, rep *exportReporter) error {
	q := fmt.Sprintf("SELECT * FROM %s", qualifiedRelation(dbName, tblName))
	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return fmt.Errorf("sqlite: export csv %s: %w", tblName, err)
	}
	defer rows.Close()

	cols, err := rows.Columns()
	if err != nil {
		return err
	}

	bw := bufio.NewWriterSize(w, exportBufferSize)
	rep.buffered = bw.Buffered
	defer func() { rep.buffered = nil }()

	cw := csv.NewWriter(bw)
	cw.UseCRLF = nl == "\r\n"
	if err := cw.Write(cols); err != nil {
		return err
	}

	dest := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}
	rec := make([]string, len(cols))

	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		for i, val := range dest {
			if val == nil {
				rec[i] = ""
			} else if b, ok := val.([]byte); ok {
				if hasNUL(b) || !utf8.Valid(b) {
					rec[i] = "0x" + hex.EncodeToString(b)
				} else {
					rec[i] = string(b)
				}
			} else if tm, ok := val.(time.Time); ok {
				if tm.Nanosecond() > 0 {
					rec[i] = tm.Format("2006-01-02 15:04:05.999999999Z07:00")
				} else {
					rec[i] = tm.Format("2006-01-02 15:04:05")
				}
			} else {
				rec[i] = fmt.Sprint(val)
			}
		}
		if err := cw.Write(rec); err != nil {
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

func (c *Conn) exportJSON(ctx context.Context, dbName, tblName, nl string, w io.Writer, rep *exportReporter) error {
	q := fmt.Sprintf("SELECT * FROM %s", qualifiedRelation(dbName, tblName))
	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return fmt.Errorf("sqlite: export json %s: %w", tblName, err)
	}
	defer rows.Close()

	colTypes, err := rows.ColumnTypes()
	if err != nil {
		return err
	}
	cols := make([]db.ResultColumn, len(colTypes))
	for i, ct := range colTypes {
		tp := ct.DatabaseTypeName()
		cols[i] = db.ResultColumn{Name: ct.Name(), Type: tp, IsBinary: isBinaryTypeName(tp)}
	}

	bw := bufio.NewWriterSize(w, exportBufferSize)
	rep.buffered = bw.Buffered
	defer func() { rep.buffered = nil }()

	if _, err := bw.WriteString("[" + nl); err != nil {
		return err
	}

	dest := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range dest {
		ptrs[i] = &dest[i]
	}

	first := true
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(ptrs...); err != nil {
			return err
		}
		obj := make(map[string]any, len(cols))
		for i, col := range cols {
			val := dest[i]
			if b, ok := val.([]byte); ok && (col.IsBinary || hasNUL(b) || !utf8.Valid(b)) {
				obj[col.Name] = "0x" + hex.EncodeToString(b)
			} else {
				obj[col.Name] = normalizeSQLiteValue(val, col)
			}
		}
		encoded, err := json.Marshal(obj)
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
	if !first {
		if _, err := bw.WriteString(nl); err != nil {
			return err
		}
	}
	if _, err := bw.WriteString("]" + nl); err != nil {
		return err
	}
	return bw.Flush()
}

type byteCountingReader struct {
	r io.Reader
	n atomic.Int64
}

func (c *byteCountingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	if n > 0 {
		c.n.Add(int64(n))
	}
	return n, err
}

func (c *byteCountingReader) Count() int64 { return c.n.Load() }

func openOptionalGzipReader(r io.Reader) (*byteCountingReader, io.Reader, func(), error) {
	cr := &byteCountingReader{r: r}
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
	var processed int
	var affected int64
	var cr *byteCountingReader
	emit := func(phase, errMsg string) {
		if onProgress == nil {
			return
		}
		var read int64
		if cr != nil {
			read = cr.Count()
		}
		onProgress(db.ImportProgress{
			Phase:        phase,
			Processed:    processed,
			RowsAffected: affected,
			BytesRead:    read,
			TotalBytes:   totalBytes,
			Error:        errMsg,
		})
	}
	fail := func(err error) error {
		emit("error", err.Error())
		return err
	}

	if _, err := resolveDBName(database); err != nil {
		return fail(err)
	}
	if c.cfg.ReadOnly {
		return fail(db.ErrReadOnly)
	}

	var stream io.Reader
	var closeStream func()
	var err error
	cr, stream, closeStream, err = openOptionalGzipReader(r)
	if err != nil {
		return fail(err)
	}
	defer closeStream()

	sqlConn, err := c.db.Conn(ctx)
	if err != nil {
		return fail(fmt.Errorf("sqlite: acquire import connection: %w", err))
	}
	defer sqlConn.Close()

	lastReport := time.Now()
	report := func(force bool) {
		if onProgress == nil {
			return
		}
		if !force && processed&15 != 0 && time.Since(lastReport) < 150*time.Millisecond {
			return
		}
		lastReport = time.Now()
		emit("running", "")
	}
	report(true)

	ctrl := db.ImportControllerFromContext(ctx)
	waitCtrl := func() error {
		if ctrl != nil {
			return ctrl.Wait(ctx, func() { emit("paused", "") }, func() { emit("running", "") })
		}
		return ctx.Err()
	}

	inExplicitTx := false
	defer func() {
		if inExplicitTx {
			_, _ = sqlConn.ExecContext(context.Background(), "ROLLBACK")
		}
		_, _ = sqlConn.ExecContext(context.Background(), "PRAGMA foreign_keys = ON")
	}()

	err = readSQLiteImportStream(stream, func(stmt string) error {
		if waitErr := waitCtrl(); waitErr != nil {
			return waitErr
		}
		upper := strings.ToUpper(strings.TrimSpace(stripLeadingComments(stmt)))
		res, execErr := sqlConn.ExecContext(ctx, stmt)
		if execErr != nil {
			if stopOnError {
				return fmt.Errorf("sqlite: statement %d: %w", processed+1, execErr)
			}
			processed++
			report(false)
			return nil
		}
		switch {
		case strings.HasPrefix(upper, "BEGIN"):
			inExplicitTx = true
		case strings.HasPrefix(upper, "COMMIT"), strings.HasPrefix(upper, "END"), strings.HasPrefix(upper, "ROLLBACK"):
			inExplicitTx = false
		}
		processed++
		if ra, raErr := res.RowsAffected(); raErr == nil && ra > 0 {
			affected += ra
		}
		report(false)
		return nil
	})
	if err != nil {
		return fail(err)
	}

	if inExplicitTx {
		if _, cErr := sqlConn.ExecContext(ctx, "COMMIT"); cErr != nil {
			return fail(fmt.Errorf("sqlite: commit import transaction: %w", cErr))
		}
		inExplicitTx = false
	}

	emit("done", "")
	return nil
}

func (c *Conn) ImportCSV(ctx context.Context, database, table string, r io.Reader, totalBytes int64, hasHeader bool, onProgress func(db.ImportProgress)) error {
	var processed int
	var affected int64
	var cr *byteCountingReader
	emit := func(phase, errMsg string) {
		if onProgress == nil {
			return
		}
		var read int64
		if cr != nil {
			read = cr.Count()
		}
		onProgress(db.ImportProgress{
			Phase:        phase,
			Processed:    processed,
			RowsAffected: affected,
			BytesRead:    read,
			TotalBytes:   totalBytes,
			Error:        errMsg,
		})
	}
	fail := func(err error) error {
		emit("error", err.Error())
		return err
	}

	if c.cfg.ReadOnly {
		return fail(db.ErrReadOnly)
	}
	schema, err := c.GetTableSchema(ctx, database, table)
	if err != nil {
		return fail(err)
	}

	var stream io.Reader
	var closeStream func()
	cr, stream, closeStream, err = openOptionalGzipReader(r)
	if err != nil {
		return fail(err)
	}
	defer closeStream()

	csvReader := csv.NewReader(stream)
	csvReader.ReuseRecord = true

	var targetCols []string
	var firstDataRow []string
	firstRec, err := csvReader.Read()
	if err != nil {
		if errors.Is(err, io.EOF) {
			return fail(fmt.Errorf("%w: CSV input is empty", db.ErrInvalidInput))
		}
		return fail(fmt.Errorf("sqlite: read CSV header: %w", err))
	}
	if len(firstRec) == 0 {
		return fail(fmt.Errorf("%w: CSV input contains no columns", db.ErrInvalidInput))
	}

	validCols := make(map[string]struct{}, len(schema.Columns))
	for _, col := range schema.Columns {
		validCols[col.Name] = struct{}{}
	}

	if hasHeader {
		targetCols = make([]string, len(firstRec))
		for i, colName := range firstRec {
			trimmed := strings.TrimSpace(strings.TrimPrefix(colName, "\ufeff"))
			if _, ok := validCols[trimmed]; !ok {
				return fail(fmt.Errorf("%w: CSV header column %q not found in %s.%s", db.ErrInvalidInput, trimmed, schema.Database, schema.Name))
			}
			targetCols[i] = trimmed
		}
	} else {
		for _, col := range schema.Columns {
			if strings.Contains(col.Extra, "GENERATED") {
				continue
			}
			targetCols = append(targetCols, col.Name)
		}
		if len(firstRec) > len(targetCols) {
			return fail(fmt.Errorf("%w: CSV row has %d columns, table has %d writable columns", db.ErrInvalidInput, len(firstRec), len(targetCols)))
		}
		targetCols = targetCols[:len(firstRec)]
		firstDataRow = append([]string(nil), firstRec...)
	}
	if len(targetCols) == 0 {
		return fail(fmt.Errorf("%w: no target columns for CSV import", db.ErrInvalidInput))
	}

	qCols := make([]string, len(targetCols))
	phs := make([]string, len(targetCols))
	for i, name := range targetCols {
		qCols[i] = QuoteIdentifier(name)
		phs[i] = "?"
	}
	insertSQL := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)",
		qualifiedRelation(schema.Database, schema.Name),
		strings.Join(qCols, ", "),
		strings.Join(phs, ", "),
	)

	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return fail(fmt.Errorf("sqlite: begin CSV import tx: %w", err))
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx, insertSQL)
	if err != nil {
		return fail(fmt.Errorf("sqlite: prepare CSV insert: %w", err))
	}
	defer stmt.Close()

	lastReport := time.Now()
	report := func(force bool) {
		if onProgress == nil {
			return
		}
		if !force && processed&63 != 0 && time.Since(lastReport) < 150*time.Millisecond {
			return
		}
		lastReport = time.Now()
		emit("running", "")
	}
	report(true)

	ctrl := db.ImportControllerFromContext(ctx)
	waitCtrl := func() error {
		if ctrl != nil {
			return ctrl.Wait(ctx, func() { emit("paused", "") }, func() { emit("running", "") })
		}
		return ctx.Err()
	}

	execRow := func(rec []string) error {
		if len(rec) != len(targetCols) {
			return fmt.Errorf("%w: CSV row %d has %d fields, expected %d", db.ErrInvalidInput, processed+1, len(rec), len(targetCols))
		}
		args := make([]any, len(rec))
		for i, v := range rec {
			args[i] = v
		}
		if _, err := stmt.ExecContext(ctx, args...); err != nil {
			return fmt.Errorf("sqlite: insert CSV row %d: %w", processed+1, err)
		}
		processed++
		affected++
		report(false)
		return nil
	}

	if firstDataRow != nil {
		if waitErr := waitCtrl(); waitErr != nil {
			return fail(waitErr)
		}
		if err := execRow(firstDataRow); err != nil {
			return fail(err)
		}
	}
	for {
		if waitErr := waitCtrl(); waitErr != nil {
			return fail(waitErr)
		}
		rec, err := csvReader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fail(fmt.Errorf("sqlite: parse CSV row %d: %w", processed+1, err))
		}
		if err := execRow(rec); err != nil {
			return fail(err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fail(fmt.Errorf("sqlite: commit CSV import tx: %w", err))
	}

	emit("done", "")
	return nil
}
