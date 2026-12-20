package devapi

import (
	"fmt"
	"sort"
	"strings"
	"unicode"

	"bayan/internal/db"
)

// GraphQL introspection type kinds.
const (
	gqlKindScalar      = "SCALAR"
	gqlKindObject      = "OBJECT"
	gqlKindEnum        = "ENUM"
	gqlKindInputObject = "INPUT_OBJECT"
	gqlKindList        = "LIST"
	gqlKindNonNull     = "NON_NULL"
)

type gqlSchema struct {
	types          map[string]*gqlTypeDef
	typeOrder      []string
	queryType      *gqlTypeDef
	mutationType   *gqlTypeDef
	directives     []*gqlDirectiveDef
	tables         []*gqlTable
	tableByType    map[string]*gqlTable
	tableBySQLName map[string]*gqlTable
	queryFields    map[string]*gqlRootOp
	mutationFields map[string]*gqlRootOp
}

type gqlTypeDef struct {
	kind        string
	name        string
	description string
	fields      []*gqlFieldDef
	fieldMap    map[string]*gqlFieldDef
	inputFields []*gqlInputValueDef
	enumValues  []*gqlEnumValueDef
}

func (t *gqlTypeDef) addField(f *gqlFieldDef) {
	if t.fieldMap == nil {
		t.fieldMap = make(map[string]*gqlFieldDef)
	}
	t.fields = append(t.fields, f)
	t.fieldMap[f.name] = f
}

type gqlFieldDef struct {
	name        string
	description string
	args        []*gqlInputValueDef
	typ         *gqlTypeRef
}

type gqlInputValueDef struct {
	name         string
	description  string
	typ          *gqlTypeRef
	defaultValue *string
	sqlColumn    string // optional mapping back to SQL column name
}

type gqlEnumValueDef struct {
	name        string
	description string
	sqlColumn   string
}

type gqlDirectiveDef struct {
	name        string
	description string
	locations   []string
	args        []*gqlInputValueDef
}

type gqlColumnMapping struct {
	fieldName string
	sqlName   string
	info      db.ColumnInfo
	typ       *gqlTypeRef
}

type gqlRelation struct {
	fieldName   string
	isList      bool
	fromColumn  string // column on parent row
	toColumn    string // column on target table
	targetTable *gqlTable
}

type gqlTable struct {
	res              *TableResource
	typeName         string
	listField        string
	countField       string
	byPkField        string
	insertField      string
	updateField      string
	deleteField      string
	whereInputName   string
	columnEnumName   string
	orderByInputName string
	insertInputName  string
	patchInputName   string
	columns          []*gqlColumnMapping
	colByField       map[string]*gqlColumnMapping
	colBySQL         map[string]*gqlColumnMapping
	enumToSQL        map[string]string
	pkArgs           []*gqlInputValueDef
	relations        []*gqlRelation
	relByField       map[string]*gqlRelation
	insertFields     []*gqlInputValueDef
	patchFields      []*gqlInputValueDef
}

type gqlRootOp struct {
	kind  string // "list", "count", "byPk", "insert", "update", "delete"
	table *gqlTable
}

func buildGraphQLSchema(snap *SchemaSnapshot, readOnly bool) *gqlSchema {
	s := &gqlSchema{
		types:          make(map[string]*gqlTypeDef),
		tableByType:    make(map[string]*gqlTable),
		tableBySQLName: make(map[string]*gqlTable),
		queryFields:    make(map[string]*gqlRootOp),
		mutationFields: make(map[string]*gqlRootOp),
	}

	usedTypeNames := map[string]bool{
		"Int": true, "Float": true, "String": true, "Boolean": true, "ID": true, "JSON": true,
		"SortDirection": true, "ColumnFilterInput": true, "DeleteResult": true,
		"Query": true, "Mutation": true,
		"__Schema": true, "__Type": true, "__TypeKind": true, "__Field": true,
		"__InputValue": true, "__EnumValue": true, "__Directive": true, "__DirectiveLocation": true,
	}
	allocTypeName := func(base string) string {
		return uniqueIdent(usedTypeNames, base)
	}

	// Built-in scalars.
	for _, sc := range []struct{ name, desc string }{
		{"Int", "Built-in signed 32/64-bit integer scalar."},
		{"Float", "Built-in signed double-precision floating-point scalar."},
		{"String", "Built-in UTF-8 character sequence scalar."},
		{"Boolean", "Built-in true or false scalar."},
		{"ID", "Built-in unique identifier scalar."},
		{"JSON", "Arbitrary JSON value (object, array, string, number, boolean, or null)."},
	} {
		s.registerType(&gqlTypeDef{kind: gqlKindScalar, name: sc.name, description: sc.desc})
	}

	// Shared enums & helper types.
	s.registerType(&gqlTypeDef{
		kind:        gqlKindEnum,
		name:        "SortDirection",
		description: "Sort order direction.",
		enumValues: []*gqlEnumValueDef{
			{name: "ASC", description: "Ascending order."},
			{name: "DESC", description: "Descending order."},
		},
	})

	s.registerType(&gqlTypeDef{
		kind:        gqlKindInputObject,
		name:        "ColumnFilterInput",
		description: "Filter predicates for a single column (combined with AND).",
		inputFields: []*gqlInputValueDef{
			{name: "eq", description: "Equals.", typ: namedType("String")},
			{name: "neq", description: "Not equals.", typ: namedType("String")},
			{name: "gt", description: "Greater than.", typ: namedType("String")},
			{name: "gte", description: "Greater than or equal.", typ: namedType("String")},
			{name: "lt", description: "Less than.", typ: namedType("String")},
			{name: "lte", description: "Less than or equal.", typ: namedType("String")},
			{name: "like", description: "SQL LIKE pattern match.", typ: namedType("String")},
			{name: "nlike", description: "SQL NOT LIKE pattern match.", typ: namedType("String")},
			{name: "contains", description: "Case-insensitive/substring contains match.", typ: namedType("String")},
			{name: "ncontains", description: "Negative substring match.", typ: namedType("String")},
			{name: "in", description: "Matches any of the provided values.", typ: listType(nonNullNamed("String"))},
			{name: "isNull", description: "True for IS NULL, false for IS NOT NULL.", typ: namedType("Boolean")},
		},
	})

	s.registerType(&gqlTypeDef{
		kind:        gqlKindObject,
		name:        "DeleteResult",
		description: "Result of a delete mutation.",
		fields: []*gqlFieldDef{
			{name: "deleted", description: "True if a row was deleted.", typ: nonNullNamed("Boolean")},
			{name: "rowsAffected", description: "Number of rows deleted.", typ: nonNullNamed("Int")},
		},
	})
	s.types["DeleteResult"].fieldMap = map[string]*gqlFieldDef{
		"deleted":      s.types["DeleteResult"].fields[0],
		"rowsAffected": s.types["DeleteResult"].fields[1],
	}

	// Pass 1: Allocate table type names and column mappings.
	for _, res := range snap.Tables {
		typeName := allocTypeName(toGraphQLTypeName(res.Name))
		tbl := &gqlTable{
			res:        res,
			typeName:   typeName,
			colByField: make(map[string]*gqlColumnMapping, len(res.Columns)),
			colBySQL:   make(map[string]*gqlColumnMapping, len(res.Columns)),
			enumToSQL:  make(map[string]string, len(res.Columns)),
			relByField: make(map[string]*gqlRelation),
		}
		usedCols := map[string]bool{"__typename": true}
		usedEnums := make(map[string]bool, len(res.Columns))
		for _, col := range res.Columns {
			fn := uniqueIdent(usedCols, toGraphQLFieldName(col.Name))
			scalar := sqlTypeToGraphQLScalar(col)
			typ := namedType(scalar)
			if !col.Nullable {
				typ.nonNull = true
			}
			cm := &gqlColumnMapping{
				fieldName: fn,
				sqlName:   col.Name,
				info:      col,
				typ:       typ,
			}
			tbl.columns = append(tbl.columns, cm)
			tbl.colByField[fn] = cm
			tbl.colBySQL[col.Name] = cm

			enumName := uniqueIdent(usedEnums, toGraphQLEnumName(col.Name))
			tbl.enumToSQL[enumName] = col.Name
		}

		// Primary key arguments (for ByPk, update, delete).
		usedPKArgs := make(map[string]bool, len(res.PrimaryKey))
		for _, pkCol := range res.PrimaryKey {
			cm := tbl.colBySQL[pkCol]
			if cm == nil {
				continue
			}
			argName := uniqueIdent(usedPKArgs, toGraphQLFieldName(pkCol))
			tbl.pkArgs = append(tbl.pkArgs, &gqlInputValueDef{
				name:      argName,
				typ:       nonNullNamed("ID"),
				sqlColumn: pkCol,
			})
		}

		s.tables = append(s.tables, tbl)
		s.tableByType[typeName] = tbl
		s.tableBySQLName[res.Name] = tbl
	}

	// Pass 2: Allocate auxiliary input/enum types and populate object fields + relations.
	queryType := &gqlTypeDef{kind: gqlKindObject, name: "Query", description: "Root query type."}
	mutationType := &gqlTypeDef{kind: gqlKindObject, name: "Mutation", description: "Root mutation type."}
	usedQueryFields := map[string]bool{"__schema": true, "__type": true, "__typename": true}
	usedMutFields := map[string]bool{"__typename": true}
	hasMutations := false

	for _, tbl := range s.tables {
		tbl.whereInputName = allocTypeName(tbl.typeName + "WhereInput")
		tbl.columnEnumName = allocTypeName(tbl.typeName + "Column")
		tbl.orderByInputName = allocTypeName(tbl.typeName + "OrderByInput")

		enumVals := make([]*gqlEnumValueDef, 0, len(tbl.enumToSQL))
		for enumName, sqlCol := range tbl.enumToSQL {
			enumVals = append(enumVals, &gqlEnumValueDef{name: enumName, sqlColumn: sqlCol})
		}
		sort.Slice(enumVals, func(i, j int) bool { return enumVals[i].name < enumVals[j].name })
		s.registerType(&gqlTypeDef{
			kind:       gqlKindEnum,
			name:       tbl.columnEnumName,
			enumValues: enumVals,
		})

		whereFields := make([]*gqlInputValueDef, 0, len(tbl.columns))
		for _, cm := range tbl.columns {
			whereFields = append(whereFields, &gqlInputValueDef{
				name:      cm.fieldName,
				typ:       namedType("ColumnFilterInput"),
				sqlColumn: cm.sqlName,
			})
		}
		s.registerType(&gqlTypeDef{
			kind:        gqlKindInputObject,
			name:        tbl.whereInputName,
			inputFields: whereFields,
		})

		s.registerType(&gqlTypeDef{
			kind: gqlKindInputObject,
			name: tbl.orderByInputName,
			inputFields: []*gqlInputValueDef{
				{name: "column", typ: nonNullNamed(tbl.columnEnumName)},
				{name: "direction", typ: namedType("SortDirection"), defaultValue: strPtr("ASC")},
			},
		})

		if !readOnly && tbl.res.Writable {
			tbl.insertInputName = allocTypeName(tbl.typeName + "InsertInput")
			tbl.patchInputName = allocTypeName(tbl.typeName + "PatchInput")
			for _, cm := range tbl.columns {
				inTyp := namedType(sqlTypeToGraphQLScalar(cm.info))
				if !cm.info.Nullable && cm.info.Default == nil && !cm.info.AutoIncrement {
					inTyp.nonNull = true
				}
				tbl.insertFields = append(tbl.insertFields, &gqlInputValueDef{
					name:      cm.fieldName,
					typ:       inTyp,
					sqlColumn: cm.sqlName,
				})
				tbl.patchFields = append(tbl.patchFields, &gqlInputValueDef{
					name:      cm.fieldName,
					typ:       namedType(sqlTypeToGraphQLScalar(cm.info)),
					sqlColumn: cm.sqlName,
				})
			}
			s.registerType(&gqlTypeDef{
				kind:        gqlKindInputObject,
				name:        tbl.insertInputName,
				inputFields: tbl.insertFields,
			})
			s.registerType(&gqlTypeDef{
				kind:        gqlKindInputObject,
				name:        tbl.patchInputName,
				inputFields: tbl.patchFields,
			})
		}

		objType := &gqlTypeDef{
			kind:        gqlKindObject,
			name:        tbl.typeName,
			description: fmt.Sprintf("%s %q", tbl.res.Type, tbl.res.Name),
		}
		usedObjFields := map[string]bool{"__typename": true}
		for _, cm := range tbl.columns {
			usedObjFields[cm.fieldName] = true
			objType.addField(&gqlFieldDef{
				name: cm.fieldName,
				typ:  cloneTypeRef(cm.typ),
			})
		}

		// Many-to-one foreign keys.
		for _, fk := range tbl.res.ForeignKeys {
			refQual, refTable := db.SplitQualifiedTable(fk.ReferencedTable, snap.Database)
			target, ok := s.tableBySQLName[refTable]
			if !ok {
				continue
			}
			if tbl.res.Schema != "" && target.res.Schema != "" && refQual != "" &&
				!strings.EqualFold(refQual, snap.Database) && !strings.EqualFold(refQual, target.res.Schema) {
				continue
			}
			baseName := fkFieldBaseName(fk.Column, refTable)
			fn := uniqueIdent(usedObjFields, baseName)
			rel := &gqlRelation{
				fieldName:   fn,
				isList:      false,
				fromColumn:  fk.Column,
				toColumn:    fk.ReferencedColumn,
				targetTable: target,
			}
			tbl.relations = append(tbl.relations, rel)
			tbl.relByField[fn] = rel
			objType.addField(&gqlFieldDef{
				name:        fn,
				description: fmt.Sprintf("Related %s via %s -> %s.%s", target.typeName, fk.Column, target.res.Name, fk.ReferencedColumn),
				typ:         namedType(target.typeName),
			})
		}

		// One-to-many reverse foreign keys.
		for _, rfk := range tbl.res.ReverseForeignKeys {
			target, ok := s.tableBySQLName[rfk.FromTable]
			if !ok {
				continue
			}
			baseName := toGraphQLFieldName(rfk.FromTable)
			if usedObjFields[baseName] {
				baseName = toGraphQLFieldName(rfk.FromTable + "_by_" + rfk.FromColumn)
			}
			fn := uniqueIdent(usedObjFields, baseName)
			rel := &gqlRelation{
				fieldName:   fn,
				isList:      true,
				fromColumn:  rfk.ReferencedColumn,
				toColumn:    rfk.FromColumn,
				targetTable: target,
			}
			tbl.relations = append(tbl.relations, rel)
			tbl.relByField[fn] = rel
			objType.addField(&gqlFieldDef{
				name:        fn,
				description: fmt.Sprintf("Related %s rows referencing %s.%s", target.typeName, tbl.res.Name, rfk.ReferencedColumn),
				args: []*gqlInputValueDef{
					{name: "limit", typ: namedType("Int"), defaultValue: strPtr(fmt.Sprintf("%d", defaultListLimit))},
					{name: "page", typ: namedType("Int"), defaultValue: strPtr("1")},
					{name: "where", typ: namedType(target.whereInputName)},
					{name: "orderBy", typ: namedType(target.orderByInputName)},
				},
				typ: nonNullListOfNonNull(target.typeName),
			})
		}

		s.registerType(objType)

		// Root Query fields.
		baseField := toGraphQLFieldName(tbl.res.Name)
		tbl.listField = uniqueIdent(usedQueryFields, baseField)
		queryType.addField(&gqlFieldDef{
			name:        tbl.listField,
			description: fmt.Sprintf("List rows from %s.", tbl.res.Name),
			args: []*gqlInputValueDef{
				{name: "limit", typ: namedType("Int"), defaultValue: strPtr(fmt.Sprintf("%d", defaultListLimit))},
				{name: "page", typ: namedType("Int"), defaultValue: strPtr("1")},
				{name: "where", typ: namedType(tbl.whereInputName)},
				{name: "orderBy", typ: namedType(tbl.orderByInputName)},
			},
			typ: nonNullListOfNonNull(tbl.typeName),
		})
		s.queryFields[tbl.listField] = &gqlRootOp{kind: "list", table: tbl}

		tbl.countField = uniqueIdent(usedQueryFields, baseField+"Count")
		queryType.addField(&gqlFieldDef{
			name:        tbl.countField,
			description: fmt.Sprintf("Count rows in %s.", tbl.res.Name),
			args: []*gqlInputValueDef{
				{name: "where", typ: namedType(tbl.whereInputName)},
			},
			typ: nonNullNamed("Int"),
		})
		s.queryFields[tbl.countField] = &gqlRootOp{kind: "count", table: tbl}

		if len(tbl.pkArgs) > 0 {
			tbl.byPkField = uniqueIdent(usedQueryFields, baseField+"ByPk")
			queryType.addField(&gqlFieldDef{
				name:        tbl.byPkField,
				description: fmt.Sprintf("Fetch a single row from %s by primary key.", tbl.res.Name),
				args:        cloneInputVals(tbl.pkArgs),
				typ:         namedType(tbl.typeName),
			})
			s.queryFields[tbl.byPkField] = &gqlRootOp{kind: "byPk", table: tbl}
		}

		// Root Mutation fields.
		if !readOnly && tbl.res.Writable {
			hasMutations = true
			tbl.insertField = uniqueIdent(usedMutFields, "insert"+tbl.typeName)
			mutationType.addField(&gqlFieldDef{
				name:        tbl.insertField,
				description: fmt.Sprintf("Insert a row into %s.", tbl.res.Name),
				args: []*gqlInputValueDef{
					{name: "input", typ: nonNullNamed(tbl.insertInputName)},
				},
				typ: nonNullNamed(tbl.typeName),
			})
			s.mutationFields[tbl.insertField] = &gqlRootOp{kind: "insert", table: tbl}

			if len(tbl.pkArgs) > 0 {
				tbl.updateField = uniqueIdent(usedMutFields, "update"+tbl.typeName)
				uArgs := cloneInputVals(tbl.pkArgs)
				uArgs = append(uArgs, &gqlInputValueDef{name: "input", typ: nonNullNamed(tbl.patchInputName)})
				mutationType.addField(&gqlFieldDef{
					name:        tbl.updateField,
					description: fmt.Sprintf("Update a row in %s by primary key.", tbl.res.Name),
					args:        uArgs,
					typ:         namedType(tbl.typeName),
				})
				s.mutationFields[tbl.updateField] = &gqlRootOp{kind: "update", table: tbl}

				tbl.deleteField = uniqueIdent(usedMutFields, "delete"+tbl.typeName)
				mutationType.addField(&gqlFieldDef{
					name:        tbl.deleteField,
					description: fmt.Sprintf("Delete a row from %s by primary key.", tbl.res.Name),
					args:        cloneInputVals(tbl.pkArgs),
					typ:         nonNullNamed("DeleteResult"),
				})
				s.mutationFields[tbl.deleteField] = &gqlRootOp{kind: "delete", table: tbl}
			}
		}
	}

	s.queryType = queryType
	s.registerType(queryType)
	if hasMutations {
		s.mutationType = mutationType
		s.registerType(mutationType)
	}

	// Built-in directives.
	s.directives = []*gqlDirectiveDef{
		{
			name:        "include",
			description: "Directs the executor to include this field or fragment only when the if argument is true.",
			locations:   []string{"FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"},
			args:        []*gqlInputValueDef{{name: "if", typ: nonNullNamed("Boolean")}},
		},
		{
			name:        "skip",
			description: "Directs the executor to skip this field or fragment when the if argument is true.",
			locations:   []string{"FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"},
			args:        []*gqlInputValueDef{{name: "if", typ: nonNullNamed("Boolean")}},
		},
		{
			name:        "deprecated",
			description: "Marks an element of a GraphQL schema as no longer supported.",
			locations:   []string{"FIELD_DEFINITION", "ENUM_VALUE"},
			args:        []*gqlInputValueDef{{name: "reason", typ: namedType("String"), defaultValue: strPtr(`"No longer supported"`)}},
		},
	}

	// Register introspection meta-types for complete GraphQL spec introspection.
	s.registerIntrospectionTypes()

	return s
}

func (s *gqlSchema) registerType(t *gqlTypeDef) {
	s.types[t.name] = t
	s.typeOrder = append(s.typeOrder, t.name)
}

func (s *gqlSchema) registerIntrospectionTypes() {
	addObj := func(name string, fields []*gqlFieldDef) {
		fm := make(map[string]*gqlFieldDef, len(fields))
		for _, f := range fields {
			fm[f.name] = f
		}
		s.types[name] = &gqlTypeDef{kind: gqlKindObject, name: name, fields: fields, fieldMap: fm}
	}
	addEnum := func(name string, values ...string) {
		evs := make([]*gqlEnumValueDef, len(values))
		for i, v := range values {
			evs[i] = &gqlEnumValueDef{name: v}
		}
		s.types[name] = &gqlTypeDef{kind: gqlKindEnum, name: name, enumValues: evs}
	}

	addEnum("__TypeKind", "SCALAR", "OBJECT", "INTERFACE", "UNION", "ENUM", "INPUT_OBJECT", "LIST", "NON_NULL")
	addEnum("__DirectiveLocation",
		"QUERY", "MUTATION", "SUBSCRIPTION", "FIELD", "FRAGMENT_DEFINITION",
		"FRAGMENT_SPREAD", "INLINE_FRAGMENT", "VARIABLE_DEFINITION",
		"SCHEMA", "SCALAR", "OBJECT", "FIELD_DEFINITION", "ARGUMENT_DEFINITION",
		"INTERFACE", "UNION", "ENUM", "ENUM_VALUE", "INPUT_OBJECT", "INPUT_FIELD_DEFINITION",
	)
	addObj("__Schema", []*gqlFieldDef{
		{name: "description", typ: namedType("String")},
		{name: "types", typ: nonNullListOfNonNull("__Type")},
		{name: "queryType", typ: nonNullNamed("__Type")},
		{name: "mutationType", typ: namedType("__Type")},
		{name: "subscriptionType", typ: namedType("__Type")},
		{name: "directives", typ: nonNullListOfNonNull("__Directive")},
	})
	addObj("__Type", []*gqlFieldDef{
		{name: "kind", typ: nonNullNamed("__TypeKind")},
		{name: "name", typ: namedType("String")},
		{name: "description", typ: namedType("String")},
		{name: "fields", args: []*gqlInputValueDef{{name: "includeDeprecated", typ: namedType("Boolean"), defaultValue: strPtr("false")}}, typ: listOfNonNull("__Field")},
		{name: "interfaces", typ: listOfNonNull("__Type")},
		{name: "possibleTypes", typ: listOfNonNull("__Type")},
		{name: "enumValues", args: []*gqlInputValueDef{{name: "includeDeprecated", typ: namedType("Boolean"), defaultValue: strPtr("false")}}, typ: listOfNonNull("__EnumValue")},
		{name: "inputFields", typ: listOfNonNull("__InputValue")},
		{name: "ofType", typ: namedType("__Type")},
	})
	addObj("__Field", []*gqlFieldDef{
		{name: "name", typ: nonNullNamed("String")},
		{name: "description", typ: namedType("String")},
		{name: "args", typ: nonNullListOfNonNull("__InputValue")},
		{name: "type", typ: nonNullNamed("__Type")},
		{name: "isDeprecated", typ: nonNullNamed("Boolean")},
		{name: "deprecationReason", typ: namedType("String")},
	})
	addObj("__InputValue", []*gqlFieldDef{
		{name: "name", typ: nonNullNamed("String")},
		{name: "description", typ: namedType("String")},
		{name: "type", typ: nonNullNamed("__Type")},
		{name: "defaultValue", typ: namedType("String")},
	})
	addObj("__EnumValue", []*gqlFieldDef{
		{name: "name", typ: nonNullNamed("String")},
		{name: "description", typ: namedType("String")},
		{name: "isDeprecated", typ: nonNullNamed("Boolean")},
		{name: "deprecationReason", typ: namedType("String")},
	})
	addObj("__Directive", []*gqlFieldDef{
		{name: "name", typ: nonNullNamed("String")},
		{name: "description", typ: namedType("String")},
		{name: "locations", typ: nonNullListOfNonNull("__DirectiveLocation")},
		{name: "args", typ: nonNullListOfNonNull("__InputValue")},
	})
}

// SDL renders the GraphQL Schema Definition Language representation of s.
func (s *gqlSchema) SDL() string {
	var sb strings.Builder
	for _, name := range s.typeOrder {
		t := s.types[name]
		// Built-in scalars are implicit in SDL.
		if t.kind == gqlKindScalar && (name == "Int" || name == "Float" || name == "String" || name == "Boolean" || name == "ID") {
			continue
		}
		switch t.kind {
		case gqlKindScalar:
			sb.WriteString("scalar " + t.name + "\n\n")
		case gqlKindEnum:
			sb.WriteString("enum " + t.name + " {\n")
			for _, ev := range t.enumValues {
				sb.WriteString("  " + ev.name + "\n")
			}
			sb.WriteString("}\n\n")
		case gqlKindInputObject:
			sb.WriteString("input " + t.name + " {\n")
			for _, f := range t.inputFields {
				sb.WriteString("  " + f.name + ": " + formatTypeRef(f.typ))
				if f.defaultValue != nil {
					sb.WriteString(" = " + *f.defaultValue)
				}
				sb.WriteByte('\n')
			}
			sb.WriteString("}\n\n")
		case gqlKindObject:
			sb.WriteString("type " + t.name + " {\n")
			for _, f := range t.fields {
				sb.WriteString("  " + f.name)
				if len(f.args) > 0 {
					sb.WriteByte('(')
					for i, a := range f.args {
						if i > 0 {
							sb.WriteString(", ")
						}
						sb.WriteString(a.name + ": " + formatTypeRef(a.typ))
						if a.defaultValue != nil {
							sb.WriteString(" = " + *a.defaultValue)
						}
					}
					sb.WriteByte(')')
				}
				sb.WriteString(": " + formatTypeRef(f.typ) + "\n")
			}
			sb.WriteString("}\n\n")
		}
	}
	return strings.TrimRight(sb.String(), "\n") + "\n"
}

func formatTypeRef(r *gqlTypeRef) string {
	if r == nil {
		return ""
	}
	var base string
	if r.elem != nil {
		base = "[" + formatTypeRef(r.elem) + "]"
	} else {
		base = r.name
	}
	if r.nonNull {
		return base + "!"
	}
	return base
}

func namedType(name string) *gqlTypeRef       { return &gqlTypeRef{name: name} }
func nonNullNamed(name string) *gqlTypeRef    { return &gqlTypeRef{name: name, nonNull: true} }
func listType(elem *gqlTypeRef) *gqlTypeRef   { return &gqlTypeRef{elem: elem} }
func listOfNonNull(name string) *gqlTypeRef   { return &gqlTypeRef{elem: nonNullNamed(name)} }
func nonNullListOfNonNull(name string) *gqlTypeRef {
	return &gqlTypeRef{elem: nonNullNamed(name), nonNull: true}
}

func cloneTypeRef(r *gqlTypeRef) *gqlTypeRef {
	if r == nil {
		return nil
	}
	return &gqlTypeRef{
		name:    r.name,
		elem:    cloneTypeRef(r.elem),
		nonNull: r.nonNull,
	}
}

func cloneInputVals(vals []*gqlInputValueDef) []*gqlInputValueDef {
	out := make([]*gqlInputValueDef, len(vals))
	for i, v := range vals {
		cp := *v
		cp.typ = cloneTypeRef(v.typ)
		out[i] = &cp
	}
	return out
}

func strPtr(s string) *string { return &s }

func uniqueIdent(used map[string]bool, base string) string {
	if base == "" {
		base = "_field"
	}
	if !used[base] {
		used[base] = true
		return base
	}
	for i := 2; ; i++ {
		cand := fmt.Sprintf("%s_%d", base, i)
		if !used[cand] {
			used[cand] = true
			return cand
		}
	}
}

func sanitizeGraphQLIdent(raw string) string {
	var sb strings.Builder
	for _, r := range raw {
		if r == '_' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			sb.WriteRune(r)
		} else {
			sb.WriteByte('_')
		}
	}
	s := sb.String()
	if s == "" {
		return "_item"
	}
	if s[0] >= '0' && s[0] <= '9' {
		return "_" + s
	}
	if strings.HasPrefix(s, "__") {
		return "f_" + s
	}
	return s
}

func toGraphQLTypeName(raw string) string {
	parts := splitIdentParts(raw)
	if len(parts) == 0 {
		return "Type"
	}
	var sb strings.Builder
	for _, p := range parts {
		if p == "" {
			continue
		}
		rs := []rune(p)
		rs[0] = unicode.ToUpper(rs[0])
		sb.WriteString(string(rs))
	}
	return sanitizeGraphQLIdent(sb.String())
}

func toGraphQLFieldName(raw string) string {
	return sanitizeGraphQLIdent(raw)
}

func toGraphQLEnumName(raw string) string {
	return sanitizeGraphQLIdent(raw)
}

func fkFieldBaseName(fkColumn, refTable string) string {
	col := strings.TrimSpace(fkColumn)
	switch {
	case len(col) > 3 && strings.HasSuffix(strings.ToLower(col), "_id"):
		return toGraphQLFieldName(col[:len(col)-3])
	case len(col) > 2 && strings.HasSuffix(col, "Id"):
		return toGraphQLFieldName(col[:len(col)-2])
	default:
		return toGraphQLFieldName(refTable)
	}
}

func splitIdentParts(s string) []string {
	var parts []string
	var cur strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			cur.WriteRune(r)
		} else if cur.Len() > 0 {
			parts = append(parts, cur.String())
			cur.Reset()
		}
	}
	if cur.Len() > 0 {
		parts = append(parts, cur.String())
	}
	return parts
}

func sqlTypeToGraphQLScalar(col db.ColumnInfo) string {
	t := strings.ToLower(strings.TrimSpace(col.Type))
	switch {
	case strings.Contains(t, "[]") || strings.Contains(t, "array"):
		return "JSON"
	case strings.Contains(t, "json"):
		return "JSON"
	case strings.Contains(t, "bool"):
		return "Boolean"
	case strings.HasSuffix(t, "range") || strings.Contains(t, "range("):
		return "String"
	case strings.Contains(t, "int") || strings.Contains(t, "serial"):
		return "Int"
	case strings.Contains(t, "float") || strings.Contains(t, "double") ||
		strings.Contains(t, "real") || strings.Contains(t, "decimal") ||
		strings.Contains(t, "numeric"):
		return "Float"
	default:
		return "String"
	}
}
