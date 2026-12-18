package sqlite

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"bayan/internal/db"
)

var (
	reNumericCountPrefix  = regexp.MustCompile(`^\d+`)
	reSQLiteWithoutRowID  = regexp.MustCompile(`(?i)\bWITHOUT\s+ROWID\b`)
	reSQLiteStrict        = regexp.MustCompile(`(?i)\bSTRICT\b`)
	reSQLiteAutoIncrement = regexp.MustCompile(`(?i)\bAUTOINCREMENT\b`)
)

func extractTableOptionsSuffix(rawDDL string) string {
	depth := 0
	lastClose := -1
	n := len(rawDDL)
	for i := 0; i < n; {
		if rawDDL[i] == '-' && i+1 < n && rawDDL[i+1] == '-' {
			i += 2
			for i < n && rawDDL[i] != '\n' {
				i++
			}
			continue
		}
		if rawDDL[i] == '/' && i+1 < n && rawDDL[i+1] == '*' {
			end := strings.Index(rawDDL[i+2:], "*/")
			if end < 0 {
				break
			}
			i = i + 2 + end + 2
			continue
		}
		if next, skipped := skipQuotedToken(rawDDL, i); skipped {
			i = next
			continue
		}
		switch rawDDL[i] {
		case '(':
			depth++
		case ')':
			if depth == 1 {
				lastClose = i
			}
			if depth > 0 {
				depth--
			}
		}
		i++
	}
	if lastClose < 0 || lastClose+1 >= n {
		return ""
	}
	return stripSQLiteQuotesAndComments(rawDDL[lastClose+1:])
}

func detectTableEngine(rawDDL string) string {
	suffix := extractTableOptionsSuffix(rawDDL)
	hasWithoutRowID := reSQLiteWithoutRowID.MatchString(suffix)
	hasStrict := reSQLiteStrict.MatchString(suffix)
	switch {
	case hasWithoutRowID && hasStrict:
		return "WITHOUT ROWID, STRICT"
	case hasWithoutRowID:
		return "WITHOUT ROWID"
	case hasStrict:
		return "STRICT"
	default:
		return "SQLite"
	}
}

func sqliteMasterTable(dbName string) string {
	return QuoteIdentifier(dbName) + ".sqlite_master"
}

func resolveDBName(database string) (string, error) {
	trimmed := strings.TrimSpace(database)
	if trimmed == "" {
		return defaultDatabaseName, nil
	}
	return validateIdentifier(trimmed)
}

func qualifiedRelation(dbName, tblName string) string {
	if dbName == "" {
		return QuoteIdentifier(tblName)
	}
	return QuoteIdentifier(dbName) + "." + QuoteIdentifier(tblName)
}

func (c *Conn) ListDatabases(ctx context.Context) ([]db.DatabaseInfo, error) {
	rows, err := c.db.QueryContext(ctx, "PRAGMA database_list")
	if err != nil {
		return nil, fmt.Errorf("sqlite: list databases: %w", err)
	}

	type rawDB struct {
		name string
		file string
	}
	var raw []rawDB
	for rows.Next() {
		var seq int
		var name, file string
		if scanErr := rows.Scan(&seq, &name, &file); scanErr != nil {
			rows.Close()
			return nil, fmt.Errorf("sqlite: scan database_list: %w", scanErr)
		}
		if strings.EqualFold(name, "temp") {
			continue
		}
		raw = append(raw, rawDB{name: name, file: file})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("sqlite: list databases: %w", err)
	}
	rows.Close()

	var encoding string
	_ = c.db.QueryRowContext(ctx, "PRAGMA encoding").Scan(&encoding)

	out := make([]db.DatabaseInfo, 0, len(raw))
	for _, r := range raw {
		var size int64
		if r.file != "" {
			if info, statErr := os.Stat(r.file); statErr == nil {
				size = info.Size()
			}
		}
		if size == 0 {
			var pageCount, pageSize int64
			if c.db.QueryRowContext(ctx, fmt.Sprintf("PRAGMA %s.page_count", QuoteIdentifier(r.name))).Scan(&pageCount) == nil &&
				c.db.QueryRowContext(ctx, fmt.Sprintf("PRAGMA %s.page_size", QuoteIdentifier(r.name))).Scan(&pageSize) == nil {
				size = pageCount * pageSize
			}
		}
		out = append(out, db.DatabaseInfo{
			Name:    r.name,
			Charset: encoding,
			Size:    size,
		})
	}
	return out, nil
}

func (c *Conn) ListCharsets(_ context.Context) ([]db.CharsetInfo, error) {
	return []db.CharsetInfo{
		{Charset: "UTF-8", DefaultCollation: "BINARY", Description: "UTF-8 Unicode", Collations: []string{"BINARY", "NOCASE", "RTRIM"}},
		{Charset: "UTF-16le", DefaultCollation: "BINARY", Description: "UTF-16 Little Endian", Collations: []string{"BINARY", "NOCASE", "RTRIM"}},
		{Charset: "UTF-16be", DefaultCollation: "BINARY", Description: "UTF-16 Big Endian", Collations: []string{"BINARY", "NOCASE", "RTRIM"}},
	}, nil
}

func (c *Conn) CreateDatabase(_ context.Context, _ db.CreateDatabaseRequest) (*db.DDLResult, error) {
	return nil, fmt.Errorf("%w: SQLite is file-based; create or open a database file from the connection dialog", db.ErrInvalidInput)
}

func (c *Conn) DropDatabase(_ context.Context, _ string, _ bool) (*db.DDLResult, error) {
	return nil, fmt.Errorf("%w: SQLite does not support DROP DATABASE", db.ErrInvalidInput)
}

func (c *Conn) ListObjects(ctx context.Context, database string) (*db.DatabaseObjects, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return nil, err
	}

	masterQ := fmt.Sprintf(
		`SELECT name, type, COALESCE(sql, '') FROM %s.sqlite_master
		 WHERE type IN ('table', 'view')
		   AND name NOT LIKE 'sqlite_%%'
		 ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`,
		QuoteIdentifier(dbName),
	)
	rows, err := c.db.QueryContext(ctx, masterQ)
	if err != nil {
		return nil, fmt.Errorf("sqlite: list objects in %s: %w", dbName, err)
	}

	type rawObj struct {
		name string
		typ  string
		sql  string
	}
	var raw []rawObj
	for rows.Next() {
		var o rawObj
		if scanErr := rows.Scan(&o.name, &o.typ, &o.sql); scanErr != nil {
			rows.Close()
			return nil, fmt.Errorf("sqlite: scan object: %w", scanErr)
		}
		raw = append(raw, o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("sqlite: list objects: %w", err)
	}
	rows.Close()

	statCounts := c.loadStat1Counts(ctx, dbName)
	dbstatSizes := c.loadDBStatSizes(ctx)
	seqValues := c.loadSQLiteSequences(ctx, dbName)

	out := &db.DatabaseObjects{
		Database: dbName,
		Objects:  make([]db.ObjectSummary, 0, len(raw)),
		Columns:  make(map[string][]string, len(raw)),
	}

	for _, o := range raw {
		colRows, cErr := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.table_xinfo(%s)", QuoteIdentifier(dbName), quoteStringLiteral(o.name)))
		if cErr == nil {
			var cols []string
			for colRows.Next() {
				var cid, notnull, pk, hidden int
				var cname, ctype string
				var dflt sql.NullString
				if colRows.Scan(&cid, &cname, &ctype, &notnull, &dflt, &pk, &hidden) == nil {
					if hidden != 1 {
						cols = append(cols, cname)
					}
				}
			}
			colRows.Close()
			if len(cols) > 0 {
				out.Columns[o.name] = cols
			}
		}

		if o.typ == "view" {
			out.Objects = append(out.Objects, db.ObjectSummary{
				Name: o.name,
				Type: "view",
			})
			continue
		}

		rowCount, hasEstimate := statCounts[o.name]
		if !hasEstimate {
			var exact int64
			cntQ := fmt.Sprintf("SELECT COUNT(*) FROM %s", qualifiedRelation(dbName, o.name))
			if c.db.QueryRowContext(ctx, cntQ).Scan(&exact) == nil {
				rowCount = exact
			}
		}

		totalSize := dbstatSizes[o.name]
		eng := detectTableEngine(o.sql)

		var autoInc *int64
		if seq, ok := seqValues[o.name]; ok {
			nextVal := seq + 1
			autoInc = &nextVal
		}

		out.Objects = append(out.Objects, db.ObjectSummary{
			Name:          o.name,
			Type:          "table",
			Engine:        eng,
			Rows:          rowCount,
			DataLength:    totalSize,
			TotalSize:     totalSize,
			AutoIncrement: autoInc,
		})
	}

	return out, nil
}

func (c *Conn) loadStat1Counts(ctx context.Context, dbName string) map[string]int64 {
	counts := make(map[string]int64)
	q := fmt.Sprintf(`SELECT tbl, stat FROM %s.sqlite_stat1 WHERE tbl IS NOT NULL AND stat IS NOT NULL`, QuoteIdentifier(dbName))
	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return counts
	}
	defer rows.Close()
	for rows.Next() {
		var tbl, stat string
		if rows.Scan(&tbl, &stat) == nil {
			if _, exists := counts[tbl]; exists {
				continue
			}
			if m := reNumericCountPrefix.FindString(strings.TrimSpace(stat)); m != "" {
				if n, pErr := strconv.ParseInt(m, 10, 64); pErr == nil {
					counts[tbl] = n
				}
			}
		}
	}
	return counts
}

func (c *Conn) loadDBStatSizes(ctx context.Context) map[string]int64 {
	sizes := make(map[string]int64)
	rows, err := c.db.QueryContext(ctx, `SELECT name, SUM(pgsize) FROM dbstat GROUP BY name`)
	if err != nil {
		return sizes
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var sz int64
		if rows.Scan(&name, &sz) == nil {
			sizes[name] = sz
		}
	}
	return sizes
}

func (c *Conn) loadSQLiteSequences(ctx context.Context, dbName string) map[string]int64 {
	seqs := make(map[string]int64)
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf(`SELECT name, seq FROM %s.sqlite_sequence`, QuoteIdentifier(dbName)))
	if err != nil {
		return seqs
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var seq int64
		if rows.Scan(&name, &seq) == nil {
			seqs[name] = seq
		}
	}
	return seqs
}

func (c *Conn) GetTableSchema(ctx context.Context, database, table string) (*db.TableSchema, error) {
	dbName, err := resolveDBName(database)
	if err != nil {
		return nil, err
	}
	tblName, err := validateIdentifier(table)
	if err != nil {
		return nil, err
	}

	var objType, rawSQL string
	err = c.db.QueryRowContext(
		ctx,
		fmt.Sprintf(`SELECT type, COALESCE(sql, '') FROM %s.sqlite_master WHERE name = ? AND type IN ('table', 'view')`, QuoteIdentifier(dbName)),
		tblName,
	).Scan(&objType, &rawSQL)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, fmt.Errorf("%w: table %s.%s not found", db.ErrInvalidInput, dbName, tblName)
		}
		return nil, fmt.Errorf("sqlite: lookup relation %s.%s: %w", dbName, tblName, err)
	}

	hasAutoIncKeyword := reSQLiteAutoIncrement.MatchString(stripSQLiteQuotesAndComments(rawSQL))
	engineLabel := detectTableEngine(rawSQL)
	if objType == "view" {
		engineLabel = "VIEW"
	}

	schema := &db.TableSchema{
		Database:    dbName,
		Name:        tblName,
		Engine:      engineLabel,
		Columns:     []db.ColumnInfo{},
		Indexes:     []db.IndexInfo{},
		ForeignKeys: []db.ForeignKeyInfo{},
	}

	xinfoRows, err := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.table_xinfo(%s)", QuoteIdentifier(dbName), quoteStringLiteral(tblName)))
	if err != nil {
		return nil, fmt.Errorf("sqlite: inspect columns %s.%s: %w", dbName, tblName, err)
	}

	type pkColOrder struct {
		name string
		pos  int
	}
	var pkCols []pkColOrder

	for xinfoRows.Next() {
		var cid, notnull, pk, hidden int
		var cname, ctype string
		var dflt sql.NullString
		if scanErr := xinfoRows.Scan(&cid, &cname, &ctype, &notnull, &dflt, &pk, &hidden); scanErr != nil {
			xinfoRows.Close()
			return nil, fmt.Errorf("sqlite: scan column info: %w", scanErr)
		}
		if hidden == 1 {
			continue
		}
		col := db.ColumnInfo{
			Name:     cname,
			Type:     ctype,
			Nullable: notnull == 0 && pk == 0,
		}
		if strings.TrimSpace(col.Type) == "" {
			col.Type = "ANY"
		}
		if dflt.Valid {
			val := dflt.String
			col.Default = &val
		}
		if pk > 0 {
			col.Key = "PRI"
			pkCols = append(pkCols, pkColOrder{name: cname, pos: pk})
			if hasAutoIncKeyword && pk == 1 && strings.EqualFold(strings.TrimSpace(ctype), "INTEGER") {
				col.AutoIncrement = true
				col.Extra = "auto_increment"
			}
		}
		if hidden == 2 {
			col.Extra = "VIRTUAL GENERATED"
		} else if hidden == 3 {
			col.Extra = "STORED GENERATED"
		}
		schema.Columns = append(schema.Columns, col)
	}
	if err := xinfoRows.Err(); err != nil {
		xinfoRows.Close()
		return nil, fmt.Errorf("sqlite: inspect columns: %w", err)
	}
	xinfoRows.Close()

	sort.Slice(pkCols, func(i, j int) bool { return pkCols[i].pos < pkCols[j].pos })
	if len(pkCols) > 0 {
		pkNames := make([]string, len(pkCols))
		for i, p := range pkCols {
			pkNames[i] = p.name
		}
		schema.Indexes = append(schema.Indexes, db.IndexInfo{
			Name:    "PRIMARY",
			Columns: pkNames,
			Unique:  true,
			Primary: true,
			Type:    "BTREE",
		})
	}

	idxRows, err := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.index_list(%s)", QuoteIdentifier(dbName), quoteStringLiteral(tblName)))
	if err == nil {
		type rawIdx struct {
			name   string
			unique bool
			origin string
		}
		var idxList []rawIdx
		for idxRows.Next() {
			var seq, unique, partial int
			var name, origin string
			if idxRows.Scan(&seq, &name, &unique, &origin, &partial) == nil {
				if origin == "pk" {
					continue
				}
				idxList = append(idxList, rawIdx{name: name, unique: unique == 1, origin: origin})
			}
		}
		idxRows.Close()
		for _, idx := range idxList {
			cols := c.fetchIndexColumns(ctx, dbName, idx.name)
			if len(cols) > 0 {
				schema.Indexes = append(schema.Indexes, db.IndexInfo{
					Name:    idx.name,
					Columns: cols,
					Unique:  idx.unique,
					Primary: false,
					Type:    "BTREE",
				})
			}
		}
	}

	fkRows, err := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.foreign_key_list(%s)", QuoteIdentifier(dbName), quoteStringLiteral(tblName)))
	if err == nil {
		type rawFK struct {
			id       int
			seq      int
			refTable string
			fromCol  string
			toCol    string
			onUpdate string
			onDelete string
		}
		var rawFKs []rawFK
		for fkRows.Next() {
			var id, seq int
			var refTable, fromCol, toCol, onUpdate, onDelete, match string
			if fkRows.Scan(&id, &seq, &refTable, &fromCol, &toCol, &onUpdate, &onDelete, &match) == nil {
				rawFKs = append(rawFKs, rawFK{
					id:       id,
					seq:      seq,
					refTable: refTable,
					fromCol:  fromCol,
					toCol:    toCol,
					onUpdate: onUpdate,
					onDelete: onDelete,
				})
			}
		}
		fkRows.Close()
		for _, fk := range rawFKs {
			toCol := fk.toCol
			if toCol == "" {
				toCol = c.lookupPKColumnByPos(ctx, dbName, fk.refTable, fk.seq+1)
			}
			fkName := fmt.Sprintf("fk_%s_%d_%d", tblName, fk.id, fk.seq)
			schema.ForeignKeys = append(schema.ForeignKeys, db.ForeignKeyInfo{
				Name:             fkName,
				Column:           fk.fromCol,
				ReferencedTable:  fk.refTable,
				ReferencedColumn: toCol,
				OnUpdate:         fk.onUpdate,
				OnDelete:         fk.onDelete,
			})
		}
	}

	return schema, nil
}

func (c *Conn) fetchIndexColumns(ctx context.Context, dbName, idxName string) []string {
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.index_xinfo(%s)", QuoteIdentifier(dbName), quoteStringLiteral(idxName)))
	if err != nil {
		return nil
	}
	defer rows.Close()
	var cols []string
	for rows.Next() {
		var seqno, cid, desc, key int
		var colName sql.NullString
		var coll string
		if rows.Scan(&seqno, &cid, &colName, &desc, &coll, &key) == nil {
			if key == 1 && colName.Valid && colName.String != "" {
				cols = append(cols, colName.String)
			}
		}
	}
	return cols
}

func (c *Conn) lookupPKColumnByPos(ctx context.Context, dbName, refTable string, pos int) string {
	if pos < 1 {
		pos = 1
	}
	rows, err := c.db.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.table_info(%s)", QuoteIdentifier(dbName), quoteStringLiteral(refTable)))
	if err != nil {
		return ""
	}
	defer rows.Close()
	for rows.Next() {
		var cid, notnull, pk int
		var name, typ string
		var dflt sql.NullString
		if rows.Scan(&cid, &name, &typ, &notnull, &dflt, &pk) == nil {
			if pk == pos {
				return name
			}
		}
	}
	return ""
}
