import { TestBed } from '@angular/core/testing';
import { WorkspaceService } from './workspace.service';

describe('WorkspaceService', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('starts with no fixed overview tab, allows closing all tabs, and resets cleanly on disconnect', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    expect(workspace.tabs()).toEqual([]);
    expect(workspace.activeTabId()).toBeUndefined();

    workspace.openTableTab('db_a', 'orders');
    workspace.addSqlTab('db_a', 'SELECT * FROM orders LIMIT 10;');
    workspace.toggleRightPanel();
    expect(workspace.tabs().some((t) => t.id === 'table:db_a.orders')).toBe(true);
    expect(workspace.activeTabId()).toBe('sql-1');
    expect(workspace.rightPanelOpen()).toBe(true);

    workspace.closeAllTabs();
    expect(workspace.tabs()).toEqual([]);
    expect(workspace.activeTabId()).toBeUndefined();

    workspace.openTableTab('db_a', 'orders');
    workspace.resetOnDisconnect();
    expect(workspace.tabs()).toEqual([]);
    expect(workspace.activeTabId()).toBeUndefined();
    expect(workspace.rightPanelOpen()).toBe(false);
  });

  it('pins and unpins tabs in pinned-block order and protects pinned tabs from closing', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.openOverviewTab('Local');
    workspace.addSqlTab('app', 'SELECT 1;');
    workspace.openTableTab('app', 'users');
    workspace.openTableTab('app', 'orders');
    workspace.addSqlTab('app', 'SELECT 2;');

    workspace.pinTab('table:app.orders');
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'table:app.orders',
      'overview',
      'sql-1',
      'table:app.users',
      'sql-2',
    ]);
    expect(workspace.canCloseTab('table:app.orders')).toBe(false);

    workspace.closeTab('table:app.orders');
    expect(workspace.tabs().some((t) => t.id === 'table:app.orders')).toBe(true);

    workspace.pinTab('sql-2');
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'table:app.orders',
      'sql-2',
      'overview',
      'sql-1',
      'table:app.users',
    ]);

    workspace.unpinTab('table:app.orders');
    expect(workspace.canCloseTab('table:app.orders')).toBe(true);
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'sql-2',
      'table:app.orders',
      'overview',
      'sql-1',
      'table:app.users',
    ]);
  });

  it('supports closeOthers, closeTabsToRight, closeTabsToLeft, closeAll, and duplicateTab', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.addSqlTab('app', 'SELECT 1;');
    workspace.openTableTab('app', 't1');
    workspace.openTableTab('app', 't2');
    workspace.addSqlTab('app', 'SELECT 42;');
    workspace.openTableTab('app', 't3');
    workspace.pinTab('sql-1');

    expect(workspace.canCloseTabsToLeft('sql-1')).toBe(false);
    expect(workspace.canCloseTabsToLeft('table:app.t1')).toBe(false);
    expect(workspace.canCloseTabsToLeft('table:app.t2')).toBe(true);
    expect(workspace.canCloseTabsToRight('table:app.t3')).toBe(false);
    expect(workspace.canCloseTabsToRight('sql-2')).toBe(true);

    workspace.duplicateTab('sql-2');
    const sql3 = workspace.tabs().find((t) => t.id === 'sql-3');
    expect(sql3?.sql).toBe('SELECT 42;');
    expect(sql3?.database).toBe('app');
    expect(workspace.activeTabId()).toBe('sql-3');

    workspace.closeTabsToRight('table:app.t2');
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'sql-1',
      'table:app.t1',
      'table:app.t2',
    ]);
    expect(workspace.activeTabId()).toBe('table:app.t2');

    workspace.openTableTab('app', 't4');
    workspace.closeTabsToLeft('table:app.t2');
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'sql-1',
      'table:app.t2',
      'table:app.t4',
    ]);

    workspace.closeOtherTabs('table:app.t4');
    expect(workspace.tabs().map((t) => t.id)).toEqual([
      'sql-1',
      'table:app.t4',
    ]);

    workspace.closeAllTabs();
    expect(workspace.tabs().map((t) => t.id)).toEqual(['sql-1']);
    expect(workspace.canCloseAllTabs()).toBe(false);
  });

  it('opens and closes database overview tabs cleanly and navigates in-place without ID collisions', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.openDatabaseTab('app');
    workspace.openTableTab('app', 'users');
    workspace.openDatabaseTab('app');

    const dbTabs = workspace.tabs().filter((t) => t.kind === 'database');
    expect(dbTabs.length).toBe(1);
    expect(dbTabs[0].id).toBe('database:app');
    expect(workspace.activeTabId()).toBe('database:app');

    // Navigate database:app in-place to table app.users -> keeps id database:app, then navigates to overview
    workspace.navigateTabToTable('database:app', 'app', 'orders', 'structure');
    let navigated = workspace.tabs().find((t) => t.id === 'database:app')!;
    expect(navigated.kind).toBe('table');
    expect(navigated.table).toBe('orders');
    expect(navigated.initialSubView).toBe('structure');

    // Opening database:app in a new tab generates a unique ID while keeping database:app alive
    workspace.openDatabaseTab('app');
    const allIds = workspace.tabs().map((t) => t.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds).toContain('database:app');

    workspace.navigateTabToOverview('database:app', 'Local DB');
    navigated = workspace.tabs().find((t) => t.id === 'database:app')!;
    expect(navigated.kind).toBe('overview');
    expect(navigated.title).toBe('Local DB');
    expect(navigated.database).toBeUndefined();

    workspace.closeTabsForDatabase('app');
    expect(workspace.tabs().some((t) => t.database === 'app')).toBe(false);
  });

  it('opens a singleton dev-api tab and updates target database/schema on reopen', () => {
    TestBed.configureTestingModule({});
    const workspace = TestBed.inject(WorkspaceService);

    workspace.openDevApiTab('shop', 'public');
    expect(workspace.activeTabId()).toBe('dev-api');
    let tab = workspace.tabs().find((t) => t.id === 'dev-api');
    expect(tab?.kind).toBe('dev-api');
    expect(tab?.title).toBe('API Server');
    expect(tab?.database).toBe('shop');
    expect(tab?.schema).toBe('public');

    workspace.openDevApiTab('analytics');
    expect(workspace.tabs().filter((t) => t.kind === 'dev-api').length).toBe(1);
    tab = workspace.tabs().find((t) => t.id === 'dev-api');
    expect(tab?.database).toBe('analytics');
    expect(tab?.schema).toBeUndefined();
  });
});
