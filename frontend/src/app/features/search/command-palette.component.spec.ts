import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { CommandPaletteComponent } from './command-palette.component';

describe('CommandPaletteComponent', () => {
  let globalSearchSpy: ReturnType<typeof vi.fn>;
  let openDatabaseSpy: ReturnType<typeof vi.fn>;
  const openedDatabasesSig = signal<string[]>(['app_db']);
  const activeDatabaseSig = signal<string>('app_db');

  beforeEach(async () => {
    vi.useFakeTimers();
    globalSearchSpy = vi.fn().mockResolvedValue([
      { kind: 'database', database: 'other_db', name: 'other_db' },
      { kind: 'table', database: 'app_db', table: 'users', name: 'users', detail: 'InnoDB' },
      { kind: 'table', database: 'unopened_db', table: 'secret_tbl', name: 'secret_tbl', detail: 'InnoDB' },
      { kind: 'column', database: 'app_db', table: 'users', name: 'email', detail: 'varchar(255)' },
      { kind: 'routine', database: 'app_db', name: 'sp_sync', detail: 'procedure' },
      { kind: 'routine', database: 'unopened_db', name: 'sp_hidden', detail: 'procedure' },
    ]);
    openDatabaseSpy = vi.fn();

    await TestBed.configureTestingModule({
      imports: [CommandPaletteComponent],
      providers: [
        {
          provide: DbApiService,
          useValue: { globalSearch: globalSearchSpy },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            openedDatabases: openedDatabasesSig,
            activeDatabase: activeDatabaseSig,
            openDatabase: openDatabaseSpy,
            requestOpenDbDialog: vi.fn(),
          },
        },
        {
          provide: WorkspaceService,
          useValue: {
            addSqlTab: vi.fn(),
            openTransferTab: vi.fn(),
            openAdminTab: vi.fn(),
            openTableTab: vi.fn(),
            openProgrammableTab: vi.fn(),
          },
        },
        {
          provide: ThemeService,
          useValue: {
            isDark: signal(false),
            toggle: vi.fn(),
          },
        },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes openedDatabases to globalSearch and excludes columns and unopened DB objects', async () => {
    const fixture = TestBed.createComponent(CommandPaletteComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();

    comp.onQueryChange('u');
    await vi.advanceTimersByTimeAsync(200);
    fixture.detectChanges();

    expect(globalSearchSpy).toHaveBeenCalledWith('u', ['app_db']);

    const titles = comp.items().map((item) => item.title);
    expect(titles).toContain('other_db');
    expect(titles).toContain('users');
    expect(titles).toContain('sp_sync');
    expect(titles).not.toContain('email');
    expect(titles).not.toContain('users.email');
    expect(titles).not.toContain('secret_tbl');
    expect(titles).not.toContain('sp_hidden');
  });
});
