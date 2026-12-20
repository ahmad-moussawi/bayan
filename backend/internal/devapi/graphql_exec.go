package devapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"bayan/internal/db"
)

const (
	maxGraphQLRelationDepth      = 8
	maxGraphQLFieldVisits        = 2000
	maxGraphQLDBQueries          = 64
	maxGraphQLIntrospectionNodes = 100000
	gqlBatchChunkSize            = 500
	gqlMaxBatchPages             = 10
)

type graphqlRequest struct {
	Query         string         `json:"query"`
	OperationName string         `json:"operationName"`
	Variables     map[string]any `json:"variables"`
}

type graphqlError struct {
	Message string `json:"message"`
	Path    []any  `json:"path,omitempty"`
}

type graphqlResponse struct {
	Data   map[string]any `json:"data"`
	Errors []graphqlError `json:"errors,omitempty"`
}

type introFieldsCacheKey struct {
	first    *gqlSelection
	count    int
	typeName string
}

type gqlExecContext struct {
	ctx                context.Context
	conn               db.Conn
	snap               *SchemaSnapshot
	schema             *gqlSchema
	doc                *gqlDocument
	vars               map[string]any
	readOnly           bool
	fieldVisits        int
	dbQueries          int
	introspectionNodes int
	introFieldsCache   map[introFieldsCacheKey][]*gqlField
	errors             []graphqlError
}

func (ec *gqlExecContext) queryRows(ctx context.Context, req db.RowQueryRequest) (*db.RowPage, error) {
	ec.dbQueries++
	if ec.dbQueries > maxGraphQLDBQueries {
		return nil, fmt.Errorf("query exceeded maximum database query budget of %d", maxGraphQLDBQueries)
	}
	return ec.conn.QueryRows(ctx, req)
}

func (ec *gqlExecContext) chargeIntrospectionNode(path []any) bool {
	ec.introspectionNodes++
	if ec.introspectionNodes > maxGraphQLIntrospectionNodes {
		if ec.introspectionNodes == maxGraphQLIntrospectionNodes+1 {
			ec.addError(path, fmt.Sprintf("introspection query exceeds maximum complexity of %d nodes", maxGraphQLIntrospectionNodes))
		}
		return false
	}
	return true
}

func (ec *gqlExecContext) addError(path []any, msg string) {
	var pathCopy []any
	if len(path) > 0 {
		pathCopy = make([]any, len(path))
		copy(pathCopy, path)
	}
	ec.errors = append(ec.errors, graphqlError{Message: msg, Path: pathCopy})
}

func (ec *gqlExecContext) addDBError(path []any, err error) {
	_, _, msg := classifyDBError(err)
	ec.addError(path, msg)
}

func executeGraphQL(
	ctx context.Context,
	conn db.Conn,
	snap *SchemaSnapshot,
	schema *gqlSchema,
	readOnly bool,
	req graphqlRequest,
) graphqlResponse {
	if strings.TrimSpace(req.Query) == "" {
		return graphqlResponse{Errors: []graphqlError{{Message: "query must not be empty"}}}
	}
	doc, err := parseGraphQL(req.Query)
	if err != nil {
		return graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
	}
	op, err := selectGraphQLOperation(doc, req.OperationName)
	if err != nil {
		return graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
	}
	return executeGraphQLParsed(ctx, conn, snap, schema, readOnly, doc, op, req)
}

func executeGraphQLParsed(
	ctx context.Context,
	conn db.Conn,
	snap *SchemaSnapshot,
	schema *gqlSchema,
	readOnly bool,
	doc *gqlDocument,
	op *gqlOperation,
	req graphqlRequest,
) graphqlResponse {
	if doc == nil || op == nil || schema == nil || snap == nil {
		return graphqlResponse{Errors: []graphqlError{{Message: "invalid GraphQL execution state"}}}
	}
	ec := &gqlExecContext{
		ctx:      ctx,
		conn:     conn,
		snap:     snap,
		schema:   schema,
		doc:      doc,
		vars:     make(map[string]any),
		readOnly: readOnly,
	}
	if err := ec.coerceVariables(op, req.Variables); err != nil {
		return graphqlResponse{Errors: []graphqlError{{Message: err.Error()}}}
	}

	data := make(map[string]any)
	switch op.kind {
	case "query":
		ec.executeQueryRoot(op.selections, data)
	case "mutation":
		if readOnly || schema.mutationType == nil {
			ec.addError(nil, "this API server is running in read-only mode")
			return graphqlResponse{Data: nil, Errors: ec.errors}
		}
		ec.executeMutationRoot(op.selections, data)
	default:
		return graphqlResponse{Errors: []graphqlError{{Message: fmt.Sprintf("unsupported operation type %q", op.kind)}}}
	}

	resp := graphqlResponse{Data: data, Errors: ec.errors}
	if len(data) == 0 && len(ec.errors) > 0 {
		resp.Data = nil
	}
	return resp
}

func selectGraphQLOperation(doc *gqlDocument, opName string) (*gqlOperation, error) {
	if len(doc.operations) == 0 {
		return nil, errors.New("document does not contain any operations")
	}
	name := strings.TrimSpace(opName)
	if name == "" {
		if len(doc.operations) == 1 {
			return doc.operations[0], nil
		}
		return nil, errors.New("operationName is required when document contains multiple operations")
	}
	for _, op := range doc.operations {
		if op.name == name {
			return op, nil
		}
	}
	return nil, fmt.Errorf("unknown operation named %q", name)
}

func (ec *gqlExecContext) coerceVariables(op *gqlOperation, provided map[string]any) error {
	for _, vd := range op.variableDefs {
		raw, hasProvided := provided[vd.name]
		if !hasProvided {
			if vd.defaultValue != nil {
				val, err := ec.evalValue(vd.defaultValue)
				if err != nil {
					return fmt.Errorf("invalid default value for variable $%s: %w", vd.name, err)
				}
				ec.vars[vd.name] = val
				continue
			}
			if vd.typ.nonNull {
				return fmt.Errorf("missing required variable $%s", vd.name)
			}
			continue
		}
		if raw == nil && vd.typ.nonNull {
			return fmt.Errorf("variable $%s must not be null", vd.name)
		}
		ec.vars[vd.name] = normalizeJSONValue(raw)
	}
	return nil
}

func (ec *gqlExecContext) evalValue(v *gqlValue) (any, error) {
	if v == nil {
		return nil, nil
	}
	switch v.kind {
	case valNull:
		return nil, nil
	case valBool:
		return v.boolVal, nil
	case valString, valEnum:
		return v.raw, nil
	case valInt:
		i, err := strconv.ParseInt(v.raw, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid integer %q", v.raw)
		}
		return i, nil
	case valFloat:
		f, err := strconv.ParseFloat(v.raw, 64)
		if err != nil {
			return nil, fmt.Errorf("invalid float %q", v.raw)
		}
		return f, nil
	case valVariable:
		val, ok := ec.vars[v.varName]
		if !ok {
			return nil, nil
		}
		return val, nil
	case valList:
		out := make([]any, len(v.listVal))
		for i, item := range v.listVal {
			ev, err := ec.evalValue(item)
			if err != nil {
				return nil, err
			}
			out[i] = ev
		}
		return out, nil
	case valObject:
		out := make(map[string]any, len(v.objVal))
		for _, f := range v.objVal {
			ev, err := ec.evalValue(f.value)
			if err != nil {
				return nil, err
			}
			out[f.name] = ev
		}
		return out, nil
	default:
		return nil, fmt.Errorf("unsupported value kind")
	}
}

func (ec *gqlExecContext) evalArgs(args []*gqlArgument) (map[string]any, error) {
	if len(args) == 0 {
		return nil, nil
	}
	out := make(map[string]any, len(args))
	for _, a := range args {
		v, err := ec.evalValue(a.value)
		if err != nil {
			return nil, fmt.Errorf("argument %q: %w", a.name, err)
		}
		out[a.name] = v
	}
	return out, nil
}

func (ec *gqlExecContext) shouldInclude(dirs []*gqlDirective) (bool, error) {
	for _, d := range dirs {
		if d.name != "include" && d.name != "skip" {
			continue
		}
		args, err := ec.evalArgs(d.args)
		if err != nil {
			return false, err
		}
		rawIf, ok := args["if"]
		if !ok {
			return false, fmt.Errorf("directive @%s requires boolean argument \"if\"", d.name)
		}
		b, ok := rawIf.(bool)
		if !ok {
			return false, fmt.Errorf("directive @%s argument \"if\" must be a boolean", d.name)
		}
		if d.name == "include" && !b {
			return false, nil
		}
		if d.name == "skip" && b {
			return false, nil
		}
	}
	return true, nil
}

func (ec *gqlExecContext) collectFields(sels []*gqlSelection, typeName string, visited map[string]bool) ([]*gqlField, error) {
	var out []*gqlField
	for _, sel := range sels {
		ec.fieldVisits++
		if ec.fieldVisits > maxGraphQLFieldVisits {
			return nil, fmt.Errorf("query exceeds maximum field complexity of %d", maxGraphQLFieldVisits)
		}
		switch {
		case sel.field != nil:
			inc, err := ec.shouldInclude(sel.field.directives)
			if err != nil {
				return nil, err
			}
			if inc {
				out = append(out, sel.field)
			}
		case sel.inlineFragment != nil:
			inc, err := ec.shouldInclude(sel.inlineFragment.directives)
			if err != nil {
				return nil, err
			}
			if !inc {
				continue
			}
			if sel.inlineFragment.typeCondition != "" && sel.inlineFragment.typeCondition != typeName {
				continue
			}
			sub, err := ec.collectFields(sel.inlineFragment.selections, typeName, visited)
			if err != nil {
				return nil, err
			}
			out = append(out, sub...)
		case sel.fragmentSpread != nil:
			inc, err := ec.shouldInclude(sel.fragmentSpread.directives)
			if err != nil {
				return nil, err
			}
			if !inc {
				continue
			}
			fname := sel.fragmentSpread.name
			if visited[fname] {
				continue
			}
			frag, ok := ec.doc.fragments[fname]
			if !ok {
				return nil, fmt.Errorf("unknown fragment %q", fname)
			}
			if frag.typeCondition != "" && frag.typeCondition != typeName {
				continue
			}
			visited[fname] = true
			sub, err := ec.collectFields(frag.selections, typeName, visited)
			delete(visited, fname)
			if err != nil {
				return nil, err
			}
			out = append(out, sub...)
		}
	}
	return out, nil
}

func fieldResponseKey(f *gqlField) string {
	if f.alias != "" {
		return f.alias
	}
	return f.name
}

func (ec *gqlExecContext) executeQueryRoot(sels []*gqlSelection, out map[string]any) {
	fields, err := ec.collectFields(sels, "Query", make(map[string]bool))
	if err != nil {
		ec.addError(nil, err.Error())
		return
	}
	for _, f := range fields {
		key := fieldResponseKey(f)
		path := []any{key}
		switch f.name {
		case "__typename":
			out[key] = "Query"
		case "__schema":
			out[key] = ec.resolveIntrospectionSchema(f.selections, path, 1)
		case "__type":
			args, err := ec.evalArgs(f.args)
			if err != nil {
				ec.addError(path, err.Error())
				out[key] = nil
				continue
			}
			name, ok := args["name"].(string)
			if !ok || strings.TrimSpace(name) == "" {
				ec.addError(path, "__type requires string argument \"name\"")
				out[key] = nil
				continue
			}
			tdef, exists := ec.schema.types[name]
			if !exists {
				out[key] = nil
				continue
			}
			out[key] = ec.resolveIntrospectionType(namedType(tdef.name), f.selections, path, 1)
		default:
			rootOp, ok := ec.schema.queryFields[f.name]
			if !ok {
				ec.addError(path, fmt.Sprintf("unknown field %q on type Query", f.name))
				continue
			}
			args, err := ec.evalArgs(f.args)
			if err != nil {
				ec.addError(path, err.Error())
				out[key] = nil
				continue
			}
			switch rootOp.kind {
			case "list":
				out[key] = ec.resolveTableList(rootOp.table, args, f.selections, path)
			case "count":
				out[key] = ec.resolveTableCount(rootOp.table, args, path)
			case "byPk":
				out[key] = ec.resolveTableByPk(rootOp.table, args, f.selections, path)
			}
		}
	}
}

func (ec *gqlExecContext) executeMutationRoot(sels []*gqlSelection, out map[string]any) {
	fields, err := ec.collectFields(sels, "Mutation", make(map[string]bool))
	if err != nil {
		ec.addError(nil, err.Error())
		return
	}
	for _, f := range fields {
		key := fieldResponseKey(f)
		path := []any{key}
		if f.name == "__typename" {
			out[key] = "Mutation"
			continue
		}
		rootOp, ok := ec.schema.mutationFields[f.name]
		if !ok {
			ec.addError(path, fmt.Sprintf("unknown field %q on type Mutation", f.name))
			continue
		}
		args, err := ec.evalArgs(f.args)
		if err != nil {
			ec.addError(path, err.Error())
			out[key] = nil
			continue
		}
		switch rootOp.kind {
		case "insert":
			out[key] = ec.resolveInsert(rootOp.table, args, f.selections, path)
		case "update":
			out[key] = ec.resolveUpdate(rootOp.table, args, f.selections, path)
		case "delete":
			out[key] = ec.resolveDelete(rootOp.table, args, f.selections, path)
		}
	}
}

func (ec *gqlExecContext) resolveTableList(tbl *gqlTable, args map[string]any, sels []*gqlSelection, path []any) []map[string]any {
	page, limit, filters, sortCol, sortDir, err := parseGQLListArgs(tbl, args)
	if err != nil {
		ec.addError(path, err.Error())
		return []map[string]any{}
	}
	rowPage, err := ec.queryRows(db.WithSchema(ec.ctx, tbl.res.Schema), db.RowQueryRequest{
		Database:   ec.snap.Database,
		Schema:     tbl.res.Schema,
		Table:      tbl.res.Name,
		Page:       page,
		PageSize:   limit,
		SortColumn: sortCol,
		SortDir:    sortDir,
		Filters:    filters,
	})
	if err != nil {
		ec.addDBError(path, err)
		return []map[string]any{}
	}
	rows := rowPageToObjects(rowPage, nil)
	return ec.projectRows(tbl, rows, sels, path, 0)
}

func (ec *gqlExecContext) resolveTableCount(tbl *gqlTable, args map[string]any, path []any) int64 {
	filters, err := parseGQLWhere(tbl, args["where"])
	if err != nil {
		ec.addError(path, err.Error())
		return 0
	}
	rowPage, err := ec.queryRows(db.WithSchema(ec.ctx, tbl.res.Schema), db.RowQueryRequest{
		Database: ec.snap.Database,
		Schema:   tbl.res.Schema,
		Table:    tbl.res.Name,
		Page:     1,
		PageSize: 1,
		Filters:  filters,
	})
	if err != nil {
		ec.addDBError(path, err)
		return 0
	}
	return rowPage.TotalRows
}

func (ec *gqlExecContext) resolveTableByPk(tbl *gqlTable, args map[string]any, sels []*gqlSelection, path []any) map[string]any {
	pkMap, err := extractPKArgs(tbl, args)
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	row, err := ec.fetchByPK(tbl, pkMap)
	if err != nil {
		ec.addDBError(path, err)
		return nil
	}
	if row == nil {
		return nil
	}
	projected := ec.projectRows(tbl, []map[string]any{row}, sels, path, 0)
	if len(projected) == 0 {
		return nil
	}
	return projected[0]
}

func (ec *gqlExecContext) fetchByPK(tbl *gqlTable, pkMap map[string]any) (map[string]any, error) {
	filters := make([]db.RowFilter, 0, len(tbl.res.PrimaryKey))
	for _, col := range tbl.res.PrimaryKey {
		filters = append(filters, db.RowFilter{
			Column:   col,
			Operator: "=",
			Value:    fmt.Sprint(pkMap[col]),
		})
	}
	rowPage, err := ec.queryRows(db.WithSchema(ec.ctx, tbl.res.Schema), db.RowQueryRequest{
		Database: ec.snap.Database,
		Schema:   tbl.res.Schema,
		Table:    tbl.res.Name,
		Page:     1,
		PageSize: 1,
		Filters:  filters,
	})
	if err != nil {
		return nil, err
	}
	rows := rowPageToObjects(rowPage, nil)
	if len(rows) == 0 {
		return nil, nil
	}
	return rows[0], nil
}

func (ec *gqlExecContext) resolveInsert(tbl *gqlTable, args map[string]any, sels []*gqlSelection, path []any) map[string]any {
	if ec.readOnly || !tbl.res.Writable {
		ec.addError(path, fmt.Sprintf("%s %q is not writable", tbl.res.Type, tbl.res.Name))
		return nil
	}
	values, err := extractInputObject(tbl, args["input"], true)
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}

	ctx := db.WithSchema(ec.ctx, tbl.res.Schema)
	var inserted map[string]any
	if ret, ok := ec.conn.(db.RowReturningInserter); ok {
		inserted, err = ret.InsertRowReturning(ctx, ec.snap.Database, tbl.res.Name, values)
		if err != nil {
			ec.addDBError(path, err)
			return nil
		}
	} else {
		if _, err := ec.conn.InsertRow(ctx, ec.snap.Database, tbl.res.Name, values); err != nil {
			ec.addDBError(path, err)
			return nil
		}
		inserted = values
	}

	projected := ec.projectRows(tbl, []map[string]any{inserted}, sels, path, 0)
	if len(projected) == 0 {
		return nil
	}
	return projected[0]
}

func (ec *gqlExecContext) resolveUpdate(tbl *gqlTable, args map[string]any, sels []*gqlSelection, path []any) map[string]any {
	if ec.readOnly || !tbl.res.Writable {
		ec.addError(path, fmt.Sprintf("%s %q is not writable", tbl.res.Type, tbl.res.Name))
		return nil
	}
	pkMap, err := extractPKArgs(tbl, args)
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	changes, err := extractInputObject(tbl, args["input"], false)
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}

	ctx := db.WithSchema(ec.ctx, tbl.res.Schema)
	affected, err := ec.conn.UpdateRow(ctx, ec.snap.Database, tbl.res.Name, pkMap, changes)
	if err != nil {
		ec.addDBError(path, err)
		return nil
	}

	if affected == 0 {
		// Distinguish missing row from no-op update; always check strictly against ORIGINAL pkMap.
		existing, fetchErr := ec.fetchByPK(tbl, pkMap)
		if fetchErr != nil {
			ec.addDBError(path, fetchErr)
			return nil
		}
		if existing == nil {
			return nil
		}
		projected := ec.projectRows(tbl, []map[string]any{existing}, sels, path, 0)
		if len(projected) == 0 {
			return nil
		}
		return projected[0]
	}

	lookupKey := make(map[string]any, len(pkMap))
	for k, v := range pkMap {
		if updatedVal, ok := changes[k]; ok {
			lookupKey[k] = updatedVal
		} else {
			lookupKey[k] = v
		}
	}
	updated, fetchErr := ec.fetchByPK(tbl, lookupKey)
	if fetchErr != nil {
		ec.addDBError(path, fetchErr)
		return nil
	}
	if updated == nil {
		return nil
	}
	projected := ec.projectRows(tbl, []map[string]any{updated}, sels, path, 0)
	if len(projected) == 0 {
		return nil
	}
	return projected[0]
}

func (ec *gqlExecContext) resolveDelete(tbl *gqlTable, args map[string]any, sels []*gqlSelection, path []any) map[string]any {
	if ec.readOnly || !tbl.res.Writable {
		ec.addError(path, fmt.Sprintf("%s %q is not writable", tbl.res.Type, tbl.res.Name))
		return nil
	}
	pkMap, err := extractPKArgs(tbl, args)
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	ctx := db.WithSchema(ec.ctx, tbl.res.Schema)
	affected, err := ec.conn.DeleteRows(ctx, ec.snap.Database, tbl.res.Name, []map[string]any{pkMap})
	if err != nil {
		ec.addDBError(path, err)
		return nil
	}
	fields, err := ec.collectFields(sels, "DeleteResult", make(map[string]bool))
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		switch f.name {
		case "__typename":
			out[key] = "DeleteResult"
		case "deleted":
			out[key] = affected > 0
		case "rowsAffected":
			out[key] = affected
		default:
			ec.addError(append(path, key), fmt.Sprintf("unknown field %q on type DeleteResult", f.name))
		}
	}
	return out
}

// projectRows projects raw SQL row maps into GraphQL selection results,
// resolving both many-to-one and one-to-many foreign keys in batches to avoid N+1 queries.
func (ec *gqlExecContext) projectRows(tbl *gqlTable, rows []map[string]any, sels []*gqlSelection, path []any, depth int) []map[string]any {
	if len(rows) == 0 {
		return []map[string]any{}
	}
	if len(sels) == 0 {
		ec.addError(path, fmt.Sprintf("type %q requires a selection set", tbl.typeName))
		return []map[string]any{}
	}
	fields, err := ec.collectFields(sels, tbl.typeName, make(map[string]bool))
	if err != nil {
		ec.addError(path, err.Error())
		return []map[string]any{}
	}

	results := make([]map[string]any, len(rows))
	for i := range rows {
		results[i] = make(map[string]any, len(fields))
	}

	for _, f := range fields {
		key := fieldResponseKey(f)
		if f.name == "__typename" {
			for i := range rows {
				results[i][key] = tbl.typeName
			}
			continue
		}
		if cm, ok := tbl.colByField[f.name]; ok {
			for i, row := range rows {
				results[i][key] = row[cm.sqlName]
			}
			continue
		}
		rel, ok := tbl.relByField[f.name]
		if !ok {
			ec.addError(path, fmt.Sprintf("unknown field %q on type %s", f.name, tbl.typeName))
			continue
		}
		if depth >= maxGraphQLRelationDepth {
			ec.addError(path, fmt.Sprintf("query depth exceeds maximum of %d", maxGraphQLRelationDepth))
			for i := range rows {
				if rel.isList {
					results[i][key] = []map[string]any{}
				} else {
					results[i][key] = nil
				}
			}
			continue
		}

		args, err := ec.evalArgs(f.args)
		if err != nil {
			ec.addError(path, err.Error())
			continue
		}
		ec.resolveRelationBatch(rel, rows, results, key, args, f.selections, path, depth+1)
	}

	return results
}

func (ec *gqlExecContext) resolveRelationBatch(
	rel *gqlRelation,
	parentRows []map[string]any,
	results []map[string]any,
	respKey string,
	args map[string]any,
	sels []*gqlSelection,
	path []any,
	depth int,
) {
	target := rel.targetTable
	if len(sels) == 0 {
		ec.addError(path, fmt.Sprintf("type %q requires a selection set", target.typeName))
		for i := range parentRows {
			if rel.isList {
				results[i][respKey] = []map[string]any{}
			} else {
				results[i][respKey] = nil
			}
		}
		return
	}

	hasExplicitLimit := args["limit"] != nil
	hasExplicitPage := args["page"] != nil

	if rel.isList && (hasExplicitLimit || hasExplicitPage) {
		// Explicit per-parent pagination requested: query per parent row for exact semantics.
		for i, parent := range parentRows {
			fkVal := parent[rel.fromColumn]
			if fkVal == nil {
				results[i][respKey] = []map[string]any{}
				continue
			}
			page, limit, filters, sortCol, sortDir, err := parseGQLListArgs(target, args)
			if err != nil {
				ec.addError(append(path, i, respKey), err.Error())
				results[i][respKey] = []map[string]any{}
				continue
			}
			filters = append(filters, db.RowFilter{
				Column:   rel.toColumn,
				Operator: "=",
				Value:    fmt.Sprint(fkVal),
			})
			rowPage, err := ec.queryRows(db.WithSchema(ec.ctx, target.res.Schema), db.RowQueryRequest{
				Database:   ec.snap.Database,
				Schema:     target.res.Schema,
				Table:      target.res.Name,
				Page:       page,
				PageSize:   limit,
				SortColumn: sortCol,
				SortDir:    sortDir,
				Filters:    filters,
			})
			if err != nil {
				ec.addDBError(append(path, i, respKey), err)
				results[i][respKey] = []map[string]any{}
				continue
			}
			children := rowPageToObjects(rowPage, nil)
			results[i][respKey] = ec.projectRows(target, children, sels, append(path, i, respKey), depth)
		}
		return
	}

	// Collect unique non-null parent join keys.
	seen := make(map[string]bool, len(parentRows))
	uniqueKeys := make([]string, 0, len(parentRows))
	for _, parent := range parentRows {
		v := parent[rel.fromColumn]
		if v == nil {
			continue
		}
		k := normalizeJoinKey(v)
		if !seen[k] {
			seen[k] = true
			uniqueKeys = append(uniqueKeys, k)
		}
	}

	if len(uniqueKeys) == 0 {
		for i := range parentRows {
			if rel.isList {
				results[i][respKey] = []map[string]any{}
			} else {
				results[i][respKey] = nil
			}
		}
		return
	}

	extraFilters, err := parseGQLWhere(target, args["where"])
	if err != nil {
		ec.addError(path, err.Error())
		return
	}
	sortCol, sortDir, err := parseGQLOrderBy(target, args["orderBy"])
	if err != nil {
		ec.addError(path, err.Error())
		return
	}

	// Batch fetch matching child rows in chunks using cross-driver OR equality filter.
	var allChildren []map[string]any
	for start := 0; start < len(uniqueKeys); start += gqlBatchChunkSize {
		end := start + gqlBatchChunkSize
		if end > len(uniqueKeys) {
			end = len(uniqueKeys)
		}
		chunk := uniqueKeys[start:end]
		filters := make([]db.RowFilter, 0, len(extraFilters)+1)
		filters = append(filters, db.RowFilter{
			Column:   rel.toColumn,
			Operator: "=",
			Values:   chunk,
			Combiner: "OR",
		})
		filters = append(filters, extraFilters...)

		for page := 1; page <= gqlMaxBatchPages; page++ {
			rowPage, err := ec.queryRows(db.WithSchema(ec.ctx, target.res.Schema), db.RowQueryRequest{
				Database:   ec.snap.Database,
				Schema:     target.res.Schema,
				Table:      target.res.Name,
				Page:       page,
				PageSize:   maxListLimit,
				SortColumn: sortCol,
				SortDir:    sortDir,
				Filters:    filters,
			})
			if err != nil {
				ec.addDBError(path, err)
				return
			}
			batch := rowPageToObjects(rowPage, nil)
			allChildren = append(allChildren, batch...)
			if !rel.isList && int64(page*maxListLimit) >= rowPage.TotalRows {
				break
			}
			if int64(page*maxListLimit) >= rowPage.TotalRows || len(batch) == 0 {
				break
			}
		}
	}

	// Project all fetched children in a single batch so nested relations also avoid N+1!
	projectedChildren := ec.projectRows(target, allChildren, sels, append(path, respKey), depth)
	if len(projectedChildren) != len(allChildren) {
		for i := range parentRows {
			if rel.isList {
				results[i][respKey] = []map[string]any{}
			} else {
				results[i][respKey] = nil
			}
		}
		return
	}

	if !rel.isList {
		byKey := make(map[string]map[string]any, len(allChildren))
		for i, raw := range allChildren {
			k := normalizeJoinKey(raw[rel.toColumn])
			if _, exists := byKey[k]; !exists {
				byKey[k] = projectedChildren[i]
			}
		}
		for i, parent := range parentRows {
			v := parent[rel.fromColumn]
			if v == nil {
				results[i][respKey] = nil
				continue
			}
			results[i][respKey] = byKey[normalizeJoinKey(v)]
		}
		return
	}

	grouped := make(map[string][]map[string]any, len(uniqueKeys))
	for i, raw := range allChildren {
		k := normalizeJoinKey(raw[rel.toColumn])
		grouped[k] = append(grouped[k], projectedChildren[i])
	}
	for i, parent := range parentRows {
		v := parent[rel.fromColumn]
		if v == nil {
			results[i][respKey] = []map[string]any{}
			continue
		}
		children := grouped[normalizeJoinKey(v)]
		if children == nil {
			children = []map[string]any{}
		}
		results[i][respKey] = children
	}
}

func normalizeJoinKey(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		if x == float64(int64(x)) {
			return strconv.FormatInt(int64(x), 10)
		}
		return strconv.FormatFloat(x, 'g', -1, 64)
	case string:
		return x
	case json.Number:
		return x.String()
	default:
		return fmt.Sprint(x)
	}
}

func parseGQLListArgs(tbl *gqlTable, args map[string]any) (page, limit int, filters []db.RowFilter, sortCol, sortDir string, err error) {
	page = 1
	limit = defaultListLimit

	if raw, ok := args["page"]; ok && raw != nil {
		n, err := toInt(raw)
		if err != nil || n < 1 || n > maxPageNumber {
			return 0, 0, nil, "", "", fmt.Errorf("page must be an integer between 1 and %d", maxPageNumber)
		}
		page = n
	}
	if raw, ok := args["limit"]; ok && raw != nil {
		n, err := toInt(raw)
		if err != nil || n < 1 {
			return 0, 0, nil, "", "", errors.New("limit must be a positive integer")
		}
		if n > maxListLimit {
			n = maxListLimit
		}
		limit = n
	}
	filters, err = parseGQLWhere(tbl, args["where"])
	if err != nil {
		return 0, 0, nil, "", "", err
	}
	sortCol, sortDir, err = parseGQLOrderBy(tbl, args["orderBy"])
	if err != nil {
		return 0, 0, nil, "", "", err
	}
	return page, limit, filters, sortCol, sortDir, nil
}

func parseGQLWhere(tbl *gqlTable, raw any) ([]db.RowFilter, error) {
	if raw == nil {
		return nil, nil
	}
	obj, ok := raw.(map[string]any)
	if !ok {
		return nil, errors.New("where argument must be an object")
	}
	var filters []db.RowFilter
	for fieldName, condRaw := range obj {
		if condRaw == nil {
			continue
		}
		cm, ok := tbl.colByField[fieldName]
		if !ok {
			return nil, fmt.Errorf("unknown filter column %q on %s", fieldName, tbl.typeName)
		}
		cond, ok := condRaw.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("filter for column %q must be a ColumnFilterInput object", fieldName)
		}
		for op, val := range cond {
			if val == nil {
				continue
			}
			switch op {
			case "eq", "neq", "gt", "gte", "lt", "lte", "like", "nlike", "contains", "ncontains":
				filters = append(filters, db.RowFilter{
					Column:   cm.sqlName,
					Operator: queryOperatorMap[op],
					Value:    fmt.Sprint(val),
				})
			case "in":
				list, ok := val.([]any)
				if !ok {
					return nil, fmt.Errorf("in filter for column %q must be a list", fieldName)
				}
				vals := make([]string, 0, len(list))
				for _, item := range list {
					if item != nil {
						vals = append(vals, fmt.Sprint(item))
					}
				}
				if len(vals) == 0 {
					return nil, fmt.Errorf("in filter for column %q requires at least one value", fieldName)
				}
				filters = append(filters, db.RowFilter{
					Column:   cm.sqlName,
					Operator: "=",
					Values:   vals,
					Combiner: "OR",
				})
			case "isNull":
				b, ok := val.(bool)
				if !ok {
					return nil, fmt.Errorf("isNull filter for column %q must be a boolean", fieldName)
				}
				sqlOp := "IS NOT NULL"
				if b {
					sqlOp = "IS NULL"
				}
				filters = append(filters, db.RowFilter{
					Column:   cm.sqlName,
					Operator: sqlOp,
				})
			default:
				return nil, fmt.Errorf("unsupported filter operator %q for column %q", op, fieldName)
			}
		}
	}
	return filters, nil
}

func parseGQLOrderBy(tbl *gqlTable, raw any) (string, string, error) {
	if raw == nil {
		return "", "", nil
	}
	obj, ok := raw.(map[string]any)
	if !ok {
		return "", "", errors.New("orderBy argument must be an object")
	}
	colEnum, ok := obj["column"].(string)
	if !ok || strings.TrimSpace(colEnum) == "" {
		return "", "", errors.New("orderBy.column is required")
	}
	sqlCol, ok := tbl.enumToSQL[colEnum]
	if !ok {
		return "", "", fmt.Errorf("unknown orderBy column %q for %s", colEnum, tbl.typeName)
	}
	dir := "asc"
	if rawDir, exists := obj["direction"]; exists && rawDir != nil {
		d, ok := rawDir.(string)
		if !ok || (!strings.EqualFold(d, "ASC") && !strings.EqualFold(d, "DESC")) {
			return "", "", fmt.Errorf("invalid sort direction %v (must be ASC or DESC)", rawDir)
		}
		dir = strings.ToLower(d)
	}
	return sqlCol, dir, nil
}

func extractPKArgs(tbl *gqlTable, args map[string]any) (map[string]any, error) {
	if len(tbl.pkArgs) == 0 {
		return nil, fmt.Errorf("table %q does not have a primary key", tbl.res.Name)
	}
	out := make(map[string]any, len(tbl.pkArgs))
	for _, pkArg := range tbl.pkArgs {
		val, ok := args[pkArg.name]
		if !ok || val == nil {
			return nil, fmt.Errorf("missing required primary key argument %q", pkArg.name)
		}
		out[pkArg.sqlColumn] = normalizeJoinKey(val)
	}
	return out, nil
}

func extractInputObject(tbl *gqlTable, raw any, allowEmpty bool) (map[string]any, error) {
	obj, ok := raw.(map[string]any)
	if !ok || obj == nil {
		return nil, errors.New("input argument must be an object")
	}
	if !allowEmpty && len(obj) == 0 {
		return nil, errors.New("input must include at least one column")
	}
	out := make(map[string]any, len(obj))
	for fieldName, val := range obj {
		cm, ok := tbl.colByField[fieldName]
		if !ok {
			return nil, fmt.Errorf("unknown column %q on %s", fieldName, tbl.typeName)
		}
		out[cm.sqlName] = normalizeJSONValue(val)
	}
	return out, nil
}

func normalizeJSONValue(v any) any {
	num, ok := v.(json.Number)
	if !ok {
		return v
	}
	if i, err := num.Int64(); err == nil {
		return i
	}
	if f, err := num.Float64(); err == nil {
		return f
	}
	return num.String()
}

func toInt(v any) (int, error) {
	switch x := v.(type) {
	case int:
		return x, nil
	case int64:
		return int(x), nil
	case float64:
		if x != float64(int(x)) {
			return 0, errors.New("expected integer")
		}
		return int(x), nil
	case json.Number:
		i, err := x.Int64()
		return int(i), err
	default:
		return 0, errors.New("expected integer")
	}
}

// Lazy introspection resolvers (safe for cyclic type references such as Query -> Type -> Relation -> Type).

func (ec *gqlExecContext) collectIntrospectionFields(sels []*gqlSelection, typeName string) ([]*gqlField, error) {
	if len(sels) == 0 {
		return nil, nil
	}
	key := introFieldsCacheKey{first: sels[0], count: len(sels), typeName: typeName}
	if cached, ok := ec.introFieldsCache[key]; ok {
		return cached, nil
	}
	fields, err := ec.collectFields(sels, typeName, make(map[string]bool))
	if err != nil {
		return nil, err
	}
	if ec.introFieldsCache == nil {
		ec.introFieldsCache = make(map[introFieldsCacheKey][]*gqlField)
	}
	ec.introFieldsCache[key] = fields
	return fields, nil
}

func (ec *gqlExecContext) resolveIntrospectionSchema(sels []*gqlSelection, path []any, depth int) map[string]any {
	if depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__Schema")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		fp := append(path, key)
		switch f.name {
		case "__typename":
			out[key] = "__Schema"
		case "description":
			out[key] = "Bayan dynamically generated GraphQL API"
		case "types":
			arr := make([]any, 0, len(ec.schema.typeOrder))
			for i, name := range ec.schema.typeOrder {
				item := ec.resolveIntrospectionType(namedType(name), f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		case "queryType":
			out[key] = ec.resolveIntrospectionType(namedType(ec.schema.queryType.name), f.selections, fp, depth+1)
		case "mutationType":
			if ec.schema.mutationType == nil {
				out[key] = nil
			} else {
				out[key] = ec.resolveIntrospectionType(namedType(ec.schema.mutationType.name), f.selections, fp, depth+1)
			}
		case "subscriptionType":
			out[key] = nil
		case "directives":
			arr := make([]any, 0, len(ec.schema.directives))
			for i, d := range ec.schema.directives {
				item := ec.resolveIntrospectionDirective(d, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		default:
			ec.addError(fp, fmt.Sprintf("unknown field %q on type __Schema", f.name))
		}
	}
	return out
}

func (ec *gqlExecContext) resolveIntrospectionType(ref *gqlTypeRef, sels []*gqlSelection, path []any, depth int) map[string]any {
	if ref == nil || depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__Type")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	var tdef *gqlTypeDef
	if !ref.nonNull && ref.elem == nil {
		tdef = ec.schema.types[ref.name]
		if tdef == nil {
			return nil
		}
	}
	for _, f := range fields {
		key := fieldResponseKey(f)
		fp := append(path, key)
		switch f.name {
		case "__typename":
			out[key] = "__Type"
		case "kind":
			switch {
			case ref.nonNull:
				out[key] = gqlKindNonNull
			case ref.elem != nil:
				out[key] = gqlKindList
			default:
				out[key] = tdef.kind
			}
		case "name":
			if ref.nonNull || ref.elem != nil {
				out[key] = nil
			} else {
				out[key] = tdef.name
			}
		case "description":
			if tdef == nil {
				out[key] = nil
			} else {
				out[key] = emptyNil(tdef.description)
			}
		case "ofType":
			switch {
			case ref.nonNull:
				inner := *ref
				inner.nonNull = false
				out[key] = ec.resolveIntrospectionType(&inner, f.selections, fp, depth+1)
			case ref.elem != nil:
				out[key] = ec.resolveIntrospectionType(ref.elem, f.selections, fp, depth+1)
			default:
				out[key] = nil
			}
		case "fields":
			if tdef == nil || tdef.kind != gqlKindObject {
				out[key] = nil
				continue
			}
			arr := make([]any, 0, len(tdef.fields))
			for i, fd := range tdef.fields {
				item := ec.resolveIntrospectionField(fd, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		case "interfaces":
			if tdef != nil && tdef.kind == gqlKindObject {
				out[key] = []any{}
			} else {
				out[key] = nil
			}
		case "possibleTypes":
			out[key] = nil
		case "enumValues":
			if tdef == nil || tdef.kind != gqlKindEnum {
				out[key] = nil
				continue
			}
			arr := make([]any, 0, len(tdef.enumValues))
			for i, ev := range tdef.enumValues {
				item := ec.resolveIntrospectionEnumValue(ev, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		case "inputFields":
			if tdef == nil || tdef.kind != gqlKindInputObject {
				out[key] = nil
				continue
			}
			arr := make([]any, 0, len(tdef.inputFields))
			for i, iv := range tdef.inputFields {
				item := ec.resolveIntrospectionInputValue(iv, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		default:
			ec.addError(fp, fmt.Sprintf("unknown field %q on type __Type", f.name))
		}
	}
	return out
}

func (ec *gqlExecContext) resolveIntrospectionField(fd *gqlFieldDef, sels []*gqlSelection, path []any, depth int) map[string]any {
	if fd == nil || depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__Field")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		fp := append(path, key)
		switch f.name {
		case "__typename":
			out[key] = "__Field"
		case "name":
			out[key] = fd.name
		case "description":
			out[key] = emptyNil(fd.description)
		case "args":
			arr := make([]any, 0, len(fd.args))
			for i, a := range fd.args {
				item := ec.resolveIntrospectionInputValue(a, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		case "type":
			out[key] = ec.resolveIntrospectionType(fd.typ, f.selections, fp, depth+1)
		case "isDeprecated":
			out[key] = false
		case "deprecationReason":
			out[key] = nil
		default:
			ec.addError(fp, fmt.Sprintf("unknown field %q on type __Field", f.name))
		}
	}
	return out
}

func (ec *gqlExecContext) resolveIntrospectionInputValue(iv *gqlInputValueDef, sels []*gqlSelection, path []any, depth int) map[string]any {
	if iv == nil || depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__InputValue")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		fp := append(path, key)
		switch f.name {
		case "__typename":
			out[key] = "__InputValue"
		case "name":
			out[key] = iv.name
		case "description":
			out[key] = emptyNil(iv.description)
		case "type":
			out[key] = ec.resolveIntrospectionType(iv.typ, f.selections, fp, depth+1)
		case "defaultValue":
			if iv.defaultValue == nil {
				out[key] = nil
			} else {
				out[key] = *iv.defaultValue
			}
		default:
			ec.addError(fp, fmt.Sprintf("unknown field %q on type __InputValue", f.name))
		}
	}
	return out
}

func (ec *gqlExecContext) resolveIntrospectionEnumValue(ev *gqlEnumValueDef, sels []*gqlSelection, path []any, depth int) map[string]any {
	if ev == nil || depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__EnumValue")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		switch f.name {
		case "__typename":
			out[key] = "__EnumValue"
		case "name":
			out[key] = ev.name
		case "description":
			out[key] = emptyNil(ev.description)
		case "isDeprecated":
			out[key] = false
		case "deprecationReason":
			out[key] = nil
		default:
			ec.addError(append(path, key), fmt.Sprintf("unknown field %q on type __EnumValue", f.name))
		}
	}
	return out
}

func (ec *gqlExecContext) resolveIntrospectionDirective(d *gqlDirectiveDef, sels []*gqlSelection, path []any, depth int) map[string]any {
	if d == nil || depth > maxGraphQLASTDepth || !ec.chargeIntrospectionNode(path) {
		return nil
	}
	fields, err := ec.collectIntrospectionFields(sels, "__Directive")
	if err != nil {
		ec.addError(path, err.Error())
		return nil
	}
	out := make(map[string]any, len(fields))
	for _, f := range fields {
		key := fieldResponseKey(f)
		fp := append(path, key)
		switch f.name {
		case "__typename":
			out[key] = "__Directive"
		case "name":
			out[key] = d.name
		case "description":
			out[key] = emptyNil(d.description)
		case "locations":
			locs := make([]any, len(d.locations))
			for i, l := range d.locations {
				locs[i] = l
			}
			out[key] = locs
		case "args":
			arr := make([]any, 0, len(d.args))
			for i, a := range d.args {
				item := ec.resolveIntrospectionInputValue(a, f.selections, append(fp, i), depth+1)
				if item == nil {
					break
				}
				arr = append(arr, item)
			}
			out[key] = arr
		default:
			ec.addError(fp, fmt.Sprintf("unknown field %q on type __Directive", f.name))
		}
	}
	return out
}

func emptyNil(s string) any {
	if s == "" {
		return nil
	}
	return s
}
