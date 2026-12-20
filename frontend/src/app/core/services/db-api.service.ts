import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  AlterTableRequest,
  BatchTableOperationRequest,
  CharsetInfo,
  ColumnValuesRequest,
  ColumnValuesResult,
  CreateDatabaseRequest,
  CreateSchemaRequest,
  CreateTableRequest,
  CreateUserRequest,
  DDLResult,
  DatabaseInfo,
  DatabaseObjects,
  DatabaseOperationRequest,
  DatabaseProgrammables,
  ExecuteQueryRequest,
  ExecuteQueryResponse,
  ExplainResult,
  ExportOptions,
  ExportProgressEvent,
  GroupAggregate,
  GroupBySpec,
  ImportProgressEvent,
  PrivilegeChangeRequest,
  ProcessInfo,
  RowFilter,
  RowPage,
  SearchResult,
  ServerStatus,
  ServerVariable,
  TableOperationRequest,
  TableSchema,
  UserAccount,
} from '../models/database.model';

@Injectable({ providedIn: 'root' })
export class DbApiService {
  private readonly http = inject(HttpClient);

  async listCharsets(): Promise<CharsetInfo[]> {
    const res = await firstValueFrom(
      this.http.get<{ charsets: CharsetInfo[] }>('/api/v1/charsets')
    );
    return res.charsets ?? [];
  }

  async listDatabases(): Promise<DatabaseInfo[]> {
    const res = await firstValueFrom(
      this.http.get<{ databases: DatabaseInfo[] }>('/api/v1/databases')
    );
    return res.databases ?? [];
  }

  async createDatabase(req: CreateDatabaseRequest): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>('/api/v1/databases', req)
    );
  }

  async dropDatabase(database: string, preview = false, force = false): Promise<DDLResult> {
    let params = new HttpParams();
    if (preview) {
      params = params.set('preview', 'true');
    }
    if (force) {
      params = params.set('force', 'true');
    }
    return firstValueFrom(
      this.http.delete<DDLResult>(`/api/v1/databases/${enc(database)}`, {
        params: params.keys().length > 0 ? params : undefined,
      })
    );
  }

  async createSchema(database: string, req: CreateSchemaRequest): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(`/api/v1/databases/${enc(database)}/schemas`, req)
    );
  }

  async dropSchema(
    database: string,
    schema: string,
    cascade = false,
    preview = false
  ): Promise<DDLResult> {
    let params = new HttpParams();
    if (cascade) {
      params = params.set('cascade', 'true');
    }
    if (preview) {
      params = params.set('preview', 'true');
    }
    return firstValueFrom(
      this.http.delete<DDLResult>(
        `/api/v1/databases/${enc(database)}/schemas/${enc(schema)}`,
        { params: params.keys().length > 0 ? params : undefined }
      )
    );
  }

  async databaseOperation(
    database: string,
    req: Omit<DatabaseOperationRequest, 'database'>
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(`/api/v1/databases/${enc(database)}/operations`, req)
    );
  }

  async listObjects(database: string): Promise<DatabaseObjects> {
    return firstValueFrom(
      this.http.get<DatabaseObjects>(`/api/v1/databases/${enc(database)}/objects`)
    );
  }

  async getTableSchema(database: string, table: string, schema?: string): Promise<TableSchema> {
    const params = schema ? new HttpParams().set('schema', schema) : undefined;
    return firstValueFrom(
      this.http.get<TableSchema>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/schema`,
        { params }
      )
    );
  }

  async createTable(database: string, req: CreateTableRequest): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(`/api/v1/databases/${enc(database)}/tables`, req)
    );
  }

  async alterTable(
    database: string,
    table: string,
    req: AlterTableRequest
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/alter`,
        req
      )
    );
  }

  async tableOperation(
    database: string,
    table: string,
    req: TableOperationRequest
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/operations`,
        req
      )
    );
  }

  async batchTableOperation(
    database: string,
    req: Omit<BatchTableOperationRequest, 'database'>
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(
        `/api/v1/databases/${enc(database)}/tables/batch-operations`,
        req
      )
    );
  }

  async showCreateTable(database: string, table: string, schema?: string): Promise<string> {
    const params = schema ? new HttpParams().set('schema', schema) : undefined;
    const res = await firstValueFrom(
      this.http.get<{ ddl: string }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/ddl`,
        { params }
      )
    );
    return res.ddl;
  }

  async listProgrammables(database: string): Promise<DatabaseProgrammables> {
    return firstValueFrom(
      this.http.get<DatabaseProgrammables>(
        `/api/v1/databases/${enc(database)}/programmables`
      )
    );
  }

  async showCreateProgrammable(
    database: string,
    kind: string,
    name: string,
    schema?: string,
    table?: string
  ): Promise<string> {
    let params = new HttpParams();
    if (schema) {
      params = params.set('schema', schema);
    }
    if (table) {
      params = params.set('table', table);
    }
    const res = await firstValueFrom(
      this.http.get<{ ddl: string }>(
        `/api/v1/databases/${enc(database)}/programmables/${enc(kind)}/${enc(name)}/ddl`,
        { params: params.keys().length > 0 ? params : undefined }
      )
    );
    return res.ddl;
  }

  async refreshMaterializedView(
    database: string,
    name: string,
    opts: { schema?: string; concurrently?: boolean; preview?: boolean } = {}
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>(
        `/api/v1/databases/${enc(database)}/programmables/materialized_view/${enc(name)}/refresh`,
        opts
      )
    );
  }

  async dropProgrammable(
    database: string,
    kind: string,
    name: string,
    preview = false,
    schema?: string,
    table?: string
  ): Promise<DDLResult> {
    let params = new HttpParams();
    if (preview) {
      params = params.set('preview', 'true');
    }
    if (schema) {
      params = params.set('schema', schema);
    }
    if (table) {
      params = params.set('table', table);
    }
    return firstValueFrom(
      this.http.delete<DDLResult>(
        `/api/v1/databases/${enc(database)}/programmables/${enc(kind)}/${enc(name)}`,
        { params: params.keys().length > 0 ? params : undefined }
      )
    );
  }

  async queryRows(
    database: string,
    table: string,
    opts: {
      schema?: string;
      page: number;
      pageSize: number;
      sortColumn?: string;
      sortDir?: 'asc' | 'desc' | '';
      filters?: RowFilter[];
      rawSelect?: string;
      rawWhere?: string;
      groupBy?: GroupBySpec[];
      aggregates?: GroupAggregate[];
    }
  ): Promise<RowPage> {
    let params = new HttpParams()
      .set('page', String(opts.page))
      .set('pageSize', String(opts.pageSize));

    if (opts.schema) {
      params = params.set('schema', opts.schema);
    }
    if (opts.sortColumn) {
      params = params.set('sort', opts.sortColumn);
      if (opts.sortDir) {
        params = params.set('dir', opts.sortDir);
      }
    }
    if (opts.filters && opts.filters.length > 0) {
      params = params.set('filters', JSON.stringify(opts.filters));
    }
    if (opts.rawSelect && opts.rawSelect.trim() !== '') {
      params = params.set('rawSelect', opts.rawSelect.trim());
    }
    if (opts.rawWhere && opts.rawWhere.trim() !== '') {
      params = params.set('rawWhere', opts.rawWhere.trim());
    }
    if (opts.groupBy && opts.groupBy.length > 0) {
      params = params.set('groupBy', JSON.stringify(opts.groupBy));
      if (opts.aggregates && opts.aggregates.length > 0) {
        params = params.set('aggregates', JSON.stringify(opts.aggregates));
      }
    }

    return firstValueFrom(
      this.http.get<RowPage>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { params }
      )
    );
  }

  async queryColumnValues(
    database: string,
    table: string,
    column: string,
    req: ColumnValuesRequest = {}
  ): Promise<ColumnValuesResult> {
    return firstValueFrom(
      this.http.post<ColumnValuesResult>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/columns/${enc(column)}/values`,
        req
      )
    );
  }

  async insertRow(
    database: string,
    table: string,
    values: Record<string, unknown>,
    schema?: string
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.post<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { schema: schema || undefined, values }
      )
    );
  }

  async updateRow(
    database: string,
    table: string,
    key: Record<string, unknown>,
    changes: Record<string, unknown>,
    schema?: string
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.patch<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { schema: schema || undefined, key, changes }
      )
    );
  }

  async deleteRows(
    database: string,
    table: string,
    keys: Record<string, unknown>[],
    schema?: string
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.delete<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { body: { schema: schema || undefined, keys } }
      )
    );
  }

  async executeQuery(req: ExecuteQueryRequest): Promise<ExecuteQueryResponse> {
    return firstValueFrom(
      this.http.post<ExecuteQueryResponse>('/api/v1/query/execute', req)
    );
  }

  async cancelQuery(queryId: string): Promise<{ cancelled: boolean }> {
    return firstValueFrom(
      this.http.post<{ cancelled: boolean }>(
        `/api/v1/query/${enc(queryId)}/cancel`,
        {}
      )
    );
  }

  async explainQuery(
    database: string | undefined,
    sql: string,
    schema?: string
  ): Promise<ExplainResult> {
    return firstValueFrom(
      this.http.post<ExplainResult>('/api/v1/query/explain', {
        database: database || undefined,
        schema: schema || undefined,
        sql,
      })
    );
  }

  async globalSearch(q: string, databases: string[] = [], limit = 40): Promise<SearchResult[]> {
    let params = new HttpParams().set('q', q).set('limit', String(limit));
    for (const dbName of databases) {
      const trimmed = dbName.trim();
      if (trimmed) {
        params = params.append('db', trimmed);
      }
    }
    const res = await firstValueFrom(
      this.http.get<{ results: SearchResult[] }>('/api/v1/search', { params })
    );
    return res.results ?? [];
  }

  async getServerStatus(): Promise<ServerStatus> {
    return firstValueFrom(this.http.get<ServerStatus>('/api/v1/admin/status'));
  }

  async listProcesses(): Promise<ProcessInfo[]> {
    const res = await firstValueFrom(
      this.http.get<{ processes: ProcessInfo[] }>('/api/v1/admin/processes')
    );
    return res.processes ?? [];
  }

  async killProcess(id: number, queryOnly = true): Promise<{ killed: boolean }> {
    return firstValueFrom(
      this.http.post<{ killed: boolean }>(
        `/api/v1/admin/processes/${id}/kill`,
        { queryOnly }
      )
    );
  }

  async listVariables(filter = ''): Promise<ServerVariable[]> {
    const params = filter ? new HttpParams().set('filter', filter) : undefined;
    const res = await firstValueFrom(
      this.http.get<{ variables: ServerVariable[] }>('/api/v1/admin/variables', {
        params,
      })
    );
    return res.variables ?? [];
  }

  async setGlobalVariable(
    name: string,
    value: string,
    preview = false
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.patch<DDLResult>(`/api/v1/admin/variables/${enc(name)}`, {
        value,
        preview,
      })
    );
  }

  async listUsers(): Promise<UserAccount[]> {
    const res = await firstValueFrom(
      this.http.get<{ users: UserAccount[] }>('/api/v1/admin/users')
    );
    return res.users ?? [];
  }

  async showUserGrants(user: string, host: string, database?: string): Promise<string[]> {
    let params = new HttpParams().set('user', user).set('host', host);
    if (database) {
      params = params.set('database', database);
    }
    const res = await firstValueFrom(
      this.http.get<{ grants: string[] }>('/api/v1/admin/users/grants', {
        params,
      })
    );
    return res.grants ?? [];
  }

  async createUser(req: CreateUserRequest): Promise<DDLResult> {
    return firstValueFrom(this.http.post<DDLResult>('/api/v1/admin/users', req));
  }

  async dropUser(
    user: string,
    host: string,
    preview = false
  ): Promise<DDLResult> {
    return firstValueFrom(
      this.http.delete<DDLResult>('/api/v1/admin/users', {
        body: { user, host, preview },
      })
    );
  }

  async changePrivileges(req: PrivilegeChangeRequest): Promise<DDLResult> {
    return firstValueFrom(
      this.http.post<DDLResult>('/api/v1/admin/users/privileges', req)
    );
  }

  buildExportUrl(opts: ExportOptions): string {
    const params = new URLSearchParams();
    params.set('database', opts.database);
    if (opts.schema) {
      params.set('schema', opts.schema);
    }
    params.set('format', opts.format);
    if (opts.tables && opts.tables.length > 0) {
      params.set('tables', opts.tables.join(','));
    }
    if (opts.includeStructure !== undefined) {
      params.set('structure', String(opts.includeStructure));
    }
    if (opts.includeData !== undefined) {
      params.set('data', String(opts.includeData));
    }
    if (opts.batchSize) {
      params.set('batchSize', String(opts.batchSize));
    }
    if (opts.lineEnding) {
      params.set('lineEnding', opts.lineEnding);
    }
    if (opts.gzip) {
      params.set('gzip', 'true');
    }
    if (opts.dropTable !== undefined) {
      params.set('dropTable', String(opts.dropTable));
    }
    if (opts.dropCascade) {
      params.set('dropCascade', 'true');
    }
    if (opts.createIfNotExists) {
      params.set('createIfNotExists', 'true');
    }
    if (opts.createSchema) {
      params.set('createSchema', 'true');
    }
    if (opts.createDatabase) {
      params.set('createDatabase', 'true');
    }
    if (opts.disableForeignKeys !== undefined) {
      params.set('disableForeignKeys', String(opts.disableForeignKeys));
    }
    if (opts.lockTables) {
      params.set('lockTables', 'true');
    }
    if (opts.insertMode) {
      params.set('insertMode', opts.insertMode);
    }
    if (opts.completeInserts !== undefined) {
      params.set('completeInserts', String(opts.completeInserts));
    }
    if (opts.singleTransaction) {
      params.set('singleTransaction', 'true');
    }
    if (opts.includeAutoInc !== undefined) {
      params.set('includeAutoInc', String(opts.includeAutoInc));
    }
    if (opts.resetSequences !== undefined) {
      params.set('resetSequences', String(opts.resetSequences));
    }
    if (opts.exportId) {
      params.set('exportId', opts.exportId);
    }
    return `/api/v1/transfer/export?${params.toString()}`;
  }

  async exportProgressStream(
    exportId: string,
    onEvent: (ev: ExportProgressEvent) => void,
    signal?: AbortSignal,
    sessionId?: string | null
  ): Promise<void> {
    const headers: Record<string, string> = {};
    if (sessionId) {
      headers['X-Bayan-Session-ID'] = sessionId;
    }
    const response = await fetch(`/api/v1/transfer/export/${enc(exportId)}/progress`, {
      method: 'GET',
      headers,
      credentials: 'same-origin',
      signal,
    });
    await this.readSSEStream(response, onEvent, 'Export failed');
  }

  async cancelExport(exportId: string): Promise<{ cancelled: boolean }> {
    return firstValueFrom(
      this.http.post<{ cancelled: boolean }>(
        `/api/v1/transfer/export/${enc(exportId)}/cancel`,
        {}
      )
    );
  }

  async desktopExport(
    opts: ExportOptions
  ): Promise<{ cancelled?: boolean; savedPath?: string }> {
    return firstValueFrom(
      this.http.post<{ cancelled?: boolean; savedPath?: string }>(
        '/api/v1/desktop/export',
        opts
      )
    );
  }

  async desktopExportStream(
    opts: ExportOptions,
    csrfToken: string | null,
    onEvent: (ev: ExportProgressEvent) => void,
    signal?: AbortSignal,
    sessionId?: string | null
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (csrfToken) {
      headers['X-Bayan-CSRF'] = csrfToken;
    }
    if (sessionId) {
      headers['X-Bayan-Session-ID'] = sessionId;
    }

    const response = await fetch('/api/v1/desktop/export', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...opts, stream: true }),
      credentials: 'same-origin',
      signal,
    });
    await this.readSSEStream(response, onEvent, 'Export failed');
  }

  async desktopPickDatabaseFile(): Promise<{
    cancelled?: boolean;
    path?: string;
  }> {
    return firstValueFrom(
      this.http.post<{
        cancelled?: boolean;
        path?: string;
      }>('/api/v1/desktop/pick-database-file', {})
    );
  }

  async desktopPickImportFile(): Promise<{
    cancelled?: boolean;
    fileToken?: string;
    name?: string;
    size?: number;
  }> {
    return firstValueFrom(
      this.http.post<{
        cancelled?: boolean;
        fileToken?: string;
        name?: string;
        size?: number;
      }>('/api/v1/desktop/pick-import-file', {})
    );
  }

  async desktopImportStream(
    payload: {
      importId: string;
      fileToken: string;
      database: string;
      schema?: string;
      table?: string;
      format: 'sql' | 'csv';
      hasHeader?: boolean;
      stopOnError?: boolean;
    },
    csrfToken: string | null,
    onEvent: (ev: ImportProgressEvent) => void,
    signal?: AbortSignal,
    sessionId?: string | null
  ): Promise<void> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (csrfToken) {
      headers['X-Bayan-CSRF'] = csrfToken;
    }
    if (sessionId) {
      headers['X-Bayan-Session-ID'] = sessionId;
    }

    const response = await fetch('/api/v1/desktop/import', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      signal,
    });
    await this.readSSEStream(response, onEvent, 'Import failed');
  }

  async importStream(
    formData: FormData,
    csrfToken: string | null,
    onEvent: (ev: ImportProgressEvent) => void,
    signal?: AbortSignal,
    sessionId?: string | null
  ): Promise<void> {
    const headers: Record<string, string> = {};
    if (csrfToken) {
      headers['X-Bayan-CSRF'] = csrfToken;
    }
    if (sessionId) {
      headers['X-Bayan-Session-ID'] = sessionId;
    }

    const response = await fetch('/api/v1/transfer/import', {
      method: 'POST',
      headers,
      body: formData,
      credentials: 'same-origin',
      signal,
    });
    await this.readSSEStream(response, onEvent, 'Import failed');
  }

  private async readSSEStream<T>(
    response: Response,
    onEvent: (ev: T) => void,
    errorPrefix = 'Transfer failed'
  ): Promise<void> {
    if (!response.ok) {
      let msg = `${errorPrefix} (HTTP ${response.status})`;
      try {
        const body = (await response.json()) as { message?: string };
        if (body?.message) {
          msg = body.message;
        }
      } catch {
        // Ignore JSON parse error
      }
      throw new Error(msg);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Streaming response body unavailable');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        this.dispatchSSEFrame(frame, onEvent);
        sepIdx = buffer.indexOf('\n\n');
      }
    }

    if (buffer.trim()) {
      this.dispatchSSEFrame(buffer, onEvent);
    }
  }

  async pauseImport(importId: string): Promise<{ paused: boolean }> {
    return firstValueFrom(
      this.http.post<{ paused: boolean }>(
        `/api/v1/transfer/import/${enc(importId)}/pause`,
        {}
      )
    );
  }

  async resumeImport(importId: string): Promise<{ resumed: boolean }> {
    return firstValueFrom(
      this.http.post<{ resumed: boolean }>(
        `/api/v1/transfer/import/${enc(importId)}/resume`,
        {}
      )
    );
  }

  private dispatchSSEFrame<T>(
    frame: string,
    onEvent: (ev: T) => void
  ): void {
    let dataLine = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (!dataLine) {
      return;
    }
    try {
      const parsed = JSON.parse(dataLine) as T;
      onEvent(parsed);
    } catch {
      // Ignore malformed SSE payload
    }
  }
}

function enc(segment: string): string {
  return encodeURIComponent(segment);
}
