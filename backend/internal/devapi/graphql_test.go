package devapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"bayan/internal/db"
)

type countingConn struct {
	db.Conn
	queryRowsCount atomic.Int64
}

func (c *countingConn) QueryRows(ctx context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	c.queryRowsCount.Add(1)
	return c.Conn.QueryRows(ctx, req)
}

func doGraphQL(t *testing.T, urlStr string, query string, vars map[string]any, headers map[string]string) (*http.Response, graphqlResponse, []byte) {
	t.Helper()
	payload := map[string]any{"query": query}
	if vars != nil {
		payload["variables"] = vars
	}
	resp, raw := doReq(t, http.MethodPost, urlStr, payload, headers)
	var gqlResp graphqlResponse
	_ = json.Unmarshal(raw, &gqlResp)
	return resp, gqlResp, raw
}

func TestGraphQLParser(t *testing.T) {
	t.Run("complex valid document", func(t *testing.T) {
		doc, err := parseGraphQL(`
			# Comment line
			query GetUsers($inc: Boolean = true, $note: String = """
				hello
				world
			""") {
				u: users(limit: 5, where: { age: { gte: "20" } }) {
					...UserFields
					... on Users @include(if: $inc) {
						bio
					}
				}
			}
			fragment UserFields on Users {
				id,
				name
				emoji: bio @skip(if: false)
			}
		`)
		if err != nil {
			t.Fatalf("unexpected parse error: %v", err)
		}
		if len(doc.operations) != 1 || doc.operations[0].name != "GetUsers" {
			t.Fatalf("unexpected ops: %+v", doc.operations)
		}
		if len(doc.fragments) != 1 || doc.fragments["UserFields"] == nil {
			t.Fatalf("expected fragment UserFields")
		}
		if got := doc.operations[0].variableDefs[1].defaultValue.raw; got != "hello\nworld" {
			t.Fatalf("unexpected dedented block string: %q", got)
		}
	})

	t.Run("unicode escape", func(t *testing.T) {
		doc, err := parseGraphQL(`{ users(where: { name: { eq: "caf\u00e9 \uD83D\uDE00" } }) { id } }`)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		val := doc.operations[0].selections[0].field.args[0].value.objVal[0].value.objVal[0].value.raw
		if val != "café 😀" {
			t.Fatalf("unexpected decoded unicode string: %q", val)
		}
	})

	t.Run("empty query error", func(t *testing.T) {
		if _, err := parseGraphQL("   # only comment  "); err == nil {
			t.Fatal("expected error for empty query")
		}
	})

	t.Run("nesting depth exceeded", func(t *testing.T) {
		q := strings.Repeat("{ a ", maxGraphQLASTDepth+2) + "id" + strings.Repeat(" }", maxGraphQLASTDepth+2)
		if _, err := parseGraphQL(q); err == nil {
			t.Fatal("expected depth error")
		}
	})

	t.Run("syntax error includes line and col", func(t *testing.T) {
		_, err := parseGraphQL("query {\n  users(limit: ) { id }\n}")
		if err == nil || !strings.Contains(err.Error(), "2:") {
			t.Fatalf("expected syntax error with line 2, got %v", err)
		}
	})
}

func TestGraphQLQueriesFiltersRelationsAndBatching(t *testing.T) {
	rawConn, _ := openSeededSQLite(t, true)
	conn := &countingConn{Conn: rawConn}

	mgr := NewManager(testLogger())
	defer mgr.CloseAll()

	info, err := mgr.Start(context.Background(), "s1", conn, Config{
		Database:      "main",
		Addr:          "127.0.0.1:0",
		ReadOnly:      true,
		EnableREST:    true,
		EnableGraphQL: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !info.EnableGraphQL || info.GraphQLURL == "" || info.GraphQLSDLURL == "" {
		t.Fatalf("expected GraphQL URLs in info, got %+v", info)
	}

	// Introspection (__schema & __type)
	resp, gqlResp, raw := doGraphQL(t, info.GraphQLURL, `{
		__typename
		__schema {
			queryType { name }
			mutationType { name }
			types { kind name }
		}
		__type(name: "Users") {
			name
			kind
			fields { name type { kind name ofType { name } } }
		}
	}`, nil, nil)
	if resp.StatusCode != http.StatusOK || len(gqlResp.Errors) > 0 {
		t.Fatalf("introspection failed: %d %s", resp.StatusCode, raw)
	}
	if got := gqlResp.Data["__typename"]; got != "Query" {
		t.Fatalf("expected __typename=Query, got %v", got)
	}
	schemaMap := gqlResp.Data["__schema"].(map[string]any)
	if schemaMap["mutationType"] != nil {
		t.Fatalf("expected mutationType=null in read-only mode, got %v", schemaMap["mutationType"])
	}

	// List + filter + orderBy + aliases + count + byPk + view
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `
		query FilterAndMeta($minAge: String = "20", $withBio: Boolean!) {
			adults: users(where: { age: { gte: $minAge } }, orderBy: { column: age, direction: DESC }) {
				name
				age
				bio @include(if: $withBio)
			}
			inSet: users(where: { name: { in: ["Alice", "Charlie"] } }, orderBy: { column: id, direction: ASC }) {
				name
			}
			nullBio: users(where: { bio: { isNull: true } }) {
				name
			}
			total: usersCount
			alice: usersByPk(id: "1") {
				id
				name
			}
			missing: usersByPk(id: "999") {
				id
			}
			adultView: adult_users(orderBy: { column: name, direction: ASC }) {
				name
			}
		}
	`, map[string]any{"withBio": false}, nil)
	if len(gqlResp.Errors) > 0 {
		t.Fatalf("query errors: %s", raw)
	}
	adults := gqlResp.Data["adults"].([]any)
	if len(adults) != 2 {
		t.Fatalf("expected 2 adults, got %v", adults)
	}
	firstAdult := adults[0].(map[string]any)
	if firstAdult["name"] != "Alice" {
		t.Fatalf("expected Alice first, got %v", firstAdult)
	}
	if _, hasBio := firstAdult["bio"]; hasBio {
		t.Fatalf("expected bio excluded via @include(if: false)")
	}
	if len(gqlResp.Data["inSet"].([]any)) != 2 {
		t.Fatalf("expected 2 inSet rows, got %v", gqlResp.Data["inSet"])
	}
	if len(gqlResp.Data["nullBio"].([]any)) != 1 {
		t.Fatalf("expected 1 nullBio row, got %v", gqlResp.Data["nullBio"])
	}
	if gqlResp.Data["total"].(float64) != 3 {
		t.Fatalf("expected total=3, got %v", gqlResp.Data["total"])
	}
	if gqlResp.Data["missing"] != nil {
		t.Fatalf("expected missing=null, got %v", gqlResp.Data["missing"])
	}
	if len(gqlResp.Data["adultView"].([]any)) != 2 {
		t.Fatalf("expected 2 view rows, got %v", gqlResp.Data["adultView"])
	}

	// Fragment + Batched M:1 and 1:M relationships (must NOT execute N+1 queries)
	conn.queryRowsCount.Store(0)
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `
		fragment UserBasic on Users { id name }
		query Nested {
			users(orderBy: { column: id, direction: ASC }) {
				...UserBasic
				memberships {
					org_id
					role
				}
			}
			memberships(orderBy: { column: user_id, direction: ASC }) {
				role
				user {
					name
				}
			}
		}
	`, nil, nil)
	if len(gqlResp.Errors) > 0 {
		t.Fatalf("nested relation errors: %s", raw)
	}
	// 1 users + 1 batched memberships + 1 memberships + 1 batched users = 4 QueryRows calls total.
	if calls := conn.queryRowsCount.Load(); calls != 4 {
		t.Fatalf("expected exactly 4 batched QueryRows calls, got %d", calls)
	}
	users := gqlResp.Data["users"].([]any)
	aliceMems := users[0].(map[string]any)["memberships"].([]any)
	if len(aliceMems) != 1 || aliceMems[0].(map[string]any)["role"] != "admin" {
		t.Fatalf("unexpected Alice memberships: %v", aliceMems)
	}
	charlieMems := users[2].(map[string]any)["memberships"].([]any)
	if len(charlieMems) != 0 {
		t.Fatalf("expected empty memberships for Charlie, got %v", charlieMems)
	}

	// Relation depth limit enforced
	deepQuery := `{ users { memberships { user { memberships { user { memberships { user { memberships { user { memberships { role } } } } } } } } } } }`
	_, gqlResp, _ = doGraphQL(t, info.GraphQLURL, deepQuery, nil, nil)
	if len(gqlResp.Errors) == 0 || !strings.Contains(gqlResp.Errors[0].Message, "depth") {
		t.Fatalf("expected depth limit error, got %+v", gqlResp.Errors)
	}

	// Mutation rejected in read-only mode
	_, gqlResp, _ = doGraphQL(t, info.GraphQLURL, `mutation { insertUsers(input: { name: "X", email: "x@e.com", age: 20 }) { id } }`, nil, nil)
	if len(gqlResp.Errors) == 0 || !strings.Contains(gqlResp.Errors[0].Message, "read-only") {
		t.Fatalf("expected read-only error, got %+v", gqlResp.Errors)
	}
}

func TestGraphQLMutationsAndRefresh(t *testing.T) {
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	defer mgr.CloseAll()

	info, err := mgr.Start(context.Background(), "s1", conn, Config{
		Database:      "main",
		Addr:          "127.0.0.1:0",
		ReadOnly:      false,
		EnableREST:    false,
		EnableGraphQL: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.EnableREST || info.RestBaseURL != "" || info.DocsURL != "" || info.OpenAPIURL != "" {
		t.Fatalf("expected REST fields empty when EnableREST=false, got %+v", info)
	}

	// REST routes must return 404 when EnableREST=false.
	restResp, _ := doReq(t, http.MethodGet, info.BaseURL+"/rest", nil, nil)
	if restResp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 for /rest when disabled, got %d", restResp.StatusCode)
	}

	// Insert
	_, gqlResp, raw := doGraphQL(t, info.GraphQLURL, `
		mutation CreateUser($input: UsersInsertInput!) {
			insertUsers(input: $input) { id name email age }
		}
	`, map[string]any{
		"input": map[string]any{"name": "Dana", "email": "dana@example.com", "age": 28},
	}, nil)
	if len(gqlResp.Errors) > 0 {
		t.Fatalf("insert failed: %s", raw)
	}
	created := gqlResp.Data["insertUsers"].(map[string]any)
	newID := created["id"]

	// Unique constraint error classified without leaking raw SQLite internals
	_, gqlResp, _ = doGraphQL(t, info.GraphQLURL, `
		mutation { insertUsers(input: { name: "Dup", email: "dana@example.com", age: 29 }) { id } }
	`, nil, nil)
	if len(gqlResp.Errors) == 0 || !strings.Contains(strings.ToLower(gqlResp.Errors[0].Message), "unique") {
		t.Fatalf("expected unique conflict error, got %+v", gqlResp.Errors)
	}

	// Update existing
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `
		mutation($id: ID!) {
			updateUsers(id: $id, input: { age: 29 }) { id age }
		}
	`, map[string]any{"id": newID}, nil)
	if len(gqlResp.Errors) > 0 {
		t.Fatalf("update failed: %s", raw)
	}
	if gqlResp.Data["updateUsers"].(map[string]any)["age"].(float64) != 29 {
		t.Fatalf("expected updated age=29, got %v", gqlResp.Data["updateUsers"])
	}

	// Update missing row returns null (no error)
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `
		mutation { updateUsers(id: "9999", input: { age: 99 }) { id } }
	`, nil, nil)
	if len(gqlResp.Errors) > 0 || gqlResp.Data["updateUsers"] != nil {
		t.Fatalf("expected null without error for missing update, got %s", raw)
	}

	// Update view fails cleanly
	_, gqlResp, _ = doGraphQL(t, info.GraphQLURL, `mutation { insertAdult_users(input: { name: "V" }) { name } }`, nil, nil)
	if len(gqlResp.Errors) == 0 {
		t.Fatal("expected error mutating a view")
	}

	// Delete
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `
		mutation($id: ID!) {
			deleteUsers(id: $id) { deleted rowsAffected }
		}
	`, map[string]any{"id": newID}, nil)
	if len(gqlResp.Errors) > 0 {
		t.Fatalf("delete failed: %s", raw)
	}
	delRes := gqlResp.Data["deleteUsers"].(map[string]any)
	if delRes["deleted"] != true || delRes["rowsAffected"].(float64) != 1 {
		t.Fatalf("unexpected delete result: %v", delRes)
	}

	// Schema refresh picks up new table
	if _, err := conn.ExecuteQuery(context.Background(), db.ExecuteQueryRequest{
		Database: "main",
		SQL:      `CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT NOT NULL); INSERT INTO tags VALUES (1, 'go');`,
	}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := mgr.Refresh(context.Background(), "s1", info.ID); err != nil {
		t.Fatal(err)
	}
	_, gqlResp, raw = doGraphQL(t, info.GraphQLURL, `{ tags { id label } }`, nil, nil)
	if len(gqlResp.Errors) > 0 || len(gqlResp.Data["tags"].([]any)) != 1 {
		t.Fatalf("expected tags table after refresh, got %s", raw)
	}
}

func TestGraphQLHTTPAndSecurity(t *testing.T) {
	conn, _ := openSeededSQLite(t, false)
	mgr := NewManager(testLogger())
	defer mgr.CloseAll()

	info, err := mgr.Start(context.Background(), "s1", conn, Config{
		Database:      "main",
		Addr:          "127.0.0.1:0",
		ReadOnly:      false,
		APIKey:        "secret-gql-key",
		CORSOrigins:   []string{"https://app.example.com"},
		EnableREST:    false,
		EnableGraphQL: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	// Discovery includes only GraphQL links
	discResp, discRaw := doReq(t, http.MethodGet, info.BaseURL+"/", nil, map[string]string{"Authorization": "Bearer secret-gql-key"})
	if discResp.StatusCode != http.StatusOK {
		t.Fatalf("discovery failed: %d %s", discResp.StatusCode, discRaw)
	}
	var disc map[string]any
	_ = json.Unmarshal(discRaw, &disc)
	links := disc["links"].(map[string]any)
	if links["graphql"] == nil || links["graphqlSdl"] == nil || links["rest"] != nil {
		t.Fatalf("unexpected discovery links: %+v", links)
	}

	// GET /graphql (no query) serves offline HTML playground without API key
	pgResp, pgRaw := doReq(t, http.MethodGet, info.GraphQLURL, nil, nil)
	if pgResp.StatusCode != http.StatusOK {
		t.Fatalf("expected playground HTML without key, got %d", pgResp.StatusCode)
	}
	pgBody := string(pgRaw)
	for _, want := range []string{"Bayan Dev GraphQL Playground", "schema.sdl", `id="toggle-schema"`, `id="schema-pane"`, `id="query-input"`, `id="toggle-theme"`, `.j-key`} {
		if !strings.Contains(pgBody, want) {
			t.Fatalf("GET /graphql playground missing expected marker %q", want)
		}
	}

	// GET /graphql?query=... strictly requires API key
	unauthGet, _ := doReq(t, http.MethodGet, info.GraphQLURL+"?query="+url.QueryEscape("{ users { id } }"), nil, nil)
	if unauthGet.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated GET /graphql?query=..., got %d", unauthGet.StatusCode)
	}

	// POST /graphql strictly requires API key
	unauthPost, _, _ := doGraphQL(t, info.GraphQLURL, `{ users { id } }`, nil, nil)
	if unauthPost.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated POST /graphql, got %d", unauthPost.StatusCode)
	}

	// GET /graphql/schema.sdl strictly requires API key
	unauthSDL, _ := doReq(t, http.MethodGet, info.GraphQLSDLURL, nil, nil)
	if unauthSDL.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated GET /graphql/schema.sdl, got %d", unauthSDL.StatusCode)
	}

	// Authorized GET /graphql/schema.sdl returns SDL
	sdlResp, sdlRaw := doReq(t, http.MethodGet, info.GraphQLSDLURL, nil, map[string]string{"X-API-Key": "secret-gql-key"})
	if sdlResp.StatusCode != http.StatusOK || !strings.Contains(string(sdlRaw), "type Users {") {
		t.Fatalf("expected SDL with Users type, got %d %s", sdlResp.StatusCode, sdlRaw)
	}

	// Authorized GET /graphql?query=... executes query
	authGet, authGetRaw := doReq(t, http.MethodGet, info.GraphQLURL+"?query="+url.QueryEscape("{ usersCount }"), nil, map[string]string{"Authorization": "Bearer secret-gql-key"})
	if authGet.StatusCode != http.StatusOK || !strings.Contains(string(authGetRaw), `"usersCount":3`) {
		t.Fatalf("expected authorized GET query result, got %d %s", authGet.StatusCode, authGetRaw)
	}

	// Mutation over GET rejected with 405
	mutGet, _ := doReq(t, http.MethodGet, info.GraphQLURL+"?query="+url.QueryEscape(`mutation { deleteUsers(id: "1") { deleted } }`), nil, map[string]string{"Authorization": "Bearer secret-gql-key"})
	if mutGet.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405 for mutation via GET, got %d", mutGet.StatusCode)
	}

	// 415 Unsupported Media Type on text/plain POST /graphql
	req, _ := http.NewRequest(http.MethodPost, info.GraphQLURL, bytes.NewBufferString(`{"query":"{ usersCount }"}`))
	req.Header.Set("Content-Type", "text/plain")
	req.Header.Set("Authorization", "Bearer secret-gql-key")
	plainResp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.ReadAll(plainResp.Body)
	plainResp.Body.Close()
	if plainResp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for text/plain GraphQL POST, got %d", plainResp.StatusCode)
	}

	// 403 Forbidden Origin on disallowed CORS Origin
	badOrigResp, _, _ := doGraphQL(t, info.GraphQLURL, `{ usersCount }`, nil, map[string]string{
		"Authorization": "Bearer secret-gql-key",
		"Origin":        "https://evil.example.com",
	})
	if badOrigResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for disallowed Origin, got %d", badOrigResp.StatusCode)
	}
}

func TestGraphQLReviewRegressions(t *testing.T) {
	t.Run("malformed list token returns error instead of looping", func(t *testing.T) {
		if _, err := parseGraphQL(`{ a(b: [1 ~]) }`); err == nil {
			t.Fatal("expected syntax error for malformed list token")
		}
		if _, err := parseGraphQL(`{ a(b: ["x" ~]) }`); err == nil {
			t.Fatal("expected syntax error for malformed string list token")
		}
	})

	t.Run("sanitizeGraphQLIdent avoids reserved __ prefix", func(t *testing.T) {
		got := sanitizeGraphQLIdent("__migrations")
		if strings.HasPrefix(got, "__") {
			t.Fatalf("expected non-reserved identifier, got %q", got)
		}
	})

	rawConn, _ := openSeededSQLite(t, true)
	conn := &countingConn{Conn: rawConn}
	mgr := NewManager(testLogger())
	defer mgr.CloseAll()

	info, err := mgr.Start(context.Background(), "s1", conn, Config{
		Database:      "main",
		Addr:          "127.0.0.1:0",
		ReadOnly:      true,
		EnableREST:    true,
		EnableGraphQL: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	t.Run("fragment bomb hits field complexity budget", func(t *testing.T) {
		var sb strings.Builder
		sb.WriteString("query { ...f0 }\n")
		for i := 0; i < 16; i++ {
			sb.WriteString(fmt.Sprintf("fragment f%d on Query { ", i))
			if i == 15 {
				sb.WriteString("__typename __typename")
			} else {
				sb.WriteString(fmt.Sprintf("...f%d ...f%d", i+1, i+1))
			}
			sb.WriteString(" }\n")
		}
		_, gqlResp, _ := doGraphQL(t, info.GraphQLURL, sb.String(), nil, nil)
		if len(gqlResp.Errors) == 0 || !strings.Contains(gqlResp.Errors[0].Message, "complexity") {
			t.Fatalf("expected complexity limit error, got %+v", gqlResp.Errors)
		}
	})

	t.Run("missing relation selection set returns error without panic", func(t *testing.T) {
		resp, gqlResp, raw := doGraphQL(t, info.GraphQLURL, `{ users { id memberships } }`, nil, nil)
		if resp.StatusCode != http.StatusOK || len(gqlResp.Errors) == 0 || !strings.Contains(gqlResp.Errors[0].Message, "selection set") {
			t.Fatalf("expected GraphQL selection set error (no 500 panic), got %d %s", resp.StatusCode, raw)
		}
	})

	t.Run("limit null uses batched loading", func(t *testing.T) {
		conn.queryRowsCount.Store(0)
		_, gqlResp, raw := doGraphQL(t, info.GraphQLURL, `{ users { id memberships(limit: null) { role } } }`, nil, nil)
		if len(gqlResp.Errors) > 0 {
			t.Fatalf("unexpected error: %s", raw)
		}
		if calls := conn.queryRowsCount.Load(); calls != 2 {
			t.Fatalf("expected 2 batched QueryRows calls for limit: null, got %d", calls)
		}
	})

	t.Run("large schema introspection succeeds with no null types", func(t *testing.T) {
		ctx := context.Background()
		bigConn, _ := openSeededSQLite(t, false)
		for i := 0; i < 20; i++ {
			ddl := fmt.Sprintf(
				`CREATE TABLE t_%02d (id INTEGER PRIMARY KEY, c1 TEXT, c2 TEXT, c3 INTEGER, c4 INTEGER, c5 REAL, c6 TEXT, c7 TEXT)`,
				i,
			)
			if _, err := bigConn.ExecuteQuery(ctx, db.ExecuteQueryRequest{Database: "main", SQL: ddl, MaxRows: 1}, nil); err != nil {
				t.Fatalf("create table %d: %v", i, err)
			}
		}
		bigMgr := NewManager(testLogger())
		defer bigMgr.CloseAll()

		bigInfo, err := bigMgr.Start(ctx, "s-big", bigConn, Config{
			Database:      "main",
			Addr:          "127.0.0.1:0",
			ReadOnly:      false,
			EnableREST:    true,
			EnableGraphQL: true,
		})
		if err != nil {
			t.Fatal(err)
		}

		typeRefFrag := "type { name kind ofType { name kind ofType { name kind ofType { name kind } } } }"
		intro := "query { __schema { queryType { name } mutationType { name } types { kind name fields { name args { name } " + typeRefFrag + " } inputFields { name " + typeRefFrag + " } } } }"
		resp, gqlResp, raw := doGraphQL(t, bigInfo.GraphQLURL, intro, nil, nil)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, body = %s", resp.StatusCode, raw)
		}
		if len(gqlResp.Errors) > 0 {
			t.Fatalf("expected no introspection errors, got %+v", gqlResp.Errors)
		}
		schema, ok := gqlResp.Data["__schema"].(map[string]any)
		if !ok || schema == nil {
			t.Fatalf("missing __schema in response: %s", raw)
		}
		qt, _ := schema["queryType"].(map[string]any)
		mt, _ := schema["mutationType"].(map[string]any)
		if qt["name"] != "Query" || mt["name"] != "Mutation" {
			t.Fatalf("unexpected root types: queryType=%v mutationType=%v", qt, mt)
		}
		types, ok := schema["types"].([]any)
		if !ok || len(types) < 20 {
			t.Fatalf("expected >= 20 schema types, got %d", len(types))
		}
		for i, item := range types {
			tm, ok := item.(map[string]any)
			if !ok || tm == nil {
				t.Fatalf("schema.types[%d] is null or not an object", i)
			}
			name, _ := tm["name"].(string)
			if name == "" {
				t.Fatalf("schema.types[%d] has empty name: %+v", i, tm)
			}
		}
	})

	t.Run("concurrent Update toggling GraphQL does not race or panic", func(t *testing.T) {
		var wg sync.WaitGroup
		wg.Add(2)
		go func() {
			defer wg.Done()
			for i := 0; i < 15; i++ {
				on := i%2 == 0
				_, _ = mgr.Update("s1", info.ID, UpdateConfig{EnableGraphQL: &on})
			}
		}()
		go func() {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				resp, _ := doReq(t, http.MethodPost, info.GraphQLURL, map[string]any{"query": "{ usersCount }"}, nil)
				if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNotFound {
					t.Errorf("unexpected status during live toggle: %d", resp.StatusCode)
				}
			}
		}()
		wg.Wait()
	})
}
