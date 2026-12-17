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
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { TableBatchDialogComponent } from '../explorer/table-batch-dialog.component';

const SYSTEM_DATABASES = new Set([
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
]);

export type SortColumn =
  | 'name'
  | 'rows'
  | 'dataLength'
  | 'indexLength'
  | 'totalSize'
  | 'dataFree'
  | 'engine'
  | 'collation';

export type SortDirection = 'asc' | 'desc';
export type ObjectTypeFilter = 'tables' | 'views' | 'all';

const NUMERIC_SORT_COLUMNS = new Set<SortColumn>([
  'rows',
  'dataLength',
  'indexLength',
  'totalSize',
  'dataFree',
]);

/** Formats a byte count using base-1024 units (`B`, `KB`, `MB`, `GB`, `TB`). */
export function formatBytes(bytes: number | undefined | null): string {
  if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  if (unitIdx === 0) {
    return `${Math.round(value)} B`;
  }
  const formatted = value >= 100 ? value.toFixed(0) : value.toFixed(1);
  return `${formatted} ${units[unitIdx]}`;
}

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
    TableBatchDialogComponent,
    LucideArrowDown,
    LucideArrowUp,
    LucideChevronDown,
    LucideColumns3,
    LucideDatabase,
    LucideDownload,
    LucideEraser,
    LucideEye,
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
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            @if (!isReadOnly() && !isSystemDb()) {
              <button
                type="button"
                (click)="workspace.openCreateTableTab(database())"
                class="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 font-semibold text-white hover:opacity-90 dark:text-slate-950"
              >
                <svg lucidePlus [size]="13"></svg>
                <span>New Table</span>
              </button>
            }
            <button
              type="button"
              (click)="workspace.addSqlTab(database())"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
            >
              <svg lucideTerminal [size]="13"></svg>
              <span>New SQL</span>
            </button>
            <button
              type="button"
              (click)="workspace.openTransferTab(database())"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85"
            >
              <svg lucideDownload [size]="13"></svg>
              <span>Export DB</span>
            </button>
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
                tables@if (stats().viewCount > 0) { · {{ stats().viewCount }} views}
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
        </div>
      </div>

      <!-- Filter & Batch Action Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-4 py-2">
        <div class="flex flex-wrap items-center gap-2">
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
            <button
              type="button"
              (click)="typeFilter.set('all')"
              [class.bg-[var(--bg-panel)]]="typeFilter() === 'all'"
              [class.font-semibold]="typeFilter() === 'all'"
              [class.shadow-[var(--shadow-xs)]]="typeFilter() === 'all'"
              class="rounded px-2 py-0.5"
            >
              All ({{ allObjects().length }})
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
              @for (obj of filteredSortedObjects(); track obj.type + ':' + obj.name) {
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
                      } @else {
                        <svg lucideTable [size]="13" class="shrink-0 text-emerald-600 dark:text-emerald-400"></svg>
                      }
                      <button
                        type="button"
                        (click)="workspace.openTableTab(database(), obj.name, 'data')"
                        [title]="obj.comment || obj.name"
                        class="truncate font-medium hover:text-[var(--accent)] hover:underline"
                      >
                        {{ obj.name }}
                      </button>
                      @if (obj.type === 'view') {
                        <span class="rounded bg-purple-500/15 px-1 py-0.2 text-[9px] font-bold uppercase text-purple-700 dark:text-purple-300">
                          VIEW
                        </span>
                      }
                    </div>
                  </td>

                  <td class="px-3 py-1.5 text-right font-mono text-[11px]">
                    {{ obj.type === 'table' ? (obj.rows ?? 0).toLocaleString() : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right font-mono text-[11px] text-[var(--text-muted)]">
                    {{ obj.type === 'table' ? formatBytes(obj.dataLength ?? 0) : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right font-mono text-[11px] text-[var(--text-muted)]">
                    {{ obj.type === 'table' ? formatBytes(obj.indexLength ?? 0) : '—' }}
                  </td>

                  <td class="px-3 py-1.5 text-right">
                    @if (obj.type === 'table') {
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

                  <td class="px-3 py-1.5 text-right font-mono text-[11px]">
                    @if (obj.type === 'table' && (obj.dataFree ?? 0) > 0) {
                      <span class="text-amber-600 dark:text-amber-400">
                        {{ formatBytes(obj.dataFree) }}
                      </span>
                    } @else {
                      <span class="text-[var(--text-muted)]">—</span>
                    }
                  </td>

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
                        (click)="workspace.openTableTab(database(), obj.name, 'data')"
                        title="Browse Data"
                        [attr.aria-label]="'Browse data for ' + obj.name"
                        class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                      >
                        <svg lucideTable [size]="12"></svg>
                      </button>
                      <button
                        type="button"
                        (click)="workspace.openTableTab(database(), obj.name, 'structure')"
                        title="View Structure"
                        [attr.aria-label]="'View structure for ' + obj.name"
                        class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                      >
                        <svg lucideColumns3 [size]="12"></svg>
                      </button>
                      @if (obj.type === 'table') {
                        <button
                          type="button"
                          (click)="workspace.openTableTab(database(), obj.name, 'operations')"
                          title="Table Operations"
                          [attr.aria-label]="'Open operations for ' + obj.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideSettings2 [size]="12"></svg>
                        </button>
                        <button
                          type="button"
                          (click)="workspace.openTransferTab(database(), obj.name, [obj.name])"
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
                              (click)="openBatch([obj.name], 'truncate')"
                              title="Truncate Table"
                              [attr.aria-label]="'Truncate ' + obj.name"
                              class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] hover:text-[var(--text-primary)]"
                            >
                              <svg lucideEraser [size]="12"></svg>
                            </button>
                          }
                          <button
                            type="button"
                            (click)="openBatch([obj.name], 'drop')"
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
                  <td colspan="10" class="px-4 py-8 text-center text-[var(--text-muted)]">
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
                  <td
                    class="px-3 py-2 text-right font-mono text-[11px]"
                    [class.text-amber-600]="filteredTotals().dataFree > 0"
                    [class.dark:text-amber-400]="filteredTotals().dataFree > 0"
                  >
                    {{ filteredTotals().dataFree > 0 ? formatBytes(filteredTotals().dataFree) : '—' }}
                  </td>
                  <td colspan="3" class="px-3 py-2"></td>
                </tr>
              </tfoot>
            }
          </table>
        }
      </div>

      <app-table-batch-dialog #batchDialog (completed)="onBatchCompleted($event)" />
    </div>
  `,
})
export class DatabaseOverviewComponent {
  readonly schemaStore = inject(SchemaStoreService);
  readonly workspace = inject(WorkspaceService);
  private readonly authService = inject(AuthService);
  private readonly configService = inject(ConfigService);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  readonly database = input.required<string>();
  private readonly batchDialogRef = viewChild<TableBatchDialogComponent>('batchDialog');

  readonly filterText = signal('');
  readonly typeFilter = signal<ObjectTypeFilter>('tables');
  readonly sortColumn = signal<SortColumn>('name');
  readonly sortDirection = signal<SortDirection>('asc');
  readonly selectedTables = signal<string[]>([]);
  readonly maintenanceMenuOpen = signal(false);

  private lastAnchorTable: string | null = null;

  readonly capabilities = computed(() => this.authService.session()?.capabilities);
  readonly isReadOnly = computed(
    () => !!this.authService.session()?.readOnly || !!this.configService.config()?.readOnly
  );
  readonly isSystemDb = computed(() => SYSTEM_DATABASES.has(this.database().toLowerCase()));
  readonly canMutateTables = computed(() => !this.isReadOnly() && !this.isSystemDb());

  readonly availableMaintenanceActions = computed(() => {
    const actions = this.capabilities()?.maintenanceActions ?? [];
    if (this.canMutateTables()) {
      return actions;
    }
    return actions.filter((a) => a.readOnly === true);
  });

  readonly dbInfo = computed(() =>
    this.schemaStore.databases().find((d) => d.name === this.database())
  );

  readonly isLoading = computed(() => !!this.schemaStore.loadingDb()[this.database()]);

  readonly allObjects = computed(
    () => this.schemaStore.objectsByDb()[this.database()]?.objects ?? []
  );

  readonly stats = computed(() => {
    let tableCount = 0;
    let viewCount = 0;
    let totalRows = 0;
    let dataLength = 0;
    let indexLength = 0;
    let dataFree = 0;
    let totalSize = 0;
    let maxTableSize = 0;

    for (const obj of this.allObjects()) {
      if (obj.type === 'view') {
        viewCount++;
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
      if (t > maxTableSize) {
        maxTableSize = t;
      }
    }

    return {
      tableCount,
      viewCount,
      totalRows,
      dataLength,
      indexLength,
      dataFree,
      totalSize,
      maxTableSize,
    };
  });

  readonly filteredSortedObjects = computed(() => {
    const filter = this.typeFilter();
    const q = this.filterText().trim().toLowerCase();
    const col = this.sortColumn();
    const dir = this.sortDirection() === 'asc' ? 1 : -1;

    const list = this.allObjects().filter((obj) => {
      if (filter === 'tables' && obj.type !== 'table') {
        return false;
      }
      if (filter === 'views' && obj.type !== 'view') {
        return false;
      }
      if (!q) {
        return true;
      }
      return `${obj.name} ${obj.engine ?? ''} ${obj.collation ?? ''} ${obj.comment ?? ''}`
        .toLowerCase()
        .includes(q);
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (col) {
        case 'name':
          cmp = a.name.localeCompare(b.name);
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

  readonly visibleTableNames = computed(() =>
    this.filteredSortedObjects()
      .filter((o) => o.type === 'table')
      .map((o) => o.name)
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
      if (obj.type === 'table' && sel.has(obj.name)) {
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
    const list = this.filteredSortedObjects();
    for (const obj of list) {
      if (obj.type !== 'table') {
        continue;
      }
      rows += obj.rows ?? 0;
      dataLength += obj.dataLength ?? 0;
      indexLength += obj.indexLength ?? 0;
      totalSize += effectiveTotalSize(obj);
      dataFree += obj.dataFree ?? 0;
    }
    return {
      count: list.length,
      rows,
      dataLength,
      indexLength,
      totalSize,
      dataFree,
    };
  });

  readonly formatBytes = formatBytes;

  constructor() {
    effect(() => {
      const db = this.database();
      untracked(() => {
        this.selectedTables.set([]);
        this.lastAnchorTable = null;
        this.maintenanceMenuOpen.set(false);
        this.filterText.set('');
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
          entry.objects.filter((o) => o.type === 'table').map((o) => o.name)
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
    if (!this.maintenanceMenuOpen()) {
      return;
    }
    const target = event.target as Element | null;
    const menuContainer = this.hostEl.nativeElement.querySelector(
      '[data-testid="maintenance-menu-container"]'
    );
    if (!target || !menuContainer || !menuContainer.contains(target)) {
      this.maintenanceMenuOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.maintenanceMenuOpen()) {
      this.maintenanceMenuOpen.set(false);
      return;
    }
    if (this.selectedTables().length > 0) {
      this.clearSelection();
    }
  }

  refresh(): void {
    void this.schemaStore.refreshDatabase(this.database());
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
    return obj.type === 'table' && this.selectedTables().includes(obj.name);
  }

  toggleSelectAll(): void {
    const visible = this.visibleTableNames();
    if (visible.length === 0) {
      return;
    }
    const visibleSet = new Set(visible);
    if (this.allVisibleTablesSelected()) {
      this.selectedTables.update((curr) => curr.filter((name) => !visibleSet.has(name)));
    } else {
      this.selectedTables.update((curr) => {
        const merged = new Set(curr);
        for (const name of visible) {
          merged.add(name);
        }
        return [...merged];
      });
    }
  }

  onRowCheckboxClick(event: MouseEvent, obj: ObjectSummary): void {
    if (obj.type !== 'table') {
      return;
    }
    const visible = this.visibleTableNames();
    if (event.shiftKey && this.lastAnchorTable && visible.includes(this.lastAnchorTable)) {
      const startIdx = visible.indexOf(this.lastAnchorTable);
      const endIdx = visible.indexOf(obj.name);
      if (startIdx !== -1 && endIdx !== -1) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        const range = visible.slice(lo, hi + 1);
        this.selectedTables.update((curr) => {
          const merged = new Set(curr);
          for (const name of range) {
            merged.add(name);
          }
          return [...merged];
        });
        this.lastAnchorTable = obj.name;
        return;
      }
    }

    this.selectedTables.update((curr) =>
      curr.includes(obj.name)
        ? curr.filter((name) => name !== obj.name)
        : [...curr, obj.name]
    );
    this.lastAnchorTable = obj.name;
  }

  clearSelection(): void {
    this.selectedTables.set([]);
    this.lastAnchorTable = null;
    this.maintenanceMenuOpen.set(false);
  }

  toggleMaintenanceMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.maintenanceMenuOpen.update((open) => !open);
  }

  exportSelected(): void {
    const tables = this.selectedTables();
    if (tables.length === 0) {
      return;
    }
    this.workspace.openTransferTab(this.database(), tables[0], tables);
  }

  openBatchFromMenu(action: string): void {
    this.maintenanceMenuOpen.set(false);
    this.openBatch(this.selectedTables(), action);
  }

  openBatch(tables: string[], action: string): void {
    if (tables.length === 0) {
      return;
    }
    this.batchDialogRef()?.open(this.database(), tables, action);
  }

  onBatchCompleted(event: { database: string; action: string; tables: string[] }): void {
    if (event.action === 'drop' || event.action === 'truncate') {
      this.clearSelection();
    }
  }
}
