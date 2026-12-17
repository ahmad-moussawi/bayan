import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { TransferTabComponent } from './transfer-tab.component';

describe('TransferTabComponent', () => {
  it('renders engine-supported advanced SQL export options and forwards them with initialTables', async () => {
    const buildExportUrlSpy = vi.fn().mockReturnValue('/api/v1/transfer/export?mock=1');

    await TestBed.configureTestingModule({
      imports: [TransferTabComponent],
      providers: [
        provideHttpClient(),
        {
          provide: ConfigService,
          useValue: { config: signal({ mode: 'local', desktop: false, readOnly: false, version: '0.1', supportedEngines: ['mysql'], servers: [] }) },
        },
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
                supportsUsers: true,
                supportsProcessList: true,
                supportsRoutines: true,
                supportsExplain: true,
                exportOptions: {
                  dropTable: true,
                  createIfNotExists: true,
                  createDatabase: true,
                  disableForeignKeys: true,
                  lockTables: false,
                  insertIgnore: true,
                  replaceInto: false,
                  completeInserts: true,
                  singleTransaction: true,
                  includeAutoInc: true,
                },
              },
            }),
            csrfToken: signal('csrf'),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            buildExportUrl: buildExportUrlSpy,
            listObjects: vi.fn().mockResolvedValue({
              database: 'app',
              objects: [
                { name: 'orders', type: 'table' },
                { name: 'users', type: 'table' },
              ],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'app' }]);
    schemaStore.openedDatabases.set(['app']);
    schemaStore.activeDatabase.set('app');

    const fixture = TestBed.createComponent(TransferTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'app');
    fixture.componentRef.setInput('initialTables', ['orders', 'users']);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;
    const advEl = hostEl.querySelector('[data-testid="advanced-export-options"]') as HTMLElement;
    expect(advEl).toBeTruthy();
    expect(advEl.textContent).toContain('CREATE TABLE IF NOT EXISTS');
    // lockTables and replaceInto were disabled in mock capabilities.
    expect(advEl.textContent).not.toContain('Lock tables around INSERTs');
    expect(advEl.textContent).not.toContain('REPLACE INTO');

    comp.createIfNotExists = true;
    comp.dropTable = false;
    comp.insertMode = 'insert_ignore';
    const opts = comp.buildCurrentExportOptions();
    expect(opts.tables).toEqual(['orders', 'users']);
    expect(opts.createIfNotExists).toBe(true);
    expect(opts.dropTable).toBe(false);
    expect(opts.insertMode).toBe('insert_ignore');
    expect(opts.lockTables).toBeUndefined();
  });
});
