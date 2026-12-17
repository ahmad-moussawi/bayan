import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AppConfig } from '../../core/models/config.model';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import {
  ConnectionStoreService,
  SaveConnectionInput,
  SavedConnection,
} from '../../core/services/connection-store.service';
import { ConnectionManagerDialogComponent } from './connection-manager-dialog.component';

describe('ConnectionManagerDialogComponent', () => {
  const managerOpenSeqSig = signal(0);
  const managerTargetIdSig = signal<string | null>(null);
  const connectionsSig = signal<SavedConnection[]>([]);
  const activeConnectionIdSig = signal<string | null>(null);
  let loginSpy: ReturnType<typeof vi.fn>;
  let saveSpy: ReturnType<typeof vi.fn>;
  let markUsedSpy: ReturnType<typeof vi.fn>;
  const configSig = signal<AppConfig>({
    mode: 'local',
    readOnly: false,
    version: '0.1.0-dev',
    connectionsStorage: 'file',
    keychainAvailable: true,
    supportedEngines: ['mysql', 'mariadb'],
    servers: [],
  });

  beforeEach(async () => {
    managerOpenSeqSig.set(0);
    managerTargetIdSig.set(null);
    connectionsSig.set([]);
    activeConnectionIdSig.set(null);
    configSig.set({
      mode: 'local',
      readOnly: false,
      version: '0.1.0-dev',
      connectionsStorage: 'file',
      keychainAvailable: true,
      supportedEngines: ['mysql', 'mariadb'],
      servers: [],
    });
    loginSpy = vi.fn().mockResolvedValue(true);
    saveSpy = vi.fn(async (input: SaveConnectionInput): Promise<SavedConnection> => ({
      ...input,
      id: input.id ?? 'conn-saved',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }));
    markUsedSpy = vi.fn().mockResolvedValue(undefined);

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
      imports: [ConnectionManagerDialogComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            connected: signal(false),
            session: signal(null),
            error: signal<string | null>(null),
            login: loginSpy,
            testConnection: vi.fn().mockResolvedValue({
              ok: true,
              engine: 'mysql',
              serverVersion: '8.4.3',
              latencyMs: 3,
            }),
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
            connections: connectionsSig,
            activeConnectionId: activeConnectionIdSig,
            managerOpenSeq: managerOpenSeqSig,
            managerTargetId: managerTargetIdSig,
            storageMode: signal<'file' | 'browser'>('file'),
            connectionsFilePath: signal('/tmp/connections.yaml'),
            keychainAvailable: signal(true),
            localSSH: signal(null),
            getById: (id: string) => connectionsSig().find((c) => c.id === id),
            requestOpenManager: (target?: string) => {
              managerTargetIdSig.set(target ?? null);
              managerOpenSeqSig.update((n) => n + 1);
            },
            save: saveSpy,
            duplicate: vi.fn(),
            remove: vi.fn(),
            markUsed: markUsedSpy,
            setActiveConnectionId: vi.fn(),
          },
        },
      ],
    }).compileComponents();
  });

  it('uses viewport-safe dialog sizing, supports General/SSH tabs, inline transport toggle, and validation fallback', async () => {
    const fixture = TestBed.createComponent(ConnectionManagerDialogComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    const dialogEl = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialogEl.getAttribute('closedby')).toBe('any');
    expect(dialogEl.className).toContain('max-h-[calc(100dvh-1.5rem)]');
    expect(dialogEl.getAttribute('role')).toBeNull();
    expect(dialogEl.getAttribute('aria-modal')).toBeNull();

    managerOpenSeqSig.set(1);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(comp.dialogOpen()).toBe(true);
    expect(comp.activeFormTab()).toBe('general');

    // Inline TCP <-> Unix socket toggle replaces separate Transport dropdown.
    expect(fixture.nativeElement.querySelector('#conn-host')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#conn-socket')).toBeNull();
    comp.toggleTransport();
    fixture.detectChanges();
    expect(comp.form.transport).toBe('socket');
    expect(fixture.nativeElement.querySelector('#conn-socket')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#conn-host')).toBeNull();
    comp.toggleTransport();
    fixture.detectChanges();

    // Switch to SSH tab and enable SSH tunnel -> ON badge renders.
    const tabs = Array.from(
      fixture.nativeElement.querySelectorAll('[role="tab"]')
    ) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['General', 'SSH Tunnel']);
    tabs[1].click();
    comp.form.sshEnabled = true;
    fixture.detectChanges();
    expect(comp.activeFormTab()).toBe('ssh');
    expect(tabs[1].textContent).toContain('ON');
    expect(fixture.nativeElement.textContent).toContain('SSH Host');

    // Submitting with blank username from SSH tab switches back to General and shows error.
    comp.form.username = '   ';
    await comp.saveAndConnect();
    fixture.detectChanges();
    expect(comp.activeFormTab()).toBe('general');
    expect(comp.statusNotice()).toEqual({ ok: false, message: 'Username is required.' });
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain(
      'Username is required.'
    );
  });

  it('shows Connect when an existing saved connection is unchanged, Save & Connect only when dirty or new, and connects on double-click', async () => {
    const savedConn: SavedConnection = {
      id: 'conn-1',
      name: 'Local MySQL',
      color: 'blue',
      engine: 'mysql',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 3306,
      username: 'root',
      rememberPassword: false,
      hasSavedPassword: false,
      database: 'app',
      tls: 'preferred',
      readOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    connectionsSig.set([savedConn]);

    const fixture = TestBed.createComponent(ConnectionManagerDialogComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    managerOpenSeqSig.set(1);
    fixture.detectChanges();
    await fixture.whenStable();

    const submitBtn = fixture.nativeElement.querySelector(
      'button[type="submit"]'
    ) as HTMLButtonElement;
    const saveBtn = [
      ...(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>),
    ].find((b) => b.textContent?.trim() === 'Save')!;

    expect(comp.hasUnsavedChanges()).toBe(false);
    expect(submitBtn.textContent?.trim()).toBe('Connect');
    expect(saveBtn.disabled).toBe(true);

    // Typing a session-only password (rememberPassword = false) keeps button as "Connect"
    comp.form.password = 'secret';
    fixture.detectChanges();
    expect(comp.hasUnsavedChanges()).toBe(false);
    expect(submitBtn.textContent?.trim()).toBe('Connect');

    // Editing a persisted field flips button to "Save & Connect" and enables "Save"
    const nameInput = fixture.nativeElement.querySelector(
      'input[name="connName"]'
    ) as HTMLInputElement;
    nameInput.value = 'Local MySQL Renamed';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.hasUnsavedChanges()).toBe(true);
    expect(submitBtn.textContent?.trim()).toBe('Save & Connect');
    expect(saveBtn.disabled).toBe(false);

    // Clicking "Save" clears dirty state back to "Connect"
    await comp.saveOnly();
    fixture.detectChanges();
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(comp.hasUnsavedChanges()).toBe(false);
    expect(submitBtn.textContent?.trim()).toBe('Connect');

    // New connection always shows "Save & Connect"
    comp.startNewConnection();
    fixture.detectChanges();
    expect(comp.hasUnsavedChanges()).toBe(true);
    expect(submitBtn.textContent?.trim()).toBe('Save & Connect');

    // Double-clicking duplicate button must NOT trigger connect
    saveSpy.mockClear();
    loginSpy.mockClear();
    const dupBtn = fixture.nativeElement.querySelector(
      'button[aria-label="Duplicate connection"]'
    ) as HTMLButtonElement;
    dupBtn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await fixture.whenStable();
    expect(loginSpy).not.toHaveBeenCalled();

    // Double-clicking the saved connection card connects immediately without saving again
    const savedCard = fixture.nativeElement.querySelector(
      '[title="Click to edit · Double-click to connect"]'
    ) as HTMLElement;
    savedCard.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await fixture.whenStable();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(loginSpy).toHaveBeenCalledTimes(1);
    expect(markUsedSpy).toHaveBeenCalledWith('conn-1');
  });

  it('renders SVG engine icons in the engine picker and saved list, and switches defaults when PostgreSQL is clicked', async () => {
    const savedPg: SavedConnection = {
      id: 'conn-pg',
      name: 'Analytics PG',
      color: 'blue',
      engine: 'postgres',
      transport: 'tcp',
      host: '127.0.0.1',
      port: 5432,
      username: 'postgres',
      rememberPassword: false,
      hasSavedPassword: false,
      database: 'analytics',
      tls: 'preferred',
      readOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    connectionsSig.set([savedPg]);

    const fixture = TestBed.createComponent(ConnectionManagerDialogComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    managerOpenSeqSig.set(1);
    fixture.detectChanges();
    await fixture.whenStable();

    // Saved connection list renders PostgreSQL SVG asset icon.
    const savedCard = fixture.nativeElement.querySelector(
      '[title="Click to edit · Double-click to connect"]'
    ) as HTMLElement;
    expect(savedCard.querySelector('[data-engine-icon="postgres"] img')?.getAttribute('src')).toBe(
      'icons/postgres.svg'
    );

    // Start new connection and verify MySQL, MariaDB, PostgreSQL radio buttons + icons.
    comp.startNewConnection(true);
    fixture.detectChanges();
    expect(comp.form.engine).toBe('mysql');
    expect(comp.form.port).toBe(3306);

    const mysqlOpt = fixture.nativeElement.querySelector('[data-engine-option="mysql"]') as HTMLButtonElement;
    const mariaOpt = fixture.nativeElement.querySelector('[data-engine-option="mariadb"]') as HTMLButtonElement;
    const pgOpt = fixture.nativeElement.querySelector('[data-engine-option="postgres"]') as HTMLButtonElement;
    expect(mysqlOpt.querySelector('[data-engine-icon="mysql"] img')?.getAttribute('src')).toBe(
      'icons/mysql.svg'
    );
    expect(mariaOpt.querySelector('[data-engine-icon="mariadb"] img')?.getAttribute('src')).toBe(
      'icons/mariadb.svg'
    );
    expect(pgOpt.querySelector('[data-engine-icon="postgres"] img')?.getAttribute('src')).toBe(
      'icons/postgres.svg'
    );
    expect(mysqlOpt.getAttribute('aria-checked')).toBe('true');

    pgOpt.click();
    fixture.detectChanges();
    expect(comp.form.engine).toBe('postgres');
    expect(comp.form.port).toBe(5432);
    expect(comp.form.username).toBe('postgres');
    expect(pgOpt.getAttribute('aria-checked')).toBe('true');

    // SQLite option renders in local mode and switches form to file path + createIfMissing (default false).
    const sqliteOpt = fixture.nativeElement.querySelector('[data-engine-option="sqlite"]') as HTMLButtonElement;
    expect(sqliteOpt).toBeTruthy();
    sqliteOpt.click();
    fixture.detectChanges();

    expect(comp.form.engine).toBe('sqlite');
    expect(comp.form.transport).toBe('file');
    expect(comp.form.createIfMissing).toBe(false);
    expect(fixture.nativeElement.querySelector('#conn-sqlite-path')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#conn-host')).toBeNull();
    expect(fixture.nativeElement.querySelector('input[name="connUsername"]')).toBeNull();

    // Server mode hides ad-hoc SQLite (including saved SQLite connections) while keeping pre-configured SQLite presets selectable.
    const savedSqlite: SavedConnection = {
      id: 'conn-sqlite',
      name: 'Local Scratch DB',
      color: 'emerald',
      engine: 'sqlite',
      transport: 'file',
      username: '',
      rememberPassword: false,
      hasSavedPassword: false,
      database: '/tmp/scratch.sqlite',
      createIfMissing: false,
      tls: 'false',
      readOnly: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    connectionsSig.set([savedPg, savedSqlite]);

    // Local mode filter matches SQLite by file path.
    comp.filterText.set('/tmp/scratch');
    fixture.detectChanges();
    expect(comp.filteredSaved().map((c) => c.id)).toEqual(['conn-sqlite']);
    comp.filterText.set('');

    configSig.set({
      mode: 'server',
      readOnly: false,
      version: '0.1',
      connectionsStorage: 'browser',
      keychainAvailable: false,
      supportedEngines: ['mysql', 'mariadb', 'postgres', 'sqlite'],
      servers: [
        {
          id: 'sqlite-preset',
          name: 'Preset SQLite',
          engine: 'sqlite',
          database: '/var/lib/woodb/app.sqlite',
          readOnly: true,
        },
      ],
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-engine-option="sqlite"]')).toBeNull();
    expect(comp.filteredSaved().some((c) => c.engine === 'sqlite')).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Preset SQLite');

    // Read-only preset locks the read-only checkbox.
    const presetBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
    ).find((b) => b.textContent?.includes('Preset SQLite'))!;
    presetBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const roCheckbox = fixture.nativeElement.querySelector(
      'input[name="connReadOnly"]'
    ) as HTMLInputElement;
    expect(roCheckbox.disabled).toBe(true);
  });
});
