package api

import (
	"errors"
	"net/http"
	"strings"

	"bayan/internal/db"
)

func handleListDatabases() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		dbs, err := sess.Conn.ListDatabases(r.Context())
		if err != nil {
			writeDBError(w, err)
			return
		}
		if dbs == nil {
			dbs = []db.DatabaseInfo{}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"databases": dbs,
		})
	}
}

func handleListObjects() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		database := r.PathValue("db")
		objs, err := sess.Conn.ListObjects(r.Context(), database)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, objs)
	}
}

func handleGetTableSchema() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		database := r.PathValue("db")
		table := r.PathValue("table")
		ctx := db.WithSchema(r.Context(), strings.TrimSpace(r.URL.Query().Get("schema")))
		schema, err := sess.Conn.GetTableSchema(ctx, database, table)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, schema)
	}
}

func writeDBError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, db.ErrInvalidInput):
		writeJSONError(w, http.StatusBadRequest, "invalid_input", err.Error())
	case errors.Is(err, db.ErrReadOnly):
		writeJSONError(w, http.StatusForbidden, "read_only", err.Error())
	default:
		writeJSONError(w, http.StatusBadRequest, "db_error", err.Error())
	}
}
