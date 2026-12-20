import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  SAVED_TABLE_FILTERS_KEY,
  SavedTableFilterService,
} from '../../core/services/saved-table-filter.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { TableBrowserComponent } from './table-browser.component';

describe('TableBrowserComponent', () => {
  const mockSchema = {
    database: 'app',
    name: 'orders',
    columns: [
      { name: 'id', type: 'bigint', nullable: false, key: 'PRI' },
      { name: 'status', type: "enum('active','pending','done')", nullable: false },
      { name: 'note', type: 'varchar(255)', nullable: true },
      { name: 'paid', type: 'tinyint(1)', nullable: false },
      { name: 'due_date', type: 'date', nullable: true },
      { name: 'created_at', type: 'datetime', nullable: false },
    ],
    indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
    foreignKeys: [],
  };

  function createMockRows() {
    return {
      columns: [
        { name: 'id', type: 'bigint' },
        { name: 'status', type: "enum('active','pending','done')" },
        { name: 'note', type: 'varchar(255)' },
        { name: 'paid', type: 'tinyint(1)' },
        { name: 'due_date', type: 'date' },
        { name: 'created_at', type: 'datetime' },
      ],
      rows: [
        [1, 'active', 'first', 1, '2026-12-01', '2026-12-01 09:00:00'],
        [2, 'pending', 'second', 0, '2026-12-02', '2026-12-02 10:30:00'],
      ],
      totalRows: 120,
      page: 1,
      pageSize: 50,
      primaryKey: ['id'],
    };
  }

  let queryRowsSpy: ReturnType<typeof vi.fn>;
  let updateRowSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    localStorage.removeItem(SAVED_TABLE_FILTERS_KEY);
    if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: () => [][Symbol.iterator](),
        }) as unknown as DOMRectList;
    }

    queryRowsSpy = vi.fn().mockImplementation(async () => createMockRows());
    updateRowSpy = vi.fn().mockResolvedValue({ rowsAffected: 1 });

    await TestBed.configureTestingModule({
      imports: [TableBrowserComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            session: signal({
              engine: 'mysql',
              label: 'local',
              username: 'root',
              readOnly: false,
            }),
            connected: signal(true),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            getTableSchema: vi.fn().mockResolvedValue(mockSchema),
            queryRows: queryRowsSpy,
            updateRow: updateRowSpy,
          },
        },
        {
          provide: SchemaStoreService,
          useValue: {
            refreshDatabase: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compileComponents();
  });

  async function mountBrowser() {
    const fixture = TestBed.createComponent(TableBrowserComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.rowPage()).toBeTruthy();
    });
    fixture.detectChanges();
    return fixture;
  }

  it('renders the merged view switcher and status controls in a bottom bar and persists applied multi-value filter pills', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    const breadcrumb = hostEl.querySelector('[data-testid="workspace-breadcrumb"]') as HTMLElement;
    const filterBtn = hostEl.querySelector('[data-testid="breadcrumb-filter-btn"]') as HTMLButtonElement;
    const rawWhereBtn = hostEl.querySelector('[data-testid="breadcrumb-raw-where-btn"]') as HTMLButtonElement;
    const filterBar = hostEl.querySelector('app-table-filter-bar');
    const statusBar = hostEl.querySelector('[data-testid="table-status-bar"]');
    expect(breadcrumb).toBeTruthy();
    expect(filterBtn).toBeTruthy();
    expect(rawWhereBtn).toBeTruthy();
    expect(breadcrumb.contains(filterBtn)).toBe(true);
    expect(breadcrumb.contains(rawWhereBtn)).toBe(true);
    expect(filterBar).toBeTruthy();
    // Filter row is hidden by default when no filters or raw WHERE clause exist.
    expect(hostEl.querySelector('[data-testid="table-filter-row"]')).toBeNull();
    expect(statusBar).toBeTruthy();
    expect(
      (filterBar!.compareDocumentPosition(statusBar!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);

    const barText = statusBar?.textContent ?? '';
    expect(barText).toContain('Data');
    expect(barText).toContain('Structure');
    expect(barText).toContain('Operations');
    expect(barText).toContain('Refresh');
    expect(barText).toContain('Insert Row');
    expect(barText).toContain('app.orders');
    expect(barText).toContain('Showing');
    expect(barText).toContain('Page 1 / 3');

    comp.subView.set('structure');
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="breadcrumb-filter-btn"]')).toBeNull();
    const structureBarText =
      hostEl.querySelector('[data-testid="table-status-bar"]')?.textContent ?? '';
    expect(structureBarText).toContain('Data');
    expect(structureBarText).toContain('Structure');
    expect(structureBarText).toContain('Operations');
    expect(structureBarText).toContain('app.orders');
    expect(structureBarText).toContain('Refresh');
    expect(structureBarText).not.toContain('Insert Row');
    expect(structureBarText).not.toContain('Page 1 / 3');

    comp.subView.set('data');
    fixture.detectChanges();

    comp.onFiltersChange([
      {
        column: 'status',
        operator: '=',
        value: 'active',
        values: ['active', 'pending'],
        combiner: 'OR',
      },
    ]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.activeFilters().length).toBe(1);
    expect(hostEl.querySelector('[data-testid="table-filter-row"]')).toBeTruthy();
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        page: 1,
        filters: [
          expect.objectContaining({
            column: 'status',
            operator: '=',
            values: ['active', 'pending'],
            combiner: 'OR',
          }),
        ],
      })
    );

    const filterBarEl = hostEl.querySelector('app-table-filter-bar') as HTMLElement;
    expect(filterBarEl.textContent).toContain('status');
    expect(filterBarEl.textContent).toContain('is any of');
    expect(filterBarEl.textContent).toContain('active');
    expect(filterBarEl.textContent).toContain('pending');
    expect(filterBarEl.textContent).toContain('OR');

    const removeBtn = filterBarEl.querySelector('button[aria-label="Remove filter"]') as HTMLButtonElement;
    expect(removeBtn).toBeTruthy();
    removeBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.activeFilters().length).toBe(0);
    expect(filterBarEl.querySelector('button[aria-label="Remove filter"]')).toBeNull();
    expect(hostEl.querySelector('[data-testid="table-filter-row"]')).toBeNull();

    // Open Raw SQL WHERE from breadcrumb button, apply `id > 5 or id < 100`, then clear
    (hostEl.querySelector('[data-testid="breadcrumb-raw-where-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const rawWhereEditor = hostEl.querySelector('[data-testid="raw-where-input"]') as HTMLElement;
    expect(rawWhereEditor).toBeTruthy();
    const filterBarComp = comp.filterBarRef()!;
    filterBarComp.rawWhereDraft.set('id > 5 or id < 100');
    fixture.detectChanges();

    (hostEl.querySelector('[data-testid="raw-where-apply"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.activeRawWhere()).toBe('id > 5 or id < 100');
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        page: 1,
        rawWhere: 'id > 5 or id < 100',
      })
    );

    (hostEl.querySelector('button[aria-label="Clear SQL WHERE filter"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.activeRawWhere()).toBe('');
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawWhere: '',
      })
    );
    expect(hostEl.querySelector('[data-testid="table-filter-row"]')).toBeNull();

    comp.goToPage(2);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.page()).toBe(2);

    comp.toggleSort('status');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.sortColumn()).toBe('status');
    expect(comp.sortDir()).toBe('asc');
    expect(comp.page()).toBe(1);
  });

  it('aborts inline edit cleanly on Escape without staging and restores cell focus', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    comp.startInlineEdit(0, 2);
    fixture.detectChanges();

    const input = hostEl.querySelector('td[data-cell="0:2"] input') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe('first');

    input.value = 'changed-value';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(comp.editingCell()).toBeNull();
    expect(comp.pendingCount()).toBe(0);
    expect(updateRowSpy).not.toHaveBeenCalled();
    expect(hostEl.querySelector('td[data-cell="0:2"]')?.textContent?.trim()).toBe('first');

    await new Promise((r) => setTimeout(r, 10));
    expect(document.activeElement).toBe(hostEl.querySelector('td[data-cell="0:2"]'));
  });

  it('stages multiple edits with Undo/Redo/Discard and coalesces batch Commit with failure retention', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Stage row 0, col 2 ('note') = 'edited-1'
    comp.startInlineEdit(0, 2);
    fixture.detectChanges();
    const input1 = hostEl.querySelector('td[data-cell="0:2"] input') as HTMLInputElement;
    input1.value = 'edited-1';
    input1.dispatchEvent(new Event('input'));
    input1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    // Stage row 1, col 2 ('note') = 'edited-2'
    comp.startInlineEdit(1, 2);
    fixture.detectChanges();
    const input2 = hostEl.querySelector('td[data-cell="1:2"] input') as HTMLInputElement;
    input2.value = 'edited-2';
    input2.dispatchEvent(new Event('input'));
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();

    expect(comp.pendingCount()).toBe(2);
    expect(comp.pendingRowCount()).toBe(2);
    expect(updateRowSpy).not.toHaveBeenCalled();
    expect(hostEl.querySelector('td[data-cell="0:2"]')?.textContent?.trim()).toBe('edited-1');
    expect(hostEl.querySelector('td[data-cell="1:2"]')?.textContent?.trim()).toBe('edited-2');

    // Undo and Redo
    comp.undoPendingEdit();
    fixture.detectChanges();
    expect(comp.pendingCount()).toBe(1);
    expect(hostEl.querySelector('td[data-cell="1:2"]')?.textContent?.trim()).toBe('second');

    comp.redoPendingEdit();
    fixture.detectChanges();
    expect(comp.pendingCount()).toBe(2);
    expect(hostEl.querySelector('td[data-cell="1:2"]')?.textContent?.trim()).toBe('edited-2');

    // Row 0 succeeds, Row 1 fails: row 1 stays pending!
    updateRowSpy
      .mockResolvedValueOnce({ rowsAffected: 1 })
      .mockRejectedValueOnce(new Error('constraint failure'));

    await comp.commitPendingEdits();
    fixture.detectChanges();

    expect(updateRowSpy).toHaveBeenCalledWith('app', 'orders', { id: 1 }, { note: 'edited-1' });
    expect(updateRowSpy).toHaveBeenCalledWith('app', 'orders', { id: 2 }, { note: 'edited-2' });
    expect(comp.pendingCount()).toBe(1);
    expect(comp.error()).toContain('constraint failure');
    expect(hostEl.querySelector('td[data-cell="0:2"]')?.textContent?.trim()).toBe('edited-1');

    // Discard remaining edit restores original DB value
    comp.discardPendingEdits();
    fixture.detectChanges();
    expect(comp.pendingCount()).toBe(0);
    expect(hostEl.querySelector('td[data-cell="1:2"]')?.textContent?.trim()).toBe('second');
  });

  it('moves with ArrowRight at end of input and ArrowLeft at start, keeping mid-text cursor intact', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    comp.startInlineEdit(0, 2);
    fixture.detectChanges();
    let input = hostEl.querySelector('td[data-cell="0:2"] input') as HTMLInputElement;

    // Cursor in middle: ArrowRight stays inside editor
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(comp.editingCell()).toEqual({ rowIndex: 0, colIndex: 2 });

    // Cursor at end: ArrowRight stages & moves to (0, 3)
    input.value = 'updated-note';
    input.dispatchEvent(new Event('input'));
    input.setSelectionRange(12, 12);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();

    expect(comp.editingCell()).toBeNull();
    expect(comp.activeCell()).toEqual({ rowIndex: 0, colIndex: 3 });
    expect(comp.pendingCount()).toBe(1);

    // Edit (0, 2) again: cursor at 0 ArrowLeft moves left to (0, 1)
    comp.startInlineEdit(0, 2);
    fixture.detectChanges();
    input = hostEl.querySelector('td[data-cell="0:2"] input') as HTMLInputElement;
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(comp.editingCell()).toEqual({ rowIndex: 0, colIndex: 2 });

    input.setSelectionRange(0, 0);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    fixture.detectChanges();
    expect(comp.editingCell()).toBeNull();
    expect(comp.activeCell()).toEqual({ rowIndex: 0, colIndex: 1 });
  });

  it('renders type-aware editors for ENUM, BOOLEAN, DATE, and DATETIME columns', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // ENUM -> <select>
    comp.startInlineEdit(0, 1);
    fixture.detectChanges();
    const enumSelect = hostEl.querySelector('td[data-cell="0:1"] select') as HTMLSelectElement;
    expect(enumSelect).toBeTruthy();
    expect(Array.from(enumSelect.options).map((o) => o.value)).toEqual(['active', 'pending', 'done']);
    comp.cancelInlineEdit();
    fixture.detectChanges();

    // BOOLEAN (tinyint(1)) -> <select>
    comp.startInlineEdit(0, 3);
    fixture.detectChanges();
    const boolSelect = hostEl.querySelector('td[data-cell="0:3"] select') as HTMLSelectElement;
    expect(boolSelect).toBeTruthy();
    expect(boolSelect.value).toBe('1');
    comp.cancelInlineEdit();
    fixture.detectChanges();

    // DATE -> <input type="date">
    comp.startInlineEdit(0, 4);
    fixture.detectChanges();
    const dateInput = hostEl.querySelector('td[data-cell="0:4"] input') as HTMLInputElement;
    expect(dateInput.type).toBe('date');
    expect(dateInput.value).toBe('2026-12-01');
    comp.cancelInlineEdit();
    fixture.detectChanges();

    // DATETIME -> <input type="datetime-local">
    comp.startInlineEdit(0, 5);
    fixture.detectChanges();
    const dtInput = hostEl.querySelector('td[data-cell="0:5"] input') as HTMLInputElement;
    expect(dtInput.type).toBe('datetime-local');
    expect(dtInput.value).toMatch(/^2026-12-01T09:00(?::00)?$/);
    comp.cancelInlineEdit();
    fixture.detectChanges();
  });

  it('supports atomic multi-cell TSV paste with single-step Undo and column drag-resizing', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    const cell01 = hostEl.querySelector('td[data-cell="0:1"]') as HTMLElement;
    const pasteEv = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEv, 'clipboardData', {
      value: {
        getData: (type: string) => (type === 'text/plain' ? 'done\tnote-a\nactive\tnote-b\n' : ''),
      },
    });

    cell01.dispatchEvent(pasteEv);
    fixture.detectChanges();

    expect(comp.pendingCount()).toBe(4);
    expect(hostEl.querySelector('td[data-cell="0:1"]')?.textContent?.trim()).toBe('done');
    expect(hostEl.querySelector('td[data-cell="0:2"]')?.textContent?.trim()).toBe('note-a');
    expect(hostEl.querySelector('td[data-cell="1:1"]')?.textContent?.trim()).toBe('active');
    expect(hostEl.querySelector('td[data-cell="1:2"]')?.textContent?.trim()).toBe('note-b');

    // One undo reverts all 4 pasted cells atomically
    comp.undoPendingEdit();
    fixture.detectChanges();
    expect(comp.pendingCount()).toBe(0);
    expect(hostEl.querySelector('td[data-cell="0:2"]')?.textContent?.trim()).toBe('first');

    // Column drag resize
    const noteCol = { name: 'note', type: 'varchar(255)' };
    const origWidth = comp.getColumnWidth(noteCol);
    comp.startColumnResize(
      { clientX: 200, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as MouseEvent,
      noteCol
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 280 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    fixture.detectChanges();

    expect(comp.getColumnWidth(noteCol)).toBe(origWidth + 80);

    comp.resetColumnWidth(
      { preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as MouseEvent,
      'note'
    );
    fixture.detectChanges();
    expect(comp.getColumnWidth(noteCol)).toBe(origWidth);
  });

  it('enforces fixed table layout width and caps long-text columns while clamping drag-resize bounds', async () => {
    const longColName = 'description_with_a_very_long_column_name_for_testing';
    const longCol = { name: longColName, type: 'text' };
    queryRowsSpy.mockResolvedValueOnce({
      columns: [
        { name: 'id', type: 'bigint' },
        longCol,
      ],
      rows: [[1, 'x'.repeat(500)]],
      totalRows: 1,
      page: 1,
      pageSize: 50,
      primaryKey: ['id'],
    });

    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    const table = hostEl.querySelector('table') as HTMLTableElement;
    expect(table).toBeTruthy();
    expect(table.classList.contains('table-fixed')).toBe(true);
    expect(table.classList.contains('w-max')).toBe(false);
    expect(table.classList.contains('min-w-full')).toBe(false);
    expect(table.style.width).toBe(`${comp.totalTableWidth()}px`);

    expect(comp.getColumnWidth(longCol)).toBeLessThanOrEqual(comp.defaultMaxColumnWidth);
    expect(comp.getColumnWidth(longCol)).toBe(240);

    const cols = Array.from(table.querySelectorAll('colgroup col')) as HTMLTableColElement[];
    expect(cols[cols.length - 1].style.width).toBe(`${comp.getColumnWidth(longCol)}px`);

    // Dragging +1000px clamps to maxColumnWidth (480px)
    comp.startColumnResize(
      { clientX: 100, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as MouseEvent,
      longCol
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 1100 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    fixture.detectChanges();

    expect(comp.getColumnWidth(longCol)).toBe(comp.maxColumnWidth);
    expect(table.style.width).toBe(`${comp.totalTableWidth()}px`);

    // Dragging -1000px clamps to minColumnWidth (72px)
    comp.startColumnResize(
      { clientX: 500, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as MouseEvent,
      longCol
    );
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: -500 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    fixture.detectChanges();

    expect(comp.getColumnWidth(longCol)).toBe(comp.minColumnWidth);
    expect(table.style.width).toBe(`${comp.totalTableWidth()}px`);
  });

  it('opens Excel-style column filter dropdown, applies checkbox + NULL filter, and shows/switches FK hints', async () => {
    const fkSchema = {
      database: 'app',
      name: 'invoices',
      columns: [
        { name: 'id', type: 'bigint', nullable: false, key: 'PRI' },
        { name: 'account_id', type: 'bigint', nullable: true },
        { name: 'status', type: 'varchar(32)', nullable: false },
      ],
      indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
      foreignKeys: [
        {
          name: 'fk_invoices_account',
          column: 'account_id',
          referencedTable: 'accounts',
          referencedColumn: 'id',
        },
      ],
    };

    const fkRows = {
      columns: [
        { name: 'id', type: 'bigint' },
        { name: 'account_id', type: 'bigint' },
        { name: 'status', type: 'varchar(32)' },
      ],
      rows: [
        [10, 1, 'paid'],
        [11, 2, 'pending'],
        [12, null, 'paid'],
      ],
      totalRows: 3,
      page: 1,
      pageSize: 50,
      primaryKey: ['id'],
    };

    const colValuesSpy = vi.fn().mockImplementation(
      async (_db: string, _tbl: string, _col: string, req: { displayColumn?: string; lookupValues?: string[] }) => {
        const disp = req.displayColumn || 'name';
        const labelFor = (id: string) =>
          disp === 'code'
            ? id === '1'
              ? 'ACM'
              : 'BET'
            : id === '1'
              ? 'Acme Corp'
              : 'Beta LLC';
        if (req.lookupValues && req.lookupValues.length > 0) {
          return {
            column: 'account_id',
            values: req.lookupValues.map((v) => ({ value: v, label: labelFor(v), count: 0 })),
            nullCount: 0,
            hasMore: false,
            related: {
              table: 'accounts',
              referencedColumn: 'id',
              displayColumn: disp,
              columns: ['id', 'name', 'code'],
            },
          };
        }
        return {
          column: 'account_id',
          values: [
            { value: '1', label: labelFor('1'), count: 1 },
            { value: '2', label: labelFor('2'), count: 1 },
          ],
          nullCount: 1,
          hasMore: false,
          related: {
            table: 'accounts',
            referencedColumn: 'id',
            displayColumn: disp,
            columns: ['id', 'name', 'code'],
          },
        };
      }
    );

    const apiMock = TestBed.inject(DbApiService) as unknown as Record<string, unknown>;
    apiMock['getTableSchema'] = vi.fn().mockResolvedValue(fkSchema);
    apiMock['queryRows'] = vi.fn().mockResolvedValue(fkRows);
    apiMock['queryColumnValues'] = colValuesSpy;

    const fixture = TestBed.createComponent(TableBrowserComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'invoices');
    fixture.detectChanges();

    // Wait for rows and FK cell hints to resolve
    await vi.waitFor(() => {
      fixture.detectChanges();
      const hints = Array.from(
        fixture.nativeElement.querySelectorAll('[data-testid="fk-cell-hint"]')
      ).map((el) => (el as HTMLElement).textContent?.trim());
      expect(hints).toEqual(['Acme Corp', 'Beta LLC']);
    });

    // Open column filter popover for account_id
    const filterBtn = fixture.nativeElement.querySelector(
      '[data-testid="col-filter-btn-account_id"]'
    ) as HTMLButtonElement;
    expect(filterBtn).toBeTruthy();
    filterBtn.click();
    fixture.detectChanges();

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(document.querySelector('app-column-filter-popover')).toBeTruthy();
      expect(document.querySelector('[data-testid="fk-display-column-select"]')).toBeTruthy();
    });

    // Switch FK display column to 'code' -> refreshes cell hints too
    const select = document.querySelector(
      '[data-testid="fk-display-column-select"]'
    ) as HTMLSelectElement;
    select.value = 'code';
    select.dispatchEvent(new Event('change'));

    await vi.waitFor(() => {
      fixture.detectChanges();
      const hints = Array.from(
        fixture.nativeElement.querySelectorAll('[data-testid="fk-cell-hint"]')
      ).map((el) => (el as HTMLElement).textContent?.trim());
      expect(hints).toEqual(['ACM', 'BET']);
    });

    // Uncheck account '2' (keep '1' and NULL) and apply
    const cb2 = document.querySelector('[data-testid="col-filter-opt-2"]') as HTMLInputElement;
    cb2.click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.componentInstance.activeFilters()).toEqual([
      {
        column: 'account_id',
        operator: '=',
        value: '1',
        values: ['1'],
        combiner: 'OR',
        includeNull: true,
      },
    ]);

    await vi.waitFor(() => {
      fixture.detectChanges();
      const chipRow = fixture.nativeElement.querySelector(
        '[data-testid="table-filter-row"]'
      ) as HTMLElement;
      expect(chipRow).toBeTruthy();
      expect(chipRow.textContent).toContain('ACM');
      expect(chipRow.textContent).toContain('(NULL)');
    });
  });

  it('does not cancel another FK column lookup when changing display column on one FK', async () => {
    const multiFKSchema = {
      database: 'app',
      name: 'invoices',
      columns: [
        { name: 'id', type: 'bigint', nullable: false, key: 'PRI' },
        { name: 'account_id', type: 'bigint', nullable: true },
        { name: 'owner_id', type: 'bigint', nullable: true },
      ],
      indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
      foreignKeys: [
        { name: 'fk_acc', column: 'account_id', referencedTable: 'accounts', referencedColumn: 'id' },
        { name: 'fk_own', column: 'owner_id', referencedTable: 'users', referencedColumn: 'id' },
      ],
    };

    const multiFKRows = {
      columns: [
        { name: 'id', type: 'bigint' },
        { name: 'account_id', type: 'bigint' },
        { name: 'owner_id', type: 'bigint' },
      ],
      rows: [[1, 10, 20]],
      totalRows: 1,
      page: 1,
      pageSize: 50,
      primaryKey: ['id'],
    };

    let resolveOwner!: (v: unknown) => void;
    const ownerDeferred = new Promise((res) => {
      resolveOwner = res;
    });

    const apiMock = TestBed.inject(DbApiService) as unknown as Record<string, unknown>;
    apiMock['getTableSchema'] = vi.fn().mockResolvedValue(multiFKSchema);
    apiMock['queryRows'] = vi.fn().mockResolvedValue(multiFKRows);
    apiMock['queryColumnValues'] = vi.fn().mockImplementation(
      async (_db: string, _tbl: string, col: string, req: { displayColumn?: string }) => {
        if (col === 'owner_id') {
          return ownerDeferred;
        }
        const disp = req.displayColumn || 'name';
        return {
          column: 'account_id',
          values: [{ value: '10', label: disp === 'code' ? 'ACM' : 'Acme Corp', count: 1 }],
          nullCount: 0,
          hasMore: false,
          related: {
            table: 'accounts',
            referencedColumn: 'id',
            displayColumn: disp,
            columns: ['id', 'name', 'code'],
          },
        };
      }
    );

    const fixture = TestBed.createComponent(TableBrowserComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'invoices');
    fixture.detectChanges();

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.fkHints()['account_id']?.['10']).toBe('Acme Corp');
    });

    // Change account_id display column while owner_id lookup is still in flight
    fixture.componentInstance.onFKDisplayColumnChange('account_id', 'code');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.fkHints()['account_id']?.['10']).toBe('ACM');
    });

    // Now resolve the earlier owner_id lookup — it must NOT be discarded!
    resolveOwner({
      column: 'owner_id',
      values: [{ value: '20', label: 'Alice', count: 1 }],
      nullCount: 0,
      hasMore: false,
      related: {
        table: 'users',
        referencedColumn: 'id',
        displayColumn: 'name',
        columns: ['id', 'name'],
      },
    });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.fkHints()['owner_id']?.['20']).toBe('Alice');
    });
  });

  it('toggles between Grid and JSON view modes and reflects staged edits in JSON view', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    expect(hostEl.querySelector('[data-testid="table-view-mode-toggle"]')).toBeTruthy();
    expect(hostEl.querySelector('table')).toBeTruthy();
    expect(hostEl.querySelector('app-json-result-viewer')).toBeNull();

    // Stage an inline edit on row 0, col 2 ('note') before switching to JSON
    comp.pendingEdits.set({
      '0:2': {
        rowIndex: 0,
        colIndex: 2,
        columnName: 'note',
        origValue: 'first',
        newValue: 'updated note',
      },
    });
    fixture.detectChanges();

    const jsonBtn = hostEl.querySelector('[data-testid="table-view-json-btn"]') as HTMLButtonElement;
    const gridBtn = hostEl.querySelector('[data-testid="table-view-grid-btn"]') as HTMLButtonElement;
    jsonBtn.click();
    fixture.detectChanges();

    expect(jsonBtn.getAttribute('aria-pressed')).toBe('true');
    expect(hostEl.querySelector('table')).toBeNull();
    const viewer = hostEl.querySelector('app-json-result-viewer');
    expect(viewer).toBeTruthy();
    expect(viewer?.textContent).toContain('"updated note"');
    expect(viewer?.textContent).toContain('"status": "active"');

    // Toggle back to Grid
    gridBtn.click();
    fixture.detectChanges();
    expect(gridBtn.getAttribute('aria-pressed')).toBe('true');
    expect(hostEl.querySelector('table')).toBeTruthy();
    expect(hostEl.querySelector('app-json-result-viewer')).toBeNull();
  });

  it('supports raw SQL SELECT projection in read-only mode and restores editing when cleared', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(async (_db: string, _tbl: string, opts: { rawSelect?: string }) => {
      if (opts.rawSelect) {
        return {
          columns: [
            { name: 'id', type: 'bigint' },
            { name: 'upper_status', type: 'varchar' },
          ],
          rows: [[1, 'ACTIVE']],
          totalRows: 1,
          page: 1,
          pageSize: 50,
          primaryKey: [],
        };
      }
      return createMockRows();
    });

    (hostEl.querySelector('[data-testid="breadcrumb-raw-select-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(hostEl.querySelector('[data-testid="raw-select-input"]')).toBeTruthy();
    comp.filterBarRef()!.rawSelectDraft.set('id, UPPER(status) AS upper_status');
    fixture.detectChanges();

    (hostEl.querySelector('[data-testid="raw-select-apply"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasRawSelect()).toBe(true);
    });

    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        page: 1,
        rawSelect: 'id, UPPER(status) AS upper_status',
      })
    );
    expect(hostEl.querySelector('[data-testid="custom-select-badge"]')).toBeTruthy();
    expect(hostEl.querySelector('input[aria-label="Select all rows on page"]')).toBeNull();
    expect(hostEl.querySelector('[data-testid="col-filter-btn-upper_status"]')).toBeNull();
    expect(hostEl.querySelector('[data-testid="col-filter-btn-id"]')).toBeTruthy();

    // Clear raw SELECT restores editable mode
    (hostEl.querySelector('button[aria-label="Clear SQL SELECT clause"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasRawSelect()).toBe(false);
    });
    expect(hostEl.querySelector('[data-testid="custom-select-badge"]')).toBeNull();
    expect(hostEl.querySelector('input[aria-label="Select all rows on page"]')).toBeTruthy();
  });

  it('saves, updates, applies, and deletes table filters including raw SELECT, raw WHERE, sort, and JSON view', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Configure rich table state
    comp.activeFilters.set([{ column: 'status', operator: '=', values: ['active'] }]);
    comp.activeRawSelect.set('id, status');
    comp.activeRawWhere.set('id > 0');
    comp.sortColumn.set('id');
    comp.sortDir.set('desc');
    comp.dataViewMode.set('json');
    fixture.detectChanges();

    // Open Saved popover and save
    (hostEl.querySelector('[data-testid="breadcrumb-saved-filters-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const nameInput = document.body.querySelector('[data-testid="save-filter-name-input"]') as HTMLInputElement;
    expect(nameInput).toBeTruthy();
    // Pre-filled with a smart default name and Save button immediately enabled
    expect(nameInput.value).toBe('status = active');
    expect(
      (document.body.querySelector('[data-testid="save-filter-submit-btn"]') as HTMLButtonElement).disabled
    ).toBe(false);

    nameInput.value = 'Active JSON';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.saveFilterName()).toBe('Active JSON');
    const submitBtn = document.body.querySelector('[data-testid="save-filter-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);
    submitBtn.click();
    fixture.detectChanges();

    const savedSvc = TestBed.inject(SavedTableFilterService);
    const list = savedSvc.forTable('app', 'orders');
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({
      name: 'Active JSON',
      rawSelect: 'id, status',
      rawWhere: 'id > 0',
      sortColumn: 'id',
      sortDir: 'desc',
      viewMode: 'json',
    });

    // Reset local state and re-apply from Saved popover
    comp.activeFilters.set([]);
    comp.activeRawSelect.set('');
    comp.activeRawWhere.set('');
    comp.sortColumn.set('');
    comp.sortDir.set('');
    comp.dataViewMode.set('grid');
    fixture.detectChanges();

    const itemBtn = document.body.querySelector('[data-testid="saved-filter-item"] button') as HTMLButtonElement;
    itemBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(comp.activeRawSelect()).toBe('id, status');
    expect(comp.activeRawWhere()).toBe('id > 0');
    expect(comp.sortColumn()).toBe('id');
    expect(comp.sortDir()).toBe('desc');
    expect(comp.dataViewMode()).toBe('json');
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: 'id, status',
        rawWhere: 'id > 0',
        sortColumn: 'id',
        sortDir: 'desc',
      })
    );

    // Re-open popover, update active saved filter, then delete it
    (hostEl.querySelector('[data-testid="breadcrumb-saved-filters-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    comp.activeRawWhere.set('id > 5');
    fixture.detectChanges();
    (document.body.querySelector('[data-testid="update-saved-filter-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(savedSvc.getById(list[0].id)?.rawWhere).toBe('id > 5');

    (document.body.querySelector('[data-testid="delete-saved-filter-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(savedSvc.forTable('app', 'orders').length).toBe(0);
  });

  it('applies savedFilterId on initial mount in a single filtered queryRows call', async () => {
    const savedSvc = TestBed.inject(SavedTableFilterService);
    const saved = savedSvc.save({
      name: 'Initial Filter',
      database: 'app',
      table: 'orders',
      state: {
        filters: [{ column: 'status', operator: '=', values: ['pending'] }],
        rawSelect: 'id, status',
        rawWhere: 'id >= 2',
        sortColumn: 'id',
        sortDir: 'asc',
        viewMode: 'json',
      },
    });

    const fixture = TestBed.createComponent(TableBrowserComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.componentRef.setInput('savedFilterId', saved.id);
    fixture.componentRef.setInput('savedFilterApplySeq', 1);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.rowPage()).toBeTruthy();
    });

    expect(queryRowsSpy).toHaveBeenCalledTimes(1);
    expect(queryRowsSpy).toHaveBeenCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: 'id, status',
        rawWhere: 'id >= 2',
        sortColumn: 'id',
        sortDir: 'asc',
      })
    );
    expect(fixture.componentInstance.dataViewMode()).toBe('json');
  });

  it('replaces and clears multi-bound date range filters via onColumnFilterApply', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;

    comp.activeFilters.set([{ column: 'status', operator: '=', values: ['active'] }]);
    comp.onColumnFilterApply('created_at', [
      { column: 'created_at', operator: '>=', value: '2026-12-01' },
      { column: 'created_at', operator: '<', value: '2027-01-01' },
    ]);
    expect(comp.activeFilters()).toEqual([
      { column: 'status', operator: '=', values: ['active'] },
      { column: 'created_at', operator: '>=', value: '2026-12-01' },
      { column: 'created_at', operator: '<', value: '2027-01-01' },
    ]);

    // Replace existing created_at range with single-day range without losing status filter
    comp.onColumnFilterApply('created_at', [
      { column: 'created_at', operator: '>=', value: '2026-12-20' },
      { column: 'created_at', operator: '<', value: '2026-12-21' },
    ]);
    expect(comp.activeFilters()).toEqual([
      { column: 'status', operator: '=', values: ['active'] },
      { column: 'created_at', operator: '>=', value: '2026-12-20' },
      { column: 'created_at', operator: '<', value: '2026-12-21' },
    ]);

    // Clearing removes all bounds for created_at
    comp.onColumnFilterApply('created_at', null);
    expect(comp.activeFilters()).toEqual([
      { column: 'status', operator: '=', values: ['active'] },
    ]);
  });

  it('groups by category and date bucket via popover, cycles granularity, sorts by count, and drills down to rows', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(
      async (_db: string, _tbl: string, opts: { groupBy?: { column: string; granularity?: string }[] }) => {
        if (opts.groupBy && opts.groupBy.length > 0) {
          return {
            columns: [
              { name: 'status', type: 'varchar' },
              { name: 'created_at_month', type: 'varchar' },
              { name: 'count', type: 'bigint' },
            ],
            rows: [
              ['active', '2026-12', 8],
              ['pending', '2026-11', 3],
            ],
            totalRows: 2,
            page: 1,
            pageSize: 50,
            primaryKey: [],
          };
        }
        return createMockRows();
      }
    );

    // Open Group popover and add status + created_at (Month)
    (hostEl.querySelector('[data-testid="breadcrumb-group-by-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(document.querySelector('[data-testid="group-add-col-status"]')).toBeTruthy();
    });

    (document.querySelector('[data-testid="group-add-col-status"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasGroupBy()).toBe(true);
    });

    (document.querySelector('[data-testid="group-add-date-created_at-month"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.activeGroupBy()).toEqual([
        { column: 'status' },
        { column: 'created_at', granularity: 'month' },
      ]);
    });

    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        page: 1,
        groupBy: [
          { column: 'status' },
          { column: 'created_at', granularity: 'month' },
        ],
      })
    );

    // Close popover via toggle button and inspect grouped UI state
    (hostEl.querySelector('[data-testid="breadcrumb-group-by-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="grouped-badge"]')).toBeTruthy();
    expect(hostEl.textContent).toContain('2 groups');
    expect(hostEl.querySelector('input[aria-label="Select all rows on page"]')).toBeNull();
    expect(hostEl.querySelectorAll('[data-testid="group-by-chip"]').length).toBe(2);

    // Sort by synthetic `count` alias
    comp.toggleSort('count');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(queryRowsSpy).toHaveBeenLastCalledWith(
        'app',
        'orders',
        expect.objectContaining({
          sortColumn: 'count',
          sortDir: 'asc',
          groupBy: [
            { column: 'status' },
            { column: 'created_at', granularity: 'month' },
          ],
        })
      );
    });

    // Cycle granularity on the date GROUP BY chip (month -> year)
    (hostEl.querySelector('[data-testid="group-chip-gran-1"]') as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.activeGroupBy()[1]).toEqual({ column: 'created_at', granularity: 'year' });
    });

    // Set back to month so drill-down matches mock row ['active', '2026-12', 8]
    comp.activeGroupBy.set([
      { column: 'status' },
      { column: 'created_at', granularity: 'month' },
    ]);
    fixture.detectChanges();

    // Preserve unrelated filter on 'paid' during drill-down
    comp.activeFilters.set([{ column: 'paid', operator: '=', values: ['1'] }]);
    (hostEl.querySelectorAll('[data-testid="group-drilldown-btn"]')[0] as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasGroupBy()).toBe(false);
    });

    expect(comp.activeFilters()).toEqual([
      { column: 'paid', operator: '=', values: ['1'] },
      { column: 'status', operator: '=', value: 'active', values: ['active'], combiner: 'OR' },
      { column: 'created_at', operator: '>=', value: '2026-12-01' },
      { column: 'created_at', operator: '<', value: '2027-01-01' },
    ]);
    expect(hostEl.querySelector('[data-testid="grouped-badge"]')).toBeNull();
    expect(hostEl.querySelector('input[aria-label="Select all rows on page"]')).toBeTruthy();
  });

  it('expands group headers inline with caching, load more pagination, inspector selection, and reset on change', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(
      async (
        _db: string,
        _tbl: string,
        opts: {
          page?: number;
          groupBy?: { column: string; granularity?: string }[];
          filters?: { column: string; operator: string; value?: string; values?: string[] }[];
        }
      ) => {
        if (opts.groupBy && opts.groupBy.length > 0) {
          return {
            columns: [
              { name: 'status', type: 'varchar' },
              { name: 'count', type: 'bigint' },
            ],
            rows: [
              ['active', 2],
              ['pending', 1],
            ],
            totalRows: 2,
            page: 1,
            pageSize: 50,
            primaryKey: [],
          };
        }
        if (opts.page === 2) {
          return {
            ...createMockRows(),
            rows: [[99, 'active', 'second-page-row', 1, '2026-12-03', '2026-12-03 12:00:00']],
            totalRows: 2,
            page: 2,
            pageSize: 25,
          };
        }
        return {
          ...createMockRows(),
          rows: [[1, 'active', 'first-page-row', 1, '2026-12-01', '2026-12-01 09:00:00']],
          totalRows: 2,
          page: 1,
          pageSize: 25,
        };
      }
    );

    // Activate filter + grouping by status
    comp.activeFilters.set([{ column: 'paid', operator: '=', values: ['1'] }]);
    comp.onGroupByChange([{ column: 'status' }]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="grouped-accordion-view"]')).toBeTruthy();
    });
    expect(hostEl.querySelectorAll('[data-testid="group-section"]').length).toBe(2);
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeNull();

    // Expand first group header -> calls queryRows with combined [paid=1, status=active]
    const callsBeforeExpand = queryRowsSpy.mock.calls.length;
    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeTruthy();
    });
    expect(queryRowsSpy.mock.calls.length).toBe(callsBeforeExpand + 1);
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        page: 1,
        pageSize: 25,
        filters: [
          { column: 'paid', operator: '=', values: ['1'] },
          { column: 'status', operator: '=', value: 'active', values: ['active'], combiner: 'OR' },
        ],
      })
    );
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')?.textContent).toContain(
      'first-page-row'
    );

    // Collapse & re-expand uses cached rows without refetching
    const callsAfterExpand = queryRowsSpy.mock.calls.length;
    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeNull();

    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeTruthy();
    expect(queryRowsSpy.mock.calls.length).toBe(callsAfterExpand);

    // Load more fetches page 2 and appends
    const loadMoreBtn = hostEl.querySelector('[data-testid="group-load-more-btn"]') as HTMLButtonElement;
    expect(loadMoreBtn).toBeTruthy();
    loadMoreBtn.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-nested-table"]')?.textContent).toContain(
        'second-page-row'
      );
    });
    expect(hostEl.querySelector('[data-testid="group-load-more-btn"]')).toBeNull();

    // Clicking nested row updates inspector computeds to real child row
    const nestedRows = hostEl.querySelectorAll('[data-testid="group-nested-table"] tbody tr');
    (nestedRows[1] as HTMLElement).click();
    fixture.detectChanges();
    expect(comp.inspectorRow()?.[0]).toBe(99);
    expect(comp.inspectorColumns().some((c) => c.name === 'note')).toBe(true);
    expect(comp.inspectorRowNumber()).toBe(2);

    // Changing grouping resets expandedGroups
    comp.onGroupByChange([{ column: 'paid' }]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(Object.keys(comp.expandedGroups()).length).toBe(0);
    });
    expect(comp.inspectedGroupRow()).toBeNull();
  });

  it('combines row-level rawSelect with groupBy by projecting inside expanded groups and preserving on drill-down', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(
      async (
        _db: string,
        _tbl: string,
        opts: { rawSelect?: string; groupBy?: { column: string }[] }
      ) => {
        if (opts.groupBy && opts.groupBy.length > 0) {
          return {
            columns: [
              { name: 'status', type: 'varchar' },
              { name: 'count', type: 'bigint' },
            ],
            rows: [['active', 1]],
            totalRows: 1,
            page: 1,
            pageSize: 50,
            primaryKey: [],
          };
        }
        if (opts.rawSelect === 'id, note') {
          return {
            columns: [
              { name: 'id', type: 'bigint' },
              { name: 'note', type: 'varchar' },
            ],
            rows: [[7, 'projected-note']],
            totalRows: 1,
            page: 1,
            pageSize: 25,
            primaryKey: [],
          };
        }
        return createMockRows();
      }
    );

    comp.activeRawSelect.set('id, note');
    comp.onGroupByChange([{ column: 'status' }]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="grouped-accordion-view"]')).toBeTruthy();
    });

    // Outer group query omits row-level rawSelect so GROUP BY stays valid
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: '',
        groupBy: [{ column: 'status' }],
      })
    );
    expect(hostEl.querySelector('[data-testid="grouped-badge"]')?.textContent?.trim()).toBe(
      'Grouped · Custom SELECT · Read-only'
    );

    // Expanding a group forwards row-level rawSelect and renders only projected columns
    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeTruthy();
    });
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: 'id, note',
      })
    );
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')?.textContent).toContain(
      'projected-note'
    );

    // Drill-down preserves row-level rawSelect
    (hostEl.querySelectorAll('[data-testid="group-drilldown-btn"]')[0] as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasGroupBy()).toBe(false);
    });
    expect(comp.activeRawSelect()).toBe('id, note');
  });

  it('combines aggregate rawSelect with groupBy in summary header, omits when expanding, and clears on drill-down', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(
      async (
        _db: string,
        _tbl: string,
        opts: { rawSelect?: string; groupBy?: { column: string }[] }
      ) => {
        if (opts.groupBy && opts.groupBy.length > 0) {
          return {
            columns: [
              { name: 'status', type: 'varchar' },
              { name: 'count', type: 'bigint' },
              { name: 'paid_sum', type: 'decimal' },
            ],
            rows: [['active', 2, 15]],
            totalRows: 1,
            page: 1,
            pageSize: 50,
            primaryKey: [],
          };
        }
        return createMockRows();
      }
    );

    comp.activeRawSelect.set('SUM(paid) AS paid_sum');
    comp.onGroupByChange([{ column: 'status' }]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-header-row"]')?.textContent).toContain(
        'paid_sum: 15'
      );
    });

    // Outer group query includes both groupBy and aggregate rawSelect
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: 'SUM(paid) AS paid_sum',
        groupBy: [{ column: 'status' }],
      })
    );
    // Custom rawSelect alias does not render a broken sort pill
    expect(hostEl.querySelector('[data-testid="group-sort-btn-paid_sum"]')).toBeNull();
    expect(hostEl.querySelector('[data-testid="group-sort-btn-status"]')).toBeTruthy();

    // Expanding a group omits aggregate rawSelect so child rows list cleanly
    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeTruthy();
    });
    expect(queryRowsSpy).toHaveBeenLastCalledWith(
      'app',
      'orders',
      expect.objectContaining({
        rawSelect: '',
      })
    );

    // Drill-down clears aggregate rawSelect so underlying rows display
    (hostEl.querySelectorAll('[data-testid="group-drilldown-btn"]')[0] as HTMLButtonElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.hasGroupBy()).toBe(false);
    });
    expect(comp.activeRawSelect()).toBe('');
  });

  it('respects grouping in JSON view, renders embedded JSON viewer inside expanded groups, and copies grouped JSON', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    const clipboard = (comp as unknown as { clipboard: { copy: (text: string) => boolean } }).clipboard;
    const copySpy = vi.spyOn(clipboard, 'copy').mockReturnValue(true);

    queryRowsSpy.mockImplementation(
      async (
        _db: string,
        _tbl: string,
        opts: { rawSelect?: string; groupBy?: { column: string }[] }
      ) => {
        if (opts.groupBy && opts.groupBy.length > 0) {
          return {
            columns: [
              { name: 'status', type: 'varchar' },
              { name: 'count', type: 'bigint' },
            ],
            rows: [['active', 1]],
            totalRows: 1,
            page: 1,
            pageSize: 50,
            primaryKey: [],
          };
        }
        return {
          columns: [
            { name: 'id', type: 'bigint' },
            { name: 'note', type: 'varchar' },
          ],
          rows: [[42, 'json-child-note']],
          totalRows: 1,
          page: 1,
          pageSize: 25,
          primaryKey: [],
        };
      }
    );

    // Group + row-level rawSelect, then switch to JSON mode
    comp.activeRawSelect.set('id, note');
    comp.onGroupByChange([{ column: 'status' }]);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.rowPage()?.columns.some((c) => c.name === 'count')).toBe(true);
    });

    (hostEl.querySelector('[data-testid="table-view-json-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Grouped accordion stays active in JSON mode instead of flattening
    expect(hostEl.querySelector('[data-testid="grouped-accordion-view"]')).toBeTruthy();
    expect(hostEl.querySelector('[data-testid="grouped-copy-json-btn"]')).toBeTruthy();

    // Expanding a group renders embedded JsonResultViewerComponent with matching child rows
    (hostEl.querySelectorAll('[data-testid="group-header-row"]')[0] as HTMLElement).click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(hostEl.querySelector('[data-testid="group-nested-json"] app-json-result-viewer')).toBeTruthy();
    });
    expect(hostEl.querySelector('[data-testid="group-nested-json"]')?.textContent).toContain(
      '"json-child-note"'
    );

    // Copy JSON includes group summary + nested rows array
    (hostEl.querySelector('[data-testid="grouped-copy-json-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(copySpy).toHaveBeenCalledTimes(1);
    const copied = JSON.parse(copySpy.mock.calls[0][0]);
    expect(copied).toEqual([
      {
        status: 'active',
        count: 1,
        rows: [{ id: 42, note: 'json-child-note' }],
      },
    ]);

    // Switching back to Grid reuses cached expanded group without refetching
    const callsBeforeGrid = queryRowsSpy.mock.calls.length;
    (hostEl.querySelector('[data-testid="table-view-grid-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(hostEl.querySelector('[data-testid="group-nested-table"]')).toBeTruthy();
    expect(hostEl.querySelector('[data-testid="group-nested-json"]')).toBeNull();
    expect(queryRowsSpy.mock.calls.length).toBe(callsBeforeGrid);

    const nestedHeader = hostEl.querySelector('[data-testid="group-nested-table"] thead th') as HTMLElement;
    expect(nestedHeader.textContent?.trim()).toBe('id');
    expect(nestedHeader.getAttribute('title')).toBe('id (bigint)');
  });

  it('hides inline column types in main grid headers while exposing them via title tooltip', async () => {
    const fixture = await mountBrowser();
    const hostEl: HTMLElement = fixture.nativeElement;

    const idHeaderBtn = Array.from(hostEl.querySelectorAll('table thead th button')).find(
      (b) => b.textContent?.trim() === 'id'
    ) as HTMLButtonElement | undefined;
    expect(idHeaderBtn).toBeTruthy();
    expect(idHeaderBtn?.textContent?.trim()).toBe('id');
    expect(idHeaderBtn?.getAttribute('title')).toBe('id (bigint)');
    expect(hostEl.querySelector('table thead')?.textContent).not.toContain('varchar(255)');
  });

  it('edits single-value and multi-value filter pill values in place and supports switching to add mode', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Single-value filter pill -> click column button -> pre-fills value -> Update replaces in place and closes
    comp.activeFilters.set([{ column: 'status', operator: '=', values: ['active'], combiner: 'OR' }]);
    fixture.detectChanges();

    (hostEl.querySelector('[data-testid="filter-chip-col-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const input = document.querySelector('[data-testid="chip-val-input"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe('active');
    expect(document.querySelector('[data-testid="chip-val-submit-btn"]')?.textContent?.trim()).toBe(
      'Update'
    );

    input.value = 'pending';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="chip-val-submit-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(comp.activeFilters()).toEqual([
      { column: 'status', operator: '=', value: 'pending', values: ['pending'], combiner: 'OR' },
    ]);
    expect(document.querySelector('[data-testid="chip-val-input"]')).toBeNull();

    // Open again -> click "+ Add new" -> append second value
    (hostEl.querySelector('[data-testid="filter-chip-val-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    (document.querySelector('[data-testid="chip-val-add-mode-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(document.querySelector('[data-testid="chip-val-submit-btn"]')?.textContent?.trim()).toBe(
      'Add'
    );

    const addInput = document.querySelector('[data-testid="chip-val-input"]') as HTMLInputElement;
    addInput.value = 'done';
    addInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="chip-val-submit-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(comp.activeFilters()).toEqual([
      {
        column: 'status',
        operator: '=',
        value: 'pending',
        values: ['pending', 'done'],
        combiner: 'OR',
      },
    ]);

    // Multi-value pill: click specific token 'done' and edit it in place without removing 'pending'
    const tokens = document.querySelectorAll('[data-testid="chip-val-token"]');
    expect(tokens.length).toBe(2);
    (tokens[1] as HTMLButtonElement).click();
    fixture.detectChanges();

    const editInput = document.querySelector('[data-testid="chip-val-input"]') as HTMLInputElement;
    expect(editInput.value).toBe('done');
    editInput.value = 'archived';
    editInput.dispatchEvent(new Event('input'));
    editInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();

    expect(comp.activeFilters()).toEqual([
      {
        column: 'status',
        operator: '=',
        value: 'pending',
        values: ['pending', 'archived'],
        combiner: 'OR',
      },
    ]);
  });

  it('enables editing on custom SELECT when PK is present while keeping computed alias columns read-only', async () => {
    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    queryRowsSpy.mockImplementation(async (_db: string, _tbl: string, opts: { rawSelect?: string }) => {
      if (opts.rawSelect) {
        return {
          columns: [
            { name: 'id', type: 'bigint' },
            { name: 'status', type: "enum('active','pending','done')" },
            { name: 'upper_status', type: 'varchar', readOnly: true },
          ],
          rows: [[1, 'active', 'ACTIVE']],
          totalRows: 1,
          page: 1,
          pageSize: 50,
          primaryKey: ['id'],
        };
      }
      return createMockRows();
    });

    comp.onRawSelectChange('id, status, UPPER(status) AS upper_status');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.loadedRawSelect()).toBe('id, status, UPPER(status) AS upper_status');
      expect(comp.rowPage()?.primaryKey).toEqual(['id']);
    });
    fixture.detectChanges();

    expect(comp.isDataReadOnly()).toBe(false);
    expect(comp.isColumnEditable(comp.rowPage()!.columns[1])).toBe(true);
    expect(comp.isColumnEditable(comp.rowPage()!.columns[2])).toBe(false);

    const badge = hostEl.querySelector('[data-testid="custom-select-badge"]') as HTMLElement;
    expect(badge?.textContent?.trim()).toBe('Custom SELECT');

    // Computed column cannot enter inline edit
    comp.startInlineEdit(0, 2);
    expect(comp.editingCell()).toBeNull();

    // Real column can enter inline edit and inspector shows RO badge for computed column
    comp.workspace.rightPanelOpen.set(true);
    comp.startInlineEdit(0, 1);
    fixture.detectChanges();
    expect(comp.editingCell()).toEqual({ rowIndex: 0, colIndex: 1 });
    expect(hostEl.querySelector('[data-testid="inspector-field-ro-badge"]')).toBeTruthy();
  });

  it('shows FK errors inside the dialog, formats multiline SQL preview, and autocompletes columns/tables', async () => {
    const alterTableSpy = vi.fn().mockImplementation(async (_db: string, _tbl: string, req: { preview?: boolean }) => {
      if (req.preview) {
        return {
          sql: 'ALTER TABLE `app`.`orders` ADD CONSTRAINT `fk_orders_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE',
          executed: false,
        };
      }
      throw new HttpErrorResponse({
        error: { message: 'Cannot add foreign key constraint' },
        status: 400,
      });
    });

    const schemaStore = TestBed.inject(SchemaStoreService) as unknown as {
      objectsByDb?: ReturnType<typeof vi.fn>;
    };
    const api = TestBed.inject(DbApiService) as unknown as {
      alterTable?: ReturnType<typeof vi.fn>;
      getTableSchema: ReturnType<typeof vi.fn>;
    };
    api.alterTable = alterTableSpy;
    api.getTableSchema.mockImplementation(async (_db: string, tbl: string) => {
      if (tbl === 'users') {
        return {
          database: 'app',
          name: 'users',
          columns: [
            { name: 'id', type: 'bigint', nullable: false, key: 'PRI' },
            { name: 'email', type: 'varchar(255)', nullable: false },
          ],
          indexes: [],
          foreignKeys: [],
        };
      }
      return mockSchema;
    });
    schemaStore.objectsByDb = vi.fn().mockReturnValue({
      app: {
        database: 'app',
        objects: [
          { name: 'orders', type: 'table' },
          { name: 'users', type: 'table' },
        ],
        columns: {
          orders: ['id', 'status', 'note'],
          users: ['id', 'email'],
        },
      },
    });

    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.open = true;
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.open = false;
      };
    }

    const fixture = await mountBrowser();
    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Open Add Foreign Key dialog
    comp.openFKModal();
    fixture.detectChanges();

    // Autocomplete referenced table -> auto-populates options for referenced column
    const refTableInput = hostEl.querySelector('[data-testid="fk-ref-table-input"]') as HTMLInputElement;
    refTableInput.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    const tblOptions = Array.from(
      hostEl.querySelectorAll('[data-testid="fk-ref-table-input-listbox"] [role="option"]')
    );
    expect(tblOptions.some((el) => el.textContent?.includes('users'))).toBe(true);

    comp.onFKReferencedTableChange('users', true);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comp.fkRefColumnOptions().map((o) => o.value)).toEqual(['id', 'email']);
    });

    // Preview SQL renders formatted multiline syntax-highlighted code
    comp.fkForm.name = 'fk_orders_user';
    comp.fkForm.column = 'id';
    await comp.submitFKAlter(true);
    fixture.detectChanges();

    const previewCode = hostEl.querySelector('[data-testid="sql-preview-code"]') as HTMLElement;
    expect(previewCode).toBeTruthy();
    expect(previewCode.textContent).toContain('\n  ADD CONSTRAINT');
    expect(previewCode.textContent).toContain('\n    REFERENCES');

    // Submit error displays inside #fkDialog (not behind backdrop)
    await comp.submitFKAlter(false);
    fixture.detectChanges();
    const dialogErr = hostEl.querySelector('dialog [data-testid="alter-dialog-error"]') as HTMLElement;
    expect(dialogErr).toBeTruthy();
    expect(dialogErr.textContent).toContain('Cannot add foreign key constraint');
    expect(comp.error()).toBeNull();
  });
});
