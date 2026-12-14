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
  readonly openedDatabases = signal<string[]>([]);
  readonly charsets = signal<CharsetInfo[]>([]);
  readonly loadingDatabases = signal(false);
  readonly error = signal<string | null>(null);

  readonly objectsByDb = signal<Record<string, DatabaseObjects>>({});
  readonly programmablesByDb = signal<Record<string, DatabaseProgrammables>>({});
  readonly loadingDb = signal<Record<string, boolean>>({});
  readonly activeDatabase = signal<string>('');

  // Dialog trigger sequences so any toolbar/menu/explorer control can open DB dialogs.
  readonly openDbDialogSeq = signal(0);
  readonly createDbDialogSeq = signal(0);
  readonly dropDbDialogSeq = signal(0);

  requestOpenDbDialog(): void {
    this.openDbDialogSeq.update((n) => n + 1);
  }

  requestCreateDbDialog(): void {
    this.createDbDialogSeq.update((n) => n + 1);
  }

  requestDropDbDialog(): void {
    this.dropDbDialogSeq.update((n) => n + 1);
  }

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

      const validNames = new Set(list.map((d) => d.name));
      const nextOpened = this.openedDatabases().filter((name) => validNames.has(name));

      if (preferredDb && validNames.has(preferredDb)) {
        if (!nextOpened.includes(preferredDb)) {
          nextOpened.push(preferredDb);
        }
        this.openedDatabases.set(nextOpened);
        this.activeDatabase.set(preferredDb);
        void this.refreshDatabase(preferredDb);
      } else {
        this.openedDatabases.set(nextOpened);
        if (this.activeDatabase() && !nextOpened.includes(this.activeDatabase())) {
          this.activeDatabase.set(nextOpened[0] ?? '');
        }
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load databases'));
    } finally {
      this.loadingDatabases.set(false);
    }
  }

  openDatabase(name: string): void {
    if (!name) {
      return;
    }
    if (!this.openedDatabases().includes(name)) {
      this.openedDatabases.update((list) => [...list, name]);
    }
    this.activeDatabase.set(name);
    void this.loadObjects(name);
    void this.loadProgrammables(name);
  }

  setOpenedDatabases(names: string[]): void {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const n of names) {
      if (n && !seen.has(n)) {
        seen.add(n);
        unique.push(n);
      }
    }
    const prev = new Set(this.openedDatabases());
    this.openedDatabases.set(unique);

    for (const name of unique) {
      if (!prev.has(name)) {
        void this.loadObjects(name);
        void this.loadProgrammables(name);
      }
    }

    const active = this.activeDatabase();
    if (!unique.includes(active)) {
      this.activeDatabase.set(unique[0] ?? '');
    }
  }

  closeDatabase(name: string): void {
    const next = this.openedDatabases().filter((n) => n !== name);
    this.openedDatabases.set(next);
    if (this.activeDatabase() === name) {
      this.activeDatabase.set(next[0] ?? '');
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
    this.openedDatabases.set([]);
    this.charsets.set([]);
    this.objectsByDb.set({});
    this.programmablesByDb.set({});
    this.loadingDb.set({});
    this.activeDatabase.set('');
    this.error.set(null);
  }
}
