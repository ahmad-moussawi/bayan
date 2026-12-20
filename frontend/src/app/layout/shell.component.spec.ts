import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AppConfig } from '../core/models/config.model';
import { SessionInfo } from '../core/models/session.model';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import {
  ConnectionStoreService,
  SavedConnection,
} from '../core/services/connection-store.service';
import { ShellComponent } from './shell.component';

describe('ShellComponent (SQLite session display & filtering)', () => {
  const sessionSig = signal<SessionInfo | null>({
    id: 'sess-sqlite',
    label: 'sample.sqlite',
    engine: 'sqlite',
    username: '',
    database: '/data/sample.sqlite',
    readOnly: false,
    sshEnabled: false,
    serverVersion: 'SQLite 3.47.0',
    capabilities: {
      engine: 'sqlite',
      hierarchy: 'db-table',
      identifierQuote: '"',
      defaultPort: 0,
      supportsUsers: false,
      supportsProcessList: false,
      supportsRoutines: false,
      supportsExplain: true,
      supportsShowDDL: true,
    },
  });
  const configSig = signal<AppConfig>({
    mode: 'local',
    readOnly: false,
    version: '0.1',
    connectionsStorage: 'file',
    keychainAvailable: true,
    supportedEngines: ['mysql', 'mariadb', 'postgres', 'sqlite'],
    servers: [],
  });
  const savedSig = signal<SavedConnection[]>([
    {
      id: 'c-sqlite',
      name: 'Scratch',
      color: 'emerald',
      engine: 'sqlite',
      transport: 'file',
      username: '',
      rememberPassword: false,
      hasSavedPassword: false,
      database: '/data/sample.sqlite',
      tls: 'false',
      readOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'c-pg',
      name: 'Prod PG',
      color: 'blue',
      engine: 'postgres',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 5432,
      username: 'postgres',
      rememberPassword: false,
      hasSavedPassword: false,
      database: 'app',
      tls: 'preferred',
      readOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ]);

  const connectionLostSig = signal<string | null>(null);
  const reconnectingSig = signal(false);
  const reconnectSpy = vi.fn().mockResolvedValue('reconnected');
  const clearLostSpy = vi.fn(() => connectionLostSig.set(null));

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    connectionLostSig.set(null);
    reconnectingSig.set(false);
    reconnectSpy.mockClear();
    clearLostSpy.mockClear();
    sessionSig.set({
      id: 'sess-sqlite',
      label: 'sample.sqlite',
      engine: 'sqlite',
      username: '',
      database: '/data/sample.sqlite',
      readOnly: false,
      sshEnabled: false,
      serverVersion: 'SQLite 3.47.0',
      capabilities: {
        engine: 'sqlite',
        hierarchy: 'db-table',
        identifierQuote: '"',
        defaultPort: 0,
        supportsUsers: false,
        supportsProcessList: false,
        supportsRoutines: false,
        supportsExplain: true,
        supportsShowDDL: true,
      },
    });
    configSig.set({
      mode: 'local',
      readOnly: false,
      version: '0.1',
      connectionsStorage: 'file',
      keychainAvailable: true,
      supportedEngines: ['mysql', 'mariadb', 'postgres', 'sqlite'],
      servers: [],
    });
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.open = true;
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.open = false;
        this.dispatchEvent(new Event('close'));
      };
    }

    await TestBed.configureTestingModule({
      imports: [ShellComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            checking: signal(false),
            connected: signal(true),
            session: sessionSig,
            error: signal(null),
            connectionLost: connectionLostSig,
            reconnecting: reconnectingSig,
            reconnectSeq: signal(0),
            reconnect: reconnectSpy,
            clearConnectionLost: clearLostSpy,
            login: vi.fn().mockResolvedValue(true),
            logout: vi.fn().mockResolvedValue(undefined),
            testConnection: vi.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            config: configSig,
            loading: signal(false),
            error: signal(null),
          },
        },
        {
          provide: ConnectionStoreService,
          useValue: {
            connections: savedSig,
            activeConnectionId: signal(null),
            managerOpenSeq: signal(0),
            managerTargetId: signal(null),
            storageMode: signal<'file' | 'browser'>('file'),
            connectionsFilePath: signal('/tmp/connections.yaml'),
            keychainAvailable: signal(true),
            localSSH: signal(null),
            getById: (id: string) => savedSig().find((c) => c.id === id),
            requestOpenManager: vi.fn(),
            setActiveConnectionId: vi.fn(),
            markUsed: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('formats SQLite labels cleanly without @ prefix or fallback host:port and hides ad-hoc SQLite in server mode', () => {
    const fixture = TestBed.createComponent(ShellComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    const sess = sessionSig()!;
    expect(comp.sessionDisplayLabel(sess)).toBe('sample.sqlite');
    expect(comp.sessionSubLabel(sess)).toBe('/data/sample.sqlite');
    expect(comp.connHostLabel(sess)).toBe('/data/sample.sqlite');
    expect(comp.savedHostLabel(savedSig()[0])).toBe('/data/sample.sqlite');

    // Local mode finds SQLite saved connections by file path.
    comp.connSearch.set('/data/sample');
    expect(comp.filteredSavedConnections().map((c) => c.id)).toEqual(['c-sqlite']);

    // Server mode hides saved SQLite connections from switcher.
    comp.connSearch.set('');
    configSig.set({ ...configSig(), mode: 'server' });
    fixture.detectChanges();
    expect(comp.filteredSavedConnections().map((c) => c.id)).toEqual(['c-pg']);
  });

  it('removes redundant top-bar quick buttons, shows connection-lost reconnect banner, and preserves tabs on same-connection reconnect', async () => {
    const fixture = TestBed.createComponent(ShellComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    const header = hostEl.querySelector('header') as HTMLElement;
    expect(header.querySelector('[title="New SQL Query"]')).toBeNull();
    expect(header.querySelector('[aria-label="Import and Export"]')).toBeNull();
    expect(header.querySelector('[aria-label="Server Admin and Metrics"]')).toBeNull();

    // Open a SQL tab with unsaved SQL
    comp.workspace.addSqlTab('main', 'SELECT 42;');
    const mountKeyBefore = comp.workspaceMountKey();
    fixture.detectChanges();

    // Simulate connection drop
    connectionLostSig.set('MySQL server has gone away');
    fixture.detectChanges();

    const banner = hostEl.querySelector('[data-testid="connection-lost-banner"]') as HTMLElement;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Connection lost');
    expect(header.textContent).toContain('Disconnected');

    const reconnectBtn = hostEl.querySelector('[data-testid="reconnect-btn"]') as HTMLButtonElement;
    reconnectBtn.click();
    await fixture.whenStable();
    expect(reconnectSpy).toHaveBeenCalledTimes(1);

    // Simulate backend minting a new session ID for the same SQLite database path
    sessionSig.set({ ...sessionSig()!, id: 'sess-sqlite-reconnected' });
    fixture.detectChanges();

    expect(comp.workspaceMountKey()).toBe(mountKeyBefore);
    expect(comp.workspace.tabs().some((t) => t.kind === 'sql' && t.sql === 'SELECT 42;')).toBe(true);
  });

  it('uses a true-centered 3-column top bar with theme toggle and right-aligned app menu popover', async () => {
    const fixture = TestBed.createComponent(ShellComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    const header = hostEl.querySelector('header') as HTMLElement;
    expect(header.className).toContain('grid-cols-[1fr_auto_1fr]');
    expect(header.querySelector('[data-testid="top-bar-search-btn"]')).toBeTruthy();
    expect(header.textContent).not.toContain('File');
    expect(header.textContent).not.toContain('Database');

    // Theme toggle flips ThemeService.isDark()
    const initialDark = comp.themeService.isDark();
    (header.querySelector('[data-testid="top-bar-theme-toggle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.themeService.isDark()).toBe(!initialDark);

    // Toggle back to restore initial state
    (header.querySelector('[data-testid="top-bar-theme-toggle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.themeService.isDark()).toBe(initialDark);

    // App menu opens grouped popover and dispatches actions
    const menuTrigger = header.querySelector('[data-testid="app-menu-trigger"]') as HTMLButtonElement;
    expect(menuTrigger).toBeTruthy();
    menuTrigger.click();
    fixture.detectChanges();

    const popover = document.querySelector('[data-testid="app-menu-popover"]') as HTMLElement;
    expect(popover).toBeTruthy();
    expect(popover.textContent).toContain('Workspace');
    expect(popover.textContent).toContain('Tools & Database');
    expect(popover.textContent).toContain('Connection');
    expect(popover.textContent).toContain('Help');

    const sqlCountBefore = comp.workspace.tabs().filter((t) => t.kind === 'sql').length;
    (popover.querySelector('[data-testid="app-menu-new-sql"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(comp.workspace.tabs().filter((t) => t.kind === 'sql').length).toBe(sqlCountBefore + 1);
    expect(document.querySelector('[data-testid="app-menu-popover"]')).toBeNull();
  });
});
