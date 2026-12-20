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
import {
  LucideCalendar,
  LucideCheck,
  LucideChevronLeft,
  LucideChevronRight,
  LucideLink2,
  LucideLoaderCircle,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  ColumnValueOption,
  ColumnValuesResult,
  RowFilter,
} from '../../core/models/database.model';
import { extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  DATE_FILTER_PRESETS,
  DatePresetId,
  MONTH_OPTIONS,
  WEEKDAY_LABELS,
  buildCustomDateFilters,
  buildDateRangeFilters,
  buildYmdHierarchyRange,
  computeDatePresetRange,
  extractAvailableYears,
  extractDateValueCounts,
  formatYmd,
  getMonthCalendarCells,
  isDateColumnType,
  parseExistingDateRangeFilters,
} from './date-filter.utils';

@Component({
  selector: 'app-column-filter-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    LucideCalendar,
    LucideCheck,
    LucideChevronLeft,
    LucideChevronRight,
    LucideSearch,
    LucideX,
    LucideLink2,
    LucideLoaderCircle,
  ],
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

      <!-- Date Presets & Mode Switcher (date / datetime / timestamp columns only) -->
      @if (isDateColumn()) {
        <div
          data-testid="date-filter-presets"
          class="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-2.5 py-2"
        >
          <div class="mb-1.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <svg lucideCalendar [size]="11" class="text-[var(--accent)]"></svg>
            <span>Quick presets</span>
          </div>
          <div class="flex flex-wrap gap-1">
            @for (preset of datePresets; track preset.id) {
              @let active = activePresetId() === preset.id;
              <button
                type="button"
                [attr.data-testid]="'date-preset-' + preset.id"
                [title]="presetTooltip(preset.id)"
                (click)="applyDatePreset(preset.id)"
                [class.border-[var(--accent)]]="active"
                [class.bg-[var(--accent)]/15]="active"
                [class.text-[var(--accent)]]="active"
                [class.font-semibold]="active"
                [class.border-[var(--border-subtle)]]="!active"
                [class.bg-[var(--bg-panel)]]="!active"
                [class.text-[var(--text-primary)]]="!active"
                class="rounded border px-1.5 py-0.5 text-[10px] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)]"
              >
                {{ preset.label }}
              </button>
            }
          </div>
        </div>

        <div
          data-testid="date-filter-mode-tabs"
          class="border-b border-[var(--border-subtle)] px-2.5 py-1.5"
        >
          <div class="grid grid-cols-2 gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
            <button
              type="button"
              data-testid="date-tab-values"
              (click)="dateTab.set('values')"
              [attr.aria-pressed]="dateTab() === 'values'"
              [class.bg-[var(--bg-panel)]]="dateTab() === 'values'"
              [class.text-[var(--text-primary)]]="dateTab() === 'values'"
              [class.font-semibold]="dateTab() === 'values'"
              [class.shadow-[var(--shadow-xs)]]="dateTab() === 'values'"
              [class.text-[var(--text-muted)]]="dateTab() !== 'values'"
              class="rounded py-0.5 hover:text-[var(--text-primary)]"
            >
              Values
            </button>
            <button
              type="button"
              data-testid="date-tab-date"
              (click)="dateTab.set('date')"
              [attr.aria-pressed]="dateTab() === 'date'"
              [class.bg-[var(--bg-panel)]]="dateTab() === 'date'"
              [class.text-[var(--accent)]]="dateTab() === 'date'"
              [class.font-semibold]="dateTab() === 'date'"
              [class.shadow-[var(--shadow-xs)]]="dateTab() === 'date'"
              [class.text-[var(--text-muted)]]="dateTab() !== 'date'"
              class="rounded py-0.5 hover:text-[var(--text-primary)]"
            >
              By Date
            </button>
          </div>
        </div>
      }

      <!-- Incompatible active filter notice -->
      @if (existingFilterNotice(); as notice) {
        <div class="border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          {{ notice }}
        </div>
      }

      @if (isDateColumn() && dateTab() === 'date') {
        <!-- Year / Month / Day & Custom Range Pane -->
        <div data-testid="date-filter-pane" class="space-y-2.5 p-2.5 text-[11px]">
          <div class="flex items-center gap-1 text-[10px]">
            <button
              type="button"
              data-testid="date-submode-hierarchy"
              (click)="dateSubMode.set('hierarchy')"
              [class.border-[var(--accent)]]="dateSubMode() === 'hierarchy'"
              [class.bg-[var(--accent)]/10]="dateSubMode() === 'hierarchy'"
              [class.text-[var(--accent)]]="dateSubMode() === 'hierarchy'"
              [class.font-semibold]="dateSubMode() === 'hierarchy'"
              [class.border-[var(--border-subtle)]]="dateSubMode() !== 'hierarchy'"
              [class.text-[var(--text-muted)]]="dateSubMode() !== 'hierarchy'"
              class="rounded border px-2 py-0.5 hover:text-[var(--text-primary)]"
            >
              Year / Month / Day
            </button>
            <button
              type="button"
              data-testid="date-submode-custom"
              (click)="dateSubMode.set('custom')"
              [class.border-[var(--accent)]]="dateSubMode() === 'custom'"
              [class.bg-[var(--accent)]/10]="dateSubMode() === 'custom'"
              [class.text-[var(--accent)]]="dateSubMode() === 'custom'"
              [class.font-semibold]="dateSubMode() === 'custom'"
              [class.border-[var(--border-subtle)]]="dateSubMode() !== 'custom'"
              [class.text-[var(--text-muted)]]="dateSubMode() !== 'custom'"
              class="rounded border px-2 py-0.5 hover:text-[var(--text-primary)]"
            >
              Custom range
            </button>
          </div>

          @if (dateSubMode() === 'hierarchy') {
            <div class="space-y-2">
              <!-- Drill-down Breadcrumb Bar -->
              <div
                data-testid="date-drill-breadcrumb"
                class="flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-1.5 py-1 text-[11px]"
              >
                @if (dateDrillStep() !== 'year') {
                  <button
                    type="button"
                    data-testid="date-drill-back"
                    aria-label="Go back"
                    (click)="goToDrillStep(dateDrillStep() === 'day' ? 'month' : 'year')"
                    class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                  >
                    <svg lucideChevronLeft [size]="13"></svg>
                  </button>
                }
                <nav aria-label="Date drill-down path" class="flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    (click)="goToDrillStep('year')"
                    [class.font-semibold]="dateDrillStep() === 'year'"
                    [class.text-[var(--text-primary)]]="dateDrillStep() === 'year'"
                    [class.text-[var(--text-muted)]]="dateDrillStep() !== 'year'"
                    class="rounded px-1 py-0.5 hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                  >
                    Years
                  </button>
                  @if (selectedYear(); as yr) {
                    <span class="text-[var(--text-muted)]">/</span>
                    <button
                      type="button"
                      (click)="goToDrillStep('month')"
                      [class.font-semibold]="dateDrillStep() === 'month'"
                      [class.text-[var(--text-primary)]]="dateDrillStep() === 'month'"
                      [class.text-[var(--text-muted)]]="dateDrillStep() !== 'month'"
                      class="rounded px-1 py-0.5 font-mono hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                    >
                      {{ yr }}
                    </button>
                  }
                  @if (selectedMonthLabel(); as ml) {
                    <span class="text-[var(--text-muted)]">/</span>
                    <span class="rounded px-1 py-0.5 font-semibold text-[var(--accent)]">
                      {{ ml }}
                    </span>
                  }
                </nav>
              </div>

              <!-- 3-Step Sliding Drill-Down Track -->
              <div class="overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                <div
                  data-testid="date-drill-track"
                  [style.transform]="'translateX(' + drillTranslatePercent() + '%)'"
                  class="flex w-[300%] transition-transform duration-200 ease-out motion-reduce:transition-none"
                >
                  <!-- Slide 1: Years -->
                  <div
                    class="w-1/3 shrink-0 p-1"
                    [inert]="dateDrillStep() !== 'year'"
                  >
                    <div class="max-h-52 space-y-0.5 overflow-y-auto">
                      @for (yr of availableYears(); track yr) {
                        @let isSel = selectedYear() === yr;
                        @let cnt = yearCount(yr);
                        <button
                          type="button"
                          [attr.data-testid]="'date-year-opt-' + yr"
                          (click)="pickYear(yr)"
                          [class.bg-[var(--accent)]/12]="isSel"
                          [class.text-[var(--accent)]]="isSel"
                          [class.font-semibold]="isSel"
                          class="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="flex items-center gap-1.5">
                            @if (isSel) {
                              <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                            }
                            <span>{{ yr }}</span>
                          </span>
                          <span class="flex items-center gap-1.5">
                            @if (cnt > 0) {
                              <span class="rounded bg-[var(--bg-elevated)] px-1 py-0.25 font-mono text-[10px] font-normal text-[var(--text-muted)] tabular-nums">
                                {{ cnt }}
                              </span>
                            }
                            <svg lucideChevronRight [size]="12" class="text-[var(--text-muted)]"></svg>
                          </span>
                        </button>
                      }
                    </div>
                  </div>

                  <!-- Slide 2: Months -->
                  <div
                    class="w-1/3 shrink-0 p-1"
                    [inert]="dateDrillStep() !== 'month'"
                  >
                    <div class="max-h-52 space-y-0.5 overflow-y-auto">
                      @if (selectedYear(); as yr) {
                        @let wholeYearActive = selectedMonth() === null;
                        <button
                          type="button"
                          data-testid="date-select-whole-year"
                          (click)="selectWholeYear()"
                          [class.bg-[var(--accent)]/12]="wholeYearActive"
                          [class.text-[var(--accent)]]="wholeYearActive"
                          [class.font-semibold]="wholeYearActive"
                          class="mb-1 flex w-full items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1.5 text-left text-[11px] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="flex items-center gap-1.5">
                            @if (wholeYearActive) {
                              <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                            }
                            <span>All of {{ yr }}</span>
                          </span>
                          @if (yearCount(yr) > 0) {
                            <span class="font-mono text-[10px] font-normal text-[var(--text-muted)] tabular-nums">
                              {{ yearCount(yr) }}
                            </span>
                          }
                        </button>

                        @for (m of monthOptions; track m.value) {
                          @let isSel = selectedMonth() === m.value;
                          @let cnt = monthCount(yr, m.value);
                          <button
                            type="button"
                            [attr.data-testid]="'date-month-opt-' + m.value"
                            (click)="pickMonth(m.value)"
                            [class.bg-[var(--accent)]/12]="isSel"
                            [class.text-[var(--accent)]]="isSel"
                            [class.font-semibold]="isSel"
                            class="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                          >
                            <span class="flex items-center gap-1.5">
                              @if (isSel) {
                                <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                              }
                              <span>{{ m.label }}</span>
                            </span>
                            <span class="flex items-center gap-1.5">
                              @if (cnt > 0) {
                                <span class="rounded bg-[var(--bg-elevated)] px-1 py-0.25 font-mono text-[10px] font-normal text-[var(--text-muted)] tabular-nums">
                                  {{ cnt }}
                                </span>
                              }
                              <svg lucideChevronRight [size]="12" class="text-[var(--text-muted)]"></svg>
                            </span>
                          </button>
                        }
                      }
                    </div>
                  </div>

                  <!-- Slide 3: Days Mini Calendar -->
                  <div
                    class="w-1/3 shrink-0 p-1.5"
                    [inert]="dateDrillStep() !== 'day'"
                  >
                    @if (selectedYear(); as yr) {
                      @if (selectedMonth(); as mo) {
                        @let wholeMonthActive = selectedDay() === null;
                        <button
                          type="button"
                          data-testid="date-select-whole-month"
                          (click)="selectWholeMonth()"
                          [class.bg-[var(--accent)]/12]="wholeMonthActive"
                          [class.text-[var(--accent)]]="wholeMonthActive"
                          [class.font-semibold]="wholeMonthActive"
                          class="mb-2 flex w-full items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-left text-[11px] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="flex items-center gap-1.5">
                            @if (wholeMonthActive) {
                              <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                            }
                            <span>All of {{ selectedMonthLabel() }} {{ yr }}</span>
                          </span>
                          @if (monthCount(yr, mo) > 0) {
                            <span class="font-mono text-[10px] font-normal text-[var(--text-muted)] tabular-nums">
                              {{ monthCount(yr, mo) }}
                            </span>
                          }
                        </button>

                        <div class="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-[var(--text-muted)]">
                          @for (wd of weekdays; track wd) {
                            <span>{{ wd }}</span>
                          }
                        </div>
                        <div class="grid grid-cols-7 gap-0.5">
                          @for (cell of calendarCells(); track $index) {
                            @if (cell === null) {
                              <span class="h-7"></span>
                            } @else {
                              @let isSel = selectedDay() === cell;
                              @let dCnt = dayCount(yr, mo, cell);
                              <button
                                type="button"
                                [attr.data-testid]="'date-day-opt-' + cell"
                                [title]="dCnt > 0 ? dCnt + ' row(s)' : ''"
                                (click)="pickDay(cell)"
                                [class.bg-[var(--accent)]]="isSel"
                                [class.text-white]="isSel"
                                [class.dark:text-slate-950]="isSel"
                                [class.font-semibold]="isSel"
                                [class.hover:bg-[var(--bg-elevated)]]="!isSel"
                                class="relative flex h-7 flex-col items-center justify-center rounded font-mono text-[11px] tabular-nums"
                              >
                                <span>{{ cell }}</span>
                                @if (dCnt > 0) {
                                  <span
                                    [class.bg-white]="isSel"
                                    [class.dark:bg-slate-950]="isSel"
                                    [class.bg-[var(--accent)]]="!isSel"
                                    class="h-1 w-1 rounded-full"
                                  ></span>
                                }
                              </button>
                            }
                          }
                        </div>
                      }
                    }
                  </div>
                </div>
              </div>

              @if (hierarchyRange(); as hr) {
                <div
                  data-testid="date-range-preview"
                  class="rounded border border-[var(--accent)]/30 bg-[var(--accent)]/8 px-2 py-1.5 font-mono text-[10px] text-[var(--accent)]"
                >
                  {{ hr.displayRange }}
                </div>
              }
            </div>
          } @else {
            <div class="space-y-2">
              <label class="block space-y-1">
                <span class="text-[10px] font-medium text-[var(--text-muted)]">From (inclusive)</span>
                <input
                  type="date"
                  data-testid="date-custom-from"
                  [value]="customFrom()"
                  (input)="onCustomFromChange($any($event.target).value)"
                  class="h-7 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label class="block space-y-1">
                <span class="text-[10px] font-medium text-[var(--text-muted)]">To (inclusive)</span>
                <input
                  type="date"
                  data-testid="date-custom-to"
                  [value]="customTo()"
                  (input)="onCustomToChange($any($event.target).value)"
                  class="h-7 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              @if (customRangeInvalid()) {
                <div class="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-700 dark:text-rose-300">
                  Start date must be on or before end date.
                </div>
              }
            </div>
          }
        </div>
      } @else {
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
      }

      <!-- Footer Actions -->
      <div class="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-2.5 py-2">
        <div>
          @if (existingColumnFilters().length > 0) {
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

  readonly applyFilter = output<RowFilter | RowFilter[] | null>();
  readonly displayColumnChange = output<string>();
  readonly labelsResolved = output<Record<string, string>>();
  readonly closePopover = output<void>();

  private readonly searchInputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly datePresets = DATE_FILTER_PRESETS;
  readonly monthOptions = MONTH_OPTIONS;
  readonly weekdays = WEEKDAY_LABELS;

  readonly result = signal<ColumnValuesResult | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly searchText = signal('');
  readonly activeDisplayColumn = signal('');
  private readonly labelCache = signal<Record<string, string>>({});

  readonly allSelectedMode = signal(true);
  readonly selectedValues = signal<Set<string>>(new Set());
  readonly includeNull = signal(false);

  // Date filter state (for date / datetime / timestamp columns)
  readonly dateTab = signal<'values' | 'date'>('values');
  readonly dateSubMode = signal<'hierarchy' | 'custom'>('hierarchy');
  readonly dateDrillStep = signal<'year' | 'month' | 'day'>('year');
  readonly selectedYear = signal<number | null>(null);
  readonly selectedMonth = signal<number | null>(null);
  readonly selectedDay = signal<number | null>(null);
  readonly customFrom = signal('');
  readonly customTo = signal('');
  readonly activePresetId = signal<DatePresetId | null>(null);

  private requestSeq = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  readonly isDateColumn = computed(() => isDateColumnType(this.columnType()));

  readonly existingColumnFilters = computed<RowFilter[]>(() => {
    const col = this.column();
    return this.activeFilters().filter((f) => f.column === col);
  });

  readonly existingFilter = computed<RowFilter | null>(() => {
    return this.existingColumnFilters()[0] ?? null;
  });

  readonly existingFilterNotice = computed<string | null>(() => {
    const list = this.existingColumnFilters();
    if (list.length === 0) {
      return null;
    }
    if (this.isDateColumn() && this.dateTab() === 'date') {
      if (parseExistingDateRangeFilters(list)) {
        return null;
      }
      return `Active filter (${list[0].operator.trim().toUpperCase()}) will be replaced on Apply.`;
    }
    if (list.length > 1) {
      return `Active date range (${list.length} bounds) will be replaced on Apply.`;
    }
    const f = list[0];
    const op = f.operator.trim().toUpperCase();
    if (op === 'IS NULL') {
      return null;
    }
    if ((op === '=' || op === '') && (f.combiner ?? 'OR').toUpperCase() !== 'AND') {
      return null;
    }
    return `Active filter (${op}) will be replaced on Apply.`;
  });

  readonly availableYears = computed<number[]>(() =>
    extractAvailableYears(this.result()?.values ?? [])
  );

  readonly dateValueCounts = computed(() =>
    extractDateValueCounts(this.result()?.values ?? [])
  );

  readonly calendarCells = computed<(number | null)[]>(() => {
    const year = this.selectedYear();
    const month = this.selectedMonth();
    if (year === null || month === null) {
      return [];
    }
    return getMonthCalendarCells(year, month);
  });

  readonly drillTranslatePercent = computed<number>(() => {
    switch (this.dateDrillStep()) {
      case 'month':
        return -33.3333;
      case 'day':
        return -66.6667;
      default:
        return 0;
    }
  });

  readonly selectedMonthLabel = computed<string | null>(() => {
    const m = this.selectedMonth();
    if (m === null) {
      return null;
    }
    return MONTH_OPTIONS.find((opt) => opt.value === m)?.shortLabel ?? null;
  });

  readonly hierarchyRange = computed(() => {
    const year = this.selectedYear();
    if (year === null) {
      return null;
    }
    return buildYmdHierarchyRange(year, this.selectedMonth(), this.selectedDay());
  });

  readonly customRangeInvalid = computed(
    () => Boolean(this.customFrom() && this.customTo() && this.customFrom() > this.customTo())
  );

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
    if (this.isDateColumn() && this.dateTab() === 'date') {
      if (this.dateSubMode() === 'hierarchy') {
        return this.selectedYear() !== null;
      }
      return (Boolean(this.customFrom()) || Boolean(this.customTo())) && !this.customRangeInvalid();
    }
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
    this.dateTab.set('values');
    this.dateSubMode.set('hierarchy');
    this.dateDrillStep.set('year');
    this.selectedYear.set(null);
    this.selectedMonth.set(null);
    this.selectedDay.set(null);
    this.customFrom.set('');
    this.customTo.set('');
    this.activePresetId.set(null);

    const list = this.existingColumnFilters();
    if (list.length === 0) {
      this.allSelectedMode.set(true);
      this.selectedValues.set(new Set());
      this.includeNull.set(false);
      return;
    }

    if (this.isDateColumn()) {
      const parsedDate = parseExistingDateRangeFilters(list);
      if (parsedDate) {
        this.dateTab.set('date');
        this.activePresetId.set(parsedDate.presetId ?? null);
        if (parsedDate.mode === 'hierarchy') {
          this.dateSubMode.set('hierarchy');
          this.selectedYear.set(parsedDate.year ?? null);
          this.selectedMonth.set(parsedDate.month ?? null);
          this.selectedDay.set(parsedDate.day ?? null);
          if (parsedDate.month != null) {
            this.dateDrillStep.set('day');
          } else if (parsedDate.year != null) {
            this.dateDrillStep.set('month');
          } else {
            this.dateDrillStep.set('year');
          }
        } else {
          this.dateSubMode.set('custom');
          this.customFrom.set(parsedDate.from ?? '');
          this.customTo.set(parsedDate.to ?? '');
        }
        this.allSelectedMode.set(true);
        this.selectedValues.set(new Set());
        this.includeNull.set(false);
        return;
      }
    }

    const f = list[0];
    if (list.length === 1) {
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
    }
    // Incompatible operator — start in all-selected mode until user picks values.
    this.allSelectedMode.set(true);
    this.selectedValues.set(new Set());
    this.includeNull.set(false);
  }

  presetTooltip(preset: DatePresetId): string {
    return computeDatePresetRange(preset).displayRange;
  }

  applyDatePreset(preset: DatePresetId): void {
    const range = computeDatePresetRange(preset);
    this.activePresetId.set(preset);
    const filters = buildDateRangeFilters(this.column(), range.start, range.endExclusive);
    this.applyFilter.emit(filters);
  }

  pickYear(year: number): void {
    this.activePresetId.set(null);
    this.selectedYear.set(year);
    this.selectedMonth.set(null);
    this.selectedDay.set(null);
    this.dateDrillStep.set('month');
  }

  pickMonth(month: number): void {
    this.activePresetId.set(null);
    this.selectedMonth.set(month);
    this.selectedDay.set(null);
    this.dateDrillStep.set('day');
  }

  pickDay(day: number): void {
    this.activePresetId.set(null);
    this.selectedDay.set(this.selectedDay() === day ? null : day);
  }

  selectWholeYear(): void {
    this.activePresetId.set(null);
    this.selectedMonth.set(null);
    this.selectedDay.set(null);
  }

  selectWholeMonth(): void {
    this.activePresetId.set(null);
    this.selectedDay.set(null);
  }

  goToDrillStep(step: 'year' | 'month'): void {
    if (step === 'month' && this.selectedYear() === null) {
      return;
    }
    this.dateDrillStep.set(step);
  }

  yearCount(year: number): number {
    return this.dateValueCounts().byYear[year] ?? 0;
  }

  monthCount(year: number, month: number): number {
    const key = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    return this.dateValueCounts().byYearMonth[key] ?? 0;
  }

  dayCount(year: number, month: number, day: number): number {
    return this.dateValueCounts().byYmd[formatYmd(year, month, day)] ?? 0;
  }

  onCustomFromChange(val: string): void {
    this.activePresetId.set(null);
    this.customFrom.set(val);
  }

  onCustomToChange(val: string): void {
    this.activePresetId.set(null);
    this.customTo.set(val);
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
    if (this.isDateColumn() && this.dateTab() === 'date') {
      if (this.dateSubMode() === 'hierarchy') {
        const range = this.hierarchyRange();
        if (!range) {
          return;
        }
        this.applyFilter.emit(buildDateRangeFilters(this.column(), range.start, range.endExclusive));
        return;
      }
      const filters = buildCustomDateFilters(this.column(), this.customFrom(), this.customTo());
      this.applyFilter.emit(filters.length > 0 ? filters : null);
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
