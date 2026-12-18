package api

import (
	"bufio"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"bayan/internal/db"
	"bayan/internal/session"
)

type exportByteCounter struct {
	w io.Writer
	n atomic.Int64
}

func (c *exportByteCounter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	if n > 0 {
		c.n.Add(int64(n))
	}
	return n, err
}

func (c *exportByteCounter) Count() int64 {
	return c.n.Load()
}

func optionalQueryBool(q url.Values, key string) *bool {
	raw, exists := q[key]
	if !exists || len(raw) == 0 {
		return nil
	}
	v := strings.TrimSpace(raw[0])
	if v == "" {
		return nil
	}
	b := v != "false" && v != "0"
	return &b
}

func queryBoolTrue(q url.Values, key string) bool {
	v := strings.TrimSpace(q.Get(key))
	return strings.EqualFold(v, "true") || v == "1"
}

func handleExport(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		q := r.URL.Query()

		database := strings.TrimSpace(q.Get("database"))
		if database == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "database is required")
			return
		}
		schemaName := strings.TrimSpace(q.Get("schema"))

		format := strings.ToLower(strings.TrimSpace(q.Get("format")))
		if format == "" {
			format = "sql"
		}

		var tables []string
		if raw := strings.TrimSpace(q.Get("tables")); raw != "" {
			for _, part := range strings.Split(raw, ",") {
				if t := strings.TrimSpace(part); t != "" {
					tables = append(tables, t)
				}
			}
		}

		includeStructure := q.Get("structure") != "false"
		includeData := q.Get("data") != "false"
		batchSize, _ := strconv.Atoi(q.Get("batchSize"))
		lineEnding := q.Get("lineEnding")
		useGzip := strings.EqualFold(q.Get("gzip"), "true") || q.Get("gzip") == "1"
		exportID := strings.TrimSpace(q.Get("exportId"))

		ext := format
		contentType := "application/sql; charset=utf-8"
		switch format {
		case "csv":
			contentType = "text/csv; charset=utf-8"
		case "json":
			contentType = "application/json; charset=utf-8"
		case "sql":
			contentType = "application/sql; charset=utf-8"
		default:
			writeJSONError(w, http.StatusBadRequest, "invalid_input", fmt.Sprintf("unsupported export format %q", format))
			return
		}

		filename := sanitizeFilename(database)
		if len(tables) == 1 {
			filename = sanitizeFilename(database + "_" + tables[0])
		}
		filename += "." + ext
		if useGzip {
			filename += ".gz"
			contentType = "application/gzip"
		}

		expCtx, cancel := context.WithCancel(r.Context())
		defer cancel()

		var tracker *session.ExportTracker
		if exportID != "" && sessions != nil {
			if tr, trErr := sessions.GetOrCreateExport(sess.ID, exportID); trErr == nil {
				tracker = tr
				tracker.SetCancel(cancel)
			}
		}

		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		w.Header().Set("Cache-Control", "no-store")

		bc := &exportByteCounter{w: w}
		var dst io.Writer = bc
		var outBW *bufio.Writer
		var gw *gzip.Writer
		if useGzip {
			outBW = bufio.NewWriterSize(bc, 128*1024)
			var gzErr error
			gw, gzErr = gzip.NewWriterLevel(outBW, gzip.BestSpeed)
			if gzErr != nil {
				gw = gzip.NewWriter(outBW)
			}
			dst = gw
		}

		var (
			lastMu       sync.Mutex
			lastSnapshot = db.ExportProgress{
				ExportID: exportID,
				Phase:    "running",
			}
		)
		var onProgress func(db.ExportProgress)
		if tracker != nil {
			tracker.Update(lastSnapshot)
			onProgress = func(p db.ExportProgress) {
				p.ExportID = exportID
				if outer := bc.Count(); !useGzip && outer > p.BytesWritten {
					p.BytesWritten = outer
				}
				lastMu.Lock()
				lastSnapshot = p
				lastMu.Unlock()
				tracker.Update(p)
			}
		}

		err := sess.Conn.Export(expCtx, db.ExportRequest{
			Database:           database,
			Schema:             schemaName,
			Tables:             tables,
			Format:             format,
			IncludeStructure:   includeStructure,
			IncludeData:        includeData,
			BatchSize:          batchSize,
			LineEnding:         lineEnding,
			DropTable:          optionalQueryBool(q, "dropTable"),
			DropCascade:        queryBoolTrue(q, "dropCascade"),
			CreateIfNotExists:  queryBoolTrue(q, "createIfNotExists"),
			CreateSchema:       queryBoolTrue(q, "createSchema"),
			CreateDatabase:     queryBoolTrue(q, "createDatabase"),
			DisableForeignKeys: optionalQueryBool(q, "disableForeignKeys"),
			LockTables:         queryBoolTrue(q, "lockTables"),
			InsertMode:         strings.TrimSpace(q.Get("insertMode")),
			CompleteInserts:    optionalQueryBool(q, "completeInserts"),
			SingleTransaction:  queryBoolTrue(q, "singleTransaction"),
			IncludeAutoInc:     optionalQueryBool(q, "includeAutoInc"),
			ResetSequences:     optionalQueryBool(q, "resetSequences"),
			OnProgress:         onProgress,
		}, dst)

		if gw != nil {
			if gzErr := gw.Close(); err == nil && gzErr != nil {
				err = gzErr
			}
		}
		if outBW != nil {
			if flushErr := outBW.Flush(); err == nil && flushErr != nil {
				err = flushErr
			}
		}

		if tracker != nil {
			lastMu.Lock()
			final := lastSnapshot
			lastMu.Unlock()
			final.ExportID = exportID
			if written := bc.Count(); written > 0 && (useGzip || written > final.BytesWritten) {
				final.BytesWritten = written
			}
			switch {
			case err != nil && (errors.Is(err, context.Canceled) || tracker.IsCancelled()):
				final.Phase = "cancelled"
				final.Error = "export cancelled"
			case err != nil:
				final.Phase = "error"
				final.Error = err.Error()
			case tracker.IsCancelled():
				final.Phase = "cancelled"
				final.Error = "export cancelled"
			default:
				final.Phase = "done"
				final.Error = ""
			}
			tracker.Update(final)
		}

		if err != nil {
			// Headers may already be written once streaming starts; log/ignore safely if already flushed.
			return
		}
	}
}

func exportSSEEventName(phase string) string {
	switch phase {
	case "done", "cancelled":
		return "complete"
	case "error":
		return "error"
	default:
		return "progress"
	}
}

func handleExportProgress(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		exportID := strings.TrimSpace(r.PathValue("exportId"))
		if exportID == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "exportId is required")
			return
		}

		tracker, err := sessions.GetOrCreateExport(sess.ID, exportID)
		if err != nil {
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
			return
		}

		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no")

		flusher, _ := w.(http.Flusher)
		writeSnapshot := func(p db.ExportProgress) {
			p.ExportID = exportID
			data, _ := json.Marshal(p)
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", exportSSEEventName(p.Phase), data)
			if flusher != nil {
				flusher.Flush()
			}
		}

		initial, ch, done, unsubscribe := tracker.Subscribe()
		defer unsubscribe()

		if initial != nil {
			writeSnapshot(*initial)
		} else {
			writeSnapshot(db.ExportProgress{
				ExportID: exportID,
				Phase:    "running",
			})
		}
		if done || ch == nil {
			return
		}

		idle := time.NewTimer(60 * time.Second)
		defer idle.Stop()

		for {
			select {
			case <-r.Context().Done():
				return
			case <-idle.C:
				writeSnapshot(db.ExportProgress{
					ExportID: exportID,
					Phase:    "error",
					Error:    "timed out waiting for export progress",
				})
				return
			case snap, ok := <-ch:
				if !ok {
					return
				}
				writeSnapshot(snap)
				if snap.Phase == "done" || snap.Phase == "error" || snap.Phase == "cancelled" {
					return
				}
				if !idle.Stop() {
					select {
					case <-idle.C:
					default:
					}
				}
				idle.Reset(60 * time.Second)
			}
		}
	}
}

func handleCancelExport(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		exportID := strings.TrimSpace(r.PathValue("exportId"))
		if exportID == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "exportId is required")
			return
		}

		if err := sessions.CancelExport(sess.ID, exportID); err != nil {
			if errors.Is(err, session.ErrExportNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"cancelled": true})
	}
}

func handleImport(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}

		mr, err := r.MultipartReader()
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_multipart", "multipart/form-data required")
			return
		}

		var (
			importID    string
			database    string
			schemaName  string
			table       string
			format      = "sql"
			hasHeader   = true
			stopOnError = true
			totalBytes  int64
			filePart    io.Reader
		)

		for {
			part, partErr := mr.NextPart()
			if partErr == io.EOF {
				break
			}
			if partErr != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid_multipart", partErr.Error())
				return
			}

			name := part.FormName()
			if name == "file" {
				filePart = part
				break
			}

			valBytes, readErr := io.ReadAll(io.LimitReader(part, 64*1024))
			_ = part.Close()
			if readErr != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid_multipart", readErr.Error())
				return
			}
			val := strings.TrimSpace(string(valBytes))
			switch name {
			case "importId":
				importID = val
			case "database":
				database = val
			case "schema":
				schemaName = val
			case "table":
				table = val
			case "format":
				if val != "" {
					format = strings.ToLower(val)
				}
			case "hasHeader":
				hasHeader = val != "false" && val != "0"
			case "stopOnError":
				stopOnError = val != "false" && val != "0"
			case "totalBytes":
				totalBytes, _ = strconv.ParseInt(val, 10, 64)
			}
		}

		if database == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "database is required before file field")
			return
		}
		if filePart == nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "file field is required")
			return
		}

		if totalBytes <= 0 && r.ContentLength > 0 {
			totalBytes = r.ContentLength
		}

		executeStreamingImport(w, r, sessions, sess, importID, database, schemaName, table, format, hasHeader, stopOnError, totalBytes, filePart)
	}
}

func executeStreamingImport(
	w http.ResponseWriter,
	r *http.Request,
	sessions *session.Manager,
	sess *session.Session,
	importID string,
	database string,
	schemaName string,
	table string,
	format string,
	hasHeader bool,
	stopOnError bool,
	totalBytes int64,
	filePart io.Reader,
) {
	if importID == "" {
		importID = "imp-" + newQueryID()
	}
	ctrl := db.NewImportController()
	if err := sessions.RegisterImport(sess.ID, importID, ctrl); err != nil {
		writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
		return
	}
	defer sessions.UnregisterImport(sess.ID, importID)
	impCtx := db.WithSchema(db.WithImportController(r.Context(), ctrl), strings.TrimSpace(schemaName))

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")

	flusher, _ := w.(http.Flusher)
	var writeMu sync.Mutex
	sendSSE := func(event string, payload db.ImportProgress) {
		payload.ImportID = importID
		data, _ := json.Marshal(payload)
		writeMu.Lock()
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, data)
		if flusher != nil {
			flusher.Flush()
		}
		writeMu.Unlock()
	}

	onProgress := func(p db.ImportProgress) {
		ev := "progress"
		switch p.Phase {
		case "done":
			ev = "complete"
		case "error":
			ev = "error"
		}
		sendSSE(ev, p)
	}

	sendSSE("progress", db.ImportProgress{
		Phase:      "running",
		TotalBytes: totalBytes,
	})

	switch format {
	case "sql":
		_ = sess.Conn.ImportSQL(impCtx, database, filePart, totalBytes, stopOnError, onProgress)
	case "csv":
		if table == "" {
			sendSSE("error", db.ImportProgress{Phase: "error", Error: "table is required for CSV import"})
			return
		}
		_ = sess.Conn.ImportCSV(impCtx, database, table, filePart, totalBytes, hasHeader, onProgress)
	default:
		sendSSE("error", db.ImportProgress{Phase: "error", Error: fmt.Sprintf("unsupported import format %q", format)})
	}
}

func handlePauseImport(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		importID := strings.TrimSpace(r.PathValue("importId"))
		if importID == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "importId is required")
			return
		}
		paused, err := sessions.PauseImport(sess.ID, importID)
		if err != nil {
			if errors.Is(err, session.ErrImportNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"paused": paused})
	}
}

func handleResumeImport(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		importID := strings.TrimSpace(r.PathValue("importId"))
		if importID == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "importId is required")
			return
		}
		resumed, err := sessions.ResumeImport(sess.ID, importID)
		if err != nil {
			if errors.Is(err, session.ErrImportNotFound) {
				writeJSONError(w, http.StatusNotFound, "not_found", err.Error())
				return
			}
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"resumed": resumed})
	}
}

func handleGlobalSearch() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if q == "" {
			writeJSON(w, http.StatusOK, map[string]any{"results": []db.SearchResult{}})
			return
		}

		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		rawDBs := r.URL.Query()["db"]
		dbs := make([]string, 0, len(rawDBs))
		for _, dbName := range rawDBs {
			if trimmed := strings.TrimSpace(dbName); trimmed != "" {
				dbs = append(dbs, trimmed)
			}
		}
		results, err := sess.Conn.GlobalSearch(r.Context(), q, dbs, limit)
		if err != nil {
			writeDBError(w, err)
			return
		}
		if results == nil {
			results = []db.SearchResult{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": results})
	}
}

func sanitizeFilename(name string) string {
	var sb strings.Builder
	for _, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			sb.WriteRune(r)
		} else {
			sb.WriteByte('_')
		}
	}
	if sb.Len() == 0 {
		return "bayan_export"
	}
	return sb.String()
}
