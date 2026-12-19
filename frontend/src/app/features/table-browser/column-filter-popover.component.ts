import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideLink2, LucideLoaderCircle, LucideSearch, LucideX } from '@lucide/angular';
import {
  ColumnValueOption,
  ColumnValuesResult,
  RowFilter,
} from '../../core/models/database.model';
import { extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';

@Component({
  selector: 'app-column-filter-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideSearch, LucideX, LucideLink2, LucideLoaderCircle],
  template: `
    <div
      role="dialog"
      [attr.aria-label]="'Filter column ' + column()"
      (keydown.escape)="onEscape($event)"
      (click)="$event.stopPropagation()"
      class="flex w-76 flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-2xl"
    >
      <!-- Header -->
      <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-2.5 py-2">
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="truncate font-mono text-[11px] font-semibold">{{ column() }}</span>
          @if (columnType()) {
            <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">{{ columnType() }}</span>
          }
        </div>
        <button
          type="button"
          (click)="closePopover.emit()"
          aria-label="Close column filter"
          class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <svg lucideX [size]="13"></svg>
        </button>
      </div>

      <!-- Related FK Column Picker -->
      @if (result()?.related; as rel) {
        <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--accent)]/6 px-2.5 py-1.5 text-[11px]">
          <span class="inline-flex min-w-0 items-center gap-1 text-[var(--text-muted)]">
            <svg lucideLink2 [size]="12" class="shrink-0 text-[var(--accent)]"></svg>
            <span class="truncate font-mono">→ {{ rel.table }}</span>
          </span>
          <label class="flex shrink-0 items-center gap-1">
            <span class="sr-only">Related display column</span>
            <select
              data-testid="fk-display-column-select"
              [ngModel]="activeDisplayColumn()"
              (ngModelChange)="onDisplayColumnChange($event)"
              name="fkDisplayColumn"
              class="h-6 max-w-32 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              @for (col of rel.columns; track col) {
                <option [value]="col">{{ col }}</option>
              }
            </select>
          </label>
        </div>
      }

      <!-- Incompatible active filter notice -->
      @if (existingFilterNotice(); as notice) {
        <div class="border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          {{ notice }}
        </div>
      }

      <!-- Search -->
      <div class="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
        <svg lucideSearch [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
        <input
          #searchInput
          data-testid="col-filter-search"
          [ngModel]="searchText()"
          (ngModelChange)="onSearchChange($event)"
          name="colFilterSearch"
          type="search"
          [placeholder]="searchPlaceholder()"
          [attr.aria-label]="'Search values for ' + column()"
          class="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
        />
        @if (loading()) {
          <svg lucideLoaderCircle [size]="13" class="shrink-0 animate-spin text-[var(--accent)]"></svg>
        }
      </div>

      <!-- Select All / Clear Row -->
      <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px]">
        <label class="inline-flex cursor-pointer items-center gap-1.5 select-none">
          <input
            type="checkbox"
            data-testid="col-filter-select-all"
            [checked]="allVisibleChecked()"
            [indeterminate]="someVisibleChecked()"
            (change)="toggleSelectAll($any($event.target).checked)"
            class="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          <span class="font-medium">Select all</span>
        </label>
        <div class="flex items-center gap-2">
          @if (!allSelectedMode()) {
            <span class="text-[10px] text-[var(--text-muted)] tabular-nums">
              {{ selectedCount() }} selected
            </span>
          }
          <button
            type="button"
            data-testid="col-filter-uncheck-all"
            (click)="uncheckAll()"
            class="font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Clear
          </button>
        </div>
      </div>

      <!-- Value List -->
      @if (error(); as err) {
        <div class="px-3 py-4 text-center text-[11px] text-red-600 dark:text-red-400">
          {{ err }}
        </div>
      } @else {
        <div class="max-h-60 overflow-y-auto p-1" role="group" [attr.aria-label]="'Values for ' + column()">
          @if (showNullRow()) {
            <div class="group flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-[var(--bg-elevated)]">
              <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  data-testid="col-filter-null-checkbox"
                  [checked]="isNullChecked()"
                  (change)="toggleNull($any($event.target).checked)"
                  class="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <span class="truncate text-[11px] italic text-[var(--text-muted)]">(NULL)</span>
              </label>
              <button
                type="button"
                data-testid="col-filter-only-btn"
                (click)="selectOnlyNull($event)"
                class="hidden rounded px-1 py-0 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15 group-hover:inline-flex"
              >
                Only
              </button>
              <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                {{ result()?.nullCount ?? 0 }}
              </span>
            </div>
          }

          @for (opt of displayOptions(); track opt.value) {
            @let checked = isValueChecked(opt.value);
            <div class="group flex items-center gap-1.5 rounded px-1.5 py-1 hover:bg-[var(--bg-elevated)]">
              <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  [attr.data-testid]="'col-filter-opt-' + opt.value"
                  [checked]="checked"
                  (change)="toggleValue(opt.value, $any($event.target).checked)"
                  class="h-3.5 w-3.5 shrink-0 accent-[var(--accent)]"
                />
                <span class="flex min-w-0 flex-1 items-baseline gap-1.5">
                  <span class="shrink-0 font-mono text-[11px]">{{ formatDisplayValue(opt.value) }}</span>
                  @if (opt.label !== undefined && opt.label !== '') {
                    <span class="truncate text-[11px] text-[var(--text-muted)]" [title]="opt.label">
                      {{ opt.label }}
                    </span>
                  }
                </span>
              </label>
              <button
                type="button"
                data-testid="col-filter-only-btn"
                (click)="selectOnlyValue($event, opt.value)"
                class="hidden rounded px-1 py-0 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15 group-hover:inline-flex"
              >
                Only
              </button>
              @if (opt.count > 0) {
                <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                  {{ opt.count }}
                </span>
              }
            </div>
          } @empty {
            @if (!loading() && !showNullRow()) {
              <div class="px-2.5 py-4 text-center text-[11px] text-[var(--text-muted)]">
                No matching values.
              </div>
            }
          }

          @if (loading() && !result()) {
            <div class="px-2.5 py-4 text-center text-[11px] text-[var(--text-muted)]">
              Loading values...
            </div>
          }
        </div>
      }

      @if (result()?.hasMore) {
        <div class="border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-2.5 py-1 text-[10px] text-[var(--text-muted)]">
          Showing first {{ result()?.values?.length ?? 0 }} values — type to search
        </div>
      }

      <!-- Footer Actions -->
      <div class="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-2.5 py-2">
        <div>
          @if (existingFilter()) {
            <button
              type="button"
              data-testid="col-filter-clear-filter"
              (click)="clearColumnFilter()"
              class="rounded px-1.5 py-1 text-[11px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              Clear filter
            </button>
          }
        </div>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            (click)="closePopover.emit()"
            class="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-90"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="col-filter-apply"
            [disabled]="!canApply()"
            (click)="apply()"
            class="h-7 rounded bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  `,
})
export class ColumnFilterPopoverComponent {
  private readonly api = inject(DbApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly database = input.required<string>();
  readonly schemaName = input<string>('');
  readonly table = input.required<string>();
  readonly column = input.required<string>();
  readonly columnType = input<string>('');
  readonly activeFilters = input<RowFilter[]>([]);
  readonly rawWhere = input<string>('');
  readonly preferredDisplayColumn = input<string>('');
  readonly knownLabels = input<Record<string, string>>({});

  readonly applyFilter = output<RowFilter | null>();
  readonly displayColumnChange = output<string>();
  readonly labelsResolved = output<Record<string, string>>();
  readonly closePopover = output<void>();

  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly result = signal<ColumnValuesResult | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly searchText = signal('');
  readonly activeDisplayColumn = signal('');
  private readonly labelCache = signal<Record<string, string>>({});

  readonly allSelectedMode = signal(true);
  readonly selectedValues = signal<Set<string>>(new Set());
  readonly includeNull = signal(false);

  private requestSeq = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  readonly existingFilter = computed<RowFilter | null>(() => {
    const col = this.column();
    return this.activeFilters().find((f) => f.column === col) ?? null;
  });

  readonly existingFilterNotice = computed<string | null>(() => {
    const f = this.existingFilter();
    if (!f) {
      return null;
    }
    const op = f.operator.trim().toUpperCase();
    if (op === 'IS NULL') {
      return null;
    }
    if ((op === '=' || op === '') && (f.combiner ?? 'OR').toUpperCase() !== 'AND') {
      return null;
    }
    return `Active filter (${op}) will be replaced on Apply.`;
  });

  readonly searchPlaceholder = computed(() => {
    const rel = this.result()?.related;
    if (rel) {
      return `Search ${this.column()} or ${rel.table}.${rel.displayColumn}...`;
    }
    return 'Search values...';
  });

  readonly showNullRow = computed(() => {
    const nullCount = this.result()?.nullCount ?? 0;
    const hasNull = nullCount > 0 || this.includeNull();
    if (!hasNull) {
      return false;
    }
    const q = this.searchText().trim().toLowerCase();
    if (!q) {
      return true;
    }
    return 'null'.includes(q) || '(null)'.includes(q) || 'blank'.includes(q);
  });

  readonly displayOptions = computed<ColumnValueOption[]>(() => {
    const loaded = this.result()?.values ?? [];
    if (this.allSelectedMode()) {
      return loaded;
    }
    const selected = this.selectedValues();
    if (selected.size === 0) {
      return loaded;
    }
    const loadedSet = new Set(loaded.map((o) => o.value));
    const pinned: ColumnValueOption[] = [];
    const q = this.searchText().trim().toLowerCase();
    const cached = this.labelCache();
    const known = this.knownLabels();
    for (const val of selected) {
      if (loadedSet.has(val)) {
        continue;
      }
      const label = cached[val] ?? known[val];
      if (
        q &&
        !val.toLowerCase().includes(q) &&
        !(label && label.toLowerCase().includes(q))
      ) {
        continue;
      }
      pinned.push({ value: val, ...(label !== undefined ? { label } : {}), count: 0 });
    }
    return [...pinned, ...loaded];
  });

  readonly selectedCount = computed(() => {
    return this.selectedValues().size + (this.includeNull() ? 1 : 0);
  });

  readonly allVisibleChecked = computed(() => {
    if (this.allSelectedMode()) {
      return true;
    }
    const opts = this.displayOptions();
    const showNull = this.showNullRow();
    if (opts.length === 0 && !showNull) {
      return false;
    }
    const selected = this.selectedValues();
    const allOptsChecked = opts.every((o) => selected.has(o.value));
    return allOptsChecked && (!showNull || this.includeNull());
  });

  readonly someVisibleChecked = computed(() => {
    if (this.allSelectedMode() || this.allVisibleChecked()) {
      return false;
    }
    const opts = this.displayOptions();
    const selected = this.selectedValues();
    const anyOptChecked = opts.some((o) => selected.has(o.value));
    return anyOptChecked || (this.showNullRow() && this.includeNull());
  });

  readonly canApply = computed(() => {
    if (this.allSelectedMode()) {
      if (this.searchText().trim() !== '') {
        return (this.result()?.values.length ?? 0) > 0 || this.showNullRow();
      }
      return true;
    }
    return this.selectedValues().size > 0 || this.includeNull();
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      if (this.searchTimer) {
        clearTimeout(this.searchTimer);
      }
    });

    effect(() => {
      const col = this.column();
      const db = this.database();
      const tbl = this.table();
      const _sch = this.schemaName();
      untracked(() => {
        const prefDisp = this.preferredDisplayColumn();
        this.initFromExistingFilter();
        this.searchText.set('');
        this.activeDisplayColumn.set(prefDisp);
        this.labelCache.set({});
        this.result.set(null);
        this.error.set(null);
        void this.fetchValues(db, tbl, col, '', prefDisp);
        setTimeout(() => this.searchInputRef()?.nativeElement.focus(), 0);
      });
    });
  }

  private initFromExistingFilter(): void {
    const f = this.existingFilter();
    if (!f) {
      this.allSelectedMode.set(true);
      this.selectedValues.set(new Set());
      this.includeNull.set(false);
      return;
    }
    const op = f.operator.trim().toUpperCase();
    if (op === 'IS NULL') {
      this.allSelectedMode.set(false);
      this.selectedValues.set(new Set());
      this.includeNull.set(true);
      return;
    }
    if ((op === '=' || op === '') && (f.combiner ?? 'OR').toUpperCase() !== 'AND') {
      const vals =
        f.values && f.values.length > 0
          ? f.values
          : f.value !== undefined && !(f.includeNull && f.value === '')
            ? [f.value]
            : [];
      this.allSelectedMode.set(false);
      this.selectedValues.set(new Set(vals));
      this.includeNull.set(!!f.includeNull);
      return;
    }
    // Incompatible operator — start in all-selected mode until user picks values.
    this.allSelectedMode.set(true);
    this.selectedValues.set(new Set());
    this.includeNull.set(false);
  }

  private async fetchValues(
    database: string,
    table: string,
    column: string,
    search: string,
    displayColumn: string
  ): Promise<void> {
    const seq = ++this.requestSeq;
    this.loading.set(true);
    this.error.set(null);
    try {
      const sch = this.schemaName() || undefined;
      const res = await this.api.queryColumnValues(database, table, column, {
        ...(sch ? { schema: sch } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
        limit: 100,
        filters: this.activeFilters(),
        ...(this.rawWhere().trim() ? { rawWhere: this.rawWhere().trim() } : {}),
        ...(displayColumn ? { displayColumn } : {}),
      });
      if (this.destroyed || seq !== this.requestSeq) {
        return;
      }
      this.result.set(res);
      if (res.related) {
        this.activeDisplayColumn.set(res.related.displayColumn);
        const labelMap: Record<string, string> = {};
        for (const opt of res.values) {
          if (opt.label !== undefined && opt.label !== '') {
            labelMap[opt.value] = opt.label;
          }
        }
        if (Object.keys(labelMap).length > 0) {
          this.labelCache.update((curr) => ({ ...curr, ...labelMap }));
          this.labelsResolved.emit(labelMap);
        }
      }
    } catch (err: unknown) {
      if (this.destroyed || seq !== this.requestSeq) {
        return;
      }
      this.error.set(extractApiError(err, 'Failed to load column values'));
    } finally {
      if (!this.destroyed && seq === this.requestSeq) {
        this.loading.set(false);
      }
    }
  }

  onSearchChange(val: string): void {
    this.searchText.set(val);
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => {
      void this.fetchValues(
        this.database(),
        this.table(),
        this.column(),
        val,
        this.activeDisplayColumn()
      );
    }, 180);
  }

  onDisplayColumnChange(col: string): void {
    this.activeDisplayColumn.set(col);
    this.labelCache.set({});
    this.displayColumnChange.emit(col);
    void this.fetchValues(
      this.database(),
      this.table(),
      this.column(),
      this.searchText(),
      col
    );
  }

  formatDisplayValue(val: string): string {
    return val === '' ? '""' : val;
  }

  isValueChecked(val: string): boolean {
    return this.allSelectedMode() || this.selectedValues().has(val);
  }

  isNullChecked(): boolean {
    return this.allSelectedMode() || this.includeNull();
  }

  private materializeAllSelected(): void {
    if (!this.allSelectedMode()) {
      return;
    }
    const opts = this.result()?.values ?? [];
    this.selectedValues.set(new Set(opts.map((o) => o.value)));
    if (this.searchText().trim() !== '') {
      this.includeNull.set(this.showNullRow());
    } else {
      this.includeNull.set((this.result()?.nullCount ?? 0) > 0);
    }
    this.allSelectedMode.set(false);
  }

  toggleValue(val: string, checked: boolean): void {
    this.materializeAllSelected();
    this.selectedValues.update((curr) => {
      const next = new Set(curr);
      if (checked) {
        next.add(val);
      } else {
        next.delete(val);
      }
      return next;
    });
  }

  toggleNull(checked: boolean): void {
    this.materializeAllSelected();
    this.includeNull.set(checked);
  }

  toggleSelectAll(checked: boolean): void {
    const opts = this.displayOptions();
    const showNull = this.showNullRow();
    if (checked) {
      if (!this.searchText().trim() && !this.result()?.hasMore) {
        this.allSelectedMode.set(true);
        this.selectedValues.set(new Set());
        this.includeNull.set(false);
        return;
      }
      this.materializeAllSelected();
      this.selectedValues.update((curr) => {
        const next = new Set(curr);
        for (const o of opts) {
          next.add(o.value);
        }
        return next;
      });
      if (showNull) {
        this.includeNull.set(true);
      }
      return;
    }

    // Uncheck visible items.
    if (this.allSelectedMode()) {
      this.allSelectedMode.set(false);
      this.selectedValues.set(new Set());
      this.includeNull.set(false);
      return;
    }
    this.selectedValues.update((curr) => {
      const next = new Set(curr);
      for (const o of opts) {
        next.delete(o.value);
      }
      return next;
    });
    if (showNull) {
      this.includeNull.set(false);
    }
  }

  uncheckAll(): void {
    this.allSelectedMode.set(false);
    this.selectedValues.set(new Set());
    this.includeNull.set(false);
  }

  selectOnlyValue(event: MouseEvent, val: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.allSelectedMode.set(false);
    this.selectedValues.set(new Set([val]));
    this.includeNull.set(false);
  }

  selectOnlyNull(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.allSelectedMode.set(false);
    this.selectedValues.set(new Set());
    this.includeNull.set(true);
  }

  clearColumnFilter(): void {
    this.applyFilter.emit(null);
  }

  apply(): void {
    if (!this.canApply()) {
      return;
    }
    if (this.allSelectedMode()) {
      if (this.searchText().trim() === '') {
        this.applyFilter.emit(null);
        return;
      }
      const matchedVals = (this.result()?.values ?? []).map((o) => o.value);
      const matchedNull = this.showNullRow();
      if (matchedVals.length === 0 && !matchedNull) {
        return;
      }
      if (matchedVals.length === 0 && matchedNull) {
        this.applyFilter.emit({
          column: this.column(),
          operator: 'IS NULL',
        });
        return;
      }
      this.applyFilter.emit({
        column: this.column(),
        operator: '=',
        value: matchedVals[0],
        values: matchedVals,
        combiner: 'OR',
        ...(matchedNull ? { includeNull: true } : {}),
      });
      return;
    }
    const res = this.result();
    const vals = Array.from(this.selectedValues());
    const incNull = this.includeNull();

    // If not truncated and all options (+ null when present) are selected, clear redundant filter.
    if (res && !res.hasMore && !this.searchText().trim()) {
      const allOptsChecked = res.values.every((o) => this.selectedValues().has(o.value));
      const nullCovered = res.nullCount === 0 || incNull;
      if (allOptsChecked && nullCovered) {
        this.applyFilter.emit(null);
        return;
      }
    }

    if (vals.length === 0 && incNull) {
      this.applyFilter.emit({
        column: this.column(),
        operator: 'IS NULL',
      });
      return;
    }

    this.applyFilter.emit({
      column: this.column(),
      operator: '=',
      value: vals[0],
      values: vals,
      combiner: 'OR',
      ...(incNull ? { includeNull: true } : {}),
    });
  }

  onEscape(event: Event): void {
    event.stopPropagation();
    this.closePopover.emit();
  }
}
