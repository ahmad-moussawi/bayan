import { Injectable, signal } from '@angular/core';
import { SavedTableFilter, SavedTableFilterState } from '../models/database.model';

export const SAVED_TABLE_FILTERS_KEY = 'bayan_saved_table_filters';

export function tableFilterKey(database: string, table: string, schema?: string): string {
  return `${database}::${schema ?? ''}::${table}`;
}

export function cloneFilterState(state: SavedTableFilterState): SavedTableFilterState {
  return {
    filters: (state.filters ?? []).map((f) => ({
      ...f,
      ...(f.values ? { values: [...f.values] } : {}),
    })),
    rawSelect: state.rawSelect?.trim() || '',
    rawWhere: state.rawWhere?.trim() || '',
    groupBy: (state.groupBy ?? []).map((g) => ({
      column: g.column,
      ...(g.granularity ? { granularity: g.granularity } : {}),
    })),
    aggregates: (state.aggregates ?? []).map((a) => ({ fn: a.fn, column: a.column })),
    sortColumn: state.sortColumn || '',
    sortDir: state.sortDir || '',
    pageSize: state.pageSize,
    viewMode: state.viewMode ?? 'grid',
    fkDisplayColumns: state.fkDisplayColumns ? { ...state.fkDisplayColumns } : {},
  };
}

export function hasActiveFilterState(state: SavedTableFilterState): boolean {
  return (
    (state.filters?.length ?? 0) > 0 ||
    (state.rawSelect?.trim().length ?? 0) > 0 ||
    (state.rawWhere?.trim().length ?? 0) > 0 ||
    (state.groupBy?.length ?? 0) > 0 ||
    (state.sortColumn?.trim().length ?? 0) > 0 ||
    state.viewMode === 'json' ||
    Object.keys(state.fkDisplayColumns ?? {}).length > 0
  );
}

export function summarizeFilterState(state: SavedTableFilterState): string {
  const parts: string[] = [];
  const fCount = state.filters?.length ?? 0;
  if (fCount > 0) {
    parts.push(`${fCount} ${fCount === 1 ? 'filter' : 'filters'}`);
  }
  if (state.groupBy && state.groupBy.length > 0) {
    const groupDesc = state.groupBy
      .map((g) => (g.granularity ? `${g.column} (${g.granularity})` : g.column))
      .join(', ');
    parts.push(`group: ${groupDesc}`);
  }
  if (state.rawSelect?.trim()) {
    parts.push('SELECT');
  }
  if (state.rawWhere?.trim()) {
    parts.push('WHERE');
  }
  if (state.sortColumn?.trim()) {
    const dir = state.sortDir ? ` ${state.sortDir}` : '';
    parts.push(`sort: ${state.sortColumn.trim()}${dir}`);
  }
  if (state.viewMode === 'json') {
    parts.push('JSON');
  }
  if (Object.keys(state.fkDisplayColumns ?? {}).length > 0) {
    parts.push('FK labels');
  }
  return parts.length > 0 ? parts.join(' · ') : 'Default view';
}

const MAX_SUGGESTED_NAME_LENGTH = 48;

export function suggestFilterName(
  table: string,
  state: SavedTableFilterState,
  existingNames: readonly string[] = []
): string {
  const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
  const truncate = (s: string) =>
    s.length > MAX_SUGGESTED_NAME_LENGTH ? `${s.slice(0, MAX_SUGGESTED_NAME_LENGTH - 1).trimEnd()}…` : s;

  let base = '';
  const filters = state.filters ?? [];
  if (state.groupBy && state.groupBy.length > 0) {
    const first = state.groupBy[0];
    const head = first.granularity ? `${first.column} (${first.granularity})` : first.column;
    base =
      state.groupBy.length > 1
        ? `Grouped by ${head} +${state.groupBy.length - 1}`
        : `Grouped by ${head}`;
  } else if (filters.length > 0) {
    const f = filters[0];
    const op = (f.operator || '=').trim().toUpperCase();
    let head = '';
    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      head = `${f.column} ${op.toLowerCase()}`;
    } else {
      const vals =
        f.values && f.values.length > 0
          ? f.values
          : f.value !== undefined && !(f.includeNull && f.value === '')
            ? [f.value]
            : [];
      const tokens = f.includeNull ? [...vals, '(NULL)'] : vals;
      if (tokens.length === 1) {
        head = `${f.column} ${op === '=' ? '=' : op.toLowerCase()} ${tokens[0]}`;
      } else if (tokens.length > 1) {
        head = `${f.column} (${tokens[0]}, +${tokens.length - 1})`;
      } else {
        head = `${f.column} filter`;
      }
    }
    base = filters.length > 1 ? `${head} +${filters.length - 1}` : head;
  } else if (state.rawWhere?.trim()) {
    const stripped = collapse(state.rawWhere).replace(/^where\s+/i, '');
    base = stripped || `${table} WHERE`;
  } else if (state.rawSelect?.trim()) {
    const stripped = collapse(state.rawSelect).replace(/^select\s+/i, '');
    base = stripped ? `SELECT ${stripped}` : `${table} SELECT`;
  } else if (state.sortColumn?.trim()) {
    const dir = state.sortDir ? ` ${state.sortDir}` : '';
    base = `Sorted by ${state.sortColumn.trim()}${dir}`;
  } else if (state.viewMode === 'json') {
    base = `${table} (JSON)`;
  } else {
    base = `${table} view`;
  }

  base = truncate(collapse(base));

  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  let suffix = 2;
  let candidate = `${base} (${suffix})`;
  while (taken.has(candidate.toLowerCase())) {
    suffix++;
    candidate = `${base} (${suffix})`;
  }
  return candidate;
}

interface LiveFilterEntry {
  ownerId: string;
  state: SavedTableFilterState;
}

@Injectable({ providedIn: 'root' })
export class SavedTableFilterService {
  readonly savedFilters = signal<SavedTableFilter[]>(
    this.readStorage<SavedTableFilter[]>(SAVED_TABLE_FILTERS_KEY, [])
  );
  readonly liveStates = signal<Record<string, LiveFilterEntry>>({});
  readonly openSavePopoverRequest = signal<{ tabId: string; seq: number } | null>(null);

  private nextSavePopoverSeq = 1;

  forTable(database: string, table: string, schema?: string): SavedTableFilter[] {
    const targetKey = tableFilterKey(database, table, schema);
    return this.savedFilters()
      .filter((item) => tableFilterKey(item.database, item.table, item.schema) === targetKey)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getById(id: string): SavedTableFilter | undefined {
    return this.savedFilters().find((item) => item.id === id);
  }

  suggestName(
    database: string,
    table: string,
    state: SavedTableFilterState,
    schema?: string
  ): string {
    const existingNames = this.forTable(database, table, schema).map((f) => f.name);
    return suggestFilterName(table, state, existingNames);
  }

  save(params: {
    name: string;
    database: string;
    schema?: string;
    table: string;
    state: SavedTableFilterState;
    overwriteId?: string;
  }): SavedTableFilter {
    const trimmedName = params.name.trim();
    const now = new Date().toISOString();
    const snapshot = cloneFilterState(params.state);

    if (params.overwriteId) {
      const existing = this.getById(params.overwriteId);
      if (existing) {
        const updated: SavedTableFilter = {
          ...existing,
          ...snapshot,
          name: trimmedName || existing.name,
          updatedAt: now,
        };
        this.savedFilters.update((list) => {
          const next = list.map((item) => (item.id === updated.id ? updated : item));
          this.writeStorage(next);
          return next;
        });
        return updated;
      }
    }

    const created: SavedTableFilter = {
      ...snapshot,
      id: `tf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName || 'Saved Filter',
      database: params.database,
      schema: params.schema || undefined,
      table: params.table,
      createdAt: now,
      updatedAt: now,
    };
    this.savedFilters.update((list) => {
      const next = [created, ...list];
      this.writeStorage(next);
      return next;
    });
    return created;
  }

  delete(id: string): void {
    this.savedFilters.update((list) => {
      const next = list.filter((item) => item.id !== id);
      this.writeStorage(next);
      return next;
    });
  }

  setLiveState(
    ownerId: string,
    database: string,
    table: string,
    schema: string | undefined,
    state: SavedTableFilterState
  ): void {
    const key = tableFilterKey(database, table, schema);
    const snapshot = cloneFilterState(state);
    this.liveStates.update((map) => ({
      ...map,
      [key]: { ownerId, state: snapshot },
    }));
  }

  clearLiveState(ownerId: string, database: string, table: string, schema?: string): void {
    const key = tableFilterKey(database, table, schema);
    this.liveStates.update((map) => {
      const current = map[key];
      if (!current || current.ownerId !== ownerId) {
        return map;
      }
      const next = { ...map };
      delete next[key];
      return next;
    });
  }

  getLiveState(database: string, table: string, schema?: string): SavedTableFilterState | undefined {
    const key = tableFilterKey(database, table, schema);
    const entry = this.liveStates()[key];
    return entry ? cloneFilterState(entry.state) : undefined;
  }

  requestOpenSavePopover(tabId: string): void {
    this.openSavePopoverRequest.set({ tabId, seq: this.nextSavePopoverSeq++ });
  }

  private readStorage<T>(key: string, fallback: T): T {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (!raw) {
        return fallback;
      }
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeStorage(value: SavedTableFilter[]): void {
    try {
      globalThis.localStorage?.setItem(SAVED_TABLE_FILTERS_KEY, JSON.stringify(value));
    } catch {
      // Ignore storage quota or disabled storage errors
    }
  }
}
