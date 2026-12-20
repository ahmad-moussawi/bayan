import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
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
  LucideChevronDown,
  LucideColumns3,
  LucideDatabase,
  LucideDownload,
  LucideEraser,
  LucideEye,
  LucideGlobe,
  LucideLayers,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideSettings2,
  LucideTable,
  LucideTerminal,
  LucideTrash2,
  LucideWrench,
  LucideX,
} from '@lucide/angular';
import { ObjectSummary } from '../../core/models/database.model';
import { MaintenanceAction } from '../../core/models/session.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { formatBytes } from '../../shared/format.utils';
import { WorkspaceBreadcrumbComponent } from '../../shared/workspace-breadcrumb.component';
import { TableBatchDialogComponent } from '../explorer/table-batch-dialog.component';

export { formatBytes };

const FALLBACK_SYSTEM_DATABASES = new Set([
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
]);

export type SortColumn =
  | 'name'
  | 'schema'
  | 'rows'
  | 'dataLength'
  | 'indexLength'
  | 'totalSize'
  | 'dataFree'
  | 'deadTuples'
  | 'engine'
  | 'collation';

export type SortDirection = 'asc' | 'desc';
export type ObjectTypeFilter = 'tables' | 'views' | 'materialized_views' | 'all';

const NUMERIC_SORT_COLUMNS = new Set<SortColumn>([
  'rows',
  'dataLength',
  'indexLength',
  'totalSize',
  'dataFree',
  'deadTuples',
]);

function effectiveTotalSize(obj: ObjectSummary): number {
  if (obj.totalSize !== undefined) {
    return obj.totalSize;
  }
  return (obj.dataLength ?? 0) + (obj.indexLength ?? 0);
}

@Component({
  selector: 'app-database-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    FormsModule,
    WorkspaceBreadcrumbComponent,
    TableBatchDialogComponent,
    LucideArrowDown,
    LucideArrowUp,
    LucideChevronDown,
    LucideColumns3,
    LucideDatabase,
    LucideDownload,
    LucideEraser,
    LucideEye,
    LucideGlobe,
    LucideLayers,
    LucidePlus,
    LucideRefreshCw,
    LucideSearch,
    LucideSettings2,
    LucideTable,
    LucideTerminal,
    LucideTrash2,
    LucideWrench,
    LucideX,
  ],
  template: `
    <div class="flex h-full flex-col overflow-hidden bg-[var(--bg-app)] text-xs text-[var(--text-primary)]">
      <app-workspace-breadcrumb [tabId]="tabId()" [database]="database()" />
      <!-- Header & KPI Summary -->
      <div class="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 shadow-[var(--shadow-xs)]">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-cyan-600 dark:text-cyan-400">
              <svg lucideDatabase [size]="16"></svg>
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h1 class="truncate font-mono text-sm font-semibold">{{ database() }}</h1>
                @if (isSystemDb()) {
                  <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    System DB
                  </span>
                }
              </div>
              <div class="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                @if (dbInfo(); as info) {
                  @if (info.charset) {
                    <span class="font-mono">{{ info.charset }}</span>
                  }
                  @if (info.collation) {
                    <span class="font-mono">{{ info.collation }}</span>
                  }
                }
                <span>{{ stats().tableCount }} {{ stats().tableCount === 1 ? 'table' : 'tables' }}</span>
                @if (stats().viewCount > 0) {
                  <span>· {{ stats().viewCount }} {{ stats().viewCount === 1 ? 'view' : 'views' }}</span>
                }
                @if (stats().matViewCount > 0) {
                  <span>· {{ stats().matViewCount }} mat. {{ stats().matViewCount === 1 ? 'view' : 'views' }}</span>
                }
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            @if (!isReadOnly() && !isSystemDb()) {
              <button
                type="button"
                (click)="workspace.openCreateTableTab(database(), schemaFilter() || undefined)"
                class="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 font-semibold text-white hover:opacity-90 dark:text-slate-950"
              >
                <svg lucidePlus [size]="13"></svg>
                <span>New Table</span>
              </button>
            }
            @if (availableDbMaintenanceActions().length > 0) {
              <div class="relative" data-testid="db-maintenance-menu-container">
                <button
                  type="button"
                  (click)="toggleDbMaintenanceMenu($event)"
                  [attr.aria-expanded]="dbMaintMenuOpen()"
                  aria-haspopup="menu"
                  class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
                >
                  <svg lucideWrench [size]="13"></svg>
                  <span>DB Maintenance</span>
                  <svg lucideChevronDown [size]="12"></svg>
                </button>
                @if (dbMaintMenuOpen()) {
                  <div
                    role="menu"
                    class="absolute right-0 z-30 mt-1 w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
                  >
                    @for (act of availableDbMaintenanceActions(); track act.id) {
                      <button
                        type="button"
                        role="menuitem"
                        (click)="openDbMaintenance(act)"
                        class="flex w-full flex-col px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                      >
                        <span class="font-medium">{{ act.label }}</span>
                        @if (act.description) {
                          <span class="text-[10px] text-[var(--text-muted)]">{{ act.description }}</span>
                        }
                      </button>
                    }
                  </div>
                }
              </div>
            }
            <button
              type="button"
              (click)="workspace.addSqlTab(database(), undefined, schemaFilter() || undefined)"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
            >
              <svg lucideTerminal [size]="13"></svg>
              <span>New SQL</span>
            </button>
            <button
              type="button"
              (click)="workspace.openTransferTab(database(), undefined, undefined, schemaFilter() || undefined)"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
            >
              <svg lucideDownload [size]="13"></svg>
              <span>Export DB</span>
            </button>
            @if (devApiEnabled()) {
              <button
                type="button"
                data-testid="db-overview-rest-api-btn"
                (click)="workspace.openDevApiTab(database(), schemaFilter() || undefined)"
                class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
              >
                <svg lucideGlobe [size]="13" class="text-teal-600 dark:text-teal-400"></svg>
                <span>REST API</span>
              </button>
            }
            <button
              type="button"
              (click)="refresh()"
              [disabled]="isLoading()"
              aria-label="Refresh database objects"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85 disabled:opacity-50"
            >
              <svg lucideRefreshCw [size]="13" [class.animate-spin]="isLoading()"></svg>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <!-- KPI Strip -->
        <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Objects
            </div>
            <div class="mt-0.5 flex items-baseline gap-2">
              <span class="font-mono text-sm font-semibold">{{ stats().tableCount }}</span>
              <span class="text-[11px] text-[var(--text-muted)]">
                tables@if (stats().viewCount > 0) { · {{ stats().viewCount }} views}@if (stats().matViewCount > 0) { · {{ stats().matViewCount }} MV}
              </span>
            </div>
          </div>

          <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Approx. Rows
            </div>
            <div class="mt-0.5 font-mono text-sm font-semibold">
              {{ stats().totalRows.toLocaleString() }}
            </div>
          </div>

          <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2">
            <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Total Size
            </div>
            <div class="mt-0.5 flex flex-wrap items-baseline gap-2">
              <span class="font-mono text-sm font-semibold">{{ formatBytes(stats().totalSize) }}</span>
              <span class="font-mono text-[10px] text-[var(--text-muted)]">
                D: {{ formatBytes(stats().dataLength) }} · I: {{ formatBytes(stats().indexLength) }}
              </span>
            </div>
          </div>

          @if (isPostgres()) {
            <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2">
              <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Dead Tuples
              </div>
              <div
                class="mt-0.5 font-mono text-sm font-semibold"
                [class.text-amber-600]="stats().deadTuples > 0"
                [class.dark:text-amber-400]="stats().deadTuples > 0"
              >
                {{ stats().deadTuples.toLocaleString() }}
              </div>
            </div>
          } @else {
            <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2">
              <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Overhead (Data Free)
              </div>
              <div
                class="mt-0.5 font-mono text-sm font-semibold"
                [class.text-amber-600]="stats().dataFree > 0"
                [class.dark:text-amber-400]="stats().dataFree > 0"
              >
                {{ formatBytes(stats().dataFree) }}
              </div>
            </div>
          }
        </div>
      </div>

      <!-- Filter & Batch Action Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-4 py-2">
        <div class="flex flex-wrap items-center gap-2">
          @if (supportsSchemas()) {
            <select
              [ngModel]="schemaFilter()"
              (ngModelChange)="onSchemaFilterChange($event)"
              name="dbOverviewSchemaFilter"
              aria-label="Filter by schema"
              class="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-xs"
            >
              <option value="">All user schemas</option>
              @for (sch of schemas(); track sch.name) {
                <option [value]="sch.name">
                  {{ sch.name }}{{ sch.isSystem ? ' (system)' : '' }}
                </option>
              }
            </select>
          }

          <div class="relative">
            <svg
              lucideSearch
              [size]="13"
              class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            ></svg>
            <input
              [ngModel]="filterText()"
              (ngModelChange)="filterText.set($event)"
              name="dbOverviewFilter"
              type="search"
              placeholder="Filter tables by name, engine, collation..."
              aria-label="Filter tables by name, engine, collation"
              class="h-7 w-64 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] pr-2.5 pl-8 text-xs focus:outline-1 focus:outline-[var(--accent)]"
            />
          </div>

          <div
            role="group"
            aria-label="Object type filter"
            class="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-[11px]"
          >
            <button
              type="button"
              (click)="typeFilter.set('tables')"
              [class.bg-[var(--bg-panel)]]="typeFilter() === 'tables'"
              [class.font-semibold]="typeFilter() === 'tables'"
              [class.shadow-[var(--shadow-xs)]]="typeFilter() === 'tables'"
              class="rounded px-2 py-0.5"
            >
              Tables ({{ stats().tableCount }})
            </button>
            <button
              type="button"
              (click)="typeFilter.set('views')"
              [class.bg-[var(--bg-panel)]]="typeFilter() === 'views'"
              [class.font-semibold]="typeFilter() === 'views'"
              [class.shadow-[var(--shadow-xs)]]="typeFilter() === 'views'"
              class="rounded px-2 py-0.5"
            >
              Views ({{ stats().viewCount }})
            </button>
            @if (supportsMatViews() || stats().matViewCount > 0) {
              <button
                type="button"
                (click)="typeFilter.set('materialized_views')"
                [class.bg-[var(--bg-panel)]]="typeFilter() === 'materialized_views'"
                [class.font-semibold]="typeFilter() === 'materialized_views'"
                [class.shadow-[var(--shadow-xs)]]="typeFilter() === 'materialized_views'"
                class="rounded px-2 py-0.5"
              >
                Mat. Views ({{ stats().matViewCount }})
              </button>
            }
            <button
              type="button"
              (click)="typeFilter.set('all')"
              [class.bg-[var(--bg-panel)]]="typeFilter() === 'all'"
              [class.font-semibold]="typeFilter() === 'all'"
              [class.shadow-[var(--shadow-xs)]]="typeFilter() === 'all'"
              class="rounded px-2 py-0.5"
            >
              All ({{ visiblePoolObjects().length }})
            </button>
          </div>
        </div>

        @if (selectedTables().length > 0) {
          <div
            data-testid="db-overview-selection-bar"
            class="flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-2.5 py-1 text-[11px]"
          >
            <span class="font-medium">
              <strong>{{ selectedTables().length }}</strong>
              {{ selectedTables().length === 1 ? 'table' : 'tables' }} selected
              · {{ selectedSummary().rows.toLocaleString() }} rows
              · {{ formatBytes(selectedSummary().size) }}
            </span>

            <span class="mx-1 h-3.5 w-px bg-[var(--border-subtle)]" aria-hidden="true"></span>

            <button
              type="button"
              (click)="exportSelected()"
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 font-medium hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideDownload [size]="12"></svg>
              <span>Export</span>
            </button>

            @if (availableMaintenanceActions().length > 0) {
              <div class="relative" data-testid="maintenance-menu-container">
                <button
                  type="button"
                  (click)="toggleMaintenanceMenu($event)"
                  [attr.aria-expanded]="maintenanceMenuOpen()"
                  aria-haspopup="menu"
                  class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 font-medium hover:bg-[var(--bg-elevated)]"
                >
                  <svg lucideWrench [size]="12"></svg>
                  <span>Maintenance</span>
                  <svg lucideChevronDown [size]="11"></svg>
                </button>
                @if (maintenanceMenuOpen()) {
                  <div
                    role="menu"
                    aria-label="Batch maintenance operations"
                    class="absolute right-0 top-full z-40 mt-1 w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
                  >
                    @for (act of availableMaintenanceActions(); track act.id) {
                      <button
                        type="button"
                        role="menuitem"
                        (click)="openBatchFromMenu(act.id)"
                        [title]="act.description ?? ''"
                        class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-[var(--bg-elevated)]"
                      >
                        <svg lucideWrench [size]="12" class="shrink-0 text-[var(--text-muted)]"></svg>
                        <span>{{ act.label }}</span>
                      </button>
                    }
                  </div>
                }
              </div>
            }

            @if (canMutateTables()) {
              @if (capabilities()?.tableOps?.supportsTruncate !== false) {
                <button
                  type="button"
                  (click)="openBatch(selectedTables(), 'truncate')"
                  class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 font-medium hover:bg-[var(--bg-elevated)]"
                >
                  <svg lucideEraser [size]="12"></svg>
                  <span>Truncate</span>
                </button>
              }
              <button
                type="button"
                (click)="openBatch(selectedTables(), 'drop')"
                class="inline-flex h-6 items-center gap-1 rounded border border-red-500/35 bg-[var(--bg-panel)] px-2 font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
              >
                <svg lucideTrash2 [size]="12"></svg>
                <span>Drop</span>
              </button>
            }

            <button
              type="button"
              (click)="clearSelection()"
              title="Clear selection (Esc)"
              aria-label="Clear selected tables"
              class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            >
              <svg lucideX [size]="12"></svg>
            </button>
          </div>
        }
      </div>

      <!-- Table Listing -->
      <div cdkScrollable class="min-h-0 flex-1 overflow-auto">
        @if (isLoading() && allObjects().length === 0) {
          <div class="p-6 text-center text-[var(--text-muted)]">
            Loading tables and sizes for <span class="font-mono">{{ database() }}</span>...
          </div>
        } @else {
          <table class="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead class="sticky top-0 z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th scope="col" class="w-9 px-3 py-2 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all visible tables"
                    [checked]="allVisibleTablesSelected()"
                    [indeterminate]="someVisibleTablesSelected()"
                    [disabled]="visibleTableNames().length === 0"
                    (change)="toggleSelectAll()"
                    class="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                  />
                </th>
                <th scope="col" [attr.aria-sort]="ariaSort('name')" class="px-3 py-2">
                  <button
                    type="button"
                    (click)="toggleSort('name')"
                    class="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Table</span>
                    @if (sortColumn() === 'name') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                @if (supportsSchemas()) {
                  <th scope="col" [attr.aria-sort]="ariaSort('schema')" class="px-3 py-2">
                    <button
                      type="button"
                      (click)="toggleSort('schema')"
                      class="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                    >
                      <span>Schema</span>
                      @if (sortColumn() === 'schema') {
                        @if (sortDirection() === 'asc') {
                          <svg lucideArrowUp [size]="12"></svg>
                        } @else {
                          <svg lucideArrowDown [size]="12"></svg>
                        }
                      }
                    </button>
                  </th>
                }
                <th scope="col" [attr.aria-sort]="ariaSort('rows')" class="px-3 py-2 text-right">
                  <button
                    type="button"
                    (click)="toggleSort('rows')"
                    class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Rows</span>
                    @if (sortColumn() === 'rows') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                <th scope="col" [attr.aria-sort]="ariaSort('dataLength')" class="px-3 py-2 text-right">
                  <button
                    type="button"
                    (click)="toggleSort('dataLength')"
                    class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Data Size</span>
                    @if (sortColumn() === 'dataLength') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                <th scope="col" [attr.aria-sort]="ariaSort('indexLength')" class="px-3 py-2 text-right">
                  <button
                    type="button"
                    (click)="toggleSort('indexLength')"
                    class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Index Size</span>
                    @if (sortColumn() === 'indexLength') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                <th scope="col" [attr.aria-sort]="ariaSort('totalSize')" class="w-36 px-3 py-2 text-right">
                  <button
                    type="button"
                    (click)="toggleSort('totalSize')"
                    class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Total Size</span>
                    @if (sortColumn() === 'totalSize') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                @if (isPostgres()) {
                  <th scope="col" [attr.aria-sort]="ariaSort('deadTuples')" class="px-3 py-2 text-right">
                    <button
                      type="button"
                      (click)="toggleSort('deadTuples')"
                      class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                    >
                      <span>Dead Tuples</span>
                      @if (sortColumn() === 'deadTuples') {
                        @if (sortDirection() === 'asc') {
                          <svg lucideArrowUp [size]="12"></svg>
                        } @else {
                          <svg lucideArrowDown [size]="12"></svg>
                        }
                      }
                    </button>
                  </th>
                } @else {
                  <th scope="col" [attr.aria-sort]="ariaSort('dataFree')" class="px-3 py-2 text-right">
                    <button
                      type="button"
                      (click)="toggleSort('dataFree')"
                      class="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)]"
                    >
                      <span>Overhead</span>
                      @if (sortColumn() === 'dataFree') {
                        @if (sortDirection() === 'asc') {
                          <svg lucideArrowUp [size]="12"></svg>
                        } @else {
                          <svg lucideArrowDown [size]="12"></svg>
                        }
                      }
                    </button>
                  </th>
                }
                <th scope="col" [attr.aria-sort]="ariaSort('engine')" class="px-3 py-2">
                  <button
                    type="button"
                    (click)="toggleSort('engine')"
                    class="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Engine</span>
                    @if (sortColumn() === 'engine') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                <th scope="col" [attr.aria-sort]="ariaSort('collation')" class="px-3 py-2">
                  <button
                    type="button"
                    (click)="toggleSort('collation')"
                    class="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                  >
                    <span>Collation</span>
                    @if (sortColumn() === 'collation') {
                      @if (sortDirection() === 'asc') {
                        <svg lucideArrowUp [size]="12"></svg>
                      } @else {
                        <svg lucideArrowDown [size]="12"></svg>
                      }
                    }
                  </button>
                </th>
                <th scope="col" class="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>

            <tbody class="divide-y divide-[var(--border-subtle)] bg-[var(--bg-panel)]/40">
              @for (obj of filteredSortedObjects(); track (obj.schema ?? '') + ':' + obj.type + ':' + obj.name) {
                <tr
                  [class.bg-[var(--accent)]/10]="isSelected(obj)"
                  class="group hover:bg-[var(--bg-elevated)]/60"
                >
                  <td class="px-3 py-1.5 text-center">
                    @if (obj.type === 'table') {
                      <input
                        type="checkbox"
                        [checked]="isSelected(obj)"
                        [attr.aria-label]="'Select table ' + obj.name"
                        (click)="onRowCheckboxClick($event, obj)"
                        class="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                      />
                    }
                  </td>

                  <td class="px-3 py-1.5">
                    <div class="flex min-w-0 items-center gap-1.5">
                      @if (obj.type === 'view') {
                        <svg lucideEye [size]="13" class="shrink-0 text-purple-600 dark:text-purple-400"></svg>
                      } @else if (obj.type === 'materialized_view') {
                        <svg lucideLayers [size]="13" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
                      } @else {
                        <svg lucideTable [size]="13" class="shrink-0 text-emerald-600 dark:text-emerald-400"></svg>
                      }
                      <button
                        type="button"
                        (click)="openTable(obj.name, 'data', $event, obj.schema)"
                        [title]="obj.comment || obj.name"
                        class="truncate font-medium hover:text-[var(--accent)] hover:underline"
                      >
                        {{ obj.name }}
                      </button>
                      @if (obj.type === 'view') {
                        <span class="rounded bg-purple-500/15 px-1 py-0.2 text-[9px] font-bold uppercase text-purple-700 dark:text-purple-300">
                          VIEW
                        </span>
                      } @else if (obj.type === 'materialized_view') {
                        <span class="rounded bg-cyan-500/15 px-1 py-0.2 text-[9px] font-bold uppercase text-cyan-700 dark:text-cyan-300">
                          MAT VIEW
                        </span>
                      }
                    </div>
                  </td>

                  @if (supportsSchemas()) {
                    <td class="px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                      {{ obj.schema || 'public' }}
                    </td>
                  }

                  <td class="px-3 py-1.5 text-right font-mono text-[11px]">
                    {{ obj.type === 'table' || obj.type === 'materialized_view' ? (obj.rows ?? 0).toLocaleString() : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right font-mono text-[11px] text-[var(--text-muted)]">
                    {{ obj.type === 'table' || obj.type === 'materialized_view' ? formatBytes(obj.dataLength ?? 0) : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right font-mono text-[11px] text-[var(--text-muted)]">
                    {{ obj.type === 'table' || obj.type === 'materialized_view' ? formatBytes(obj.indexLength ?? 0) : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right">
                    @if (obj.type === 'table' || obj.type === 'materialized_view') {
                      <div class="flex flex-col items-end gap-0.5">
                        <span class="font-mono text-[11px] font-semibold">
                          {{ formatBytes(totalSizeOf(obj)) }}
                        </span>
                        <div class="h-1 w-20 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                          <div
                            class="h-full rounded-full bg-[var(--accent)]/75"
                            [style.width.%]="sizeBarPercent(obj)"
                          ></div>
                        </div>
                      </div>
                    } @else {
                      <span class="font-mono text-[11px] text-[var(--text-muted)]">—</span>
                    }
                  </td>

                  @if (isPostgres()) {
                    <td class="px-3 py-1.5 text-right font-mono text-[11px]">
                      @if ((obj.type === 'table' || obj.type === 'materialized_view') && (obj.deadTuples ?? 0) > 0) {
                        <span class="text-amber-600 dark:text-amber-400">
                          {{ (obj.deadTuples ?? 0).toLocaleString() }}
                        </span>
                      } @else {
                        <span class="text-[var(--text-muted)]">—</span>
                      }
                    </td>
                  } @else {
                    <td class="px-3 py-1.5 text-right font-mono text-[11px]">
                      @if (obj.type === 'table' && (obj.dataFree ?? 0) > 0) {
                        <span class="text-amber-600 dark:text-amber-400">
                          {{ formatBytes(obj.dataFree) }}
                        </span>
                      } @else {
                        <span class="text-[var(--text-muted)]">—</span>
                      }
                    </td>
                  }

                  <td class="px-3 py-1.5">
                    @if (obj.engine) {
                      <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px]">
                        {{ obj.engine }}
                      </span>
                    } @else {
                      <span class="text-[var(--text-muted)]">—</span>
                    }
                  </td>

                  <td class="max-w-44 truncate px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)]" [title]="obj.collation ?? ''">
                    {{ obj.collation || '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right">
                    <div class="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        (click)="openTable(obj.name, 'data', $event, obj.schema)"
                        title="Browse Data"
                        [attr.aria-label]="'Browse data for ' + obj.name"
                        class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                      >
                        <svg lucideTable [size]="12"></svg>
                      </button>
                      <button
                        type="button"
                        (click)="openTable(obj.name, 'structure', $event, obj.schema)"
                        title="View Structure"
                        [attr.aria-label]="'View structure for ' + obj.name"
                        class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                      >
                        <svg lucideColumns3 [size]="12"></svg>
                      </button>
                      @if (obj.type === 'materialized_view' && !isReadOnly() && !isSystemDb()) {
                        <button
                          type="button"
                          (click)="refreshMatView(obj)"
                          [disabled]="refreshingMatViewKey() === (obj.schema ?? '') + '.' + obj.name"
                          title="Refresh Materialized View"
                          [attr.aria-label]="'Refresh ' + obj.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-cyan-600 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] disabled:opacity-50 dark:text-cyan-400"
                        >
                          <svg
                            lucideRefreshCw
                            [size]="12"
                            [class.animate-spin]="refreshingMatViewKey() === (obj.schema ?? '') + '.' + obj.name"
                          ></svg>
                        </button>
                      }
                      @if (obj.type === 'table') {
                        <button
                          type="button"
                          (click)="openTable(obj.name, 'operations', $event, obj.schema)"
                          title="Table Operations"
                          [attr.aria-label]="'Open operations for ' + obj.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideSettings2 [size]="12"></svg>
                        </button>
                        <button
                          type="button"
                          (click)="workspace.openTransferTab(database(), obj.name, [obj.name], obj.schema)"
                          title="Export Table"
                          [attr.aria-label]="'Export ' + obj.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideDownload [size]="12"></svg>
                        </button>
                        @if (canMutateTables()) {
                          @if (capabilities()?.tableOps?.supportsTruncate !== false) {
                            <button
                              type="button"
                              (click)="openBatch([obj.name], 'truncate', obj.schema)"
                              title="Truncate Table"
                              [attr.aria-label]="'Truncate ' + obj.name"
                              class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                            >
                              <svg lucideEraser [size]="12"></svg>
                            </button>
                          }
                          <button
                            type="button"
                            (click)="openBatch([obj.name], 'drop', obj.schema)"
                            title="Drop Table"
                            [attr.aria-label]="'Drop ' + obj.name"
                            class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-red-600/80 hover:border-red-500/35 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400/80 dark:hover:text-red-400"
                          >
                            <svg lucideTrash2 [size]="12"></svg>
                          </button>
                        }
                      }
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td [attr.colspan]="supportsSchemas() ? 11 : 10" class="px-4 py-8 text-center text-[var(--text-muted)]">
                    No matching objects in <span class="font-mono">{{ database() }}</span>.
                  </td>
                </tr>
              }
            </tbody>

            @if (filteredSortedObjects().length > 0) {
              <tfoot class="sticky bottom-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] font-semibold">
                <tr>
                  <td class="px-3 py-2"></td>
                  <td class="px-3 py-2 text-[11px]">
                    {{ filteredTotals().count }} shown
                  </td>
                  @if (supportsSchemas()) {
                    <td class="px-3 py-2"></td>
                  }
                  <td class="px-3 py-2 text-right font-mono text-[11px]">
                    {{ filteredTotals().rows.toLocaleString() }}
                  </td>
                  <td class="px-3 py-2 text-right font-mono text-[11px]">
                    {{ formatBytes(filteredTotals().dataLength) }}
                  </td>
                  <td class="px-3 py-2 text-right font-mono text-[11px]">
                    {{ formatBytes(filteredTotals().indexLength) }}
                  </td>
                  <td class="px-3 py-2 text-right font-mono text-[11px]">
                    {{ formatBytes(filteredTotals().totalSize) }}
                  </td>
                  @if (isPostgres()) {
                    <td
                      class="px-3 py-2 text-right font-mono text-[11px]"
                      [class.text-amber-600]="filteredTotals().deadTuples > 0"
                      [class.dark:text-amber-400]="filteredTotals().deadTuples > 0"
                    >
                      {{ filteredTotals().deadTuples > 0 ? filteredTotals().deadTuples.toLocaleString() : '—' }}
                    </td>
                  } @else {
                    <td
                      class="px-3 py-2 text-right font-mono text-[11px]"
                      [class.text-amber-600]="filteredTotals().dataFree > 0"
                      [class.dark:text-amber-400]="filteredTotals().dataFree > 0"
                    >
                      {{ filteredTotals().dataFree > 0 ? formatBytes(filteredTotals().dataFree) : '—' }}
                    </td>
                  }
                  <td colspan="3" class="px-3 py-2"></td>
                </tr>
              </tfoot>
            }
          </table>
        }
      </div>

      <dialog
        #dbMaintDialog
        class="m-auto w-full max-w-lg rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-[var(--shadow-popover)] backdrop:bg-black/50"
      >
        @if (activeDbMaintAction(); as act) {
          <div class="space-y-4 p-5">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-semibold">
                {{ act.label }} — <span class="font-mono text-[var(--accent)]">{{ database() }}</span>
              </h3>
              <button
                type="button"
                (click)="closeDbMaintDialog()"
                aria-label="Close database maintenance dialog"
                class="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                ✕
              </button>
            </div>

            @if (act.description) {
              <p class="text-xs text-[var(--text-muted)]">{{ act.description }}</p>
            }

            @if (dbMaintPreviewSql()) {
              <div class="space-y-1">
                <div class="text-[11px] font-medium text-[var(--text-muted)]">SQL</div>
                <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ dbMaintPreviewSql() }}</pre>
              </div>
            }

            @if (dbMaintError()) {
              <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
                {{ dbMaintError() }}
              </div>
            }

            @if (dbMaintResultText()) {
              <div class="space-y-1">
                <div class="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Result</div>
                <pre class="max-h-48 overflow-auto rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2 font-mono text-[11px]">{{ dbMaintResultText() }}</pre>
              </div>
            }

            <div class="flex justify-end gap-2 pt-1">
              <button
                type="button"
                (click)="closeDbMaintDialog()"
                class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
              >
                Close
              </button>
              <button
                type="button"
                (click)="executeDbMaintenance()"
                [disabled]="dbMaintBusy()"
                class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
              >
                {{ dbMaintBusy() ? 'Running...' : 'Run ' + act.label }}
              </button>
            </div>
          </div>
        }
      </dialog>

      <app-table-batch-dialog #batchDialog (completed)="onBatchCompleted($event)" />
    </div>
  `,
})
export class DatabaseOverviewComponent {
  readonly schemaStore = inject(SchemaStoreService);
  readonly workspace = inject(WorkspaceService);
  private readonly api = inject(DbApiService);
  private readonly authService = inject(AuthService);
  private readonly configService = inject(ConfigService);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  readonly tabId = input<string | undefined>(undefined);
  readonly database = input.required<string>();
  private readonly batchDialogRef = viewChild<TableBatchDialogComponent>('batchDialog');
  private readonly dbMaintDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dbMaintDialog');

  readonly filterText = signal('');
  readonly schemaFilter = signal('');
  readonly typeFilter = signal<ObjectTypeFilter>('tables');
  readonly sortColumn = signal<SortColumn>('name');
  readonly sortDirection = signal<SortDirection>('asc');
  readonly selectedTables = signal<string[]>([]);
  readonly maintenanceMenuOpen = signal(false);
  readonly dbMaintMenuOpen = signal(false);
  readonly refreshingMatViewKey = signal<string | null>(null);
  readonly activeDbMaintAction = signal<MaintenanceAction | null>(null);
  readonly dbMaintPreviewSql = signal('');
  readonly dbMaintResultText = signal('');
  readonly dbMaintError = signal('');
  readonly dbMaintBusy = signal(false);

  private lastAnchorTable: string | null = null;
  private readonly selectedSchemasMap = new Map<string, string>();

  readonly capabilities = computed(() => this.authService.session()?.capabilities);
  readonly isPostgres = computed(() => this.capabilities()?.engine === 'postgres');
  readonly supportsSchemas = computed(() => !!this.capabilities()?.supportsSchemas);
  readonly supportsMatViews = computed(() => !!this.capabilities()?.supportsMaterializedViews);
  readonly isReadOnly = computed(
    () => !!this.authService.session()?.readOnly || !!this.configService.config()?.readOnly
  );
  readonly devApiEnabled = computed(() => !!this.configService.config()?.devApiEnabled);
  readonly systemDatabaseSet = computed(() => {
    const list = this.capabilities()?.systemDatabases;
    if (list && list.length > 0) {
      return new Set(list.map((s) => s.toLowerCase()));
    }
    return FALLBACK_SYSTEM_DATABASES;
  });
  readonly isSystemDb = computed(() =>
    this.systemDatabaseSet().has(this.database().toLowerCase())
  );
  readonly canMutateTables = computed(() => !this.isReadOnly() && !this.isSystemDb());

  readonly availableMaintenanceActions = computed(() => {
    const actions = this.capabilities()?.maintenanceActions ?? [];
    if (this.canMutateTables()) {
      return actions;
    }
    return actions.filter((a) => a.readOnly === true);
  });

  readonly availableDbMaintenanceActions = computed(() => {
    const actions = this.capabilities()?.databaseMaintenanceActions ?? [];
    if (this.canMutateTables()) {
      return actions;
    }
    return actions.filter((a) => a.readOnly === true);
  });

  readonly dbInfo = computed(() =>
    this.schemaStore.databases().find((d) => d.name === this.database())
  );

  readonly isLoading = computed(() => !!this.schemaStore.loadingDb()[this.database()]);

  readonly schemas = computed(
    () => this.schemaStore.objectsByDb()[this.database()]?.schemas ?? []
  );

  readonly systemSchemaSet = computed(
    () => new Set(this.schemas().filter((s) => s.isSystem).map((s) => s.name))
  );

  readonly allObjects = computed(
    () => this.schemaStore.objectsByDb()[this.database()]?.objects ?? []
  );

  readonly visiblePoolObjects = computed(() => {
    const all = this.allObjects();
    if (!this.supportsSchemas()) {
      return all;
    }
    const sf = this.schemaFilter();
    if (sf) {
      return all.filter((o) => (o.schema || 'public') === sf);
    }
    const sys = this.systemSchemaSet();
    if (sys.size === 0) {
      return all;
    }
    return all.filter((o) => !o.schema || !sys.has(o.schema));
  });

  readonly stats = computed(() => {
    let tableCount = 0;
    let viewCount = 0;
    let matViewCount = 0;
    let totalRows = 0;
    let dataLength = 0;
    let indexLength = 0;
    let dataFree = 0;
    let deadTuples = 0;
    let totalSize = 0;
    let maxTableSize = 0;

    for (const obj of this.visiblePoolObjects()) {
      if (obj.type === 'view') {
        viewCount++;
        continue;
      }
      if (obj.type === 'materialized_view') {
        matViewCount++;
        totalRows += obj.rows ?? 0;
        const d = obj.dataLength ?? 0;
        const i = obj.indexLength ?? 0;
        const t = effectiveTotalSize(obj);
        dataLength += d;
        indexLength += i;
        totalSize += t;
        deadTuples += obj.deadTuples ?? 0;
        if (t > maxTableSize) {
          maxTableSize = t;
        }
        continue;
      }
      tableCount++;
      totalRows += obj.rows ?? 0;
      const d = obj.dataLength ?? 0;
      const i = obj.indexLength ?? 0;
      const t = effectiveTotalSize(obj);
      dataLength += d;
      indexLength += i;
      totalSize += t;
      dataFree += obj.dataFree ?? 0;
      deadTuples += obj.deadTuples ?? 0;
      if (t > maxTableSize) {
        maxTableSize = t;
      }
    }

    return {
      tableCount,
      viewCount,
      matViewCount,
      totalRows,
      dataLength,
      indexLength,
      dataFree,
      deadTuples,
      totalSize,
      maxTableSize,
    };
  });

  readonly filteredSortedObjects = computed(() => {
    const filter = this.typeFilter();
    const q = this.filterText().trim().toLowerCase();
    const col = this.sortColumn();
    const dir = this.sortDirection() === 'asc' ? 1 : -1;

    const list = this.visiblePoolObjects().filter((obj) => {
      if (filter === 'tables' && obj.type !== 'table') {
        return false;
      }
      if (filter === 'views' && obj.type !== 'view') {
        return false;
      }
      if (filter === 'materialized_views' && obj.type !== 'materialized_view') {
        return false;
      }
      if (!q) {
        return true;
      }
      return `${obj.schema ?? ''} ${obj.name} ${obj.engine ?? ''} ${obj.collation ?? ''} ${obj.comment ?? ''}`
        .toLowerCase()
        .includes(q);
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (col) {
        case 'name':
          cmp = a.name.localeCompare(b.name);
          break;
        case 'schema':
          cmp = (a.schema ?? '').localeCompare(b.schema ?? '');
          break;
        case 'rows':
          cmp = (a.rows ?? 0) - (b.rows ?? 0);
          break;
        case 'dataLength':
          cmp = (a.dataLength ?? 0) - (b.dataLength ?? 0);
          break;
        case 'indexLength':
          cmp = (a.indexLength ?? 0) - (b.indexLength ?? 0);
          break;
        case 'totalSize':
          cmp = effectiveTotalSize(a) - effectiveTotalSize(b);
          break;
        case 'dataFree':
          cmp = (a.dataFree ?? 0) - (b.dataFree ?? 0);
          break;
        case 'deadTuples':
          cmp = (a.deadTuples ?? 0) - (b.deadTuples ?? 0);
          break;
        case 'engine':
          cmp = (a.engine ?? '').localeCompare(b.engine ?? '');
          break;
        case 'collation':
          cmp = (a.collation ?? '').localeCompare(b.collation ?? '');
          break;
      }
      if (cmp !== 0) {
        return cmp * dir;
      }
      return a.name.localeCompare(b.name);
    });
  });

  private selectionKey(obj: ObjectSummary): string {
    return this.supportsSchemas() && obj.schema ? `${obj.schema}.${obj.name}` : obj.name;
  }

  readonly visibleTableNames = computed(() =>
    this.filteredSortedObjects()
      .filter((o) => o.type === 'table')
      .map((o) => this.selectionKey(o))
  );

  readonly allVisibleTablesSelected = computed(() => {
    const visible = this.visibleTableNames();
    if (visible.length === 0) {
      return false;
    }
    const sel = new Set(this.selectedTables());
    return visible.every((t) => sel.has(t));
  });

  readonly someVisibleTablesSelected = computed(() => {
    const visible = this.visibleTableNames();
    if (visible.length === 0) {
      return false;
    }
    const sel = new Set(this.selectedTables());
    const count = visible.filter((t) => sel.has(t)).length;
    return count > 0 && count < visible.length;
  });

  readonly selectedSummary = computed(() => {
    const sel = new Set(this.selectedTables());
    let rows = 0;
    let size = 0;
    for (const obj of this.allObjects()) {
      if (obj.type === 'table' && sel.has(this.selectionKey(obj))) {
        rows += obj.rows ?? 0;
        size += effectiveTotalSize(obj);
      }
    }
    return { rows, size };
  });

  readonly filteredTotals = computed(() => {
    let rows = 0;
    let dataLength = 0;
    let indexLength = 0;
    let totalSize = 0;
    let dataFree = 0;
    let deadTuples = 0;
    const list = this.filteredSortedObjects();
    for (const obj of list) {
      if (obj.type !== 'table' && obj.type !== 'materialized_view') {
        continue;
      }
      rows += obj.rows ?? 0;
      dataLength += obj.dataLength ?? 0;
      indexLength += obj.indexLength ?? 0;
      totalSize += effectiveTotalSize(obj);
      dataFree += obj.dataFree ?? 0;
      deadTuples += obj.deadTuples ?? 0;
    }
    return {
      count: list.length,
      rows,
      dataLength,
      indexLength,
      totalSize,
      dataFree,
      deadTuples,
    };
  });

  readonly formatBytes = formatBytes;

  constructor() {
    effect(() => {
      const db = this.database();
      untracked(() => {
        this.selectedTables.set([]);
        this.selectedSchemasMap.clear();
        this.lastAnchorTable = null;
        this.maintenanceMenuOpen.set(false);
        this.dbMaintMenuOpen.set(false);
        this.filterText.set('');
        this.schemaFilter.set('');
        if (db && !this.schemaStore.objectsByDb()[db]) {
          void this.schemaStore.loadObjects(db);
        }
      });
    });

    effect(() => {
      const entry = this.schemaStore.objectsByDb()[this.database()];
      untracked(() => {
        if (!entry) {
          return;
        }
        const valid = new Set(
          entry.objects.filter((o) => o.type === 'table').map((o) => this.selectionKey(o))
        );
        const current = this.selectedTables();
        const pruned = current.filter((name) => valid.has(name));
        if (pruned.length !== current.length) {
          this.selectedTables.set(pruned);
        }
      });
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as Element | null;
    if (this.maintenanceMenuOpen()) {
      const menuContainer = this.hostEl.nativeElement.querySelector(
        '[data-testid="maintenance-menu-container"]'
      );
      if (!target || !menuContainer || !menuContainer.contains(target)) {
        this.maintenanceMenuOpen.set(false);
      }
    }
    if (this.dbMaintMenuOpen()) {
      const dbMenuContainer = this.hostEl.nativeElement.querySelector(
        '[data-testid="db-maintenance-menu-container"]'
      );
      if (!target || !dbMenuContainer || !dbMenuContainer.contains(target)) {
        this.dbMaintMenuOpen.set(false);
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.maintenanceMenuOpen() || this.dbMaintMenuOpen()) {
      this.maintenanceMenuOpen.set(false);
      this.dbMaintMenuOpen.set(false);
      return;
    }
    if (this.selectedTables().length > 0) {
      this.clearSelection();
    }
  }

  refresh(): void {
    void this.schemaStore.refreshDatabase(this.database());
  }

  onSchemaFilterChange(schema: string): void {
    this.schemaFilter.set(schema);
    this.clearSelection();
  }

  openTable(
    table: string,
    subView: 'data' | 'structure' | 'operations',
    event?: MouseEvent,
    schema?: string
  ): void {
    const id = this.tabId();
    if (id && !(event?.metaKey || event?.ctrlKey)) {
      this.workspace.navigateTabToTable(id, this.database(), table, subView, schema);
    } else {
      this.workspace.openTableTab(this.database(), table, subView, schema);
    }
  }

  totalSizeOf(obj: ObjectSummary): number {
    return effectiveTotalSize(obj);
  }

  sizeBarPercent(obj: ObjectSummary): number {
    const max = this.stats().maxTableSize;
    if (max <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, Math.round((effectiveTotalSize(obj) / max) * 100)));
  }

  ariaSort(column: SortColumn): 'ascending' | 'descending' | 'none' {
    if (this.sortColumn() !== column) {
      return 'none';
    }
    return this.sortDirection() === 'asc' ? 'ascending' : 'descending';
  }

  toggleSort(column: SortColumn): void {
    if (this.sortColumn() === column) {
      this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    this.sortColumn.set(column);
    this.sortDirection.set(NUMERIC_SORT_COLUMNS.has(column) ? 'desc' : 'asc');
  }

  isSelected(obj: ObjectSummary): boolean {
    return obj.type === 'table' && this.selectedTables().includes(this.selectionKey(obj));
  }

  toggleSelectAll(): void {
    const visible = this.visibleTableNames();
    if (visible.length === 0) {
      return;
    }
    const visibleSet = new Set(visible);
    if (this.allVisibleTablesSelected()) {
      this.selectedTables.update((curr) => curr.filter((key) => !visibleSet.has(key)));
    } else {
      for (const obj of this.filteredSortedObjects()) {
        if (obj.type === 'table' && obj.schema) {
          this.selectedSchemasMap.set(this.selectionKey(obj), obj.schema);
        }
      }
      this.selectedTables.update((curr) => {
        const merged = new Set(curr);
        for (const key of visible) {
          merged.add(key);
        }
        return [...merged];
      });
    }
  }

  onRowCheckboxClick(event: MouseEvent, obj: ObjectSummary): void {
    if (obj.type !== 'table') {
      return;
    }
    const key = this.selectionKey(obj);
    if (obj.schema) {
      this.selectedSchemasMap.set(key, obj.schema);
    }
    const visible = this.visibleTableNames();
    if (event.shiftKey && this.lastAnchorTable && visible.includes(this.lastAnchorTable)) {
      const startIdx = visible.indexOf(this.lastAnchorTable);
      const endIdx = visible.indexOf(key);
      if (startIdx !== -1 && endIdx !== -1) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        const range = visible.slice(lo, hi + 1);
        this.selectedTables.update((curr) => {
          const merged = new Set(curr);
          for (const k of range) {
            merged.add(k);
          }
          return [...merged];
        });
        this.lastAnchorTable = key;
        return;
      }
    }

    this.selectedTables.update((curr) =>
      curr.includes(key)
        ? curr.filter((k) => k !== key)
        : [...curr, key]
    );
    this.lastAnchorTable = key;
  }

  clearSelection(): void {
    this.selectedTables.set([]);
    this.selectedSchemasMap.clear();
    this.lastAnchorTable = null;
    this.maintenanceMenuOpen.set(false);
  }

  toggleMaintenanceMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.maintenanceMenuOpen.update((open) => !open);
  }

  toggleDbMaintenanceMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.dbMaintMenuOpen.update((open) => !open);
  }

  async openDbMaintenance(act: MaintenanceAction): Promise<void> {
    this.dbMaintMenuOpen.set(false);
    this.activeDbMaintAction.set(act);
    this.dbMaintPreviewSql.set('');
    this.dbMaintResultText.set('');
    this.dbMaintError.set('');
    this.dbMaintDialogRef()?.nativeElement.showModal?.();
    try {
      const res = await this.api.databaseOperation(this.database(), {
        action: act.id,
        preview: true,
      });
      this.dbMaintPreviewSql.set(res.sql);
    } catch (err: unknown) {
      this.dbMaintError.set(extractApiError(err, 'Failed to build SQL preview'));
    }
  }

  closeDbMaintDialog(): void {
    this.dbMaintDialogRef()?.nativeElement.close?.();
  }

  async executeDbMaintenance(): Promise<void> {
    const act = this.activeDbMaintAction();
    if (!act) return;
    this.dbMaintBusy.set(true);
    this.dbMaintError.set('');
    this.dbMaintResultText.set('');
    try {
      const res = await this.api.databaseOperation(this.database(), {
        action: act.id,
      });
      if (res.rows && res.rows.length > 0) {
        this.dbMaintResultText.set(
          res.rows.map((r) => r.map((v) => String(v ?? '')).join(' | ')).join('\n')
        );
      } else {
        this.dbMaintResultText.set(`${act.label} completed.`);
      }
      await this.schemaStore.refreshDatabase(this.database());
    } catch (err: unknown) {
      this.dbMaintError.set(extractApiError(err, 'Maintenance operation failed'));
    } finally {
      this.dbMaintBusy.set(false);
    }
  }

  async refreshMatView(obj: ObjectSummary): Promise<void> {
    const key = `${obj.schema ?? ''}.${obj.name}`;
    this.refreshingMatViewKey.set(key);
    try {
      await this.api.refreshMaterializedView(this.database(), obj.name, {
        schema: obj.schema,
      });
      await this.schemaStore.refreshDatabase(this.database());
    } finally {
      this.refreshingMatViewKey.set(null);
    }
  }

  private resolveBatchSchema(tables: string[]): string | undefined {
    if (!this.supportsSchemas()) {
      return undefined;
    }
    if (this.schemaFilter()) {
      return this.schemaFilter();
    }
    const schemas = new Set<string>();
    for (const t of tables) {
      const dot = t.indexOf('.');
      if (dot > 0) {
        schemas.add(t.slice(0, dot));
        continue;
      }
      const s = this.selectedSchemasMap.get(t);
      if (s) {
        schemas.add(s);
        continue;
      }
      const found = this.visiblePoolObjects().find((o) => o.type === 'table' && o.name === t);
      if (found?.schema) {
        schemas.add(found.schema);
      }
    }
    return schemas.size === 1 ? [...schemas][0] : undefined;
  }

  exportSelected(): void {
    const tables = this.selectedTables();
    if (tables.length === 0) {
      return;
    }
    this.workspace.openTransferTab(
      this.database(),
      tables[0],
      tables,
      this.resolveBatchSchema(tables)
    );
  }

  openBatchFromMenu(action: string): void {
    this.maintenanceMenuOpen.set(false);
    this.openBatch(this.selectedTables(), action);
  }

  openBatch(tables: string[], action: string, schema?: string): void {
    if (tables.length === 0) {
      return;
    }
    this.batchDialogRef()?.open(
      this.database(),
      tables,
      action,
      schema ?? this.resolveBatchSchema(tables)
    );
  }

  onBatchCompleted(event: { database: string; action: string; tables: string[] }): void {
    if (event.action === 'drop' || event.action === 'truncate') {
      this.clearSelection();
    }
  }
}
