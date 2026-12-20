import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  SAVED_TABLE_FILTERS_KEY,
  SavedTableFilterService,
} from '../../core/services/saved-table-filter.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { SchemaExplorerComponent } from './schema-explorer.component';

describe('SchemaExplorerComponent', () => {
  let getTableSchemaSpy: ReturnType<typeof vi.fn>;
  let batchOpSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.clear();
    getTableSchemaSpy = vi.fn().mockResolvedValue({
      database: 'app',
      name: 'orders',
      columns: [
        { name: 'id', type: 'bigint', nullable: false, autoIncrement: true, key: 'PRI' },
        { name: 'status', type: 'varchar(32)', nullable: false },
      ],
      indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
      foreignKeys: [],
    });
    batchOpSpy = vi.fn().mockResolvedValue({
      sql: 'SET FOREIGN_KEY_CHECKS = 0;\nTRUNCATE TABLE `app`.`orders`;\nTRUNCATE TABLE `app`.`users`;\nSET FOREIGN_KEY_CHECKS = 1;',
      executed: false,
    });

    await TestBed.configureTestingModule({
      imports: [SchemaExplorerComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'Local',
              engine: 'mysql',
              username: 'root',
              readOnly: false,
              serverVersion: '8.4.3',
              capabilities: {
                engine: 'mysql',
                hierarchy: 'db-table',
                identifierQuote: '`',
                supportsUsers: true,
                supportsProcessList: true,
                supportsRoutines: true,
                supportsExplain: true,
                supportsShowDDL: true,
                maintenanceActions: [
                  { id: 'optimize', label: 'Optimize Table' },
                  { id: 'check', label: 'Check Table', readOnly: true },
                ],
                tableOps: {
                  ignoreForeignKeys: true,
                  ifExists: true,
                  supportsTruncate: true,
                },
              },
            }),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            getTableSchema: getTableSchemaSpy,
            batchTableOperation: batchOpSpy,
            showCreateTable: vi.fn().mockResolvedValue('CREATE TABLE `orders` (`id` bigint)'),
            listDatabases: vi.fn().mockResolvedValue([{ name: 'app' }]),
            listObjects: vi.fn().mockResolvedValue({
              database: 'app',
              objects: [
                { name: 'orders', type: 'table', rows: 10 },
                { name: 'users', type: 'table', rows: 5 },
              ],
              columns: { orders: ['id', 'status'], users: ['id', 'email'] },
            }),
            listProgrammables: vi.fn().mockResolvedValue({
              database: 'app',
              views: [],
              triggers: [],
              routines: [],
              events: [],
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'app' }]);
    schemaStore.openedDatabases.set(['app']);
    schemaStore.activeDatabase.set('app');
    schemaStore.objectsByDb.set({
      app: {
        database: 'app',
        objects: [
          { name: 'orders', type: 'table', rows: 10 },
          { name: 'users', type: 'table', rows: 5 },
        ],
        columns: { orders: ['id', 'status'], users: ['id', 'email'] },
      },
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('supports Ctrl/Cmd multi-select and opens multi-table context menu with batch truncate and ignore-FK preview', async () => {
    const fixture = TestBed.createComponent(SchemaExplorerComponent);
    const workspace = TestBed.inject(WorkspaceService);
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    const ordersEl = hostEl.querySelector('[data-tree-table="app.orders"]') as HTMLElement;
    const usersEl = hostEl.querySelector('[data-tree-table="app.users"]') as HTMLElement;
    expect(ordersEl).toBeTruthy();
    expect(usersEl).toBeTruthy();

    ordersEl.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    usersEl.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    fixture.detectChanges();

    const selBar = hostEl.querySelector('[data-testid="table-selection-bar"]') as HTMLElement;
    expect(selBar).toBeTruthy();
    expect(selBar.textContent).toContain('2 tables');

    // Right-click one of the selected tables -> operates on all selected tables.
    ordersEl.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 })
    );
    fixture.detectChanges();

    const menuEl = hostEl.querySelector('[data-testid="explorer-context-menu"]') as HTMLElement;
    expect(menuEl).toBeTruthy();
    expect(menuEl.textContent).toContain('2 tables selected');
    expect(menuEl.textContent).toContain('Optimize Table');
    expect(menuEl.textContent).toContain('Truncate 2 Tables...');
    expect(menuEl.textContent).toContain('Drop 2 Tables...');

    const truncateBtn = Array.from(menuEl.querySelectorAll('[role="menuitem"]')).find((b) =>
      b.textContent?.includes('Truncate 2 Tables')
    ) as HTMLButtonElement;
    truncateBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(batchOpSpy).toHaveBeenCalledWith(
      'app',
      expect.objectContaining({
        tables: ['orders', 'users'],
        action: 'truncate',
        preview: true,
      })
    );

    const dialogEl = hostEl.querySelector('dialog') as HTMLElement;
    expect(dialogEl.textContent).toContain('Ignore foreign key checks');
    const ignoreFkCheckbox = dialogEl.querySelector('input[name="batchIgnoreFk"]') as HTMLInputElement;
    ignoreFkCheckbox.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(batchOpSpy).toHaveBeenLastCalledWith(
      'app',
      expect.objectContaining({
        tables: ['orders', 'users'],
        action: 'truncate',
        ignoreForeignKeys: true,
        preview: true,
      })
    );

    // Single-table context menu generates SELECT snippet SQL tab.
    fixture.componentInstance.clearMultiSelection();
    fixture.detectChanges();
    ordersEl.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 120 })
    );
    fixture.detectChanges();

    const singleMenu = hostEl.querySelector('[data-testid="explorer-context-menu"]') as HTMLElement;
    const selectBtn = Array.from(singleMenu.querySelectorAll('[role="menuitem"]')).find((b) =>
      b.textContent?.includes('SELECT <cols>')
    ) as HTMLButtonElement;
    selectBtn.click();
    await vi.waitFor(() => {
      expect(getTableSchemaSpy).toHaveBeenCalledWith('app', 'orders');
      const activeTab = workspace.tabs().find((t) => t.id === workspace.activeTabId());
      expect(activeTab?.kind).toBe('sql');
      expect(activeTab?.sql).toContain('SELECT `id`, `status`');
      expect(activeTab?.sql).toContain('FROM `app`.`orders`');
    });
  });

  it('opens a database context menu on right-click with overview, SQL, refresh, transfer, and drop actions', async () => {
    const fixture = TestBed.createComponent(SchemaExplorerComponent);
    const workspace = TestBed.inject(WorkspaceService);
    const schemaStore = TestBed.inject(SchemaStoreService);
    const refreshSpy = vi.spyOn(schemaStore, 'refreshDatabase').mockResolvedValue(undefined);
    const dropSpy = vi.spyOn(schemaStore, 'requestDropDbDialog');
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    const dbRow = hostEl.querySelector('[data-tree-db="app"]') as HTMLElement;
    expect(dbRow).toBeTruthy();

    dbRow.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 90 })
    );
    fixture.detectChanges();

    const dbMenu = hostEl.querySelector('[data-testid="db-context-menu"]') as HTMLElement;
    expect(dbMenu).toBeTruthy();
    expect(dbMenu.textContent).toContain('Tables & Sizes');
    expect(dbMenu.textContent).toContain('New SQL Query');
    expect(dbMenu.textContent).toContain('Create Table...');
    expect(dbMenu.textContent).toContain('Refresh Database');
    expect(dbMenu.textContent).toContain('Import / Export...');
    expect(dbMenu.textContent).toContain('Copy Name');
    expect(dbMenu.textContent).toContain('Drop Database...');

    const clickItem = (label: string) => {
      const btn = Array.from(
        hostEl.querySelectorAll('[data-testid="db-context-menu"] [role="menuitem"]')
      ).find((el) => el.textContent?.includes(label)) as HTMLButtonElement;
      expect(btn).toBeTruthy();
      btn.click();
      fixture.detectChanges();
    };

    clickItem('New SQL Query');
    expect(workspace.tabs().some((t) => t.kind === 'sql' && t.database === 'app')).toBe(true);

    // Re-open via "..." button and trigger Refresh Database
    const menuBtn = hostEl.querySelector('[data-testid="db-menu-btn-app"]') as HTMLButtonElement;
    menuBtn.click();
    fixture.detectChanges();
    clickItem('Refresh Database');
    expect(refreshSpy).toHaveBeenCalledWith('app');

    // Re-open and trigger Drop Database (pre-targeting 'app')
    menuBtn.click();
    fixture.detectChanges();
    clickItem('Drop Database...');
    expect(dropSpy).toHaveBeenCalledWith('app');
  });

  it('shows Save Current Filter and saved filter entries in table context menu', async () => {
    localStorage.removeItem(SAVED_TABLE_FILTERS_KEY);
    const savedSvc = TestBed.inject(SavedTableFilterService);
    const workspace = TestBed.inject(WorkspaceService);
    const openWithFilterSpy = vi.spyOn(workspace, 'openTableWithFilter');

    const fixture = TestBed.createComponent(SchemaExplorerComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    const tableRow = hostEl.querySelector('[data-tree-object="app.orders"]') as HTMLElement;
    expect(tableRow).toBeTruthy();

    // Without live state, Save Current Filter... is disabled
    tableRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    let saveMenuBtn = hostEl.querySelector('[data-testid="menu-save-table-filter"]') as HTMLButtonElement;
    expect(saveMenuBtn).toBeTruthy();
    expect(saveMenuBtn.disabled).toBe(true);

    // Register live state for app.orders and reopen context menu
    savedSvc.setLiveState('tb-test', 'app', 'orders', undefined, {
      filters: [{ column: 'status', operator: '=', values: ['paid'] }],
      rawSelect: 'id, status',
      rawWhere: 'id > 10',
      viewMode: 'json',
    });
    tableRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    saveMenuBtn = hostEl.querySelector('[data-testid="menu-save-table-filter"]') as HTMLButtonElement;
    expect(saveMenuBtn.disabled).toBe(false);

    // Open Save Filter dialog and confirm default name is pre-populated
    saveMenuBtn.click();
    fixture.detectChanges();
    const nameInput = hostEl.querySelector('[data-testid="save-filter-dialog-name"]') as HTMLInputElement;
    expect(nameInput.value).toBe('status = paid');
    const confirmBtn = hostEl.querySelector('[data-testid="save-filter-dialog-confirm"]') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(false);
    nameInput.value = 'Paid Orders';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    confirmBtn.click();
    fixture.detectChanges();

    const saved = savedSvc.forTable('app', 'orders');
    expect(saved.length).toBe(1);
    expect(saved[0].name).toBe('Paid Orders');

    // Reopen table context menu and open table with the saved filter
    tableRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    const openSavedBtn = hostEl.querySelector('[data-testid="menu-open-saved-filter"]') as HTMLButtonElement;
    expect(openSavedBtn).toBeTruthy();
    expect(openSavedBtn.textContent).toContain('Paid Orders');
    openSavedBtn.click();
    fixture.detectChanges();

    expect(openWithFilterSpy).toHaveBeenCalledWith('app', 'orders', saved[0].id, undefined);
  });
});

describe('SchemaExplorerComponent (PostgreSQL 3-level)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [SchemaExplorerComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 'pg1',
              label: 'Local PG',
              engine: 'postgres',
              username: 'postgres',
              readOnly: false,
              serverVersion: '17.2',
              capabilities: {
                engine: 'postgres',
                hierarchy: 'db-schema-table',
                identifierQuote: '"',
                defaultPort: 5432,
                supportsUsers: true,
                supportsProcessList: true,
                supportsRoutines: true,
                supportsExplain: true,
                supportsShowDDL: true,
                supportsSchemas: true,
                supportsMaterializedViews: true,
                ddlViewLabel: 'Table Definition (DDL)',
                systemDatabases: ['template0', 'template1'],
              },
            }),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            listDatabases: vi.fn().mockResolvedValue([{ name: 'analytics' }]),
            listObjects: vi.fn().mockResolvedValue({
              database: 'analytics',
              schemas: [
                { name: 'public' },
                { name: 'pg_catalog', isSystem: true },
              ],
              objects: [
                { name: 'events', schema: 'public', type: 'table', rows: 20 },
                { name: 'mv_daily', schema: 'public', type: 'materialized_view' },
                { name: 'pg_class', schema: 'pg_catalog', type: 'table', rows: 500 },
              ],
              columns: {},
            }),
            listProgrammables: vi.fn().mockResolvedValue({
              database: 'analytics',
              views: [],
              triggers: [],
              routines: [],
              events: [],
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'analytics' }]);
    schemaStore.openedDatabases.set(['analytics']);
    schemaStore.activeDatabase.set('analytics');
    schemaStore.objectsByDb.set({
      analytics: {
        database: 'analytics',
        schemas: [
          { name: 'public' },
          { name: 'pg_catalog', isSystem: true },
        ],
        objects: [
          { name: 'events', schema: 'public', type: 'table', rows: 20 },
          { name: 'mv_daily', schema: 'public', type: 'materialized_view' },
          { name: 'pg_class', schema: 'pg_catalog', type: 'table', rows: 500 },
        ],
        columns: {},
      },
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('renders 3-level schema nodes, hides system schemas by default, and shows Refresh for materialized views', async () => {
    const fixture = TestBed.createComponent(SchemaExplorerComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    expect(hostEl.querySelector('[data-tree-schema="analytics.public"]')).toBeTruthy();
    expect(hostEl.querySelector('[data-tree-schema="analytics.pg_catalog"]')).toBeNull();
    expect(hostEl.querySelector('[data-tree-table="analytics.public.events"]')).toBeTruthy();

    const sysToggle = hostEl.querySelector('input[name="showSystemSchemas"]') as HTMLInputElement;
    expect(sysToggle).toBeTruthy();
    sysToggle.click();
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-tree-schema="analytics.pg_catalog"]')).toBeTruthy();

    const mvNode = hostEl.querySelector(
      '[data-tree-object="analytics.public.mv_daily"]'
    ) as HTMLElement;
    expect(mvNode).toBeTruthy();
    mvNode.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 60 })
    );
    fixture.detectChanges();

    const menuEl = hostEl.querySelector('[data-testid="explorer-context-menu"]') as HTMLElement;
    expect(menuEl.textContent).toContain('Refresh Materialized View');
    expect(menuEl.textContent).toContain('Refresh Concurrently');
    expect(menuEl.textContent).toContain('Table Definition (DDL)');
  });
});
