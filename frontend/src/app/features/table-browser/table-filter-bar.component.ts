import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideArrowLeft,
  LucideCheck,
  LucideChevronDown,
  LucideCode,
  LucidePlus,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import {
  ColumnInfo,
  DateGroupGranularity,
  GroupAggregate,
  GroupBySpec,
  ResultColumn,
  RowFilter,
} from '../../core/models/database.model';
import { SqlClauseInputComponent } from '../../shared/sql-clause-input.component';
import { isDateColumnType } from './date-filter.utils';
import { formatGranularityLabel } from './group-by.utils';

interface FilterOperatorDef {
  op: string;
  singleLabel: string;
  multiOrLabel: string;
  multiAndLabel: string;
  unary?: boolean;
  defaultCombiner: 'OR' | 'AND';
}

const FILTER_OPERATORS: FilterOperatorDef[] = [
  {
    op: '=',
    singleLabel: 'is',
    multiOrLabel: 'is any of',
    multiAndLabel: 'is all of',
    defaultCombiner: 'OR',
  },
  {
    op: '!=',
    singleLabel: 'is not',
    multiOrLabel: 'is not any of',
    multiAndLabel: 'is none of',
    defaultCombiner: 'AND',
  },
  {
    op: 'CONTAINS',
    singleLabel: 'contains',
    multiOrLabel: 'contains any',
    multiAndLabel: 'contains all',
    defaultCombiner: 'OR',
  },
  {
    op: 'NOT CONTAINS',
    singleLabel: 'does not contain',
    multiOrLabel: 'excludes any',
    multiAndLabel: 'excludes all',
    defaultCombiner: 'AND',
  },
  {
    op: 'LIKE',
    singleLabel: 'matches LIKE',
    multiOrLabel: 'LIKE any',
    multiAndLabel: 'LIKE all',
    defaultCombiner: 'OR',
  },
  {
    op: 'NOT LIKE',
    singleLabel: 'not LIKE',
    multiOrLabel: 'not LIKE any',
    multiAndLabel: 'not LIKE all',
    defaultCombiner: 'AND',
  },
  {
    op: '>',
    singleLabel: '>',
    multiOrLabel: '> any',
    multiAndLabel: '> all',
    defaultCombiner: 'OR',
  },
  {
    op: '>=',
    singleLabel: '>=',
    multiOrLabel: '>= any',
    multiAndLabel: '>= all',
    defaultCombiner: 'OR',
  },
  {
    op: '<',
    singleLabel: '<',
    multiOrLabel: '< any',
    multiAndLabel: '< all',
    defaultCombiner: 'OR',
  },
  {
    op: '<=',
    singleLabel: '<=',
    multiOrLabel: '<= any',
    multiAndLabel: '<= all',
    defaultCombiner: 'OR',
  },
  {
    op: 'IS NULL',
    singleLabel: 'is NULL',
    multiOrLabel: 'is NULL',
    multiAndLabel: 'is NULL',
    unary: true,
    defaultCombiner: 'OR',
  },
  {
    op: 'IS NOT NULL',
    singleLabel: 'is not NULL',
    multiOrLabel: 'is not NULL',
    multiAndLabel: 'is not NULL',
    unary: true,
    defaultCombiner: 'OR',
  },
];

const DROPDOWN_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
];

@Component({
  selector: 'app-table-filter-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    SqlClauseInputComponent,
    LucideCode,
    LucidePlus,
    LucideX,
    LucideCheck,
    LucideSearch,
    LucideArrowLeft,
    LucideChevronDown,
  ],
  template: `
    <span cdkOverlayOrigin #fallbackOrigin="cdkOverlayOrigin" class="sr-only"></span>

    @if (hasVisibleRow()) {
      <div
        data-testid="table-filter-row"
        class="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-1.5 text-xs"
      >
        <!-- Active Linear-style Segmented Filter Chips -->
        @for (filter of filters(); track $index; let chipIdx = $index) {
        @let vals = getValues(filter);
        @let comb = getCombiner(filter);
        @let unary = isUnary(filter.operator);
        <div
          class="inline-flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-[var(--accent)]/40 bg-[var(--bg-panel)] text-xs shadow-xs"
        >
          <!-- Column Segment -->
          <button
            type="button"
            data-testid="filter-chip-col-btn"
            (click)="unary ? toggleChipOperator(chipIdx) : openChipValues(chipIdx)"
            [title]="unary ? 'Edit operator' : 'Edit filter value'"
            class="flex items-center border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 px-2 font-mono text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
          >
            {{ filter.column }}
          </button>

          <!-- Operator Segment -->
          <button
            type="button"
            cdkOverlayOrigin
            #chipOpOrigin="cdkOverlayOrigin"
            (click)="toggleChipOperator(chipIdx)"
            [attr.aria-expanded]="editingChipOpIdx() === chipIdx"
            class="inline-flex items-center gap-1 border-r border-[var(--border-subtle)] px-2 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <span>{{ operatorChipLabel(filter) }}</span>
            <svg lucideChevronDown [size]="11" class="opacity-60"></svg>
          </button>

          <ng-template
            cdkConnectedOverlay
            [cdkConnectedOverlayOrigin]="chipOpOrigin"
            [cdkConnectedOverlayOpen]="editingChipOpIdx() === chipIdx"
            [cdkConnectedOverlayHasBackdrop]="true"
            cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
            [cdkConnectedOverlayPositions]="positions"
            (backdropClick)="closeAllPopovers()"
            (detach)="onChipOpDetach(chipIdx)"
          >
            <div class="w-44 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] py-1 text-xs text-[var(--text-primary)] shadow-xl">
              @for (opDef of operatorCatalog; track opDef.op) {
                <button
                  type="button"
                  (click)="changeChipOperator(chipIdx, opDef.op)"
                  class="flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                >
                  <span>{{ opDef.singleLabel }}</span>
                  @if (filter.operator === opDef.op) {
                    <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                  }
                </button>
              }
            </div>
          </ng-template>

          <!-- Value(s) & OR/AND Segment -->
          @if (!unary || editingChipValIdx() === chipIdx) {
            <div
              cdkOverlayOrigin
              #chipValOrigin="cdkOverlayOrigin"
              class="flex min-w-0 items-center border-r border-[var(--border-subtle)]"
            >
              <button
                type="button"
                data-testid="filter-chip-val-btn"
                (click)="openChipValues(chipIdx)"
                [title]="formatChipTooltip(filter)"
                [attr.aria-expanded]="editingChipValIdx() === chipIdx"
                class="flex min-w-0 items-center gap-1 px-2 py-0.5 font-mono text-[11px] hover:bg-[var(--bg-elevated)]"
              >
                @let totalChipTokens = vals.length + (filter.includeNull ? 1 : 0);
                @if (totalChipTokens === 0) {
                  <span class="italic text-[var(--text-muted)]">(empty)</span>
                } @else if (totalChipTokens === 1) {
                  @if (filter.includeNull && vals.length === 0) {
                    <span class="italic text-[var(--text-muted)]">(NULL)</span>
                  } @else {
                    @let hint = getFKHint(filter.column, vals[0]);
                    <span class="max-w-36 truncate">{{ formatDisplayVal(vals[0]) }}</span>
                    @if (hint) {
                      <span class="max-w-28 truncate font-sans text-[10px] text-[var(--text-muted)]">{{ hint }}</span>
                    }
                  }
                } @else if (totalChipTokens <= 3) {
                  @for (v of vals; track $index; let vi = $index) {
                    @if (vi > 0) {
                      <span class="font-sans text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                        {{ comb }}
                      </span>
                    }
                    @let hint = getFKHint(filter.column, v);
                    <span class="max-w-24 truncate">{{ formatDisplayVal(v) }}</span>
                    @if (hint) {
                      <span class="max-w-20 truncate font-sans text-[10px] text-[var(--text-muted)]">{{ hint }}</span>
                    }
                  }
                  @if (filter.includeNull) {
                    @if (vals.length > 0) {
                      <span class="font-sans text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                        OR
                      </span>
                    }
                    <span class="italic text-[var(--text-muted)]">(NULL)</span>
                  }
                } @else {
                  <span>{{ totalChipTokens }} values</span>
                }
              </button>

              @if (vals.length > 1) {
                <button
                  type="button"
                  (click)="toggleChipCombiner($event, chipIdx)"
                  title="Click to switch between OR (any) and AND (all)"
                  class="mr-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0 text-[9px] font-bold uppercase tracking-wide text-[var(--accent)] hover:opacity-80"
                >
                  {{ comb }}
                </button>
              }
            </div>

            <ng-template
              cdkConnectedOverlay
              [cdkConnectedOverlayOrigin]="chipValOrigin"
              [cdkConnectedOverlayOpen]="editingChipValIdx() === chipIdx"
              [cdkConnectedOverlayHasBackdrop]="true"
              cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
              [cdkConnectedOverlayPositions]="positions"
              (backdropClick)="closeAllPopovers()"
              (detach)="onChipValDetach(chipIdx)"
            >
              <div class="w-72 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5 text-xs text-[var(--text-primary)] shadow-xl">
                <div class="mb-2 flex items-center justify-between gap-2">
                  <span class="truncate font-mono text-[11px] font-semibold">
                    {{ filter.column }}
                    <span class="font-sans font-normal text-[var(--text-muted)]">
                      ({{ activeChipOpLabel(filter) }})
                    </span>
                  </span>
                  <div class="inline-flex shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[10px]">
                    <button
                      type="button"
                      (click)="setChipCombiner(chipIdx, 'OR')"
                      [class.bg-[var(--bg-panel)]]="comb === 'OR'"
                      [class.font-semibold]="comb === 'OR'"
                      [class.text-[var(--accent)]]="comb === 'OR'"
                      class="rounded px-1.5 py-0.5"
                    >
                      OR
                    </button>
                    <button
                      type="button"
                      (click)="setChipCombiner(chipIdx, 'AND')"
                      [class.bg-[var(--bg-panel)]]="comb === 'AND'"
                      [class.font-semibold]="comb === 'AND'"
                      [class.text-[var(--accent)]]="comb === 'AND'"
                      class="rounded px-1.5 py-0.5"
                    >
                      AND
                    </button>
                  </div>
                </div>

                @if (vals.length > 0 || filter.includeNull) {
                  <div class="mb-2 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                    @for (v of vals; track $index; let vi = $index) {
                      @let hint = getFKHint(filter.column, v);
                      @let isEditingToken = editingTokenIdx() === vi;
                      <span
                        [class.border-[var(--accent)]]="isEditingToken"
                        [class.bg-[var(--accent)]/12]="isEditingToken"
                        [class.text-[var(--accent)]]="isEditingToken"
                        [class.border-[var(--border-subtle)]]="!isEditingToken"
                        [class.bg-[var(--bg-elevated)]]="!isEditingToken"
                        class="inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px]"
                      >
                        <button
                          type="button"
                          data-testid="chip-val-token"
                          (click)="startEditChipToken(vi, v)"
                          title="Click to edit value"
                          class="inline-flex max-w-full items-baseline gap-1 text-left hover:underline"
                        >
                          <span class="max-w-32 truncate">{{ formatDisplayVal(v) }}</span>
                          @if (hint) {
                            <span class="max-w-24 truncate font-sans text-[10px] text-[var(--text-muted)]">{{ hint }}</span>
                          }
                        </button>
                        <button
                          type="button"
                          (click)="removeChipValue(chipIdx, vi)"
                          aria-label="Remove value"
                          class="shrink-0 text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
                        >
                          <svg lucideX [size]="11"></svg>
                        </button>
                      </span>
                    }
                    @if (filter.includeNull) {
                      <span class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] italic text-[var(--text-muted)]">
                        <span>(NULL)</span>
                        <button
                          type="button"
                          (click)="removeChipIncludeNull(chipIdx)"
                          aria-label="Remove NULL filter"
                          class="text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
                        >
                          <svg lucideX [size]="11"></svg>
                        </button>
                      </span>
                    }
                  </div>
                }

                <div class="flex gap-1.5">
                  <input
                    #chipValueInput
                    data-testid="chip-val-input"
                    [value]="chipInputText()"
                    (input)="chipInputText.set($any($event.target).value)"
                    (keydown)="onChipInputKeydown($event, chipIdx)"
                    name="chipInputText"
                    type="text"
                    [placeholder]="editingTokenIdx() !== null ? 'Edit value (Enter)...' : 'Add value (Enter)...'"
                    [attr.aria-label]="editingTokenIdx() !== null ? 'Edit filter value' : 'Add filter value'"
                    class="h-7 min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="chip-val-submit-btn"
                    (click)="submitChipValue(chipIdx)"
                    class="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent)] px-2 text-[11px] font-semibold text-white hover:opacity-90 dark:text-slate-950"
                  >
                    @if (editingTokenIdx() !== null) {
                      <svg lucideCheck [size]="12"></svg>
                      <span>Update</span>
                    } @else {
                      <svg lucidePlus [size]="12"></svg>
                      <span>Add</span>
                    }
                  </button>
                </div>
                @if (editingTokenIdx() !== null) {
                  <div class="mt-1.5 flex items-center justify-end">
                    <button
                      type="button"
                      data-testid="chip-val-add-mode-btn"
                      (click)="cancelEditChipToken()"
                      class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10"
                    >
                      <svg lucidePlus [size]="10"></svg>
                      <span>Add new</span>
                    </button>
                  </div>
                }

                @let suggestions = distinctValuesForColumn(filter.column);
                @if (suggestions.length > 0) {
                  <div class="mt-2 border-t border-[var(--border-subtle)] pt-1.5">
                    <div class="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Values on page
                    </div>
                    <div class="max-h-36 space-y-0.5 overflow-y-auto">
                      @for (s of suggestions; track s) {
                        @let checked = vals.includes(s);
                        <button
                          type="button"
                          (click)="toggleChipSuggestedValue(chipIdx, s)"
                          class="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left font-mono text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="truncate">{{ formatDisplayVal(s) }}</span>
                          @if (checked) {
                            <svg lucideCheck [size]="12" class="shrink-0 text-[var(--accent)]"></svg>
                          }
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>
            </ng-template>
          }

          <!-- Remove Chip -->
          <button
            type="button"
            (click)="removeFilter(chipIdx)"
            title="Remove filter"
            aria-label="Remove filter"
            class="inline-flex items-center px-1.5 text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
          >
            <svg lucideX [size]="12"></svg>
          </button>
        </div>
      }

        <!-- Inline Raw SQL SELECT Editor -->
        @if (rawSelectOpen() || rawSelect().trim().length > 0) {
          <div
            data-testid="raw-select-editor"
            class="flex min-w-64 flex-1 items-center gap-1.5 rounded-md border bg-[var(--bg-panel)] px-2 py-1 text-xs shadow-xs"
            [class.border-[var(--accent)]]="rawSelect().trim().length > 0"
            [class.border-[var(--border-strong)]]="rawSelect().trim().length === 0"
          >
            <span class="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[var(--accent)]">
              SELECT
            </span>
            <app-sql-clause-input
              #rawSelectInput
              data-testid="raw-select-input"
              [value]="rawSelectDraft()"
              [dialect]="dialect()"
              [tableName]="tableName()"
              [columns]="columns()"
              [editorSchema]="editorSchema()"
              [dark]="dark()"
              placeholderText="e.g. id, UPPER(status) AS status"
              ariaLabel="Raw SQL SELECT clause"
              (valueChange)="rawSelectDraft.set($event)"
              (submitClause)="applyRawSelect()"
              (escapeClause)="onRawSelectEscape()"
            />
            <button
              type="button"
              data-testid="raw-select-apply"
              (click)="applyRawSelect()"
              [disabled]="rawSelectDraft().trim() === rawSelect().trim() && rawSelectDraft().trim() !== ''"
              class="inline-flex h-5 shrink-0 items-center rounded bg-[var(--accent)] px-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
            >
              Apply
            </button>
            <button
              type="button"
              (click)="clearRawSelect()"
              title="Clear SQL SELECT clause"
              aria-label="Clear SQL SELECT clause"
              class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <svg lucideX [size]="12"></svg>
            </button>
          </div>
        }

        <!-- Inline Raw SQL WHERE Editor -->
        @if (rawWhereOpen() || rawWhere().trim().length > 0) {
          <div
            data-testid="raw-where-editor"
            class="flex min-w-64 flex-1 items-center gap-1.5 rounded-md border bg-[var(--bg-panel)] px-2 py-1 text-xs shadow-xs"
            [class.border-[var(--accent)]]="rawWhere().trim().length > 0"
            [class.border-[var(--border-strong)]]="rawWhere().trim().length === 0"
          >
            <span class="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[var(--accent)]">
              WHERE
            </span>
            <app-sql-clause-input
              #rawWhereInput
              data-testid="raw-where-input"
              [value]="rawWhereDraft()"
              [dialect]="dialect()"
              [tableName]="tableName()"
              [columns]="columns()"
              [editorSchema]="editorSchema()"
              [dark]="dark()"
              placeholderText="e.g. id > 5 OR id < 100"
              ariaLabel="Raw SQL WHERE clause"
              (valueChange)="rawWhereDraft.set($event)"
              (submitClause)="applyRawWhere()"
              (escapeClause)="onRawWhereEscape()"
            />
            <button
              type="button"
              data-testid="raw-where-apply"
              (click)="applyRawWhere()"
              [disabled]="rawWhereDraft().trim() === rawWhere().trim() && rawWhereDraft().trim() !== ''"
              class="inline-flex h-5 shrink-0 items-center rounded bg-[var(--accent)] px-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
            >
              Apply
            </button>
            <button
              type="button"
              (click)="clearRawWhere()"
              title="Clear SQL WHERE filter"
              aria-label="Clear SQL WHERE filter"
              class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <svg lucideX [size]="12"></svg>
            </button>
          </div>
        }

        <!-- Active GROUP BY Chips -->
        @for (spec of groupBy(); track $index; let gIdx = $index) {
          @let isDate = isDateColumn(spec.column);
          <div
            data-testid="group-by-chip"
            class="inline-flex h-7 max-w-full items-stretch overflow-hidden rounded-md border border-indigo-500/40 bg-[var(--bg-panel)] text-xs shadow-xs"
          >
            <span class="flex items-center border-r border-[var(--border-subtle)] bg-indigo-500/12 px-1.5 font-mono text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-300">
              GROUP BY
            </span>
            <span class="flex items-center border-r border-[var(--border-subtle)] px-2 font-mono text-[11px] font-medium">
              {{ spec.column }}
            </span>
            @if (isDate) {
              <button
                type="button"
                [attr.data-testid]="'group-chip-gran-' + gIdx"
                (click)="cycleGroupGranularity(gIdx)"
                title="Click to cycle granularity (Day → Month → Year → Exact)"
                class="flex items-center border-r border-[var(--border-subtle)] px-1.5 text-[11px] font-medium text-indigo-700 hover:bg-[var(--bg-elevated)] dark:text-indigo-300"
              >
                {{ granularityLabel(spec.granularity) }}
              </button>
            }
            <button
              type="button"
              [attr.data-testid]="'group-chip-remove-' + gIdx"
              (click)="removeGroupBy(gIdx)"
              [attr.aria-label]="'Remove group by ' + spec.column"
              title="Remove grouping"
              class="inline-flex items-center px-1.5 text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <svg lucideX [size]="12"></svg>
            </button>
          </div>
        }

        @for (agg of aggregates(); track $index; let aIdx = $index) {
          <div
            data-testid="group-agg-chip"
            class="inline-flex h-7 items-stretch overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs shadow-xs"
          >
            <span class="flex items-center px-2 font-mono text-[11px]">
              <span class="font-semibold text-indigo-700 dark:text-indigo-300">{{ agg.fn }}</span>
              <span>({{ agg.column }})</span>
            </span>
            <button
              type="button"
              [attr.data-testid]="'group-agg-chip-remove-' + aIdx"
              (click)="removeAggregate(aIdx)"
              aria-label="Remove aggregate"
              class="inline-flex items-center border-l border-[var(--border-subtle)] px-1.5 text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <svg lucideX [size]="11"></svg>
            </button>
          </div>
        }

        @if (filters().length > 0 || groupBy().length > 0 || rawSelect().trim().length > 0 || rawWhere().trim().length > 0) {
          <button
            type="button"
            (click)="clearAll()"
            class="ml-0.5 rounded px-1.5 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            Clear all
          </button>
        }
      </div>
    }

    <!-- Linear 2-Step Add Filter Popover (anchored to Breadcrumb Trigger or fallback) -->
    <ng-template
      cdkConnectedOverlay
      [cdkConnectedOverlayOrigin]="triggerOrigin() ?? fallbackOrigin"
      [cdkConnectedOverlayOpen]="addPopoverOpen()"
      [cdkConnectedOverlayHasBackdrop]="true"
      cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
      [cdkConnectedOverlayPositions]="positions"
      (backdropClick)="closeAddPopover()"
      (detach)="addPopoverOpen.set(false)"
    >
      <div class="w-76 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-xl">
        @if (addStep() === 'column') {
          <div class="flex items-center gap-2 border-b border-[var(--border-subtle)] px-2.5 py-2">
            <svg lucideSearch [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <input
              #colSearchInput
              [ngModel]="columnQuery()"
              (ngModelChange)="onColumnQueryChange($event)"
              (keydown)="onColumnSearchKeydown($event)"
              name="filterColumnQuery"
              type="search"
              placeholder="Filter by column..."
              aria-label="Search column to filter"
              class="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div class="max-h-60 overflow-y-auto p-1">
            @for (col of filteredColumns(); track col.name; let i = $index) {
              <button
                type="button"
                (click)="selectColumnForAdd(col.name)"
                [class.bg-[var(--bg-elevated)]]="highlightedColIdx() === i"
                class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
              >
                <span class="truncate font-mono font-medium">{{ col.name }}</span>
                <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                  {{ col.type }}
                </span>
              </button>
            } @empty {
              <div class="px-2.5 py-3 text-center text-[var(--text-muted)]">
                No matching columns.
              </div>
            }
          </div>

          <div class="border-t border-[var(--border-subtle)] p-1">
            <button
              type="button"
              (click)="switchToRawWhereFromPopover()"
              class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left font-medium text-[var(--accent)] hover:bg-[var(--bg-elevated)]"
            >
              <span class="inline-flex items-center gap-1.5">
                <svg lucideCode [size]="13"></svg>
                <span>Raw SQL WHERE clause...</span>
              </span>
              <span class="font-mono text-[10px] text-[var(--text-muted)]">SQL</span>
            </button>
          </div>
        } @else {
            <!-- Step 2: Operator, Combiner (OR/AND), Multi-Values -->
            <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-2">
              <div class="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  (click)="backToColumns()"
                  title="Choose another column"
                  aria-label="Back to column list"
                  class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  <svg lucideArrowLeft [size]="13"></svg>
                </button>
                <span class="truncate font-mono font-semibold">{{ draftColumn() }}</span>
              </div>
              <button
                type="button"
                (click)="closeAddPopover()"
                aria-label="Close filter popover"
                class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                <svg lucideX [size]="13"></svg>
              </button>
            </div>

            <div class="space-y-2.5 p-2.5">
              <div class="flex items-center gap-2">
                <select
                  [ngModel]="draftOp()"
                  (ngModelChange)="onDraftOpChange($event)"
                  name="draftFilterOp"
                  aria-label="Filter operator"
                  class="h-7 min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-xs"
                >
                  @for (opDef of operatorCatalog; track opDef.op) {
                    <option [value]="opDef.op">{{ opDef.singleLabel }}</option>
                  }
                </select>

                @if (!isUnary(draftOp())) {
                  <div
                    role="group"
                    aria-label="Multi-value match mode"
                    class="inline-flex shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[10px]"
                  >
                    <button
                      type="button"
                      (click)="setDraftCombiner('OR')"
                      [class.bg-[var(--bg-panel)]]="draftCombiner() === 'OR'"
                      [class.font-semibold]="draftCombiner() === 'OR'"
                      [class.text-[var(--accent)]]="draftCombiner() === 'OR'"
                      title="Match ANY of the values (OR)"
                      class="rounded px-2 py-0.5"
                    >
                      OR
                    </button>
                    <button
                      type="button"
                      (click)="setDraftCombiner('AND')"
                      [class.bg-[var(--bg-panel)]]="draftCombiner() === 'AND'"
                      [class.font-semibold]="draftCombiner() === 'AND'"
                      [class.text-[var(--accent)]]="draftCombiner() === 'AND'"
                      title="Match ALL of the values (AND)"
                      class="rounded px-2 py-0.5"
                    >
                      AND
                    </button>
                  </div>
                }
              </div>

              @if (!isUnary(draftOp())) {
                @if (draftValues().length > 0) {
                  <div class="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                    @for (v of draftValues(); track $index; let vi = $index) {
                      <span class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px]">
                        <span class="max-w-44 truncate">{{ formatDisplayVal(v) }}</span>
                        <button
                          type="button"
                          (click)="removeDraftValue(vi)"
                          aria-label="Remove draft value"
                          class="text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
                        >
                          <svg lucideX [size]="11"></svg>
                        </button>
                      </span>
                    }
                  </div>
                }

                <div class="flex gap-1.5">
                  <input
                    #addValueInput
                    [ngModel]="draftInputText()"
                    (ngModelChange)="draftInputText.set($event)"
                    (keydown)="onDraftInputKeydown($event)"
                    name="draftFilterInput"
                    type="text"
                    placeholder="Type value, Enter to add..."
                    aria-label="Filter value"
                    class="h-7 min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    (click)="addDraftValue()"
                    title="Add value to list"
                    class="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium hover:opacity-85"
                  >
                    <svg lucidePlus [size]="12"></svg>
                    <span>Add</span>
                  </button>
                </div>

                @let colSuggestions = distinctValuesForColumn(draftColumn());
                @if (colSuggestions.length > 0) {
                  <div class="border-t border-[var(--border-subtle)] pt-1.5">
                    <div class="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Quick pick from page
                    </div>
                    <div class="max-h-36 space-y-0.5 overflow-y-auto">
                      @for (s of colSuggestions; track s) {
                        @let checked = draftValues().includes(s);
                        <button
                          type="button"
                          (click)="toggleDraftSuggestedValue(s)"
                          class="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left font-mono text-[11px] hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="truncate">{{ formatDisplayVal(s) }}</span>
                          @if (checked) {
                            <svg lucideCheck [size]="12" class="shrink-0 text-[var(--accent)]"></svg>
                          }
                        </button>
                      }
                    </div>
                  </div>
                }

                <div class="flex justify-end gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                  <button
                    type="button"
                    (click)="closeAddPopover()"
                    class="h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    (click)="applyDraftFilter()"
                    [disabled]="draftValues().length === 0 && draftInputText() === ''"
                    class="h-7 rounded bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
                  >
                    Apply Filter
                  </button>
                </div>
              }
            </div>
          }
        </div>
      </ng-template>
  `,
})
export class TableFilterBarComponent {
  readonly columns = input.required<ColumnInfo[]>();
  readonly filters = input.required<RowFilter[]>();
  readonly groupBy = input<GroupBySpec[]>([]);
  readonly aggregates = input<GroupAggregate[]>([]);
  readonly rawSelect = input<string>('');
  readonly rawWhere = input<string>('');
  readonly tableName = input<string>('');
  readonly dialect = input<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>('mysql');
  readonly editorSchema = input<Record<string, readonly string[]>>({});
  readonly dark = input<boolean>(false);
  readonly pageColumns = input<ResultColumn[]>([]);
  readonly pageRows = input<unknown[][]>([]);
  readonly fkHints = input<Record<string, Record<string, string>>>({});
  readonly triggerOrigin = input<CdkOverlayOrigin | undefined>(undefined);

  readonly filtersChange = output<RowFilter[]>();
  readonly groupByChange = output<GroupBySpec[]>();
  readonly aggregatesChange = output<GroupAggregate[]>();
  readonly rawSelectChange = output<string>();
  readonly rawWhereChange = output<string>();

  private readonly colSearchInputRef = viewChild<ElementRef<HTMLInputElement>>('colSearchInput');
  private readonly addValueInputRef = viewChild<ElementRef<HTMLInputElement>>('addValueInput');
  private readonly chipValueInputRef = viewChild<ElementRef<HTMLInputElement>>('chipValueInput');
  private readonly rawSelectInputRef = viewChild<SqlClauseInputComponent>('rawSelectInput');
  private readonly rawWhereInputRef = viewChild<SqlClauseInputComponent>('rawWhereInput');

  readonly operatorCatalog = FILTER_OPERATORS;
  readonly positions = DROPDOWN_POSITIONS;

  // Raw SQL SELECT / WHERE bar state
  readonly rawSelectOpen = signal(false);
  readonly rawSelectDraft = signal('');
  readonly rawWhereOpen = signal(false);
  readonly rawWhereDraft = signal('');
  readonly hasVisibleRow = computed(
    () =>
      this.filters().length > 0 ||
      this.groupBy().length > 0 ||
      this.rawSelectOpen() ||
      this.rawSelect().trim().length > 0 ||
      this.rawWhereOpen() ||
      this.rawWhere().trim().length > 0
  );

  constructor() {
    effect(() => {
      this.rawSelectDraft.set(this.rawSelect());
    });
    effect(() => {
      this.rawWhereDraft.set(this.rawWhere());
    });
  }

  // Add-filter popover state
  readonly addPopoverOpen = signal(false);
  readonly addStep = signal<'column' | 'value'>('column');
  readonly columnQuery = signal('');
  readonly highlightedColIdx = signal(0);
  readonly draftColumn = signal('');
  readonly draftOp = signal('=');
  readonly draftCombiner = signal<'OR' | 'AND'>('OR');
  readonly draftValues = signal<string[]>([]);
  private combinerManuallyChosen = false;
  readonly draftInputText = signal('');

  // Chip inline edit popovers
  readonly editingChipOpIdx = signal<number | null>(null);
  readonly editingChipValIdx = signal<number | null>(null);
  readonly editingTokenIdx = signal<number | null>(null);
  private pendingOperatorOverride: string | null = null;
  readonly chipInputText = signal('');

  readonly filteredColumns = computed(() => {
    const q = this.columnQuery().trim().toLowerCase();
    const cols = this.columns();
    if (!q) {
      return cols;
    }
    return cols.filter((c) => c.name.toLowerCase().includes(q));
  });

  private getOperatorDef(op: string): FilterOperatorDef {
    const upper = op.trim().toUpperCase();
    return (
      FILTER_OPERATORS.find((o) => o.op === upper) ?? {
        op: upper || '=',
        singleLabel: upper || 'is',
        multiOrLabel: upper || 'is any of',
        multiAndLabel: upper || 'is all of',
        defaultCombiner: 'OR',
      }
    );
  }

  isUnary(op: string): boolean {
    return !!this.getOperatorDef(op).unary;
  }

  getFKHint(colName: string, val: string): string | null {
    const colMap = this.fkHints()[colName];
    if (!colMap) {
      return null;
    }
    const hint = colMap[val];
    return hint !== undefined && hint !== '' ? hint : null;
  }

  formatChipTooltip(filter: RowFilter): string {
    const comb = this.getCombiner(filter);
    const parts = this.getValues(filter).map((v) => {
      const hint = this.getFKHint(filter.column, v);
      return hint ? `${v} (${hint})` : v;
    });
    if (filter.includeNull) {
      parts.push('(NULL)');
    }
    return parts.join(` ${comb} `);
  }

  getValues(filter: RowFilter): string[] {
    if (filter.values && filter.values.length > 0) {
      return filter.values;
    }
    if (filter.value !== undefined && !(filter.includeNull && filter.value === '')) {
      return [filter.value];
    }
    return [];
  }

  getCombiner(filter: RowFilter): 'OR' | 'AND' {
    if (filter.combiner === 'AND' || filter.combiner === 'OR') {
      return filter.combiner;
    }
    return this.getOperatorDef(filter.operator).defaultCombiner;
  }

  operatorChipLabel(filter: RowFilter): string {
    const def = this.getOperatorDef(filter.operator);
    if (def.unary) {
      return def.singleLabel;
    }
    const vals = this.getValues(filter);
    if (vals.length <= 1) {
      return def.singleLabel;
    }
    return this.getCombiner(filter) === 'AND' ? def.multiAndLabel : def.multiOrLabel;
  }

  activeChipOpLabel(filter: RowFilter): string {
    return this.getOperatorDef(this.pendingOperatorOverride ?? filter.operator).singleLabel;
  }

  formatDisplayVal(val: string): string {
    return val === '' ? '""' : val;
  }

  distinctValuesForColumn(colName: string): string[] {
    const cols = this.pageColumns();
    const colIdx = cols.findIndex((c) => c.name === colName);
    if (colIdx === -1) {
      return [];
    }
    const col = cols[colIdx];
    if (col.isBinary) {
      return [];
    }
    const rows = this.pageRows();
    const seen = new Set<string>();
    for (const row of rows) {
      const raw = row[colIdx];
      if (raw === null || raw === undefined) {
        continue;
      }
      const str =
        typeof raw === 'string'
          ? raw
          : typeof raw === 'number' || typeof raw === 'boolean'
            ? String(raw)
            : JSON.stringify(raw);
      seen.add(str);
      if (seen.size >= 20) {
        break;
      }
    }
    return Array.from(seen);
  }

  // ---- Add Filter Popover ----

  toggleAddPopover(): void {
    if (this.addPopoverOpen()) {
      this.closeAddPopover();
      return;
    }
    this.closeAllPopovers();
    this.addStep.set('column');
    this.columnQuery.set('');
    this.highlightedColIdx.set(0);
    this.addPopoverOpen.set(true);
    setTimeout(() => this.colSearchInputRef()?.nativeElement.focus(), 0);
  }

  closeAddPopover(): void {
    this.addPopoverOpen.set(false);
  }

  openRawSelect(): void {
    this.closeAllPopovers();
    this.rawSelectOpen.set(true);
    setTimeout(() => this.rawSelectInputRef()?.focus(), 0);
  }

  toggleRawSelect(): void {
    if (this.rawSelectOpen() && this.rawSelect().trim() === '' && this.rawSelectDraft().trim() === '') {
      this.rawSelectOpen.set(false);
      return;
    }
    this.openRawSelect();
  }

  applyRawSelect(): void {
    const trimmed = this.rawSelectDraft().trim();
    this.rawSelectDraft.set(trimmed);
    if (!trimmed) {
      this.clearRawSelect();
      return;
    }
    this.rawSelectOpen.set(true);
    this.rawSelectChange.emit(trimmed);
  }

  clearRawSelect(): void {
    const hadActive = this.rawSelect().trim() !== '';
    this.rawSelectDraft.set('');
    this.rawSelectOpen.set(false);
    if (hadActive) {
      this.rawSelectChange.emit('');
    }
  }

  onRawSelectEscape(): void {
    if (this.rawSelect().trim() === '' && this.rawSelectDraft().trim() === '') {
      this.rawSelectOpen.set(false);
    } else {
      this.rawSelectDraft.set(this.rawSelect());
    }
  }

  openRawWhere(): void {
    this.closeAllPopovers();
    this.rawWhereOpen.set(true);
    setTimeout(() => this.rawWhereInputRef()?.focus(), 0);
  }

  toggleRawWhere(): void {
    if (this.rawWhereOpen() && this.rawWhere().trim() === '' && this.rawWhereDraft().trim() === '') {
      this.rawWhereOpen.set(false);
      return;
    }
    this.openRawWhere();
  }

  switchToRawWhereFromPopover(): void {
    this.closeAddPopover();
    this.openRawWhere();
  }

  applyRawWhere(): void {
    const trimmed = this.rawWhereDraft().trim();
    this.rawWhereDraft.set(trimmed);
    if (!trimmed) {
      this.clearRawWhere();
      return;
    }
    this.rawWhereOpen.set(true);
    this.rawWhereChange.emit(trimmed);
  }

  clearRawWhere(): void {
    const hadActive = this.rawWhere().trim() !== '';
    this.rawWhereDraft.set('');
    this.rawWhereOpen.set(false);
    if (hadActive) {
      this.rawWhereChange.emit('');
    }
  }

  onRawWhereEscape(): void {
    if (this.rawWhere().trim() === '' && this.rawWhereDraft().trim() === '') {
      this.rawWhereOpen.set(false);
    } else {
      this.rawWhereDraft.set(this.rawWhere());
    }
  }

  resetUiState(): void {
    this.closeAllPopovers();
    this.rawSelectOpen.set(false);
    this.rawSelectDraft.set('');
    this.rawWhereOpen.set(false);
    this.rawWhereDraft.set('');
  }

  onColumnQueryChange(val: string): void {
    this.columnQuery.set(val);
    this.highlightedColIdx.set(0);
  }

  onColumnSearchKeydown(event: KeyboardEvent): void {
    const list = this.filteredColumns();
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeAddPopover();
      return;
    }
    if (list.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.highlightedColIdx.update((i) => (i + 1) % list.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.highlightedColIdx.update((i) => (i - 1 + list.length) % list.length);
    } else if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      const target = list[this.highlightedColIdx()];
      if (target) {
        this.selectColumnForAdd(target.name);
      }
    }
  }

  selectColumnForAdd(colName: string): void {
    this.draftColumn.set(colName);
    this.draftOp.set('=');
    this.draftCombiner.set('OR');
    this.combinerManuallyChosen = false;
    this.draftValues.set([]);
    this.draftInputText.set('');
    this.addStep.set('value');
    setTimeout(() => this.addValueInputRef()?.nativeElement.focus(), 0);
  }

  backToColumns(): void {
    this.addStep.set('column');
    setTimeout(() => this.colSearchInputRef()?.nativeElement.focus(), 0);
  }

  onDraftOpChange(nextOp: string): void {
    this.draftOp.set(nextOp);
    const def = this.getOperatorDef(nextOp);
    if (def.unary) {
      this.emitNewFilter({
        column: this.draftColumn(),
        operator: def.op,
      });
      this.closeAddPopover();
      return;
    }
    if (!this.combinerManuallyChosen) {
      this.draftCombiner.set(def.defaultCombiner);
    }
    setTimeout(() => this.addValueInputRef()?.nativeElement.focus(), 0);
  }

  setDraftCombiner(comb: 'OR' | 'AND'): void {
    this.combinerManuallyChosen = true;
    this.draftCombiner.set(comb);
  }

  addDraftValue(): void {
    const val = this.draftInputText();
    if (val === '' && this.draftValues().length > 0) {
      return;
    }
    this.draftValues.update((curr) => (curr.includes(val) ? curr : [...curr, val]));
    this.draftInputText.set('');
    queueMicrotask(() => this.addValueInputRef()?.nativeElement.focus());
  }

  removeDraftValue(index: number): void {
    this.draftValues.update((curr) => curr.filter((_, i) => i !== index));
  }

  toggleDraftSuggestedValue(val: string): void {
    this.draftValues.update((curr) =>
      curr.includes(val) ? curr.filter((v) => v !== val) : [...curr, val]
    );
  }

  onDraftInputKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeAddPopover();
      return;
    }
    if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      const inputVal = this.draftInputText();
      if ((event.metaKey || event.ctrlKey) && (inputVal !== '' || this.draftValues().length > 0)) {
        this.applyDraftFilter();
        return;
      }
      if (inputVal !== '') {
        this.addDraftValue();
      } else if (this.draftValues().length > 0) {
        this.applyDraftFilter();
      }
    }
  }

  applyDraftFilter(): void {
    const vals = [...this.draftValues()];
    const inputVal = this.draftInputText();
    if (inputVal !== '' && !vals.includes(inputVal)) {
      vals.push(inputVal);
    }
    if (vals.length === 0) {
      return;
    }
    this.emitNewFilter({
      column: this.draftColumn(),
      operator: this.draftOp(),
      value: vals[0],
      values: vals,
      combiner: this.draftCombiner(),
    });
    this.closeAddPopover();
  }

  private emitNewFilter(newFilter: RowFilter): void {
    this.filtersChange.emit([...this.filters(), newFilter]);
  }

  // ---- Existing Chip Actions ----

  closeAllPopovers(): void {
    this.addPopoverOpen.set(false);
    this.editingChipOpIdx.set(null);
    this.editingChipValIdx.set(null);
    this.editingTokenIdx.set(null);
    this.pendingOperatorOverride = null;
  }

  onChipOpDetach(chipIdx: number): void {
    if (this.editingChipOpIdx() === chipIdx) {
      this.editingChipOpIdx.set(null);
    }
  }

  onChipValDetach(chipIdx: number): void {
    if (this.editingChipValIdx() === chipIdx) {
      this.editingChipValIdx.set(null);
      this.editingTokenIdx.set(null);
      this.pendingOperatorOverride = null;
    }
  }

  toggleChipOperator(chipIdx: number): void {
    if (this.editingChipOpIdx() === chipIdx) {
      this.editingChipOpIdx.set(null);
      return;
    }
    this.closeAllPopovers();
    this.editingChipOpIdx.set(chipIdx);
  }

  changeChipOperator(chipIdx: number, nextOp: string): void {
    this.editingChipOpIdx.set(null);
    const list = this.filters();
    const curr = list[chipIdx];
    if (!curr) {
      return;
    }
    const def = this.getOperatorDef(nextOp);
    if (def.unary) {
      this.pendingOperatorOverride = null;
      this.updateFilterAt(chipIdx, {
        column: curr.column,
        operator: def.op,
      });
      return;
    }

    const vals = this.getValues(curr);
    if (vals.length === 0) {
      // Transitioning from unary NULL check to value operator: ask for value first.
      this.pendingOperatorOverride = def.op;
      this.editingTokenIdx.set(null);
      this.chipInputText.set('');
      this.editingChipValIdx.set(chipIdx);
      setTimeout(() => this.chipValueInputRef()?.nativeElement.focus(), 0);
      return;
    }

    const next: RowFilter = {
      ...curr,
      operator: def.op,
      value: vals[0],
      values: vals,
      combiner: curr.combiner ?? def.defaultCombiner,
    };
    if (def.op !== '=' && def.op !== '!=') {
      delete next.includeNull;
    }
    this.updateFilterAt(chipIdx, next);
  }

  openChipValues(chipIdx: number): void {
    if (this.editingChipValIdx() === chipIdx) {
      this.editingChipValIdx.set(null);
      this.editingTokenIdx.set(null);
      this.pendingOperatorOverride = null;
      return;
    }
    this.closeAllPopovers();
    const curr = this.filters()[chipIdx];
    const vals = curr ? this.getValues(curr) : [];
    const prefillSingle = vals.length === 1 && !curr?.includeNull;
    if (prefillSingle) {
      this.editingTokenIdx.set(0);
      this.chipInputText.set(vals[0]);
    } else {
      this.editingTokenIdx.set(null);
      this.chipInputText.set('');
    }
    this.editingChipValIdx.set(chipIdx);
    setTimeout(() => {
      const el = this.chipValueInputRef()?.nativeElement;
      if (!el) {
        return;
      }
      el.focus();
      if (prefillSingle) {
        el.select();
      }
    }, 0);
  }

  startEditChipToken(valIdx: number, val: string): void {
    if (this.editingTokenIdx() === valIdx) {
      this.cancelEditChipToken();
      return;
    }
    this.editingTokenIdx.set(valIdx);
    this.chipInputText.set(val);
    setTimeout(() => {
      const el = this.chipValueInputRef()?.nativeElement;
      el?.focus();
      el?.select();
    }, 0);
  }

  cancelEditChipToken(): void {
    this.editingTokenIdx.set(null);
    this.chipInputText.set('');
    queueMicrotask(() => this.chipValueInputRef()?.nativeElement.focus());
  }

  submitChipValue(chipIdx: number): void {
    const tokenIdx = this.editingTokenIdx();
    if (tokenIdx === null) {
      this.appendChipValue(chipIdx);
      return;
    }
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const vals = this.getValues(curr);
    if (tokenIdx < 0 || tokenIdx >= vals.length) {
      this.editingTokenIdx.set(null);
      this.appendChipValue(chipIdx);
      return;
    }
    const nextVal = this.chipInputText();
    const isSingleOnly = vals.length === 1 && !curr.includeNull;
    if (vals[tokenIdx] === nextVal) {
      if (isSingleOnly) {
        this.closeAllPopovers();
      } else {
        this.editingTokenIdx.set(null);
        this.chipInputText.set('');
        queueMicrotask(() => this.chipValueInputRef()?.nativeElement.focus());
      }
      return;
    }

    const nextVals = vals.filter((v, idx) => idx === tokenIdx || v !== nextVal);
    const updatedIdx = vals.slice(0, tokenIdx).filter((v) => v !== nextVal).length;
    nextVals[updatedIdx] = nextVal;

    const op = this.pendingOperatorOverride ?? curr.operator;
    this.pendingOperatorOverride = null;
    const upperOp = op.trim().toUpperCase();
    this.updateFilterAt(chipIdx, {
      column: curr.column,
      operator: op,
      value: nextVals[0],
      values: nextVals,
      combiner: curr.combiner ?? this.getOperatorDef(op).defaultCombiner,
      ...(curr.includeNull && (upperOp === '=' || upperOp === '!=') ? { includeNull: true } : {}),
    });

    if (isSingleOnly) {
      this.closeAllPopovers();
    } else {
      this.editingTokenIdx.set(null);
      this.chipInputText.set('');
      queueMicrotask(() => this.chipValueInputRef()?.nativeElement.focus());
    }
  }

  toggleChipCombiner(event: MouseEvent, chipIdx: number): void {
    event.stopPropagation();
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const nextComb = this.getCombiner(curr) === 'OR' ? 'AND' : 'OR';
    this.setChipCombiner(chipIdx, nextComb);
  }

  setChipCombiner(chipIdx: number, comb: 'OR' | 'AND'): void {
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const vals = this.getValues(curr);
    this.updateFilterAt(chipIdx, {
      ...curr,
      value: vals[0] ?? '',
      values: vals,
      combiner: comb,
    });
  }

  appendChipValue(chipIdx: number): void {
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const nextVal = this.chipInputText();
    const vals = this.getValues(curr);
    if (nextVal === '' && vals.length > 0) {
      return;
    }
    if (vals.includes(nextVal)) {
      this.chipInputText.set('');
      return;
    }
    const nextVals = [...vals, nextVal];
    const op = this.pendingOperatorOverride ?? curr.operator;
    this.pendingOperatorOverride = null;
    this.chipInputText.set('');
    const upperOp = op.trim().toUpperCase();
    this.updateFilterAt(chipIdx, {
      column: curr.column,
      operator: op,
      value: nextVals[0],
      values: nextVals,
      combiner: curr.combiner ?? this.getOperatorDef(op).defaultCombiner,
      ...(curr.includeNull && (upperOp === '=' || upperOp === '!=') ? { includeNull: true } : {}),
    });
    queueMicrotask(() => this.chipValueInputRef()?.nativeElement.focus());
  }

  removeChipValue(chipIdx: number, valIdx: number): void {
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const editingIdx = this.editingTokenIdx();
    if (editingIdx !== null) {
      if (editingIdx === valIdx) {
        this.editingTokenIdx.set(null);
        this.chipInputText.set('');
      } else if (editingIdx > valIdx) {
        this.editingTokenIdx.set(editingIdx - 1);
      }
    }
    const nextVals = this.getValues(curr).filter((_, i) => i !== valIdx);
    if (nextVals.length === 0) {
      if (curr.includeNull) {
        this.updateFilterAt(chipIdx, {
          column: curr.column,
          operator: 'IS NULL',
        });
        return;
      }
      this.closeAllPopovers();
      this.removeFilter(chipIdx);
      return;
    }
    this.updateFilterAt(chipIdx, {
      ...curr,
      value: nextVals[0],
      values: nextVals,
      combiner: this.getCombiner(curr),
    });
  }

  removeChipIncludeNull(chipIdx: number): void {
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const vals = this.getValues(curr);
    if (vals.length === 0) {
      this.closeAllPopovers();
      this.removeFilter(chipIdx);
      return;
    }
    const next: RowFilter = {
      ...curr,
      value: vals[0],
      values: vals,
      combiner: this.getCombiner(curr),
    };
    delete next.includeNull;
    this.updateFilterAt(chipIdx, next);
  }

  toggleChipSuggestedValue(chipIdx: number, val: string): void {
    const curr = this.filters()[chipIdx];
    if (!curr) {
      return;
    }
    const vals = this.getValues(curr);
    const exists = vals.includes(val);
    const nextVals = exists ? vals.filter((v) => v !== val) : [...vals, val];
    if (nextVals.length === 0) {
      if (curr.includeNull) {
        this.updateFilterAt(chipIdx, {
          column: curr.column,
          operator: 'IS NULL',
        });
        return;
      }
      this.closeAllPopovers();
      this.removeFilter(chipIdx);
      return;
    }
    const op = this.pendingOperatorOverride ?? curr.operator;
    this.pendingOperatorOverride = null;
    const upperOp = op.trim().toUpperCase();
    this.updateFilterAt(chipIdx, {
      column: curr.column,
      operator: op,
      value: nextVals[0],
      values: nextVals,
      combiner: curr.combiner ?? this.getOperatorDef(op).defaultCombiner,
      ...(curr.includeNull && (upperOp === '=' || upperOp === '!=') ? { includeNull: true } : {}),
    });
  }

  onChipInputKeydown(event: KeyboardEvent, chipIdx: number): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeAllPopovers();
      return;
    }
    if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      this.submitChipValue(chipIdx);
    }
  }

  removeFilter(chipIdx: number): void {
    this.closeAllPopovers();
    this.filtersChange.emit(this.filters().filter((_, i) => i !== chipIdx));
  }

  isDateColumn(colName: string): boolean {
    const col = this.columns().find((c) => c.name === colName);
    return col ? isDateColumnType(col.type) : false;
  }

  granularityLabel(gran: DateGroupGranularity | undefined): string {
    return formatGranularityLabel(gran);
  }

  cycleGroupGranularity(index: number): void {
    const order: (DateGroupGranularity | undefined)[] = ['day', 'month', 'year', undefined];
    const next = this.groupBy().map((g, i) => {
      if (i !== index) {
        return g;
      }
      const pos = order.indexOf(g.granularity);
      const nextGran = order[(pos + 1) % order.length];
      return nextGran ? { column: g.column, granularity: nextGran } : { column: g.column };
    });
    this.groupByChange.emit(next);
  }

  removeGroupBy(index: number): void {
    const next = this.groupBy().filter((_, i) => i !== index);
    this.groupByChange.emit(next);
    if (next.length === 0 && this.aggregates().length > 0) {
      this.aggregatesChange.emit([]);
    }
  }

  removeAggregate(index: number): void {
    this.aggregatesChange.emit(this.aggregates().filter((_, i) => i !== index));
  }

  clearAll(): void {
    this.closeAllPopovers();
    if (this.filters().length > 0) {
      this.filtersChange.emit([]);
    }
    if (this.groupBy().length > 0) {
      this.groupByChange.emit([]);
    }
    if (this.aggregates().length > 0) {
      this.aggregatesChange.emit([]);
    }
    this.clearRawSelect();
    this.clearRawWhere();
  }

  private updateFilterAt(index: number, updated: RowFilter): void {
    const next = this.filters().map((f, i) => (i === index ? updated : f));
    this.filtersChange.emit(next);
  }
}
