import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DevApiEndpoint,
  DevApiRequestLog,
  StartDevApiRequest,
  UpdateDevApiRequest,
} from '../models/dev-api.model';
import { extractApiError } from './auth.service';

@Injectable({ providedIn: 'root' })
export class DevApiService {
  private readonly http = inject(HttpClient);

  readonly endpoints = signal<DevApiEndpoint[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly activeCount = computed(() => this.endpoints().length);
  private mutationSeq = 0;

  async loadEndpoints(): Promise<DevApiEndpoint[]> {
    const seq = this.mutationSeq;
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(
        this.http.get<{ endpoints: DevApiEndpoint[] }>('/api/v1/dev-api/endpoints')
      );
      const list = res.endpoints ?? [];
      if (seq === this.mutationSeq) {
        this.endpoints.set(list);
      }
      return this.endpoints();
    } catch (err) {
      if (seq === this.mutationSeq) {
        this.error.set(extractApiError(err, 'Failed to load Dev API endpoints'));
      }
      return this.endpoints();
    } finally {
      this.loading.set(false);
    }
  }

  async startEndpoint(req: StartDevApiRequest): Promise<DevApiEndpoint> {
    this.mutationSeq++;
    this.error.set(null);
    const created = await firstValueFrom(
      this.http.post<DevApiEndpoint>('/api/v1/dev-api/endpoints', req)
    );
    this.endpoints.update((list) => [...list.filter((e) => e.id !== created.id), created]);
    return created;
  }

  async updateEndpoint(id: string, req: UpdateDevApiRequest): Promise<DevApiEndpoint> {
    this.mutationSeq++;
    this.error.set(null);
    const updated = await firstValueFrom(
      this.http.patch<DevApiEndpoint>(`/api/v1/dev-api/endpoints/${encodeURIComponent(id)}`, req)
    );
    this.endpoints.update((list) => list.map((e) => (e.id === id ? updated : e)));
    return updated;
  }

  async getLogs(id: string, limit = 100): Promise<DevApiRequestLog[]> {
    const res = await firstValueFrom(
      this.http.get<{ logs: DevApiRequestLog[] }>(
        `/api/v1/dev-api/endpoints/${encodeURIComponent(id)}/logs`,
        { params: { limit: String(limit) } }
      )
    );
    return res.logs ?? [];
  }

  async clearLogs(id: string): Promise<void> {
    await firstValueFrom(
      this.http.delete<{ cleared: boolean }>(
        `/api/v1/dev-api/endpoints/${encodeURIComponent(id)}/logs`
      )
    );
  }

  async refreshEndpoint(id: string): Promise<DevApiEndpoint> {
    this.mutationSeq++;
    this.error.set(null);
    const updated = await firstValueFrom(
      this.http.post<DevApiEndpoint>(`/api/v1/dev-api/endpoints/${encodeURIComponent(id)}/refresh`, {})
    );
    this.endpoints.update((list) => list.map((e) => (e.id === id ? updated : e)));
    return updated;
  }

  async stopEndpoint(id: string): Promise<void> {
    this.mutationSeq++;
    this.error.set(null);
    await firstValueFrom(
      this.http.delete<{ stopped: boolean }>(`/api/v1/dev-api/endpoints/${encodeURIComponent(id)}`)
    );
    this.endpoints.update((list) => list.filter((e) => e.id !== id));
  }

  async openDesktopUrl(url: string): Promise<void> {
    await firstValueFrom(
      this.http.post<{ opened: boolean }>('/api/v1/desktop/open-url', { url })
    );
  }

  reset(): void {
    this.mutationSeq++;
    this.endpoints.set([]);
    this.loading.set(false);
    this.error.set(null);
  }
}
