import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DevApiEndpoint, StartDevApiRequest } from '../models/dev-api.model';
import { extractApiError } from './auth.service';

@Injectable({ providedIn: 'root' })
export class DevApiService {
  private readonly http = inject(HttpClient);

  readonly endpoints = signal<DevApiEndpoint[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly activeCount = computed(() => this.endpoints().length);

  async loadEndpoints(): Promise<DevApiEndpoint[]> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(
        this.http.get<{ endpoints: DevApiEndpoint[] }>('/api/v1/dev-api/endpoints')
      );
      const list = res.endpoints ?? [];
      this.endpoints.set(list);
      return list;
    } catch (err) {
      this.error.set(extractApiError(err, 'Failed to load REST API endpoints'));
      return this.endpoints();
    } finally {
      this.loading.set(false);
    }
  }

  async startEndpoint(req: StartDevApiRequest): Promise<DevApiEndpoint> {
    this.error.set(null);
    const created = await firstValueFrom(
      this.http.post<DevApiEndpoint>('/api/v1/dev-api/endpoints', req)
    );
    this.endpoints.update((list) => [...list.filter((e) => e.id !== created.id), created]);
    return created;
  }

  async refreshEndpoint(id: string): Promise<DevApiEndpoint> {
    this.error.set(null);
    const updated = await firstValueFrom(
      this.http.post<DevApiEndpoint>(`/api/v1/dev-api/endpoints/${encodeURIComponent(id)}/refresh`, {})
    );
    this.endpoints.update((list) => list.map((e) => (e.id === id ? updated : e)));
    return updated;
  }

  async stopEndpoint(id: string): Promise<void> {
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
    this.endpoints.set([]);
    this.loading.set(false);
    this.error.set(null);
  }
}
