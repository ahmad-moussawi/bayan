import { TestBed } from '@angular/core/testing';
import { WorkspaceService } from './workspace.service';

describe('WorkspaceService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('resets table and SQL tabs cleanly when disconnecting or switching connections', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.openTableTab('db_a', 'orders');
    workspace.addSqlTab('db_a', 'SELECT * FROM orders LIMIT 10;');
    workspace.toggleRightPanel();
    expect(workspace.tabs().some((t) => t.id === 'table:db_a.orders')).toBe(true);
    expect(workspace.activeTabId()).toBe('sql-2');
    expect(workspace.rightPanelOpen()).toBe(true);

    workspace.resetOnDisconnect();
    expect(workspace.tabs().map((t) => t.kind)).toEqual(['overview', 'sql']);
    expect(workspace.activeTabId()).toBe('overview');
    expect(workspace.rightPanelOpen()).toBe(false);
  });
});
