import { Injectable, inject, signal } from '@angular/core';
import {
  CharsetInfo,
  DatabaseInfo,
  DatabaseObjects,
  DatabaseProgrammables,
} from '../models/database.model';
import { extractApiError } from './auth.service';
import { DbApiService } from './db-api.service';

@Injectable({ providedIn: 'root' })
export class SchemaStoreService {
  private readonly api = inject(DbApiService);

  readonly databases = signal<DatabaseInfo[]>([]);
  readonly charsets = signal<CharsetInfo[]>([]);
  readonly loadingDatabases = signal(false);
  readonly error = signal<string | null>(null);

  readonly objectsByDb = signal<Record<string, DatabaseObjects>>({});
  readonly programmablesByDb = signal<Record<string, DatabaseProgrammables>>({});
  readonly loadingDb = signal<Record<string, boolean>>({});
  readonly activeDatabase = signal<string>('');

  async loadCharsets(): Promise<CharsetInfo[]> {
    if (this.charsets().length > 0) {
      return this.charsets();
    }
    try {
      const list = await this.api.listCharsets();
      this.charsets.set(list);
      return list;
    } catch {
      return [];
    }
  }

  async loadDatabases(preferredDb?: string): Promise<void> {
    this.loadingDatabases.set(true);
    this.error.set(null);
    try {
      const list = await this.api.listDatabases();
      this.databases.set(list);

      if (preferredDb && list.some((d) => d.name === preferredDb)) {
        this.activeDatabase.set(preferredDb);
        void this.refreshDatabase(preferredDb);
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

  async loadProgrammables(
    database: string,
    force = false
  ): Promise<DatabaseProgrammables | null> {
    if (!database) {
      return null;
    }
    const cached = this.programmablesByDb()[database];
    if (cached && !force) {
      return cached;
    }

    try {
      const progs = await this.api.listProgrammables(database);
      this.programmablesByDb.update((m) => ({ ...m, [database]: progs }));
      return progs;
    } catch {
      return null;
    }
  }

  async refreshDatabase(database: string): Promise<void> {
    await Promise.all([
      this.loadObjects(database, true),
      this.loadProgrammables(database, true),
    ]);
  }

  getEditorSchema(database: string): Record<string, readonly string[]> {
    return this.objectsByDb()[database]?.columns ?? {};
  }

  reset(): void {
    this.databases.set([]);
    this.charsets.set([]);
    this.objectsByDb.set({});
    this.programmablesByDb.set({});
    this.loadingDb.set({});
    this.activeDatabase.set('');
    this.error.set(null);
  }
}
