import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DevApiEndpoint } from '../../core/models/dev-api.model';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { DevApiService } from '../../core/services/dev-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { DevApiTabComponent, quoteShell } from './dev-api-tab.component';

function mockEndpoint(overrides: Partial<DevApiEndpoint> = {}): DevApiEndpoint {
  return {
    id: 'ep-1',
    database: 'shop',
    engine: 'sqlite',
    addr: '127.0.0.1:4000',
    baseUrl: 'http://127.0.0.1:4000',
    enableRest: true,
    enableGraphql: true,
    restBaseUrl: 'http://127.0.0.1:4000/rest',
    openApiUrl: 'http://127.0.0.1:4000/openapi.json',
    docsUrl: 'http://127.0.0.1:4000/docs',
    graphqlUrl: 'http://127.0.0.1:4000/graphql',
    graphqlSdlUrl: 'http://127.0.0.1:4000/graphql/schema.sdl',
    readOnly: true,
    hasApiKey: false,
    corsOrigins: ['*'],
    tables: [
      {
        name: 'products',
        type: 'table',
        primaryKey: ['id'],
        writable: false,
        rowPath: '/rest/products',
        columnCount: 3,
        foreignKeyCount: 0,
      },
    ],
    startedAt: '2026-12-20T14:00:00Z',
    refreshedAt: '2026-12-20T14:00:00Z',
    requestCount: 4,
    ...overrides,
  };
}

describe('DevApiTabComponent', () => {
  it('prefills database, starts endpoint, renders active links, refreshes, and stops', async () => {
    const endpointsSig = signal<DevApiEndpoint[]>([]);
    const startSpy = vi.fn().mockImplementation(async () => {
      const ep = mockEndpoint();
      endpointsSig.set([ep]);
      return ep;
    });
    const refreshSpy = vi.fn().mockResolvedValue(mockEndpoint());
    const stopSpy = vi.fn().mockImplementation(async () => {
      endpointsSig.set([]);
    });

    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'Local Shop',
              engine: 'sqlite',
              username: '',
              database: 'shop',
              readOnly: false,
              serverVersion: '3.49',
              capabilities: {
                engine: 'sqlite',
                hierarchy: 'db-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: false,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: endpointsSig,
            loading: signal(false),
            error: signal(null),
            activeCount: signal(0),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: startSpy,
            refreshEndpoint: refreshSpy,
            stopEndpoint: stopSpy,
          },
        },
        {
          provide: DbApiService,
          useValue: {
            listObjects: vi.fn().mockResolvedValue({
              database: 'shop',
              objects: [{ name: 'products', type: 'table' }],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'shop' }]);
    schemaStore.activeDatabase.set('shop');

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'shop');
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    expect(comp.selectedDatabase()).toBe('shop');
    expect(comp.cliCommand()).toContain('bayan api');

    const host: HTMLElement = fixture.nativeElement;
    (host.querySelector('[data-testid="dev-api-start-btn"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(startSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        database: 'shop',
        readOnly: true,
        port: 0,
        enableRest: true,
        enableGraphql: true,
      })
    );
    expect(host.textContent).toContain('http://127.0.0.1:4000/rest');
    expect(host.textContent).toContain('http://127.0.0.1:4000/docs');
    expect(host.textContent).toContain('http://127.0.0.1:4000/graphql');
    expect(host.textContent).toContain('REST Playground');
    expect(host.textContent).toContain('GraphQL Playground');
    expect(host.querySelector('[data-testid="dev-api-primary-card-ep-1-docs"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="dev-api-primary-card-ep-1-graphql"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="dev-api-open-ep-1-docs"]')?.textContent).toContain('Open Playground');
    expect(host.querySelector('[data-testid="dev-api-open-ep-1-graphql"]')?.textContent).toContain('Open Playground');

    // Advanced options drawer toggles CLI preview
    expect(host.querySelector('[data-testid="dev-api-cli-preview"]')).toBeNull();
    (host.querySelector('[data-testid="dev-api-advanced-toggle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.querySelector('[data-testid="dev-api-cli-preview"]')?.textContent).toContain('bayan api');

    (host.querySelector('[data-testid="dev-api-refresh-ep-1"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(refreshSpy).toHaveBeenCalledWith('ep-1');

    (host.querySelector('[data-testid="dev-api-stop-ep-1"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(stopSpy).toHaveBeenCalledWith('ep-1');
  });

  it('forces read-only mode when the active session is read-only', async () => {
    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'RO DB',
              engine: 'sqlite',
              username: '',
              database: 'main',
              readOnly: true,
              serverVersion: '3.49',
              capabilities: {
                engine: 'sqlite',
                hierarchy: 'db-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: false,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(0),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: vi.fn(),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            listObjects: vi.fn().mockResolvedValue({ database: 'main', objects: [], columns: {} }),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const rwBtn = fixture.nativeElement.querySelector('[data-testid="dev-api-mode-rw"]') as HTMLButtonElement;
    expect(rwBtn.disabled).toBe(true);
    expect(fixture.componentInstance.readOnly()).toBe(true);
  });

  it('renders a button and uses desktop openDesktopUrl bridge in desktop mode', async () => {
    const openDesktopUrlSpy = vi.fn().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: ConfigService,
          useValue: { config: signal({ mode: 'local', desktop: true, devApiEnabled: true, readOnly: false, version: '0.1', supportedEngines: ['sqlite'], servers: [] }) },
        },
        {
          provide: AuthService,
          useValue: { session: signal({ id: 's1', label: 'Local', engine: 'sqlite', username: '', database: 'shop', readOnly: false, serverVersion: '3.49', capabilities: { engine: 'sqlite', hierarchy: 'db-table', supportsUsers: false, supportsProcessList: false, supportsRoutines: false, supportsExplain: true, supportsSchemas: false, tableOps: {}, exportOptions: {} } }) },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([mockEndpoint()]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(1),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: vi.fn(),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
            openDesktopUrl: openDesktopUrlSpy,
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const docsBtn = fixture.nativeElement.querySelector('[data-testid="dev-api-open-ep-1-docs"]') as HTMLElement;
    expect(docsBtn).toBeTruthy();
    expect(docsBtn.tagName).toBe('BUTTON');
    docsBtn.click();
    await fixture.whenStable();

    expect(openDesktopUrlSpy).toHaveBeenCalledWith('http://127.0.0.1:4000/docs');
  });

  it('uses window.runtime.BrowserOpenURL when running in Wails even if config.desktop is false', async () => {
    const browserOpenSpy = vi.fn();
    const g = globalThis as { runtime?: { BrowserOpenURL?: (url: string) => void } };
    const prevRuntime = g.runtime;
    g.runtime = { BrowserOpenURL: browserOpenSpy };
    try {
      await TestBed.configureTestingModule({
        imports: [DevApiTabComponent],
        providers: [
          {
            provide: ConfigService,
            useValue: { config: signal({ mode: 'local', desktop: false, devApiEnabled: true, readOnly: false, version: '0.1', supportedEngines: ['sqlite'], servers: [] }) },
          },
          {
            provide: AuthService,
            useValue: { session: signal({ id: 's1', label: 'Local', engine: 'sqlite', username: '', database: 'shop', readOnly: false, serverVersion: '3.49', capabilities: { engine: 'sqlite', hierarchy: 'db-table', supportsUsers: false, supportsProcessList: false, supportsRoutines: false, supportsExplain: true, supportsSchemas: false, tableOps: {}, exportOptions: {} } }) },
          },
          {
            provide: DevApiService,
            useValue: {
              endpoints: signal([mockEndpoint()]),
              loading: signal(false),
              error: signal(null),
              activeCount: signal(1),
              loadEndpoints: vi.fn().mockResolvedValue([]),
              startEndpoint: vi.fn(),
              refreshEndpoint: vi.fn(),
              stopEndpoint: vi.fn(),
              openDesktopUrl: vi.fn(),
            },
          },
          {
            provide: DbApiService,
            useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
          },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(DevApiTabComponent);
      fixture.detectChanges();
      await fixture.whenStable();

      const docsBtn = fixture.nativeElement.querySelector('[data-testid="dev-api-open-ep-1-docs"]') as HTMLElement;
      expect(docsBtn.tagName).toBe('BUTTON');
      docsBtn.click();
      await fixture.whenStable();

      expect(browserOpenSpy).toHaveBeenCalledWith('http://127.0.0.1:4000/docs');
    } finally {
      if (prevRuntime === undefined) {
        delete g.runtime;
      } else {
        g.runtime = prevRuntime;
      }
    }
  });

  it('hides port input and shows mounted note in server mode', async () => {
    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: ConfigService,
          useValue: { config: signal({ mode: 'server', desktop: false, devApiEnabled: true, readOnly: false, version: '0.1', supportedEngines: ['sqlite'], servers: [] }) },
        },
        {
          provide: AuthService,
          useValue: { session: signal({ id: 's1', label: 'Remote', engine: 'sqlite', username: '', database: 'shop', readOnly: false, serverVersion: '3.49', capabilities: { engine: 'sqlite', hierarchy: 'db-table', supportsUsers: false, supportsProcessList: false, supportsRoutines: false, supportsExplain: true, supportsSchemas: false, tableOps: {}, exportOptions: {} } }) },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([mockEndpoint({ mounted: true, baseUrl: 'https://bayan.example.com/dev-api/ep-1', restBaseUrl: 'https://bayan.example.com/dev-api/ep-1/rest', docsUrl: 'https://bayan.example.com/dev-api/ep-1/docs', openApiUrl: 'https://bayan.example.com/dev-api/ep-1/openapi.json' })]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(1),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: vi.fn(),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('[data-testid="dev-api-port-input"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="dev-api-mounted-note"]')).toBeTruthy();
    expect(fixture.nativeElement.textContent).toContain('Mounted');
  });

  it('uses safe POSIX single-quote escaping in quoteShell', () => {
    expect(quoteShell('mydb')).toBe('mydb');
    expect(quoteShell("$(whoami)'test")).toBe("'$(whoami)'\\''test'");
  });

  it('clears selectedTables when initialDatabase changes', async () => {
    const startSpy = vi.fn().mockResolvedValue(mockEndpoint());
    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: { session: signal({ id: 's1', label: 'Local', engine: 'sqlite', username: '', database: 'shop', readOnly: false, serverVersion: '3.49', capabilities: { engine: 'sqlite', hierarchy: 'db-table', supportsUsers: false, supportsProcessList: false, supportsRoutines: false, supportsExplain: true, supportsSchemas: false, tableOps: {}, exportOptions: {} } }) },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(0),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: startSpy,
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'shop');
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.selectedTables.set(['products']);
    fixture.componentRef.setInput('initialDatabase', 'analytics');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.selectedDatabase()).toBe('analytics');
    expect(fixture.componentInstance.selectedTables()).toEqual([]);
  });

  it('toggles REST and GraphQL protocols, updates cliCommand, and disables Start when both off', async () => {
    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'Local',
              engine: 'sqlite',
              username: '',
              database: 'shop',
              readOnly: false,
              serverVersion: '3.49',
              capabilities: {
                engine: 'sqlite',
                hierarchy: 'db-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: false,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(0),
            loadEndpoints: vi.fn().mockResolvedValue([]),
            startEndpoint: vi.fn(),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'shop');
    fixture.detectChanges();
    await fixture.whenStable();

    const host: HTMLElement = fixture.nativeElement;
    const restBox = host.querySelector('[data-testid="dev-api-proto-rest"]') as HTMLInputElement;
    const gqlBox = host.querySelector('[data-testid="dev-api-proto-graphql"]') as HTMLInputElement;
    const startBtn = host.querySelector('[data-testid="dev-api-start-btn"]') as HTMLButtonElement;

    expect(restBox.type).toBe('checkbox');
    expect(gqlBox.type).toBe('checkbox');
    expect(fixture.componentInstance.cliCommand()).toContain('bayan api');

    // GraphQL only
    restBox.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.cliCommand()).toContain('bayan graphql');
    expect(startBtn.disabled).toBe(false);

    // Both off -> disabled
    gqlBox.click();
    fixture.detectChanges();
    expect(startBtn.disabled).toBe(true);

    // REST only
    restBox.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.cliCommand()).toContain('bayan rest');
    expect(startBtn.disabled).toBe(false);
  });

  it('opens endpoint dashboard, tunes tables live, views and clears request logs', async () => {
    const ep = mockEndpoint({
      readOnly: false,
      allTables: [
        {
          name: 'products',
          type: 'table',
          primaryKey: ['id'],
          writable: true,
          active: true,
          rowPath: '/rest/products',
          columnCount: 3,
          foreignKeyCount: 0,
        },
        {
          name: 'audit_logs',
          type: 'table',
          primaryKey: ['id'],
          writable: true,
          active: true,
          readOnlyOverride: false,
          rowPath: '/rest/audit_logs',
          columnCount: 4,
          foreignKeyCount: 0,
        },
      ],
      errorCount: 1,
      avgLatencyMs: 3.5,
    });
    const endpointsSig = signal<DevApiEndpoint[]>([ep]);
    const updateSpy = vi.fn().mockResolvedValue(ep);
    const getLogsSpy = vi.fn().mockResolvedValue([
      {
        id: 1,
        timestamp: '2026-12-20T19:00:00Z',
        protocol: 'rest',
        method: 'GET',
        path: '/rest/products',
        status: 200,
        durationMs: 2,
        bytes: 128,
      },
      {
        id: 2,
        timestamp: '2026-12-20T19:00:01Z',
        protocol: 'graphql',
        method: 'POST',
        path: '/graphql',
        operation: 'query products',
        status: 200,
        durationMs: 5,
        bytes: 256,
        hasGqlErrors: true,
        error: 'sample error',
      },
    ]);
    const clearLogsSpy = vi.fn().mockResolvedValue(undefined);

    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'Local',
              engine: 'sqlite',
              username: '',
              database: 'shop',
              readOnly: false,
              serverVersion: '3.49',
              capabilities: {
                engine: 'sqlite',
                hierarchy: 'db-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: false,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: endpointsSig,
            loading: signal(false),
            error: signal(null),
            activeCount: signal(1),
            loadEndpoints: vi.fn().mockResolvedValue([ep]),
            startEndpoint: vi.fn(),
            updateEndpoint: updateSpy,
            getLogs: getLogsSpy,
            clearLogs: clearLogsSpy,
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const host: HTMLElement = fixture.nativeElement;
    (host.querySelector('[data-testid="dev-api-manage-ep-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    // Overview shows stats and primary playgrounds
    expect(host.querySelector('[data-testid="dev-api-back-btn"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="dev-api-primary-card-ep-1-docs"]')).toBeTruthy();

    // Switch to Tables tab and deactivate products + set audit_logs read-only
    (host.querySelector('[data-testid="dev-api-dash-tab-tables"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const prodActive = host.querySelector('[data-testid="dev-api-table-active-products"]') as HTMLInputElement;
    prodActive.click();
    await fixture.whenStable();
    expect(updateSpy).toHaveBeenCalledWith('ep-1', { activeTables: ['audit_logs'] });

    const auditRo = host.querySelector('[data-testid="dev-api-table-ro-audit_logs"]') as HTMLInputElement;
    auditRo.click();
    await fixture.whenStable();
    expect(updateSpy).toHaveBeenCalledWith('ep-1', { readOnlyTables: ['audit_logs'] });

    // Switch to Request Logs tab, filter errors, and clear
    (host.querySelector('[data-testid="dev-api-dash-tab-logs"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(getLogsSpy).toHaveBeenCalledWith('ep-1', 100);
    expect(host.textContent).toContain('/rest/products');
    expect(host.textContent).toContain('query products');

    (host.querySelector('[data-testid="dev-api-logs-filter-errors"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.textContent).not.toContain('/rest/products');
    expect(host.textContent).toContain('query products');

    (host.querySelector('[data-testid="dev-api-logs-clear"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(clearLogsSpy).toHaveBeenCalledWith('ep-1');

    // Back returns to list view
    (host.querySelector('[data-testid="dev-api-back-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.querySelector('[data-testid="dev-api-start-btn"]')).toBeTruthy();
  });

  it('reverts checkbox state on failed PATCH, ignores stale log responses, and includes --database override for saved connections', async () => {
    const ep = mockEndpoint({ readOnly: false });
    let resolveStaleLogs!: (val: { id: number; timestamp: string; protocol: string; method: string; path: string; status: number; durationMs: number; bytes: number }[]) => void;
    const staleLogsPromise = new Promise<{ id: number; timestamp: string; protocol: string; method: string; path: string; status: number; durationMs: number; bytes: number }[]>((res) => {
      resolveStaleLogs = res;
    });

    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              connectionId: 'conn-1',
              label: 'Prod PG',
              engine: 'postgres',
              username: 'app',
              database: 'defaultdb',
              readOnly: false,
              serverVersion: '16',
              capabilities: {
                engine: 'postgres',
                hierarchy: 'db-schema-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: true,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: signal([ep]),
            loading: signal(false),
            error: signal(null),
            activeCount: signal(1),
            loadEndpoints: vi.fn().mockResolvedValue([ep]),
            startEndpoint: vi.fn(),
            updateEndpoint: vi.fn().mockRejectedValue(new Error('forbidden')),
            getLogs: vi.fn().mockReturnValue(staleLogsPromise),
            clearLogs: vi.fn().mockResolvedValue(undefined),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'analytics', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'analytics');
    fixture.detectChanges();
    await fixture.whenStable();

    // --database override included when saved non-SQLite connection switches DB
    expect(fixture.componentInstance.cliCommand()).toContain('--connection');
    expect(fixture.componentInstance.cliCommand()).toContain('--database analytics');

    const host: HTMLElement = fixture.nativeElement;
    (host.querySelector('[data-testid="dev-api-manage-ep-1"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Failed PATCH reverts live readOnly checkbox DOM state
    const roBox = host.querySelector('[data-testid="dev-api-live-ro"]') as HTMLInputElement;
    expect(roBox.checked).toBe(false);
    roBox.click();
    await fixture.whenStable();
    expect(roBox.checked).toBe(false);

    // Clear logs invalidates in-flight stale loadLogs response
    (host.querySelector('[data-testid="dev-api-dash-tab-logs"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    (host.querySelector('[data-testid="dev-api-logs-clear"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    resolveStaleLogs([
      { id: 99, timestamp: '2026-12-20T19:00:00Z', protocol: 'rest', method: 'GET', path: '/rest/stale', status: 200, durationMs: 1, bytes: 10 },
    ]);
    await fixture.whenStable();
    expect(fixture.componentInstance.logs().length).toBe(0);
  });

  it('waits for loadEndpoints on reload before closing a deep-linked dashboard and loads logs once ready', async () => {
    const ep = mockEndpoint({ id: 'ep-reload', database: 'shop' });
    const endpointsSig = signal<DevApiEndpoint[]>([]);
    let resolveLoad!: (eps: DevApiEndpoint[]) => void;
    const loadPromise = new Promise<DevApiEndpoint[]>((res) => {
      resolveLoad = res;
    });
    const getLogsSpy = vi.fn().mockResolvedValue([
      { id: 1, timestamp: '2026-12-20T19:00:00Z', protocol: 'rest', method: 'GET', path: '/rest/products', status: 200, durationMs: 2, bytes: 42 },
    ]);

    await TestBed.configureTestingModule({
      imports: [DevApiTabComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              label: 'Local Shop',
              engine: 'sqlite',
              username: '',
              database: 'shop',
              readOnly: false,
              serverVersion: '3.49',
              capabilities: {
                engine: 'sqlite',
                hierarchy: 'db-table',
                supportsUsers: false,
                supportsProcessList: false,
                supportsRoutines: false,
                supportsExplain: true,
                supportsSchemas: false,
                tableOps: {},
                exportOptions: {},
              },
            }),
          },
        },
        {
          provide: DevApiService,
          useValue: {
            endpoints: endpointsSig,
            loading: signal(true),
            error: signal(null),
            activeCount: signal(0),
            loadEndpoints: vi.fn().mockReturnValue(loadPromise),
            startEndpoint: vi.fn(),
            updateEndpoint: vi.fn(),
            getLogs: getLogsSpy,
            clearLogs: vi.fn(),
            refreshEndpoint: vi.fn(),
            stopEndpoint: vi.fn(),
          },
        },
        {
          provide: DbApiService,
          useValue: { listObjects: vi.fn().mockResolvedValue({ database: 'shop', objects: [], columns: {} }) },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DevApiTabComponent);
    fixture.componentRef.setInput('initialEndpointId', 'ep-reload');
    fixture.componentRef.setInput('initialDashboardTab', 'logs');
    fixture.detectChanges();
    await Promise.resolve();

    // Still loading: must keep deep-linked endpoint selected instead of closing it.
    expect(fixture.componentInstance.selectedEndpointId()).toBe('ep-reload');
    expect(fixture.componentInstance.dashboardTab()).toBe('logs');

    // Finish loading with the endpoint present.
    endpointsSig.set([ep]);
    resolveLoad([ep]);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.selectedEndpointId()).toBe('ep-reload');
    expect(getLogsSpy).toHaveBeenCalledWith('ep-reload', 100);
  });
});
