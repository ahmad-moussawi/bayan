import { Injectable, inject, signal } from '@angular/core';
import {
  CharsetInfo,
  DatabaseInfo,
  DatabaseObjects,
  DatabaseProgrammables,
} from '../models/database.model';
import { extractApiError } from './auth.service';
import { DbApiService } from './db-api.service';

export interface PersistedConnectionDatabases {
  openedDatabases: string[];
  activeDatabase: string;
}

interface SchemaSessionSnapshot {
  persistenceKey: string;
  databases: DatabaseInfo[];
  openedDatabases: string[];
  charsets: CharsetInfo[];
  objectsByDb: Record<string, DatabaseObjects>;
  programmablesByDb: Record<string, DatabaseProgrammables>;
  activeDatabase: string;
  error: string | null;
}

const CONNECTION_DBS_STORAGE_KEY = 'woodb:connection-dbs:v1';

function readPersistedDatabaseMap(): Record<string, PersistedConnectionDatabases> {
  try {
    const raw = globalThis.localStorage?.getItem(CONNECTION_DBS_STORAGE_KEY);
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

function writePersistedDatabaseMap(map: Record<string, PersistedConnectionDatabases>): void {
  try {
    globalThis.localStorage?.setItem(CONNECTION_DBS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function readPersistedConnectionDatabases(
  persistenceKey: string
): PersistedConnectionDatabases | null {
  if (!persistenceKey) {
    return null;
  }
  const map = readPersistedDatabaseMap();
  return map[persistenceKey] ?? null;
}

export function removePersistedConnectionDatabases(persistenceKey: string): void {
  if (!persistenceKey) {
    return;
  }
  const map = readPersistedDatabaseMap();
  if (persistenceKey in map) {
    delete map[persistenceKey];
    writePersistedDatabaseMap(map);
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

  private activeSessionId: string | null = null;
  private activePersistenceKey: string | null = null;
  private initialHydrationPending = false;
  private readonly snapshots = new Map<string, SchemaSessionSnapshot>();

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

  async activateSession(
    sessionId: string,
    persistenceKey: string,
    preferredDb?: string
  ): Promise<void> {
    if (this.activeSessionId && this.activeSessionId !== sessionId) {
      this.saveSnapshot(this.activeSessionId);
    }

    this.activeSessionId = sessionId;
    this.activePersistenceKey = persistenceKey;
    this.loadingDatabases.set(false);
    this.loadingDb.set({});

    const existing = this.snapshots.get(sessionId);
    if (existing) {
      this.databases.set(existing.databases);
      this.openedDatabases.set(existing.openedDatabases);
      this.charsets.set(existing.charsets);
      this.objectsByDb.set(existing.objectsByDb);
      this.programmablesByDb.set(existing.programmablesByDb);
      this.activeDatabase.set(existing.activeDatabase);
      this.error.set(existing.error);

      if (existing.databases.length > 0) {
        for (const db of existing.openedDatabases) {
          if (!existing.objectsByDb[db]) {
            void this.loadObjects(db);
          }
          if (!existing.programmablesByDb[db]) {
            void this.loadProgrammables(db);
          }
        }
        return;
      }

      this.initialHydrationPending = true;
      await this.loadDatabases(preferredDb);
      return;
    }

    this.resetSignals();
    this.initialHydrationPending = true;
    await this.loadDatabases(preferredDb);
  }

  removeSession(sessionId: string): void {
    this.snapshots.delete(sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = null;
      this.activePersistenceKey = null;
      this.initialHydrationPending = false;
      this.resetSignals();
    }
  }

  pruneSessions(validSessionIds: ReadonlySet<string>): void {
    for (const id of this.snapshots.keys()) {
      if (!validSessionIds.has(id)) {
        this.snapshots.delete(id);
      }
    }
  }

  clearAllSessions(): void {
    this.snapshots.clear();
    this.activeSessionId = null;
    this.activePersistenceKey = null;
    this.initialHydrationPending = false;
    this.resetSignals();
  }

  getOpenedDatabaseCount(sessionId: string | null, persistenceKey: string): number {
    if (sessionId && sessionId === this.activeSessionId && this.databases().length > 0) {
      return this.openedDatabases().length;
    }
    if (sessionId) {
      const snap = this.snapshots.get(sessionId);
      if (snap && snap.databases.length > 0) {
        return snap.openedDatabases.length;
      }
    }
    return readPersistedConnectionDatabases(persistenceKey)?.openedDatabases.length ?? 0;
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
          ? readPersistedConnectionDatabases(this.activePersistenceKey)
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
    if (this.activeSessionId) {
      this.snapshots.delete(this.activeSessionId);
    }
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

  private saveSnapshot(sessionId: string): void {
    this.snapshots.set(sessionId, {
      persistenceKey: this.activePersistenceKey ?? '',
      databases: this.databases(),
      openedDatabases: this.openedDatabases(),
      charsets: this.charsets(),
      objectsByDb: this.objectsByDb(),
      programmablesByDb: this.programmablesByDb(),
      activeDatabase: this.activeDatabase(),
      error: this.error(),
    });
  }

  private persistCurrentDatabases(): void {
    const key = this.activePersistenceKey;
    if (!key) {
      return;
    }
    const map = readPersistedDatabaseMap();
    const opened = dedupeStrings(this.openedDatabases());
    const active = opened.includes(this.activeDatabase())
      ? this.activeDatabase()
      : (opened[0] ?? '');
    map[key] = {
      openedDatabases: opened,
      activeDatabase: active,
    };
    writePersistedDatabaseMap(map);
  }
}
