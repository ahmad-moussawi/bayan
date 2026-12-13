import { Injectable, signal } from '@angular/core';

export interface WorkspaceTab {
  id: string;
  title: string;
  kind: 'overview' | 'table' | 'sql';
  closable: boolean;
  database?: string;
  table?: string;
  sql?: string;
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

  addSqlTab(database?: string): void {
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
        sql: `-- SQL Query ${num}\nSELECT 1;\n`,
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
    this.tabs.update((list) => list.filter((t) => t.kind !== 'table'));
    this.activeTabId.set('overview');
  }
}
