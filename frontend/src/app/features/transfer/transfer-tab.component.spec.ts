import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ExportOptions, ExportProgressEvent, ImportProgressEvent } from '../../core/models/database.model';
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

  it('streams live export progress in desktop mode, supports browser SSE + cancel, and formats import progress bytes', async () => {
    const cfgSig = signal({
      mode: 'local',
      desktop: true,
      readOnly: false,
      version: '0.1',
      supportedEngines: ['mysql'],
      servers: [],
    });

    let emitBrowserProgress!: (ev: ExportProgressEvent) => void;
    let resolveBrowserProgress!: () => void;

    const desktopExportStreamSpy = vi.fn(
      async (
        _opts: ExportOptions,
        _csrf: string | null,
        onEvent: (ev: ExportProgressEvent) => void
      ) => {
        onEvent({
          exportId: _opts.exportId,
          phase: 'running',
          currentTable: 'orders',
          tablesDone: 0,
          totalTables: 2,
          rowsExported: 500,
          approxTotalRows: 1000,
          bytesWritten: 20480,
        });
        onEvent({
          exportId: _opts.exportId,
          phase: 'done',
          currentTable: 'users',
          tablesDone: 2,
          totalTables: 2,
          rowsExported: 1000,
          approxTotalRows: 1000,
          bytesWritten: 65536,
          savedPath: '/tmp/app.sql',
        });
      }
    );

    const exportProgressStreamSpy = vi.fn(
      (
        _exportId: string,
        onEvent: (ev: ExportProgressEvent) => void
      ) => {
        emitBrowserProgress = onEvent;
        return new Promise<void>((res) => {
          resolveBrowserProgress = res;
        });
      }
    );
    const cancelExportSpy = vi.fn().mockResolvedValue({ cancelled: true });
    const buildExportUrlSpy = vi.fn(
      (opts: ExportOptions) => `/api/v1/transfer/export?database=${opts.database}&exportId=${opts.exportId ?? ''}`
    );

    const importStreamSpy = vi.fn(
      async (
        _form: FormData,
        _csrf: string | null,
        onEvent: (ev: ImportProgressEvent) => void
      ) => {
        onEvent({
          importId: 'imp-1',
          phase: 'done',
          processed: 25,
          rowsAffected: 120,
          bytesRead: 4096,
          totalBytes: 4096,
        });
      }
    );

    await TestBed.configureTestingModule({
      imports: [TransferTabComponent],
      providers: [
        provideHttpClient(),
        { provide: ConfigService, useValue: { config: cfgSig } },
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
              },
            }),
            csrfToken: signal('csrf'),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            buildExportUrl: buildExportUrlSpy,
            desktopExportStream: desktopExportStreamSpy,
            exportProgressStream: exportProgressStreamSpy,
            cancelExport: cancelExportSpy,
            importStream: importStreamSpy,
            listObjects: vi.fn().mockResolvedValue({
              database: 'app',
              objects: [
                { name: 'orders', type: 'table', rows: 500 },
                { name: 'users', type: 'table', rows: 500 },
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
    vi.spyOn(schemaStore, 'refreshDatabase').mockResolvedValue();

    const fixture = TestBed.createComponent(TransferTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'app');
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Desktop mode streaming export updates progress card and saved message
    await comp.downloadExport();
    fixture.detectChanges();

    expect(desktopExportStreamSpy).toHaveBeenCalledTimes(1);
    const deskProg = hostEl.querySelector('[data-testid="export-progress"]') as HTMLElement;
    expect(deskProg).toBeTruthy();
    expect(deskProg.textContent).toContain('100%');
    expect(deskProg.textContent).toContain('64.0 KB');
    expect(deskProg.textContent).toContain('users');
    expect(comp.exportMessage()).toContain('/tmp/app.sql');

    // Browser mode subscribes to SSE with matching exportId and supports Abort
    cfgSig.set({
      mode: 'local',
      desktop: false,
      readOnly: false,
      version: '0.1',
      supportedEngines: ['mysql'],
      servers: [],
    });
    fixture.detectChanges();

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const downloadPromise = comp.downloadExport();
    fixture.detectChanges();

    expect(exportProgressStreamSpy).toHaveBeenCalledTimes(1);
    const activeExportId = comp.activeExportId();
    expect(activeExportId).toBeTruthy();
    expect(buildExportUrlSpy).toHaveBeenCalledWith(
      expect.objectContaining({ exportId: activeExportId })
    );

    emitBrowserProgress({
      exportId: activeExportId!,
      phase: 'running',
      currentTable: 'orders',
      tablesDone: 0,
      totalTables: 2,
      rowsExported: 250,
      approxTotalRows: 1000,
      bytesWritten: 10240,
    });
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="export-progress"]')?.textContent).toContain('25%');

    comp.abortExport();
    expect(cancelExportSpy).toHaveBeenCalledWith(activeExportId);
    resolveBrowserProgress();
    await downloadPromise;
    fixture.detectChanges();

    // Import progress renders formatted byte counts
    comp.mode.set('import');
    comp.importDb.set('app');
    comp.selectedFile.set(new File(['SELECT 1;'], 'dump.sql', { type: 'text/plain' }));
    await comp.startImport();
    fixture.detectChanges();

    const impProg = hostEl.querySelector('[data-testid="import-progress"]') as HTMLElement;
    expect(impProg).toBeTruthy();
    expect(impProg.textContent).toContain('4.0 KB / 4.0 KB');
    expect(impProg.textContent).toContain('100%');
  });

  it('supports PostgreSQL schema selector and batched INSERT / ON CONFLICT / COPY SQL options', async () => {
    await TestBed.resetTestingModule();
    const buildExportUrlSpy = vi.fn().mockReturnValue('/api/v1/transfer/export?mock=1');

    await TestBed.configureTestingModule({
      imports: [TransferTabComponent],
      providers: [
        provideHttpClient(),
        {
          provide: ConfigService,
          useValue: { config: signal({ mode: 'local', desktop: false, readOnly: false, version: '0.1', supportedEngines: ['postgres'], servers: [] }) },
        },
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
                supportsSchemas: true,
                supportsUsers: true,
                supportsProcessList: true,
                supportsRoutines: true,
                supportsExplain: true,
                exportOptions: {
                  dropTable: true,
                  dropCascade: true,
                  createIfNotExists: true,
                  createSchema: true,
                  onConflictDoNothing: true,
                  copyData: true,
                  completeInserts: true,
                  singleTransaction: true,
                  resetSequences: true,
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
              database: 'analytics',
              schemas: [{ name: 'public' }, { name: 'reporting' }],
              objects: [{ name: 'orders', schema: 'reporting', type: 'table' }],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'analytics' }]);
    schemaStore.openedDatabases.set(['analytics']);
    schemaStore.activeDatabase.set('analytics');

    const fixture = TestBed.createComponent(TransferTabComponent);
    fixture.componentRef.setInput('initialDatabase', 'analytics');
    fixture.componentRef.setInput('initialSchema', 'reporting');
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;
    const advEl = hostEl.querySelector('[data-testid="advanced-export-options"]') as HTMLElement;
    expect(advEl.textContent).toContain('CREATE SCHEMA IF NOT EXISTS');
    expect(advEl.textContent).toContain('ON CONFLICT DO NOTHING');
    expect(advEl.textContent).toContain('COPY ... FROM stdin');
    expect(advEl.textContent).toContain('Reset serial/identity sequences');
    expect(advEl.textContent).not.toContain('Disable foreign key checks');

    expect(comp.insertMode).toBe('insert');
    comp.dropCascade = true;
    comp.createSchema = true;
    comp.resetSequences = true;
    comp.insertMode = 'copy';

    const opts = comp.buildCurrentExportOptions();
    expect(opts.schema).toBe('reporting');
    expect(opts.dropCascade).toBe(true);
    expect(opts.createSchema).toBe(true);
    expect(opts.resetSequences).toBe(true);
    expect(opts.insertMode).toBe('copy');
    expect(comp.disableForeignKeys).toBe(false);
    expect(comp.availableTables('analytics', '')).toEqual(['reporting.orders']);
    expect(comp.availableTables('analytics', 'reporting')).toEqual(['orders']);
  });
});
