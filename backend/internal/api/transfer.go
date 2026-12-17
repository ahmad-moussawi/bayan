package api

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"

	"woodb/internal/db"
	"woodb/internal/session"
)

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

func handleExport() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		q := r.URL.Query()

		database := strings.TrimSpace(q.Get("database"))
		if database == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "database is required")
			return
		}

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

		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
		w.Header().Set("Cache-Control", "no-store")

		var dst io.Writer = w
		var gw *gzip.Writer
		if useGzip {
			gw = gzip.NewWriter(w)
			dst = gw
		}

		err := sess.Conn.Export(r.Context(), db.ExportRequest{
			Database:           database,
			Tables:             tables,
			Format:             format,
			IncludeStructure:   includeStructure,
			IncludeData:        includeData,
			BatchSize:          batchSize,
			LineEnding:         lineEnding,
			DropTable:          optionalQueryBool(q, "dropTable"),
			CreateIfNotExists:  queryBoolTrue(q, "createIfNotExists"),
			CreateDatabase:     queryBoolTrue(q, "createDatabase"),
			DisableForeignKeys: optionalQueryBool(q, "disableForeignKeys"),
			LockTables:         queryBoolTrue(q, "lockTables"),
			InsertMode:         strings.TrimSpace(q.Get("insertMode")),
			CompleteInserts:    optionalQueryBool(q, "completeInserts"),
			SingleTransaction:  queryBoolTrue(q, "singleTransaction"),
			IncludeAutoInc:     optionalQueryBool(q, "includeAutoInc"),
		}, dst)

		if gw != nil {
			_ = gw.Close()
		}
		if err != nil {
			// Headers may already be written once streaming starts; log/ignore safely if already flushed.
			return
		}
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

		executeStreamingImport(w, r, sessions, sess, importID, database, table, format, hasHeader, stopOnError, totalBytes, filePart)
	}
}

func executeStreamingImport(
	w http.ResponseWriter,
	r *http.Request,
	sessions *session.Manager,
	sess *session.Session,
	importID string,
	database string,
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
	impCtx := db.WithImportController(r.Context(), ctrl)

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
		return "woodb_export"
	}
	return sb.String()
}
