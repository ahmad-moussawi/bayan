import { Injectable, inject, signal } from '@angular/core';
import { ProgrammableKind } from '../models/database.model';
import { AuthService } from './auth.service';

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
  initialSubView?: 'data' | 'structure' | 'operations';
  savedFilterId?: string;
  savedFilterApplySeq?: number;
  sql?: string;
  programmableKind?: ProgrammableKind;
  programmableName?: string;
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
  private nextSqlCounter = 1;
  private nextTabCounter = 1;
  private nextFilterApplySeq = 1;

  readonly tabs = signal<WorkspaceTab[]>(createDefaultTabs());

  readonly activeTabId = signal<string | undefined>(undefined);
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
    subView?: 'data' | 'structure' | 'operations',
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
          initialSubView: subView,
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

  openTransferTab(database?: string, table?: string, tables?: string[], schema?: string): void {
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
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  openAdminTab(): void {
    const id = 'admin';
    if (!this.tabs().some((t) => t.id === id)) {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: 'Server Admin',
          kind: 'admin',
          closable: true,
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  openDevApiTab(database?: string, schema?: string): void {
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
              }
            : t
        )
      );
    } else {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: 'REST API',
          kind: 'dev-api',
          closable: true,
          database,
          schema,
        },
      ]);
    }
    this.activeTabId.set(id);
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
    this.tabs.set(createDefaultTabs());
    this.activeTabId.set(undefined);
    this.nextSqlCounter = 1;
    this.nextTabCounter = 1;
    this.rightPanelOpen.set(false);
  }
}
