import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  AlterTableRequest,
  CharsetInfo,
  CreateDatabaseRequest,
  CreateTableRequest,
  DDLResult,
  DatabaseInfo,
  DatabaseObjects,
  DatabaseProgrammables,
  ExecuteQueryRequest,
  ExecuteQueryResponse,
  RowFilter,
  RowPage,
  TableOperationRequest,
  TableSchema,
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

  async dropDatabase(database: string, preview = false): Promise<DDLResult> {
    const params = preview ? new HttpParams().set('preview', 'true') : undefined;
    return firstValueFrom(
      this.http.delete<DDLResult>(`/api/v1/databases/${enc(database)}`, {
        params,
      })
    );
  }

  async listObjects(database: string): Promise<DatabaseObjects> {
    return firstValueFrom(
      this.http.get<DatabaseObjects>(`/api/v1/databases/${enc(database)}/objects`)
    );
  }

  async getTableSchema(database: string, table: string): Promise<TableSchema> {
    return firstValueFrom(
      this.http.get<TableSchema>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/schema`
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

  async showCreateTable(database: string, table: string): Promise<string> {
    const res = await firstValueFrom(
      this.http.get<{ ddl: string }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/ddl`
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
    name: string
  ): Promise<string> {
    const res = await firstValueFrom(
      this.http.get<{ ddl: string }>(
        `/api/v1/databases/${enc(database)}/programmables/${enc(kind)}/${enc(name)}/ddl`
      )
    );
    return res.ddl;
  }

  async dropProgrammable(
    database: string,
    kind: string,
    name: string,
    preview = false
  ): Promise<DDLResult> {
    const params = preview ? new HttpParams().set('preview', 'true') : undefined;
    return firstValueFrom(
      this.http.delete<DDLResult>(
        `/api/v1/databases/${enc(database)}/programmables/${enc(kind)}/${enc(name)}`,
        { params }
      )
    );
  }

  async queryRows(
    database: string,
    table: string,
    opts: {
      page: number;
      pageSize: number;
      sortColumn?: string;
      sortDir?: 'asc' | 'desc' | '';
      filters?: RowFilter[];
    }
  ): Promise<RowPage> {
    let params = new HttpParams()
      .set('page', String(opts.page))
      .set('pageSize', String(opts.pageSize));

    if (opts.sortColumn) {
      params = params.set('sort', opts.sortColumn);
      if (opts.sortDir) {
        params = params.set('dir', opts.sortDir);
      }
    }
    if (opts.filters && opts.filters.length > 0) {
      params = params.set('filters', JSON.stringify(opts.filters));
    }

    return firstValueFrom(
      this.http.get<RowPage>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { params }
      )
    );
  }

  async insertRow(
    database: string,
    table: string,
    values: Record<string, unknown>
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.post<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { values }
      )
    );
  }

  async updateRow(
    database: string,
    table: string,
    key: Record<string, unknown>,
    changes: Record<string, unknown>
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.patch<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { key, changes }
      )
    );
  }

  async deleteRows(
    database: string,
    table: string,
    keys: Record<string, unknown>[]
  ): Promise<{ rowsAffected: number }> {
    return firstValueFrom(
      this.http.delete<{ rowsAffected: number }>(
        `/api/v1/databases/${enc(database)}/tables/${enc(table)}/rows`,
        { body: { keys } }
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
}

function enc(segment: string): string {
  return encodeURIComponent(segment);
}
