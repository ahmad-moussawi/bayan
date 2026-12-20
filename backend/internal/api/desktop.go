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
	"os"
	"path/filepath"
	"strings"
	"sync"

	"bayan/internal/db"
	"bayan/internal/session"
)

const maxPickedFiles = 64

// DesktopHooks provides native OS dialogs and external URL opening when running inside a desktop shell.
type DesktopHooks struct {
	SaveFile         func(defaultFilename string) (string, error)
	OpenFile         func(title string) (string, error)
	OpenDatabaseFile func(title string) (string, error)
	OpenURL          func(targetURL string) error
}

type desktopExportHTTPRequest struct {
	ExportID           string   `json:"exportId"`
	Stream             bool     `json:"stream"`
	Database           string   `json:"database"`
	Schema             string   `json:"schema"`
	Tables             []string `json:"tables"`
	Format             string   `json:"format"`
	IncludeStructure   *bool    `json:"includeStructure"`
	IncludeData        *bool    `json:"includeData"`
	BatchSize          int      `json:"batchSize"`
	LineEnding         string   `json:"lineEnding"`
	Gzip               bool     `json:"gzip"`
	DropTable          *bool    `json:"dropTable"`
	DropCascade        bool     `json:"dropCascade"`
	CreateIfNotExists  bool     `json:"createIfNotExists"`
	CreateSchema       bool     `json:"createSchema"`
	CreateDatabase     bool     `json:"createDatabase"`
	DisableForeignKeys *bool    `json:"disableForeignKeys"`
	LockTables         bool     `json:"lockTables"`
	InsertMode         string   `json:"insertMode"`
	CompleteInserts    *bool    `json:"completeInserts"`
	SingleTransaction  bool     `json:"singleTransaction"`
	IncludeAutoInc     *bool    `json:"includeAutoInc"`
	ResetSequences     *bool    `json:"resetSequences"`
}

type desktopImportHTTPRequest struct {
	ImportID    string `json:"importId"`
	FileToken   string `json:"fileToken"`
	Database    string `json:"database"`
	Schema      string `json:"schema"`
	Table       string `json:"table"`
	Format      string `json:"format"`
	HasHeader   *bool  `json:"hasHeader"`
	StopOnError *bool  `json:"stopOnError"`
}

type pickedFileStore struct {
	mu    sync.Mutex
	order []string
	paths map[string]string
}

func newPickedFileStore() *pickedFileStore {
	return &pickedFileStore{paths: make(map[string]string)}
}

func (s *pickedFileStore) put(path string) string {
	token := "file-" + newQueryID()
	s.mu.Lock()
	s.order = append(s.order, token)
	s.paths[token] = path
	for len(s.order) > maxPickedFiles {
		evict := s.order[0]
		s.order = s.order[1:]
		delete(s.paths, evict)
	}
	s.mu.Unlock()
	return token
}

func (s *pickedFileStore) get(token string) (string, bool) {
	s.mu.Lock()
	path, ok := s.paths[token]
	s.mu.Unlock()
	return path, ok
}

func handleDesktopExport(sessions *session.Manager, hooks *DesktopHooks) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if hooks == nil || hooks.SaveFile == nil {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "native save dialog unavailable")
			return
		}

		var req desktopExportHTTPRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		database := strings.TrimSpace(req.Database)
		if database == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "database is required")
			return
		}

		format := strings.ToLower(strings.TrimSpace(req.Format))
		if format == "" {
			format = "sql"
		}
		if format != "sql" && format != "csv" && format != "json" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", fmt.Sprintf("unsupported export format %q", format))
			return
		}

		var tables []string
		for _, t := range req.Tables {
			if trimmed := strings.TrimSpace(t); trimmed != "" {
				tables = append(tables, trimmed)
			}
		}

		filename := sanitizeFilename(database)
		if len(tables) == 1 {
			filename = sanitizeFilename(database + "_" + tables[0])
		}
		filename += "." + format
		if req.Gzip {
			filename += ".gz"
		}

		wantsSSE := req.Stream || strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream")
		exportID := strings.TrimSpace(req.ExportID)

		savePath, err := hooks.SaveFile(filename)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "dialog_failed", err.Error())
			return
		}
		if strings.TrimSpace(savePath) == "" {
			if wantsSSE {
				w.Header().Set("Content-Type", "text/event-stream")
				w.Header().Set("Cache-Control", "no-cache")
				w.Header().Set("X-Accel-Buffering", "no")
				flusher, _ := w.(http.Flusher)
				data, _ := json.Marshal(db.ExportProgress{
					ExportID: exportID,
					Phase:    "cancelled",
				})
				_, _ = fmt.Fprintf(w, "event: complete\ndata: %s\n\n", data)
				if flusher != nil {
					flusher.Flush()
				}
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"cancelled": true})
			return
		}

		f, err := os.OpenFile(savePath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "write_failed", fmt.Sprintf("open %s: %v", savePath, err))
			return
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

		bc := &exportByteCounter{w: f}
		var dst io.Writer = bc
		var fileBW *bufio.Writer
		var gw *gzip.Writer
		if req.Gzip {
			fileBW = bufio.NewWriterSize(bc, 256*1024)
			var gzErr error
			gw, gzErr = gzip.NewWriterLevel(fileBW, gzip.BestSpeed)
			if gzErr != nil {
				gw = gzip.NewWriter(fileBW)
			}
			dst = gw
		}

		includeStructure := req.IncludeStructure == nil || *req.IncludeStructure
		includeData := req.IncludeData == nil || *req.IncludeData

		var writeMu sync.Mutex
		var flusher http.Flusher
		sendSSE := func(p db.ExportProgress) {
			p.ExportID = exportID
			data, _ := json.Marshal(p)
			writeMu.Lock()
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", exportSSEEventName(p.Phase), data)
			if flusher != nil {
				flusher.Flush()
			}
			writeMu.Unlock()
		}

		var (
			lastMu       sync.Mutex
			lastSnapshot = db.ExportProgress{
				ExportID: exportID,
				Phase:    "running",
			}
		)

		if wantsSSE {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("X-Accel-Buffering", "no")
			flusher, _ = w.(http.Flusher)
			sendSSE(lastSnapshot)
		}

		var onProgress func(db.ExportProgress)
		if wantsSSE || tracker != nil {
			if tracker != nil {
				tracker.Update(lastSnapshot)
			}
			onProgress = func(p db.ExportProgress) {
				p.ExportID = exportID
				if outer := bc.Count(); !req.Gzip && outer > p.BytesWritten {
					p.BytesWritten = outer
				}
				lastMu.Lock()
				lastSnapshot = p
				lastMu.Unlock()
				if tracker != nil {
					tracker.Update(p)
				}
				if wantsSSE {
					sendSSE(p)
				}
			}
		}

		exportErr := sess.Conn.Export(expCtx, db.ExportRequest{
			Database:           database,
			Schema:             strings.TrimSpace(req.Schema),
			Tables:             tables,
			Format:             format,
			IncludeStructure:   includeStructure,
			IncludeData:        includeData,
			BatchSize:          req.BatchSize,
			LineEnding:         req.LineEnding,
			DropTable:          req.DropTable,
			DropCascade:        req.DropCascade,
			CreateIfNotExists:  req.CreateIfNotExists,
			CreateSchema:       req.CreateSchema,
			CreateDatabase:     req.CreateDatabase,
			DisableForeignKeys: req.DisableForeignKeys,
			LockTables:         req.LockTables,
			InsertMode:         req.InsertMode,
			CompleteInserts:    req.CompleteInserts,
			SingleTransaction:  req.SingleTransaction,
			IncludeAutoInc:     req.IncludeAutoInc,
			ResetSequences:     req.ResetSequences,
			OnProgress:         onProgress,
		}, dst)

		if gw != nil {
			if gzErr := gw.Close(); exportErr == nil && gzErr != nil {
				exportErr = gzErr
			}
		}
		if fileBW != nil {
			if flushErr := fileBW.Flush(); exportErr == nil && flushErr != nil {
				exportErr = flushErr
			}
		}
		if closeErr := f.Close(); exportErr == nil && closeErr != nil {
			exportErr = closeErr
		}
		if exportErr != nil {
			_ = os.Remove(savePath)
		}

		if tracker != nil || wantsSSE {
			lastMu.Lock()
			final := lastSnapshot
			lastMu.Unlock()
			final.ExportID = exportID
			if written := bc.Count(); written > 0 && (req.Gzip || written > final.BytesWritten) {
				final.BytesWritten = written
			}
			isCancelled := exportErr != nil && (errors.Is(exportErr, context.Canceled) || (tracker != nil && tracker.IsCancelled()))
			switch {
			case isCancelled:
				final.Phase = "cancelled"
				final.Error = "export cancelled"
			case exportErr != nil:
				final.Phase = "error"
				final.Error = exportErr.Error()
			default:
				final.Phase = "done"
				final.SavedPath = savePath
				final.Error = ""
			}
			if tracker != nil {
				tracker.Update(final)
			}
			if wantsSSE {
				sendSSE(final)
				return
			}
		}

		if exportErr != nil {
			writeDBError(w, exportErr)
			return
		}

		writeJSON(w, http.StatusOK, map[string]any{
			"cancelled": false,
			"savedPath": savePath,
		})
	}
}

func handleDesktopPickImportFile(hooks *DesktopHooks, store *pickedFileStore) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		if hooks == nil || hooks.OpenFile == nil {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "native open dialog unavailable")
			return
		}
		path, err := hooks.OpenFile("Select SQL or CSV file to import")
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "dialog_failed", err.Error())
			return
		}
		if strings.TrimSpace(path) == "" {
			writeJSON(w, http.StatusOK, map[string]any{"cancelled": true})
			return
		}
		info, err := os.Stat(path)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_file", err.Error())
			return
		}
		if info.IsDir() {
			writeJSONError(w, http.StatusBadRequest, "invalid_file", "selected path is a directory")
			return
		}
		token := store.put(path)
		writeJSON(w, http.StatusOK, map[string]any{
			"cancelled": false,
			"fileToken": token,
			"name":      filepath.Base(path),
			"size":      info.Size(),
		})
	}
}

func handleDesktopPickDatabaseFile(hooks *DesktopHooks) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		if hooks == nil || hooks.OpenDatabaseFile == nil {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "native database file dialog unavailable")
			return
		}
		path, err := hooks.OpenDatabaseFile("Select SQLite database file")
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "dialog_failed", err.Error())
			return
		}
		if strings.TrimSpace(path) == "" {
			writeJSON(w, http.StatusOK, map[string]any{"cancelled": true})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"cancelled": false,
			"path":      path,
		})
	}
}

func handleDesktopOpenURL(hooks *DesktopHooks) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if hooks == nil || hooks.OpenURL == nil {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "native open URL handler unavailable")
			return
		}
		var req struct {
			URL string `json:"url"`
		}
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		rawURL := strings.TrimSpace(req.URL)
		parsed, err := url.Parse(rawURL)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			writeJSONError(w, http.StatusBadRequest, "invalid_url", "only http and https URLs with a valid host can be opened")
			return
		}
		if err := hooks.OpenURL(parsed.String()); err != nil {
			writeJSONError(w, http.StatusInternalServerError, "open_url_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"opened": true})
	}
}

func handleDesktopImport(sessions *session.Manager, store *pickedFileStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}

		var req desktopImportHTTPRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		database := strings.TrimSpace(req.Database)
		if database == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "database is required")
			return
		}

		path, ok := store.get(strings.TrimSpace(req.FileToken))
		if !ok {
			writeJSONError(w, http.StatusBadRequest, "invalid_file", "selected file token not found or expired")
			return
		}

		f, err := os.Open(path)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_file", err.Error())
			return
		}
		defer f.Close()

		var totalBytes int64
		if info, statErr := f.Stat(); statErr == nil {
			totalBytes = info.Size()
		}

		format := strings.ToLower(strings.TrimSpace(req.Format))
		if format == "" {
			format = "sql"
		}
		hasHeader := req.HasHeader == nil || *req.HasHeader
		stopOnError := req.StopOnError == nil || *req.StopOnError

		executeStreamingImport(
			w,
			r,
			sessions,
			sess,
			strings.TrimSpace(req.ImportID),
			database,
			strings.TrimSpace(req.Schema),
			strings.TrimSpace(req.Table),
			format,
			hasHeader,
			stopOnError,
			totalBytes,
			f,
		)
	}
}
