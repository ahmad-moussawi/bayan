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
      { name: 'status', type: 'varchar(32)', nullable: false },
    ],
    indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
    foreignKeys: [],
  };

  const mockRows = {
    columns: [
      { name: 'id', type: 'bigint' },
      { name: 'status', type: 'varchar(32)' },
    ],
    rows: [
      [1, 'active'],
      [2, 'pending'],
    ],
    totalRows: 120,
    page: 1,
    pageSize: 50,
    primaryKey: ['id'],
  };

  let queryRowsSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    queryRowsSpy = vi.fn().mockResolvedValue(mockRows);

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

  it('centers the table name after the view switcher and persists applied multi-value filter pills', async () => {
    const fixture = TestBed.createComponent(TableBrowserComponent);
    fixture.componentRef.setInput('database', 'app');
    fixture.componentRef.setInput('table', 'orders');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    const hostEl: HTMLElement = fixture.nativeElement;

    // Verify centered table name appears after switcher and before Refresh
    const barText = hostEl.querySelector('.sm\\:grid')?.textContent ?? '';
    expect(barText.indexOf('Operations')).toBeLessThan(barText.indexOf('app.orders'));
    expect(barText.indexOf('app.orders')).toBeLessThan(barText.indexOf('Refresh'));

    // Apply multi-value OR filter via TableFilterBarComponent output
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

    // Must NOT be reset by constructor effect()
    expect(comp.activeFilters().length).toBe(1);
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

    // Removing via pill remove button clears filter and hides pill
    const removeBtn = filterBarEl.querySelector('button[aria-label="Remove filter"]') as HTMLButtonElement;
    expect(removeBtn).toBeTruthy();
    removeBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(comp.activeFilters().length).toBe(0);
    expect(filterBarEl.querySelector('button[aria-label="Remove filter"]')).toBeNull();

    // Pagination and sorting also persist without being reset by constructor effect()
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
});
