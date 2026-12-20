export interface DatabaseInfo {
  name: string;
  charset?: string;
  collation?: string;
  owner?: string;
  size?: number;
  isTemplate?: boolean;
}

export interface SchemaInfo {
  name: string;
  owner?: string;
  isSystem?: boolean;
}

export interface CreateSchemaRequest {
  database?: string;
  name: string;
  owner?: string;
  preview?: boolean;
}

export interface DatabaseOperationRequest {
  database?: string;
  action: string;
  preview?: boolean;
}

export interface CharsetInfo {
  charset: string;
  defaultCollation: string;
  description?: string;
  collations: string[];
}

export interface CreateDatabaseRequest {
  name: string;
  charset?: string;
  collation?: string;
  owner?: string;
  template?: string;
  preview?: boolean;
}

export interface ObjectSummary {
  name: string;
  schema?: string;
  type: 'table' | 'view' | 'materialized_view' | string;
  engine?: string;
  rows?: number;
  dataLength?: number;
  indexLength?: number;
  dataFree?: number;
  totalSize?: number;
  deadTuples?: number;
  lastVacuum?: string;
  lastAnalyze?: string;
  collation?: string;
  autoIncrement?: number;
  createTime?: string;
  updateTime?: string;
  comment?: string;
}

export interface DatabaseObjects {
  database: string;
  schemas?: SchemaInfo[];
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
  schema?: string;
  name: string;
  engine?: string;
  collation?: string;
  comment?: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  foreignKeys: ForeignKeyInfo[];
}

export interface ColumnSpec {
  name: string;
  newName?: string;
  type: string;
  nullable: boolean;
  default?: string | null;
  defaultExpr?: boolean;
  autoIncrement?: boolean;
  primaryKey?: boolean;
  comment?: string;
  after?: string;
}

export interface IndexSpec {
  name: string;
  columns: string[];
  unique?: boolean;
  primary?: boolean;
  type?: string;
}

export interface ForeignKeySpec {
  name?: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate?: string;
  onDelete?: string;
}

export interface CreateTableRequest {
  database?: string;
  schema?: string;
  name: string;
  engine?: string;
  charset?: string;
  collation?: string;
  comment?: string;
  columns: ColumnSpec[];
  indexes?: IndexSpec[];
  foreignKeys?: ForeignKeySpec[];
  preview?: boolean;
}

export interface AlterTableRequest {
  schema?: string;
  action:
    | 'add_column'
    | 'modify_column'
    | 'drop_column'
    | 'add_index'
    | 'drop_index'
    | 'add_fk'
    | 'drop_fk';
  column?: ColumnSpec;
  columnName?: string;
  index?: IndexSpec;
  indexName?: string;
  foreignKey?: ForeignKeySpec;
  foreignKeyName?: string;
  preview?: boolean;
}

export interface TableOperationRequest {
  schema?: string;
  action:
    | 'rename'
    | 'truncate'
    | 'drop'
    | 'optimize'
    | 'analyze'
    | 'check'
    | 'repair'
    | 'vacuum'
    | 'vacuum_analyze'
    | 'vacuum_full'
    | 'reindex'
    | string;
  newName?: string;
  cascade?: boolean;
  restartIdentity?: boolean;
  preview?: boolean;
}

export interface BatchTableOperationRequest {
  database?: string;
  schema?: string;
  tables: string[];
  action: 'truncate' | 'drop' | 'optimize' | 'analyze' | 'check' | 'repair' | string;
  ignoreForeignKeys?: boolean;
  cascade?: boolean;
  restartIdentity?: boolean;
  ifExists?: boolean;
  preview?: boolean;
}

export interface ExportOptions {
  exportId?: string;
  database: string;
  schema?: string;
  tables?: string[];
  format: 'sql' | 'csv' | 'json';
  includeStructure?: boolean;
  includeData?: boolean;
  batchSize?: number;
  lineEnding?: 'lf' | 'crlf';
  gzip?: boolean;
  dropTable?: boolean;
  dropCascade?: boolean;
  createIfNotExists?: boolean;
  createSchema?: boolean;
  createDatabase?: boolean;
  disableForeignKeys?: boolean;
  lockTables?: boolean;
  insertMode?: 'insert' | 'insert_ignore' | 'replace' | 'on_conflict_nothing' | 'copy';
  completeInserts?: boolean;
  singleTransaction?: boolean;
  includeAutoInc?: boolean;
  resetSequences?: boolean;
}

export interface DDLResult {
  sql: string;
  executed: boolean;
  columns?: ResultColumn[];
  rows?: unknown[][];
}

export type ProgrammableKind =
  | 'view'
  | 'materialized_view'
  | 'trigger'
  | 'procedure'
  | 'function'
  | 'event';

export interface ProgrammableSummary {
  name: string;
  schema?: string;
  kind: ProgrammableKind | string;
  table?: string;
  timing?: string;
  event?: string;
  status?: string;
  definer?: string;
}

export interface DatabaseProgrammables {
  database: string;
  views: ProgrammableSummary[];
  triggers: ProgrammableSummary[];
  routines: ProgrammableSummary[];
  events: ProgrammableSummary[];
}

export interface ResultColumn {
  name: string;
  type: string;
  isBinary?: boolean;
  readOnly?: boolean;
}

export type DateGroupGranularity = 'day' | 'month' | 'year';

export interface GroupBySpec {
  column: string;
  granularity?: DateGroupGranularity;
}

export type GroupAggregateFn = 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';

export interface GroupAggregate {
  fn: GroupAggregateFn;
  column: string;
}

export interface RowFilter {
  column: string;
  operator: string;
  value?: string;
  values?: string[];
  combiner?: 'OR' | 'AND';
  includeNull?: boolean;
}

export interface ColumnValueOption {
  value: string;
  label?: string;
  count: number;
}

export interface RelatedTableInfo {
  table: string;
  referencedColumn: string;
  displayColumn: string;
  columns: string[];
}

export interface ColumnValuesResult {
  column: string;
  values: ColumnValueOption[];
  nullCount: number;
  hasMore: boolean;
  related?: RelatedTableInfo;
}

export interface ColumnValuesRequest {
  schema?: string;
  search?: string;
  limit?: number;
  filters?: RowFilter[];
  rawWhere?: string;
  displayColumn?: string;
  lookupValues?: string[];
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
  schema?: string;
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

export interface ImportProgressEvent {
  importId?: string;
  phase: 'running' | 'paused' | 'done' | 'error';
  processed: number;
  rowsAffected: number;
  bytesRead: number;
  totalBytes: number;
  error?: string;
}

export interface ExportProgressEvent {
  exportId?: string;
  phase: 'running' | 'done' | 'error' | 'cancelled';
  currentTable?: string;
  tablesDone: number;
  totalTables: number;
  rowsExported: number;
  approxTotalRows: number;
  bytesWritten: number;
  savedPath?: string;
  error?: string;
}

export interface ExplainResult {
  sql: string;
  columns: ResultColumn[];
  rows: unknown[][];
  rawJson?: string;
}

export interface SearchResult {
  kind: 'database' | 'table' | 'view' | 'materialized_view' | 'column' | 'routine' | string;
  database: string;
  schema?: string;
  table?: string;
  name: string;
  detail?: string;
}

export interface QueryHistoryEntry {
  id: string;
  database?: string;
  sql: string;
  executedAt: string;
  durationMs: number;
  success: boolean;
  error?: string;
}

export interface SavedSnippet {
  id: string;
  name: string;
  database?: string;
  sql: string;
  createdAt: string;
}

export interface SavedTableFilterState {
  filters: RowFilter[];
  rawSelect?: string;
  rawWhere?: string;
  groupBy?: GroupBySpec[];
  aggregates?: GroupAggregate[];
  sortColumn?: string;
  sortDir?: 'asc' | 'desc' | '';
  pageSize?: number;
  viewMode?: 'grid' | 'json';
  fkDisplayColumns?: Record<string, string>;
}

export interface SavedTableFilter extends SavedTableFilterState {
  id: string;
  name: string;
  database: string;
  schema?: string;
  table: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserAccount {
  user: string;
  host: string;
  plugin?: string;
  locked?: boolean;
  attributes?: string[];
}

export interface CreateUserRequest {
  user: string;
  host: string;
  password: string;
  superuser?: boolean;
  createDb?: boolean;
  createRole?: boolean;
  login?: boolean;
  preview?: boolean;
}

export interface PrivilegeChangeRequest {
  action: 'grant' | 'revoke';
  user: string;
  host: string;
  privileges: string[];
  database: string;
  schema?: string;
  table: string;
  withGrantOption?: boolean;
  preview?: boolean;
}

export interface ProcessInfo {
  id: number;
  user: string;
  host: string;
  database?: string;
  command: string;
  time: number;
  state?: string;
  info?: string;
}

export interface ServerStatus {
  metrics: Record<string, string>;
  uptimeSec: number;
  threadsConnected: number;
  threadsRunning: number;
  questions: number;
  slowQueries: number;
  bytesReceived: number;
  bytesSent: number;
}

export interface ServerVariable {
  name: string;
  value: string;
  unit?: string;
  context?: string;
  description?: string;
}
