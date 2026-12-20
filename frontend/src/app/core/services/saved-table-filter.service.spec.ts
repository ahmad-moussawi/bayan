import { TestBed } from '@angular/core/testing';
import {
  SAVED_TABLE_FILTERS_KEY,
  SavedTableFilterService,
  suggestFilterName,
  summarizeFilterState,
} from './saved-table-filter.service';

describe('SavedTableFilterService', () => {
  beforeEach(() => {
    localStorage.removeItem(SAVED_TABLE_FILTERS_KEY);
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    localStorage.removeItem(SAVED_TABLE_FILTERS_KEY);
  });

  it('persists saved filters scoped by database, schema, and table with deep cloning', () => {
    const svc = TestBed.inject(SavedTableFilterService);
    const mutableFilters = [{ column: 'status', operator: '=', values: ['paid'] }];
    const mutableFk = { account_id: 'name' };

    const created = svc.save({
      name: 'Paid Orders',
      database: 'app',
      schema: 'public',
      table: 'orders',
      state: {
        filters: mutableFilters,
        rawSelect: 'id, status',
        rawWhere: 'total > 10',
        sortColumn: 'id',
        sortDir: 'desc',
        pageSize: 100,
        viewMode: 'json',
        fkDisplayColumns: mutableFk,
      },
    });

    // Mutating original inputs must not mutate the saved snapshot
    mutableFilters[0].values!.push('refunded');
    mutableFk.account_id = 'code';

    expect(svc.forTable('app', 'orders', 'public').length).toBe(1);
    expect(svc.forTable('app', 'orders', 'other').length).toBe(0);
    expect(svc.forTable('otherdb', 'orders', 'public').length).toBe(0);
    expect(created.filters[0].values).toEqual(['paid']);
    expect(created.fkDisplayColumns).toEqual({ account_id: 'name' });

    const stored = JSON.parse(localStorage.getItem(SAVED_TABLE_FILTERS_KEY) || '[]');
    expect(stored.length).toBe(1);
    expect(stored[0].name).toBe('Paid Orders');

    // Overwrite keeps same id
    const updated = svc.save({
      name: 'Paid Orders v2',
      database: 'app',
      schema: 'public',
      table: 'orders',
      overwriteId: created.id,
      state: { filters: [], rawWhere: 'total > 50', viewMode: 'grid' },
    });
    expect(updated.id).toBe(created.id);
    expect(updated.rawWhere).toBe('total > 50');
    expect(svc.forTable('app', 'orders', 'public').length).toBe(1);

    // Delete removes item
    svc.delete(created.id);
    expect(svc.forTable('app', 'orders', 'public').length).toBe(0);
  });

  it('tracks live state by ownerId and summarizes filter states clearly', () => {
    const svc = TestBed.inject(SavedTableFilterService);
    svc.setLiveState('owner-1', 'app', 'orders', undefined, {
      filters: [{ column: 'status', operator: '=', Value: 'open' } as never],
      rawSelect: 'id',
      rawWhere: 'id > 0',
      sortColumn: 'id',
      sortDir: 'asc',
      viewMode: 'json',
    });

    // Clearing with wrong owner must not erase live state
    svc.clearLiveState('owner-2', 'app', 'orders', undefined);
    expect(svc.getLiveState('app', 'orders')).toBeDefined();

    const summary = summarizeFilterState(svc.getLiveState('app', 'orders')!);
    expect(summary).toBe('1 filter · SELECT · WHERE · sort: id asc · JSON');
    expect(summarizeFilterState({ filters: [] })).toBe('Default view');

    svc.clearLiveState('owner-1', 'app', 'orders', undefined);
    expect(svc.getLiveState('app', 'orders')).toBeUndefined();
  });

  it('suggests readable default filter names and deduplicates case-insensitively', () => {
    expect(
      suggestFilterName('orders', {
        filters: [{ column: 'status', operator: '=', values: ['active'] }],
      })
    ).toBe('status = active');

    expect(
      suggestFilterName('orders', {
        filters: [
          { column: 'status', operator: '=', values: ['paid', 'open'], includeNull: true },
          { column: 'total', operator: '>', value: '10' },
        ],
      })
    ).toBe('status (paid, +2) +1');

    expect(
      suggestFilterName('orders', {
        filters: [{ column: 'deleted_at', operator: 'IS NULL' }],
      })
    ).toBe('deleted_at is null');

    expect(suggestFilterName('orders', { filters: [], rawWhere: 'WHERE id > 10   AND id < 50' })).toBe(
      'id > 10 AND id < 50'
    );
    expect(suggestFilterName('orders', { filters: [], rawSelect: 'select id, total' })).toBe(
      'SELECT id, total'
    );
    expect(suggestFilterName('orders', { filters: [], sortColumn: 'created_at', sortDir: 'desc' })).toBe(
      'Sorted by created_at desc'
    );
    expect(suggestFilterName('orders', { filters: [], viewMode: 'json' })).toBe('orders (JSON)');
    expect(suggestFilterName('orders', { filters: [] })).toBe('orders view');

    // Truncation
    const longName = suggestFilterName('orders', {
      filters: [],
      rawWhere: 'a'.repeat(80),
    });
    expect(longName.length).toBeLessThanOrEqual(48);
    expect(longName.endsWith('…')).toBe(true);

    // Case-insensitive deduplication
    expect(
      suggestFilterName('orders', { filters: [] }, ['Orders View', 'orders view (2)'])
    ).toBe('orders view (3)');
  });
});
