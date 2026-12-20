import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ProgrammableKind } from '../models/database.model';
import { AuthService } from './auth.service';
import { ConfigService } from './config.service';

export type TableSubView = 'data' | 'structure' | 'operations';
export type DevApiDashboardTab = 'overview' | 'tables' | 'logs';
export type TransferMode = 'export' | 'import';
export type AdminSubView = 'metrics' | 'processes' | 'users' | 'variables';

const VALID_TABLE_SUB_VIEWS = new Set<string>(['data', 'structure', 'operations']);
const VALID_DEV_API_DASH_TABS = new Set<string>(['overview', 'tables', 'logs']);
const VALID_TRANSFER_MODES = new Set<string>(['export', 'import']);
const VALID_ADMIN_SUB_VIEWS = new Set<string>(['metrics', 'processes', 'users', 'variables']);
const VALID_PROGRAMMABLE_KINDS = new Set<string>([
  'view',
  'materialized_view',
  'procedure',
  'function',
  'trigger',
  'event',
]);

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: 'overview' | 'database' | 'table' | 'sql' | 'create-table' | 'programmable' | 'transfer' | 'admin' | 'dev-api';
  closable: boolean;
  pinned?: boolean;
  database?: string;
  schema?: string;
  table?: string;
  tables?: string[];
  initialSubView?: TableSubView;
  savedFilterId?: string;
  savedFilterApplySeq?: number;
  sql?: string;
  programmableKind?: ProgrammableKind;
  programmableName?: string;
  devApiEndpointId?: string;
  devApiDashboardTab?: DevApiDashboardTab;
  transferMode?: TransferMode;
  adminSubView?: AdminSubView;
}

export interface PersistedWorkspaceState {
  tabs: WorkspaceTab[];
  activeTabId?: string;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
}

const WORKSPACE_STORAGE_KEY = 'bayan:workspace:v1';
const MAX_PERSISTED_TABS = 50;
const MAX_PERSISTED_SQL_LENGTH = 100_000;
const SQL_PERSIST_DEBOUNCE_MS = 150;

function getStorageArea(scope: 'local' | 'session'): Storage | undefined {
  try {
    return scope === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function readPersistedWorkspaceMap(
  scope: 'local' | 'session' = 'local'
): Record<string, PersistedWorkspaceState> {
  try {
    const raw = getStorageArea(scope)?.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, PersistedWorkspaceState> = {};
    for (const [key, val] of Object.entries(parsed)) {
      const sanitized = sanitizePersistedState(val);
      if (sanitized) {
        out[key] = sanitized;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedWorkspaceMap(
  map: Record<string, PersistedWorkspaceState>,
  scope: 'local' | 'session' = 'local'
): void {
  try {
    getStorageArea(scope)?.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function removePersistedWorkspace(persistenceKey: string): void {
  if (!persistenceKey) {
    return;
  }
  for (const scope of ['local', 'session'] as const) {
    const map = readPersistedWorkspaceMap(scope);
    if (persistenceKey in map) {
      delete map[persistenceKey];
      writePersistedWorkspaceMap(map, scope);
    }
  }
}

function sanitizeTab(raw: unknown): WorkspaceTab | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const t = raw as Partial<WorkspaceTab>;
  if (typeof t.id !== 'string' || !t.id || typeof t.title !== 'string' || typeof t.kind !== 'string') {
    return null;
  }

  const base: WorkspaceTab = {
    id: t.id,
    title: t.title,
    kind: t.kind,
    closable: typeof t.closable === 'boolean' ? t.closable : true,
  };
  if (t.pinned === true && base.closable) {
    base.pinned = true;
  }
  if (typeof t.database === 'string' && t.database) {
    base.database = t.database;
  }
  if (typeof t.schema === 'string' && t.schema) {
    base.schema = t.schema;
  }
  if (typeof t.table === 'string' && t.table) {
    base.table = t.table;
  }
  if (Array.isArray(t.tables)) {
    const cleanTables = t.tables.filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (cleanTables.length > 0) {
      base.tables = cleanTables;
    }
  }

  switch (t.kind) {
    case 'overview':
      return base;
    case 'database':
      return base.database ? base : null;
    case 'table':
      if (!base.database || !base.table) {
        return null;
      }
      base.initialSubView =
        typeof t.initialSubView === 'string' && VALID_TABLE_SUB_VIEWS.has(t.initialSubView)
          ? (t.initialSubView as TableSubView)
          : 'data';
      if (typeof t.savedFilterId === 'string' && t.savedFilterId) {
        base.savedFilterId = t.savedFilterId;
        base.savedFilterApplySeq =
          typeof t.savedFilterApplySeq === 'number' && Number.isFinite(t.savedFilterApplySeq) && t.savedFilterApplySeq > 0
            ? Math.floor(t.savedFilterApplySeq)
            : 1;
      }
      return base;
    case 'create-table':
      return base.database ? base : null;
    case 'programmable':
      if (
        !base.database ||
        typeof t.programmableName !== 'string' ||
        !t.programmableName ||
        typeof t.programmableKind !== 'string' ||
        !VALID_PROGRAMMABLE_KINDS.has(t.programmableKind)
      ) {
        return null;
      }
      base.programmableKind = t.programmableKind as ProgrammableKind;
      base.programmableName = t.programmableName;
      return base;
    case 'sql': {
      const sqlText = typeof t.sql === 'string' ? t.sql : '';
      base.sql =
        sqlText.length > MAX_PERSISTED_SQL_LENGTH
          ? sqlText.slice(0, MAX_PERSISTED_SQL_LENGTH)
          : sqlText;
      return base;
    }
    case 'dev-api':
      if (typeof t.devApiEndpointId === 'string' && t.devApiEndpointId) {
        base.devApiEndpointId = t.devApiEndpointId;
      }
      if (
        typeof t.devApiDashboardTab === 'string' &&
        VALID_DEV_API_DASH_TABS.has(t.devApiDashboardTab)
      ) {
        base.devApiDashboardTab = t.devApiDashboardTab as DevApiDashboardTab;
      }
      return base;
    case 'transfer':
      base.transferMode =
        typeof t.transferMode === 'string' && VALID_TRANSFER_MODES.has(t.transferMode)
          ? (t.transferMode as TransferMode)
          : 'export';
      return base;
    case 'admin':
      base.adminSubView =
        typeof t.adminSubView === 'string' && VALID_ADMIN_SUB_VIEWS.has(t.adminSubView)
          ? (t.adminSubView as AdminSubView)
          : 'metrics';
      return base;
    default:
      return null;
  }
}

function sanitizePersistedState(raw: unknown): PersistedWorkspaceState | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const entry = raw as Partial<PersistedWorkspaceState>;
  const seen = new Set<string>();
  const tabs: WorkspaceTab[] = [];
  if (Array.isArray(entry.tabs)) {
    for (const item of entry.tabs) {
      if (tabs.length >= MAX_PERSISTED_TABS) {
        break;
      }
      const clean = sanitizeTab(item);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        tabs.push(clean);
      }
    }
  }
  const activeTabId =
    typeof entry.activeTabId === 'string' && seen.has(entry.activeTabId)
      ? entry.activeTabId
      : undefined;
  return {
    tabs,
    activeTabId,
    leftPanelOpen: typeof entry.leftPanelOpen === 'boolean' ? entry.leftPanelOpen : true,
    rightPanelOpen: typeof entry.rightPanelOpen === 'boolean' ? entry.rightPanelOpen : false,
  };
}

function isSqlOnlyTabChange(prev: WorkspaceTab[], next: WorkspaceTab[]): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  let sqlChanged = false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (a === b) {
      continue;
    }
    if (a.id !== b.id || a.kind !== b.kind || a.title !== b.title) {
      return false;
    }
    if (a.kind !== 'sql' || b.kind !== 'sql') {
      return false;
    }
    if (
      a.closable !== b.closable ||
      a.pinned !== b.pinned ||
      a.database !== b.database ||
      a.schema !== b.schema
    ) {
      return false;
    }
    if (a.sql !== b.sql) {
      sqlChanged = true;
    }
  }
  return sqlChanged;
}

const DEFAULT_MYSQL_SQL = `-- Bayan SQL Editor
-- Press Cmd/Ctrl+Enter or click Run Query to execute

SELECT VERSION() AS server_version, DATABASE() AS current_db;
`;

const DEFAULT_POSTGRES_SQL = `-- Bayan SQL Editor
-- Press Cmd/Ctrl+Enter or click Run Query to execute

SELECT version() AS server_version, current_database() AS current_db;
`;

const DEFAULT_SQLITE_SQL = `-- Bayan SQL Editor
-- Press Cmd/Ctrl+Enter or click Run Query to execute

SELECT sqlite_version() AS server_version;
`;

const DEFAULT_SQL_RESULT_HEIGHT = 260;
const MIN_SQL_RESULT_HEIGHT = 120;
const MAX_SQL_RESULT_HEIGHT = 640;
const SQL_RESULT_HEIGHT_KEY = 'bayan:sql-result-height';

const DEFAULT_RIGHT_PANEL_WIDTH = 320;
const MIN_RIGHT_PANEL_WIDTH = 240;
const MAX_RIGHT_PANEL_WIDTH = 720;
const RIGHT_PANEL_WIDTH_KEY = 'bayan:right-panel-width';

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readStoredDimension(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) {
      return fallback;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return clampNumber(parsed, min, max);
  } catch {
    return fallback;
  }
}

function writeStoredDimension(key: string, value: number): void {
  try {
    globalThis.localStorage?.setItem(key, String(value));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function createDefaultTabs(): WorkspaceTab[] {
  return [];
}

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  private readonly authService = inject(AuthService, { optional: true });
  private readonly configService = inject(ConfigService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private nextSqlCounter = 1;
  private nextTabCounter = 1;
  private nextFilterApplySeq = 1;
  private activePersistenceKey: string | null = null;
  private restoring = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPersistedSnapshot: PersistedWorkspaceState | null = null;

  readonly tabs = signal<WorkspaceTab[]>(createDefaultTabs());

  readonly activeTabId = signal<string | undefined>(undefined);
  readonly activeTab = computed(() => {
    const id = this.activeTabId();
    return id ? this.tabs().find((t) => t.id === id) : undefined;
  });
  readonly leftPanelOpen = signal(true);
  readonly rightPanelOpen = signal(false);
  readonly sqlResultHeight = signal<number>(
    readStoredDimension(
      SQL_RESULT_HEIGHT_KEY,
      DEFAULT_SQL_RESULT_HEIGHT,
      MIN_SQL_RESULT_HEIGHT,
      MAX_SQL_RESULT_HEIGHT
    )
  );
  readonly rightPanelWidth = signal<number>(
    readStoredDimension(
      RIGHT_PANEL_WIDTH_KEY,
      DEFAULT_RIGHT_PANEL_WIDTH,
      MIN_RIGHT_PANEL_WIDTH,
      MAX_RIGHT_PANEL_WIDTH
    )
  );

  constructor() {
    effect(() => {
      const tabs = this.tabs();
      const activeTabId = this.activeTabId();
      const leftPanelOpen = this.leftPanelOpen();
      const rightPanelOpen = this.rightPanelOpen();

      untracked(() => {
        if (!this.activePersistenceKey || this.restoring) {
          return;
        }
        const next: PersistedWorkspaceState = {
          tabs,
          activeTabId,
          leftPanelOpen,
          rightPanelOpen,
        };
        const prev = this.lastPersistedSnapshot;
        const sqlOnly =
          prev !== null &&
          prev.activeTabId === next.activeTabId &&
          prev.leftPanelOpen === next.leftPanelOpen &&
          prev.rightPanelOpen === next.rightPanelOpen &&
          isSqlOnlyTabChange(prev.tabs, next.tabs);

        if (sqlOnly) {
          this.schedulePersist(next);
        } else {
          this.cancelPendingPersist();
          this.persistNow(this.activePersistenceKey, next);
        }
      });
    });

    if (typeof window !== 'undefined') {
      const flushHandler = () => this.flushPendingPersist();
      window.addEventListener('pagehide', flushHandler);
      window.addEventListener('beforeunload', flushHandler);
      this.destroyRef.onDestroy(() => {
        window.removeEventListener('pagehide', flushHandler);
        window.removeEventListener('beforeunload', flushHandler);
        this.cancelPendingPersist();
      });
    } else {
      this.destroyRef.onDestroy(() => this.cancelPendingPersist());
    }
  }

  private storageScope(): 'local' | 'session' {
    return this.configService?.config()?.mode === 'server' ? 'session' : 'local';
  }

  private schedulePersist(state: PersistedWorkspaceState): void {
    this.cancelPendingPersist();
    this.lastPersistedSnapshot = state;
    const key = this.activePersistenceKey;
    if (!key) {
      return;
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      if (this.activePersistenceKey === key) {
        this.persistNow(key, {
          tabs: this.tabs(),
          activeTabId: this.activeTabId(),
          leftPanelOpen: this.leftPanelOpen(),
          rightPanelOpen: this.rightPanelOpen(),
        });
      }
    }, SQL_PERSIST_DEBOUNCE_MS);
  }

  private cancelPendingPersist(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  private flushPendingPersist(): void {
    if (this.persistTimer !== null && this.activePersistenceKey) {
      const key = this.activePersistenceKey;
      this.cancelPendingPersist();
      this.persistNow(key, {
        tabs: this.tabs(),
        activeTabId: this.activeTabId(),
        leftPanelOpen: this.leftPanelOpen(),
        rightPanelOpen: this.rightPanelOpen(),
      });
    }
  }

  private persistNow(key: string, state: PersistedWorkspaceState): void {
    const clean = sanitizePersistedState(state);
    if (!clean) {
      return;
    }
    this.lastPersistedSnapshot = {
      ...state,
      tabs: state.tabs,
    };
    const scope = this.storageScope();
    const map = readPersistedWorkspaceMap(scope);
    map[key] = clean;
    writePersistedWorkspaceMap(map, scope);
  }

  activateSession(persistenceKey: string): boolean {
    this.flushPendingPersist();
    this.activePersistenceKey = persistenceKey || null;
    this.restoring = true;
    try {
      this.nextSqlCounter = 1;
      this.nextTabCounter = 1;
      this.nextFilterApplySeq = 1;
      this.lastPersistedSnapshot = null;

      const scope = this.storageScope();
      const restored = persistenceKey ? (readPersistedWorkspaceMap(scope)[persistenceKey] ?? null) : null;
      if (restored) {
        let maxSql = 0;
        let maxFilterSeq = 0;
        for (const tab of restored.tabs) {
          const match = /^sql-(\d+)$/.exec(tab.id);
          if (match) {
            const n = Number(match[1]);
            if (Number.isFinite(n) && n > maxSql) {
              maxSql = n;
            }
          }
          if (tab.savedFilterApplySeq && tab.savedFilterApplySeq > maxFilterSeq) {
            maxFilterSeq = tab.savedFilterApplySeq;
          }
        }
        this.nextSqlCounter = maxSql + 1;
        this.nextFilterApplySeq = maxFilterSeq + 1;
        this.tabs.set(restored.tabs);
        this.activeTabId.set(restored.activeTabId);
        this.leftPanelOpen.set(restored.leftPanelOpen);
        this.rightPanelOpen.set(restored.rightPanelOpen);
        this.lastPersistedSnapshot = restored;
        return true;
      }

      this.tabs.set(createDefaultTabs());
      this.activeTabId.set(undefined);
      this.leftPanelOpen.set(true);
      this.rightPanelOpen.set(false);
      this.lastPersistedSnapshot = {
        tabs: [],
        activeTabId: undefined,
        leftPanelOpen: true,
        rightPanelOpen: false,
      };
      return false;
    } finally {
      this.restoring = false;
    }
  }

  clearServerModePersistedWorkspace(): void {
    if (this.storageScope() !== 'session') {
      return;
    }
    try {
      getStorageArea('session')?.removeItem(WORKSPACE_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }

  setSqlResultHeight(height: number): void {
    const next = clampNumber(height, MIN_SQL_RESULT_HEIGHT, MAX_SQL_RESULT_HEIGHT);
    this.sqlResultHeight.set(next);
    writeStoredDimension(SQL_RESULT_HEIGHT_KEY, next);
  }

  resetSqlResultHeight(): void {
    this.setSqlResultHeight(DEFAULT_SQL_RESULT_HEIGHT);
  }

  setRightPanelWidth(width: number): void {
    const next = clampNumber(width, MIN_RIGHT_PANEL_WIDTH, MAX_RIGHT_PANEL_WIDTH);
    this.rightPanelWidth.set(next);
    writeStoredDimension(RIGHT_PANEL_WIDTH_KEY, next);
  }

  resetRightPanelWidth(): void {
    this.setRightPanelWidth(DEFAULT_RIGHT_PANEL_WIDTH);
  }

  toggleLeftPanel(): void {
    this.leftPanelOpen.update((open) => !open);
  }

  toggleRightPanel(): void {
    this.rightPanelOpen.update((open) => !open);
  }

  private uniqueTabId(base: string): string {
    const existingIds = new Set(this.tabs().map((t) => t.id));
    if (!existingIds.has(base)) {
      return base;
    }
    let candidate = `${base}#${this.nextTabCounter++}`;
    while (existingIds.has(candidate)) {
      candidate = `${base}#${this.nextTabCounter++}`;
    }
    return candidate;
  }

  openOverviewTab(title = 'Server'): void {
    const existing = this.tabs().find((t) => t.kind === 'overview');
    if (existing) {
      this.activeTabId.set(existing.id);
      return;
    }
    const id = this.uniqueTabId('overview');
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title,
        kind: 'overview',
        closable: true,
      },
    ]);
    this.activeTabId.set(id);
  }

  openDatabaseTab(database: string): void {
    const existing = this.tabs().find((t) => t.kind === 'database' && t.database === database);
    if (existing) {
      this.activeTabId.set(existing.id);
      return;
    }
    const id = this.uniqueTabId(`database:${database}`);
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title: database,
        kind: 'database',
        closable: true,
        database,
      },
    ]);
    this.activeTabId.set(id);
  }

  openTableTab(
    database: string,
    table: string,
    subView?: TableSubView,
    schema?: string
  ): void {
    const existing = this.tabs().find(
      (t) =>
        t.kind === 'table' &&
        t.database === database &&
        (t.schema ?? '') === (schema ?? '') &&
        t.table === table
    );
    if (!existing) {
      const key = schema ? `${database}.${schema}.${table}` : `${database}.${table}`;
      const id = this.uniqueTabId(`table:${key}`);
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: table,
          kind: 'table',
          closable: true,
          database,
          schema,
          table,
          initialSubView: subView ?? 'data',
        },
      ]);
      this.activeTabId.set(id);
      return;
    }
    if (subView) {
      this.tabs.update((list) =>
        list.map((t) => (t.id === existing.id ? { ...t, initialSubView: subView } : t))
      );
    }
    this.activeTabId.set(existing.id);
  }

  updateTableSubView(tabId: string, subView: TableSubView): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.id === tabId && t.kind === 'table' && t.initialSubView !== subView
          ? { ...t, initialSubView: subView }
          : t
      )
    );
  }

  openTableWithFilter(
    database: string,
    table: string,
    savedFilterId: string,
    schema?: string
  ): void {
    const seq = this.nextFilterApplySeq++;
    const existing = this.tabs().find(
      (t) =>
        t.kind === 'table' &&
        t.database === database &&
        (t.schema ?? '') === (schema ?? '') &&
        t.table === table
    );
    if (!existing) {
      const key = schema ? `${database}.${schema}.${table}` : `${database}.${table}`;
      const id = this.uniqueTabId(`table:${key}`);
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: table,
          kind: 'table',
          closable: true,
          database,
          schema,
          table,
          initialSubView: 'data',
          savedFilterId,
          savedFilterApplySeq: seq,
        },
      ]);
      this.activeTabId.set(id);
      return;
    }
    this.tabs.update((list) =>
      list.map((t) =>
        t.id === existing.id
          ? {
              ...t,
              initialSubView: 'data',
              savedFilterId,
              savedFilterApplySeq: seq,
            }
          : t
      )
    );
    this.activeTabId.set(existing.id);
  }

  navigateTabToOverview(tabId: string, title = 'Server'): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.id === tabId
          ? {
              ...t,
              kind: 'overview',
              title,
              database: undefined,
              schema: undefined,
              table: undefined,
              initialSubView: undefined,
            }
          : t
      )
    );
    this.activeTabId.set(tabId);
  }

  navigateTabToDatabase(tabId: string, database: string): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.id === tabId
          ? {
              ...t,
              kind: 'database',
              title: database,
              database,
              schema: undefined,
              table: undefined,
              initialSubView: undefined,
            }
          : t
      )
    );
    this.activeTabId.set(tabId);
  }

  navigateTabToTable(
    tabId: string,
    database: string,
    table: string,
    subView?: 'data' | 'structure' | 'operations',
    schema?: string
  ): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.id === tabId
          ? {
              ...t,
              kind: 'table',
              title: table,
              database,
              schema,
              table,
              initialSubView: subView,
            }
          : t
      )
    );
    this.activeTabId.set(tabId);
  }

  openCreateTableTab(database: string, schema?: string): void {
    const id = `create-table:${database}:${schema ?? ''}:${Date.now()}`;
    const label = schema ? `${database}.${schema}` : database;
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title: `New Table (${label})`,
        kind: 'create-table',
        closable: true,
        database,
        schema,
      },
    ]);
    this.activeTabId.set(id);
  }

  openOrFocusCreateTableTab(database: string, schema?: string): void {
    const existing = this.tabs().find(
      (t) =>
        t.kind === 'create-table' &&
        t.database === database &&
        (t.schema ?? '') === (schema ?? '')
    );
    if (existing) {
      this.activeTabId.set(existing.id);
      return;
    }
    this.openCreateTableTab(database, schema);
  }

  openProgrammableTab(
    database: string,
    kind: ProgrammableKind,
    name: string,
    schema?: string,
    table?: string
  ): void {
    const tablePart = table ? `${table}.` : '';
    const id = schema
      ? `prog:${database}.${schema}.${kind}.${tablePart}${name}`
      : `prog:${database}.${kind}.${tablePart}${name}`;
    const existing = this.tabs().find((t) => t.id === id);
    if (!existing) {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: name,
          kind: 'programmable',
          closable: true,
          database,
          schema,
          table,
          programmableKind: kind,
          programmableName: name,
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  openTransferTab(
    database?: string,
    table?: string,
    tables?: string[],
    schema?: string,
    mode?: TransferMode
  ): void {
    const id = 'transfer';
    const nextTables = tables && tables.length > 0 ? [...tables] : undefined;
    const existing = this.tabs().find((t) => t.id === id);
    if (existing) {
      this.tabs.update((list) =>
        list.map((t) =>
          t.id === id
            ? {
                ...t,
                database: database ?? t.database,
                schema: schema ?? t.schema,
                table: table ?? t.table,
                tables: nextTables ?? t.tables,
                transferMode: mode ?? t.transferMode ?? 'export',
              }
            : t
        )
      );
    } else {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: 'Import / Export',
          kind: 'transfer',
          closable: true,
          database,
          schema,
          table,
          tables: nextTables,
          transferMode: mode ?? 'export',
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  updateTransferMode(mode: TransferMode): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.kind === 'transfer' && t.transferMode !== mode ? { ...t, transferMode: mode } : t
      )
    );
  }

  openAdminTab(subView?: AdminSubView): void {
    const id = 'admin';
    const existing = this.tabs().find((t) => t.id === id);
    if (existing) {
      if (subView && existing.adminSubView !== subView) {
        this.tabs.update((list) =>
          list.map((t) => (t.id === id ? { ...t, adminSubView: subView } : t))
        );
      }
    } else {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: 'Server Admin',
          kind: 'admin',
          closable: true,
          adminSubView: subView ?? 'metrics',
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  updateAdminSubView(subView: AdminSubView): void {
    this.tabs.update((list) =>
      list.map((t) =>
        t.kind === 'admin' && t.adminSubView !== subView ? { ...t, adminSubView: subView } : t
      )
    );
  }

  openDevApiTab(
    database?: string,
    schema?: string,
    endpointId?: string,
    dashboardTab?: DevApiDashboardTab
  ): void {
    const explicitEndpoint = arguments.length >= 3;
    const id = 'dev-api';
    const existing = this.tabs().find((t) => t.id === id);
    if (existing) {
      this.tabs.update((list) =>
        list.map((t) =>
          t.id === id
            ? {
                ...t,
                database: database ?? t.database,
                schema: database !== undefined ? schema : (schema ?? t.schema),
                devApiEndpointId: explicitEndpoint ? endpointId : t.devApiEndpointId,
                devApiDashboardTab: explicitEndpoint
                  ? (endpointId ? (dashboardTab ?? 'overview') : undefined)
                  : t.devApiDashboardTab,
              }
            : t
        )
      );
    } else {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: 'API Server',
          kind: 'dev-api',
          closable: true,
          database,
          schema,
          devApiEndpointId: explicitEndpoint ? endpointId : undefined,
          devApiDashboardTab:
            explicitEndpoint && endpointId ? (dashboardTab ?? 'overview') : undefined,
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  updateDevApiState(endpointId?: string, dashboardTab?: DevApiDashboardTab): void {
    const nextDashTab = endpointId ? (dashboardTab ?? 'overview') : undefined;
    this.tabs.update((list) =>
      list.map((t) =>
        t.kind === 'dev-api' &&
        (t.devApiEndpointId !== endpointId || t.devApiDashboardTab !== nextDashTab)
          ? { ...t, devApiEndpointId: endpointId, devApiDashboardTab: nextDashTab }
          : t
      )
    );
  }

  addSqlTab(database?: string, initialSQL?: string, schema?: string): void {
    const num = this.nextSqlCounter++;
    const id = `sql-${num}`;
    const eng = this.authService?.session()?.engine;
    const defaultSql =
      eng === 'postgres'
        ? DEFAULT_POSTGRES_SQL
        : eng === 'sqlite'
          ? DEFAULT_SQLITE_SQL
          : DEFAULT_MYSQL_SQL;
    const fallbackSql = num === 1 ? defaultSql : `-- SQL Query ${num}\nSELECT 1;\n`;
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title: `SQL Query ${num}`,
        kind: 'sql',
        closable: true,
        database,
        schema,
        sql: initialSQL ?? fallbackSql,
      },
    ]);
    this.activeTabId.set(id);
  }

  openOrFocusSqlTab(id: string, database?: string, schema?: string): void {
    const existing = this.tabs().find((t) => t.kind === 'sql' && t.id === id);
    if (existing) {
      this.activeTabId.set(existing.id);
      return;
    }
    const match = /^sql-(\d+)$/.exec(id);
    const num = match ? Number(match[1]) : null;
    if (num !== null && Number.isFinite(num) && num >= this.nextSqlCounter) {
      this.nextSqlCounter = num + 1;
    }
    const eng = this.authService?.session()?.engine;
    const defaultSql =
      eng === 'postgres'
        ? DEFAULT_POSTGRES_SQL
        : eng === 'sqlite'
          ? DEFAULT_SQLITE_SQL
          : DEFAULT_MYSQL_SQL;
    const title = num !== null ? `SQL Query ${num}` : `SQL Query (${id})`;
    const fallbackSql = num === 1 ? defaultSql : `-- ${title}\nSELECT 1;\n`;
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title,
        kind: 'sql',
        closable: true,
        database,
        schema,
        sql: fallbackSql,
      },
    ]);
    this.activeTabId.set(id);
  }

  canCloseTab(id: string): boolean {
    const tab = this.tabs().find((t) => t.id === id);
    return !!tab && tab.closable && !tab.pinned;
  }

  canCloseOtherTabs(id: string): boolean {
    return this.tabs().some((t) => t.id !== id && t.closable && !t.pinned);
  }

  canCloseTabsToRight(id: string): boolean {
    const current = this.tabs();
    const idx = current.findIndex((t) => t.id === id);
    if (idx === -1) {
      return false;
    }
    return current.some((t, i) => i > idx && t.closable && !t.pinned);
  }

  canCloseTabsToLeft(id: string): boolean {
    const current = this.tabs();
    const idx = current.findIndex((t) => t.id === id);
    if (idx === -1) {
      return false;
    }
    return current.some((t, i) => i < idx && t.closable && !t.pinned);
  }

  canCloseAllTabs(): boolean {
    return this.tabs().some((t) => t.closable && !t.pinned);
  }

  pinTab(id: string): void {
    const current = this.tabs();
    const index = current.findIndex((t) => t.id === id);
    if (index === -1 || !current[index].closable || current[index].pinned) {
      return;
    }

    const updatedTab: WorkspaceTab = { ...current[index], pinned: true };
    const rest = current.filter((t) => t.id !== id);
    const insertIdx = this.findPinnedBoundaryIndex(rest);
    const next = [...rest.slice(0, insertIdx), updatedTab, ...rest.slice(insertIdx)];
    this.tabs.set(next);
  }

  unpinTab(id: string): void {
    const current = this.tabs();
    const index = current.findIndex((t) => t.id === id);
    if (index === -1 || !current[index].pinned) {
      return;
    }

    const updatedTab: WorkspaceTab = { ...current[index], pinned: false };
    const rest = current.filter((t) => t.id !== id);
    const insertIdx = this.findPinnedBoundaryIndex(rest);
    const next = [...rest.slice(0, insertIdx), updatedTab, ...rest.slice(insertIdx)];
    this.tabs.set(next);
  }

  togglePinTab(id: string): void {
    const tab = this.tabs().find((t) => t.id === id);
    if (!tab) {
      return;
    }
    if (tab.pinned) {
      this.unpinTab(id);
    } else {
      this.pinTab(id);
    }
  }

  duplicateTab(id: string): void {
    const current = this.tabs();
    const index = current.findIndex((t) => t.id === id);
    if (index === -1) {
      return;
    }
    const source = current[index];
    if (source.kind !== 'sql') {
      return;
    }

    const num = this.nextSqlCounter++;
    const newId = `sql-${num}`;
    const copy: WorkspaceTab = {
      id: newId,
      title: `SQL Query ${num}`,
      kind: 'sql',
      closable: true,
      pinned: false,
      database: source.database,
      schema: source.schema,
      sql: source.sql,
    };

    const insertIdx = source.pinned
      ? this.findPinnedBoundaryIndex(current)
      : index + 1;
    const next = [...current.slice(0, insertIdx), copy, ...current.slice(insertIdx)];
    this.tabs.set(next);
    this.activeTabId.set(newId);
  }

  closeTab(id: string): void {
    const current = this.tabs();
    const index = current.findIndex((t) => t.id === id);
    if (index === -1 || !current[index].closable || current[index].pinned) {
      return;
    }

    const updated = current.filter((t) => t.id !== id);
    this.tabs.set(updated);

    if (this.activeTabId() === id) {
      const fallback = updated[Math.max(0, index - 1)]?.id;
      this.activeTabId.set(fallback);
    }
  }

  closeOtherTabs(id: string): void {
    const current = this.tabs();
    if (!current.some((t) => t.id === id)) {
      return;
    }
    const remaining = current.filter((t) => t.id === id || !t.closable || t.pinned);
    this.tabs.set(remaining);

    const active = this.activeTabId();
    if (!active || !remaining.some((t) => t.id === active)) {
      this.activeTabId.set(id);
    }
  }

  closeTabsToRight(id: string): void {
    const current = this.tabs();
    const idx = current.findIndex((t) => t.id === id);
    if (idx === -1) {
      return;
    }
    const remaining = current.filter((t, i) => i <= idx || !t.closable || t.pinned);
    this.tabs.set(remaining);

    const active = this.activeTabId();
    if (!active || !remaining.some((t) => t.id === active)) {
      this.activeTabId.set(id);
    }
  }

  closeTabsToLeft(id: string): void {
    const current = this.tabs();
    const idx = current.findIndex((t) => t.id === id);
    if (idx === -1) {
      return;
    }
    const remaining = current.filter((t, i) => i >= idx || !t.closable || t.pinned);
    this.tabs.set(remaining);

    const active = this.activeTabId();
    if (!active || !remaining.some((t) => t.id === active)) {
      this.activeTabId.set(id);
    }
  }

  closeAllTabs(): void {
    const remaining = this.tabs().filter((t) => !t.closable || t.pinned);
    this.tabs.set(remaining);

    const active = this.activeTabId();
    if (!active || !remaining.some((t) => t.id === active)) {
      this.activeTabId.set(remaining[remaining.length - 1]?.id);
    }
  }

  private findPinnedBoundaryIndex(tabs: readonly WorkspaceTab[]): number {
    let idx = 0;
    while (idx < tabs.length && (!tabs[idx].closable || tabs[idx].pinned)) {
      idx++;
    }
    return idx;
  }

  closeTableTab(database: string, table: string, schema?: string): void {
    const matches = this.tabs().filter(
      (t) =>
        t.kind === 'table' &&
        t.database === database &&
        t.table === table &&
        (!schema || (t.schema ?? '') === schema)
    );
    for (const tab of matches) {
      this.closeTab(tab.id);
    }
  }

  renameTableTab(database: string, oldTable: string, newTable: string, schema?: string): void {
    this.tabs.update((list) =>
      list.map((tab) =>
        tab.kind === 'table' &&
        tab.database === database &&
        tab.table === oldTable &&
        (!schema || (tab.schema ?? '') === schema)
          ? { ...tab, title: newTable, table: newTable }
          : tab
      )
    );
  }

  closeTabsForSchema(database: string, schema: string): void {
    const remaining = this.tabs().filter(
      (t) =>
        !(
          (t.kind === 'table' || t.kind === 'create-table' || t.kind === 'programmable') &&
          t.database === database &&
          (t.schema ?? '') === schema
        )
    );
    this.tabs.set(remaining);
    if (!remaining.some((t) => t.id === this.activeTabId())) {
      this.activeTabId.set(remaining[0]?.id);
    }
  }

  closeTabsForDatabase(database: string): void {
    const remaining = this.tabs().filter(
      (t) =>
        !(
          (t.kind === 'database' ||
            t.kind === 'table' ||
            t.kind === 'create-table' ||
            t.kind === 'programmable') &&
          t.database === database
        )
    );
    this.tabs.set(remaining);
    if (!remaining.some((t) => t.id === this.activeTabId())) {
      this.activeTabId.set(remaining[0]?.id);
    }
  }

  updateSql(id: string, sql: string): void {
    this.tabs.update((list) =>
      list.map((tab) => (tab.id === id ? { ...tab, sql } : tab))
    );
  }

  updateSqlDatabase(id: string, database: string): void {
    this.tabs.update((list) =>
      list.map((tab) => (tab.id === id ? { ...tab, database } : tab))
    );
  }

  updateSqlSchema(id: string, schema: string): void {
    this.tabs.update((list) =>
      list.map((tab) => (tab.id === id ? { ...tab, schema: schema || undefined } : tab))
    );
  }

  resetOnDisconnect(): void {
    this.activePersistenceKey = null;
    this.cancelPendingPersist();
    this.lastPersistedSnapshot = null;
    this.tabs.set(createDefaultTabs());
    this.activeTabId.set(undefined);
    this.nextSqlCounter = 1;
    this.nextTabCounter = 1;
    this.nextFilterApplySeq = 1;
    this.rightPanelOpen.set(false);
  }
}
