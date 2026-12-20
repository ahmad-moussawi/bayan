package devapi

import (
	"fmt"
	"strings"

	"bayan/internal/db"
)

// BuildOpenAPISpec generates an OpenAPI 3.1.0 document from the active schema snapshot.
func BuildOpenAPISpec(info EndpointInfo, snap *SchemaSnapshot) map[string]any {
	title := fmt.Sprintf("Bayan Dev API — %s", snap.Database)
	if snap.Schema != "" {
		title = fmt.Sprintf("Bayan Dev API — %s.%s", snap.Database, snap.Schema)
	}

	schemas := make(map[string]any, len(snap.Tables)*2)
	paths := make(map[string]any, len(snap.Tables)*2+2)

	paths["/health"] = map[string]any{
		"get": map[string]any{
			"tags":        []string{"System"},
			"summary":     "Health check",
			"operationId": "healthCheck",
			"responses": map[string]any{
				"200": map[string]any{"description": "Server is healthy"},
			},
		},
	}

	paths["/rest"] = map[string]any{
		"get": map[string]any{
			"tags":        []string{"System"},
			"summary":     "List exposed tables and views",
			"operationId": "listTables",
			"responses": map[string]any{
				"200": map[string]any{"description": "List of exposed tables and views"},
			},
		},
	}

	usedNames := make(map[string]bool, len(snap.Tables)*3)
	for _, tbl := range snap.Tables {
		usedNames[tbl.Name] = true
	}
	uniqueSchemaName := func(base string) string {
		if !usedNames[base] {
			usedNames[base] = true
			return base
		}
		for i := 2; ; i++ {
			cand := fmt.Sprintf("%s_%d", base, i)
			if !usedNames[cand] {
				usedNames[cand] = true
				return cand
			}
		}
	}

	for _, tbl := range snap.Tables {
		rowSchemaName := tbl.Name
		inputSchemaName := uniqueSchemaName(tbl.Name + "_input")
		patchSchemaName := uniqueSchemaName(tbl.Name + "_patch")
		rowRef := "#/components/schemas/" + escapeJSONPointer(rowSchemaName)
		inputRef := "#/components/schemas/" + escapeJSONPointer(inputSchemaName)
		patchRef := "#/components/schemas/" + escapeJSONPointer(patchSchemaName)

		rowProps := make(map[string]any, len(tbl.Columns))
		inputProps := make(map[string]any, len(tbl.Columns))
		requiredFields := make([]string, 0)

		for _, col := range tbl.Columns {
			prop := sqlTypeToJSONSchema(col)
			rowProps[col.Name] = prop
			inputProps[col.Name] = prop
			if !col.Nullable && col.Default == nil && !col.AutoIncrement {
				requiredFields = append(requiredFields, col.Name)
			}
		}

		schemas[rowSchemaName] = map[string]any{
			"type":       "object",
			"properties": rowProps,
		}
		inputSchema := map[string]any{
			"type":       "object",
			"properties": inputProps,
		}
		if len(requiredFields) > 0 {
			inputSchema["required"] = requiredFields
		}
		schemas[inputSchemaName] = inputSchema
		schemas[patchSchemaName] = map[string]any{
			"type":       "object",
			"properties": inputProps,
		}

		collectionPath := tbl.RowPath()
		listParams := []map[string]any{
			{"name": "page", "in": "query", "schema": map[string]any{"type": "integer", "default": 1}},
			{"name": "limit", "in": "query", "schema": map[string]any{"type": "integer", "default": defaultListLimit, "maximum": maxListLimit}},
			{"name": "sort", "in": "query", "description": "Column name (prefix with - for descending)", "schema": map[string]any{"type": "string"}},
			{"name": "dir", "in": "query", "schema": map[string]any{"type": "string", "enum": []string{"asc", "desc"}}},
			{"name": "order", "in": "query", "description": "Alias for sort/dir (e.g. created_at.desc)", "schema": map[string]any{"type": "string"}},
			{"name": "fields", "in": "query", "description": "Comma-separated column list", "schema": map[string]any{"type": "string"}},
		}
		for _, col := range tbl.Columns {
			listParams = append(listParams, map[string]any{
				"name":        col.Name,
				"in":          "query",
				"description": "Filter by " + col.Name + " (supports eq., neq., gt., gte., lt., lte., like., contains., in., is.null, is.not_null, or filter[col][op]=val)",
				"schema":      map[string]any{"type": "string"},
			})
		}

		collectionOps := map[string]any{
			"get": map[string]any{
				"tags":        []string{tbl.Name},
				"summary":     "List rows from " + tbl.Name,
				"operationId": "list_" + tbl.Name,
				"parameters":  listParams,
				"responses": map[string]any{
					"200": map[string]any{
						"description": "Paginated rows",
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": map[string]any{
									"type": "object",
									"properties": map[string]any{
										"data": map[string]any{
											"type":  "array",
											"items": map[string]any{"$ref": rowRef},
										},
										"meta": map[string]any{"type": "object"},
									},
								},
							},
						},
					},
				},
			},
		}

		if tbl.Writable {
			collectionOps["post"] = map[string]any{
				"tags":        []string{tbl.Name},
				"summary":     "Insert row into " + tbl.Name,
				"operationId": "create_" + tbl.Name,
				"requestBody": map[string]any{
					"required": true,
					"content": map[string]any{
						"application/json": map[string]any{
							"schema": map[string]any{"$ref": inputRef},
						},
					},
				},
				"responses": map[string]any{
					"201": map[string]any{
						"description": "Created row",
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": map[string]any{
									"type": "object",
									"properties": map[string]any{
										"data": map[string]any{"$ref": rowRef},
									},
								},
							},
						},
					},
				},
			}
		}
		paths[collectionPath] = collectionOps

		if len(tbl.PrimaryKey) > 0 {
			itemPath := collectionPath + "/{id}"
			idDesc := "Primary key value (" + strings.Join(tbl.PrimaryKey, ", ") + ")"
			if len(tbl.PrimaryKey) > 1 {
				idDesc = "Comma-separated composite primary key (" + strings.Join(tbl.PrimaryKey, ",") + ")"
			}
			idParam := map[string]any{
				"name":        "id",
				"in":          "path",
				"required":    true,
				"description": idDesc,
				"schema":      map[string]any{"type": "string"},
			}

			itemOps := map[string]any{
				"get": map[string]any{
					"tags":        []string{tbl.Name},
					"summary":     "Get row from " + tbl.Name + " by primary key",
					"operationId": "get_" + tbl.Name,
					"parameters": []map[string]any{
						idParam,
						{"name": "fields", "in": "query", "schema": map[string]any{"type": "string"}},
					},
					"responses": map[string]any{
						"200": map[string]any{
							"description": "Single row",
							"content": map[string]any{
								"application/json": map[string]any{
									"schema": map[string]any{
										"type": "object",
										"properties": map[string]any{
											"data": map[string]any{"$ref": rowRef},
										},
									},
								},
							},
						},
						"404": map[string]any{"description": "Record not found"},
					},
				},
			}

			if tbl.Writable {
				updateOp := map[string]any{
					"tags":        []string{tbl.Name},
					"summary":     "Update row in " + tbl.Name,
					"operationId": "update_" + tbl.Name,
					"parameters":  []map[string]any{idParam},
					"requestBody": map[string]any{
						"required": true,
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": map[string]any{"$ref": patchRef},
							},
						},
					},
					"responses": map[string]any{
						"200": map[string]any{
							"description": "Updated row",
							"content": map[string]any{
								"application/json": map[string]any{
									"schema": map[string]any{
										"type": "object",
										"properties": map[string]any{
											"data":         map[string]any{"$ref": rowRef},
											"rowsAffected": map[string]any{"type": "integer"},
										},
									},
								},
							},
						},
						"404": map[string]any{"description": "Record not found"},
					},
				}
				itemOps["patch"] = updateOp
				itemOps["put"] = map[string]any{
					"tags":        []string{tbl.Name},
					"summary":     "Update row in " + tbl.Name,
					"operationId": "replace_" + tbl.Name,
					"parameters":  []map[string]any{idParam},
					"requestBody": map[string]any{
						"required": true,
						"content": map[string]any{
							"application/json": map[string]any{
								"schema": map[string]any{"$ref": patchRef},
							},
						},
					},
					"responses": updateOp["responses"],
				}
				itemOps["delete"] = map[string]any{
					"tags":        []string{tbl.Name},
					"summary":     "Delete row from " + tbl.Name,
					"operationId": "delete_" + tbl.Name,
					"parameters":  []map[string]any{idParam},
					"responses": map[string]any{
						"200": map[string]any{"description": "Row deleted"},
						"404": map[string]any{"description": "Record not found"},
					},
				}
			}
			paths[itemPath] = itemOps
		}
	}

	components := map[string]any{
		"schemas": schemas,
	}
	spec := map[string]any{
		"openapi": "3.1.0",
		"info": map[string]any{
			"title":       title,
			"version":     "1.0.0",
			"description": fmt.Sprintf("Auto-generated REST API for %s (%s). Read-only: %t.", snap.Database, snap.Engine, info.ReadOnly),
		},
		"paths":      paths,
		"components": components,
	}
	if info.BaseURL != "" {
		spec["servers"] = []map[string]any{
			{"url": info.BaseURL},
		}
	}
	if info.HasAPIKey {
		components["securitySchemes"] = map[string]any{
			"bearerAuth": map[string]any{
				"type":   "http",
				"scheme": "bearer",
			},
			"apiKeyAuth": map[string]any{
				"type": "apiKey",
				"in":   "header",
				"name": "X-API-Key",
			},
		}
		spec["security"] = []map[string]any{
			{"bearerAuth": []string{}},
			{"apiKeyAuth": []string{}},
		}
	}
	return spec
}

func escapeJSONPointer(token string) string {
	r := strings.NewReplacer("~", "~0", "/", "~1")
	return r.Replace(token)
}

func sqlTypeToJSONSchema(col db.ColumnInfo) map[string]any {
	t := strings.ToLower(strings.TrimSpace(col.Type))
	jsonType := "string"
	format := ""

	switch {
	case strings.HasSuffix(t, "[]") || strings.HasPrefix(t, "array"):
		jsonType = "array"
	case strings.Contains(t, "range"):
		jsonType = "string"
	case strings.Contains(t, "tinyint(1)") || t == "bool" || t == "boolean":
		jsonType = "boolean"
	case strings.Contains(t, "int") || strings.Contains(t, "serial"):
		jsonType = "integer"
	case strings.Contains(t, "decimal") || strings.Contains(t, "numeric") ||
		strings.Contains(t, "float") || strings.Contains(t, "double") || strings.Contains(t, "real"):
		jsonType = "number"
	case strings.Contains(t, "json"):
		jsonType = "object"
	case strings.Contains(t, "uuid"):
		jsonType = "string"
		format = "uuid"
	case t == "date":
		jsonType = "string"
		format = "date"
	case strings.Contains(t, "timestamp") || strings.Contains(t, "datetime"):
		jsonType = "string"
		format = "date-time"
	}

	schema := make(map[string]any, 3)
	if col.Nullable {
		schema["type"] = []string{jsonType, "null"}
	} else {
		schema["type"] = jsonType
	}
	if format != "" {
		schema["format"] = format
	}
	if col.Comment != "" {
		schema["description"] = col.Comment
	}
	return schema
}
