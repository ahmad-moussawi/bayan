package devapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"strings"
)

func (s *restServer) handleGraphQLPost(w http.ResponseWriter, r *http.Request) {
	st := s.getState()
	if !st.cfg.enableGraphQL || st.gqlSchema == nil {
		writeJSONError(w, http.StatusNotFound, "not_found", "GraphQL API is disabled for this endpoint")
		return
	}

	ct := strings.TrimSpace(r.Header.Get("Content-Type"))
	if ct == "" {
		writeJSONError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", errUnsupportedMediaType.Error())
		return
	}
	mediaType, _, err := mime.ParseMediaType(ct)
	if err != nil || !strings.EqualFold(mediaType, "application/json") {
		writeJSONError(w, http.StatusUnsupportedMediaType, "unsupported_media_type", errUnsupportedMediaType.Error())
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "failed to read request body")
		return
	}
	if len(bytes.TrimSpace(body)) == 0 {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "request body must be a JSON object")
		return
	}

	var req graphqlRequest
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := dec.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "invalid GraphQL JSON request body")
		return
	}

	if strings.TrimSpace(req.Query) == "" {
		resp := graphqlResponse{Errors: []graphqlError{{Message: "query must not be empty"}}}
		recordGraphQLMeta(r.Context(), nil, req.OperationName, resp)
		writeJSON(w, http.StatusOK, resp)
		return
	}
	doc, err := parseGraphQL(req.Query)
	if err != nil {
		resp := graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
		recordGraphQLMeta(r.Context(), nil, req.OperationName, resp)
		writeJSON(w, http.StatusOK, resp)
		return
	}
	op, err := selectGraphQLOperation(doc, req.OperationName)
	if err != nil {
		resp := graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
		recordGraphQLMeta(r.Context(), nil, req.OperationName, resp)
		writeJSON(w, http.StatusOK, resp)
		return
	}

	resp := executeGraphQLParsed(r.Context(), s.conn, st.snap, st.gqlSchema, st.cfg.readOnly, doc, op, req)
	recordGraphQLMeta(r.Context(), op, req.OperationName, resp)
	writeJSON(w, http.StatusOK, resp)
}

func (s *restServer) handleGraphQLGet(w http.ResponseWriter, r *http.Request) {
	st := s.getState()
	if !st.cfg.enableGraphQL || st.gqlSchema == nil {
		writeJSONError(w, http.StatusNotFound, "not_found", "GraphQL API is disabled for this endpoint")
		return
	}

	q := r.URL.Query()
	queryStr := q.Get("query")
	if queryStr == "" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, graphqlPlaygroundHTML)
		return
	}

	opName := q.Get("operationName")
	doc, err := parseGraphQL(queryStr)
	if err != nil {
		resp := graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
		recordGraphQLMeta(r.Context(), nil, opName, resp)
		writeJSON(w, http.StatusOK, resp)
		return
	}
	op, err := selectGraphQLOperation(doc, opName)
	if err != nil {
		resp := graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
		recordGraphQLMeta(r.Context(), nil, opName, resp)
		writeJSON(w, http.StatusOK, resp)
		return
	}
	// Reject mutations over GET per GraphQL-over-HTTP conventions.
	if op.kind == "mutation" {
		resp := graphqlResponse{Errors: []graphqlError{{Message: "mutations must be executed using HTTP POST"}}}
		recordGraphQLMeta(r.Context(), op, opName, resp)
		writeJSON(w, http.StatusMethodNotAllowed, resp)
		return
	}

	var vars map[string]any
	if rawVars := strings.TrimSpace(q.Get("variables")); rawVars != "" {
		dec := json.NewDecoder(strings.NewReader(rawVars))
		dec.UseNumber()
		if err := dec.Decode(&vars); err != nil {
			writeJSON(w, http.StatusBadRequest, graphqlResponse{
				Errors: []graphqlError{{Message: "invalid variables JSON"}},
			})
			return
		}
	}

	req := graphqlRequest{
		Query:         queryStr,
		OperationName: opName,
		Variables:     vars,
	}
	resp := executeGraphQLParsed(r.Context(), s.conn, st.snap, st.gqlSchema, st.cfg.readOnly, doc, op, req)
	recordGraphQLMeta(r.Context(), op, opName, resp)
	writeJSON(w, http.StatusOK, resp)
}

func (s *restServer) handleGraphQLSDL(w http.ResponseWriter, _ *http.Request) {
	st := s.getState()
	if !st.cfg.enableGraphQL || st.gqlSchema == nil {
		writeJSONError(w, http.StatusNotFound, "not_found", "GraphQL API is disabled for this endpoint")
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = io.WriteString(w, st.gqlSchema.SDL())
}

func recordGraphQLMeta(ctx context.Context, op *gqlOperation, opName string, resp graphqlResponse) {
	meta := requestLogMetaFromContext(ctx)
	if meta == nil {
		return
	}
	meta.protocol = "graphql"
	meta.operation = summarizeGraphQLOp(op, opName)
	if len(resp.Errors) > 0 {
		meta.hasGQLErrors = true
		meta.errMsg = resp.Errors[0].Message
	}
}

func summarizeGraphQLOp(op *gqlOperation, opName string) string {
	if name := strings.TrimSpace(opName); name != "" {
		return name
	}
	if op == nil {
		return "graphql"
	}
	if op.name != "" {
		return op.kind + " " + op.name
	}
	for _, sel := range op.selections {
		if sel.field != nil {
			return op.kind + " " + sel.field.name
		}
	}
	return op.kind
}
