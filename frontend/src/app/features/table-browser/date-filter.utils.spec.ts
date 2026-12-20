import {
  addDaysYmd,
  buildCustomDateFilters,
  buildDateRangeFilters,
  buildYmdHierarchyRange,
  computeDatePresetRange,
  daysInMonth,
  extractDateValueCounts,
  getMonthCalendarCells,
  isDateColumnType,
  parseExistingDateRangeFilters,
} from './date-filter.utils';

describe('date-filter.utils', () => {
  const fixedNow = new Date(2026, 11, 20, 14, 30, 0); // 2026-12-20 local

  it('detects date/datetime/timestamp column types', () => {
    expect(isDateColumnType('date')).toBe(true);
    expect(isDateColumnType('DATETIME')).toBe(true);
    expect(isDateColumnType('timestamp with time zone')).toBe(true);
    expect(isDateColumnType('timestamptz')).toBe(true);
    expect(isDateColumnType('varchar(50)')).toBe(false);
    expect(isDateColumnType('bigint')).toBe(false);
    expect(isDateColumnType('time')).toBe(false);
  });

  it('handles local calendar arithmetic including leap years', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(addDaysYmd('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysYmd('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('computes all quick preset ranges using local calendar dates', () => {
    expect(computeDatePresetRange('today', fixedNow)).toMatchObject({
      start: '2026-12-20',
      endExclusive: '2026-12-21',
      displayRange: '2026-12-20',
    });
    expect(computeDatePresetRange('yesterday', fixedNow)).toMatchObject({
      start: '2026-12-19',
      endExclusive: '2026-12-20',
    });
    expect(computeDatePresetRange('last_7d', fixedNow)).toMatchObject({
      start: '2026-12-14',
      endExclusive: '2026-12-21',
    });
    expect(computeDatePresetRange('last_30d', fixedNow)).toMatchObject({
      start: '2026-11-21',
      endExclusive: '2026-12-21',
    });
    expect(computeDatePresetRange('this_month', fixedNow)).toMatchObject({
      start: '2026-12-01',
      endExclusive: '2027-01-01',
    });
    expect(computeDatePresetRange('last_month', fixedNow)).toMatchObject({
      start: '2026-11-01',
      endExclusive: '2026-12-01',
    });
    expect(computeDatePresetRange('this_year', fixedNow)).toMatchObject({
      start: '2026-01-01',
      endExclusive: '2027-01-01',
    });
  });

  it('builds hierarchy and custom inclusive-end ranges', () => {
    expect(buildYmdHierarchyRange(2026)).toEqual({
      start: '2026-01-01',
      endExclusive: '2027-01-01',
      displayRange: '2026-01-01 – 2026-12-31',
    });
    expect(buildYmdHierarchyRange(2026, 12)).toEqual({
      start: '2026-12-01',
      endExclusive: '2027-01-01',
      displayRange: '2026-12-01 – 2026-12-31',
    });
    expect(buildYmdHierarchyRange(2026, 12, 5)).toEqual({
      start: '2026-12-05',
      endExclusive: '2026-12-06',
      displayRange: '2026-12-05',
    });

    expect(buildCustomDateFilters('created_at', '2026-12-01', '2026-12-10')).toEqual([
      { column: 'created_at', operator: '>=', value: '2026-12-01' },
      { column: 'created_at', operator: '<', value: '2026-12-11' },
    ]);
  });

  it('parses active date filters back into hierarchy, custom, and preset states', () => {
    expect(
      parseExistingDateRangeFilters(buildDateRangeFilters('created_at', '2026-01-01', '2027-01-01'), fixedNow)
    ).toEqual({
      mode: 'hierarchy',
      presetId: 'this_year',
      year: 2026,
      month: null,
      day: null,
    });

    expect(
      parseExistingDateRangeFilters(buildDateRangeFilters('created_at', '2026-11-01', '2026-12-01'), fixedNow)
    ).toEqual({
      mode: 'hierarchy',
      presetId: 'last_month',
      year: 2026,
      month: 11,
      day: null,
    });

    expect(
      parseExistingDateRangeFilters(buildDateRangeFilters('created_at', '2026-12-14', '2026-12-21'), fixedNow)
    ).toEqual({
      mode: 'custom',
      presetId: 'last_7d',
      from: '2026-12-14',
      to: '2026-12-20',
    });

    expect(
      parseExistingDateRangeFilters([{ column: 'created_at', operator: '=', value: '2026-12-20' }], fixedNow)
    ).toBeNull();
  });

  it('builds month calendar cells with weekday offset and leap-year handling', () => {
    // Feb 2024 starts on Thursday (weekday 4) and has 29 days
    const feb2024 = getMonthCalendarCells(2024, 2);
    expect(feb2024.slice(0, 4)).toEqual([null, null, null, null]);
    expect(feb2024[4]).toBe(1);
    expect(feb2024[feb2024.length - 1]).toBe(29);
    expect(feb2024.length).toBe(33);

    // Feb 2026 starts on Sunday (weekday 0) and has 28 days
    const feb2026 = getMonthCalendarCells(2026, 2);
    expect(feb2026[0]).toBe(1);
    expect(feb2026[feb2026.length - 1]).toBe(28);
    expect(feb2026.length).toBe(28);
  });

  it('aggregates row counts by year, year-month, and day', () => {
    const counts = extractDateValueCounts([
      { value: '2025-06-15 08:00:00', count: 2 },
      { value: '2025-06-15 14:30:00', count: 3 },
      { value: '2025-06-20', count: 1 },
      { value: '2026-12-01', count: 4 },
      { value: 'not-a-date', count: 9 },
      { value: '2025-01-01', count: 0 },
    ]);

    expect(counts.byYear).toEqual({ 2025: 6, 2026: 4 });
    expect(counts.byYearMonth).toEqual({ '2025-06': 6, '2026-12': 4 });
    expect(counts.byYmd).toEqual({
      '2025-06-15': 5,
      '2025-06-20': 1,
      '2026-12-01': 4,
    });
  });
});
