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
    restBaseUrl: 'http://127.0.0.1:4000/rest',
    openApiUrl: 'http://127.0.0.1:4000/openapi.json',
    docsUrl: 'http://127.0.0.1:4000/docs',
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
      expect.objectContaining({ database: 'shop', readOnly: true, port: 0 })
    );
    expect(host.textContent).toContain('http://127.0.0.1:4000/rest');
    expect(host.textContent).toContain('http://127.0.0.1:4000/docs');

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
});
