import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { DatabaseDialogsComponent } from './database-dialogs.component';

describe('DatabaseDialogsComponent', () => {
  beforeEach(() => {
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
  });

  it('does not auto-open the Open Databases selector on mount when openDbDialogSeq was non-zero from a prior session, but opens on explicit request', () => {
    const openDbDialogSeq = signal(3);
    const createDbDialogSeq = signal(0);
    const dropDbDialogSeq = signal(0);

    TestBed.configureTestingModule({
      imports: [DatabaseDialogsComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({ readOnly: false }),
          },
        },
        {
          provide: DbApiService,
          useValue: {},
        },
        {
          provide: WorkspaceService,
          useValue: {
            closeTabsForDatabase: vi.fn(),
          },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            databases: signal([{ name: 'app_dev' }, { name: 'analytics' }]),
            openedDatabases: signal(['app_dev']),
            activeDatabase: signal('app_dev'),
            charsets: signal([]),
            loadingDatabases: signal(false),
            openDbDialogSeq,
            createDbDialogSeq,
            dropDbDialogSeq,
            requestOpenDbDialog: () => openDbDialogSeq.update((n) => n + 1),
            requestCreateDbDialog: () => createDbDialogSeq.update((n) => n + 1),
            requestDropDbDialog: () => dropDbDialogSeq.update((n) => n + 1),
            loadDatabases: vi.fn().mockResolvedValue(undefined),
            loadCharsets: vi.fn().mockResolvedValue([]),
            openDatabase: vi.fn(),
            setOpenedDatabases: vi.fn(),
            closeDatabase: vi.fn(),
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(DatabaseDialogsComponent);
    fixture.detectChanges();

    const openDlg = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(openDlg.open).toBe(false);

    // Explicit trigger afterwards opens the dialog as expected
    TestBed.inject(SchemaStoreService).requestOpenDbDialog();
    fixture.detectChanges();
    expect(openDlg.open).toBe(true);
  });
});
