import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DatabaseInfo,
  DatabaseObjects,
  ExecuteQueryRequest,
  ExecuteQueryResponse,
  RowFilter,
  RowPage,
  TableSchema,
} from '../models/database.model';

@Injectable({ providedIn: 'root' })
export class DbApiService {
  private readonly http = inject(HttpClient);

  async listDatabases(): Promise<DatabaseInfo[]> {
    const res = await firstValueFrom(
      this.http.get<{ databases: DatabaseInfo[] }>('/api/v1/databases')
    );
    return res.databases ?? [];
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
