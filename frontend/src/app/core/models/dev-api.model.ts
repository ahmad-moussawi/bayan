export interface DevApiTableSummary {
  name: string;
  schema?: string;
  type: 'table' | 'view' | 'materialized_view' | string;
  primaryKey: string[];
  writable: boolean;
  active?: boolean;
  readOnlyOverride?: boolean;
  rowPath: string;
  columnCount: number;
  foreignKeyCount: number;
}

export interface DevApiEndpoint {
  id: string;
  database: string;
  schema?: string;
  engine: string;
  addr: string;
  baseUrl: string;
  enableRest: boolean;
  enableGraphql: boolean;
  restBaseUrl?: string;
  openApiUrl?: string;
  docsUrl?: string;
  graphqlUrl?: string;
  graphqlSdlUrl?: string;
  readOnly: boolean;
  mounted?: boolean;
  hasApiKey: boolean;
  corsOrigins: string[];
  tables: DevApiTableSummary[];
  allTables?: DevApiTableSummary[];
  startedAt: string;
  refreshedAt: string;
  requestCount: number;
  errorCount?: number;
  avgLatencyMs?: number;
}

export interface StartDevApiRequest {
  database: string;
  schema?: string;
  port?: number;
  readOnly: boolean;
  enableRest?: boolean;
  enableGraphql?: boolean;
  apiKey?: string;
  corsOrigins?: string[];
  tables?: string[];
}

export interface UpdateDevApiRequest {
  readOnly?: boolean;
  enableRest?: boolean;
  enableGraphql?: boolean;
  activeTables?: string[];
  readOnlyTables?: string[];
}

export interface DevApiRequestLog {
  id: number;
  timestamp: string;
  protocol: 'rest' | 'graphql' | 'system' | string;
  method: string;
  path: string;
  query?: string;
  operation?: string;
  status: number;
  durationMs: number;
  bytes: number;
  remoteAddr?: string;
  error?: string;
  hasGqlErrors?: boolean;
}
