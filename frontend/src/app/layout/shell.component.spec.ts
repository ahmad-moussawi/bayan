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

  beforeEach(async () => {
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
});
