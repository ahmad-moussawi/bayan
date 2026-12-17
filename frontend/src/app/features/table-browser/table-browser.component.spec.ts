import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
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

    const rawWhereInput = hostEl.querySelector('[data-testid="raw-where-input"]') as HTMLInputElement;
    expect(rawWhereInput).toBeTruthy();
    rawWhereInput.value = 'id > 5 or id < 100';
    rawWhereInput.dispatchEvent(new Event('input'));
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
});
