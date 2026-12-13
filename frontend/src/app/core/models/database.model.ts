export interface DatabaseInfo {
  name: string;
  charset?: string;
  collation?: string;
}

export interface ObjectSummary {
  name: string;
  type: 'table' | 'view' | string;
  engine?: string;
  rows?: number;
}

export interface DatabaseObjects {
  database: string;
  objects: ObjectSummary[];
  columns: Record<string, string[]>;
}

export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  default?: string;
  key?: string;
  extra?: string;
  comment?: string;
  autoIncrement?: boolean;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
  type?: string;
}

export interface ForeignKeyInfo {
  name: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate?: string;
  onDelete?: string;
}

export interface TableSchema {
  database: string;
  name: string;
  engine?: string;
  collation?: string;
  comment?: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  foreignKeys: ForeignKeyInfo[];
}

export interface ResultColumn {
  name: string;
  type: string;
  isBinary?: boolean;
}

export interface RowFilter {
  column: string;
  operator: string;
  value: string;
}

export interface RowPage {
  columns: ResultColumn[];
  rows: unknown[][];
  totalRows: number;
  page: number;
  pageSize: number;
  primaryKey: string[];
}

export interface ExecuteQueryRequest {
  queryId?: string;
  database?: string;
  sql: string;
  maxRows?: number;
}

export interface StatementResult {
  index: number;
  statement: string;
  columns?: ResultColumn[];
  rows?: unknown[][];
  rowsAffected?: number;
  durationMs: number;
  truncated?: boolean;
  error?: string;
}

export interface ExecuteQueryResponse {
  queryId: string;
  results: StatementResult[];
  totalDurationMs: number;
}
