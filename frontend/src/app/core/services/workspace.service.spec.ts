import { TestBed } from '@angular/core/testing';
import { WorkspaceService } from './workspace.service';

describe('WorkspaceService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('maintains separate tab snapshots per session and restores them on switch', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.activateSession('sess-a');
    workspace.openTableTab('db_a', 'orders');
    workspace.addSqlTab('db_a', 'SELECT * FROM orders LIMIT 10;');
    const sessAActive = workspace.activeTabId();
    expect(workspace.tabs().some((t) => t.id === 'table:db_a.orders')).toBe(true);
    expect(sessAActive).toBe('sql-2');

    // Switch to session B -> starts with default clean tabs.
    workspace.activateSession('sess-b');
    expect(workspace.tabs().map((t) => t.kind)).toEqual(['overview', 'sql']);
    expect(workspace.activeTabId()).toBe('overview');
    workspace.openTableTab('db_b', 'customers');
    workspace.updateSql('sql-1', 'SELECT * FROM customers;');

    // Switch back to session A -> session A's table + SQL tabs are preserved.
    workspace.activateSession('sess-a');
    expect(workspace.tabs().some((t) => t.id === 'table:db_a.orders')).toBe(true);
    expect(workspace.tabs().find((t) => t.id === 'sql-2')?.sql).toBe(
      'SELECT * FROM orders LIMIT 10;'
    );
    expect(workspace.activeTabId()).toBe('sql-2');

    // Switch to session B -> customers tab & SQL edit preserved.
    workspace.activateSession('sess-b');
    expect(workspace.tabs().some((t) => t.id === 'table:db_b.customers')).toBe(true);
    expect(workspace.tabs().find((t) => t.id === 'sql-1')?.sql).toBe(
      'SELECT * FROM customers;'
    );

    // Removing session A discards its snapshot cleanly.
    workspace.removeSession('sess-a');
    workspace.activateSession('sess-a');
    expect(workspace.tabs().map((t) => t.kind)).toEqual(['overview', 'sql']);

    workspace.clearAllSessions();
    expect(workspace.tabs().map((t) => t.kind)).toEqual(['overview', 'sql']);
  });
});
