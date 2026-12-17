import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SessionInfo } from '../../core/models/session.model';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { DatabaseOverviewComponent, formatBytes } from './database-overview.component';

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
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
        { id: 'analyze', label: 'Analyze Table' },
        { id: 'check', label: 'Check Table', readOnly: true },
        { id: 'repair', label: 'Repair Table' },
      ],
      tableOps: {
        ignoreForeignKeys: true,
        ifExists: true,
        supportsTruncate: true,
      },
    },
    ...overrides,
  };
}

describe('formatBytes', () => {
  it('formats zero, undefined, and byte scale units cleanly', () => {
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(-5)).toBe('—');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatBytes(3.5 * 1024 * 1024 * 1024)).toBe('3.5 GB');
  });
});

describe('DatabaseOverviewComponent', () => {
  let batchOpSpy: ReturnType<typeof vi.fn>;
  let dbOpSpy: ReturnType<typeof vi.fn>;
  let sessionSig: ReturnType<typeof signal<SessionInfo | null>>;
  let readOnlyCfgSig: ReturnType<typeof signal<{ readOnly: boolean } | null>>;

  beforeEach(async () => {
    localStorage.clear();
    sessionSig = signal<SessionInfo | null>(makeSession());
    readOnlyCfgSig = signal<{ readOnly: boolean } | null>({ readOnly: false });
    batchOpSpy = vi.fn().mockResolvedValue({
      sql: 'TRUNCATE TABLE `app`.`orders`;\nTRUNCATE TABLE `app`.`users`;',
      executed: false,
    });
    dbOpSpy = vi.fn().mockResolvedValue({
      sql: 'VACUUM ANALYZE',
      executed: true,
    });

    await TestBed.configureTestingModule({
      imports: [DatabaseOverviewComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: { session: sessionSig },
        },
        {
          provide: ConfigService,
          useValue: { config: readOnlyCfgSig },
        },
        {
          provide: DbApiService,
          useValue: {
            batchTableOperation: batchOpSpy,
            databaseOperation: dbOpSpy,
            listDatabases: vi.fn().mockResolvedValue([{ name: 'app', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' }]),
            listObjects: vi.fn().mockResolvedValue({
              database: 'app',
              objects: [
                {
                  name: 'users',
                  type: 'table',
                  engine: 'InnoDB',
                  rows: 100,
                  dataLength: 16384,
                  indexLength: 8192,
                  dataFree: 0,
                  totalSize: 24576,
                  collation: 'utf8mb4_0900_ai_ci',
                },
                {
                  name: 'orders',
                  type: 'table',
                  engine: 'InnoDB',
                  rows: 500,
                  dataLength: 65536,
                  indexLength: 32768,
                  dataFree: 4096,
                  totalSize: 98304,
                  collation: 'utf8mb4_0900_ai_ci',
                },
                {
                  name: 'v_orders',
                  type: 'view',
                },
              ],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([
      { name: 'app', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
      { name: 'mysql', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
    ]);
    schemaStore.objectsByDb.set({
      app: {
        database: 'app',
        objects: [
          {
            name: 'users',
            type: 'table',
            engine: 'InnoDB',
            rows: 100,
            dataLength: 16384,
            indexLength: 8192,
            dataFree: 0,
            totalSize: 24576,
            collation: 'utf8mb4_0900_ai_ci',
          },
          {
            name: 'orders',
            type: 'table',
            engine: 'InnoDB',
            rows: 500,
            dataLength: 65536,
            indexLength: 32768,
            dataFree: 4096,
            totalSize: 98304,
            collation: 'utf8mb4_0900_ai_ci',
          },
          {
            name: 'v_orders',
            type: 'view',
          },
        ],
        columns: {},
      },
      mysql: {
        database: 'mysql',
        objects: [
          {
            name: 'user',
            type: 'table',
            engine: 'InnoDB',
            rows: 5,
            dataLength: 16384,
            indexLength: 0,
            dataFree: 0,
            totalSize: 16384,
          },
        ],
        columns: {},
      },
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('renders tables with formatted sizes, supports sorting and filtering, and excludes views from table selection', () => {
    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('96.0 KB');
    expect(host.textContent).toContain('24.0 KB');
    expect(host.textContent).toContain('4.0 KB');

    // Default object filter shows only tables (orders, users), hiding view v_orders
    let rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('orders');
    expect(rows[1].textContent).toContain('users');

    // Switch to 'All' filter and verify v_orders has no checkbox
    const allBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('All (3)')
    );
    allBtn?.click();
    fixture.detectChanges();

    rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.length).toBe(3);
    const viewRow = rows.find((r) => r.textContent?.includes('v_orders'));
    expect(viewRow?.querySelector('input[type="checkbox"]')).toBeNull();

    // Sort by Total Size descending -> orders (96 KB) comes before users (24 KB)
    const sortTotalBtn = [...host.querySelectorAll<HTMLButtonElement>('th button')].find((b) =>
      b.textContent?.includes('Total Size')
    );
    sortTotalBtn?.click();
    fixture.detectChanges();

    const bodyTextAfterSort = [...host.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
    const ordersIdx = bodyTextAfterSort.findIndex((t) => t.includes('orders'));
    const usersIdx = bodyTextAfterSort.findIndex((t) => t.includes('users') && !t.includes('v_orders'));
    expect(ordersIdx).toBeLessThan(usersIdx);

    // Filter by 'users'
    fixture.componentInstance.filterText.set('users');
    fixture.detectChanges();
    expect(host.querySelectorAll('tbody tr').length).toBe(1);
    expect(host.querySelector('tbody')?.textContent).toContain('users');
  });

  it('supports select-all tables, batch export, maintenance menu, and truncate/drop batch dialogs', async () => {
    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.detectChanges();

    const workspace = TestBed.inject(WorkspaceService);
    const host = fixture.nativeElement as HTMLElement;

    const selectAllCb = host.querySelector<HTMLInputElement>(
      'input[aria-label="Select all visible tables"]'
    );
    expect(selectAllCb).toBeTruthy();
    selectAllCb!.click();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedTables()).toEqual(['orders', 'users']);
    const selectionBar = host.querySelector('[data-testid="db-overview-selection-bar"]');
    expect(selectionBar?.textContent).toContain('2 tables selected');

    // Batch Export opens transfer tab with selected tables
    const exportBtn = [...(selectionBar?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent?.trim() === 'Export'
    );
    exportBtn?.click();
    const transferTab = workspace.tabs().find((t) => t.kind === 'transfer');
    expect(transferTab?.database).toBe('app');
    expect(transferTab?.tables).toEqual(['orders', 'users']);

    // Maintenance dropdown triggers batch dialog preview
    const maintBtn = [...(selectionBar?.querySelectorAll('button') ?? [])].find((b) =>
      b.textContent?.includes('Maintenance')
    );
    maintBtn?.click();
    fixture.detectChanges();

    const checkItem = [...host.querySelectorAll('[role="menuitem"]')].find((m) =>
      m.textContent?.includes('Check Table')
    ) as HTMLButtonElement | undefined;
    expect(checkItem).toBeTruthy();
    checkItem?.click();
    await fixture.whenStable();

    expect(batchOpSpy).toHaveBeenCalledWith(
      'app',
      expect.objectContaining({
        action: 'check',
        tables: ['orders', 'users'],
        preview: true,
      })
    );

    // Truncate button triggers batch truncate dialog preview
    const truncateBtn = [...(selectionBar?.querySelectorAll('button') ?? [])].find((b) =>
      b.textContent?.includes('Truncate')
    );
    truncateBtn?.click();
    await fixture.whenStable();

    expect(batchOpSpy).toHaveBeenCalledWith(
      'app',
      expect.objectContaining({
        action: 'truncate',
        tables: ['orders', 'users'],
        preview: true,
      })
    );
  });

  it('hides destructive actions in read-only mode and for system databases while allowing read-only maintenance and export', () => {
    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'app');

    sessionSig.set(makeSession({ readOnly: true }));
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).not.toContain('New Table');

    fixture.componentInstance.selectedTables.set(['orders']);
    fixture.detectChanges();

    const bar = host.querySelector('[data-testid="db-overview-selection-bar"]');
    expect(bar?.textContent).toContain('Export');
    expect(bar?.textContent).toContain('Maintenance');
    expect(bar?.textContent).not.toContain('Truncate');
    expect(bar?.textContent).not.toContain('Drop');

    // Only read-only maintenance action ("Check Table") should remain in read-only mode
    const maintBtn = [...(bar?.querySelectorAll('button') ?? [])].find((b) =>
      b.textContent?.includes('Maintenance')
    );
    maintBtn?.click();
    fixture.detectChanges();
    const menuItems = [...host.querySelectorAll('[role="menuitem"]')].map((m) =>
      m.textContent?.trim()
    );
    expect(menuItems).toEqual(['Check Table']);

    // System DB disables mutations even on writable session
    sessionSig.set(makeSession({ readOnly: false }));
    fixture.componentRef.setInput('database', 'mysql');
    fixture.detectChanges();
    fixture.componentInstance.selectedTables.set(['user']);
    fixture.detectChanges();

    const sysBar = host.querySelector('[data-testid="db-overview-selection-bar"]');
    expect(sysBar?.textContent).toContain('Export');
    expect(sysBar?.textContent).not.toContain('Truncate');
    expect(sysBar?.textContent).not.toContain('Drop');
  });

  it('renders PostgreSQL schemas, Dead Tuples metric, and DB Maintenance actions', async () => {
    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'pgdb' }]);
    schemaStore.objectsByDb.set({
      pgdb: {
        database: 'pgdb',
        schemas: [{ name: 'public' }, { name: 'reporting' }],
        objects: [
          {
            name: 'events',
            schema: 'reporting',
            type: 'table',
            rows: 200,
            dataLength: 32768,
            indexLength: 8192,
            totalSize: 40960,
            deadTuples: 42,
          },
        ],
        columns: {},
      },
    });

    sessionSig.set(
      makeSession({
        engine: 'postgres',
        capabilities: {
          engine: 'postgres',
          hierarchy: 'db-schema-table',
          identifierQuote: '"',
          supportsUsers: true,
          supportsProcessList: true,
          supportsRoutines: true,
          supportsExplain: true,
          supportsSchemas: true,
          supportsMaterializedViews: true,
          databaseMaintenanceActions: [
            { id: 'vacuum_analyze', label: 'VACUUM ANALYZE', description: 'Reclaim storage and update planner stats' },
          ],
        },
      })
    );

    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'pgdb');
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Dead Tuples');
    expect(host.textContent).toContain('42');
    expect(host.textContent).toContain('reporting');
    expect(host.querySelector('select[name="dbOverviewSchemaFilter"]')).toBeTruthy();

    const dbMaintBtn = host.querySelector(
      '[data-testid="db-maintenance-menu-container"] button'
    ) as HTMLButtonElement;
    expect(dbMaintBtn).toBeTruthy();
    dbMaintBtn.click();
    fixture.detectChanges();

    const vacItem = [...host.querySelectorAll('[role="menuitem"]')].find((m) =>
      m.textContent?.includes('VACUUM ANALYZE')
    ) as HTMLButtonElement;
    expect(vacItem).toBeTruthy();
    vacItem.click();
    await fixture.whenStable();

    expect(dbOpSpy).toHaveBeenCalledWith('pgdb', {
      action: 'vacuum_analyze',
      preview: true,
    });
  });

  it('isolates identically named tables across PostgreSQL schemas when selecting', async () => {
    const schemaStore = TestBed.inject(SchemaStoreService);
    const workspace = TestBed.inject(WorkspaceService);
    const openTransferSpy = vi.spyOn(workspace, 'openTransferTab').mockImplementation(() => {});

    schemaStore.databases.set([{ name: 'pgdb' }]);
    schemaStore.objectsByDb.set({
      pgdb: {
        database: 'pgdb',
        schemas: [{ name: 'public' }, { name: 'analytics' }],
        objects: [
          { name: 'events', schema: 'public', type: 'table', rows: 10 },
          { name: 'events', schema: 'analytics', type: 'table', rows: 20 },
        ],
        columns: {},
      },
    });
    sessionSig.set(
      makeSession({
        engine: 'postgres',
        capabilities: {
          engine: 'postgres',
          hierarchy: 'db-schema-table',
          identifierQuote: '"',
          supportsUsers: true,
          supportsProcessList: true,
          supportsRoutines: true,
          supportsExplain: true,
          supportsSchemas: true,
        },
      })
    );

    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'pgdb');
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    const objects = comp.filteredSortedObjects();
    const publicEvents = objects.find((o) => o.schema === 'public' && o.name === 'events')!;
    const analyticsEvents = objects.find((o) => o.schema === 'analytics' && o.name === 'events')!;

    comp.onRowCheckboxClick(new MouseEvent('click'), analyticsEvents);
    expect(comp.isSelected(analyticsEvents)).toBe(true);
    expect(comp.isSelected(publicEvents)).toBe(false);
    expect(comp.selectedTables()).toEqual(['analytics.events']);

    comp.exportSelected();
    expect(openTransferSpy).toHaveBeenCalledWith(
      'pgdb',
      'analytics.events',
      ['analytics.events'],
      'analytics'
    );

    comp.onRowCheckboxClick(new MouseEvent('click'), publicEvents);
    expect(comp.selectedTables()).toEqual(['analytics.events', 'public.events']);
    comp.exportSelected();
    expect(openTransferSpy).toHaveBeenLastCalledWith(
      'pgdb',
      'analytics.events',
      ['analytics.events', 'public.events'],
      undefined
    );
  });

  it('displays SQLite truncate emulation note inside the batch dialog', async () => {
    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'main' }]);
    schemaStore.objectsByDb.set({
      main: {
        database: 'main',
        objects: [{ name: 'notes', type: 'table', rows: 5 }],
        columns: {},
      },
    });
    sessionSig.set(
      makeSession({
        engine: 'sqlite',
        capabilities: {
          engine: 'sqlite',
          hierarchy: 'db-table',
          identifierQuote: '"',
          supportsUsers: false,
          supportsProcessList: false,
          supportsRoutines: false,
          supportsExplain: true,
          tableOps: {
            supportsTruncate: true,
            restartIdentity: true,
            ignoreForeignKeys: true,
            ifExists: true,
            truncateNote: 'SQLite emulates TRUNCATE TABLE with DELETE FROM.',
          },
        },
      })
    );

    const fixture = TestBed.createComponent(DatabaseOverviewComponent);
    fixture.componentRef.setInput('database', 'main');
    fixture.detectChanges();

    fixture.componentInstance.openBatch(['notes'], 'truncate');
    fixture.detectChanges();
    await fixture.whenStable();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('SQLite emulates TRUNCATE TABLE with DELETE FROM.');
  });
});
