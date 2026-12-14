import { Injectable, signal } from '@angular/core';
import { ProgrammableKind } from '../models/database.model';

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: 'overview' | 'table' | 'sql' | 'create-table' | 'programmable' | 'transfer' | 'admin';
  closable: boolean;
  database?: string;
  table?: string;
  sql?: string;
  programmableKind?: ProgrammableKind;
  programmableName?: string;
}

const DEFAULT_SQL = `-- WooDB SQL Editor
-- Press Cmd/Ctrl+Enter or click Run Query to execute

SELECT VERSION() AS server_version, DATABASE() AS current_db;
`;

@Injectable({ providedIn: 'root' })
export class WorkspaceService {
  private nextSqlCounter = 2;

  readonly tabs = signal<WorkspaceTab[]>([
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
  ]);

  readonly activeTabId = signal<string | undefined>('overview');
  readonly leftPanelOpen = signal(true);
  readonly rightPanelOpen = signal(false);

  toggleLeftPanel(): void {
    this.leftPanelOpen.update((open) => !open);
  }

  toggleRightPanel(): void {
    this.rightPanelOpen.update((open) => !open);
  }

  openTableTab(database: string, table: string): void {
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
        },
      ]);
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

  openTransferTab(database?: string, table?: string): void {
    const id = 'transfer';
    const existing = this.tabs().find((t) => t.id === id);
    if (existing) {
      this.tabs.update((list) =>
        list.map((t) =>
          t.id === id ? { ...t, database: database ?? t.database, table: table ?? t.table } : t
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

  closeTab(id: string): void {
    const current = this.tabs();
    const index = current.findIndex((t) => t.id === id);
    if (index === -1 || !current[index].closable) {
      return;
    }

    const updated = current.filter((t) => t.id !== id);
    this.tabs.set(updated);

    if (this.activeTabId() === id) {
      const fallback = updated[Math.max(0, index - 1)]?.id;
      this.activeTabId.set(fallback);
    }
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
        !((t.kind === 'table' || t.kind === 'create-table' || t.kind === 'programmable') &&
          t.database === database)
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
    this.tabs.update((list) =>
      list.filter((t) => t.kind === 'overview' || t.kind === 'sql')
    );
    this.activeTabId.set('overview');
    this.rightPanelOpen.set(false);
  }
}
