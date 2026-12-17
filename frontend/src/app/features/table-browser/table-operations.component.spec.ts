import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SessionInfo } from '../../core/models/session.model';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { TableOperationsComponent } from './table-operations.component';

describe('TableOperationsComponent (SQLite)', () => {
  const sessionSig = signal<SessionInfo | null>({
    id: 'sess-sqlite',
    label: 'app.sqlite',
    engine: 'sqlite',
    username: '',
    database: '/tmp/app.sqlite',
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
      ddlViewLabel: 'SQLite Schema DDL',
      tableOps: {
        ignoreForeignKeys: true,
        ifExists: true,
        restartIdentity: true,
        supportsTruncate: true,
        truncateNote:
          'SQLite has no TRUNCATE TABLE statement. WooDB emulates it with DELETE FROM.',
      },
    },
  });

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
      imports: [TableOperationsComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: sessionSig,
          },
        },
        {
          provide: DbApiService,
          useValue: {
            showCreateTable: vi.fn().mockResolvedValue('CREATE TABLE notes (id INTEGER PRIMARY KEY);'),
            tableOperation: vi.fn().mockResolvedValue({
              sql: '-- Emulated TRUNCATE\nDELETE FROM "main"."notes";',
              executed: false,
            }),
          },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            refreshObjects: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: WorkspaceService,
          useValue: {
            openSqlTab: vi.fn(),
            closeTableTab: vi.fn(),
          },
        },
      ],
    }).compileComponents();
  });

  it('displays the SQLite truncate emulation notice when opening truncate confirmation', async () => {
    const fixture = TestBed.createComponent(TableOperationsComponent);
    fixture.componentRef.setInput('database', 'main');
    fixture.componentRef.setInput('table', 'notes');
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    comp.openConfirmOp('truncate');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const noteEl = fixture.nativeElement.querySelector(
      '[data-testid="truncate-emulation-note"]'
    ) as HTMLElement | null;
    expect(noteEl).toBeTruthy();
    expect(noteEl?.textContent).toContain('SQLite has no TRUNCATE TABLE statement');
  });
});
