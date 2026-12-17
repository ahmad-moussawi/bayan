import { Injectable, signal } from '@angular/core';
import { ProgrammableKind } from '../models/database.model';

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: 'overview' | 'database' | 'table' | 'sql' | 'create-table' | 'programmable' | 'transfer' | 'admin';
  closable: boolean;
  pinned?: boolean;
  database?: string;
  table?: string;
  tables?: string[];
  initialSubView?: 'data' | 'structure' | 'operations';
  sql?: string;
  programmableKind?: ProgrammableKind;
  programmableName?: string;
}

const DEFAULT_SQL = `-- WooDB SQL Editor
-- Press Cmd/Ctrl+Enter or click Run Query to execute

SELECT VERSION() AS server_version, DATABASE() AS current_db;
`;

const DEFAULT_SQL_RESULT_HEIGHT = 260;
const MIN_SQL_RESULT_HEIGHT = 120;
const MAX_SQL_RESULT_HEIGHT = 640;
const SQL_RESULT_HEIGHT_KEY = 'woodb:sql-result-height';

const DEFAULT_RIGHT_PANEL_WIDTH = 320;
const MIN_RIGHT_PANEL_WIDTH = 240;
const MAX_RIGHT_PANEL_WIDTH = 720;
const RIGHT_PANEL_WIDTH_KEY = 'woodb:right-panel-width';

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
  return [
    {
      id: 'overview',
      title: 'Overview',
      kind: 'overview',
      closable: false,
    },
    {
      id: 'sql-1',
      title: 'SQL Query 1',
      kind: 'sql',
      closable: true,
      sql: DEFAULT_SQL,
    },
  ];
}

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  private nextSqlCounter = 2;

  readonly tabs = signal<WorkspaceTab[]>(createDefaultTabs());

  readonly activeTabId = signal<string | undefined>('overview');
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

  openDatabaseTab(database: string): void {
    const id = `database:${database}`;
    if (!this.tabs().some((t) => t.id === id)) {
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
    }
    this.activeTabId.set(id);
  }

  openTableTab(
    database: string,
    table: string,
    subView?: 'data' | 'structure' | 'operations'
  ): void {
    const id = `table:${database}.${table}`;
    const existing = this.tabs().find((t) => t.id === id);
    if (!existing) {
      this.tabs.update((list) => [
        ...list,
        {
          id,
          title: table,
          kind: 'table',
          closable: true,
          database,
          table,
          initialSubView: subView,
        },
      ]);
    } else if (subView) {
      this.tabs.update((list) =>
        list.map((t) => (t.id === id ? { ...t, initialSubView: subView } : t))
      );
    }
    this.activeTabId.set(id);
  }

  openCreateTableTab(database: string): void {
    const id = `create-table:${database}:${Date.now()}`;
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title: `New Table (${database})`,
        kind: 'create-table',
        closable: true,
        database,
      },
    ]);
    this.activeTabId.set(id);
  }

  openProgrammableTab(
    database: string,
    kind: ProgrammableKind,
    name: string
  ): void {
    const id = `prog:${database}.${kind}.${name}`;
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
          programmableKind: kind,
          programmableName: name,
        },
      ]);
    }
    this.activeTabId.set(id);
  }

  openTransferTab(database?: string, table?: string, tables?: string[]): void {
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

  addSqlTab(database?: string, initialSQL?: string): void {
    const num = this.nextSqlCounter++;
    const id = `sql-${num}`;
    this.tabs.update((list) => [
      ...list,
      {
        id,
        title: `SQL Query ${num}`,
        kind: 'sql',
        closable: true,
        database,
        sql: initialSQL ?? `-- SQL Query ${num}\nSELECT 1;\n`,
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
      this.activeTabId.set(remaining[remaining.length - 1]?.id ?? 'overview');
    }
  }

  private findPinnedBoundaryIndex(tabs: readonly WorkspaceTab[]): number {
    let idx = 0;
    while (idx < tabs.length && (!tabs[idx].closable || tabs[idx].pinned)) {
      idx++;
    }
    return idx;
  }

  closeTableTab(database: string, table: string): void {
    this.closeTab(`table:${database}.${table}`);
  }

  renameTableTab(database: string, oldTable: string, newTable: string): void {
    const oldId = `table:${database}.${oldTable}`;
    const newId = `table:${database}.${newTable}`;
    this.tabs.update((list) =>
      list.map((tab) =>
        tab.id === oldId
          ? { ...tab, id: newId, title: newTable, table: newTable }
          : tab
      )
    );
    if (this.activeTabId() === oldId) {
      this.activeTabId.set(newId);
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
      this.activeTabId.set(remaining[0]?.id ?? 'overview');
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

  resetOnDisconnect(): void {
    this.tabs.set(createDefaultTabs());
    this.activeTabId.set('overview');
    this.nextSqlCounter = 2;
    this.rightPanelOpen.set(false);
  }
}
