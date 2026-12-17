import { ColumnInfo, TableSchema } from '../../core/models/database.model';
import { Capabilities } from '../../core/models/session.model';

/**
 * Quotes an SQL identifier using the engine's identifier quote character,
 * doubling embedded quote characters so names remain valid across dialects.
 */
export function quoteIdent(name: string, quoteChar = '`'): string {
  const q = quoteChar || '`';
  const escaped = name.replaceAll(q, q + q);
  return `${q}${escaped}${q}`;
}

/**
 * Qualifies a table reference respecting the active engine's hierarchy
 * (single-level `'table'` engines omit the database prefix).
 */
export function qualifyTableName(
  database: string,
  table: string,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  const q = caps?.identifierQuote || '`';
  if (caps?.hierarchy === 'db-schema-table') {
    const sch = schema?.trim() || 'public';
    return `${quoteIdent(sch, q)}.${quoteIdent(table, q)}`;
  }
  if (caps?.hierarchy === 'table' || !database.trim()) {
    return quoteIdent(table, q);
  }
  return `${quoteIdent(database, q)}.${quoteIdent(table, q)}`;
}

export function buildSelectSnippet(
  database: string,
  table: string,
  schemaOrCols: TableSchema | readonly string[] | undefined,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  const q = caps?.identifierQuote || '`';
  const cols = extractColumnNames(schemaOrCols);
  const selectCols =
    cols.length > 0 ? cols.map((c) => quoteIdent(c, q)).join(', ') : '*';
  return `SELECT ${selectCols}\nFROM ${qualifyTableName(database, table, caps, schema)}\nLIMIT 100;\n`;
}

export function buildCountSnippet(
  database: string,
  table: string,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  return `SELECT COUNT(*) AS row_count\nFROM ${qualifyTableName(database, table, caps, schema)};\n`;
}

export function buildInsertSnippet(
  database: string,
  table: string,
  schemaOrCols: TableSchema | readonly string[] | undefined,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  const q = caps?.identifierQuote || '`';
  const qualified = qualifyTableName(database, table, caps, schema);
  const colInfos = extractInsertColumns(schemaOrCols);
  if (colInfos.length === 0) {
    return `INSERT INTO ${qualified} ()\nVALUES ();\n`;
  }
  const colList = colInfos.map((c) => quoteIdent(c.name, q)).join(', ');
  const placeholders = colInfos.map((c) => placeholderForColumn(c, q === '"')).join(', ');
  return `INSERT INTO ${qualified} (${colList})\nVALUES (${placeholders});\n`;
}

export function buildUpdateSnippet(
  database: string,
  table: string,
  schemaOrCols: TableSchema | readonly string[] | undefined,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  const q = caps?.identifierQuote || '`';
  const qualified = qualifyTableName(database, table, caps, schema);
  const pkCols = extractPrimaryKeyColumns(schemaOrCols);
  const pkSet = new Set(pkCols);
  const colInfos = extractAllColumnInfos(schemaOrCols);

  const setCols = colInfos.filter((c) => !c.autoIncrement && !pkSet.has(c.name));
  const assignments =
    setCols.length > 0
      ? setCols.map((c) => `  ${quoteIdent(c.name, q)} = ${placeholderForColumn(c, q === '"')}`).join(',\n')
      : `  ${quoteIdent(colInfos[0]?.name || 'column_name', q)} = NULL`;

  const whereClause = buildWhereKeyClause(pkCols, colInfos, q);
  return `UPDATE ${qualified}\nSET\n${assignments}\nWHERE ${whereClause};\n`;
}

export function buildDeleteSnippet(
  database: string,
  table: string,
  schemaOrCols: TableSchema | readonly string[] | undefined,
  caps?: Pick<Capabilities, 'identifierQuote' | 'hierarchy'> | null,
  schema?: string
): string {
  const q = caps?.identifierQuote || '`';
  const qualified = qualifyTableName(database, table, caps, schema);
  const pkCols = extractPrimaryKeyColumns(schemaOrCols);
  const colInfos = extractAllColumnInfos(schemaOrCols);
  const whereClause = buildWhereKeyClause(pkCols, colInfos, q);
  return `DELETE FROM ${qualified}\nWHERE ${whereClause};\n`;
}

function isTableSchema(val: TableSchema | readonly string[] | undefined): val is TableSchema {
  return !!val && !Array.isArray(val) && 'columns' in val;
}

function extractColumnNames(schemaOrCols: TableSchema | readonly string[] | undefined): string[] {
  if (!schemaOrCols) {
    return [];
  }
  if (isTableSchema(schemaOrCols)) {
    return schemaOrCols.columns.map((c) => c.name);
  }
  return [...schemaOrCols];
}

function extractAllColumnInfos(
  schemaOrCols: TableSchema | readonly string[] | undefined
): ColumnInfo[] {
  if (!schemaOrCols) {
    return [];
  }
  if (isTableSchema(schemaOrCols)) {
    return schemaOrCols.columns;
  }
  return schemaOrCols.map((name) => ({ name, type: '', nullable: true }));
}

function extractInsertColumns(
  schemaOrCols: TableSchema | readonly string[] | undefined
): ColumnInfo[] {
  const all = extractAllColumnInfos(schemaOrCols);
  const nonAuto = all.filter((c) => !c.autoIncrement);
  return nonAuto.length > 0 ? nonAuto : all;
}

function extractPrimaryKeyColumns(
  schemaOrCols: TableSchema | readonly string[] | undefined
): string[] {
  if (!isTableSchema(schemaOrCols)) {
    return [];
  }
  const primaryIdx = schemaOrCols.indexes?.find((idx) => idx.primary);
  if (primaryIdx && primaryIdx.columns.length > 0) {
    return primaryIdx.columns;
  }
  return schemaOrCols.columns.filter((c) => c.key === 'PRI').map((c) => c.name);
}

function buildWhereKeyClause(
  pkCols: string[],
  colInfos: ColumnInfo[],
  quoteChar: string
): string {
  const keys = pkCols.length > 0 ? pkCols : colInfos.slice(0, 1).map((c) => c.name);
  if (keys.length === 0) {
    return '1 = 0 /* add condition */';
  }
  return keys.map((k) => `${quoteIdent(k, quoteChar)} = ?`).join(' AND ');
}

function placeholderForColumn(col: ColumnInfo, isPg = false): string {
  if (col.default !== undefined && col.default !== null && col.default !== '') {
    const t = (col.type || '').toLowerCase();
    if (/^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|bit|boolean|bool)/.test(t)) {
      return col.default;
    }
  }
  const t = (col.type || '').toLowerCase();
  if (t === 'boolean' || t === 'bool' || t.startsWith('tinyint(1)')) {
    return isPg ? 'false' : '0';
  }
  if (/^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|year)/.test(t)) {
    return '0';
  }
  if (t === 'date') {
    return "'2026-01-01'";
  }
  if (t === 'time') {
    return "'00:00:00'";
  }
  if (t.startsWith('datetime') || t.startsWith('timestamp')) {
    return "'2026-01-01 00:00:00'";
  }
  if (t === 'json' || t === 'jsonb') {
    return "'{}'";
  }
  if (col.nullable) {
    return 'NULL';
  }
  return "''";
}
