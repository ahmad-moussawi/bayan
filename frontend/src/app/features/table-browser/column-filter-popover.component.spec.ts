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
    const emitted: (RowFilter | null)[] = [];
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
    const emitted: (RowFilter | null)[] = [];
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
    const emitted: (RowFilter | null)[] = [];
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
    const emitted: (RowFilter | null)[] = [];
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
    const emitted: (RowFilter | null)[] = [];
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
  });
});
