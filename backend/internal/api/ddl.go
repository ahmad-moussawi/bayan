package api

import (
	"io"
	"net/http"
	"strings"

	"woodb/internal/db"
)

func handleListCharsets() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		charsets, err := sess.Conn.ListCharsets(r.Context())
		if err != nil {
			writeDBError(w, err)
			return
		}
		if charsets == nil {
			charsets = []db.CharsetInfo{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"charsets": charsets})
	}
}

func handleCreateDatabase() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.CreateDatabaseRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.CreateDatabase(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleDropDatabase() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		preview := strings.EqualFold(r.URL.Query().Get("preview"), "true")
		if !preview && r.Body != nil {
			var body struct {
				Preview bool `json:"preview"`
			}
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
			preview = body.Preview
		}
		if !preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.DropDatabase(r.Context(), r.PathValue("db"), preview)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleCreateTable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.CreateTableRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.CreateTable(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleAlterTable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.AlterTableRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		req.Table = r.PathValue("table")
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.AlterTable(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleTableOperation() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.TableOperationRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		req.Table = r.PathValue("table")
		if !req.Preview && req.Action != "check" && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.TableOperation(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleBatchTableOperation() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.BatchTableOperationRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		req.Action = strings.ToLower(strings.TrimSpace(req.Action))
		if !req.Preview && req.Action != "check" && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.BatchTableOperation(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleShowCreateTable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		ddl, err := sess.Conn.ShowCreateTable(r.Context(), r.PathValue("db"), r.PathValue("table"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"ddl": ddl})
	}
}

func handleListProgrammables() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		res, err := sess.Conn.ListProgrammables(r.Context(), r.PathValue("db"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleShowCreateProgrammable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		ddl, err := sess.Conn.ShowCreateProgrammable(
			r.Context(),
			r.PathValue("db"),
			r.PathValue("kind"),
			r.PathValue("name"),
		)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"ddl": ddl})
	}
}

func handleDropProgrammable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		preview := strings.EqualFold(r.URL.Query().Get("preview"), "true")
		if !preview && r.Body != nil {
			var body struct {
				Preview bool `json:"preview"`
			}
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
			preview = body.Preview
		}
		if !preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.DropProgrammable(
			r.Context(),
			r.PathValue("db"),
			r.PathValue("kind"),
			r.PathValue("name"),
			preview,
		)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}
