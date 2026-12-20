import { DateGroupGranularity, GroupBySpec, RowFilter } from '../../core/models/database.model';
import { buildDateRangeFilters, buildYmdHierarchyRange } from './date-filter.utils';

const AGGREGATE_FN_PATTERN =
  /\b(?:COUNT|SUM|AVG|MIN|MAX|GROUP_CONCAT|STRING_AGG|ARRAY_AGG|JSON_ARRAYAGG|JSON_OBJECTAGG|JSON_GROUP_ARRAY|JSON_GROUP_OBJECT|TOTAL|STDDEV|STDDEV_POP|STDDEV_SAMP|VARIANCE|VAR_POP|VAR_SAMP|BOOL_AND|BOOL_OR|EVERY|BIT_AND|BIT_OR|BIT_XOR)\s*\(/i;

/**
 * Reports whether a raw SQL SELECT clause contains an unquoted SQL aggregate
 * function call (ignoring quoted string literals and quoted identifiers).
 */
export function isAggregateRawSelect(rawSelect: string): boolean {
  const s = (rawSelect || '').trim();
  if (!s) {
    return false;
  }
  let stripped = '';
  for (let i = 0; i < s.length; ) {
    const ch = s[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < s.length) {
        if (s[i] === '\\' && quote !== '`' && i + 1 < s.length) {
          i += 2;
          continue;
        }
        if (s[i] === quote) {
          if (i + 1 < s.length && s[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      stripped += ' ';
      continue;
    }
    stripped += ch;
    i++;
  }
  return AGGREGATE_FN_PATTERN.test(stripped);
}

export function isNumericColumnType(colType: string): boolean {
  return /^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|serial|bigserial|smallserial|money)\b/i.test(
    (colType || '').trim()
  );
}

export function formatGranularityLabel(gran: DateGroupGranularity | undefined): string {
  switch (gran) {
    case 'day':
      return 'Day';
    case 'month':
      return 'Month';
    case 'year':
      return 'Year';
    default:
      return 'Exact';
  }
}

export function formatGroupByLabel(spec: GroupBySpec): string {
  if (!spec.granularity) {
    return spec.column;
  }
  return `${spec.column} (${formatGranularityLabel(spec.granularity)})`;
}

export function dedupeGroupBy(specs: readonly GroupBySpec[]): GroupBySpec[] {
  const seen = new Set<string>();
  const out: GroupBySpec[] = [];
  for (const s of specs) {
    const gran = s.granularity;
    const key = `${s.column}\0${gran ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(gran ? { column: s.column, granularity: gran } : { column: s.column });
  }
  return out;
}

export function buildGroupDrillDownFilters(
  specs: readonly GroupBySpec[],
  row: readonly unknown[]
): RowFilter[] {
  const filters: RowFilter[] = [];
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    const val = row[i];
    if (val === null || val === undefined) {
      filters.push({ column: spec.column, operator: 'IS NULL' });
      continue;
    }

    const strVal = typeof val === 'string' ? val : String(val);
    if (!spec.granularity) {
      filters.push({
        column: spec.column,
        operator: '=',
        value: strVal,
        values: [strVal],
        combiner: 'OR',
      });
      continue;
    }

    const trimmed = strVal.trim();
    if (spec.granularity === 'year') {
      const m = /^(\d{4})$/.exec(trimmed);
      if (m) {
        const range = buildYmdHierarchyRange(Number(m[1]));
        filters.push(...buildDateRangeFilters(spec.column, range.start, range.endExclusive));
        continue;
      }
    } else if (spec.granularity === 'month') {
      const m = /^(\d{4})-(\d{2})$/.exec(trimmed);
      if (m) {
        const range = buildYmdHierarchyRange(Number(m[1]), Number(m[2]));
        filters.push(...buildDateRangeFilters(spec.column, range.start, range.endExclusive));
        continue;
      }
    } else if (spec.granularity === 'day') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
      if (m) {
        const range = buildYmdHierarchyRange(Number(m[1]), Number(m[2]), Number(m[3]));
        filters.push(...buildDateRangeFilters(spec.column, range.start, range.endExclusive));
        continue;
      }
    }

    filters.push({
      column: spec.column,
      operator: '=',
      value: strVal,
      values: [strVal],
      combiner: 'OR',
    });
  }
  return filters;
}
