import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideLayers, LucidePlus, LucideSearch, LucideX } from '@lucide/angular';
import {
  ColumnInfo,
  DateGroupGranularity,
  GroupAggregate,
  GroupAggregateFn,
  GroupBySpec,
} from '../../core/models/database.model';
import { isDateColumnType } from './date-filter.utils';
import { dedupeGroupBy, isNumericColumnType } from './group-by.utils';

const GRANULARITY_CHOICES: readonly { value: DateGroupGranularity | 'exact'; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
  { value: 'exact', label: 'Exact' },
];

const AGG_FNS: readonly GroupAggregateFn[] = ['SUM', 'AVG', 'MIN', 'MAX', 'COUNT'];

@Component({
  selector: 'app-group-by-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideLayers, LucidePlus, LucideSearch, LucideX],
  template: `
    <div
      role="dialog"
      aria-label="Group rows by column"
      (keydown.escape)="onEscape($event)"
      (click)="$event.stopPropagation()"
      class="flex w-80 flex-col overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
    >
      <!-- Header -->
      <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-2.5 py-2">
        <div class="flex items-center gap-1.5">
          <svg lucideLayers [size]="13" class="text-[var(--accent)]"></svg>
          <span class="text-[11px] font-semibold">Group by</span>
        </div>
        <div class="flex items-center gap-1.5">
          @if (groupBy().length > 0) {
            <button
              type="button"
              data-testid="group-clear-btn"
              (click)="clearAll()"
              class="rounded px-1.5 py-0.5 text-[10px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              Clear
            </button>
          }
          <button
            type="button"
            (click)="closePopover.emit()"
            aria-label="Close group by popover"
            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideX [size]="13"></svg>
          </button>
        </div>
      </div>

      <!-- Active Group Columns -->
      @if (groupBy().length > 0) {
        <div data-testid="group-active-list" class="space-y-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-2">
          <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Active groups ({{ groupBy().length }})
          </div>
          @for (spec of groupBy(); track $index; let i = $index) {
            @let isDate = isDateCol(spec.column);
            <div class="flex flex-col gap-1 rounded border border-[var(--accent)]/35 bg-[var(--bg-panel)] px-2 py-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate font-mono text-[11px] font-semibold">{{ spec.column }}</span>
                <button
                  type="button"
                  [attr.data-testid]="'group-remove-' + i"
                  (click)="removeGroup(i)"
                  [attr.aria-label]="'Remove group ' + spec.column"
                  class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                >
                  <svg lucideX [size]="11"></svg>
                </button>
              </div>
              @if (isDate) {
                <div class="inline-flex self-start rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[10px]">
                  @for (opt of granularityChoices; track opt.value) {
                    @let active = (spec.granularity ?? 'exact') === opt.value;
                    <button
                      type="button"
                      [attr.data-testid]="'group-active-gran-' + i + '-' + opt.value"
                      (click)="setGranularity(i, opt.value)"
                      [class.bg-[var(--bg-panel)]]="active"
                      [class.text-[var(--accent)]]="active"
                      [class.font-semibold]="active"
                      [class.text-[var(--text-muted)]]="!active"
                      class="rounded px-1.5 py-0.5 hover:text-[var(--text-primary)]"
                    >
                      {{ opt.label }}
                    </button>
                  }
                </div>
              }
            </div>
          }
        </div>
      }

      <!-- Search & Add Column Picker -->
      <div class="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
        <svg lucideSearch [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
        <input
          #searchInput
          data-testid="group-col-search"
          [value]="searchText()"
          (input)="searchText.set($any($event.target).value)"
          type="search"
          placeholder="Add column to group by..."
          aria-label="Search column to group by"
          class="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
        />
      </div>

      <div class="max-h-52 overflow-y-auto p-1">
        @for (col of filteredColumns(); track col.name) {
          @let isDate = isDateType(col.type);
          <div class="flex items-center justify-between gap-2 rounded-md px-2 py-1 hover:bg-[var(--bg-elevated)]">
            <button
              type="button"
              [attr.data-testid]="'group-add-col-' + col.name"
              (click)="addGroup(col.name, isDate ? 'day' : undefined)"
              class="flex min-w-0 flex-1 items-baseline gap-1.5 text-left"
            >
              <span class="truncate font-mono text-[11px] font-medium">{{ col.name }}</span>
              <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">{{ col.type }}</span>
            </button>
            @if (isDate) {
              <div class="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  [attr.data-testid]="'group-add-date-' + col.name + '-day'"
                  (click)="addGroup(col.name, 'day')"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15"
                >
                  Day
                </button>
                <button
                  type="button"
                  [attr.data-testid]="'group-add-date-' + col.name + '-month'"
                  (click)="addGroup(col.name, 'month')"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15"
                >
                  Month
                </button>
                <button
                  type="button"
                  [attr.data-testid]="'group-add-date-' + col.name + '-year'"
                  (click)="addGroup(col.name, 'year')"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15"
                >
                  Year
                </button>
              </div>
            }
          </div>
        } @empty {
          <div class="px-2.5 py-3 text-center text-[11px] text-[var(--text-muted)]">
            No matching columns.
          </div>
        }
      </div>

      <!-- Optional Aggregates Section -->
      @if (groupBy().length > 0) {
        <div data-testid="group-aggregates-section" class="space-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 p-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Aggregates
            </span>
            <span class="text-[10px] text-[var(--text-muted)]">COUNT(*) included automatically</span>
          </div>

          @if (aggregates().length > 0) {
            <div class="flex flex-wrap gap-1">
              @for (agg of aggregates(); track $index; let ai = $index) {
                <span class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px]">
                  <span class="font-semibold text-[var(--accent)]">{{ agg.fn }}</span>
                  <span>({{ agg.column }})</span>
                  <button
                    type="button"
                    [attr.data-testid]="'group-agg-remove-' + ai"
                    (click)="removeAggregate(ai)"
                    aria-label="Remove aggregate"
                    class="text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
                  >
                    <svg lucideX [size]="10"></svg>
                  </button>
                </span>
              }
            </div>
          }

          <div class="flex items-center gap-1.5">
            <select
              data-testid="group-agg-fn-select"
              [value]="draftAggFn()"
              (change)="draftAggFn.set($any($event.target).value)"
              aria-label="Aggregate function"
              class="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 font-mono text-[11px] focus:border-[var(--accent)] focus:outline-none"
            >
              @for (fn of aggFns; track fn) {
                <option [value]="fn">{{ fn }}</option>
              }
            </select>
            <select
              data-testid="group-agg-col-select"
              [value]="draftAggCol()"
              (change)="draftAggCol.set($any($event.target).value)"
              aria-label="Aggregate column"
              class="h-7 min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 font-mono text-[11px] focus:border-[var(--accent)] focus:outline-none"
            >
              @for (col of columns(); track col.name) {
                <option [value]="col.name">{{ col.name }}</option>
              }
            </select>
            <button
              type="button"
              data-testid="group-agg-add-btn"
              [disabled]="!draftAggCol()"
              (click)="addAggregate()"
              class="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-[var(--accent)] px-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
            >
              <svg lucidePlus [size]="11"></svg>
              <span>Add</span>
            </button>
          </div>
        </div>
      }
    </div>
  `,
})
export class GroupByPopoverComponent {
  readonly columns = input.required<ColumnInfo[]>();
  readonly groupBy = input<GroupBySpec[]>([]);
  readonly aggregates = input<GroupAggregate[]>([]);

  readonly groupByChange = output<GroupBySpec[]>();
  readonly aggregatesChange = output<GroupAggregate[]>();
  readonly closePopover = output<void>();

  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly granularityChoices = GRANULARITY_CHOICES;
  readonly aggFns = AGG_FNS;

  readonly searchText = signal('');
  readonly draftAggFn = signal<GroupAggregateFn>('SUM');
  readonly draftAggCol = signal('');

  readonly filteredColumns = computed(() => {
    const q = this.searchText().trim().toLowerCase();
    const cols = this.columns();
    if (!q) {
      return cols;
    }
    return cols.filter((c) => c.name.toLowerCase().includes(q));
  });

  constructor() {
    effect(() => {
      const cols = this.columns();
      untracked(() => {
        if (!this.draftAggCol() && cols.length > 0) {
          const numeric = cols.find((c) => isNumericColumnType(c.type));
          this.draftAggCol.set((numeric ?? cols[0]).name);
        }
        setTimeout(() => this.searchInputRef()?.nativeElement.focus(), 0);
      });
    });
  }

  isDateType(colType: string): boolean {
    return isDateColumnType(colType);
  }

  isDateCol(colName: string): boolean {
    const meta = this.columns().find((c) => c.name === colName);
    return meta ? isDateColumnType(meta.type) : false;
  }

  addGroup(column: string, granularity?: DateGroupGranularity): void {
    const curr = this.groupBy();
    // If adding a date column that already exists with a different granularity, update in place.
    if (granularity) {
      const existingIdx = curr.findIndex((g) => g.column === column);
      if (existingIdx >= 0) {
        const next = curr.map((g, idx) =>
          idx === existingIdx ? { column, granularity } : g
        );
        this.groupByChange.emit(dedupeGroupBy(next));
        return;
      }
    }
    const entry: GroupBySpec = granularity ? { column, granularity } : { column };
    this.groupByChange.emit(dedupeGroupBy([...curr, entry]));
  }

  setGranularity(index: number, choice: DateGroupGranularity | 'exact'): void {
    const next = this.groupBy().map((g, idx) => {
      if (idx !== index) {
        return g;
      }
      return choice === 'exact' ? { column: g.column } : { column: g.column, granularity: choice };
    });
    this.groupByChange.emit(dedupeGroupBy(next));
  }

  removeGroup(index: number): void {
    const next = this.groupBy().filter((_, i) => i !== index);
    this.groupByChange.emit(next);
    if (next.length === 0 && this.aggregates().length > 0) {
      this.aggregatesChange.emit([]);
    }
  }

  addAggregate(): void {
    const col = this.draftAggCol();
    const fn = this.draftAggFn();
    if (!col) {
      return;
    }
    const curr = this.aggregates();
    if (curr.some((a) => a.fn === fn && a.column === col)) {
      return;
    }
    this.aggregatesChange.emit([...curr, { fn, column: col }]);
  }

  removeAggregate(index: number): void {
    this.aggregatesChange.emit(this.aggregates().filter((_, i) => i !== index));
  }

  clearAll(): void {
    this.groupByChange.emit([]);
    if (this.aggregates().length > 0) {
      this.aggregatesChange.emit([]);
    }
  }

  onEscape(event: Event): void {
    event.stopPropagation();
    this.closePopover.emit();
  }
}
