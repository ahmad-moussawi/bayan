package devapi

import (
	"context"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"time"

	"bayan/internal/db"
)

// ReverseForeignKey records an incoming foreign key reference from another table.
// Retained on TableResource so GraphQL relationship generation can build on SchemaSnapshot.
type ReverseForeignKey struct {
	FromTable        string
	FromColumn       string
	ReferencedColumn string
	ConstraintName   string
}

// TableResource holds introspected schema metadata and REST/GraphQL routing info for one object.
type TableResource struct {
	*db.TableSchema
	Type               string
	PrimaryKey         []string
	ColumnMap          map[string]db.ColumnInfo
	Writable           bool
	ReverseForeignKeys []ReverseForeignKey
}

// RowPath returns the URL path for this resource under /rest.
func (r *TableResource) RowPath() string {
	return "/rest/" + url.PathEscape(r.Name)
}

// Summary returns the public metadata summary for EndpointInfo and discovery responses.
func (r *TableResource) Summary() TableSummary {
	pk := make([]string, len(r.PrimaryKey))
	copy(pk, r.PrimaryKey)
	return TableSummary{
		Name:            r.Name,
		Schema:          r.Schema,
		Type:            r.Type,
		PrimaryKey:      pk,
		Writable:        r.Writable,
		Active:          true,
		RowPath:         r.RowPath(),
		ColumnCount:     len(r.Columns),
		ForeignKeyCount: len(r.ForeignKeys),
	}
}

// SchemaSnapshot is an immutable point-in-time view of all exposed objects in a database.
type SchemaSnapshot struct {
	Database    string
	Schema      string
	Engine      string
	Tables      []*TableResource
	ByName      map[string]*TableResource
	RefreshedAt time.Time
}

// Summaries returns TableSummary entries in deterministic alphabetical order.
func (s *SchemaSnapshot) Summaries() []TableSummary {
	out := make([]TableSummary, len(s.Tables))
	for i, tbl := range s.Tables {
		out[i] = tbl.Summary()
	}
	return out
}

// BuildFilteredSnapshot creates a new immutable SchemaSnapshot containing only active tables
// from full, applying globalReadOnly and per-table readOnlyTables overrides, and recomputing
// ReverseForeignKeys strictly across active tables.
func BuildFilteredSnapshot(full *SchemaSnapshot, disabledTables, readOnlyTables map[string]bool, globalReadOnly bool) *SchemaSnapshot {
	if full == nil {
		return nil
	}
	tables := make([]*TableResource, 0, len(full.Tables))
	byName := make(map[string]*TableResource, len(full.Tables))
	for _, src := range full.Tables {
		if disabledTables[src.Name] {
			continue
		}
		pk := make([]string, len(src.PrimaryKey))
		copy(pk, src.PrimaryKey)
		clone := &TableResource{
			TableSchema: src.TableSchema,
			Type:        src.Type,
			PrimaryKey:  pk,
			ColumnMap:   src.ColumnMap,
			Writable:    !globalReadOnly && src.Type == "table" && !readOnlyTables[src.Name],
		}
		tables = append(tables, clone)
		byName[clone.Name] = clone
	}
	// Recompute reverse foreign keys strictly among active tables.
	for _, src := range tables {
		for _, fk := range src.ForeignKeys {
			refQualifier, refTable := db.SplitQualifiedTable(fk.ReferencedTable, full.Database)
			target, ok := byName[refTable]
			if !ok {
				continue
			}
			if target.Schema != "" && refQualifier != "" &&
				!strings.EqualFold(refQualifier, full.Database) && !strings.EqualFold(refQualifier, target.Schema) {
				continue
			}
			target.ReverseForeignKeys = append(target.ReverseForeignKeys, ReverseForeignKey{
				FromTable:        src.Name,
				FromColumn:       fk.Column,
				ReferencedColumn: fk.ReferencedColumn,
				ConstraintName:   fk.Name,
			})
		}
	}
	return &SchemaSnapshot{
		Database:    full.Database,
		Schema:      full.Schema,
		Engine:      full.Engine,
		Tables:      tables,
		ByName:      byName,
		RefreshedAt: full.RefreshedAt,
	}
}

// AllTableSummaries returns summaries for every table/view in full, annotated with active and read-only override state.
func AllTableSummaries(full *SchemaSnapshot, disabledTables, readOnlyTables map[string]bool, globalReadOnly bool) []TableSummary {
	if full == nil {
		return []TableSummary{}
	}
	out := make([]TableSummary, len(full.Tables))
	for i, tbl := range full.Tables {
		sum := tbl.Summary()
		sum.Active = !disabledTables[tbl.Name]
		sum.ReadOnlyOverride = readOnlyTables[tbl.Name]
		sum.Writable = sum.Active && !globalReadOnly && tbl.Type == "table" && !sum.ReadOnlyOverride
		out[i] = sum
	}
	return out
}

// Introspect discovers tables, views, and materialized views for a database/schema.
func Introspect(ctx context.Context, conn db.Conn, database, schema string, allowlist []string, readOnly bool) (*SchemaSnapshot, error) {
	if conn == nil {
		return nil, fmt.Errorf("%w: database connection is nil", ErrInvalidConfig)
	}
	caps := conn.Capabilities()

	dbName := strings.TrimSpace(database)
	if dbName == "" && caps.Engine == db.EngineSQLite {
		dbName = "main"
	}
	if dbName == "" {
		return nil, fmt.Errorf("%w: database name is required", ErrInvalidConfig)
	}

	objs, err := conn.ListObjects(ctx, dbName)
	if err != nil {
		return nil, fmt.Errorf("introspect objects for %q: %w", dbName, err)
	}

	targetSchema := strings.TrimSpace(schema)
	systemSchemas := make(map[string]bool, len(objs.Schemas))
	if caps.SupportsSchemas {
		for _, sch := range objs.Schemas {
			if sch.IsSystem {
				systemSchemas[sch.Name] = true
			}
		}
		if targetSchema == "" {
			hasPublic := false
			firstNonSystem := ""
			for _, sch := range objs.Schemas {
				if sch.IsSystem {
					continue
				}
				if firstNonSystem == "" {
					firstNonSystem = sch.Name
				}
				if sch.Name == "public" {
					hasPublic = true
					break
				}
			}
			if hasPublic {
				targetSchema = "public"
			} else {
				targetSchema = firstNonSystem
			}
		}
	}

	var allowSet map[string]bool
	var normalizedAllow []string
	if len(allowlist) > 0 {
		allowSet = make(map[string]bool, len(allowlist))
		for _, raw := range allowlist {
			name := strings.TrimSpace(raw)
			if name == "" || allowSet[name] {
				continue
			}
			allowSet[name] = true
			normalizedAllow = append(normalizedAllow, name)
		}
	}

	selected := make([]db.ObjectSummary, 0, len(objs.Objects))
	foundAllowed := make(map[string]bool, len(allowSet))
	for _, obj := range objs.Objects {
		if obj.Type != "table" && obj.Type != "view" && obj.Type != "materialized_view" {
			continue
		}
		if caps.SupportsSchemas {
			if targetSchema != "" {
				if obj.Schema != targetSchema {
					continue
				}
			} else if systemSchemas[obj.Schema] {
				continue
			}
		}
		if allowSet != nil {
			if !allowSet[obj.Name] {
				continue
			}
			foundAllowed[obj.Name] = true
		}
		selected = append(selected, obj)
	}

	for _, name := range normalizedAllow {
		if !foundAllowed[name] {
			if targetSchema != "" {
				return nil, fmt.Errorf("%w: table or view %q not found in %s.%s", ErrInvalidConfig, name, dbName, targetSchema)
			}
			return nil, fmt.Errorf("%w: table or view %q not found in %q", ErrInvalidConfig, name, dbName)
		}
	}

	sort.Slice(selected, func(i, j int) bool {
		return selected[i].Name < selected[j].Name
	})

	tables := make([]*TableResource, 0, len(selected))
	byName := make(map[string]*TableResource, len(selected))
	for _, obj := range selected {
		objCtx := db.WithSchema(ctx, obj.Schema)
		ts, err := conn.GetTableSchema(objCtx, dbName, obj.Name)
		if err != nil {
			return nil, fmt.Errorf("introspect table %q: %w", obj.Name, err)
		}
		colMap := make(map[string]db.ColumnInfo, len(ts.Columns))
		for _, col := range ts.Columns {
			colMap[col.Name] = col
		}
		res := &TableResource{
			TableSchema: ts,
			Type:        obj.Type,
			PrimaryKey:  extractPrimaryKey(ts),
			ColumnMap:   colMap,
			Writable:    !readOnly && obj.Type == "table",
		}
		tables = append(tables, res)
		byName[res.Name] = res
	}

	// Populate reverse foreign keys for GraphQL relationship discovery and metadata.
	for _, src := range tables {
		for _, fk := range src.ForeignKeys {
			refQualifier, refTable := db.SplitQualifiedTable(fk.ReferencedTable, dbName)
			target, ok := byName[refTable]
			if !ok {
				continue
			}
			// Guard against attributing a cross-schema FK to a same-named table in another schema.
			if caps.SupportsSchemas && target.Schema != "" && refQualifier != "" &&
				!strings.EqualFold(refQualifier, dbName) && !strings.EqualFold(refQualifier, target.Schema) {
				continue
			}
			target.ReverseForeignKeys = append(target.ReverseForeignKeys, ReverseForeignKey{
				FromTable:        src.Name,
				FromColumn:       fk.Column,
				ReferencedColumn: fk.ReferencedColumn,
				ConstraintName:   fk.Name,
			})
		}
	}

	return &SchemaSnapshot{
		Database:    dbName,
		Schema:      targetSchema,
		Engine:      caps.Engine,
		Tables:      tables,
		ByName:      byName,
		RefreshedAt: time.Now().UTC(),
	}, nil
}

func extractPrimaryKey(ts *db.TableSchema) []string {
	if ts == nil {
		return []string{}
	}
	for _, idx := range ts.Indexes {
		if idx.Primary && len(idx.Columns) > 0 {
			out := make([]string, len(idx.Columns))
			copy(out, idx.Columns)
			return out
		}
	}
	pk := make([]string, 0)
	for _, col := range ts.Columns {
		if strings.EqualFold(col.Key, "PRI") {
			pk = append(pk, col.Name)
		}
	}
	return pk
}
