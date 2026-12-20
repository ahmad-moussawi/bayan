import { Clipboard } from '@angular/cdk/clipboard';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideArrowUpRight,
  LucideBookmark,
  LucideBookmarkCheck,
  LucideBraces,
  LucideCheck,
  LucideChevronDown,
  LucideChevronLeft,
  LucideChevronRight,
  LucideCode,
  LucideColumns3,
  LucideCopy,
  LucideLayers,
  LucideListFilter,
  LucideLoaderCircle,
  LucidePlus,
  LucideRedo2,
  LucideRefreshCw,
  LucideRotateCcw,
  LucideSave,
  LucideTable,
  LucideTrash2,
  LucideUndo2,
} from '@lucide/angular';
import {
  AlterTableRequest,
  ColumnInfo,
  GroupAggregate,
  GroupBySpec,
  ResultColumn,
  RelatedTableInfo,
  RowFilter,
  RowPage,
  SavedTableFilter,
  SavedTableFilterState,
  TableSchema,
} from '../../core/models/database.model';
import {
  AuthService,
  extractApiError,
  isConnectionDroppedMessage,
} from '../../core/services/auth.service';
import { ConnectionStoreService, buildLoginRequest } from '../../core/services/connection-store.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  SavedTableFilterService,
  cloneFilterState,
  summarizeFilterState,
} from '../../core/services/saved-table-filter.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import {
  CellEditorKind,
  fromBooleanSelection,
  fromHtmlDateTimeValue,
  parseEnumValues,
  parseTsvMatrix,
  resolveCellEditorKind,
  toBooleanSelection,
  toHtmlDateTimeValue,
  toHtmlDateValue,
  toHtmlTimeValue,
} from './cell-editor.utils';
import { ColumnFilterPopoverComponent } from './column-filter-popover.component';
import { GroupByPopoverComponent } from './group-by-popover.component';
import {
  buildGroupDrillDownFilters,
  formatGroupByLabel,
  isAggregateRawSelect,
} from './group-by.utils';
import { RowInspectorComponent } from './row-inspector.component';
import { AutocompleteInputComponent, AutocompleteOption } from '../../shared/autocomplete-input.component';
import { JsonResultViewerComponent } from '../../shared/json-result-viewer.component';
import { rowsToJsonObjects } from '../../shared/json-result.utils';
import { SqlPreviewComponent } from '../../shared/sql-preview.component';
import { WorkspaceBreadcrumbComponent } from '../../shared/workspace-breadcrumb.component';
import { TableFilterBarComponent } from './table-filter-bar.component';
import { TableOperationsComponent } from './table-operations.component';

interface EditingCell {
  rowIndex: number;
  colIndex: number;
}

interface PendingCellEdit {
  rowIndex: number;
  colIndex: number;
  columnName: string;
  origValue: unknown;
  newValue: string | null;
}

interface InsertFieldState {
  column: ColumnInfo;
  isNull: boolean;
  value: string;
}

interface ExpandedGroupState {
  expanded: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  page: number;
  pageSize: number;
  totalRows: number;
  columns: ResultColumn[];
  rows: unknown[][];
  primaryKey: string[];
}

const NULL_SENTINEL = '__BAYAN_NULL__';

const MULTILINE_POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
];

@Component({
  selector: 'app-table-browser',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    FormsModule,
    WorkspaceBreadcrumbComponent,
    AutocompleteInputComponent,
    SqlPreviewComponent,
    JsonResultViewerComponent,
    RowInspectorComponent,
    ColumnFilterPopoverComponent,
    GroupByPopoverComponent,
    TableFilterBarComponent,
    TableOperationsComponent,
    LucideRefreshCw,
    LucidePlus,
    LucideTrash2,
    LucideArrowUp,
    LucideArrowDown,
    LucideArrowUpRight,
    LucideBookmark,
    LucideBookmarkCheck,
    LucideBraces,
    LucideCheck,
    LucideChevronDown,
    LucideChevronLeft,
    LucideChevronRight,
    LucideCode,
    LucideColumns3,
    LucideCopy,
    LucideLayers,
    LucideListFilter,
    LucideLoaderCircle,
    LucideTable,
    LucideUndo2,
    LucideRedo2,
    LucideSave,
    LucideRotateCcw,
  ],
  template: `
    <div (keydown)="onHostKeydown($event)" class="flex h-full flex-col overflow-hidden">
      <app-workspace-breadcrumb
        [tabId]="tabId()"
        [database]="database()"
        [schemaName]="schemaName() || undefined"
        [table]="table()"
      >
        @if (subView() === 'data') {
          <div breadcrumb-actions class="flex items-center gap-1.5">
            <div
              role="group"
              aria-label="Data view mode"
              data-testid="table-view-mode-toggle"
              class="inline-flex h-6 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
            >
              <button
                type="button"
                data-testid="table-view-grid-btn"
                (click)="setDataViewMode('grid')"
                [attr.aria-pressed]="dataViewMode() === 'grid'"
                [class.bg-[var(--bg-panel)]]="dataViewMode() === 'grid'"
                [class.text-[var(--text-primary)]]="dataViewMode() === 'grid'"
                [class.font-semibold]="dataViewMode() === 'grid'"
                [class.shadow-[var(--shadow-xs)]]="dataViewMode() === 'grid'"
                [class.text-[var(--text-muted)]]="dataViewMode() !== 'grid'"
                title="Grid view"
                class="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] hover:text-[var(--text-primary)]"
              >
                <svg lucideTable [size]="11"></svg>
                <span>Grid</span>
              </button>
              <button
                type="button"
                data-testid="table-view-json-btn"
                (click)="setDataViewMode('json')"
                [attr.aria-pressed]="dataViewMode() === 'json'"
                [class.bg-[var(--bg-panel)]]="dataViewMode() === 'json'"
                [class.text-[var(--accent)]]="dataViewMode() === 'json'"
                [class.font-semibold]="dataViewMode() === 'json'"
                [class.shadow-[var(--shadow-xs)]]="dataViewMode() === 'json'"
                [class.text-[var(--text-muted)]]="dataViewMode() !== 'json'"
                title="JSON view"
                class="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] hover:text-[var(--text-primary)]"
              >
                <svg lucideBraces [size]="11"></svg>
                <span>JSON</span>
              </button>
            </div>

            <button
              type="button"
              cdkOverlayOrigin
              #filterTrigger="cdkOverlayOrigin"
              data-testid="breadcrumb-filter-btn"
              (click)="toggleFilterPopover()"
              [attr.aria-expanded]="filterBarRef()?.addPopoverOpen() ?? false"
              [class.border-[var(--accent)]]="activeFilters().length > 0"
              [class.bg-[var(--accent)]/10]="activeFilters().length > 0"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideListFilter [size]="12" class="text-[var(--text-muted)]"></svg>
              <span>Filter</span>
              @if (activeFilters().length > 0) {
                <span class="rounded bg-[var(--accent)] px-1 font-mono text-[10px] font-bold text-white dark:text-slate-950">
                  {{ activeFilters().length }}
                </span>
              }
            </button>

            <button
              type="button"
              cdkOverlayOrigin
              #groupByTrigger="cdkOverlayOrigin"
              data-testid="breadcrumb-group-by-btn"
              (click)="toggleGroupByPopover()"
              [attr.aria-expanded]="groupByPopoverOpen()"
              [class.border-indigo-500/60]="activeGroupBy().length > 0"
              [class.bg-indigo-500/10]="activeGroupBy().length > 0"
              [class.text-indigo-700]="activeGroupBy().length > 0"
              [class.dark:text-indigo-300]="activeGroupBy().length > 0"
              title="Group rows by column (with Day / Month / Year for dates)"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideLayers [size]="12" [class.text-indigo-600]="activeGroupBy().length > 0" [class.dark:text-indigo-300]="activeGroupBy().length > 0" [class.text-[var(--text-muted)]]="activeGroupBy().length === 0"></svg>
              <span>Group</span>
              @if (activeGroupBy().length > 0) {
                <span class="rounded bg-indigo-600 px-1 font-mono text-[10px] font-bold text-white dark:bg-indigo-400 dark:text-slate-950">
                  {{ activeGroupBy().length }}
                </span>
              }
            </button>

            <ng-template
              cdkConnectedOverlay
              [cdkConnectedOverlayOrigin]="groupByTrigger"
              [cdkConnectedOverlayOpen]="groupByPopoverOpen()"
              [cdkConnectedOverlayHasBackdrop]="true"
              cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
              [cdkConnectedOverlayPositions]="columnFilterPositions"
              (backdropClick)="closeGroupByPopover()"
              (detach)="closeGroupByPopover()"
            >
              <app-group-by-popover
                [columns]="schema()?.columns ?? []"
                [groupBy]="activeGroupBy()"
                [aggregates]="activeAggregates()"
                (groupByChange)="onGroupByChange($event)"
                (aggregatesChange)="onAggregatesChange($event)"
                (closePopover)="closeGroupByPopover()"
              />
            </ng-template>

            <button
              type="button"
              data-testid="breadcrumb-raw-select-btn"
              (click)="toggleRawSelectBar()"
              [attr.aria-pressed]="activeRawSelect().trim().length > 0 || (filterBarRef()?.rawSelectOpen() ?? false)"
              [class.border-[var(--accent)]]="activeRawSelect().trim().length > 0 || (filterBarRef()?.rawSelectOpen() ?? false)"
              [class.bg-[var(--accent)]/10]="activeRawSelect().trim().length > 0 || (filterBarRef()?.rawSelectOpen() ?? false)"
              [class.text-[var(--accent)]]="activeRawSelect().trim().length > 0 || (filterBarRef()?.rawSelectOpen() ?? false)"
              title="Customize projected columns with raw SQL SELECT clause"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <svg lucideColumns3 [size]="12"></svg>
              <span>SELECT</span>
            </button>

            <button
              type="button"
              data-testid="breadcrumb-raw-where-btn"
              (click)="toggleRawWhereBar()"
              [attr.aria-pressed]="activeRawWhere().trim().length > 0 || (filterBarRef()?.rawWhereOpen() ?? false)"
              [class.border-[var(--accent)]]="activeRawWhere().trim().length > 0 || (filterBarRef()?.rawWhereOpen() ?? false)"
              [class.bg-[var(--accent)]/10]="activeRawWhere().trim().length > 0 || (filterBarRef()?.rawWhereOpen() ?? false)"
              [class.text-[var(--accent)]]="activeRawWhere().trim().length > 0 || (filterBarRef()?.rawWhereOpen() ?? false)"
              title="Filter rows with raw SQL WHERE clause"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <svg lucideCode [size]="12"></svg>
              <span>WHERE</span>
            </button>

            <button
              type="button"
              cdkOverlayOrigin
              #savedFiltersTrigger="cdkOverlayOrigin"
              data-testid="breadcrumb-saved-filters-btn"
              (click)="toggleSavedFiltersPopover()"
              [attr.aria-expanded]="savedFiltersOpen()"
              [class.border-[var(--accent)]]="activeSavedFilter() !== null"
              [class.bg-[var(--accent)]/10]="activeSavedFilter() !== null"
              [class.text-[var(--accent)]]="activeSavedFilter() !== null"
              title="Save or load table filters"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              @if (activeSavedFilter() !== null) {
                <svg lucideBookmarkCheck [size]="12" class="text-[var(--accent)]"></svg>
              } @else {
                <svg lucideBookmark [size]="12" class="text-[var(--text-muted)]"></svg>
              }
              <span>Saved</span>
              @if (tableSavedFilters().length > 0) {
                <span class="rounded bg-[var(--bg-elevated)] px-1 font-mono text-[10px] font-semibold text-[var(--text-muted)]">
                  {{ tableSavedFilters().length }}
                </span>
              }
            </button>

            <ng-template
              cdkConnectedOverlay
              [cdkConnectedOverlayOrigin]="savedFiltersTrigger"
              [cdkConnectedOverlayOpen]="savedFiltersOpen()"
              [cdkConnectedOverlayHasBackdrop]="true"
              cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
              [cdkConnectedOverlayPositions]="columnFilterPositions"
              (backdropClick)="closeSavedFiltersPopover()"
              (detach)="closeSavedFiltersPopover()"
            >
              <div
                data-testid="saved-filters-popover"
                class="w-80 overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
              >
                <div class="border-b border-[var(--border-subtle)] p-2.5">
                  <div class="mb-1.5 flex items-center justify-between gap-2">
                    <span class="text-[11px] font-semibold">Save current view</span>
                    <span class="truncate font-mono text-[10px] text-[var(--text-muted)]">{{ database() }}.{{ table() }}</span>
                  </div>
                  <form (ngSubmit)="saveCurrentFilter()" class="flex items-center gap-1.5">
                    <input
                      #saveFilterNameInput
                      data-testid="save-filter-name-input"
                      [value]="saveFilterName()"
                      (input)="saveFilterName.set($any($event.target).value)"
                      name="saveFilterName"
                      type="text"
                      placeholder="Filter name..."
                      aria-label="Saved filter name"
                      class="h-7 min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      data-testid="save-filter-submit-btn"
                      [disabled]="!saveFilterName().trim()"
                      class="h-7 shrink-0 rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
                    >
                      Save
                    </button>
                  </form>
                  <div class="mt-1.5 truncate text-[10px] text-[var(--text-muted)]" [title]="currentFilterSummary()">
                    Captures: {{ currentFilterSummary() }}
                  </div>
                  @if (activeSavedFilter(); as activeSf) {
                    <button
                      type="button"
                      data-testid="update-saved-filter-btn"
                      (click)="updateActiveSavedFilter()"
                      class="mt-2 w-full rounded border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2 py-1 text-left text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/15"
                    >
                      Update "{{ activeSf.name }}" with current settings
                    </button>
                  }
                </div>

                <div class="max-h-60 overflow-y-auto p-1">
                  <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Saved for {{ table() }} ({{ tableSavedFilters().length }})
                  </div>
                  @for (sf of tableSavedFilters(); track sf.id) {
                    <div
                      data-testid="saved-filter-item"
                      class="group flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-[var(--bg-elevated)]"
                      [class.bg-[var(--accent)]/10]="activeSavedFilterId() === sf.id"
                    >
                      <button
                        type="button"
                        (click)="applySavedFilter(sf)"
                        class="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        <span class="mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                          @if (activeSavedFilterId() === sf.id) {
                            <svg lucideCheck [size]="12" class="text-[var(--accent)]"></svg>
                          } @else {
                            <svg lucideBookmark [size]="12" class="text-[var(--text-muted)]"></svg>
                          }
                        </span>
                        <span class="min-w-0 flex-1">
                          <span class="block truncate font-medium">{{ sf.name }}</span>
                          <span class="block truncate text-[10px] text-[var(--text-muted)]">
                            {{ summarizeSavedFilter(sf) }}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid="delete-saved-filter-btn"
                        (click)="deleteSavedFilter($event, sf.id)"
                        [attr.aria-label]="'Delete saved filter ' + sf.name"
                        title="Delete saved filter"
                        class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] opacity-60 hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 dark:hover:text-red-400"
                      >
                        <svg lucideTrash2 [size]="11"></svg>
                      </button>
                    </div>
                  } @empty {
                    <p class="px-2 py-3 text-center text-[11px] text-[var(--text-muted)]">
                      No saved filters for this table yet.
                    </p>
                  }
                </div>
              </div>
            </ng-template>
          </div>
        }
      </app-workspace-breadcrumb>
      @if (error(); as err) {
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <span class="min-w-0 break-words">{{ err }}</span>
          @if (isConnectionError(err)) {
            <button
              type="button"
              data-testid="table-reconnect-btn"
              (click)="reconnectAndRetry()"
              [disabled]="auth.reconnecting?.() ?? false"
              class="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
            >
              <svg lucideRefreshCw [size]="11" [class.animate-spin]="auth.reconnecting?.() ?? false"></svg>
              <span>{{ (auth.reconnecting?.() ?? false) ? 'Reconnecting...' : 'Reconnect' }}</span>
            </button>
          }
        </div>
      }

      <div class="flex min-h-0 flex-1 overflow-hidden">
        <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
          @if (subView() === 'data') {
            <!-- Collapsible Filter Chips + Raw SQL SELECT / WHERE Row -->
            <app-table-filter-bar
              #filterBar
              [columns]="schema()?.columns ?? []"
              [filters]="activeFilters()"
              [groupBy]="activeGroupBy()"
              [aggregates]="activeAggregates()"
              [rawSelect]="activeRawSelect()"
              [rawWhere]="activeRawWhere()"
              [tableName]="table()"
              [dialect]="dialect()"
              [editorSchema]="editorSchema()"
              [dark]="themeService.isDark()"
              [pageColumns]="pageColumns()"
              [pageRows]="displayRows()"
              [fkHints]="fkHints()"
              [triggerOrigin]="filterTriggerRef()"
              (filtersChange)="onFiltersChange($event)"
              (groupByChange)="onGroupByChange($event)"
              (aggregatesChange)="onAggregatesChange($event)"
              (rawSelectChange)="onRawSelectChange($event)"
              (rawWhereChange)="onRawWhereChange($event)"
            />

            <!-- Excel-like Fixed Column Data Grid / JSON View -->
            @if (loading() && !rowPage()) {
              <div class="min-h-0 flex-1 overflow-auto bg-[var(--bg-app)] p-6 text-xs text-[var(--text-muted)]">
                Loading rows...
              </div>
            } @else if (rowPage(); as pageData) {
              @if (showGroupDrillDown()) {
                <div
                  cdkScrollable
                  data-testid="grouped-accordion-view"
                  class="min-h-0 flex-1 overflow-auto bg-[var(--bg-app)]"
                >
                  <!-- Sticky Sort & Expand Controls Bar -->
                  <div class="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] shadow-[0_2px_6px_-2px_rgb(15_23_42/0.12)]">
                    <div class="flex flex-wrap items-center gap-1">
                      <span class="mr-1 font-medium text-[var(--text-muted)]">Sort:</span>
                      @for (col of pageData.columns; track col.name; let colIdx = $index) {
                        @if (isGroupSortColumn(col.name, colIdx)) {
                          @let activeSort = sortColumn() === col.name;
                          <button
                            type="button"
                            [attr.data-testid]="'group-sort-btn-' + col.name"
                            (click)="toggleSort(col.name)"
                            [class.border-[var(--accent)]]="activeSort"
                            [class.bg-[var(--accent)]/12]="activeSort"
                            [class.text-[var(--accent)]]="activeSort"
                            [class.font-semibold]="activeSort"
                            [class.border-[var(--border-subtle)]]="!activeSort"
                            [class.bg-[var(--bg-panel)]]="!activeSort"
                            [class.text-[var(--text-primary)]]="!activeSort"
                            class="inline-flex h-6 items-center gap-1 rounded border px-2 font-mono text-[10px] hover:border-[var(--accent)]/60"
                          >
                            <span>{{ col.name }}</span>
                            @if (activeSort) {
                              @if (sortDir() === 'asc') {
                                <svg lucideArrowUp [size]="11"></svg>
                              } @else {
                                <svg lucideArrowDown [size]="11"></svg>
                              }
                            }
                          </button>
                        }
                      }
                    </div>
                    @if (displayRows().length > 0) {
                      <div class="flex shrink-0 items-center gap-1.5">
                        @if (dataViewMode() === 'json') {
                          <button
                            type="button"
                            data-testid="grouped-copy-json-btn"
                            (click)="copyGroupedJson()"
                            title="Copy grouped JSON (includes rows for expanded groups)"
                            class="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)]"
                          >
                            @if (copiedGroupedJson()) {
                              <svg lucideCheck [size]="11" class="text-emerald-600 dark:text-emerald-400"></svg>
                              <span>Copied</span>
                            } @else {
                              <svg lucideCopy [size]="11"></svg>
                              <span>Copy JSON</span>
                            }
                          </button>
                        }
                        <button
                          type="button"
                          data-testid="group-toggle-all-btn"
                          (click)="toggleAllGroupsExpanded()"
                          class="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-elevated)]"
                        >
                          @if (anyGroupExpanded()) {
                            <svg lucideChevronDown [size]="12"></svg>
                            <span>Collapse all</span>
                          } @else {
                            <svg lucideChevronRight [size]="12"></svg>
                            <span>Expand all</span>
                          }
                        </button>
                      </div>
                    }
                  </div>

                  @if (displayRows().length === 0) {
                    <div class="p-6 text-center text-xs text-[var(--text-muted)]">
                      No groups found.
                    </div>
                  } @else {
                    <div>
                      @for (row of displayRows(); track $index; let rowIdx = $index) {
                        @let gKey = getGroupRowKey(row);
                        @let gState = getExpandedGroup(row);
                        @let isOpen = gState?.expanded ?? false;
                        @let summary = getGroupSummaryMetrics(pageData, row);
                        <div
                          data-testid="group-section"
                          class="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                        >
                          <!-- Expandable Group Header -->
                          <div
                            data-testid="group-header-row"
                            (click)="toggleGroupExpanded(rowIdx)"
                            class="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-[var(--bg-elevated)]/65"
                            [class.bg-[var(--bg-elevated)]/40]="isOpen"
                          >
                            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                              <button
                                type="button"
                                data-testid="group-expand-btn"
                                [attr.aria-expanded]="isOpen"
                                [attr.aria-label]="isOpen ? 'Collapse group' : 'Expand group'"
                                (click)="$event.stopPropagation(); toggleGroupExpanded(rowIdx)"
                                class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                              >
                                @if (isOpen) {
                                  <svg lucideChevronDown [size]="14"></svg>
                                } @else {
                                  <svg lucideChevronRight [size]="14"></svg>
                                }
                              </button>

                              @for (k of summary.keys; track k.column + ':' + k.label) {
                                <div class="inline-flex min-w-0 max-w-full items-baseline gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-0.5 text-xs">
                                  <span class="shrink-0 text-[10px] font-medium text-[var(--text-muted)]">{{ k.label }}</span>
                                  @if (k.value === null || k.value === undefined) {
                                    <span class="font-mono text-[11px] italic text-[var(--text-muted)]">NULL</span>
                                  } @else {
                                    <span class="truncate font-mono text-[11px] font-semibold text-[var(--text-primary)]">{{ formatCell(k.value) }}</span>
                                    @if (k.fkHint) {
                                      <span class="truncate text-[10px] text-[var(--text-muted)]">{{ k.fkHint }}</span>
                                    }
                                  }
                                </div>
                              }
                            </div>

                            <div class="flex shrink-0 flex-wrap items-center gap-1.5">
                              <span class="rounded bg-indigo-500/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 tabular-nums dark:text-indigo-300">
                                {{ formatCell(summary.countValue) }} rows
                              </span>
                              @for (agg of summary.aggregates; track agg.name) {
                                <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-primary)] tabular-nums">
                                  <span class="text-[var(--text-muted)]">{{ agg.name }}:</span> {{ formatCell(agg.value) }}
                                </span>
                              }
                              <button
                                type="button"
                                data-testid="group-drilldown-btn"
                                (click)="$event.stopPropagation(); drillDownGroupRow(rowIdx)"
                                title="Open group in filtered table view"
                                class="inline-flex h-6 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] font-medium text-[var(--accent)] hover:border-[var(--accent)]/60 hover:bg-[var(--accent)]/10"
                              >
                                <span>Filter</span>
                                <svg lucideArrowUpRight [size]="11"></svg>
                              </button>
                            </div>
                          </div>

                          <!-- Expanded Matching Rows Under Header -->
                          @if (isOpen && gState) {
                            <div
                              data-testid="group-expanded-body"
                              class="border-t border-[var(--border-subtle)] bg-[var(--bg-app)]"
                            >
                              @if (gState.loading) {
                                <div class="flex items-center gap-2 px-6 py-3 text-xs text-[var(--text-muted)]">
                                  <svg lucideLoaderCircle [size]="13" class="animate-spin text-[var(--accent)]"></svg>
                                  <span>Loading rows...</span>
                                </div>
                              } @else if (gState.error; as gErr) {
                                <div class="flex items-center justify-between gap-2 bg-red-500/8 px-6 py-2.5 text-xs text-red-700 dark:text-red-300">
                                  <span class="min-w-0 break-words">{{ gErr }}</span>
                                  <button
                                    type="button"
                                    data-testid="group-retry-btn"
                                    (click)="retryGroupRows(rowIdx, $event)"
                                    class="shrink-0 rounded border border-red-500/40 bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-medium hover:bg-red-500/10"
                                  >
                                    Retry
                                  </button>
                                </div>
                              } @else {
                                @if (dataViewMode() === 'json') {
                                  <div data-testid="group-nested-json" class="pl-6">
                                    <div class="border-l border-[var(--border-subtle)]">
                                      <app-json-result-viewer
                                        [embedded]="true"
                                        [columns]="gState.columns"
                                        [rows]="gState.rows"
                                        [selectedRowIndex]="getSelectedExpandedGroupRowIndex(gKey)"
                                        emptyMessage="No matching rows."
                                        (rowSelect)="selectExpandedGroupRow(gKey, $event)"
                                      />
                                    </div>
                                  </div>
                                } @else {
                                  <div class="overflow-x-auto pl-6">
                                    <table
                                      data-testid="group-nested-table"
                                      class="w-full border-collapse border-l border-[var(--border-subtle)] text-left text-xs"
                                    >
                                      <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 text-[11px]">
                                        <tr>
                                          @for (col of gState.columns; track col.name) {
                                            <th
                                              [title]="col.type ? col.name + ' (' + col.type + ')' : col.name"
                                              class="whitespace-nowrap border-r border-[var(--border-subtle)] px-2 py-1.5 font-semibold"
                                            >
                                              <span>{{ col.name }}</span>
                                            </th>
                                          }
                                        </tr>
                                      </thead>
                                      <tbody class="divide-y divide-[var(--border-subtle)]">
                                        @for (childRow of gState.rows; track $index; let childIdx = $index) {
                                          <tr
                                            (click)="selectExpandedGroupRow(gKey, childIdx)"
                                            [class.bg-[var(--accent)]/10]="isExpandedGroupRowSelected(gKey, childIdx)"
                                            class="h-7 cursor-pointer bg-[var(--bg-panel)] even:bg-[var(--bg-subtle)]/50 hover:bg-[var(--bg-elevated)]/65"
                                          >
                                            @for (cell of childRow; track $index; let colIdx = $index) {
                                              @let colMeta = gState.columns[colIdx];
                                              <td class="max-w-60 overflow-hidden text-ellipsis whitespace-nowrap border-r border-[var(--border-subtle)] px-2 py-0 align-middle font-mono">
                                                @if (cell === null || cell === undefined) {
                                                  <span class="text-[10px] italic text-[var(--text-muted)]">NULL</span>
                                                } @else {
                                                  @let fkHint = getCellFKHint(colMeta.name, cell);
                                                  @if (fkHint) {
                                                    <span class="inline-flex max-w-full items-baseline gap-1.5 overflow-hidden align-middle">
                                                      <span class="shrink-0">{{ formatCell(cell) }}</span>
                                                      <span class="truncate font-sans text-[10px] text-[var(--text-muted)]">{{ fkHint }}</span>
                                                    </span>
                                                  } @else {
                                                    {{ formatCell(cell) }}
                                                  }
                                                }
                                              </td>
                                            }
                                          </tr>
                                        } @empty {
                                          <tr>
                                            <td
                                              [attr.colspan]="gState.columns.length || 1"
                                              class="px-3 py-3 text-center text-[var(--text-muted)]"
                                            >
                                              No matching rows.
                                            </td>
                                          </tr>
                                        }
                                      </tbody>
                                    </table>
                                  </div>
                                }

                                <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)]/40 py-1.5 pr-3 pl-6 text-[11px] text-[var(--text-muted)]">
                                  <span>
                                    Showing <strong class="text-[var(--text-primary)]">{{ gState.rows.length }}</strong>
                                    of <strong class="text-[var(--text-primary)]">{{ gState.totalRows }}</strong> rows
                                  </span>
                                  <div class="flex items-center gap-2">
                                    @if (gState.rows.length < gState.totalRows) {
                                      <button
                                        type="button"
                                        data-testid="group-load-more-btn"
                                        [disabled]="gState.loadingMore"
                                        (click)="loadMoreGroupRows(rowIdx, $event)"
                                        class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 disabled:opacity-50"
                                      >
                                        @if (gState.loadingMore) {
                                          <svg lucideLoaderCircle [size]="11" class="animate-spin"></svg>
                                        }
                                        <span>Load more</span>
                                      </button>
                                    }
                                    <button
                                      type="button"
                                      (click)="drillDownGroupRow(rowIdx)"
                                      class="inline-flex h-6 items-center gap-0.5 px-1.5 text-[11px] font-medium text-[var(--accent)] hover:underline"
                                    >
                                      <span>Open filtered view</span>
                                      <svg lucideArrowUpRight [size]="11"></svg>
                                    </button>
                                  </div>
                                </div>
                              }
                            </div>
                          }
                        </div>
                      }
                    </div>
                  }
                </div>
              } @else if (dataViewMode() === 'json') {
                <app-json-result-viewer
                  [columns]="pageData.columns"
                  [rows]="displayRows()"
                  [selectedRowIndex]="inspectedRowIndex()"
                  emptyMessage="No rows found."
                  (rowSelect)="onJsonRowSelect($event)"
                />
              } @else {
                <div cdkScrollable class="min-h-0 flex-1 overflow-auto bg-[var(--bg-app)]">
                  <table [style.width.px]="totalTableWidth()" class="table-fixed border-collapse text-left text-xs">
                  <colgroup>
                    @if (!isDataReadOnly()) {
                      <col style="width: 36px" />
                    }
                    @for (col of pageData.columns; track $index) {
                      <col [style.width.px]="getColumnWidth(col)" />
                    }
                    @if (showGroupDrillDown()) {
                      <col style="width: 80px" />
                    }
                  </colgroup>
                  <thead class="sticky top-0 z-10 bg-[var(--bg-subtle)] shadow-[0_2px_6px_-2px_rgb(15_23_42/0.16),0_1px_0_var(--border-strong)]">
                    <tr>
                      @if (!isDataReadOnly()) {
                        <th class="border-r border-[var(--border-subtle)] px-2 py-2 text-center">
                          <input
                            type="checkbox"
                            [checked]="allSelected()"
                            (change)="toggleSelectAll($any($event.target).checked)"
                            aria-label="Select all rows on page"
                          />
                        </th>
                      }
                      @for (col of pageData.columns; track $index) {
                        @let sortable = isSortableColumn(col.name);
                        @let colHasFilter = hasColumnFilter(col.name);
                        @let colPopoverOpen = openColumnFilter() === col.name;
                        <th
                          [style.max-width.px]="getColumnWidth(col)"
                          class="group relative overflow-hidden border-r border-[var(--border-subtle)] px-2 py-2 font-semibold select-none"
                        >
                          <div class="flex w-full min-w-0 items-center gap-1 pr-1.5">
                            @if (sortable) {
                              <button
                                type="button"
                                (click)="toggleSort(col.name)"
                                [title]="col.type ? col.name + ' (' + col.type + ')' : col.name"
                                class="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-[var(--accent)]"
                              >
                                <span class="truncate">{{ col.name }}</span>
                                @if (sortColumn() === col.name) {
                                  @if (sortDir() === 'asc') {
                                    <svg lucideArrowUp [size]="12" class="shrink-0 text-[var(--accent)]"></svg>
                                  } @else {
                                    <svg lucideArrowDown [size]="12" class="shrink-0 text-[var(--accent)]"></svg>
                                  }
                                }
                              </button>
                            } @else {
                              <div
                                [title]="col.type ? col.name + ' (' + col.type + ')' : col.name"
                                class="flex min-w-0 flex-1 items-center gap-1 text-left"
                              >
                                <span class="truncate">{{ col.name }}</span>
                              </div>
                            }
                            @if (!col.isBinary && isSchemaColumn(col.name)) {
                              <button
                                type="button"
                                cdkOverlayOrigin
                                #colFilterOrigin="cdkOverlayOrigin"
                                [attr.data-testid]="'col-filter-btn-' + col.name"
                                (click)="toggleColumnFilter($event, col.name, colFilterOrigin)"
                                [attr.aria-label]="'Filter column ' + col.name"
                                [attr.aria-expanded]="colPopoverOpen"
                                [title]="colHasFilter ? 'Edit filter for ' + col.name : 'Filter ' + col.name"
                                [class.border-[var(--accent)]/40]="colHasFilter || colPopoverOpen"
                                [class.bg-[var(--accent)]/15]="colHasFilter || colPopoverOpen"
                                [class.text-[var(--accent)]]="colHasFilter || colPopoverOpen"
                                class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                              >
                                <svg lucideListFilter [size]="12"></svg>
                              </button>
                            }
                          </div>
                          <div
                            (mousedown)="startColumnResize($event, col)"
                            (dblclick)="resetColumnWidth($event, col.name)"
                            title="Drag to resize column (double-click to reset)"
                            class="absolute inset-y-0 right-0 w-1.5 cursor-col-resize hover:bg-[var(--accent)]/60"
                          ></div>
                        </th>
                      }
                      @if (showGroupDrillDown()) {
                        <th class="border-r border-[var(--border-subtle)] px-2 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Drill
                        </th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @if (pageData.rows.length === 0) {
                      <tr>
                        <td
                          [attr.colspan]="pageData.columns.length + (isDataReadOnly() ? 0 : 1) + (showGroupDrillDown() ? 1 : 0)"
                          class="p-6 text-center text-[var(--text-muted)]"
                        >
                          No rows found.
                        </td>
                      </tr>
                    } @else {
                      @for (row of displayRows(); track $index; let rowIdx = $index) {
                        <tr
                          [class.bg-[var(--accent)]/8]="inspectedRowIndex() === rowIdx"
                          class="h-7 cursor-pointer bg-[var(--bg-panel)] even:bg-[var(--bg-subtle)]/70 hover:bg-[var(--bg-elevated)]/70"
                        >
                          @if (!isDataReadOnly()) {
                            <td
                              (click)="$event.stopPropagation()"
                              class="h-7 border-r border-[var(--border-subtle)] px-2 py-0 text-center align-middle"
                            >
                              <input
                                type="checkbox"
                                [checked]="isRowSelected(rowIdx)"
                                (change)="toggleRowSelect(rowIdx, $any($event.target).checked)"
                                [attr.aria-label]="'Select row ' + (rowIdx + 1)"
                              />
                            </td>
                          }
                          @for (cell of row; track $index; let colIdx = $index) {
                            @let colMeta = pageData.columns[colIdx];
                            @let editingHere = isEditingCell(rowIdx, colIdx);
                            @let pendingHere = hasPendingEdit(rowIdx, colIdx);
                            @let flashHere = isCellSavedFlash(rowIdx, colIdx);
                            @let activeHere = isActiveCell(rowIdx, colIdx);
                            @if (editingHere && inlineEditorKind() !== 'multiline') {
                              <td
                                [attr.data-cell]="rowIdx + ':' + colIdx"
                                [style.max-width.px]="getColumnWidth(colMeta)"
                                (click)="$event.stopPropagation()"
                                (dblclick)="$event.stopPropagation()"
                                class="relative h-7 overflow-hidden border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0 align-middle ring-2 ring-inset ring-[var(--accent)]"
                              >
                                @if (inlineEditorKind() === 'enum') {
                                  <select
                                    #inlineSelect
                                    [value]="inlineNull() ? nullSentinel : inlineValue()"
                                    (change)="onInlineSelectChange($any($event.target).value)"
                                    (keydown)="onInlineSelectKeydown($event)"
                                    (blur)="onInlineBlur()"
                                    aria-label="Select enum value"
                                    class="block h-full w-full border-0 bg-[var(--bg-panel)] px-1.5 py-0 font-mono text-xs text-[var(--text-primary)] outline-none"
                                  >
                                    @if (inlineColNullable()) {
                                      <option [value]="nullSentinel">NULL</option>
                                    }
                                    @for (opt of inlineEnumOptions(); track opt) {
                                      <option [value]="opt">{{ opt }}</option>
                                    }
                                  </select>
                                } @else if (inlineEditorKind() === 'boolean') {
                                  <select
                                    #inlineSelect
                                    [value]="inlineNull() ? nullSentinel : inlineValue()"
                                    (change)="onInlineBoolChange($any($event.target).value)"
                                    (keydown)="onInlineSelectKeydown($event)"
                                    (blur)="onInlineBlur()"
                                    aria-label="Select boolean value"
                                    class="block h-full w-full border-0 bg-[var(--bg-panel)] px-1.5 py-0 font-mono text-xs text-[var(--text-primary)] outline-none"
                                  >
                                    @if (inlineColNullable()) {
                                      <option [value]="nullSentinel">NULL</option>
                                    }
                                    <option value="1">true (1)</option>
                                    <option value="0">false (0)</option>
                                  </select>
                                } @else {
                                  <input
                                    #inlineInput
                                    [value]="inlineNull() ? '' : inlineValue()"
                                    (input)="onInlineValueChange($any($event.target).value)"
                                    (keydown)="onInlineKeydown($event)"
                                    (blur)="onInlineBlur()"
                                    [placeholder]="inlineNull() ? 'NULL' : ''"
                                    [type]="htmlInputType()"
                                    [attr.step]="inlineEditorKind() === 'datetime' || inlineEditorKind() === 'time' ? '1' : null"
                                    aria-label="Edit cell value"
                                    class="block h-full w-full border-0 bg-transparent px-2 py-0 font-mono text-xs text-[var(--text-primary)] outline-none placeholder:italic placeholder:text-[var(--text-muted)]"
                                  />
                                }
                              </td>
                            } @else {
                              <td
                                cdkOverlayOrigin
                                #cellOverlayOrigin="cdkOverlayOrigin"
                                [attr.data-cell]="rowIdx + ':' + colIdx"
                                [style.max-width.px]="getColumnWidth(colMeta)"
                                (click)="selectCell(rowIdx, colIdx)"
                                (dblclick)="showGroupDrillDown() ? drillDownGroupRow(rowIdx) : startInlineEdit(rowIdx, colIdx, $event)"
                                (keydown)="onCellKeydown($event, rowIdx, colIdx)"
                                (paste)="onCellPaste($event, rowIdx, colIdx)"
                                [tabindex]="activeHere ? 0 : -1"
                                [class.bg-amber-500/15]="pendingHere && !flashHere"
                                [class.ring-2]="activeHere || (editingHere && inlineEditorKind() === 'multiline')"
                                [class.ring-1]="!activeHere && (pendingHere || flashHere)"
                                [class.ring-inset]="activeHere || pendingHere || flashHere || editingHere"
                                [class.ring-[var(--accent)]]="(activeHere && !flashHere) || editingHere"
                                [class.ring-amber-500/50]="pendingHere && !activeHere && !flashHere && !editingHere"
                                [class.ring-emerald-500]="flashHere"
                                [title]="getCellTooltip(colMeta, cell)"
                                class="h-7 overflow-hidden text-ellipsis whitespace-nowrap border-r border-[var(--border-subtle)] px-2 py-0 align-middle font-mono outline-none"
                              >
                                @if (cell === null || cell === undefined) {
                                  <span class="text-[10px] italic text-[var(--text-muted)]">NULL</span>
                                } @else {
                                  @let fkHint = getCellFKHint(colMeta.name, cell);
                                  @if (fkHint) {
                                    <span class="inline-flex max-w-full items-baseline gap-1.5 overflow-hidden align-middle">
                                      <span class="shrink-0">{{ formatCell(cell) }}</span>
                                      <span
                                        data-testid="fk-cell-hint"
                                        class="truncate font-sans text-[11px] text-[var(--text-muted)]"
                                      >{{ fkHint }}</span>
                                    </span>
                                  } @else {
                                    {{ formatCell(cell) }}
                                  }
                                }
                              </td>

                              @if (editingHere && inlineEditorKind() === 'multiline') {
                                <ng-template
                                  cdkConnectedOverlay
                                  [cdkConnectedOverlayOrigin]="cellOverlayOrigin"
                                  [cdkConnectedOverlayOpen]="true"
                                  [cdkConnectedOverlayHasBackdrop]="true"
                                  cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
                                  [cdkConnectedOverlayPositions]="multilinePositions"
                                  (backdropClick)="stageActiveInlineEdit()"
                                >
                                  <div
                                    (click)="$event.stopPropagation()"
                                    (keydown)="$event.stopPropagation()"
                                    class="w-80 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5 text-xs text-[var(--text-primary)] shadow-2xl"
                                  >
                                    <div class="mb-1.5 flex items-center justify-between gap-2">
                                      <div class="min-w-0 truncate font-mono text-[11px] font-semibold">
                                        {{ colMeta.name }}
                                        <span class="font-normal text-[var(--text-muted)]">{{ colMeta.type }}</span>
                                      </div>
                                      <button
                                        type="button"
                                        (click)="toggleMultilineNull()"
                                        [class.border-[var(--accent)]]="inlineNull()"
                                        [class.bg-[var(--accent)]/15]="inlineNull()"
                                        [class.text-[var(--accent)]]="inlineNull()"
                                        class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)]"
                                      >
                                        NULL
                                      </button>
                                    </div>
                                    <textarea
                                      #inlineTextarea
                                      [value]="inlineNull() ? '' : inlineValue()"
                                      (input)="onInlineValueChange($any($event.target).value)"
                                      (keydown)="onMultilineKeydown($event)"
                                      [placeholder]="inlineNull() ? 'NULL' : ''"
                                      rows="5"
                                      aria-label="Edit multiline cell value"
                                      class="block w-full resize-y rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-xs leading-relaxed placeholder:italic placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                                    ></textarea>
                                    <div class="mt-2 flex items-center justify-between gap-2">
                                      <span class="text-[10px] text-[var(--text-muted)]">
                                        ⌘/Ctrl+Enter: Apply · Esc: Cancel
                                      </span>
                                      <div class="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          (click)="cancelInlineEdit()"
                                          class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium"
                                        >
                                          Cancel
                                        </button>
                                        <button
                                          type="button"
                                          (click)="stageActiveInlineEdit()"
                                          class="rounded bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white dark:text-slate-950"
                                        >
                                          Apply
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </ng-template>
                              }
                            }
                          }
                          @if (showGroupDrillDown()) {
                            <td
                              (click)="$event.stopPropagation()"
                              class="h-7 border-r border-[var(--border-subtle)] px-1.5 py-0 text-center align-middle"
                            >
                              <button
                                type="button"
                                data-testid="group-drilldown-btn"
                                (click)="drillDownGroupRow(rowIdx)"
                                title="View rows in this group"
                                class="inline-flex h-5 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 text-[10px] font-medium text-[var(--accent)] hover:border-[var(--accent)]/60 hover:bg-[var(--accent)]/10"
                              >
                                <span>Rows</span>
                                <svg lucideArrowUpRight [size]="11"></svg>
                              </button>
                            </td>
                          }
                        </tr>
                      }
                    }
                  </tbody>
                </table>
                </div>
              }
            }

            <!-- Excel-style Column Filter Overlay -->
            @if (openColumnFilter(); as activeCol) {
              @if (openColumnFilterOrigin(); as origin) {
                <ng-template
                  cdkConnectedOverlay
                  [cdkConnectedOverlayOrigin]="origin"
                  [cdkConnectedOverlayOpen]="true"
                  [cdkConnectedOverlayHasBackdrop]="true"
                  cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
                  [cdkConnectedOverlayPositions]="columnFilterPositions"
                  (backdropClick)="closeColumnFilter()"
                  (detach)="closeColumnFilter()"
                >
                  <app-column-filter-popover
                    [database]="database()"
                    [schemaName]="schemaName()"
                    [table]="table()"
                    [column]="activeCol"
                    [columnType]="getColumnType(activeCol)"
                    [activeFilters]="activeFilters()"
                    [rawWhere]="activeRawWhere()"
                    [preferredDisplayColumn]="fkDisplayColumns()[activeCol] ?? ''"
                    [knownLabels]="fkHints()[activeCol] ?? {}"
                    (applyFilter)="onColumnFilterApply(activeCol, $event)"
                    (displayColumnChange)="onFKDisplayColumnChange(activeCol, $event)"
                    (labelsResolved)="onFKLabelsResolved(activeCol, $event)"
                    (closePopover)="closeColumnFilter()"
                  />
                </ng-template>
              }
            }

            <!-- Pending Changes Sticky Batch Bar -->
            @if (!isDataReadOnly() && pendingCount() > 0) {
              <div class="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs">
                <div class="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                  <span>
                    {{ pendingCount() }} unsaved cell{{ pendingCount() === 1 ? '' : 's' }}
                    in {{ pendingRowCount() }} row{{ pendingRowCount() === 1 ? '' : 's' }}
                  </span>
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    (click)="undoPendingEdit()"
                    [disabled]="!canUndo() || committingBatch()"
                    title="Undo (Cmd/Ctrl+Z)"
                    class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium hover:opacity-85 disabled:opacity-40"
                  >
                    <svg lucideUndo2 [size]="12"></svg>
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    (click)="redoPendingEdit()"
                    [disabled]="!canRedo() || committingBatch()"
                    title="Redo (Cmd/Ctrl+Shift+Z)"
                    class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium hover:opacity-85 disabled:opacity-40"
                  >
                    <svg lucideRedo2 [size]="12"></svg>
                    <span>Redo</span>
                  </button>
                  <button
                    type="button"
                    (click)="discardPendingEdits()"
                    [disabled]="committingBatch()"
                    title="Discard all pending edits"
                    class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium hover:opacity-85 disabled:opacity-40"
                  >
                    <svg lucideRotateCcw [size]="12"></svg>
                    <span>Discard</span>
                  </button>
                  <button
                    type="button"
                    (click)="commitPendingEdits()"
                    [disabled]="committingBatch()"
                    title="Commit all staged edits to database (Cmd/Ctrl+S)"
                    class="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
                  >
                    <svg lucideSave [size]="12"></svg>
                    <span>{{ committingBatch() ? 'Committing...' : 'Commit Changes' }}</span>
                  </button>
                </div>
              </div>
            }
          } @else if (subView() === 'structure') {
        <!-- Editable Structure Sub-view -->
        <div cdkScrollable class="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 text-xs">
          @if (schema(); as s) {
            <div class="flex flex-wrap gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
              @if (schemaName()) {
                <div><span class="text-[var(--text-muted)]">Schema:</span> <strong class="font-mono">{{ schemaName() }}</strong></div>
              }
              @if (!isPostgres() || s.engine) {
                <div><span class="text-[var(--text-muted)]">Engine:</span> <strong>{{ s.engine || '-' }}</strong></div>
              }
              @if (!isPostgres() || s.collation) {
                <div><span class="text-[var(--text-muted)]">Collation:</span> <strong>{{ s.collation || '-' }}</strong></div>
              }
              @if (s.comment) {
                <div><span class="text-[var(--text-muted)]">Comment:</span> {{ s.comment }}</div>
              }
            </div>

            <!-- Columns -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Columns ({{ s.columns.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openColumnModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Column
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Name</th>
                      <th class="px-3 py-2">Type</th>
                      <th class="px-3 py-2">Nullable</th>
                      <th class="px-3 py-2">Key</th>
                      <th class="px-3 py-2">Default</th>
                      <th class="px-3 py-2">Extra</th>
                      <th class="px-3 py-2">Comment</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (col of s.columns; track col.name) {
                      <tr>
                        <td class="px-3 py-2 font-mono font-semibold">{{ col.name }}</td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">{{ col.type }}</td>
                        <td class="px-3 py-2">{{ col.nullable ? 'YES' : 'NO' }}</td>
                        <td class="px-3 py-2">
                          @if (col.key) {
                            <span class="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                              {{ col.key }}
                            </span>
                          }
                        </td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">
                          {{ col.default === undefined ? 'NULL' : col.default }}
                        </td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">{{ col.extra }}</td>
                        <td class="px-3 py-2 text-[var(--text-muted)]">{{ col.comment }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              (click)="openColumnModal(col)"
                              class="text-[var(--accent)] hover:underline"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              (click)="dropColumnWithConfirm(col.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            <!-- Indexes -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Indexes ({{ s.indexes.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openIndexModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Index
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Name</th>
                      <th class="px-3 py-2">Columns</th>
                      <th class="px-3 py-2">Unique</th>
                      <th class="px-3 py-2">Type</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (idx of s.indexes; track idx.name) {
                      <tr>
                        <td class="px-3 py-2 font-mono font-semibold">{{ idx.name }}</td>
                        <td class="px-3 py-2 font-mono">{{ idx.columns.join(', ') }}</td>
                        <td class="px-3 py-2">{{ idx.unique ? 'YES' : 'NO' }}</td>
                        <td class="px-3 py-2">{{ idx.type }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right">
                            <button
                              type="button"
                              (click)="dropIndexWithConfirm(idx.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    } @empty {
                      <tr><td [attr.colspan]="isReadOnly() ? 4 : 5" class="px-3 py-3 text-[var(--text-muted)]">No indexes.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            <!-- Foreign Keys -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Foreign Keys ({{ s.foreignKeys.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openFKModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Foreign Key
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Constraint</th>
                      <th class="px-3 py-2">Column</th>
                      <th class="px-3 py-2">References</th>
                      <th class="px-3 py-2">On Update</th>
                      <th class="px-3 py-2">On Delete</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (fk of s.foreignKeys; track fk.name + fk.column) {
                      <tr>
                        <td class="px-3 py-2 font-mono">{{ fk.name }}</td>
                        <td class="px-3 py-2 font-mono font-semibold">{{ fk.column }}</td>
                        <td class="px-3 py-2 font-mono">{{ fk.referencedTable }}.{{ fk.referencedColumn }}</td>
                        <td class="px-3 py-2">{{ fk.onUpdate }}</td>
                        <td class="px-3 py-2">{{ fk.onDelete }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right">
                            <button
                              type="button"
                              (click)="dropFKWithConfirm(fk.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    } @empty {
                      <tr><td [attr.colspan]="isReadOnly() ? 5 : 6" class="px-3 py-3 text-[var(--text-muted)]">No foreign keys.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>
          }
        </div>
      } @else {
        <app-table-operations
          class="min-h-0 flex-1"
          [database]="database()"
          [schemaName]="schemaName()"
          [table]="table()"
        />
      }
        </div>

        @if (workspace.rightPanelOpen()) {
          <app-row-inspector
            [columns]="inspectorColumns()"
            [row]="inspectorRow()"
            [rowNumber]="inspectorRowNumber()"
            [totalPageRows]="inspectorTotalRows()"
            [primaryKey]="inspectorPrimaryKey()"
            [readOnly]="isDataReadOnly()"
            [saving]="saving()"
            [width]="workspace.rightPanelWidth()"
            (closePanel)="workspace.rightPanelOpen.set(false)"
            (navigateRow)="stepInspectedRow($event)"
            (saveChanges)="saveInspectorChanges($event)"
            (widthChange)="workspace.setRightPanelWidth($event)"
            (widthReset)="workspace.resetRightPanelWidth()"
          />
        }
      </div>

      <!-- Unified Bottom Toolbar & Status Bar -->
      <div
        data-testid="table-status-bar"
        class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs text-[var(--text-muted)] shadow-[0_-1px_3px_rgb(15_23_42/0.06)] dark:shadow-[0_-1px_4px_rgb(0_0_0/0.25)]"
      >
        <div class="flex flex-wrap items-center gap-2">
          <div class="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              (click)="switchSubView('data')"
              [class.bg-[var(--bg-panel)]]="subView() === 'data'"
              [class.font-semibold]="subView() === 'data'"
              [class.shadow-[var(--shadow-xs)]]="subView() === 'data'"
              [class.text-[var(--text-primary)]]="subView() === 'data'"
              [class.text-[var(--text-muted)]]="subView() !== 'data'"
              class="rounded px-2.5 py-0.5 transition-colors hover:text-[var(--text-primary)]"
            >
              Data
            </button>
            <button
              type="button"
              (click)="switchSubView('structure')"
              [class.bg-[var(--bg-panel)]]="subView() === 'structure'"
              [class.font-semibold]="subView() === 'structure'"
              [class.shadow-[var(--shadow-xs)]]="subView() === 'structure'"
              [class.text-[var(--text-primary)]]="subView() === 'structure'"
              [class.text-[var(--text-muted)]]="subView() !== 'structure'"
              class="rounded px-2.5 py-0.5 transition-colors hover:text-[var(--text-primary)]"
            >
              Structure
            </button>
            <button
              type="button"
              (click)="switchSubView('operations')"
              [class.bg-[var(--bg-panel)]]="subView() === 'operations'"
              [class.font-semibold]="subView() === 'operations'"
              [class.shadow-[var(--shadow-xs)]]="subView() === 'operations'"
              [class.text-[var(--text-primary)]]="subView() === 'operations'"
              [class.text-[var(--text-muted)]]="subView() !== 'operations'"
              class="rounded px-2.5 py-0.5 transition-colors hover:text-[var(--text-primary)]"
            >
              Operations
            </button>
          </div>

          <span class="h-4 w-px bg-[var(--border-subtle)]" aria-hidden="true"></span>

          <button
            type="button"
            (click)="refresh()"
            [disabled]="loading()"
            class="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:opacity-85 disabled:opacity-50"
          >
            <svg lucideRefreshCw [size]="12"></svg>
            <span>Refresh</span>
          </button>

          @if (subView() === 'data' && !isDataReadOnly()) {
            <button
              type="button"
              (click)="openInsertDialog()"
              class="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2 py-1 text-xs font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              <svg lucidePlus [size]="12"></svg>
              <span>Insert Row</span>
            </button>

            @if (selectedCount() > 0) {
              <button
                type="button"
                (click)="openDeleteDialog()"
                class="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700"
              >
                <svg lucideTrash2 [size]="12"></svg>
                <span>Delete ({{ selectedCount() }})</span>
              </button>
            }

            @if (hasRawSelect()) {
              <span
                data-testid="custom-select-badge"
                class="inline-flex items-center rounded border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
              >
                Custom SELECT
              </span>
            }
          } @else if (subView() === 'data' && hasGroupBy()) {
            <span
              data-testid="grouped-badge"
              class="inline-flex items-center rounded border border-indigo-500/40 bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300"
            >
              {{ hasRawSelect() ? 'Grouped · Custom SELECT · Read-only' : 'Grouped · Read-only' }}
            </span>
          } @else if (subView() === 'data' && hasRawSelect()) {
            <span
              data-testid="custom-select-badge"
              title="Include all primary key columns to enable inline editing"
              class="inline-flex items-center rounded border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
            >
              Custom SELECT · Read-only
            </span>
          }
        </div>

        <div class="flex min-w-0 items-center gap-2.5">
          <span
            [title]="database() + '.' + table()"
            class="max-w-52 truncate font-mono text-xs font-semibold text-[var(--text-primary)]"
          >
            <span class="text-[var(--text-muted)]">{{ database() }}.</span><span>{{ table() }}</span>
          </span>

          @if (subView() === 'data' && rowPage(); as pageData) {
            <span class="h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true"></span>
            <span
              [title]="!isDataReadOnly() ? 'Type / F2 / Dbl-click: Edit · Enter: Stage · ⌘S: Commit · ⌘Z: Undo · Esc: Cancel · Alt+0: NULL' : ''"
              class="whitespace-nowrap"
            >
              Showing <strong class="text-[var(--text-primary)]">{{ rangeStart() }}–{{ rangeEnd() }}</strong>
              of <strong class="text-[var(--text-primary)]">{{ pageData.totalRows }}</strong> {{ hasGroupBy() ? 'groups' : 'rows' }}
            </span>
          }
        </div>

        @if (subView() === 'data' && rowPage(); as pageData) {
          <div class="flex items-center gap-2">
            <label class="flex items-center gap-1">
              <span>Rows:</span>
              <select
                [ngModel]="pageSize()"
                (ngModelChange)="changePageSize($event)"
                name="pageSize"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[var(--text-primary)]"
              >
                <option [ngValue]="25">25</option>
                <option [ngValue]="50">50</option>
                <option [ngValue]="100">100</option>
                <option [ngValue]="250">250</option>
              </select>
            </label>

            <button
              type="button"
              (click)="goToPage(page() - 1)"
              [disabled]="page() <= 1 || loading()"
              class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-medium text-[var(--text-primary)] disabled:opacity-40"
            >
              <svg lucideChevronLeft [size]="12"></svg>
              <span>Prev</span>
            </button>
            <span class="whitespace-nowrap">Page {{ page() }} / {{ totalPages() }}</span>
            <button
              type="button"
              (click)="goToPage(page() + 1)"
              [disabled]="page() >= totalPages() || loading()"
              class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 font-medium text-[var(--text-primary)] disabled:opacity-40"
            >
              <span>Next</span>
              <svg lucideChevronRight [size]="12"></svg>
            </button>
          </div>
        }
      </div>

      <!-- Insert Row Dialog -->
      <dialog
        #insertDialog
        aria-labelledby="insert-dialog-title"
        class="m-auto w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitInsert()" class="space-y-4">
          <h1 id="insert-dialog-title" class="text-sm font-semibold">
            Insert Row into <span class="font-mono">{{ table() }}</span>
          </h1>

          <div class="max-h-96 space-y-2.5 overflow-y-auto pr-1">
            @for (field of insertFields(); track field.column.name; let i = $index) {
              <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 text-xs">
                <div class="mb-1.5 flex items-center justify-between gap-2">
                  <span class="font-mono font-semibold">
                    {{ field.column.name }}
                    <span class="ml-1 font-normal text-[var(--text-muted)]">{{ field.column.type }}</span>
                  </span>
                  @if (field.column.nullable || field.column.autoIncrement || field.column.default !== undefined) {
                    <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <input [(ngModel)]="field.isNull" [name]="'ins_null_' + i" type="checkbox" />
                      <span>{{ field.column.autoIncrement ? 'DEFAULT / NULL' : 'NULL' }}</span>
                    </label>
                  }
                </div>
                <input
                  [(ngModel)]="field.value"
                  [name]="'ins_val_' + i"
                  [disabled]="field.isNull"
                  [attr.autofocus]="i === 0 ? '' : null"
                  type="text"
                  [placeholder]="field.column.autoIncrement ? 'Auto-increment' : (field.column.default ?? '')"
                  class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-xs disabled:opacity-50"
                />
              </div>
            }
          </div>

          <div class="flex justify-end gap-2">
            <button
              type="button"
              (click)="closeInsertDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              [disabled]="saving()"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 dark:text-slate-950"
            >
              {{ saving() ? 'Inserting...' : 'Insert Row' }}
            </button>
          </div>
        </form>
      </dialog>

      <!-- Delete Rows Dialog -->
      <dialog
        #deleteDialog
        aria-labelledby="delete-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4">
          <h1 id="delete-dialog-title" class="text-sm font-semibold">
            Delete {{ selectedCount() }} selected row(s)?
          </h1>
          <p class="text-xs text-[var(--text-muted)]">
            This will permanently delete the selected row(s) from <code class="font-mono">{{ database() }}.{{ table() }}</code>.
          </p>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDeleteDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDelete()"
              [disabled]="saving()"
              class="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {{ saving() ? 'Deleting...' : 'Delete' }}
            </button>
          </div>
        </div>
      </dialog>

      <!-- Add / Edit Column Dialog -->
      <dialog
        #columnDialog
        aria-labelledby="column-dialog-title"
        class="m-auto w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitColumnAlter(false)" class="space-y-3 text-xs">
          <h1 id="column-dialog-title" class="text-sm font-semibold">
            {{ colEditingOrigName ? 'Modify Column ' + colEditingOrigName : 'Add Column' }}
          </h1>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Name</span>
              <input
                [(ngModel)]="colForm.name"
                name="colFormName"
                type="text"
                required
                autofocus
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Type</span>
              <input
                [(ngModel)]="colForm.type"
                name="colFormType"
                type="text"
                required
                [attr.list]="isSqlite() ? 'bayan-sqlite-col-types' : null"
                [placeholder]="isSqlite() ? 'TEXT' : 'VARCHAR(255)'"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
              @if (isSqlite()) {
                <datalist id="bayan-sqlite-col-types">
                  <option value="INTEGER"></option>
                  <option value="TEXT"></option>
                  <option value="REAL"></option>
                  <option value="BLOB"></option>
                  <option value="NUMERIC"></option>
                </datalist>
              }
            </label>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Default (optional)</span>
              <input
                [(ngModel)]="colForm.defaultValue"
                name="colFormDefault"
                type="text"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Comment</span>
              <input
                [(ngModel)]="colForm.comment"
                name="colFormComment"
                type="text"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
              />
            </label>
          </div>

          <div class="flex flex-wrap gap-4">
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.nullable" name="colFormNull" type="checkbox" />
              <span>Nullable</span>
            </label>
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.autoIncrement" name="colFormAI" type="checkbox" />
              <span>{{ isPostgres() ? 'Identity' : 'AUTO_INCREMENT' }}</span>
            </label>
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.defaultExpr" name="colFormExpr" type="checkbox" />
              <span>Expression default (e.g. CURRENT_TIMESTAMP)</span>
            </label>
          </div>

          @if (alterError(); as err) {
            <div
              role="alert"
              data-testid="alter-dialog-error"
              class="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300"
            >
              {{ err }}
            </div>
          }

          @if (alterPreviewSQL(); as sql) {
            <app-sql-preview [sql]="sql" />
          }

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              (click)="closeColumnDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitColumnAlter(true)"
              [disabled]="saving()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              [disabled]="saving()"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Apply
            </button>
          </div>
        </form>
      </dialog>

      <!-- Add Index Dialog -->
      <dialog
        #indexDialog
        aria-labelledby="index-dialog-title"
        class="m-auto w-full max-w-lg overflow-visible rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitIndexAlter(false)" class="space-y-3 text-xs">
          <h1 id="index-dialog-title" class="text-sm font-semibold">Add Index</h1>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Index Name</span>
            <input
              [(ngModel)]="idxForm.name"
              name="idxFormName"
              type="text"
              autofocus
              placeholder="idx_email"
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <div class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Columns (comma-separated)</span>
            <app-autocomplete-input
              [value]="idxForm.columnsCsv"
              (valueChange)="idxForm.columnsCsv = $event"
              [options]="localColumnOptions()"
              [multiComma]="true"
              [required]="true"
              inputName="idxFormCols"
              placeholder="email, created_at"
              testId="index-columns-input"
            />
          </div>
          <div class="flex items-center gap-4">
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="idxForm.unique" name="idxFormUnique" type="checkbox" />
              <span>Unique</span>
            </label>
            <select
              [(ngModel)]="idxForm.type"
              name="idxFormType"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1"
            >
              @for (m of indexMethods(); track m) {
                <option [value]="m">{{ m }}</option>
              }
            </select>
          </div>

          @if (alterError(); as err) {
            <div
              role="alert"
              data-testid="alter-dialog-error"
              class="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300"
            >
              {{ err }}
            </div>
          }

          @if (alterPreviewSQL(); as sql) {
            <app-sql-preview [sql]="sql" />
          }

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              (click)="closeIndexDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitIndexAlter(true)"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Add Index
            </button>
          </div>
        </form>
      </dialog>

      <!-- Add Foreign Key Dialog -->
      <dialog
        #fkDialog
        aria-labelledby="fk-dialog-title"
        class="m-auto w-full max-w-lg overflow-visible rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitFKAlter(false)" class="space-y-3 text-xs">
          <h1 id="fk-dialog-title" class="text-sm font-semibold">Add Foreign Key</h1>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Constraint Name (optional)</span>
            <input
              [(ngModel)]="fkForm.name"
              name="fkFormName"
              type="text"
              autofocus
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <div class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Local Column</span>
            <app-autocomplete-input
              [value]="fkForm.column"
              (valueChange)="fkForm.column = $event"
              [options]="localColumnOptions()"
              [required]="true"
              inputName="fkFormCol"
              placeholder="user_id"
              testId="fk-local-col-input"
            />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Referenced Table</span>
              <app-autocomplete-input
                [value]="fkForm.referencedTable"
                (valueChange)="onFKReferencedTableChange($event, false)"
                (optionSelected)="onFKReferencedTableChange($event.value, true)"
                [options]="fkTableOptions()"
                [required]="true"
                inputName="fkFormRefTbl"
                placeholder="users"
                testId="fk-ref-table-input"
              />
            </div>
            <div class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Referenced Column</span>
              <app-autocomplete-input
                [value]="fkForm.referencedColumn"
                (valueChange)="fkForm.referencedColumn = $event"
                [options]="fkRefColumnOptions()"
                [required]="true"
                inputName="fkFormRefCol"
                placeholder="id"
                testId="fk-ref-col-input"
              />
            </div>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">On Delete</span>
              <select
                [(ngModel)]="fkForm.onDelete"
                name="fkFormDel"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="">Default</option>
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="SET NULL">SET NULL</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">On Update</span>
              <select
                [(ngModel)]="fkForm.onUpdate"
                name="fkFormUpd"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="">Default</option>
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
            </label>
          </div>

          @if (alterError(); as err) {
            <div
              role="alert"
              data-testid="alter-dialog-error"
              class="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300"
            >
              {{ err }}
            </div>
          }

          @if (alterPreviewSQL(); as sql) {
            <app-sql-preview [sql]="sql" />
          }

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              (click)="closeFKDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitFKAlter(true)"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Add FK
            </button>
          </div>
        </form>
      </dialog>

      <!-- Drop Structure Item Confirmation Dialog -->
      <dialog
        #dropAlterDialog
        aria-labelledby="drop-alter-title"
        class="m-auto w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="drop-alter-title" class="text-sm font-semibold">Confirm Schema Change</h1>
          @if (alterError(); as err) {
            <div
              role="alert"
              data-testid="alter-dialog-error"
              class="rounded-md border border-red-500/35 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300"
            >
              {{ err }}
            </div>
          }
          @if (alterPreviewSQL(); as sql) {
            <app-sql-preview [sql]="sql" />
          }
          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDropAlterDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDropAlter()"
              [disabled]="saving()"
              class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              Execute Drop
            </button>
          </div>
        </div>
      </dialog>
    </div>
  `,
})
export class TableBrowserComponent {
  private readonly api = inject(DbApiService);
  readonly auth = inject(AuthService);
  private readonly connectionStore = inject(ConnectionStoreService, { optional: true });
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly savedTableFilters = inject(SavedTableFilterService);
  private readonly schemaStore = inject(SchemaStoreService);
  readonly themeService = inject(ThemeService);
  readonly workspace = inject(WorkspaceService);

  readonly tabId = input<string | undefined>(undefined);
  readonly database = input.required<string>();
  readonly schemaName = input<string>('');
  readonly table = input.required<string>();
  readonly initialSubView = input<'data' | 'structure' | 'operations' | undefined>(undefined);
  readonly savedFilterId = input<string | undefined>(undefined);
  readonly savedFilterApplySeq = input<number>(0);

  readonly nullSentinel = NULL_SENTINEL;
  readonly multilinePositions = MULTILINE_POSITIONS;
  readonly columnFilterPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];
  readonly minColumnWidth = 72;
  readonly defaultMaxColumnWidth = 240;
  readonly maxColumnWidth = 480;

  private readonly inlineInputRef = viewChild<ElementRef<HTMLInputElement>>('inlineInput');
  private readonly inlineSelectRef = viewChild<ElementRef<HTMLSelectElement>>('inlineSelect');
  private readonly inlineTextareaRef = viewChild<ElementRef<HTMLTextAreaElement>>('inlineTextarea');
  private readonly insertDialogRef = viewChild<ElementRef<HTMLDialogElement>>('insertDialog');
  private readonly deleteDialogRef = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly columnDialogRef = viewChild<ElementRef<HTMLDialogElement>>('columnDialog');
  private readonly indexDialogRef = viewChild<ElementRef<HTMLDialogElement>>('indexDialog');
  private readonly fkDialogRef = viewChild<ElementRef<HTMLDialogElement>>('fkDialog');
  private readonly dropAlterDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropAlterDialog');
  readonly filterBarRef = viewChild<TableFilterBarComponent>('filterBar');
  readonly filterTriggerRef = viewChild<CdkOverlayOrigin>('filterTrigger');
  private readonly saveFilterNameInputRef =
    viewChild<ElementRef<HTMLInputElement>>('saveFilterNameInput');

  readonly subView = signal<'data' | 'structure' | 'operations'>('data');
  readonly dataViewMode = signal<'grid' | 'json'>('grid');
  readonly savedFiltersOpen = signal(false);
  readonly saveFilterName = signal('');
  readonly activeSavedFilterId = signal<string | null>(null);
  readonly schema = signal<TableSchema | null>(null);
  readonly rowPage = signal<RowPage | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly committingBatch = signal(false);
  readonly error = signal<string | null>(null);

  readonly page = signal(1);
  readonly pageSize = signal(50);
  readonly sortColumn = signal('');
  readonly sortDir = signal<'asc' | 'desc' | ''>('');
  readonly activeFilters = signal<RowFilter[]>([]);
  readonly activeGroupBy = signal<GroupBySpec[]>([]);
  readonly activeAggregates = signal<GroupAggregate[]>([]);
  readonly groupByPopoverOpen = signal(false);
  readonly expandedGroups = signal<Record<string, ExpandedGroupState>>({});
  readonly inspectedGroupRow = signal<{ groupKey: string; rowIndex: number } | null>(null);
  readonly copiedGroupedJson = signal(false);
  readonly activeRawSelect = signal('');
  readonly activeRawWhere = signal('');
  readonly openColumnFilter = signal<string | null>(null);
  readonly openColumnFilterOrigin = signal<CdkOverlayOrigin | null>(null);
  readonly fkDisplayColumns = signal<Record<string, string>>({});
  readonly fkHints = signal<Record<string, Record<string, string>>>({});
  readonly fkMeta = signal<Record<string, RelatedTableInfo>>({});
  readonly selectedRowIndices = signal<Set<number>>(new Set());

  readonly inspectedRowIndex = signal<number | null>(null);
  readonly activeCell = signal<EditingCell | null>(null);
  readonly editingCell = signal<EditingCell | null>(null);
  readonly inlineEditorKind = signal<CellEditorKind>('text');
  readonly inlineEnumOptions = signal<string[]>([]);
  readonly inlineColNullable = signal<boolean>(true);
  readonly inlineValue = signal('');
  readonly inlineNull = signal(false);

  readonly pendingEdits = signal<Record<string, PendingCellEdit>>({});
  readonly undoStack = signal<Record<string, PendingCellEdit>[]>([]);
  readonly redoStack = signal<Record<string, PendingCellEdit>[]>([]);
  readonly savedCellsFlash = signal<Set<string>>(new Set());
  readonly columnWidths = signal<Record<string, number>>({});

  private inlineFocusMode: 'select' | 'end' | 'start' = 'select';
  private cancellingInline = false;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private copyGroupedJsonTimer: ReturnType<typeof setTimeout> | null = null;
  private removeResizeListeners: (() => void) | null = null;

  readonly insertFields = signal<InsertFieldState[]>([]);
  readonly alterPreviewSQL = signal<string | null>(null);
  readonly alterError = signal<string | null>(null);
  readonly loadedRawSelect = signal('');
  readonly fkRefTableDraft = signal('');
  readonly fkFetchedRefColumns = signal<Record<string, AutocompleteOption[]>>({});

  colEditingOrigName: string | null = null;
  colForm = {
    name: '',
    type: 'VARCHAR(255)',
    nullable: true,
    defaultValue: '',
    defaultExpr: false,
    autoIncrement: false,
    comment: '',
  };
  idxForm = { name: '', columnsCsv: '', unique: false, type: 'BTREE' };
  fkForm = {
    name: '',
    column: '',
    referencedTable: '',
    referencedColumn: 'id',
    onDelete: 'CASCADE',
    onUpdate: '',
  };
  private pendingDropAlter: AlterTableRequest | null = null;

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly hasRawSelect = computed(() => this.activeRawSelect().trim().length > 0);
  readonly hasAggregateRawSelect = computed(() => isAggregateRawSelect(this.activeRawSelect()));
  readonly hasGroupBy = computed(() => this.activeGroupBy().length > 0);
  readonly showGroupDrillDown = computed(
    () =>
      this.hasGroupBy() &&
      !(this.hasAggregateRawSelect() && /^\s*(select\s+)?distinct\b/i.test(this.activeRawSelect()))
  );
  readonly canEditRawSelect = computed(
    () =>
      !this.hasGroupBy() &&
      !this.hasAggregateRawSelect() &&
      this.loadedRawSelect() === this.activeRawSelect().trim() &&
      (this.rowPage()?.primaryKey?.length ?? 0) > 0
  );
  readonly isDataReadOnly = computed(
    () =>
      this.isReadOnly() ||
      this.hasGroupBy() ||
      (this.hasRawSelect() && !this.canEditRawSelect())
  );
  readonly schemaColumnSet = computed(
    () => new Set((this.schema()?.columns ?? []).map((c) => c.name))
  );
  readonly localColumnOptions = computed<AutocompleteOption[]>(() =>
    (this.schema()?.columns ?? []).map((c) => ({
      value: c.name,
      detail: c.type,
      badge: c.key === 'PRI' ? 'PK' : undefined,
    }))
  );
  readonly fkTableOptions = computed<AutocompleteOption[]>(() => {
    const objs = this.schemaStore.objectsByDb?.()[this.database()]?.objects ?? [];
    const curSchema = this.schemaName() || 'public';
    const pg = this.isPostgres();
    const seen = new Set<string>();
    const out: AutocompleteOption[] = [];
    for (const o of objs) {
      if (o.type !== 'table') {
        continue;
      }
      const value = pg && o.schema && o.schema !== curSchema ? `${o.schema}.${o.name}` : o.name;
      if (seen.has(value)) {
        continue;
      }
      seen.add(value);
      out.push({ value, detail: o.schema || undefined });
    }
    out.sort((a, b) => a.value.localeCompare(b.value));
    return out;
  });
  readonly fkRefColumnOptions = computed<AutocompleteOption[]>(() => {
    const ref = this.fkRefTableDraft().trim();
    if (!ref) {
      return [];
    }
    const cachedSchema = this.fkFetchedRefColumns()[ref];
    if (cachedSchema && cachedSchema.length > 0) {
      return cachedSchema;
    }
    const colsMap = this.schemaStore.objectsByDb?.()[this.database()]?.columns ?? {};
    let cols = colsMap[ref];
    if (!cols && this.isPostgres() && !ref.includes('.') && this.schemaName()) {
      cols = colsMap[`${this.schemaName()}.${ref}`];
    }
    return (cols ?? []).map((c) => ({ value: c }));
  });
  readonly dialect = computed<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>(() => {
    const eng = this.auth.session()?.engine;
    if (eng === 'postgres') return 'postgres';
    if (eng === 'mariadb') return 'mariadb';
    if (eng === 'sqlite') return 'sqlite';
    return 'mysql';
  });
  readonly editorSchema = computed(() =>
    this.schemaStore.getEditorSchema?.(this.database()) ?? {}
  );
  readonly isPostgres = computed(
    () => this.auth.session()?.capabilities?.engine === 'postgres'
  );
  readonly isSqlite = computed(
    () => this.auth.session()?.capabilities?.engine === 'sqlite'
  );
  readonly indexMethods = computed(() =>
    this.isPostgres()
      ? ['BTREE', 'HASH', 'GIN', 'GIST', 'BRIN']
      : this.isSqlite()
        ? ['BTREE']
        : ['BTREE', 'HASH', 'FULLTEXT']
  );
  readonly selectedCount = computed(() => this.selectedRowIndices().size);
  readonly pageColumns = computed(() => this.rowPage()?.columns ?? []);
  readonly totalTableWidth = computed(() => {
    const cols = this.rowPage()?.columns ?? [];
    const checkboxWidth = this.isDataReadOnly() ? 0 : 36;
    const drillWidth = this.showGroupDrillDown() ? 80 : 0;
    return checkboxWidth + drillWidth + cols.reduce((sum, col) => sum + this.getColumnWidth(col), 0);
  });
  readonly pendingCount = computed(() => Object.keys(this.pendingEdits()).length);
  readonly pendingRowCount = computed(
    () => new Set(Object.values(this.pendingEdits()).map((e) => e.rowIndex)).size
  );
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  readonly tableSavedFilters = computed(() =>
    this.savedTableFilters.forTable(this.database(), this.table(), this.schemaName() || undefined)
  );
  readonly activeSavedFilter = computed(() => {
    const id = this.activeSavedFilterId();
    if (!id) {
      return null;
    }
    return this.tableSavedFilters().find((f) => f.id === id) ?? null;
  });
  readonly currentFilterState = computed<SavedTableFilterState>(() => ({
    filters: this.activeFilters(),
    groupBy: this.activeGroupBy(),
    aggregates: this.activeAggregates(),
    rawSelect: this.activeRawSelect(),
    rawWhere: this.activeRawWhere(),
    sortColumn: this.sortColumn(),
    sortDir: this.sortDir(),
    pageSize: this.pageSize(),
    viewMode: this.dataViewMode(),
    fkDisplayColumns: this.fkDisplayColumns(),
  }));
  readonly currentFilterSummary = computed(() => summarizeFilterState(this.currentFilterState()));

  readonly displayRows = computed<unknown[][]>(() => {
    const base = this.rowPage()?.rows ?? [];
    const pending = this.pendingEdits();
    if (Object.keys(pending).length === 0) {
      return base;
    }
    return base.map((row, rowIdx) => {
      let cloned: unknown[] | null = null;
      for (let colIdx = 0; colIdx < row.length; colIdx++) {
        const hit = pending[`${rowIdx}:${colIdx}`];
        if (hit) {
          if (!cloned) {
            cloned = [...row];
          }
          cloned[colIdx] = hit.newValue;
        }
      }
      return cloned ?? row;
    });
  });

  readonly inspectedRow = computed(() => {
    const idx = this.inspectedRowIndex();
    const rows = this.displayRows();
    if (idx === null || idx < 0 || idx >= rows.length) {
      return null;
    }
    return { rowIndex: idx, row: rows[idx] };
  });

  readonly anyGroupExpanded = computed(() =>
    Object.values(this.expandedGroups()).some((g) => g.expanded)
  );

  private readonly activeInspectedGroupState = computed<ExpandedGroupState | null>(() => {
    const sel = this.inspectedGroupRow();
    if (!sel) {
      return null;
    }
    const g = this.expandedGroups()[sel.groupKey];
    if (!g || !g.expanded || sel.rowIndex < 0 || sel.rowIndex >= g.rows.length) {
      return null;
    }
    return g;
  });

  readonly inspectorColumns = computed<ResultColumn[]>(() => {
    const g = this.activeInspectedGroupState();
    return g ? g.columns : this.pageColumns();
  });

  readonly inspectorRow = computed<unknown[] | null>(() => {
    const sel = this.inspectedGroupRow();
    const g = this.activeInspectedGroupState();
    if (sel && g) {
      return g.rows[sel.rowIndex] ?? null;
    }
    return this.inspectedRow()?.row ?? null;
  });

  readonly inspectorRowNumber = computed<number>(() => {
    const sel = this.inspectedGroupRow();
    const g = this.activeInspectedGroupState();
    if (sel && g) {
      return sel.rowIndex + 1;
    }
    return this.inspectedRow() ? this.inspectedRow()!.rowIndex + 1 : 0;
  });

  readonly inspectorTotalRows = computed<number>(() => {
    const g = this.activeInspectedGroupState();
    return g ? g.rows.length : (this.rowPage()?.rows?.length ?? 0);
  });

  readonly inspectorPrimaryKey = computed<string[]>(() => {
    const g = this.activeInspectedGroupState();
    return g ? g.primaryKey : (this.rowPage()?.primaryKey ?? []);
  });

  readonly allSelected = computed(() => {
    const rows = this.rowPage()?.rows ?? [];
    return rows.length > 0 && this.selectedRowIndices().size === rows.length;
  });

  readonly totalPages = computed(() => {
    const p = this.rowPage();
    if (!p || p.totalRows <= 0) {
      return 1;
    }
    return Math.max(1, Math.ceil(p.totalRows / p.pageSize));
  });

  readonly rangeStart = computed(() => {
    const p = this.rowPage();
    if (!p || p.totalRows === 0 || p.rows.length === 0) {
      return 0;
    }
    return (p.page - 1) * p.pageSize + 1;
  });

  readonly rangeEnd = computed(() => {
    const p = this.rowPage();
    if (!p || p.rows.length === 0) {
      return 0;
    }
    return (p.page - 1) * p.pageSize + p.rows.length;
  });

  private destroyed = false;
  private fkTableEpoch = 0;
  private fkColSeq: Record<string, number> = {};
  private groupExpandEpoch = 0;
  private lastReconnectSeq = 0;
  private lastAppliedFilterSeq = 0;
  private lastSavePopoverSeq = 0;
  private readonly filterOwnerId = `tb-${Math.random().toString(36).slice(2, 9)}`;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.removeResizeListeners?.();
      if (this.flashTimer) {
        clearTimeout(this.flashTimer);
      }
      if (this.copyGroupedJsonTimer) {
        clearTimeout(this.copyGroupedJsonTimer);
      }
      this.savedTableFilters.clearLiveState(
        this.filterOwnerId,
        this.database(),
        this.table(),
        this.schemaName() || undefined
      );
    });

    effect((onCleanup) => {
      const db = this.database();
      const tbl = this.table();
      const sch = this.schemaName() || undefined;
      const state = this.currentFilterState();
      this.savedTableFilters.setLiveState(this.filterOwnerId, db, tbl, sch, state);
      onCleanup(() => {
        this.savedTableFilters.clearLiveState(this.filterOwnerId, db, tbl, sch);
      });
    });

    effect(() => {
      const db = this.database();
      const tbl = this.table();
      const sch = this.schemaName();
      untracked(() => {
        this.page.set(1);
        this.sortColumn.set('');
        this.sortDir.set('');
        this.activeFilters.set([]);
        this.activeGroupBy.set([]);
        this.activeAggregates.set([]);
        this.groupByPopoverOpen.set(false);
        this.resetExpandedGroups();
        this.activeRawSelect.set('');
        this.activeRawWhere.set('');
        this.activeSavedFilterId.set(null);
        this.savedFiltersOpen.set(false);
        this.openColumnFilter.set(null);
        this.openColumnFilterOrigin.set(null);
        this.fkDisplayColumns.set({});
        this.fkHints.set({});
        this.fkMeta.set({});
        this.fkTableEpoch++;
        this.fkColSeq = {};
        this.filterBarRef()?.resetUiState();
        this.selectedRowIndices.set(new Set());
        this.inspectedRowIndex.set(null);
        this.activeCell.set(null);
        this.editingCell.set(null);
        this.columnWidths.set({});
        this.clearPendingState();

        const initFilterId = this.savedFilterId();
        const initSeq = this.savedFilterApplySeq();
        if (initFilterId && initSeq > this.lastAppliedFilterSeq) {
          this.lastAppliedFilterSeq = initSeq;
          const preset = this.savedTableFilters.getById(initFilterId);
          if (preset) {
            this.applySavedFilterState(preset);
          }
        }

        void this.loadAll(db, tbl, sch || undefined);
      });
    });

    effect(() => {
      const seq = this.savedFilterApplySeq();
      const id = this.savedFilterId();
      if (!id || seq <= this.lastAppliedFilterSeq) {
        return;
      }
      this.lastAppliedFilterSeq = seq;
      untracked(() => {
        const preset = this.savedTableFilters.getById(id);
        if (!preset) {
          return;
        }
        this.applySavedFilter(preset);
      });
    });

    effect(() => {
      const req = this.savedTableFilters.openSavePopoverRequest();
      const myTabId = this.tabId();
      if (!req || !myTabId || req.tabId !== myTabId || req.seq <= this.lastSavePopoverSeq) {
        return;
      }
      this.lastSavePopoverSeq = req.seq;
      untracked(() => {
        this.switchSubView('data');
        this.openSavedFiltersPopover();
      });
    });

    effect(() => {
      const target = this.initialSubView();
      untracked(() => {
        if (target) {
          this.subView.set(target);
        }
      });
    });

    effect(() => {
      const open = this.workspace.rightPanelOpen();
      const rows = this.rowPage()?.rows ?? [];
      untracked(() => {
        if (open && this.inspectedRowIndex() === null && rows.length > 0) {
          this.inspectedRowIndex.set(0);
        }
      });
    });

    effect(() => {
      const seq = this.auth.reconnectSeq?.() ?? 0;
      if (seq > this.lastReconnectSeq) {
        this.lastReconnectSeq = seq;
        untracked(() => {
          if (this.error()) {
            void this.refresh();
          }
        });
      }
    });

    effect(() => {
      const inputEl = this.inlineInputRef()?.nativeElement;
      const selectEl = this.inlineSelectRef()?.nativeElement;
      const textareaEl = this.inlineTextareaRef()?.nativeElement;
      untracked(() => {
        if (inputEl) {
          inputEl.focus();
          const kind = this.inlineEditorKind();
          if (kind === 'text') {
            const len = inputEl.value.length;
            if (this.inlineFocusMode === 'end') {
              inputEl.setSelectionRange(len, len);
            } else if (this.inlineFocusMode === 'start') {
              inputEl.setSelectionRange(0, 0);
            } else {
              inputEl.select();
            }
          }
          return;
        }
        if (selectEl) {
          selectEl.focus();
          return;
        }
        if (textareaEl) {
          textareaEl.focus();
          const len = textareaEl.value.length;
          textareaEl.setSelectionRange(len, len);
        }
      });
    });
  }

  getColumnWidth(col: ResultColumn): number {
    const custom = this.columnWidths()[col.name];
    if (custom !== undefined) {
      return Math.min(this.maxColumnWidth, Math.max(this.minColumnWidth, custom));
    }
    const t = col.type.toLowerCase();
    let baseWidth = 168;
    if (t.startsWith('tinyint(1)') || t === 'bool' || t === 'boolean') {
      baseWidth = 96;
    } else if (/^(tinyint|smallint|mediumint|int|bigint|year|float|double|decimal|numeric)/.test(t)) {
      baseWidth = 116;
    } else if (t === 'date') {
      baseWidth = 120;
    } else if (t === 'time') {
      baseWidth = 112;
    } else if (/^(datetime|timestamp)/.test(t)) {
      baseWidth = 172;
    } else if (/text|json|blob/.test(t)) {
      baseWidth = 220;
    } else if (/^(varchar|char|enum|set)/.test(t)) {
      baseWidth = 180;
    }
    const headerMin = col.name.length * 8 + 56;
    return Math.min(this.defaultMaxColumnWidth, Math.max(96, baseWidth, headerMin));
  }

  startColumnResize(event: MouseEvent, col: ResultColumn): void {
    event.preventDefault();
    event.stopPropagation();
    this.removeResizeListeners?.();

    const startX = event.clientX;
    const startWidth = this.getColumnWidth(col);

    const onMouseMove = (moveEv: MouseEvent) => {
      const nextWidth = Math.min(
        this.maxColumnWidth,
        Math.max(this.minColumnWidth, Math.round(startWidth + (moveEv.clientX - startX)))
      );
      this.columnWidths.update((curr) => ({ ...curr, [col.name]: nextWidth }));
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      this.removeResizeListeners = null;
    };

    const onMouseUp = () => cleanup();

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    this.removeResizeListeners = cleanup;
  }

  resetColumnWidth(event: MouseEvent, colName: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.columnWidths.update((curr) => {
      if (!(colName in curr)) {
        return curr;
      }
      const next = { ...curr };
      delete next[colName];
      return next;
    });
  }

  setDataViewMode(mode: 'grid' | 'json'): void {
    if (mode === 'json') {
      if (this.editingCell()) {
        this.stageActiveInlineEdit();
      }
      this.closeColumnFilter();
    }
    this.dataViewMode.set(mode);
  }

  onJsonRowSelect(rowIdx: number): void {
    this.inspectedRowIndex.set(rowIdx);
  }

  isConnectionError(msg: string): boolean {
    return isConnectionDroppedMessage(msg);
  }

  async reconnectAndRetry(): Promise<void> {
    if (typeof this.auth.reconnect !== 'function') {
      return;
    }
    const sess = this.auth.session();
    let fallbackReq = undefined;
    if (sess?.connectionId && this.connectionStore) {
      const saved = this.connectionStore.getById(sess.connectionId);
      if (saved) {
        const sshQuick =
          !saved.ssh?.enabled ||
          saved.ssh.authMethod === 'key_file' ||
          saved.ssh.authMethod === 'agent' ||
          saved.ssh.hasSavedSecret === true;
        const hasPassword = saved.hasSavedPassword === true || saved.rememberPassword === true;
        if (saved.engine === 'sqlite' || (sshQuick && hasPassword)) {
          fallbackReq = buildLoginRequest(saved);
        }
      }
    }
    const res = await this.auth.reconnect(fallbackReq);
    if (res === 'reconnected') {
      await this.refresh();
    } else if (res === 'needs_credentials') {
      this.connectionStore?.requestOpenManager(sess?.connectionId);
    }
  }

  async refresh(): Promise<void> {
    await this.loadAll(this.database(), this.table(), this.schemaName() || undefined);
  }

  private async loadAll(db: string, tbl: string, sch = this.schemaName() || undefined): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.resetExpandedGroups();
    try {
      const requestedRawSelect =
        this.activeGroupBy().length > 0
          ? this.hasAggregateRawSelect()
            ? this.activeRawSelect()
            : ''
          : this.activeRawSelect();
      const [schemaRes, rowsRes] = await Promise.all([
        sch ? this.api.getTableSchema(db, tbl, sch) : this.api.getTableSchema(db, tbl),
        this.api.queryRows(db, tbl, {
          ...(sch ? { schema: sch } : {}),
          page: this.page(),
          pageSize: this.pageSize(),
          sortColumn: this.sortColumn(),
          sortDir: this.sortDir(),
          filters: this.activeFilters(),
          rawSelect: requestedRawSelect,
          rawWhere: this.activeRawWhere(),
          ...(this.activeGroupBy().length > 0
            ? {
                groupBy: this.activeGroupBy(),
                ...(this.activeAggregates().length > 0
                  ? { aggregates: this.activeAggregates() }
                  : {}),
              }
            : {}),
        }),
      ]);
      this.schema.set(schemaRes);
      this.loadedRawSelect.set(requestedRawSelect.trim());
      this.rowPage.set(rowsRes);
      this.selectedRowIndices.set(new Set());
      this.editingCell.set(null);
      this.clearPendingState();
      if (
        this.inspectedRowIndex() !== null &&
        this.inspectedRowIndex()! >= rowsRes.rows.length
      ) {
        this.inspectedRowIndex.set(rowsRes.rows.length > 0 ? 0 : null);
      }
      void this.loadFKHintsForPage(schemaRes, rowsRes);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load table data'));
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRowsOnly(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.resetExpandedGroups();
    try {
      const sch = this.schemaName() || undefined;
      const requestedRawSelect =
        this.activeGroupBy().length > 0
          ? this.hasAggregateRawSelect()
            ? this.activeRawSelect()
            : ''
          : this.activeRawSelect();
      const rowsRes = await this.api.queryRows(this.database(), this.table(), {
        ...(sch ? { schema: sch } : {}),
        page: this.page(),
        pageSize: this.pageSize(),
        sortColumn: this.sortColumn(),
        sortDir: this.sortDir(),
        filters: this.activeFilters(),
        rawSelect: requestedRawSelect,
        rawWhere: this.activeRawWhere(),
        ...(this.activeGroupBy().length > 0
          ? {
              groupBy: this.activeGroupBy(),
              ...(this.activeAggregates().length > 0
                ? { aggregates: this.activeAggregates() }
                : {}),
            }
          : {}),
      });
      this.loadedRawSelect.set(requestedRawSelect.trim());
      this.rowPage.set(rowsRes);
      this.selectedRowIndices.set(new Set());
      this.editingCell.set(null);
      this.clearPendingState();
      if (
        this.inspectedRowIndex() !== null &&
        this.inspectedRowIndex()! >= rowsRes.rows.length
      ) {
        this.inspectedRowIndex.set(rowsRes.rows.length > 0 ? 0 : null);
      }
      void this.loadFKHintsForPage(this.schema(), rowsRes);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load rows'));
    } finally {
      this.loading.set(false);
    }
  }

  isSchemaColumn(colName: string): boolean {
    return this.schemaColumnSet().has(colName);
  }

  isSortableColumn(colName: string): boolean {
    if (this.hasGroupBy() && !this.hasRawSelect()) {
      return true;
    }
    return this.isSchemaColumn(colName);
  }

  isGroupSortColumn(colName: string, colIdx: number): boolean {
    return (
      colIdx <= this.activeGroupBy().length + this.activeAggregates().length ||
      this.isSchemaColumn(colName)
    );
  }

  toggleSort(colName: string): void {
    if (!this.isSortableColumn(colName)) {
      return;
    }
    if (this.sortColumn() !== colName) {
      this.sortColumn.set(colName);
      this.sortDir.set('asc');
    } else if (this.sortDir() === 'asc') {
      this.sortDir.set('desc');
    } else {
      this.sortColumn.set('');
      this.sortDir.set('');
    }
    this.page.set(1);
    void this.loadRowsOnly();
  }

  onFiltersChange(filters: RowFilter[]): void {
    this.activeFilters.set(filters);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  toggleGroupByPopover(): void {
    if (this.groupByPopoverOpen()) {
      this.closeGroupByPopover();
      return;
    }
    this.closeColumnFilter();
    this.savedFiltersOpen.set(false);
    this.filterBarRef()?.closeAllPopovers();
    this.groupByPopoverOpen.set(true);
  }

  closeGroupByPopover(): void {
    this.groupByPopoverOpen.set(false);
  }

  onGroupByChange(nextGroupBy: GroupBySpec[]): void {
    this.activeGroupBy.set(nextGroupBy);
    if (nextGroupBy.length === 0) {
      this.activeAggregates.set([]);
    }
    this.sortColumn.set('');
    this.sortDir.set('');
    this.page.set(1);
    this.selectedRowIndices.set(new Set());
    this.editingCell.set(null);
    this.activeCell.set(null);
    this.clearPendingState();
    void this.loadRowsOnly();
  }

  onAggregatesChange(nextAggregates: GroupAggregate[]): void {
    this.activeAggregates.set(nextAggregates);
    this.sortColumn.set('');
    this.sortDir.set('');
    this.page.set(1);
    void this.loadRowsOnly();
  }

  drillDownGroupRow(rowIdx: number): void {
    if (!this.showGroupDrillDown()) {
      return;
    }
    const row = this.displayRows()[rowIdx];
    const specs = this.activeGroupBy();
    if (!row || specs.length === 0) {
      return;
    }
    const drillFilters = buildGroupDrillDownFilters(specs, row);
    const groupedCols = new Set(specs.map((s) => s.column));
    const preserved = this.activeFilters().filter((f) => !groupedCols.has(f.column));
    this.activeFilters.set([...preserved, ...drillFilters]);
    if (this.hasAggregateRawSelect()) {
      this.activeRawSelect.set('');
      this.filterBarRef()?.rawSelectOpen.set(false);
    }
    this.activeGroupBy.set([]);
    this.activeAggregates.set([]);
    this.resetExpandedGroups();
    this.sortColumn.set('');
    this.sortDir.set('');
    this.page.set(1);
    this.selectedRowIndices.set(new Set());
    this.editingCell.set(null);
    this.activeCell.set(null);
    this.clearPendingState();
    void this.loadRowsOnly();
  }

  private resetExpandedGroups(): void {
    this.groupExpandEpoch++;
    this.expandedGroups.set({});
    this.inspectedGroupRow.set(null);
  }

  getGroupRowKey(row: readonly unknown[]): string {
    return JSON.stringify(row.slice(0, this.activeGroupBy().length));
  }

  getExpandedGroup(row: readonly unknown[]): ExpandedGroupState | null {
    return this.expandedGroups()[this.getGroupRowKey(row)] ?? null;
  }

  getGroupSummaryMetrics(
    pageData: RowPage,
    row: readonly unknown[]
  ): {
    keys: { column: string; label: string; value: unknown; fkHint: string | null }[];
    countValue: unknown;
    aggregates: { name: string; value: unknown }[];
  } {
    const specs = this.activeGroupBy();
    const keys = specs.map((spec, idx) => {
      const value = row[idx];
      return {
        column: spec.column,
        label: formatGroupByLabel(spec),
        value,
        fkHint: spec.granularity ? null : this.getCellFKHint(spec.column, value),
      };
    });
    const countIdx = specs.length;
    const countValue = row[countIdx];
    const keyColNames = new Set(keys.map((k) => k.column));
    const aggregates: { name: string; value: unknown }[] = [];
    for (let i = countIdx + 1; i < pageData.columns.length; i++) {
      const colName = pageData.columns[i].name;
      if (keyColNames.has(colName)) {
        continue;
      }
      aggregates.push({ name: colName, value: row[i] });
    }
    return { keys, countValue, aggregates };
  }

  toggleGroupExpanded(rowIdx: number): void {
    const row = this.displayRows()[rowIdx];
    if (!row) {
      return;
    }
    const key = this.getGroupRowKey(row);
    const existing = this.expandedGroups()[key];
    if (existing) {
      if (existing.expanded) {
        this.expandedGroups.update((curr) => ({
          ...curr,
          [key]: { ...existing, expanded: false },
        }));
        if (this.inspectedGroupRow()?.groupKey === key) {
          this.inspectedGroupRow.set(null);
        }
        return;
      }
      if (existing.columns.length > 0 && !existing.error) {
        this.expandedGroups.update((curr) => ({
          ...curr,
          [key]: { ...existing, expanded: true },
        }));
        return;
      }
    }

    const initial: ExpandedGroupState = {
      expanded: true,
      loading: true,
      loadingMore: false,
      error: null,
      page: 1,
      pageSize: 25,
      totalRows: 0,
      columns: [],
      rows: [],
      primaryKey: [],
    };
    this.expandedGroups.update((curr) => ({ ...curr, [key]: initial }));
    void this.fetchGroupRows(key, row, 1, false);
  }

  private async fetchGroupRows(
    key: string,
    groupRow: readonly unknown[],
    targetPage: number,
    append: boolean
  ): Promise<void> {
    const epoch = this.groupExpandEpoch;
    const specs = this.activeGroupBy();
    const drillFilters = buildGroupDrillDownFilters(specs, groupRow);
    const combinedFilters = [...this.activeFilters(), ...drillFilters];
    const sch = this.schemaName() || undefined;

    try {
      const res = await this.api.queryRows(this.database(), this.table(), {
        ...(sch ? { schema: sch } : {}),
        page: targetPage,
        pageSize: 25,
        filters: combinedFilters,
        rawSelect:
          this.hasRawSelect() && !this.hasAggregateRawSelect() ? this.activeRawSelect() : '',
        rawWhere: this.activeRawWhere(),
      });
      if (this.destroyed || epoch !== this.groupExpandEpoch) {
        return;
      }
      this.expandedGroups.update((curr) => {
        const prev = curr[key];
        const nextRows = append && prev ? [...prev.rows, ...res.rows] : res.rows;
        return {
          ...curr,
          [key]: {
            expanded: prev ? prev.expanded : true,
            loading: false,
            loadingMore: false,
            error: null,
            page: res.page,
            pageSize: res.pageSize,
            totalRows: res.totalRows,
            columns: res.columns,
            rows: nextRows,
            primaryKey: res.primaryKey,
          },
        };
      });
      void this.loadFKHintsForPage(this.schema(), res);
    } catch (err: unknown) {
      if (this.destroyed || epoch !== this.groupExpandEpoch) {
        return;
      }
      const msg = extractApiError(err, 'Failed to load group rows');
      this.expandedGroups.update((curr) => {
        const prev = curr[key];
        return {
          ...curr,
          [key]: {
            expanded: prev ? prev.expanded : true,
            loading: false,
            loadingMore: false,
            error: msg,
            page: prev?.page ?? 1,
            pageSize: prev?.pageSize ?? 25,
            totalRows: prev?.totalRows ?? 0,
            columns: prev?.columns ?? [],
            rows: prev?.rows ?? [],
            primaryKey: prev?.primaryKey ?? [],
          },
        };
      });
    }
  }

  loadMoreGroupRows(rowIdx: number, event: Event): void {
    event.stopPropagation();
    const row = this.displayRows()[rowIdx];
    if (!row) {
      return;
    }
    const key = this.getGroupRowKey(row);
    const curr = this.expandedGroups()[key];
    if (!curr || curr.loading || curr.loadingMore || curr.rows.length >= curr.totalRows) {
      return;
    }
    this.expandedGroups.update((map) => ({
      ...map,
      [key]: { ...curr, loadingMore: true, error: null },
    }));
    void this.fetchGroupRows(key, row, curr.page + 1, true);
  }

  retryGroupRows(rowIdx: number, event: Event): void {
    event.stopPropagation();
    const row = this.displayRows()[rowIdx];
    if (!row) {
      return;
    }
    const key = this.getGroupRowKey(row);
    this.expandedGroups.update((map) => ({
      ...map,
      [key]: {
        expanded: true,
        loading: true,
        loadingMore: false,
        error: null,
        page: 1,
        pageSize: 25,
        totalRows: 0,
        columns: [],
        rows: [],
        primaryKey: [],
      },
    }));
    void this.fetchGroupRows(key, row, 1, false);
  }

  toggleAllGroupsExpanded(): void {
    if (this.anyGroupExpanded()) {
      this.expandedGroups.update((map) => {
        const next: Record<string, ExpandedGroupState> = {};
        for (const [k, v] of Object.entries(map)) {
          next[k] = { ...v, expanded: false };
        }
        return next;
      });
      this.inspectedGroupRow.set(null);
      return;
    }

    const rows = this.displayRows();
    const toFetch: { key: string; row: unknown[] }[] = [];
    const updates: Record<string, ExpandedGroupState> = { ...this.expandedGroups() };
    for (const row of rows) {
      const key = this.getGroupRowKey(row);
      const existing = updates[key];
      if (existing && existing.columns.length > 0 && !existing.error) {
        updates[key] = { ...existing, expanded: true };
      } else if (!existing?.loading) {
        updates[key] = {
          expanded: true,
          loading: true,
          loadingMore: false,
          error: null,
          page: 1,
          pageSize: 25,
          totalRows: 0,
          columns: [],
          rows: [],
          primaryKey: [],
        };
        toFetch.push({ key, row });
      }
    }
    this.expandedGroups.set(updates);

    if (toFetch.length > 0) {
      const epoch = this.groupExpandEpoch;
      const concurrency = 4;
      let cursor = 0;
      const worker = async () => {
        while (cursor < toFetch.length) {
          if (this.destroyed || epoch !== this.groupExpandEpoch) {
            return;
          }
          const item = toFetch[cursor++];
          await this.fetchGroupRows(item.key, item.row, 1, false);
        }
      };
      for (let i = 0; i < Math.min(concurrency, toFetch.length); i++) {
        void worker();
      }
    }
  }

  selectExpandedGroupRow(groupKey: string, rowIdx: number): void {
    this.inspectedRowIndex.set(null);
    this.inspectedGroupRow.set({ groupKey, rowIndex: rowIdx });
  }

  isExpandedGroupRowSelected(groupKey: string, rowIdx: number): boolean {
    const sel = this.inspectedGroupRow();
    return sel !== null && sel.groupKey === groupKey && sel.rowIndex === rowIdx;
  }

  getSelectedExpandedGroupRowIndex(groupKey: string): number | null {
    const sel = this.inspectedGroupRow();
    return sel !== null && sel.groupKey === groupKey ? sel.rowIndex : null;
  }

  copyGroupedJson(): void {
    const pageData = this.rowPage();
    if (!pageData) {
      return;
    }
    const rows = this.displayRows();
    const summaryObjs = rowsToJsonObjects(pageData.columns, rows);
    const payload = summaryObjs.map((obj, idx) => {
      const gState = this.getExpandedGroup(rows[idx]);
      if (gState && !gState.loading && !gState.error && gState.columns.length > 0) {
        return {
          ...obj,
          rows: rowsToJsonObjects(gState.columns, gState.rows),
        };
      }
      return obj;
    });
    this.clipboard.copy(JSON.stringify(payload, null, 2));
    this.copiedGroupedJson.set(true);
    if (this.copyGroupedJsonTimer) {
      clearTimeout(this.copyGroupedJsonTimer);
    }
    this.copyGroupedJsonTimer = setTimeout(() => this.copiedGroupedJson.set(false), 1500);
  }

  onRawSelectChange(rawSelect: string): void {
    this.activeRawSelect.set(rawSelect);
    this.page.set(1);
    this.selectedRowIndices.set(new Set());
    this.editingCell.set(null);
    this.activeCell.set(null);
    this.clearPendingState();
    void this.loadRowsOnly();
  }

  onRawWhereChange(rawWhere: string): void {
    this.activeRawWhere.set(rawWhere);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  toggleFilterPopover(): void {
    this.closeColumnFilter();
    this.groupByPopoverOpen.set(false);
    this.savedFiltersOpen.set(false);
    this.filterBarRef()?.toggleAddPopover();
  }

  toggleRawSelectBar(): void {
    this.closeColumnFilter();
    this.groupByPopoverOpen.set(false);
    this.savedFiltersOpen.set(false);
    this.filterBarRef()?.toggleRawSelect();
  }

  toggleRawWhereBar(): void {
    this.closeColumnFilter();
    this.groupByPopoverOpen.set(false);
    this.savedFiltersOpen.set(false);
    this.filterBarRef()?.toggleRawWhere();
  }

  toggleSavedFiltersPopover(): void {
    if (this.savedFiltersOpen()) {
      this.closeSavedFiltersPopover();
      return;
    }
    this.openSavedFiltersPopover();
  }

  openSavedFiltersPopover(): void {
    this.closeColumnFilter();
    this.groupByPopoverOpen.set(false);
    this.filterBarRef()?.closeAllPopovers();
    this.saveFilterName.set(
      this.savedTableFilters.suggestName(
        this.database(),
        this.table(),
        this.currentFilterState(),
        this.schemaName() || undefined
      )
    );
    this.savedFiltersOpen.set(true);
    setTimeout(() => {
      const el = this.saveFilterNameInputRef()?.nativeElement;
      el?.focus();
      el?.select();
    }, 0);
  }

  closeSavedFiltersPopover(): void {
    this.savedFiltersOpen.set(false);
  }

  summarizeSavedFilter(filter: SavedTableFilter): string {
    return summarizeFilterState(filter);
  }

  saveCurrentFilter(): void {
    const name = this.saveFilterName().trim();
    if (!name) {
      return;
    }
    const saved = this.savedTableFilters.save({
      name,
      database: this.database(),
      schema: this.schemaName() || undefined,
      table: this.table(),
      state: this.currentFilterState(),
    });
    this.activeSavedFilterId.set(saved.id);
    this.saveFilterName.set('');
  }

  updateActiveSavedFilter(): void {
    const active = this.activeSavedFilter();
    if (!active) {
      return;
    }
    const updated = this.savedTableFilters.save({
      name: active.name,
      database: this.database(),
      schema: this.schemaName() || undefined,
      table: this.table(),
      state: this.currentFilterState(),
      overwriteId: active.id,
    });
    this.activeSavedFilterId.set(updated.id);
  }

  switchSubView(view: 'data' | 'structure' | 'operations'): void {
    this.subView.set(view);
    const id = this.tabId();
    if (id) {
      this.workspace.updateTableSubView(id, view);
    }
  }

  applySavedFilter(filter: SavedTableFilter): void {
    this.applySavedFilterState(filter);
    this.switchSubView('data');
    this.savedFiltersOpen.set(false);
    this.page.set(1);
    this.selectedRowIndices.set(new Set());
    this.editingCell.set(null);
    this.activeCell.set(null);
    this.clearPendingState();
    void this.loadRowsOnly();
  }

  deleteSavedFilter(event: Event, id: string): void {
    event.stopPropagation();
    this.savedTableFilters.delete(id);
    if (this.activeSavedFilterId() === id) {
      this.activeSavedFilterId.set(null);
    }
  }

  private applySavedFilterState(filter: SavedTableFilter): void {
    const snap = cloneFilterState(filter);
    this.activeFilters.set(snap.filters);
    this.activeGroupBy.set(snap.groupBy ?? []);
    this.activeAggregates.set(snap.aggregates ?? []);
    this.activeRawSelect.set(snap.rawSelect ?? '');
    this.activeRawWhere.set(snap.rawWhere ?? '');
    this.sortColumn.set(snap.sortColumn ?? '');
    this.sortDir.set(snap.sortDir ?? '');
    if (snap.pageSize && snap.pageSize > 0) {
      this.pageSize.set(snap.pageSize);
    }
    this.dataViewMode.set(snap.viewMode === 'json' ? 'json' : 'grid');
    this.fkDisplayColumns.set(snap.fkDisplayColumns ?? {});
    this.activeSavedFilterId.set(filter.id);
    this.filterBarRef()?.rawSelectOpen.set(Boolean(snap.rawSelect));
    this.filterBarRef()?.rawWhereOpen.set(Boolean(snap.rawWhere));
  }

  hasColumnFilter(colName: string): boolean {
    return this.activeFilters().some((f) => f.column === colName);
  }

  getColumnType(colName: string): string {
    return this.pageColumns().find((c) => c.name === colName)?.type ?? '';
  }

  toggleColumnFilter(event: MouseEvent, colName: string, origin: CdkOverlayOrigin): void {
    event.stopPropagation();
    if (this.openColumnFilter() === colName) {
      this.closeColumnFilter();
      return;
    }
    this.groupByPopoverOpen.set(false);
    this.savedFiltersOpen.set(false);
    this.filterBarRef()?.closeAllPopovers();
    this.openColumnFilterOrigin.set(origin);
    this.openColumnFilter.set(colName);
  }

  closeColumnFilter(): void {
    this.openColumnFilter.set(null);
    this.openColumnFilterOrigin.set(null);
  }

  onColumnFilterApply(colName: string, nextFilter: RowFilter | RowFilter[] | null): void {
    this.closeColumnFilter();
    const curr = this.activeFilters();
    const withoutCol = curr.filter((f) => f.column !== colName);
    let next: RowFilter[];
    if (nextFilter === null) {
      next = withoutCol;
    } else {
      const additions = Array.isArray(nextFilter) ? nextFilter : [nextFilter];
      if (additions.length === 0) {
        next = withoutCol;
      } else {
        const existingIdx = curr.findIndex((f) => f.column === colName);
        if (existingIdx >= 0) {
          const before: RowFilter[] = [];
          const after: RowFilter[] = [];
          curr.forEach((f, i) => {
            if (f.column === colName) {
              return;
            }
            if (i < existingIdx) {
              before.push(f);
            } else {
              after.push(f);
            }
          });
          next = [...before, ...additions, ...after];
        } else {
          next = [...withoutCol, ...additions];
        }
      }
    }
    this.onFiltersChange(next);
  }

  getCellFKHint(colName: string, cell: unknown): string | null {
    if (cell === null || cell === undefined) {
      return null;
    }
    const map = this.fkHints()[colName];
    if (!map) {
      return null;
    }
    const key = typeof cell === 'string' ? cell : String(cell);
    const hint = map[key];
    return hint !== undefined && hint !== '' ? hint : null;
  }

  isColumnEditable(col: ResultColumn | undefined): boolean {
    return (
      !!col &&
      !this.isDataReadOnly() &&
      !col.isBinary &&
      !col.readOnly &&
      this.schemaColumnSet().has(col.name)
    );
  }

  getCellTooltip(colMeta: ResultColumn, cell: unknown): string {
    const base = this.isColumnEditable(colMeta)
      ? 'Type, press F2/Enter, or double-click to edit inline'
      : 'Click to inspect row';
    const hint = this.getCellFKHint(colMeta.name, cell);
    if (!hint) {
      return base;
    }
    const raw = this.formatCell(cell);
    const meta = this.fkMeta()[colMeta.name];
    if (meta) {
      return `${raw} → ${meta.table}.${meta.displayColumn}: ${hint} (${base})`;
    }
    return `${raw} → ${hint} (${base})`;
  }

  onFKDisplayColumnChange(colName: string, displayCol: string): void {
    this.fkDisplayColumns.update((curr) => ({ ...curr, [colName]: displayCol }));
    this.fkMeta.update((curr) => {
      const existing = curr[colName];
      if (!existing) {
        return curr;
      }
      return { ...curr, [colName]: { ...existing, displayColumn: displayCol } };
    });
    this.fkHints.update((curr) => {
      const next = { ...curr };
      delete next[colName];
      return next;
    });
    void this.loadFKHintsForColumn(colName, this.schema(), this.rowPage(), true);
  }

  onFKLabelsResolved(colName: string, labels: Record<string, string>): void {
    this.fkHints.update((curr) => ({
      ...curr,
      [colName]: { ...(curr[colName] ?? {}), ...labels },
    }));
  }

  private async loadFKHintsForPage(schema: TableSchema | null, page: RowPage | null): Promise<void> {
    if (!schema || !page || !schema.foreignKeys || schema.foreignKeys.length === 0) {
      return;
    }
    if (typeof this.api.queryColumnValues !== 'function') {
      return;
    }
    const seenCols = new Set<string>();
    const tasks: Promise<void>[] = [];
    for (const fk of schema.foreignKeys) {
      if (seenCols.has(fk.column)) {
        continue;
      }
      seenCols.add(fk.column);
      tasks.push(this.loadFKHintsForColumn(fk.column, schema, page, false));
    }
    await Promise.all(tasks);
  }

  private async loadFKHintsForColumn(
    colName: string,
    schema: TableSchema | null,
    page: RowPage | null,
    forceReload: boolean
  ): Promise<void> {
    if (!schema || !page || typeof this.api.queryColumnValues !== 'function') {
      return;
    }
    const colIdx = page.columns.findIndex((c) => c.name === colName);
    if (colIdx === -1) {
      return;
    }
    const existing = forceReload ? {} : (this.fkHints()[colName] ?? {});
    const needed = new Set<string>();
    for (const row of page.rows) {
      const raw = row[colIdx];
      if (raw === null || raw === undefined) {
        continue;
      }
      const key = typeof raw === 'string' ? raw : String(raw);
      if (!(key in existing)) {
        needed.add(key);
      }
    }
    for (const f of this.activeFilters()) {
      if (f.column !== colName) {
        continue;
      }
      const vals = f.values && f.values.length > 0 ? f.values : f.value !== undefined ? [f.value] : [];
      for (const v of vals) {
        if (v !== '' && !(v in existing)) {
          needed.add(v);
        }
      }
    }
    if (needed.size === 0) {
      return;
    }
    const epoch = this.fkTableEpoch;
    const colSeq = (this.fkColSeq[colName] = (this.fkColSeq[colName] ?? 0) + 1);
    const displayColumn = this.fkDisplayColumns()[colName] ?? '';
    const sch = this.schemaName() || undefined;
    try {
      const res = await this.api.queryColumnValues(this.database(), this.table(), colName, {
        ...(sch ? { schema: sch } : {}),
        ...(displayColumn ? { displayColumn } : {}),
        lookupValues: Array.from(needed),
      });
      if (this.destroyed || epoch !== this.fkTableEpoch || colSeq !== this.fkColSeq[colName]) {
        return;
      }
      if (res.related) {
        const rel = res.related;
        this.fkMeta.update((curr) => ({ ...curr, [colName]: rel }));
        if (!this.fkDisplayColumns()[colName]) {
          this.fkDisplayColumns.update((curr) => ({ ...curr, [colName]: rel.displayColumn }));
        }
      }
      if (res.values.length > 0) {
        const patch: Record<string, string> = {};
        for (const opt of res.values) {
          if (opt.label !== undefined && opt.label !== '') {
            patch[opt.value] = opt.label;
          }
        }
        if (Object.keys(patch).length > 0) {
          this.fkHints.update((curr) => ({
            ...curr,
            [colName]: { ...(curr[colName] ?? {}), ...patch },
          }));
        }
      }
    } catch {
      // FK hints are best-effort and must never disrupt table browsing.
    }
  }

  goToPage(nextPage: number): void {
    if (nextPage < 1 || nextPage > this.totalPages()) {
      return;
    }
    this.page.set(nextPage);
    void this.loadRowsOnly();
  }

  changePageSize(size: number): void {
    this.pageSize.set(Number(size) || 50);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  isRowSelected(rowIdx: number): boolean {
    return this.selectedRowIndices().has(rowIdx);
  }

  toggleRowSelect(rowIdx: number, checked: boolean): void {
    this.selectedRowIndices.update((set) => {
      const next = new Set(set);
      if (checked) {
        next.add(rowIdx);
      } else {
        next.delete(rowIdx);
      }
      return next;
    });
  }

  toggleSelectAll(checked: boolean): void {
    if (!checked) {
      this.selectedRowIndices.set(new Set());
      return;
    }
    const rows = this.rowPage()?.rows ?? [];
    this.selectedRowIndices.set(new Set(rows.map((_, idx) => idx)));
  }

  formatCell(val: unknown): string {
    if (typeof val === 'string') {
      return val;
    }
    if (typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
    return JSON.stringify(val);
  }

  private buildRowKey(rowIdx: number): Record<string, unknown> {
    const pageData = this.rowPage();
    if (!pageData) {
      return {};
    }
    const row = pageData.rows[rowIdx];
    const key: Record<string, unknown> = {};
    const pkCols = pageData.primaryKey ?? [];

    if (pkCols.length > 0) {
      for (const pk of pkCols) {
        const idx = pageData.columns.findIndex((c) => c.name === pk);
        if (idx !== -1) {
          key[pk] = row[idx];
        }
      }
      return key;
    }

    pageData.columns.forEach((col, idx) => {
      if (!col.isBinary) {
        key[col.name] = row[idx];
      }
    });
    return key;
  }

  isActiveCell(rowIdx: number, colIdx: number): boolean {
    const ac = this.activeCell();
    return ac !== null && ac.rowIndex === rowIdx && ac.colIndex === colIdx;
  }

  hasPendingEdit(rowIdx: number, colIdx: number): boolean {
    return Object.prototype.hasOwnProperty.call(this.pendingEdits(), `${rowIdx}:${colIdx}`);
  }

  isCellSavedFlash(rowIdx: number, colIdx: number): boolean {
    return this.savedCellsFlash().has(`${rowIdx}:${colIdx}`);
  }

  htmlInputType(): string {
    switch (this.inlineEditorKind()) {
      case 'date':
        return 'date';
      case 'datetime':
        return 'datetime-local';
      case 'time':
        return 'time';
      default:
        return 'text';
    }
  }

  onHostKeydown(event: KeyboardEvent): void {
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || this.isDataReadOnly() || this.subView() !== 'data') {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === 's') {
      if (this.pendingCount() > 0 || this.editingCell()) {
        event.preventDefault();
        void this.commitPendingEdits();
      }
      return;
    }
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return;
    }
    if (key === 'z' && !event.shiftKey && this.canUndo()) {
      event.preventDefault();
      this.undoPendingEdit();
    } else if (((key === 'z' && event.shiftKey) || key === 'y') && this.canRedo()) {
      event.preventDefault();
      this.redoPendingEdit();
    }
  }

  selectCell(rowIdx: number, colIdx: number): void {
    this.activeCell.set({ rowIndex: rowIdx, colIndex: colIdx });
    this.inspectedRowIndex.set(rowIdx);
    this.workspace.rightPanelOpen.set(true);
    this.focusCellElement(rowIdx, colIdx);
  }

  private focusCellElement(rowIdx: number, colIdx: number): void {
    setTimeout(() => {
      const td = this.hostEl.nativeElement.querySelector<HTMLElement>(
        `td[data-cell="${rowIdx}:${colIdx}"]`
      );
      if (td) {
        td.focus();
        if (typeof td.scrollIntoView === 'function') {
          td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
    }, 0);
  }

  private moveActiveCell(rowDelta: number, colDelta: number): void {
    const curr = this.activeCell();
    if (!curr) {
      return;
    }
    const next = this.computeAdjacentCell(curr.rowIndex, curr.colIndex, rowDelta, colDelta);
    if (!next) {
      return;
    }
    this.activeCell.set(next);
    this.inspectedRowIndex.set(next.rowIndex);
    this.focusCellElement(next.rowIndex, next.colIndex);
  }

  private computeAdjacentCell(
    rowIdx: number,
    colIdx: number,
    rowDelta: number,
    colDelta: number
  ): EditingCell | null {
    const pageData = this.rowPage();
    if (!pageData || pageData.rows.length === 0 || pageData.columns.length === 0) {
      return null;
    }
    const maxRow = pageData.rows.length - 1;
    const maxCol = pageData.columns.length - 1;
    const nextRow = Math.min(maxRow, Math.max(0, rowIdx + rowDelta));
    const nextCol = Math.min(maxCol, Math.max(0, colIdx + colDelta));
    if (nextRow === rowIdx && nextCol === colIdx) {
      return null;
    }
    return { rowIndex: nextRow, colIndex: nextCol };
  }

  private computeNextWrappedCell(
    rowIdx: number,
    colIdx: number,
    direction: -1 | 1,
    skipUneditable: boolean
  ): EditingCell | null {
    const pageData = this.rowPage();
    if (!pageData || pageData.rows.length === 0 || pageData.columns.length === 0) {
      return null;
    }
    const numRows = pageData.rows.length;
    const numCols = pageData.columns.length;
    let r = rowIdx;
    let c = colIdx + direction;

    while (r >= 0 && r < numRows) {
      if (c >= numCols) {
        r += 1;
        c = 0;
        continue;
      }
      if (c < 0) {
        r -= 1;
        c = numCols - 1;
        continue;
      }
      if (!skipUneditable || this.isColumnEditable(pageData.columns[c])) {
        return { rowIndex: r, colIndex: c };
      }
      c += direction;
    }
    return null;
  }

  onCellKeydown(event: KeyboardEvent, rowIdx: number, colIdx: number): void {
    if (this.isEditingCell(rowIdx, colIdx)) {
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.moveActiveCell(0, 1);
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.moveActiveCell(0, -1);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.moveActiveCell(1, 0);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.moveActiveCell(-1, 0);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const next = this.computeNextWrappedCell(rowIdx, colIdx, event.shiftKey ? -1 : 1, false);
      if (next) {
        this.activeCell.set(next);
        this.inspectedRowIndex.set(next.rowIndex);
        this.focusCellElement(next.rowIndex, next.colIndex);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.activeCell.set(null);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
      const rows = this.displayRows();
      const raw = rows[rowIdx]?.[colIdx];
      const text = raw === null || raw === undefined ? 'NULL' : this.formatCell(raw);
      this.clipboard.copy(text);
      return;
    }
    if (event.key === 'F2' || event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      this.startInlineEdit(rowIdx, colIdx, undefined, {
        focusMode: event.key === 'F2' ? 'end' : 'select',
      });
      return;
    }
    if (
      (event.altKey && event.key === '0') ||
      ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key === 'Backspace')
    ) {
      event.preventDefault();
      this.stageSingleCell(rowIdx, colIdx, null);
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault();
      this.startInlineEdit(rowIdx, colIdx, undefined, {
        initialText: '',
        focusMode: 'end',
      });
      return;
    }
    if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing
    ) {
      event.preventDefault();
      this.startInlineEdit(rowIdx, colIdx, undefined, {
        initialText: event.key,
        focusMode: 'end',
      });
    }
  }

  onCellPaste(event: ClipboardEvent, rowIdx: number, colIdx: number): void {
    if (this.isDataReadOnly() || this.isEditingCell(rowIdx, colIdx)) {
      return;
    }
    const pageData = this.rowPage();
    if (!pageData) {
      return;
    }
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const matrix = parseTsvMatrix(text);
    if (matrix.length === 0) {
      return;
    }
    event.preventDefault();

    const edits: { rowIndex: number; colIndex: number; newValue: string | null }[] = [];
    for (let r = 0; r < matrix.length; r++) {
      const targetRow = rowIdx + r;
      if (targetRow >= pageData.rows.length) {
        break;
      }
      for (let c = 0; c < matrix[r].length; c++) {
        const targetCol = colIdx + c;
        if (targetCol >= pageData.columns.length) {
          break;
        }
        if (pageData.columns[targetCol].isBinary) {
          continue;
        }
        edits.push({
          rowIndex: targetRow,
          colIndex: targetCol,
          newValue: matrix[r][c],
        });
      }
    }
    if (edits.length > 0) {
      this.stageCellEdits(edits);
    }
  }

  stepInspectedRow(delta: -1 | 1): void {
    const sel = this.inspectedGroupRow();
    const g = this.activeInspectedGroupState();
    if (sel && g) {
      const next = sel.rowIndex + delta;
      if (next >= 0 && next < g.rows.length) {
        this.inspectedGroupRow.set({ groupKey: sel.groupKey, rowIndex: next });
      }
      return;
    }
    const idx = this.inspectedRowIndex();
    const total = this.displayRows().length;
    if (idx === null || total === 0) {
      return;
    }
    const next = idx + delta;
    if (next >= 0 && next < total) {
      this.inspectedRowIndex.set(next);
    }
  }

  isEditingCell(rowIdx: number, colIdx: number): boolean {
    const ed = this.editingCell();
    return ed !== null && ed.rowIndex === rowIdx && ed.colIndex === colIdx;
  }

  startInlineEdit(
    rowIdx: number,
    colIdx: number,
    event?: Event,
    opts?: { initialText?: string; focusMode?: 'select' | 'end' | 'start' }
  ): void {
    event?.stopPropagation();
    this.activeCell.set({ rowIndex: rowIdx, colIndex: colIdx });
    this.inspectedRowIndex.set(rowIdx);
    const pageData = this.rowPage();
    const col = pageData?.columns[colIdx];
    if (!pageData || !col || !this.isColumnEditable(col)) {
      return;
    }
    if (event) {
      this.workspace.rightPanelOpen.set(true);
    }

    const colInfo = this.schema()?.columns.find((c) => c.name === col.name);
    const currentRaw = this.displayRows()[rowIdx]?.[colIdx];
    const resolvedKind = resolveCellEditorKind(col, colInfo, currentRaw);
    const kind: CellEditorKind =
      opts?.initialText !== undefined && resolvedKind !== 'enum' && resolvedKind !== 'boolean'
        ? 'text'
        : resolvedKind;

    this.inlineEditorKind.set(kind);
    this.inlineColNullable.set(colInfo?.nullable ?? true);
    this.inlineEnumOptions.set(
      kind === 'enum' ? parseEnumValues(colInfo?.type || col.type || '') : []
    );
    this.inlineFocusMode = opts?.focusMode ?? 'select';

    if (opts?.initialText !== undefined) {
      this.inlineNull.set(false);
      this.inlineValue.set(opts.initialText);
    } else {
      const isNull = currentRaw === null || currentRaw === undefined;
      this.inlineNull.set(isNull);
      if (isNull) {
        this.inlineValue.set('');
      } else if (kind === 'boolean') {
        this.inlineValue.set(toBooleanSelection(currentRaw));
      } else if (kind === 'date') {
        this.inlineValue.set(toHtmlDateValue(this.formatCell(currentRaw)));
      } else if (kind === 'time') {
        this.inlineValue.set(toHtmlTimeValue(this.formatCell(currentRaw)));
      } else if (kind === 'datetime') {
        this.inlineValue.set(toHtmlDateTimeValue(this.formatCell(currentRaw)));
      } else {
        this.inlineValue.set(this.formatCell(currentRaw));
      }
    }

    this.editingCell.set({ rowIndex: rowIdx, colIndex: colIdx });
  }

  onInlineValueChange(val: string): void {
    this.inlineValue.set(val);
    this.inlineNull.set(false);
  }

  onInlineSelectChange(val: string): void {
    if (val === NULL_SENTINEL) {
      this.inlineNull.set(true);
      this.inlineValue.set('');
    } else {
      this.inlineNull.set(false);
      this.inlineValue.set(val);
    }
  }

  onInlineBoolChange(val: string): void {
    this.onInlineSelectChange(val);
  }

  toggleMultilineNull(): void {
    this.inlineNull.update((v) => !v);
    if (!this.inlineNull()) {
      setTimeout(() => this.inlineTextareaRef()?.nativeElement.focus(), 0);
    }
  }

  cancelInlineEdit(): void {
    const ed = this.editingCell();
    this.cancellingInline = true;
    this.editingCell.set(null);
    this.inlineValue.set('');
    this.inlineNull.set(false);
    if (ed) {
      this.activeCell.set(ed);
      this.focusCellElement(ed.rowIndex, ed.colIndex);
    }
    setTimeout(() => {
      this.cancellingInline = false;
    }, 0);
  }

  onInlineBlur(): void {
    if (
      this.cancellingInline ||
      !this.editingCell() ||
      this.inlineEditorKind() === 'multiline'
    ) {
      return;
    }
    this.stageActiveInlineEdit();
  }

  onInlineSelectKeydown(event: KeyboardEvent): void {
    const ed = this.editingCell();
    if (!ed) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancelInlineEdit();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      this.stageActiveInlineEdit(ed);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      this.stageAndMoveInline(event.shiftKey ? -1 : 1);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      this.stageAndNavigate(0, event.key === 'ArrowRight' ? 1 : -1);
    }
  }

  onMultilineKeydown(event: KeyboardEvent): void {
    const ed = this.editingCell();
    if (!ed) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancelInlineEdit();
    } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      this.stageActiveInlineEdit(ed);
    }
  }

  onInlineKeydown(event: KeyboardEvent): void {
    const ed = this.editingCell();
    if (!ed) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancelInlineEdit();
      return;
    }
    if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.stageActiveInlineEdit(ed);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      this.stageAndMoveInline(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'ArrowRight') {
      const el = event.target as HTMLInputElement;
      const atEnd =
        !event.shiftKey &&
        el.selectionStart !== null &&
        el.selectionStart === el.selectionEnd &&
        el.selectionStart === el.value.length;
      if (atEnd) {
        event.preventDefault();
        event.stopPropagation();
        this.stageAndNavigate(0, 1);
      }
      return;
    }
    if (event.key === 'ArrowLeft') {
      const el = event.target as HTMLInputElement;
      const atStart =
        !event.shiftKey &&
        el.selectionStart !== null &&
        el.selectionStart === el.selectionEnd &&
        el.selectionStart === 0;
      if (atStart) {
        event.preventDefault();
        event.stopPropagation();
        this.stageAndNavigate(0, -1);
      }
      return;
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      this.stageAndNavigate(event.key === 'ArrowDown' ? 1 : -1, 0);
      return;
    }
    if (
      (event.altKey && event.key === '0') ||
      ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key === 'Backspace')
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.inlineNull.set(true);
      this.inlineValue.set('');
      this.stageActiveInlineEdit(ed);
    }
  }

  private resolveEditorNextValue(origRaw: unknown): string | null {
    if (this.inlineNull()) {
      return null;
    }
    const kind = this.inlineEditorKind();
    const val = this.inlineValue();
    if (kind === 'boolean') {
      return fromBooleanSelection(val, origRaw);
    }
    if (kind === 'datetime') {
      return fromHtmlDateTimeValue(val);
    }
    return val;
  }

  stageActiveInlineEdit(targetFocus?: EditingCell): boolean {
    const ed = this.editingCell();
    const pageData = this.rowPage();
    if (!ed || !pageData) {
      return false;
    }
    const origRaw = pageData.rows[ed.rowIndex]?.[ed.colIndex];
    const nextValue = this.resolveEditorNextValue(origRaw);

    this.editingCell.set(null);
    if (targetFocus) {
      this.activeCell.set(targetFocus);
      this.inspectedRowIndex.set(targetFocus.rowIndex);
      this.focusCellElement(targetFocus.rowIndex, targetFocus.colIndex);
    }

    this.stageSingleCell(ed.rowIndex, ed.colIndex, nextValue);
    return true;
  }

  private stageAndNavigate(rowDelta: number, colDelta: number): void {
    const ed = this.editingCell();
    if (!ed) {
      return;
    }
    const target = this.computeAdjacentCell(ed.rowIndex, ed.colIndex, rowDelta, colDelta) ?? ed;
    this.stageActiveInlineEdit(target);
  }

  private stageAndMoveInline(direction: -1 | 1): void {
    const ed = this.editingCell();
    if (!ed) {
      return;
    }
    const next = this.computeNextWrappedCell(ed.rowIndex, ed.colIndex, direction, true);
    const ok = this.stageActiveInlineEdit(next ?? ed);
    if (ok && next) {
      this.startInlineEdit(next.rowIndex, next.colIndex, undefined, { focusMode: 'select' });
    }
  }

  private stageSingleCell(rowIndex: number, colIndex: number, newValue: string | null): void {
    this.stageCellEdits([{ rowIndex, colIndex, newValue }]);
  }

  private stageCellEdits(
    edits: { rowIndex: number; colIndex: number; newValue: string | null }[]
  ): void {
    const pageData = this.rowPage();
    if (!pageData || edits.length === 0) {
      return;
    }
    const currMap = this.pendingEdits();
    const nextMap: Record<string, PendingCellEdit> = { ...currMap };
    let changed = false;

    for (const item of edits) {
      const col = pageData.columns[item.colIndex];
      const row = pageData.rows[item.rowIndex];
      if (!col || !row || !this.isColumnEditable(col)) {
        continue;
      }
      const origRaw = row[item.colIndex];
      const origIsNull = origRaw === null || origRaw === undefined;
      const origText = origIsNull ? '' : this.formatCell(origRaw);
      const nextIsNull = item.newValue === null;
      const key = `${item.rowIndex}:${item.colIndex}`;

      if (origIsNull === nextIsNull && (origIsNull || origText === item.newValue)) {
        if (key in nextMap) {
          delete nextMap[key];
          changed = true;
        }
      } else {
        const prevEntry = nextMap[key];
        if (!prevEntry || prevEntry.newValue !== item.newValue) {
          nextMap[key] = {
            rowIndex: item.rowIndex,
            colIndex: item.colIndex,
            columnName: col.name,
            origValue: origRaw,
            newValue: item.newValue,
          };
          changed = true;
        }
      }
    }

    if (!changed) {
      return;
    }
    this.undoStack.update((stack) => [...stack.slice(-49), currMap]);
    this.redoStack.set([]);
    this.pendingEdits.set(nextMap);
  }

  undoPendingEdit(): void {
    const stack = this.undoStack();
    if (stack.length === 0) {
      return;
    }
    const prev = stack[stack.length - 1];
    this.undoStack.set(stack.slice(0, -1));
    this.redoStack.update((r) => [...r, this.pendingEdits()]);
    this.pendingEdits.set(prev);
  }

  redoPendingEdit(): void {
    const stack = this.redoStack();
    if (stack.length === 0) {
      return;
    }
    const next = stack[stack.length - 1];
    this.redoStack.set(stack.slice(0, -1));
    this.undoStack.update((u) => [...u, this.pendingEdits()]);
    this.pendingEdits.set(next);
  }

  discardPendingEdits(): void {
    this.editingCell.set(null);
    this.clearPendingState();
  }

  private clearPendingState(): void {
    this.pendingEdits.set({});
    this.undoStack.set([]);
    this.redoStack.set([]);
  }

  private patchRowCellsInPlace(updates: PendingCellEdit[]): void {
    if (updates.length === 0) {
      return;
    }
    this.rowPage.update((p) => {
      if (!p) {
        return p;
      }
      const nextRows = p.rows.map((r) => [...r]);
      for (const u of updates) {
        if (nextRows[u.rowIndex]) {
          nextRows[u.rowIndex][u.colIndex] = u.newValue;
        }
      }
      return { ...p, rows: nextRows };
    });
  }

  private triggerSavedFlashKeys(keys: string[]): void {
    if (this.flashTimer) {
      clearTimeout(this.flashTimer);
    }
    this.savedCellsFlash.set(new Set(keys));
    this.flashTimer = setTimeout(() => {
      this.savedCellsFlash.set(new Set());
      this.flashTimer = null;
    }, 700);
  }

  async commitPendingEdits(): Promise<boolean> {
    if (this.editingCell()) {
      this.stageActiveInlineEdit();
    }
    const map = this.pendingEdits();
    const entries = Object.values(map);
    if (entries.length === 0 || this.committingBatch()) {
      return true;
    }

    const byRow = new Map<number, PendingCellEdit[]>();
    for (const item of entries) {
      const list = byRow.get(item.rowIndex) ?? [];
      list.push(item);
      byRow.set(item.rowIndex, list);
    }

    this.committingBatch.set(true);
    this.error.set(null);
    const remaining: Record<string, PendingCellEdit> = { ...map };
    const committedUpdates: PendingCellEdit[] = [];
    const flashedKeys: string[] = [];
    let firstError: string | null = null;

    try {
      for (const [rowIdx, rowEdits] of byRow.entries()) {
        if (this.destroyed) {
          return false;
        }
        const changes: Record<string, string | null> = {};
        for (const e of rowEdits) {
          changes[e.columnName] = e.newValue;
        }
        try {
          const sch = this.schemaName() || undefined;
          const rowKey = this.buildRowKey(rowIdx);
          if (sch) {
            await this.api.updateRow(this.database(), this.table(), rowKey, changes, sch);
          } else {
            await this.api.updateRow(this.database(), this.table(), rowKey, changes);
          }
          if (this.destroyed) {
            return false;
          }
          for (const e of rowEdits) {
            const key = `${e.rowIndex}:${e.colIndex}`;
            delete remaining[key];
            committedUpdates.push(e);
            flashedKeys.push(key);
          }
        } catch (err: unknown) {
          if (this.destroyed) {
            return false;
          }
          if (!firstError) {
            firstError = extractApiError(err, 'Failed to commit changes');
          }
        }
      }

      if (this.destroyed) {
        return false;
      }

      if (committedUpdates.length > 0) {
        this.patchRowCellsInPlace(committedUpdates);
        this.triggerSavedFlashKeys(flashedKeys);
      }

      this.pendingEdits.set(remaining);
      if (Object.keys(remaining).length === 0) {
        this.undoStack.set([]);
        this.redoStack.set([]);
      }
      if (firstError) {
        this.error.set(firstError);
        return false;
      }
      return true;
    } finally {
      this.committingBatch.set(false);
    }
  }

  async saveInspectorChanges(changes: Record<string, string | null>): Promise<void> {
    const idx = this.inspectedRowIndex();
    if (idx === null || Object.keys(changes).length === 0) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const sch = this.schemaName() || undefined;
      const rowKey = this.buildRowKey(idx);
      if (sch) {
        await this.api.updateRow(this.database(), this.table(), rowKey, changes, sch);
      } else {
        await this.api.updateRow(this.database(), this.table(), rowKey, changes);
      }
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to update row'));
    } finally {
      this.saving.set(false);
    }
  }

  openInsertDialog(): void {
    const cols = this.schema()?.columns ?? [];
    this.insertFields.set(
      cols.map((column) => ({
        column,
        isNull: column.autoIncrement || (column.nullable && column.default === undefined),
        value: column.default ?? '',
      }))
    );
    this.insertDialogRef()?.nativeElement.showModal();
  }

  closeInsertDialog(): void {
    this.insertDialogRef()?.nativeElement.close();
  }

  async submitInsert(): Promise<void> {
    const values: Record<string, unknown> = {};
    for (const f of this.insertFields()) {
      if (f.column.autoIncrement && f.isNull) {
        continue;
      }
      values[f.column.name] = f.isNull ? null : f.value;
    }

    this.saving.set(true);
    this.error.set(null);
    try {
      const sch = this.schemaName() || undefined;
      if (sch) {
        await this.api.insertRow(this.database(), this.table(), values, sch);
      } else {
        await this.api.insertRow(this.database(), this.table(), values);
      }
      this.closeInsertDialog();
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to insert row'));
    } finally {
      this.saving.set(false);
    }
  }

  openDeleteDialog(): void {
    if (this.selectedCount() === 0) {
      return;
    }
    this.deleteDialogRef()?.nativeElement.showModal();
  }

  closeDeleteDialog(): void {
    this.deleteDialogRef()?.nativeElement.close();
  }

  async confirmDelete(): Promise<void> {
    const keys = Array.from(this.selectedRowIndices()).map((idx) => this.buildRowKey(idx));
    if (keys.length === 0) {
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    try {
      const sch = this.schemaName() || undefined;
      if (sch) {
        await this.api.deleteRows(this.database(), this.table(), keys, sch);
      } else {
        await this.api.deleteRows(this.database(), this.table(), keys);
      }
      this.closeDeleteDialog();
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to delete rows'));
    } finally {
      this.saving.set(false);
    }
  }

  private isExpressionDefault(val: string | null | undefined): boolean {
    const trimmed = (val ?? '').trim();
    if (!trimmed) {
      return false;
    }
    const upper = trimmed.toUpperCase();
    if (
      upper === 'CURRENT_TIMESTAMP' ||
      upper.startsWith('CURRENT_TIMESTAMP(') ||
      upper === 'NOW()' ||
      upper === 'CURRENT_DATE' ||
      upper === 'CURRENT_TIME' ||
      upper === 'GEN_RANDOM_UUID()' ||
      upper === 'UUID_GENERATE_V4()' ||
      upper === 'NULL' ||
      upper === 'TRUE' ||
      upper === 'FALSE' ||
      upper.startsWith('NEXTVAL(')
    ) {
      return true;
    }
    if (this.isPostgres() && (trimmed.includes('::') || upper.endsWith('()'))) {
      return true;
    }
    if (
      this.isSqlite() &&
      ((trimmed.startsWith('(') && trimmed.endsWith(')')) ||
        /^[+-]?\d+(?:\.\d+)?$/.test(trimmed))
    ) {
      return true;
    }
    return false;
  }

  // Structure DDL handlers
  openColumnModal(col?: ColumnInfo): void {
    this.alterPreviewSQL.set(null);
    this.alterError.set(null);
    if (col) {
      this.colEditingOrigName = col.name;
      this.colForm = {
        name: col.name,
        type: col.type,
        nullable: col.nullable,
        defaultValue: col.default ?? '',
        defaultExpr: this.isExpressionDefault(col.default),
        autoIncrement: !!col.autoIncrement,
        comment: col.comment ?? '',
      };
    } else {
      this.colEditingOrigName = null;
      this.colForm = {
        name: '',
        type: this.isPostgres() ? 'varchar(255)' : this.isSqlite() ? 'TEXT' : 'VARCHAR(255)',
        nullable: true,
        defaultValue: '',
        defaultExpr: false,
        autoIncrement: false,
        comment: '',
      };
    }
    this.columnDialogRef()?.nativeElement.showModal();
  }

  closeColumnDialog(): void {
    this.alterError.set(null);
    this.columnDialogRef()?.nativeElement.close();
  }

  async submitColumnAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: this.colEditingOrigName ? 'modify_column' : 'add_column',
      column: {
        name: this.colEditingOrigName ?? this.colForm.name.trim(),
        newName: this.colEditingOrigName ? this.colForm.name.trim() : undefined,
        type: this.colForm.type.trim(),
        nullable: this.colForm.nullable,
        default: this.colForm.defaultValue.trim() !== '' ? this.colForm.defaultValue : null,
        defaultExpr: this.colForm.defaultExpr,
        autoIncrement: this.colForm.autoIncrement,
        comment: this.colForm.comment.trim() || undefined,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeColumnDialog());
  }

  openIndexModal(): void {
    this.alterPreviewSQL.set(null);
    this.alterError.set(null);
    this.idxForm = { name: '', columnsCsv: '', unique: false, type: 'BTREE' };
    this.indexDialogRef()?.nativeElement.showModal();
  }

  closeIndexDialog(): void {
    this.alterError.set(null);
    this.indexDialogRef()?.nativeElement.close();
  }

  async submitIndexAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: 'add_index',
      index: {
        name: this.idxForm.name.trim(),
        columns: this.idxForm.columnsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        unique: this.idxForm.unique,
        type: this.idxForm.type,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeIndexDialog());
  }

  openFKModal(): void {
    this.alterPreviewSQL.set(null);
    this.alterError.set(null);
    this.fkRefTableDraft.set('');
    this.fkForm = {
      name: '',
      column: '',
      referencedTable: '',
      referencedColumn: 'id',
      onDelete: 'CASCADE',
      onUpdate: '',
    };
    if (!this.schemaStore.objectsByDb?.()[this.database()] && this.schemaStore.loadObjects) {
      void this.schemaStore.loadObjects(this.database());
    }
    this.fkDialogRef()?.nativeElement.showModal();
  }

  onFKReferencedTableChange(nextTable: string, autoPickColumn = false): void {
    this.fkForm.referencedTable = nextTable;
    this.fkRefTableDraft.set(nextTable);
    const trimmed = nextTable.trim();
    if (!trimmed) {
      return;
    }

    const isKnown = this.fkTableOptions().some((t) => t.value === trimmed);
    if (!isKnown && !autoPickColumn) {
      return;
    }

    const colsMap = this.schemaStore.objectsByDb?.()[this.database()]?.columns ?? {};
    const storeCols =
      colsMap[trimmed] ??
      (this.isPostgres() && !trimmed.includes('.') && this.schemaName()
        ? colsMap[`${this.schemaName()}.${trimmed}`]
        : undefined);
    if (autoPickColumn && storeCols && storeCols.length > 0) {
      if (!this.fkForm.referencedColumn || !storeCols.includes(this.fkForm.referencedColumn)) {
        this.fkForm.referencedColumn = storeCols.includes('id') ? 'id' : storeCols[0];
      }
    }

    if (this.fkFetchedRefColumns()[trimmed] || !this.api.getTableSchema) {
      return;
    }

    let targetSchema = this.schemaName() || undefined;
    let targetTable = trimmed;
    if (this.isPostgres() && trimmed.includes('.')) {
      const dotIdx = trimmed.indexOf('.');
      targetSchema = trimmed.slice(0, dotIdx);
      targetTable = trimmed.slice(dotIdx + 1);
    }

    void this.api
      .getTableSchema(this.database(), targetTable, targetSchema)
      .then((schema) => {
        const opts: AutocompleteOption[] = (schema.columns ?? []).map((c) => ({
          value: c.name,
          detail: c.type,
          badge: c.key === 'PRI' ? 'PK' : undefined,
        }));
        this.fkFetchedRefColumns.update((prev) => ({ ...prev, [trimmed]: opts }));
        if (autoPickColumn && this.fkRefTableDraft().trim() === trimmed && opts.length > 0) {
          const pkOpt = opts.find((o) => o.badge === 'PK');
          if (pkOpt) {
            this.fkForm.referencedColumn = pkOpt.value;
          } else if (!opts.some((o) => o.value === this.fkForm.referencedColumn)) {
            this.fkForm.referencedColumn = opts[0].value;
          }
        }
      })
      .catch(() => {
        // Ignore schema lookup errors; user can still type column manually.
      });
  }

  closeFKDialog(): void {
    this.alterError.set(null);
    this.fkDialogRef()?.nativeElement.close();
  }

  async submitFKAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: 'add_fk',
      foreignKey: {
        name: this.fkForm.name.trim() || undefined,
        column: this.fkForm.column.trim(),
        referencedTable: this.fkForm.referencedTable.trim(),
        referencedColumn: this.fkForm.referencedColumn.trim(),
        onDelete: this.fkForm.onDelete || undefined,
        onUpdate: this.fkForm.onUpdate || undefined,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeFKDialog());
  }

  async dropColumnWithConfirm(colName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_column', columnName: colName, preview: true });
  }

  async dropIndexWithConfirm(idxName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_index', indexName: idxName, preview: true });
  }

  async dropFKWithConfirm(fkName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_fk', foreignKeyName: fkName, preview: true });
  }

  private withSchemaAlter(req: AlterTableRequest): AlterTableRequest {
    const sch = this.schemaName() || undefined;
    return sch ? { ...req, schema: sch } : req;
  }

  private async openDropAlter(req: AlterTableRequest): Promise<void> {
    const scoped = this.withSchemaAlter(req);
    this.pendingDropAlter = { ...scoped, preview: false };
    this.alterPreviewSQL.set(null);
    this.alterError.set(null);
    try {
      const res = await this.api.alterTable(this.database(), this.table(), scoped);
      this.alterPreviewSQL.set(res.sql);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Unable to preview DDL'));
      return;
    }
    this.dropAlterDialogRef()?.nativeElement.showModal();
  }

  closeDropAlterDialog(): void {
    this.alterError.set(null);
    this.dropAlterDialogRef()?.nativeElement.close();
    this.pendingDropAlter = null;
  }

  async confirmDropAlter(): Promise<void> {
    if (!this.pendingDropAlter) {
      return;
    }
    await this.runAlter(this.pendingDropAlter, false, () => this.closeDropAlterDialog());
  }

  private async runAlter(
    req: AlterTableRequest,
    preview: boolean,
    onSuccessClose: () => void
  ): Promise<void> {
    this.saving.set(true);
    this.alterError.set(null);
    try {
      const res = await this.api.alterTable(
        this.database(),
        this.table(),
        this.withSchemaAlter(req)
      );
      if (preview) {
        this.alterPreviewSQL.set(res.sql);
      } else {
        onSuccessClose();
        await this.refresh();
        await this.schemaStore.refreshDatabase(this.database());
      }
    } catch (err: unknown) {
      this.alterError.set(extractApiError(err, 'ALTER TABLE failed'));
    } finally {
      this.saving.set(false);
    }
  }
}
