import { Injectable, inject, signal } from '@angular/core';
import {
  CharsetInfo,
  DatabaseInfo,
  DatabaseObjects,
  DatabaseProgrammables,
} from '../models/database.model';
import { extractApiError } from './auth.service';
import { ConfigService } from './config.service';
import { DbApiService } from './db-api.service';

export interface PersistedConnectionDatabases {
  openedDatabases: string[];
  activeDatabase: string;
}

const CONNECTION_DBS_STORAGE_KEY = 'bayan:connection-dbs:v1';

function getStorageArea(scope: 'local' | 'session'): Storage | undefined {
  try {
    return scope === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function readPersistedDatabaseMap(scope: 'local' | 'session' = 'local'): Record<string, PersistedConnectionDatabases> {
  try {
    const raw = getStorageArea(scope)?.getItem(CONNECTION_DBS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, PersistedConnectionDatabases> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (!val || typeof val !== 'object') {
        continue;
      }
      const entry = val as { openedDatabases?: unknown; activeDatabase?: unknown };
      const opened = Array.isArray(entry.openedDatabases)
        ? dedupeStrings(entry.openedDatabases.filter((x): x is string => typeof x === 'string'))
        : [];
      const active =
        typeof entry.activeDatabase === 'string' && opened.includes(entry.activeDatabase)
          ? entry.activeDatabase
          : (opened[0] ?? '');
      out[key] = { openedDatabases: opened, activeDatabase: active };
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedDatabaseMap(
  map: Record<string, PersistedConnectionDatabases>,
  scope: 'local' | 'session' = 'local'
): void {
  try {
    getStorageArea(scope)?.setItem(CONNECTION_DBS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function readPersistedConnectionDatabases(
  persistenceKey: string,
  scope: 'local' | 'session' = 'local'
): PersistedConnectionDatabases | null {
  if (!persistenceKey) {
    return null;
  }
  const map = readPersistedDatabaseMap(scope);
  return map[persistenceKey] ?? null;
}

export function removePersistedConnectionDatabases(persistenceKey: string): void {
  if (!persistenceKey) {
    return;
  }
  for (const scope of ['local', 'session'] as const) {
    const map = readPersistedDatabaseMap(scope);
    if (persistenceKey in map) {
      delete map[persistenceKey];
      writePersistedDatabaseMap(map, scope);
    }
  }
}

function dedupeStrings(names: readonly string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    if (n && !seen.has(n)) {
      seen.add(n);
      unique.push(n);
    }
  }
  return unique;
}

@Injectable({ providedIn: 'root' })
export class SchemaStoreService {
  private readonly api = inject(DbApiService);
  private readonly configService = inject(ConfigService, { optional: true });

  private activeSessionId: string | null = null;
  private activePersistenceKey: string | null = null;
  private initialHydrationPending = false;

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
  readonly dropDbTargetRequest = signal<string | null>(null);

  requestOpenDbDialog(): void {
    this.openDbDialogSeq.update((n) => n + 1);
  }

  requestCreateDbDialog(): void {
    this.createDbDialogSeq.update((n) => n + 1);
  }

  requestDropDbDialog(targetDb?: string): void {
    this.dropDbTargetRequest.set(targetDb ?? null);
    this.dropDbDialogSeq.update((n) => n + 1);
  }

  private storageScope(): 'local' | 'session' {
    if (!this.configService) {
      return 'local';
    }
    const cfg = this.configService.config();
    if (!cfg || cfg.mode === 'server') {
      return 'session';
    }
    return 'local';
  }

  async activateSession(
    sessionId: string,
    persistenceKey: string,
    preferredDb?: string
  ): Promise<void> {
    this.activeSessionId = sessionId;
    this.activePersistenceKey = persistenceKey;
    this.resetSignals();
    this.initialHydrationPending = true;
    await this.loadDatabases(preferredDb);
  }

  clearServerModePersistedDatabases(): void {
    if (this.storageScope() !== 'session') {
      return;
    }
    try {
      getStorageArea('session')?.removeItem(CONNECTION_DBS_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  getOpenedDatabaseCount(persistenceKey: string): number {
    if (
      persistenceKey &&
      persistenceKey === this.activePersistenceKey &&
      this.databases().length > 0
    ) {
      return this.openedDatabases().length;
    }
    return (
      readPersistedConnectionDatabases(persistenceKey, this.storageScope())?.openedDatabases
        .length ?? 0
    );
  }

  async loadCharsets(): Promise<CharsetInfo[]> {
    if (this.charsets().length > 0) {
      return this.charsets();
    }
    const targetSessionId = this.activeSessionId;
    try {
      const list = await this.api.listCharsets();
      if (this.activeSessionId !== targetSessionId) {
        return [];
      }
      this.charsets.set(list);
      return list;
    } catch {
      return [];
    }
  }

  async loadDatabases(preferredDb?: string): Promise<void> {
    const targetSessionId = this.activeSessionId;
    const hydrating = this.initialHydrationPending;
    this.initialHydrationPending = false;

    this.loadingDatabases.set(true);
    this.error.set(null);
    try {
      const list = await this.api.listDatabases();
      if (this.activeSessionId !== targetSessionId) {
        return;
      }
      this.databases.set(list);

      const validNames = new Set(list.map((d) => d.name));
      let nextOpened: string[];
      let nextActive: string;

      if (hydrating) {
        const stored = this.activePersistenceKey
          ? readPersistedConnectionDatabases(this.activePersistenceKey, this.storageScope())
          : null;
        if (stored !== null) {
          nextOpened = stored.openedDatabases.filter((name) => validNames.has(name));
          nextActive = nextOpened.includes(stored.activeDatabase)
            ? stored.activeDatabase
            : (nextOpened[0] ?? '');
        } else if (preferredDb && validNames.has(preferredDb)) {
          nextOpened = [preferredDb];
          nextActive = preferredDb;
        } else {
          nextOpened = [];
          nextActive = '';
        }
      } else {
        nextOpened = this.openedDatabases().filter((name) => validNames.has(name));
        if (preferredDb && validNames.has(preferredDb)) {
          if (!nextOpened.includes(preferredDb)) {
            nextOpened.push(preferredDb);
          }
          nextActive = preferredDb;
          void this.refreshDatabase(preferredDb);
        } else {
          nextActive = nextOpened.includes(this.activeDatabase())
            ? this.activeDatabase()
            : (nextOpened[0] ?? '');
        }
      }

      this.openedDatabases.set(nextOpened);
      this.activeDatabase.set(nextActive);
      this.persistCurrentDatabases();

      for (const db of nextOpened) {
        if (!this.objectsByDb()[db]) {
          void this.loadObjects(db);
        }
        if (!this.programmablesByDb()[db]) {
          void this.loadProgrammables(db);
        }
      }
    } catch (err: unknown) {
      if (this.activeSessionId === targetSessionId) {
        this.error.set(extractApiError(err, 'Failed to load databases'));
      }
    } finally {
      if (this.activeSessionId === targetSessionId) {
        this.loadingDatabases.set(false);
      }
    }
  }

  setActiveDatabase(name: string): void {
    this.activeDatabase.set(name);
    this.persistCurrentDatabases();
  }

  openDatabase(name: string): void {
    if (!name) {
      return;
    }
    if (!this.openedDatabases().includes(name)) {
      this.openedDatabases.update((list) => [...list, name]);
    }
    this.activeDatabase.set(name);
    this.persistCurrentDatabases();
    void this.loadObjects(name);
    void this.loadProgrammables(name);
  }

  setOpenedDatabases(names: string[]): void {
    const unique = dedupeStrings(names);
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
    this.persistCurrentDatabases();
  }

  closeDatabase(name: string): void {
    const next = this.openedDatabases().filter((n) => n !== name);
    this.openedDatabases.set(next);
    if (this.activeDatabase() === name) {
      this.activeDatabase.set(next[0] ?? '');
    }
    this.persistCurrentDatabases();
  }

  async loadObjects(database: string, force = false): Promise<DatabaseObjects | null> {
    if (!database) {
      return null;
    }
    const cached = this.objectsByDb()[database];
    if (cached && !force) {
      return cached;
    }

    const targetSessionId = this.activeSessionId;
    this.loadingDb.update((m) => ({ ...m, [database]: true }));
    try {
      const objs = await this.api.listObjects(database);
      if (this.activeSessionId !== targetSessionId) {
        return null;
      }
      this.objectsByDb.update((m) => ({ ...m, [database]: objs }));
      return objs;
    } catch (err: unknown) {
      if (this.activeSessionId === targetSessionId) {
        this.error.set(extractApiError(err, `Failed to load objects for ${database}`));
      }
      return null;
    } finally {
      if (this.activeSessionId === targetSessionId) {
        this.loadingDb.update((m) => ({ ...m, [database]: false }));
      }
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

    const targetSessionId = this.activeSessionId;
    try {
      const progs = await this.api.listProgrammables(database);
      if (this.activeSessionId !== targetSessionId) {
        return null;
      }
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
    this.activeSessionId = null;
    this.activePersistenceKey = null;
    this.initialHydrationPending = false;
    this.resetSignals();
  }

  private resetSignals(): void {
    this.databases.set([]);
    this.openedDatabases.set([]);
    this.charsets.set([]);
    this.objectsByDb.set({});
    this.programmablesByDb.set({});
    this.loadingDb.set({});
    this.loadingDatabases.set(false);
    this.activeDatabase.set('');
    this.error.set(null);
  }

  private persistCurrentDatabases(): void {
    const key = this.activePersistenceKey;
    if (!key) {
      return;
    }
    const scope = this.storageScope();
    const map = readPersistedDatabaseMap(scope);
    const opened = dedupeStrings(this.openedDatabases());
    const active = opened.includes(this.activeDatabase())
      ? this.activeDatabase()
      : (opened[0] ?? '');
    map[key] = {
      openedDatabases: opened,
      activeDatabase: active,
    };
    writePersistedDatabaseMap(map, scope);
  }
}
