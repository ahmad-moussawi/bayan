import { Injectable, inject, signal } from '@angular/core';
import { DatabaseInfo, DatabaseObjects } from '../models/database.model';
import { extractApiError } from './auth.service';
import { DbApiService } from './db-api.service';

@Injectable({ providedIn: 'root' })
export class SchemaStoreService {
  private readonly api = inject(DbApiService);

  readonly databases = signal<DatabaseInfo[]>([]);
  readonly loadingDatabases = signal(false);
  readonly error = signal<string | null>(null);

  readonly objectsByDb = signal<Record<string, DatabaseObjects>>({});
  readonly loadingDb = signal<Record<string, boolean>>({});
  readonly activeDatabase = signal<string>('');

  async loadDatabases(preferredDb?: string): Promise<void> {
    this.loadingDatabases.set(true);
    this.error.set(null);
    try {
      const list = await this.api.listDatabases();
      this.databases.set(list);

      if (preferredDb && list.some((d) => d.name === preferredDb)) {
        this.activeDatabase.set(preferredDb);
        void this.loadObjects(preferredDb);
      } else if (!this.activeDatabase() && list.length > 0) {
        const firstUserDb =
          list.find(
            (d) =>
              d.name !== 'information_schema' &&
              d.name !== 'mysql' &&
              d.name !== 'performance_schema' &&
              d.name !== 'sys'
          )?.name ?? list[0].name;
        this.activeDatabase.set(firstUserDb);
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load databases'));
    } finally {
      this.loadingDatabases.set(false);
    }
  }

  async loadObjects(database: string, force = false): Promise<DatabaseObjects | null> {
    if (!database) {
      return null;
    }
    const cached = this.objectsByDb()[database];
    if (cached && !force) {
      return cached;
    }

    this.loadingDb.update((m) => ({ ...m, [database]: true }));
    try {
      const objs = await this.api.listObjects(database);
      this.objectsByDb.update((m) => ({ ...m, [database]: objs }));
      return objs;
    } catch (err: unknown) {
      this.error.set(extractApiError(err, `Failed to load objects for ${database}`));
      return null;
    } finally {
      this.loadingDb.update((m) => ({ ...m, [database]: false }));
    }
  }

  getEditorSchema(database: string): Record<string, readonly string[]> {
    return this.objectsByDb()[database]?.columns ?? {};
  }

  reset(): void {
    this.databases.set([]);
    this.objectsByDb.set({});
    this.loadingDb.set({});
    this.activeDatabase.set('');
    this.error.set(null);
  }
}
