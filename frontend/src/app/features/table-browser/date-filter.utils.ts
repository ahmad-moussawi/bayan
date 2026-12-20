import { RowFilter } from '../../core/models/database.model';

export type DatePresetId =
  | 'today'
  | 'yesterday'
  | 'last_7d'
  | 'last_30d'
  | 'this_month'
  | 'last_month'
  | 'this_year';

export interface DatePresetDef {
  id: DatePresetId;
  label: string;
}

export interface DateRangeResult {
  start: string;
  endExclusive: string;
  label: string;
  displayRange: string;
}

export interface ParsedDateFilterState {
  mode: 'hierarchy' | 'custom';
  presetId?: DatePresetId;
  year?: number;
  month?: number | null;
  day?: number | null;
  from?: string;
  to?: string;
}

export interface DateValueCounts {
  byYear: Record<number, number>;
  byYearMonth: Record<string, number>;
  byYmd: Record<string, number>;
}

export const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

export const DATE_FILTER_PRESETS: readonly DatePresetDef[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7d', label: 'Last 7d' },
  { id: 'last_30d', label: 'Last 30d' },
  { id: 'this_month', label: 'This month' },
  { id: 'last_month', label: 'Last month' },
  { id: 'this_year', label: 'This year' },
];

export const MONTH_OPTIONS: readonly { value: number; label: string; shortLabel: string }[] = [
  { value: 1, label: 'January', shortLabel: 'Jan' },
  { value: 2, label: 'February', shortLabel: 'Feb' },
  { value: 3, label: 'March', shortLabel: 'Mar' },
  { value: 4, label: 'April', shortLabel: 'Apr' },
  { value: 5, label: 'May', shortLabel: 'May' },
  { value: 6, label: 'June', shortLabel: 'Jun' },
  { value: 7, label: 'July', shortLabel: 'Jul' },
  { value: 8, label: 'August', shortLabel: 'Aug' },
  { value: 9, label: 'September', shortLabel: 'Sep' },
  { value: 10, label: 'October', shortLabel: 'Oct' },
  { value: 11, label: 'November', shortLabel: 'Nov' },
  { value: 12, label: 'December', shortLabel: 'Dec' },
];

export function isDateColumnType(colType: string): boolean {
  return /^(date|datetime|timestamp|timestamptz)\b/i.test((colType || '').trim());
}

export function formatYmd(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseYmd(val: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((val || '').trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) {
    return null;
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return null;
  }
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const parts = parseYmd(ymd);
  if (!parts) {
    return ymd;
  }
  const d = new Date(parts.year, parts.month - 1, parts.day + deltaDays);
  return formatYmd(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function formatDisplayRange(start: string, endExclusive: string): string {
  const endInclusive = addDaysYmd(endExclusive, -1);
  return start === endInclusive ? start : `${start} – ${endInclusive}`;
}

export function computeDatePresetRange(
  preset: DatePresetId,
  now: Date = new Date()
): DateRangeResult {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const today = formatYmd(year, month, day);
  const label = DATE_FILTER_PRESETS.find((p) => p.id === preset)?.label ?? preset;

  let start: string;
  let endExclusive: string;

  switch (preset) {
    case 'today':
      start = today;
      endExclusive = addDaysYmd(today, 1);
      break;
    case 'yesterday':
      start = addDaysYmd(today, -1);
      endExclusive = today;
      break;
    case 'last_7d':
      start = addDaysYmd(today, -6);
      endExclusive = addDaysYmd(today, 1);
      break;
    case 'last_30d':
      start = addDaysYmd(today, -29);
      endExclusive = addDaysYmd(today, 1);
      break;
    case 'this_month': {
      start = formatYmd(year, month, 1);
      const next = new Date(year, month, 1);
      endExclusive = formatYmd(next.getFullYear(), next.getMonth() + 1, 1);
      break;
    }
    case 'last_month': {
      const prev = new Date(year, month - 2, 1);
      start = formatYmd(prev.getFullYear(), prev.getMonth() + 1, 1);
      endExclusive = formatYmd(year, month, 1);
      break;
    }
    case 'this_year':
      start = formatYmd(year, 1, 1);
      endExclusive = formatYmd(year + 1, 1, 1);
      break;
  }

  return {
    start,
    endExclusive,
    label,
    displayRange: formatDisplayRange(start, endExclusive),
  };
}

export function buildDateRangeFilters(
  column: string,
  start?: string,
  endExclusive?: string
): RowFilter[] {
  const filters: RowFilter[] = [];
  if (start && start.trim()) {
    filters.push({ column, operator: '>=', value: start.trim() });
  }
  if (endExclusive && endExclusive.trim()) {
    filters.push({ column, operator: '<', value: endExclusive.trim() });
  }
  return filters;
}

export function buildYmdHierarchyRange(
  year: number,
  month?: number | null,
  day?: number | null
): { start: string; endExclusive: string; displayRange: string } {
  if (month && month >= 1 && month <= 12) {
    if (day && day >= 1 && day <= daysInMonth(year, month)) {
      const start = formatYmd(year, month, day);
      const endExclusive = addDaysYmd(start, 1);
      return { start, endExclusive, displayRange: start };
    }
    const start = formatYmd(year, month, 1);
    const next = new Date(year, month, 1);
    const endExclusive = formatYmd(next.getFullYear(), next.getMonth() + 1, 1);
    return { start, endExclusive, displayRange: formatDisplayRange(start, endExclusive) };
  }
  const start = formatYmd(year, 1, 1);
  const endExclusive = formatYmd(year + 1, 1, 1);
  return { start, endExclusive, displayRange: formatDisplayRange(start, endExclusive) };
}

export function buildCustomDateFilters(
  column: string,
  fromDate?: string,
  toDate?: string
): RowFilter[] {
  const start = fromDate?.trim() || undefined;
  const toTrimmed = toDate?.trim() || undefined;
  const endExclusive = toTrimmed ? addDaysYmd(toTrimmed, 1) : undefined;
  return buildDateRangeFilters(column, start, endExclusive);
}

export function parseExistingDateRangeFilters(
  filters: RowFilter[],
  now: Date = new Date()
): ParsedDateFilterState | null {
  if (filters.length === 0 || filters.length > 2) {
    return null;
  }

  let start: string | undefined;
  let endExclusive: string | undefined;

  for (const f of filters) {
    const op = f.operator.trim().toUpperCase();
    const val = (f.value ?? f.values?.[0] ?? '').trim();
    const parsed = parseYmd(val);
    if (!parsed) {
      return null;
    }
    const ymd = formatYmd(parsed.year, parsed.month, parsed.day);
    if (op === '>=' && start === undefined) {
      start = ymd;
    } else if (op === '<' && endExclusive === undefined) {
      endExclusive = ymd;
    } else if (op === '<=' && endExclusive === undefined) {
      endExclusive = addDaysYmd(ymd, 1);
    } else {
      return null;
    }
  }

  if (!start && !endExclusive) {
    return null;
  }

  let matchedPreset: DatePresetId | undefined;
  if (start && endExclusive) {
    for (const preset of DATE_FILTER_PRESETS) {
      const range = computeDatePresetRange(preset.id, now);
      if (range.start === start && range.endExclusive === endExclusive) {
        matchedPreset = preset.id;
        break;
      }
    }
  }

  // Check if exact Year / Year+Month / Year+Month+Day hierarchy range
  if (start && endExclusive) {
    const sp = parseYmd(start)!;
    const yearRange = buildYmdHierarchyRange(sp.year);
    if (yearRange.start === start && yearRange.endExclusive === endExclusive) {
      return { mode: 'hierarchy', presetId: matchedPreset, year: sp.year, month: null, day: null };
    }
    const monthRange = buildYmdHierarchyRange(sp.year, sp.month);
    if (monthRange.start === start && monthRange.endExclusive === endExclusive) {
      return {
        mode: 'hierarchy',
        presetId: matchedPreset,
        year: sp.year,
        month: sp.month,
        day: null,
      };
    }
    const dayRange = buildYmdHierarchyRange(sp.year, sp.month, sp.day);
    if (dayRange.start === start && dayRange.endExclusive === endExclusive) {
      return {
        mode: 'hierarchy',
        presetId: matchedPreset,
        year: sp.year,
        month: sp.month,
        day: sp.day,
      };
    }
  }

  return {
    mode: 'custom',
    presetId: matchedPreset,
    from: start ?? '',
    to: endExclusive ? addDaysYmd(endExclusive, -1) : '',
  };
}

export function extractAvailableYears(
  values: readonly { value: string }[],
  now: Date = new Date()
): number[] {
  const yearSet = new Set<number>();
  const currentYear = now.getFullYear();
  for (let y = currentYear + 1; y >= currentYear - 10; y--) {
    yearSet.add(y);
  }
  for (const item of values) {
    const parsed = parseYmd(item.value);
    if (parsed) {
      yearSet.add(parsed.year);
    }
  }
  return Array.from(yearSet).sort((a, b) => b - a);
}

export function getMonthCalendarCells(year: number, month: number): (number | null)[] {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const totalDays = daysInMonth(year, month);
  const cells: (number | null)[] = Array(firstWeekday).fill(null);
  for (let d = 1; d <= totalDays; d++) {
    cells.push(d);
  }
  return cells;
}

export function extractDateValueCounts(
  values: readonly { value: string; count: number }[]
): DateValueCounts {
  const byYear: Record<number, number> = {};
  const byYearMonth: Record<string, number> = {};
  const byYmd: Record<string, number> = {};

  for (const item of values) {
    const parsed = parseYmd(item.value);
    if (!parsed) {
      continue;
    }
    const count = item.count > 0 ? item.count : 0;
    if (count === 0) {
      continue;
    }
    const ymKey = `${String(parsed.year).padStart(4, '0')}-${String(parsed.month).padStart(2, '0')}`;
    const ymdKey = formatYmd(parsed.year, parsed.month, parsed.day);
    byYear[parsed.year] = (byYear[parsed.year] ?? 0) + count;
    byYearMonth[ymKey] = (byYearMonth[ymKey] ?? 0) + count;
    byYmd[ymdKey] = (byYmd[ymdKey] ?? 0) + count;
  }

  return { byYear, byYearMonth, byYmd };
}
