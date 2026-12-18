package api

import (
	"io"
	"net/http"
	"strings"

	"bayan/internal/db"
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
		force := strings.EqualFold(r.URL.Query().Get("force"), "true")
		if r.Body != nil {
			var body struct {
				Preview bool `json:"preview"`
				Force   bool `json:"force"`
			}
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
			if body.Preview {
				preview = true
			}
			if body.Force {
				force = true
			}
		}
		if !preview && !requireWritable(w, sess) {
			return
		}
		var (
			res *db.DDLResult
			err error
		)
		if fdm, ok := sess.Conn.(db.ForceDropDatabaseManager); ok {
			res, err = fdm.DropDatabaseWithOptions(r.Context(), r.PathValue("db"), force, preview)
		} else {
			res, err = sess.Conn.DropDatabase(r.Context(), r.PathValue("db"), preview)
		}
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

func isReadOnlyMaintenanceAction(caps db.Capabilities, action string) bool {
	act := strings.ToLower(strings.TrimSpace(action))
	for _, m := range caps.MaintenanceActions {
		if strings.EqualFold(m.ID, act) {
			return m.ReadOnly
		}
	}
	return act == "check"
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
		if !req.Preview && !isReadOnlyMaintenanceAction(sess.Conn.Capabilities(), req.Action) && !requireWritable(w, sess) {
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
		if !req.Preview && !isReadOnlyMaintenanceAction(sess.Conn.Capabilities(), req.Action) && !requireWritable(w, sess) {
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
		ctx := db.WithSchema(r.Context(), strings.TrimSpace(r.URL.Query().Get("schema")))
		ddl, err := sess.Conn.ShowCreateTable(ctx, r.PathValue("db"), r.PathValue("table"))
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
		q := r.URL.Query()
		ctx := db.WithSchema(r.Context(), strings.TrimSpace(q.Get("schema")))
		ctx = db.WithTable(ctx, strings.TrimSpace(q.Get("table")))
		ddl, err := sess.Conn.ShowCreateProgrammable(
			ctx,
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
		q := r.URL.Query()
		preview := strings.EqualFold(q.Get("preview"), "true")
		schemaName := strings.TrimSpace(q.Get("schema"))
		tableName := strings.TrimSpace(q.Get("table"))
		if r.Body != nil {
			var body struct {
				Preview bool   `json:"preview"`
				Schema  string `json:"schema"`
				Table   string `json:"table"`
			}
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
			if body.Preview {
				preview = true
			}
			if strings.TrimSpace(body.Schema) != "" {
				schemaName = strings.TrimSpace(body.Schema)
			}
			if strings.TrimSpace(body.Table) != "" {
				tableName = strings.TrimSpace(body.Table)
			}
		}
		if !preview && !requireWritable(w, sess) {
			return
		}
		ctx := db.WithSchema(r.Context(), schemaName)
		ctx = db.WithTable(ctx, tableName)
		res, err := sess.Conn.DropProgrammable(
			ctx,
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

func handleCreateSchema() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		sm, ok := sess.Conn.(db.SchemaManager)
		if !ok {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "schemas are not supported by this engine")
			return
		}
		var req db.CreateSchemaRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sm.CreateSchema(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleDropSchema() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		sm, ok := sess.Conn.(db.SchemaManager)
		if !ok {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "schemas are not supported by this engine")
			return
		}
		preview := strings.EqualFold(r.URL.Query().Get("preview"), "true")
		cascade := strings.EqualFold(r.URL.Query().Get("cascade"), "true")
		if r.Body != nil {
			var body struct {
				Preview bool `json:"preview"`
				Cascade bool `json:"cascade"`
			}
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
			if body.Preview {
				preview = true
			}
			if body.Cascade {
				cascade = true
			}
		}
		if !preview && !requireWritable(w, sess) {
			return
		}
		res, err := sm.DropSchema(r.Context(), r.PathValue("db"), r.PathValue("schema"), cascade, preview)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleDatabaseOperation() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		dmm, ok := sess.Conn.(db.DatabaseMaintenanceManager)
		if !ok {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "database maintenance operations are not supported by this engine")
			return
		}
		var req db.DatabaseOperationRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		req.Database = r.PathValue("db")
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := dmm.DatabaseOperation(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleRefreshMaterializedView() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		mvm, ok := sess.Conn.(db.MaterializedViewManager)
		if !ok {
			writeJSONError(w, http.StatusNotImplemented, "unsupported", "materialized views are not supported by this engine")
			return
		}
		var body struct {
			Schema       string `json:"schema"`
			Concurrently bool   `json:"concurrently"`
			Preview      bool   `json:"preview"`
		}
		if r.Body != nil {
			if err := decodeJSON(w, r, &body); err != nil && err != io.EOF {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
		}
		schemaName := strings.TrimSpace(body.Schema)
		if schemaName == "" {
			schemaName = strings.TrimSpace(r.URL.Query().Get("schema"))
		}
		if !body.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := mvm.RefreshMaterializedView(r.Context(), r.PathValue("db"), schemaName, r.PathValue("name"), body.Concurrently, body.Preview)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}
