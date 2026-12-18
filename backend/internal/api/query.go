package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"
	"time"

	"bayan/internal/db"
	"bayan/internal/session"
)

type executeQueryHTTPRequest struct {
	QueryID  string `json:"queryId"`
	Database string `json:"database"`
	Schema   string `json:"schema"`
	SQL      string `json:"sql"`
	MaxRows  int    `json:"maxRows"`
}

func handleExecuteQuery(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())

		var req executeQueryHTTPRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		queryID := strings.TrimSpace(req.QueryID)
		if queryID == "" {
			queryID = newQueryID()
		}

		qCtx, cancel := context.WithCancel(r.Context())
		defer cancel()

		if err := sessions.RegisterQuery(sess.ID, queryID, cancel); err != nil {
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", err.Error())
			return
		}
		defer sessions.UnregisterQuery(sess.ID, queryID)

		res, err := sess.Conn.ExecuteQuery(qCtx, db.ExecuteQueryRequest{
			Database: req.Database,
			Schema:   req.Schema,
			SQL:      req.SQL,
			MaxRows:  req.MaxRows,
			ReadOnly: sess.Meta.ReadOnly,
		}, func(connID uint64) {
			sessions.SetQueryConnID(sess.ID, queryID, connID)
		})
		if err != nil {
			writeDBError(w, err)
			return
		}

		res.QueryID = queryID
		writeJSON(w, http.StatusOK, res)
	}
}

func handleCancelQuery(sessions *session.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		queryID := strings.TrimSpace(r.PathValue("queryId"))
		if queryID == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "queryId is required")
			return
		}

		killCtx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()

		if err := sessions.CancelQuery(killCtx, sess.ID, queryID); err != nil {
			if errors.Is(err, session.ErrQueryNotFound) {
				writeJSONError(w, http.StatusNotFound, "query_not_found", err.Error())
				return
			}
			writeJSONError(w, http.StatusBadRequest, "cancel_failed", err.Error())
			return
		}

		writeJSON(w, http.StatusOK, map[string]bool{"cancelled": true})
	}
}

type explainQueryHTTPRequest struct {
	Database string `json:"database"`
	Schema   string `json:"schema"`
	SQL      string `json:"sql"`
}

func handleExplainQuery() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req explainQueryHTTPRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}

		ctx := db.WithSchema(r.Context(), strings.TrimSpace(req.Schema))
		res, err := sess.Conn.ExplainQuery(ctx, req.Database, req.SQL)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func newQueryID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}
