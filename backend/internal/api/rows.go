package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"bayan/internal/db"
)

type columnValuesRequest struct {
	Schema        string         `json:"schema,omitempty"`
	Search        string         `json:"search,omitempty"`
	Limit         int            `json:"limit,omitempty"`
	Filters       []db.RowFilter `json:"filters,omitempty"`
	RawWhere      string         `json:"rawWhere,omitempty"`
	DisplayColumn string         `json:"displayColumn,omitempty"`
	LookupValues  []string       `json:"lookupValues,omitempty"`
}

type insertRowRequest struct {
	Schema string         `json:"schema,omitempty"`
	Values map[string]any `json:"values"`
}

type updateRowRequest struct {
	Schema  string         `json:"schema,omitempty"`
	Key     map[string]any `json:"key"`
	Changes map[string]any `json:"changes"`
}

type deleteRowsRequest struct {
	Schema string           `json:"schema,omitempty"`
	Keys   []map[string]any `json:"keys"`
}

func handleQueryRows() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		q := r.URL.Query()

		page, _ := strconv.Atoi(q.Get("page"))
		pageSize, _ := strconv.Atoi(q.Get("pageSize"))

		var filters []db.RowFilter
		if rawFilters := strings.TrimSpace(q.Get("filters")); rawFilters != "" {
			if err := json.Unmarshal([]byte(rawFilters), &filters); err != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid_filters", "filters must be valid JSON array")
				return
			}
		} else if col := strings.TrimSpace(q.Get("filterCol")); col != "" {
			op := strings.TrimSpace(q.Get("filterOp"))
			if op == "" {
				op = "="
			}
			filters = append(filters, db.RowFilter{
				Column:   col,
				Operator: op,
				Value:    q.Get("filterVal"),
			})
		}

		var groupBy []db.GroupBySpec
		if rawGroupBy := strings.TrimSpace(q.Get("groupBy")); rawGroupBy != "" {
			if err := json.Unmarshal([]byte(rawGroupBy), &groupBy); err != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid_group_by", "groupBy must be valid JSON array")
				return
			}
		}

		var aggregates []db.GroupAggregate
		if rawAggs := strings.TrimSpace(q.Get("aggregates")); rawAggs != "" {
			if err := json.Unmarshal([]byte(rawAggs), &aggregates); err != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid_aggregates", "aggregates must be valid JSON array")
				return
			}
		}

		res, err := sess.Conn.QueryRows(r.Context(), db.RowQueryRequest{
			Database:   r.PathValue("db"),
			Schema:     strings.TrimSpace(q.Get("schema")),
			Table:      r.PathValue("table"),
			Page:       page,
			PageSize:   pageSize,
			SortColumn: q.Get("sort"),
			SortDir:    q.Get("dir"),
			Filters:    filters,
			RawSelect:  strings.TrimSpace(q.Get("rawSelect")),
			RawWhere:   strings.TrimSpace(q.Get("rawWhere")),
			GroupBy:    groupBy,
			Aggregates: aggregates,
		})
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleInsertRow() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}

		var req insertRowRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		ctx := db.WithSchema(r.Context(), firstNonEmpty(req.Schema, r.URL.Query().Get("schema")))
		affected, err := sess.Conn.InsertRow(ctx, r.PathValue("db"), r.PathValue("table"), req.Values)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"rowsAffected": affected})
	}
}

func handleUpdateRow() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}

		var req updateRowRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		ctx := db.WithSchema(r.Context(), firstNonEmpty(req.Schema, r.URL.Query().Get("schema")))
		affected, err := sess.Conn.UpdateRow(ctx, r.PathValue("db"), r.PathValue("table"), req.Key, req.Changes)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"rowsAffected": affected})
	}
}

func handleDeleteRows() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}

		var req deleteRowsRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		ctx := db.WithSchema(r.Context(), firstNonEmpty(req.Schema, r.URL.Query().Get("schema")))
		affected, err := sess.Conn.DeleteRows(ctx, r.PathValue("db"), r.PathValue("table"), req.Keys)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int64{"rowsAffected": affected})
	}
}

func handleQueryColumnValues() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())

		var req columnValuesRequest
		if r.Body != nil {
			if err := decodeJSON(w, r, &req); err != nil && !errors.Is(err, io.EOF) {
				writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
				return
			}
		}

		schema := firstNonEmpty(req.Schema, r.URL.Query().Get("schema"))
		res, err := sess.Conn.QueryColumnValues(r.Context(), db.ColumnValuesRequest{
			Database:      r.PathValue("db"),
			Schema:        schema,
			Table:         r.PathValue("table"),
			Column:        r.PathValue("column"),
			Search:        req.Search,
			Limit:         req.Limit,
			Filters:       req.Filters,
			RawWhere:      strings.TrimSpace(req.RawWhere),
			DisplayColumn: strings.TrimSpace(req.DisplayColumn),
			LookupValues:  req.LookupValues,
		})
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
	}
	return ""
}
