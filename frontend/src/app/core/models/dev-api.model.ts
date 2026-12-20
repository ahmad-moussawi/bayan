export interface DevApiTableSummary {
  name: string;
  schema?: string;
  type: 'table' | 'view' | 'materialized_view' | string;
  primaryKey: string[];
  writable: boolean;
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
  restBaseUrl: string;
  openApiUrl: string;
  docsUrl: string;
  readOnly: boolean;
  mounted?: boolean;
  hasApiKey: boolean;
  corsOrigins: string[];
  tables: DevApiTableSummary[];
  startedAt: string;
  refreshedAt: string;
  requestCount: number;
}

export interface StartDevApiRequest {
  database: string;
  schema?: string;
  port?: number;
  readOnly: boolean;
  apiKey?: string;
  corsOrigins?: string[];
  tables?: string[];
}
