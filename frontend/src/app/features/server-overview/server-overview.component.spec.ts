import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { ConnectionStoreService } from '../../core/services/connection-store.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ServerOverviewComponent } from './server-overview.component';

describe('ServerOverviewComponent', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  function setup(readOnly = false) {
    const openDatabaseSpy = vi.fn();

    TestBed.configureTestingModule({
      imports: [ServerOverviewComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            session: signal({
              id: 's1',
              connectionId: 'conn-dev',
              label: '127.0.0.1:3306',
              engine: 'mysql',
              username: 'root',
              readOnly,
              serverVersion: '8.4.3',
            }),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            config: signal({
              mode: 'local',
              readOnly: false,
              version: '0.1.0-dev',
              connectionsStorage: 'file',
              keychainAvailable: true,
              supportedEngines: ['mysql', 'mariadb'],
              servers: [],
            }),
          },
        },
        {
          provide: ConnectionStoreService,
          useValue: {
            getById: (id: string) =>
              id === 'conn-dev' ? { id: 'conn-dev', name: 'Local Docker MySQL' } : undefined,
          },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            databases: signal([
              { name: 'app_dev', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
              { name: 'analytics', charset: 'utf8mb4', collation: 'utf8mb4_unicode_ci' },
              { name: 'mysql', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
            ]),
            openedDatabases: signal(['app_dev']),
            activeDatabase: signal('app_dev'),
            loadingDatabases: signal(false),
            openDatabase: openDatabaseSpy,
            loadDatabases: vi.fn().mockResolvedValue(undefined),
            requestCreateDbDialog: vi.fn(),
          },
        },
      ],
    });

    return {
      workspace: TestBed.inject(WorkspaceService),
      openDatabaseSpy,
    };
  }

  it('displays server summary and non-system databases, filters/toggles system DBs, and opens a database tab when tabId is unset', () => {
    const { workspace, openDatabaseSpy } = setup(false);

    const fixture = TestBed.createComponent(ServerOverviewComponent);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('Local Docker MySQL');
    expect(host.textContent).toContain('8.4.3');
    expect(host.textContent).toContain('New Database');

    const dbRows = () => [...host.querySelectorAll('[data-testid="server-databases-list"] tbody tr')];
    expect(dbRows().length).toBe(2);
    expect(host.querySelector('[data-testid="server-databases-list"]')?.textContent).not.toContain('mysql');

    // Enable "Show system"
    const sysCb = host.querySelector(
      'input[name="serverOverviewShowSystemDbs"]'
    ) as HTMLInputElement;
    sysCb.click();
    fixture.detectChanges();
    expect(dbRows().length).toBe(3);

    // Filter by analytics
    fixture.componentInstance.filterText.set('analytics');
    fixture.detectChanges();
    expect(dbRows().length).toBe(1);
    expect(dbRows()[0].textContent).toContain('analytics');

    // Click database button with no tabId -> opens a new database tab
    const analyticsBtn = dbRows()[0].querySelector('button') as HTMLButtonElement;
    analyticsBtn.click();
    expect(openDatabaseSpy).toHaveBeenCalledWith('analytics');
    expect(workspace.tabs().some((t) => t.kind === 'database' && t.database === 'analytics')).toBe(
      true
    );
  });

  it('navigates in-place when tabId is set and hides New Database in read-only mode', () => {
    const { workspace } = setup(true);
    workspace.openOverviewTab('Local Docker MySQL');
    const overviewTabId = workspace.activeTabId()!;

    const fixture = TestBed.createComponent(ServerOverviewComponent);
    fixture.componentRef.setInput('tabId', overviewTabId);
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).not.toContain('New Database');

    const firstDbBtn = host.querySelector(
      '[data-testid="server-databases-list"] tbody tr button'
    ) as HTMLButtonElement;
    firstDbBtn.click();

    const updatedTab = workspace.tabs().find((t) => t.id === overviewTabId)!;
    expect(updatedTab.kind).toBe('database');
    expect(updatedTab.database).toBe('app_dev');
    expect(workspace.activeTabId()).toBe(overviewTabId);
  });
});
