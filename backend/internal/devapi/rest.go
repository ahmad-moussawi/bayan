package devapi

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"bayan/internal/db"
)

const (
	defaultListLimit = 50
	maxListLimit     = 500
	maxPageNumber    = 1_000_000
	maxBodyBytes     = 4 << 20 // 4 MiB
)

var reservedQueryParams = map[string]bool{
	"page":     true,
	"limit":    true,
	"pageSize": true,
	"sort":     true,
	"dir":      true,
	"order":    true,
	"fields":   true,
}

var queryOperatorMap = map[string]string{
	"eq":        "=",
	"neq":       "!=",
	"gt":        ">",
	"gte":       ">=",
	"lt":        "<",
	"lte":       "<=",
	"like":      "LIKE",
	"nlike":     "NOT LIKE",
	"contains":  "CONTAINS",
	"ncontains": "NOT CONTAINS",
	"in":        "IN",
	"is":        "IS",
}

type restServer struct {
	conn             db.Conn
	apiKey           string
	corsOrigins      []string
	allowNonLoopback bool
	mountedOnly      bool
	logger           *slog.Logger
	getState         func() runtimeState
	getInfo          func() EndpointInfo
	requestCount     *atomic.Int64
	recordLog        func(RequestLogEntry)
}

func (s *restServer) requireREST(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.getState().cfg.enableREST {
			writeJSONError(w, http.StatusNotFound, "not_found", "REST API is disabled for this endpoint")
			return
		}
		next(w, r)
	}
}

func (s *restServer) requireGraphQL(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		st := s.getState()
		if !st.cfg.enableGraphQL || st.gqlSchema == nil {
			writeJSONError(w, http.StatusNotFound, "not_found", "GraphQL API is disabled for this endpoint")
			return
		}
		next(w, r)
	}
}

func (s *restServer) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", s.handleDiscovery)
	mux.HandleFunc("GET /health", s.handleHealth)
	mux.HandleFunc("GET /openapi.json", s.requireREST(s.handleOpenAPI))
	mux.HandleFunc("GET /docs", s.requireREST(s.handleDocs))
	mux.HandleFunc("GET /rest", s.requireREST(s.handleListTables))
	mux.HandleFunc("GET /rest/{table}", s.requireREST(s.handleListRows))
	mux.HandleFunc("GET /rest/{table}/{id}", s.requireREST(s.handleGetRow))
	mux.HandleFunc("POST /rest/{table}", s.requireREST(s.handleCreateRow))
	mux.HandleFunc("PATCH /rest/{table}/{id}", s.requireREST(s.handleUpdateRow))
	mux.HandleFunc("PUT /rest/{table}/{id}", s.requireREST(s.handleUpdateRow))
	mux.HandleFunc("DELETE /rest/{table}/{id}", s.requireREST(s.handleDeleteRow))
	mux.HandleFunc("POST /graphql", s.requireGraphQL(s.handleGraphQLPost))
	mux.HandleFunc("GET /graphql", s.requireGraphQL(s.handleGraphQLGet))
	mux.HandleFunc("GET /graphql/schema.sdl", s.requireGraphQL(s.handleGraphQLSDL))
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSONError(w, http.StatusNotFound, "not_found", "endpoint not found")
	})

	var h http.Handler = mux
	h = s.authMiddleware(h)
	h = s.corsMiddleware(h)
	h = s.hostGuardMiddleware(h)
	h = s.metricsAndLogMiddleware(h)
	h = s.recoverMiddleware(h)
	return h
}

func (s *restServer) hostGuardMiddleware(next http.Handler) http.Handler {
	if s.mountedOnly || s.allowNonLoopback {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if host == "" {
			writeJSONError(w, http.StatusForbidden, "forbidden_host", "host header is not permitted")
			return
		}
		if parsedHost, _, err := net.SplitHostPort(host); err == nil {
			host = parsedHost
		} else if strings.HasPrefix(host, "[") && strings.HasSuffix(host, "]") {
			host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
		}
		if !isLoopbackBindHost(host) {
			writeJSONError(w, http.StatusForbidden, "forbidden_host", "host header is not permitted")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *restServer) recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.Error("devapi panic recovered",
					"panic", rec,
					"path", r.URL.Path,
					"stack", string(debug.Stack()),
				)
				writeJSONError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *restServer) metricsAndLogMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.requestCount != nil {
			s.requestCount.Add(1)
		}
		start := time.Now()
		ctx, meta := withRequestLogMeta(r.Context())
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r.WithContext(ctx))
		durMs := time.Since(start).Milliseconds()
		proto := meta.protocol
		if proto == "" {
			proto = classifyProtocol(r.URL.Path)
		}
		if s.recordLog != nil {
			// Intentionally omit headers so Authorization / X-API-Key are never logged.
			s.recordLog(RequestLogEntry{
				Timestamp:    start.UTC(),
				Protocol:     proto,
				Method:       r.Method,
				Path:         truncateLogField(r.URL.Path, maxLogFieldBytes),
				Query:        truncateLogField(r.URL.RawQuery, maxLogFieldBytes),
				Operation:    truncateLogField(meta.operation, maxLogFieldBytes),
				Status:       rec.status,
				DurationMs:   durMs,
				Bytes:        rec.bytes,
				RemoteAddr:   r.RemoteAddr,
				Error:        truncateLogField(meta.errMsg, maxLogFieldBytes),
				HasGQLErrors: meta.hasGQLErrors,
			})
		}
		s.logger.Info("devapi request",
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.status,
			"duration_ms", durMs,
		)
	})
}

func (s *restServer) corsMiddleware(next http.Handler) http.Handler {
	allowsWildcard := slices.Contains(s.corsOrigins, "*") || len(s.corsOrigins) == 0
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if !allowsWildcard {
			w.Header().Add("Vary", "Origin")
		}
		allowOrigin := s.matchCORSOrigin(origin)
		if origin != "" && allowOrigin == "" && (r.Method == http.MethodOptions || isMutatingMethod(r.Method)) {
			writeJSONError(w, http.StatusForbidden, "forbidden_origin", "origin is not permitted by CORS policy")
			return
		}
		if allowOrigin != "" {
			w.Header().Set("Access-Control-Allow-Origin", allowOrigin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key")
			w.Header().Set("Access-Control-Max-Age", "600")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func (s *restServer) matchCORSOrigin(origin string) string {
	if len(s.corsOrigins) == 0 {
		return "*"
	}
	for _, allowed := range s.corsOrigins {
		if allowed == "*" {
			return "*"
		}
		if origin != "" && strings.EqualFold(allowed, origin) {
			return origin
		}
	}
	return ""
}

func (s *restServer) authMiddleware(next http.Handler) http.Handler {
	if s.apiKey == "" {
		return next
	}
	expected := []byte(s.apiKey)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			next.ServeHTTP(w, r)
			return
		}
		rc := s.getState().cfg
		if r.Method == http.MethodGet && (r.URL.Path == "/health" ||
			(rc.enableREST && r.URL.Path == "/docs") ||
			(rc.enableGraphQL && r.URL.Path == "/graphql" && r.URL.Query().Get("query") == "")) {
			next.ServeHTTP(w, r)
			return
		}

		provided := ""
		if auth := strings.TrimSpace(r.Header.Get("Authorization")); auth != "" {
			if len(auth) > 7 && strings.EqualFold(auth[:7], "Bearer ") {
				provided = strings.TrimSpace(auth[7:])
			}
		}
		if provided == "" {
			provided = strings.TrimSpace(r.Header.Get("X-API-Key"))
		}
		if provided == "" || subtle.ConstantTimeCompare([]byte(provided), expected) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="bayan-devapi"`)
			writeJSONError(w, http.StatusUnauthorized, "unauthorized", "missing or invalid API key")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *restServer) handleDiscovery(w http.ResponseWriter, _ *http.Request) {
	info := s.getInfo()
	st := s.getState()
	snap, rc := st.snap, st.cfg
	base := strings.TrimRight(info.BaseURL, "/")
	links := map[string]string{
		"health": base + "/health",
	}
	if rc.enableREST {
		links["rest"] = base + "/rest"
		links["openapi"] = base + "/openapi.json"
		links["docs"] = base + "/docs"
	}
	if rc.enableGraphQL {
		links["graphql"] = base + "/graphql"
		links["graphqlSdl"] = base + "/graphql/schema.sdl"
	}
	name := "Bayan Dev API"
	if rc.enableREST && !rc.enableGraphQL {
		name = "Bayan Dev REST API"
	} else if !rc.enableREST && rc.enableGraphQL {
		name = "Bayan Dev GraphQL API"
	} else if rc.enableREST && rc.enableGraphQL {
		name = "Bayan Dev REST & GraphQL API"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":          name,
		"database":      snap.Database,
		"schema":        snap.Schema,
		"engine":        snap.Engine,
		"readOnly":      rc.readOnly,
		"enableRest":    rc.enableREST,
		"enableGraphql": rc.enableGraphQL,
		"links":         links,
		"tables":        snap.Summaries(),
	})
}

func (s *restServer) handleHealth(w http.ResponseWriter, _ *http.Request) {
	snap := s.getState().snap
	writeJSON(w, http.StatusOK, map[string]any{
		"status":   "ok",
		"database": snap.Database,
		"schema":   snap.Schema,
		"engine":   snap.Engine,
		"tables":   len(snap.Tables),
	})
}

func (s *restServer) handleOpenAPI(w http.ResponseWriter, _ *http.Request) {
	info := s.getInfo()
	snap := s.getState().snap
	spec := BuildOpenAPISpec(info, snap)
	writeJSON(w, http.StatusOK, spec)
}

func (s *restServer) handleDocs(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, docsHTML)
}

func (s *restServer) handleListTables(w http.ResponseWriter, _ *http.Request) {
	snap := s.getState().snap
	writeJSON(w, http.StatusOK, map[string]any{
		"database": snap.Database,
		"schema":   snap.Schema,
		"tables":   snap.Summaries(),
	})
}

func (s *restServer) lookupTable(w http.ResponseWriter, r *http.Request) (runtimeState, *TableResource, bool) {
	st := s.getState()
	name := r.PathValue("table")
	res, ok := st.snap.ByName[name]
	if !ok {
		writeJSONError(w, http.StatusNotFound, "table_not_found", fmt.Sprintf("table or view %q not found", name))
		return runtimeState{}, nil, false
	}
	return st, res, true
}

func (s *restServer) handleListRows(w http.ResponseWriter, r *http.Request) {
	st, res, ok := s.lookupTable(w, r)
	if !ok {
		return
	}
	snap := st.snap
	q := r.URL.Query()

	page := 1
	if raw := strings.TrimSpace(q.Get("page")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > maxPageNumber {
			writeJSONError(w, http.StatusBadRequest, "invalid_page", fmt.Sprintf("page must be an integer between 1 and %d", maxPageNumber))
			return
		}
		page = n
	}

	limit := defaultListLimit
	if raw := strings.TrimSpace(firstNonEmpty(q.Get("limit"), q.Get("pageSize"))); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeJSONError(w, http.StatusBadRequest, "invalid_limit", "limit must be a positive integer")
			return
		}
		if n > maxListLimit {
			n = maxListLimit
		}
		limit = n
	}

	sortCol, sortDir, err := parseSort(res, q.Get("sort"), q.Get("dir"), q.Get("order"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_sort", err.Error())
		return
	}

	selectedFields, rawSelect, err := parseFields(s.conn, res, q.Get("fields"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_fields", err.Error())
		return
	}

	filters, err := parseFilters(res, q)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_query_param", err.Error())
		return
	}

	ctx := db.WithSchema(r.Context(), res.Schema)
	rowPage, err := s.conn.QueryRows(ctx, db.RowQueryRequest{
		Database:   snap.Database,
		Schema:     res.Schema,
		Table:      res.Name,
		Page:       page,
		PageSize:   limit,
		SortColumn: sortCol,
		SortDir:    sortDir,
		Filters:    filters,
		RawSelect:  rawSelect,
	})
	if err != nil {
		writeDBError(w, err)
		return
	}

	items := rowPageToObjects(rowPage, selectedFields)
	totalPages := 0
	if limit > 0 && rowPage.TotalRows > 0 {
		totalPages = int((rowPage.TotalRows + int64(limit) - 1) / int64(limit))
	}
	hasMore := int64(page)*int64(limit) < rowPage.TotalRows
	pk := res.PrimaryKey
	if pk == nil {
		pk = []string{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"data": items,
		"meta": map[string]any{
			"table":      res.Name,
			"schema":     res.Schema,
			"page":       rowPage.Page,
			"limit":      rowPage.PageSize,
			"total":      rowPage.TotalRows,
			"totalPages": totalPages,
			"hasMore":    hasMore,
			"primaryKey": pk,
		},
	})
}

func (s *restServer) handleGetRow(w http.ResponseWriter, r *http.Request) {
	st, res, ok := s.lookupTable(w, r)
	if !ok {
		return
	}
	snap := st.snap
	pkMap, err := parsePrimaryKeyPath(res, r.PathValue("id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_key", err.Error())
		return
	}
	selectedFields, rawSelect, err := parseFields(s.conn, res, r.URL.Query().Get("fields"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_fields", err.Error())
		return
	}

	row, err := s.fetchRowByKey(r.Context(), snap.Database, res, pkMap, selectedFields, rawSelect)
	if err != nil {
		writeDBError(w, err)
		return
	}
	if row == nil {
		writeJSONError(w, http.StatusNotFound, "row_not_found", "record not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": row})
}

func (s *restServer) requireWritable(w http.ResponseWriter, rc runtimeConfig, res *TableResource) bool {
	if rc.readOnly {
		writeJSONError(w, http.StatusForbidden, "read_only", "this API server is running in read-only mode")
		return false
	}
	if res.Type != "table" {
		writeJSONError(w, http.StatusMethodNotAllowed, "not_writable", fmt.Sprintf("%s %q is not writable", res.Type, res.Name))
		return false
	}
	if !res.Writable {
		writeJSONError(w, http.StatusForbidden, "read_only", fmt.Sprintf("table %q is set to read-only", res.Name))
		return false
	}
	return true
}

func (s *restServer) handleCreateRow(w http.ResponseWriter, r *http.Request) {
	st, res, ok := s.lookupTable(w, r)
	if !ok {
		return
	}
	if !s.requireWritable(w, st.cfg, res) {
		return
	}
	snap := st.snap

	values, err := decodeRowObject(w, r, res, true)
	if err != nil {
		writeDecodeError(w, err)
		return
	}

	ctx := db.WithSchema(r.Context(), res.Schema)
	var inserted map[string]any
	if ret, ok := s.conn.(db.RowReturningInserter); ok {
		inserted, err = ret.InsertRowReturning(ctx, snap.Database, res.Name, values)
		if err != nil {
			writeDBError(w, err)
			return
		}
	} else {
		if _, err := s.conn.InsertRow(ctx, snap.Database, res.Name, values); err != nil {
			writeDBError(w, err)
			return
		}
		inserted = values
	}

	writeJSON(w, http.StatusCreated, map[string]any{"data": inserted})
}

func (s *restServer) handleUpdateRow(w http.ResponseWriter, r *http.Request) {
	st, res, ok := s.lookupTable(w, r)
	if !ok {
		return
	}
	if !s.requireWritable(w, st.cfg, res) {
		return
	}
	snap := st.snap
	pkMap, err := parsePrimaryKeyPath(res, r.PathValue("id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_key", err.Error())
		return
	}
	changes, err := decodeRowObject(w, r, res, false)
	if err != nil {
		writeDecodeError(w, err)
		return
	}

	ctx := db.WithSchema(r.Context(), res.Schema)
	affected, err := s.conn.UpdateRow(ctx, snap.Database, res.Name, pkMap, changes)
	if err != nil {
		writeDBError(w, err)
		return
	}

	if affected == 0 {
		// Distinguish a missing row from an engine (e.g. MySQL) reporting 0 changed rows on a no-op update.
		// Always check existence strictly against the ORIGINAL pkMap, never a modified PK from changes.
		existing, fetchErr := s.fetchRowByKey(r.Context(), snap.Database, res, pkMap, nil, "")
		if fetchErr != nil {
			writeDBError(w, fetchErr)
			return
		}
		if existing == nil {
			writeJSONError(w, http.StatusNotFound, "row_not_found", "record not found")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"data":         existing,
			"rowsAffected": affected,
		})
		return
	}

	lookupKey := make(map[string]any, len(pkMap))
	for k, v := range pkMap {
		if updatedVal, ok := changes[k]; ok {
			lookupKey[k] = updatedVal
		} else {
			lookupKey[k] = v
		}
	}
	updated, fetchErr := s.fetchRowByKey(r.Context(), snap.Database, res, lookupKey, nil, "")
	if fetchErr != nil {
		writeDBError(w, fetchErr)
		return
	}
	if updated == nil {
		writeJSONError(w, http.StatusNotFound, "row_not_found", "record not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"data":         updated,
		"rowsAffected": affected,
	})
}

func (s *restServer) handleDeleteRow(w http.ResponseWriter, r *http.Request) {
	st, res, ok := s.lookupTable(w, r)
	if !ok {
		return
	}
	if !s.requireWritable(w, st.cfg, res) {
		return
	}
	snap := st.snap
	pkMap, err := parsePrimaryKeyPath(res, r.PathValue("id"))
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_key", err.Error())
		return
	}

	ctx := db.WithSchema(r.Context(), res.Schema)
	affected, err := s.conn.DeleteRows(ctx, snap.Database, res.Name, []map[string]any{pkMap})
	if err != nil {
		writeDBError(w, err)
		return
	}
	if affected == 0 {
		writeJSONError(w, http.StatusNotFound, "row_not_found", "record not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"deleted":      true,
		"rowsAffected": affected,
	})
}

func (s *restServer) fetchRowByKey(
	ctx context.Context,
	database string,
	res *TableResource,
	pkMap map[string]any,
	selectedFields []string,
	rawSelect string,
) (map[string]any, error) {
	filters := make([]db.RowFilter, 0, len(res.PrimaryKey))
	for _, col := range res.PrimaryKey {
		filters = append(filters, db.RowFilter{
			Column:   col,
			Operator: "=",
			Value:    fmt.Sprint(pkMap[col]),
		})
	}
	rowPage, err := s.conn.QueryRows(db.WithSchema(ctx, res.Schema), db.RowQueryRequest{
		Database:  database,
		Schema:    res.Schema,
		Table:     res.Name,
		Page:      1,
		PageSize:  1,
		Filters:   filters,
		RawSelect: rawSelect,
	})
	if err != nil {
		return nil, err
	}
	items := rowPageToObjects(rowPage, selectedFields)
	if len(items) == 0 {
		return nil, nil
	}
	return items[0], nil
}

func parseSort(res *TableResource, rawSort, rawDir, rawOrder string) (string, string, error) {
	sortStr := strings.TrimSpace(rawSort)
	dirStr := strings.TrimSpace(rawDir)
	orderStr := strings.TrimSpace(rawOrder)

	if sortStr == "" && orderStr != "" {
		col, dir, found := strings.Cut(orderStr, ".")
		sortStr = strings.TrimSpace(col)
		if found {
			dirStr = strings.TrimSpace(dir)
		}
	}
	if sortStr == "" {
		return "", "", nil
	}

	if strings.HasPrefix(sortStr, "-") {
		sortStr = strings.TrimPrefix(sortStr, "-")
		if dirStr == "" {
			dirStr = "desc"
		}
	}
	if _, ok := res.ColumnMap[sortStr]; !ok {
		return "", "", fmt.Errorf("unknown sort column %q", sortStr)
	}
	if dirStr == "" {
		dirStr = "asc"
	}
	if !strings.EqualFold(dirStr, "asc") && !strings.EqualFold(dirStr, "desc") {
		return "", "", fmt.Errorf("invalid sort direction %q (must be asc or desc)", dirStr)
	}
	return sortStr, strings.ToLower(dirStr), nil
}

func parseFields(conn db.Conn, res *TableResource, rawFields string) ([]string, string, error) {
	trimmed := strings.TrimSpace(rawFields)
	if trimmed == "" {
		return nil, "", nil
	}
	parts := strings.Split(trimmed, ",")
	cols := make([]string, 0, len(parts))
	quoted := make([]string, 0, len(parts))
	for _, p := range parts {
		name := strings.TrimSpace(p)
		if name == "" {
			continue
		}
		if _, ok := res.ColumnMap[name]; !ok {
			return nil, "", fmt.Errorf("unknown field %q", name)
		}
		if !slices.Contains(cols, name) {
			cols = append(cols, name)
			quoted = append(quoted, conn.QuoteIdentifier(name))
		}
	}
	if len(cols) == 0 {
		return nil, "", fmt.Errorf("fields parameter must contain at least one column name")
	}
	return cols, strings.Join(quoted, ", "), nil
}

func parseFilters(res *TableResource, q map[string][]string) ([]db.RowFilter, error) {
	var filters []db.RowFilter
	for key, vals := range q {
		if reservedQueryParams[key] {
			continue
		}
		// Bracket syntax: filter[col][op]=val or filter[col]=val
		if strings.HasPrefix(key, "filter[") && strings.HasSuffix(key, "]") {
			inner := strings.TrimSuffix(strings.TrimPrefix(key, "filter["), "]")
			colName := inner
			opToken := "eq"
			if idx := strings.Index(inner, "]["); idx >= 0 {
				colName = inner[:idx]
				opToken = strings.ToLower(strings.TrimSpace(inner[idx+2:]))
			}
			if _, ok := res.ColumnMap[colName]; !ok {
				return nil, fmt.Errorf("unknown filter column %q", colName)
			}
			if _, ok := queryOperatorMap[opToken]; !ok {
				return nil, fmt.Errorf("unsupported filter operator %q for column %q", opToken, colName)
			}
			for _, rawVal := range vals {
				f, err := buildRowFilter(colName, opToken, rawVal)
				if err != nil {
					return nil, err
				}
				filters = append(filters, f)
			}
			continue
		}

		if _, ok := res.ColumnMap[key]; !ok {
			return nil, fmt.Errorf("unknown query parameter %q", key)
		}
		for _, rawVal := range vals {
			opToken := "eq"
			val := rawVal
			if prefix, rest, found := strings.Cut(rawVal, "."); found {
				candidate := strings.ToLower(prefix)
				if _, isOp := queryOperatorMap[candidate]; isOp {
					opToken = candidate
					val = rest
				}
			}
			f, err := buildRowFilter(key, opToken, val)
			if err != nil {
				return nil, err
			}
			filters = append(filters, f)
		}
	}
	return filters, nil
}

func buildRowFilter(column, opToken, value string) (db.RowFilter, error) {
	sqlOp := queryOperatorMap[opToken]
	switch sqlOp {
	case "IN":
		parts := strings.Split(value, ",")
		clean := make([]string, 0, len(parts))
		for _, p := range parts {
			if p != "" {
				clean = append(clean, p)
			}
		}
		if len(clean) == 0 {
			return db.RowFilter{}, fmt.Errorf("in filter for column %q requires at least one value", column)
		}
		return db.RowFilter{
			Column:   column,
			Operator: "=",
			Values:   clean,
			Combiner: "OR",
		}, nil
	case "IS":
		switch strings.ToLower(strings.TrimSpace(value)) {
		case "null":
			return db.RowFilter{Column: column, Operator: "IS NULL"}, nil
		case "not_null", "notnull":
			return db.RowFilter{Column: column, Operator: "IS NOT NULL"}, nil
		default:
			return db.RowFilter{}, fmt.Errorf("invalid 'is' filter value %q for column %q (expected null or not_null)", value, column)
		}
	default:
		return db.RowFilter{
			Column:   column,
			Operator: sqlOp,
			Value:    value,
		}, nil
	}
}

func parsePrimaryKeyPath(res *TableResource, rawID string) (map[string]any, error) {
	if len(res.PrimaryKey) == 0 {
		return nil, fmt.Errorf("table %q does not have a primary key", res.Name)
	}
	if strings.TrimSpace(rawID) == "" {
		return nil, errors.New("primary key value is required")
	}
	out := make(map[string]any, len(res.PrimaryKey))
	if len(res.PrimaryKey) == 1 {
		out[res.PrimaryKey[0]] = rawID
		return out, nil
	}
	parts := strings.Split(rawID, ",")
	if len(parts) != len(res.PrimaryKey) {
		return nil, fmt.Errorf("composite primary key requires %d comma-separated values (%s)", len(res.PrimaryKey), strings.Join(res.PrimaryKey, ","))
	}
	for i, col := range res.PrimaryKey {
		out[col] = parts[i]
	}
	return out, nil
}

var errUnsupportedMediaType = errors.New("Content-Type must be application/json")

func writeDecodeError(w http.ResponseWriter, err error) {
	if errors.Is(err, errUnsupportedMediaType) {
		writeJSONError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", err.Error())
		return
	}
	writeJSONError(w, http.StatusBadRequest, "invalid_body", err.Error())
}

func decodeRowObject(w http.ResponseWriter, r *http.Request, res *TableResource, allowEmpty bool) (map[string]any, error) {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, fmt.Errorf("read request body: %w", err)
	}
	if len(bytes.TrimSpace(body)) == 0 {
		if allowEmpty {
			return map[string]any{}, nil
		}
		return nil, errors.New("request body must be a non-empty JSON object")
	}

	ct := strings.TrimSpace(r.Header.Get("Content-Type"))
	if ct == "" {
		return nil, errUnsupportedMediaType
	}
	mediaType, _, parseErr := mime.ParseMediaType(ct)
	if parseErr != nil || !strings.EqualFold(mediaType, "application/json") {
		return nil, errUnsupportedMediaType
	}

	var obj map[string]any
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := dec.Decode(&obj); err != nil {
		return nil, fmt.Errorf("invalid JSON object: %w", err)
	}
	if obj == nil {
		return nil, errors.New("request body must be a JSON object")
	}
	if !allowEmpty && len(obj) == 0 {
		return nil, errors.New("request body must include at least one column")
	}
	for col, val := range obj {
		if _, ok := res.ColumnMap[col]; !ok {
			return nil, fmt.Errorf("unknown column %q", col)
		}
		if num, ok := val.(json.Number); ok {
			if i, err := num.Int64(); err == nil {
				obj[col] = i
			} else if f, err := num.Float64(); err == nil {
				obj[col] = f
			} else {
				obj[col] = num.String()
			}
		}
	}
	return obj, nil
}

func rowPageToObjects(page *db.RowPage, filterFields []string) []map[string]any {
	items := make([]map[string]any, 0, len(page.Rows))
	var keepSet map[string]bool
	if len(filterFields) > 0 {
		keepSet = make(map[string]bool, len(filterFields))
		for _, f := range filterFields {
			keepSet[f] = true
		}
	}
	for _, row := range page.Rows {
		obj := make(map[string]any, len(page.Columns))
		for i, col := range page.Columns {
			if i >= len(row) {
				break
			}
			if keepSet != nil && !keepSet[col.Name] {
				continue
			}
			obj[col.Name] = row[i]
		}
		items = append(items, obj)
	}
	return items
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(p []byte) (int, error) {
	n, err := sr.ResponseWriter.Write(p)
	sr.bytes += int64(n)
	return n, err
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{
		"error":   code,
		"message": message,
	})
}

func classifyDBError(err error) (int, string, string) {
	if errors.Is(err, db.ErrReadOnly) {
		return http.StatusForbidden, "read_only", err.Error()
	}
	if errors.Is(err, db.ErrInvalidInput) {
		return http.StatusBadRequest, "invalid_input", err.Error()
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "unique constraint"),
		strings.Contains(msg, "duplicate entry"),
		strings.Contains(msg, "duplicate key"),
		strings.Contains(msg, "23505"):
		return http.StatusConflict, "conflict", "record conflicts with an existing unique constraint"
	case strings.Contains(msg, "foreign key constraint"),
		strings.Contains(msg, "not null constraint"),
		strings.Contains(msg, "cannot be null"),
		strings.Contains(msg, "check constraint"),
		strings.Contains(msg, "invalid input syntax"),
		strings.Contains(msg, "datatype mismatch"),
		strings.Contains(msg, "23503"),
		strings.Contains(msg, "23502"),
		strings.Contains(msg, "23514"),
		strings.Contains(msg, "22p02"):
		return http.StatusBadRequest, "constraint_violation", err.Error()
	default:
		return http.StatusInternalServerError, "db_error", "database operation failed"
	}
}

func writeDBError(w http.ResponseWriter, err error) {
	status, code, message := classifyDBError(err)
	writeJSONError(w, status, code, message)
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
