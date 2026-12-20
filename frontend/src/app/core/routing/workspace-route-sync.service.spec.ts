import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { Router, Routes, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { routes } from '../../app.routes';
import { SchemaStoreService } from '../services/schema-store.service';
import { WorkspaceService } from '../services/workspace.service';
import { WorkspaceRouteSinkComponent } from './workspace-route-sink.component';
import { WorkspaceRouteSyncService } from './workspace-route-sync.service';

const testRoutes: Routes = routes.map((r, i) =>
  i === 0 ? { ...r, loadComponent: undefined, component: WorkspaceRouteSinkComponent } : r
);

async function flushAsync(): Promise<void> {
  TestBed.tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  TestBed.tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  TestBed.tick();
}

describe('WorkspaceRouteSyncService', () => {
  let router: Router;
  let workspace: WorkspaceService;
  let routeSync: WorkspaceRouteSyncService;
  let openedDbs: string[];

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    openedDbs = [];

    await TestBed.configureTestingModule({
      providers: [
        provideRouter(testRoutes),
        provideLocationMocks(),
        {
          provide: SchemaStoreService,
          useValue: {
            openedDatabases: () => openedDbs,
            openDatabase: vi.fn((db: string) => {
              if (!openedDbs.includes(db)) {
                openedDbs.push(db);
              }
            }),
            setActiveDatabase: vi.fn(),
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    workspace = TestBed.inject(WorkspaceService);
    routeSync = TestBed.inject(WorkspaceRouteSyncService);
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('updates URL when opening table tabs and switching sub-views (including Postgres schema)', async () => {
    await router.navigateByUrl('/');
    routeSync.onSessionActivated({ isInitialLoad: true, serverName: 'Local' });
    await flushAsync();

    workspace.openTableTab('app', 'users', 'data', 'public');
    await flushAsync();
    expect(router.url).toBe('/db/app/tables/users/data?schema=public');

    const tabId = workspace.activeTabId()!;
    workspace.updateTableSubView(tabId, 'structure');
    await flushAsync();
    expect(router.url).toBe('/db/app/tables/users/structure?schema=public');

    workspace.updateTableSubView(tabId, 'operations');
    await flushAsync();
    expect(router.url).toBe('/db/app/tables/users/operations?schema=public');
  });

  it('syncs inbound navigation for api-servers dashboard, back to list, and all route kinds', async () => {
    await router.navigateByUrl('/');
    routeSync.onSessionActivated({ isInitialLoad: true, serverName: 'Prod' });
    await flushAsync();

    await router.navigateByUrl('/api-servers/ep-1/logs');
    await flushAsync();
    let active = workspace.activeTab();
    expect(active?.kind).toBe('dev-api');
    expect(active?.devApiEndpointId).toBe('ep-1');
    expect(active?.devApiDashboardTab).toBe('logs');

    await router.navigateByUrl('/api-servers');
    await flushAsync();
    active = workspace.activeTab();
    expect(active?.kind).toBe('dev-api');
    expect(active?.devApiEndpointId).toBeUndefined();
    expect(active?.devApiDashboardTab).toBeUndefined();

    await router.navigateByUrl('/db/app');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('database');
    expect(workspace.activeTab()?.database).toBe('app');

    await router.navigateByUrl('/db/app/tables/new?schema=analytics');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('create-table');
    expect(workspace.activeTab()?.database).toBe('app');
    expect(workspace.activeTab()?.schema).toBe('analytics');

    await router.navigateByUrl('/db/app/programmables/view/active_users?schema=public');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('programmable');
    expect(workspace.activeTab()?.programmableKind).toBe('view');
    expect(workspace.activeTab()?.programmableName).toBe('active_users');

    await router.navigateByUrl('/sql/2');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('sql');
    expect(workspace.activeTab()?.id).toBe('sql-2');

    await router.navigateByUrl('/transfer/import');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('transfer');
    expect(workspace.activeTab()?.transferMode).toBe('import');

    await router.navigateByUrl('/admin/users');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('admin');
    expect(workspace.activeTab()?.adminSubView).toBe('users');

    await router.navigateByUrl('/overview');
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('overview');
    expect(workspace.activeTab()?.title).toBe('Prod');

    await router.navigateByUrl('/');
    await flushAsync();
    expect(workspace.activeTabId()).toBeUndefined();
    expect(workspace.tabs().length).toBeGreaterThan(0);
  });

  it('preserves query params on convenience redirects and normalizes invalid sub-views on initial deep link', async () => {
    await router.navigateByUrl('/db/app/tables/orders?schema=sales');
    await flushAsync();
    expect(router.url).toBe('/db/app/tables/orders/data?schema=sales');

    routeSync.onSessionActivated({ isInitialLoad: true, serverName: 'Local' });
    await flushAsync();
    expect(workspace.activeTab()?.kind).toBe('table');
    expect(workspace.activeTab()?.database).toBe('app');
    expect(workspace.activeTab()?.table).toBe('orders');
    expect(workspace.activeTab()?.schema).toBe('sales');
    expect(workspace.activeTab()?.initialSubView).toBe('data');
  });

  it('keeps restored tabs on initial deep link, replaces URL on connection switch, and resets URL on explicit disconnect', async () => {
    workspace.activateSession('conn:1');
    workspace.addSqlTab('app', 'SELECT 1;');
    workspace.openTableTab('app', 'users', 'data');
    TestBed.tick();

    // Simulate reload on deep link
    workspace.activateSession('conn:1');
    await router.navigateByUrl('/admin/processes');
    routeSync.onSessionActivated({ isInitialLoad: true, serverName: 'One' });
    await flushAsync();

    expect(workspace.tabs().some((t) => t.id === 'sql-1')).toBe(true);
    expect(workspace.tabs().some((t) => t.kind === 'table' && t.table === 'users')).toBe(true);
    expect(workspace.activeTab()?.kind).toBe('admin');
    expect(workspace.activeTab()?.adminSubView).toBe('processes');

    // In-app switch to conn:2 (no saved tabs -> should replace URL to '/')
    workspace.activateSession('conn:2');
    routeSync.onSessionActivated({ isInitialLoad: false, serverName: 'Two' });
    await flushAsync();
    expect(router.url).toBe('/');

    // Open a tab then explicitly disconnect
    workspace.openAdminTab('variables');
    await flushAsync();
    expect(router.url).toBe('/admin/variables');

    routeSync.onDisconnected(true);
    workspace.resetOnDisconnect();
    await flushAsync();
    expect(router.url).toBe('/');
  });
});
