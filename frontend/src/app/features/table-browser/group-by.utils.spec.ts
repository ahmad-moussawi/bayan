import {
  buildGroupDrillDownFilters,
  dedupeGroupBy,
  formatGroupByLabel,
  isAggregateRawSelect,
  isNumericColumnType,
} from './group-by.utils';

describe('group-by.utils', () => {
  it('detects numeric column types', () => {
    expect(isNumericColumnType('bigint')).toBe(true);
    expect(isNumericColumnType('DECIMAL(10,2)')).toBe(true);
    expect(isNumericColumnType('double precision')).toBe(true);
    expect(isNumericColumnType('varchar(64)')).toBe(false);
    expect(isNumericColumnType('datetime')).toBe(false);
  });

  it('formats labels and deduplicates specs', () => {
    expect(formatGroupByLabel({ column: 'category' })).toBe('category');
    expect(formatGroupByLabel({ column: 'created_at', granularity: 'month' })).toBe(
      'created_at (Month)'
    );
    expect(
      dedupeGroupBy([
        { column: 'category' },
        { column: 'created_at', granularity: 'month' },
        { column: 'category' },
      ])
    ).toEqual([{ column: 'category' }, { column: 'created_at', granularity: 'month' }]);
  });

  it('builds exact, NULL, and half-open date drill-down filters', () => {
    expect(
      buildGroupDrillDownFilters(
        [
          { column: 'category' },
          { column: 'created_at', granularity: 'month' },
          { column: 'owner_id' },
        ],
        ['books', '2026-02', null]
      )
    ).toEqual([
      {
        column: 'category',
        operator: '=',
        value: 'books',
        values: ['books'],
        combiner: 'OR',
      },
      { column: 'created_at', operator: '>=', value: '2026-02-01' },
      { column: 'created_at', operator: '<', value: '2026-03-01' },
      { column: 'owner_id', operator: 'IS NULL' },
    ]);

    expect(
      buildGroupDrillDownFilters([{ column: 'created_at', granularity: 'year' }], ['2025'])
    ).toEqual([
      { column: 'created_at', operator: '>=', value: '2025-01-01' },
      { column: 'created_at', operator: '<', value: '2026-01-01' },
    ]);

    expect(
      buildGroupDrillDownFilters([{ column: 'created_at', granularity: 'day' }], ['2024-02-29'])
    ).toEqual([
      { column: 'created_at', operator: '>=', value: '2024-02-29' },
      { column: 'created_at', operator: '<', value: '2024-03-01' },
    ]);
  });

  it('detects unquoted aggregate function calls in rawSelect clauses', () => {
    expect(isAggregateRawSelect('SUM(amount) AS total')).toBe(true);
    expect(isAggregateRawSelect('ROUND(AVG(price), 2) AS avg_price')).toBe(true);
    expect(isAggregateRawSelect('COUNT (DISTINCT user_id) AS buyers')).toBe(true);
    expect(isAggregateRawSelect('string_agg(name, \',\') AS names')).toBe(true);
    expect(isAggregateRawSelect('GROUP_CONCAT(tag) AS tags')).toBe(true);
    expect(isAggregateRawSelect('id, summary, account_id')).toBe(false);
    expect(isAggregateRawSelect("id, 'count(x)' AS label")).toBe(false);
    expect(isAggregateRawSelect('id, "sum(total)" AS col')).toBe(false);
    expect(isAggregateRawSelect('id, `max(v)` AS col')).toBe(false);
    expect(isAggregateRawSelect('')).toBe(false);
  });
});
