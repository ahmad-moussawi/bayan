import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { ColumnValuesResult, RowFilter } from '../../core/models/database.model';
import { DbApiService } from '../../core/services/db-api.service';
import { ColumnFilterPopoverComponent } from './column-filter-popover.component';

describe('ColumnFilterPopoverComponent', () => {
  let queryColumnValuesSpy: ReturnType<typeof vi.fn>;

  function mockFKResult(displayColumn = 'name'): ColumnValuesResult {
    return {
      column: 'account_id',
      values: [
        { value: '1', label: displayColumn === 'code' ? 'ACM' : 'Acme Corp', count: 5 },
        { value: '2', label: displayColumn === 'code' ? 'BET' : 'Beta LLC', count: 3 },
      ],
      nullCount: 1,
      hasMore: false,
      related: {
        table: 'accounts',
        referencedColumn: 'id',
        displayColumn,
        columns: ['id', 'name', 'code'],
      },
    };
  }

  beforeEach(async () => {
    queryColumnValuesSpy = vi
      .fn()
      .mockImplementation(async (_db: string, _tbl: string, _col: string, req: { displayColumn?: string }) =>
        mockFKResult(req.displayColumn || 'name')
      );

    await TestBed.configureTestingModule({
      imports: [ColumnFilterPopoverComponent],
      providers: [
        {
          provide: DbApiService,
          useValue: { queryColumnValues: queryColumnValuesSpy },
        },
      ],
    }).compileComponents();
  });

  async function mount(activeFilters: RowFilter[] = []) {
    const fixture = TestBed.createComponent(ColumnFilterPopoverComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'invoices');
    fixture.componentRef.setInput('column', 'account_id');
    fixture.componentRef.setInput('columnType', 'bigint');
    fixture.componentRef.setInput('activeFilters', activeFilters);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.result()).toBeTruthy();
    });
    fixture.detectChanges();
    return fixture;
  }

  it('loads FK values with labels, emits resolved labels, and supports unchecking from all-selected mode', async () => {
    const fixture = await mount();
    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));

    const host: HTMLElement = fixture.nativeElement;
    expect(host.textContent).toContain('Acme Corp');
    expect(host.textContent).toContain('Beta LLC');
    expect(host.textContent).toContain('(NULL)');

    // Uncheck account '2' (leaving '1' + NULL checked)
    const cb2 = host.querySelector('[data-testid="col-filter-opt-2"]') as HTMLInputElement;
    expect(cb2.checked).toBe(true);
    cb2.click();
    fixture.detectChanges();

    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted).toEqual([
      {
        column: 'account_id',
        operator: '=',
        value: '1',
        values: ['1'],
        combiner: 'OR',
        includeNull: true,
      },
    ]);
  });

  it('supports Only button for 1-click single value selection and switches FK display column', async () => {
    const fixture = await mount();
    const displayChanges: string[] = [];
    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    fixture.componentInstance.displayColumnChange.subscribe((c) => displayChanges.push(c));
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));

    const host: HTMLElement = fixture.nativeElement;
    const select = host.querySelector('[data-testid="fk-display-column-select"]') as HTMLSelectElement;
    expect(select).toBeTruthy();
    select.value = 'code';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.textContent).toContain('ACM');
    });
    expect(displayChanges).toEqual(['code']);

    // Click "Only" on row '2' (index 1 because row 0 is NULL)
    const onlyButtons = host.querySelectorAll('[data-testid="col-filter-only-btn"]');
    (onlyButtons[2] as HTMLButtonElement).click();
    fixture.detectChanges();

    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted).toEqual([
      {
        column: 'account_id',
        operator: '=',
        value: '2',
        values: ['2'],
        combiner: 'OR',
      },
    ]);
  });

  it('debounces search requests and allows clearing an existing column filter', async () => {
    const fixture = await mount([
      { column: 'account_id', operator: '=', value: '1', values: ['1'], combiner: 'OR' },
    ]);
    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));

    const host: HTMLElement = fixture.nativeElement;
    const search = host.querySelector('[data-testid="col-filter-search"]') as HTMLInputElement;
    search.value = 'beta';
    search.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 250));
    expect(queryColumnValuesSpy).toHaveBeenCalledWith(
      'app',
      'invoices',
      'account_id',
      expect.objectContaining({ search: 'beta' })
    );

    const clearBtn = host.querySelector('[data-testid="col-filter-clear-filter"]') as HTMLButtonElement;
    expect(clearBtn).toBeTruthy();
    clearBtn.click();
    expect(emitted).toEqual([null]);
  });

  it('emits IS NULL when only (NULL) is checked', async () => {
    const fixture = await mount();
    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));

    const host: HTMLElement = fixture.nativeElement;
    (host.querySelector('[data-testid="col-filter-uncheck-all"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const nullCb = host.querySelector('[data-testid="col-filter-null-checkbox"]') as HTMLInputElement;
    nullCb.click();
    fixture.detectChanges();

    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted).toEqual([{ column: 'account_id', operator: 'IS NULL' }]);
  });

  it('preserves unsaved checkboxes and search text without double-fetching when preferredDisplayColumn updates', async () => {
    const fixture = await mount();
    const host: HTMLElement = fixture.nativeElement;

    // Set search text & uncheck '2' before changing display column
    const search = host.querySelector('[data-testid="col-filter-search"]') as HTMLInputElement;
    search.value = 'ac';
    search.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 220));
    fixture.detectChanges();

    const cb2 = host.querySelector('[data-testid="col-filter-opt-2"]') as HTMLInputElement;
    cb2.click();
    fixture.detectChanges();

    const callsBeforeSwitch = queryColumnValuesSpy.mock.calls.length;

    const select = host.querySelector('[data-testid="fk-display-column-select"]') as HTMLSelectElement;
    select.value = 'code';
    select.dispatchEvent(new Event('change'));
    // Simulate parent reflecting displayColumnChange back into preferredDisplayColumn
    fixture.componentRef.setInput('preferredDisplayColumn', 'code');
    fixture.detectChanges();

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(host.textContent).toContain('ACM');
    });

    // Only 1 request fired for the switch (no duplicate effect re-run)
    expect(queryColumnValuesSpy.mock.calls.length).toBe(callsBeforeSwitch + 1);
    expect(fixture.componentInstance.searchText()).toBe('ac');
    expect(fixture.componentInstance.allSelectedMode()).toBe(false);
    expect(Array.from(fixture.componentInstance.selectedValues())).toEqual(['1']);
  });

  it('applies matched search results when Apply is clicked in unfiltered allSelectedMode', async () => {
    queryColumnValuesSpy.mockImplementation(
      async (_db: string, _tbl: string, _col: string, req: { search?: string }) => {
        if (req.search === 'acme') {
          return {
            column: 'account_id',
            values: [{ value: '1', label: 'Acme Corp', count: 5 }],
            nullCount: 1,
            hasMore: false,
          };
        }
        return mockFKResult('name');
      }
    );

    const fixture = await mount();
    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));

    const host: HTMLElement = fixture.nativeElement;
    const search = host.querySelector('[data-testid="col-filter-search"]') as HTMLInputElement;
    search.value = 'acme';
    search.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 220));
    fixture.detectChanges();

    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted).toEqual([
      {
        column: 'account_id',
        operator: '=',
        value: '1',
        values: ['1'],
        combiner: 'OR',
      },
    ]);
  });

  it('renders knownLabels on pinned selected values missing from current server slice', async () => {
    queryColumnValuesSpy.mockResolvedValue({
      column: 'account_id',
      values: [{ value: '2', label: 'Beta LLC', count: 3 }],
      nullCount: 0,
      hasMore: true,
      related: {
        table: 'accounts',
        referencedColumn: 'id',
        displayColumn: 'name',
        columns: ['id', 'name', 'code'],
      },
    });

    const fixture = TestBed.createComponent(ColumnFilterPopoverComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'invoices');
    fixture.componentRef.setInput('column', 'account_id');
    fixture.componentRef.setInput('activeFilters', [
      { column: 'account_id', operator: '=', value: '99', values: ['99'], combiner: 'OR' },
    ]);
    fixture.componentRef.setInput('knownLabels', { '99': 'Legacy Corp' });
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.result()).toBeTruthy();
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('99');
    expect(fixture.nativeElement.textContent).toContain('Legacy Corp');
    expect(fixture.nativeElement.querySelector('[data-testid="date-filter-presets"]')).toBeNull();
  });

  it('shows presets, preserves default Values list, and supports Year/Month/Day & custom range on date columns', async () => {
    queryColumnValuesSpy.mockResolvedValue({
      column: 'created_at',
      values: [
        { value: '2025-06-15 10:00:00', count: 2 },
        { value: '2026-12-20 09:00:00', count: 4 },
      ],
      nullCount: 0,
      hasMore: false,
    });

    const emitted: (RowFilter | RowFilter[] | null)[] = [];
    const fixture = TestBed.createComponent(ColumnFilterPopoverComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.componentRef.setInput('column', 'created_at');
    fixture.componentRef.setInput('columnType', 'datetime');
    fixture.componentInstance.applyFilter.subscribe((f) => emitted.push(f));
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.result()).toBeTruthy();
    });
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;
    // Presets and mode switcher visible; default tab is Values with checkboxes preserved
    expect(host.querySelector('[data-testid="date-filter-presets"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="date-tab-values"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.textContent).toContain('2025-06-15 10:00:00');

    // Quick preset emits half-open [>=, <] range
    (host.querySelector('[data-testid="date-preset-today"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(Array.isArray(emitted[0])).toBe(true);
    const todayFilters = emitted[0] as RowFilter[];
    expect(todayFilters.length).toBe(2);
    expect(todayFilters[0].operator).toBe('>=');
    expect(todayFilters[1].operator).toBe('<');

    // Switch to By Date tab -> Sliding Year -> Month -> Day drill-down
    (host.querySelector('[data-testid="date-tab-date"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    const track = host.querySelector('[data-testid="date-drill-track"]') as HTMLElement;
    expect(comp.dateDrillStep()).toBe('year');
    expect(track.style.transform).toContain('translateX(0%)');
    expect(host.querySelector('[data-testid="date-drill-back"]')).toBeNull();

    // Pick year 2025 -> slides to Months step
    (host.querySelector('[data-testid="date-year-opt-2025"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.dateDrillStep()).toBe('month');
    expect(track.style.transform).toContain('translateX(-33.3333%)');
    expect(host.querySelector('[data-testid="date-drill-back"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="date-drill-breadcrumb"]')?.textContent).toContain('2025');
    expect(host.querySelector('[data-testid="date-select-whole-year"]')?.textContent).toContain(
      'All of 2025'
    );

    // Pick June -> slides to Days mini calendar
    (host.querySelector('[data-testid="date-month-opt-6"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.dateDrillStep()).toBe('day');
    expect(track.style.transform).toContain('translateX(-66.6667%)');
    expect(host.querySelector('[data-testid="date-drill-breadcrumb"]')?.textContent).toContain('Jun');
    expect(host.querySelector('[data-testid="date-day-opt-1"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="date-day-opt-30"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="date-day-opt-31"]')).toBeNull();

    // Pick day 15 -> preview & Apply emit half-open [>=, <]
    (host.querySelector('[data-testid="date-day-opt-15"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.querySelector('[data-testid="date-range-preview"]')?.textContent?.trim()).toBe(
      '2025-06-15'
    );

    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted[1]).toEqual([
      { column: 'created_at', operator: '>=', value: '2025-06-15' },
      { column: 'created_at', operator: '<', value: '2025-06-16' },
    ]);

    // Toggling the same day off falls back to whole month
    (host.querySelector('[data-testid="date-day-opt-15"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.selectedDay()).toBeNull();
    expect(host.querySelector('[data-testid="date-range-preview"]')?.textContent?.trim()).toBe(
      '2025-06-01 – 2025-06-30'
    );

    // Back button steps day -> month -> year
    (host.querySelector('[data-testid="date-drill-back"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.dateDrillStep()).toBe('month');
    (host.querySelector('[data-testid="date-drill-back"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(comp.dateDrillStep()).toBe('year');

    // Custom range validates start <= end and converts inclusive end to < nextDay
    (host.querySelector('[data-testid="date-submode-custom"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const fromInput = host.querySelector('[data-testid="date-custom-from"]') as HTMLInputElement;
    const toInput = host.querySelector('[data-testid="date-custom-to"]') as HTMLInputElement;

    fromInput.value = '2026-12-10';
    fromInput.dispatchEvent(new Event('input'));
    toInput.value = '2026-12-05';
    toInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).disabled
    ).toBe(true);

    toInput.value = '2026-12-12';
    toInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (host.querySelector('[data-testid="col-filter-apply"]') as HTMLButtonElement).click();
    expect(emitted[2]).toEqual([
      { column: 'created_at', operator: '>=', value: '2026-12-10' },
      { column: 'created_at', operator: '<', value: '2026-12-13' },
    ]);
  });

  it('restores existing Year/Month filter and active preset when reopening popover', async () => {
    queryColumnValuesSpy.mockResolvedValue({
      column: 'created_at',
      values: [],
      nullCount: 0,
      hasMore: false,
    });

    const fixture = TestBed.createComponent(ColumnFilterPopoverComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.componentRef.setInput('column', 'created_at');
    fixture.componentRef.setInput('columnType', 'date');
    fixture.componentRef.setInput('activeFilters', [
      { column: 'created_at', operator: '>=', value: '2026-01-01' },
      { column: 'created_at', operator: '<', value: '2027-01-01' },
    ]);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.result()).toBeTruthy();
    });

    const comp = fixture.componentInstance;
    expect(comp.dateTab()).toBe('date');
    expect(comp.dateSubMode()).toBe('hierarchy');
    expect(comp.dateDrillStep()).toBe('month');
    expect(comp.selectedYear()).toBe(2026);
    expect(comp.selectedMonth()).toBeNull();
    expect(comp.existingFilterNotice()).toBeNull();
  });

  it('restores day calendar step when reopening popover with an active month/day filter', async () => {
    queryColumnValuesSpy.mockResolvedValue({
      column: 'created_at',
      values: [],
      nullCount: 0,
      hasMore: false,
    });

    const fixture = TestBed.createComponent(ColumnFilterPopoverComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.componentRef.setInput('column', 'created_at');
    fixture.componentRef.setInput('columnType', 'date');
    fixture.componentRef.setInput('activeFilters', [
      { column: 'created_at', operator: '>=', value: '2026-12-05' },
      { column: 'created_at', operator: '<', value: '2026-12-06' },
    ]);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.componentInstance.result()).toBeTruthy();
    });

    const comp = fixture.componentInstance;
    expect(comp.dateTab()).toBe('date');
    expect(comp.dateSubMode()).toBe('hierarchy');
    expect(comp.dateDrillStep()).toBe('day');
    expect(comp.selectedYear()).toBe(2026);
    expect(comp.selectedMonth()).toBe(12);
    expect(comp.selectedDay()).toBe(5);
  });
});
