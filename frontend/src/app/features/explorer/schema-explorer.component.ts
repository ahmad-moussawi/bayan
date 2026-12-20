import { Tree, TreeItem, TreeItemGroup } from '@angular/aria/tree';
import { Clipboard } from '@angular/cdk/clipboard';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideArrowLeftRight,
  LucideBookmark,
  LucideBookmarkPlus,
  LucideChevronDown,
  LucideChevronRight,
  LucideCode,
  LucideColumns3,
  LucideCopy,
  LucideDatabase,
  LucideDownload,
  LucideEllipsisVertical,
  LucideEraser,
  LucideEye,
  LucideFileCode,
  LucideFolder,
  LucideFolderOpen,
  LucideGlobe,
  LucideLayers,
  LucidePlus,
  LucideRefreshCw,
  LucideSettings2,
  LucideTable,
  LucideTerminal,
  LucideTrash2,
  LucideWrench,
  LucideX,
} from '@lucide/angular';
import {
  DatabaseInfo,
  ObjectSummary,
  ProgrammableKind,
  ProgrammableSummary,
  SavedTableFilter,
  SavedTableFilterState,
  SchemaInfo,
  TableSchema,
} from '../../core/models/database.model';
import {
  AuthService,
  extractApiError,
  isConnectionDroppedMessage,
} from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { ConnectionStoreService, buildLoginRequest } from '../../core/services/connection-store.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  SavedTableFilterService,
  summarizeFilterState,
} from '../../core/services/saved-table-filter.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import {
  buildCountSnippet,
  buildDeleteSnippet,
  buildInsertSnippet,
  buildSelectSnippet,
  buildUpdateSnippet,
  qualifyTableName,
  quoteIdent,
} from './sql-snippet.utils';
import { TableBatchDialogComponent } from './table-batch-dialog.component';

const FALLBACK_SYSTEM_DATABASES = new Set([
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
]);

export interface ExplorerContextMenuState {
  database: string;
  schema?: string;
  objectType: 'table' | 'view' | 'materialized_view';
  tables: string[];
  x: number;
  y: number;
}

export interface DatabaseContextMenuState {
  database: string;
  x: number;
  y: number;
}

@Component({
  selector: 'app-schema-explorer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tree,
    TreeItem,
    TreeItemGroup,
    CdkScrollable,
    NgTemplateOutlet,
    FormsModule,
    TableBatchDialogComponent,
    LucideArrowLeftRight,
    LucideBookmark,
    LucideBookmarkPlus,
    LucideChevronDown,
    LucideChevronRight,
    LucideCode,
    LucideColumns3,
    LucideCopy,
    LucideDatabase,
    LucideDownload,
    LucideEllipsisVertical,
    LucideEraser,
    LucideEye,
    LucideFileCode,
    LucideFolder,
    LucideFolderOpen,
    LucideGlobe,
    LucideLayers,
    LucidePlus,
    LucideRefreshCw,
    LucideSettings2,
    LucideTable,
    LucideTerminal,
    LucideTrash2,
    LucideWrench,
    LucideX,
  ],
  template: `
    <div class="flex h-full flex-col">
      <div class="space-y-2 border-b border-[var(--border-subtle)] p-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Databases
            </h2>
            @if (schemaStore.openedDatabases().length > 0) {
              <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                {{ schemaStore.openedDatabases().length }}
              </span>
            }
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              (click)="schemaStore.requestOpenDbDialog()"
              title="Open database..."
              class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium hover:opacity-85"
            >
              <svg lucideFolderOpen [size]="12"></svg>
              <span>Open</span>
            </button>
            <button
              type="button"
              (click)="refreshOpened()"
              [disabled]="schemaStore.loadingDatabases()"
              title="Refresh opened databases"
              aria-label="Refresh opened databases"
              class="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent)] hover:opacity-85 disabled:opacity-50"
            >
              <svg lucideRefreshCw [size]="12" [class.animate-spin]="schemaStore.loadingDatabases()"></svg>
            </button>
          </div>
        </div>

        @if (schemaStore.openedDatabases().length > 0) {
          <input
            [(ngModel)]="filterText"
            name="schemaFilter"
            type="search"
            placeholder="Filter opened objects..."
            aria-label="Filter opened databases or objects"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1 text-xs focus:outline-1 focus:outline-[var(--accent)]"
          />
          @if (isThreeLevelHierarchy()) {
            <label class="flex cursor-pointer items-center gap-1.5 px-0.5 text-[11px] text-[var(--text-muted)] select-none">
              <input
                type="checkbox"
                name="showSystemSchemas"
                [ngModel]="showSystemSchemas()"
                (ngModelChange)="showSystemSchemas.set(!!$event)"
                class="rounded border-[var(--border-strong)]"
              />
              <span>Show system schemas</span>
            </label>
          }
        }
      </div>

      @if (actionNotice(); as notice) {
        <div
          [class]="
            notice.kind === 'error'
              ? 'm-2 flex items-start justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-700 dark:text-red-300'
              : 'm-2 flex items-start justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-[11px] text-emerald-700 dark:text-emerald-300'
          "
        >
          <span class="min-w-0 break-words">{{ notice.message }}</span>
          <button
            type="button"
            (click)="actionNotice.set(null)"
            aria-label="Dismiss notice"
            class="shrink-0 opacity-70 hover:opacity-100"
          >
            <svg lucideX [size]="12"></svg>
          </button>
        </div>
      }

      @if (multiSelection(); as sel) {
        <div
          data-testid="table-selection-bar"
          class="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--accent)]/25 bg-[var(--accent)]/10 px-2.5 py-1.5 text-[11px]"
        >
          <span class="font-medium text-[var(--text-primary)]">
            <strong>{{ sel.tables.length }}</strong> tables
          </span>
          <div class="flex items-center gap-1">
            @if (!isReadOnly() && !isSystemDb(sel.database)) {
              @if (capabilities()?.tableOps?.supportsTruncate !== false) {
                <button
                  type="button"
                  (click)="openBatchAction(sel.database, sel.tables, 'truncate', sel.schema)"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-medium hover:bg-[var(--bg-elevated)]"
                >
                  Truncate
                </button>
              }
              <button
                type="button"
                (click)="openBatchAction(sel.database, sel.tables, 'drop', sel.schema)"
                class="rounded border border-red-500/35 bg-[var(--bg-panel)] px-1.5 py-0.5 font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
              >
                Drop
              </button>
            }
            <button
              type="button"
              (click)="exportTables(sel.database, sel.tables, sel.schema)"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-medium hover:bg-[var(--bg-elevated)]"
            >
              Export
            </button>
            <button
              type="button"
              (click)="clearMultiSelection()"
              title="Clear selection (Esc)"
              aria-label="Clear selected tables"
              class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
            >
              <svg lucideX [size]="11"></svg>
            </button>
          </div>
        </div>
      }

      @if (schemaStore.error(); as err) {
        <div class="m-2.5 flex flex-col gap-2 rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
          <span class="min-w-0 break-words">{{ err }}</span>
          @if (isConnectionError(err)) {
            <button
              type="button"
              data-testid="explorer-reconnect-btn"
              (click)="reconnect()"
              [disabled]="auth.reconnecting?.() ?? false"
              class="inline-flex h-6 w-fit items-center gap-1 whitespace-nowrap rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
            >
              <svg lucideRefreshCw [size]="11" [class.animate-spin]="auth.reconnecting?.() ?? false"></svg>
              <span>{{ (auth.reconnecting?.() ?? false) ? 'Reconnecting...' : 'Reconnect' }}</span>
            </button>
          }
        </div>
      }

      <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto p-1.5">
        @if (schemaStore.openedDatabases().length === 0) {
          <div class="flex flex-col items-center px-4 py-8 text-center">
            <div class="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]">
              <svg lucideDatabase [size]="16"></svg>
            </div>
            <p class="text-xs font-medium">No databases opened</p>
            <p class="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
              Select a database from the server to explore its tables, views, and routines.
            </p>
            <button
              type="button"
              (click)="schemaStore.requestOpenDbDialog()"
              class="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              <svg lucideFolderOpen [size]="13"></svg>
              <span>Open Database...</span>
            </button>
          </div>
        } @else if (filteredOpenedDatabases().length === 0) {
          <p class="p-2 text-xs text-[var(--text-muted)]">No matching opened databases.</p>
        } @else {
          <ul
            ngTree
            #tree="ngTree"
            [(value)]="selectedValues"
            orientation="vertical"
            selectionMode="explicit"
            class="space-y-0.5 text-xs"
          >
            @for (db of filteredOpenedDatabases(); track db.name) {
              <li
                ngTreeItem
                #dbItem="ngTreeItem"
                [parent]="tree"
                [value]="db.name"
                [label]="db.name"
                [expanded]="isExpanded(db.name)"
                (expandedChange)="onDbExpanded(db.name, $event)"
                class="rounded-md"
              >
                <div
                  [attr.data-tree-db]="db.name"
                  (contextmenu)="onDatabaseContextMenu($event, db.name)"
                  class="group flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-[var(--bg-elevated)]"
                >
                  <button
                    type="button"
                    (click)="toggleDatabase(db.name)"
                    (dblclick)="openDatabaseOverview($event, db.name)"
                    class="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
                  >
                    <span class="inline-flex w-3.5 shrink-0 items-center justify-center text-[var(--text-muted)]">
                      @if (isExpanded(db.name)) {
                        <svg lucideChevronDown [size]="13"></svg>
                      } @else {
                        <svg lucideChevronRight [size]="13"></svg>
                      }
                    </span>
                    <svg lucideDatabase [size]="13" class="shrink-0 text-[var(--accent)]"></svg>
                    <span class="truncate">{{ db.name }}</span>
                  </button>
                  <div class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      [attr.data-testid]="'db-menu-btn-' + db.name"
                      (click)="openDatabaseMenuFromButton($event, db.name)"
                      [title]="'Database actions for ' + db.name"
                      [attr.aria-label]="'Database actions for ' + db.name"
                      class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                    >
                      <svg lucideEllipsisVertical [size]="12"></svg>
                    </button>
                    <button
                      type="button"
                      (click)="closeOpenedDb($event, db.name)"
                      title="Close from explorer"
                      aria-label="Close database from explorer"
                      class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                    >
                      <svg lucideX [size]="12"></svg>
                    </button>
                  </div>
                </div>

                <ul role="group" [hidden]="!isExpanded(db.name)" class="ml-3.5 border-l border-[var(--border-subtle)] pl-1.5">
                  <ng-template ngTreeItemGroup [ownedBy]="dbItem" #group="ngTreeItemGroup">
                    @if (schemaStore.loadingDb()[db.name]) {
                      <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">Loading objects...</li>
                    } @else if (isThreeLevelHierarchy()) {
                      @if (schemasForDb(db.name).length === 0) {
                        <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">No schemas</li>
                      } @else {
                        @for (sch of schemasForDb(db.name); track sch.name) {
                          <li
                            ngTreeItem
                            #schItem="ngTreeItem"
                            [parent]="group"
                            [value]="db.name + '.' + sch.name"
                            [label]="sch.name"
                            [attr.data-tree-schema]="db.name + '.' + sch.name"
                            [expanded]="isSchemaExpanded(db.name, sch.name)"
                            (expandedChange)="onSchemaExpanded(db.name, sch.name, $event)"
                            class="rounded-md"
                          >
                            <div class="group flex items-center justify-between rounded px-1.5 py-1 hover:bg-[var(--bg-elevated)]">
                              <button
                                type="button"
                                (click)="toggleSchema(db.name, sch.name)"
                                class="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
                              >
                                <span class="inline-flex w-3 shrink-0 items-center justify-center text-[var(--text-muted)]">
                                  @if (isSchemaExpanded(db.name, sch.name)) {
                                    <svg lucideChevronDown [size]="12"></svg>
                                  } @else {
                                    <svg lucideChevronRight [size]="12"></svg>
                                  }
                                </span>
                                <svg lucideFolder [size]="13" class="shrink-0 text-sky-600 dark:text-sky-400"></svg>
                                <span class="truncate">{{ sch.name }}</span>
                                @if (sch.isSystem) {
                                  <span class="rounded bg-[var(--bg-elevated)] px-1 text-[9px] uppercase text-[var(--text-muted)]">sys</span>
                                }
                              </button>
                              <div class="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
                                @if (!isReadOnly() && !sch.isSystem && !isSystemDb(db.name)) {
                                  <button
                                    type="button"
                                    (click)="openCreateTable($event, db.name, sch.name)"
                                    title="Create table in schema"
                                    class="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                                  >
                                    +TBL
                                  </button>
                                  <button
                                    type="button"
                                    (click)="openDropSchema($event, db.name, sch.name)"
                                    title="Drop schema"
                                    aria-label="Drop schema"
                                    class="rounded px-1 py-0.5 text-[10px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                                  >
                                    Drop
                                  </button>
                                }
                                <button
                                  type="button"
                                  (click)="openSqlForDb($event, db.name, sch.name)"
                                  title="New SQL query in this schema"
                                  class="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                                >
                                  +SQL
                                </button>
                              </div>
                            </div>

                            <ul role="group" [hidden]="!isSchemaExpanded(db.name, sch.name)" class="ml-3 border-l border-[var(--border-subtle)] pl-1.5">
                              <ng-template ngTreeItemGroup [ownedBy]="schItem" #schGroup="ngTreeItemGroup">
                                @if (schemaObjectsFor(db.name, sch.name).length === 0 && schemaProgrammablesFor(db.name, sch.name).length === 0) {
                                  <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">No objects</li>
                                } @else {
                                  @for (obj of schemaObjectsFor(db.name, sch.name); track obj.type + ':' + obj.name) {
                                    <ng-container
                                      *ngTemplateOutlet="objectItemTpl; context: { dbName: db.name, obj: obj, group: schGroup }"
                                    />
                                  }
                                  @for (prog of schemaProgrammablesFor(db.name, sch.name); track prog.kind + ':' + prog.name) {
                                    <ng-container
                                      *ngTemplateOutlet="progItemTpl; context: { dbName: db.name, prog: prog, group: schGroup }"
                                    />
                                  }
                                }
                              </ng-template>
                            </ul>
                          </li>
                        }
                      }
                    } @else if (objectsForDb(db.name).length === 0 && programmablesForDb(db.name).length === 0) {
                      <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">No objects</li>
                    } @else {
                      @for (obj of objectsForDb(db.name); track obj.type + ':' + obj.name) {
                        <ng-container
                          *ngTemplateOutlet="objectItemTpl; context: { dbName: db.name, obj: obj, group: group }"
                        />
                      }

                      @for (prog of programmablesForDb(db.name); track prog.kind + ':' + prog.name) {
                        <ng-container
                          *ngTemplateOutlet="progItemTpl; context: { dbName: db.name, prog: prog, group: group }"
                        />
                      }
                    }
                  </ng-template>
                </ul>
              </li>
            }
          </ul>

          <ng-template #objectItemTpl let-dbName="dbName" let-obj="obj" let-group="group">
            <li
              ngTreeItem
              [parent]="group"
              [value]="objectTreeKey(dbName, obj)"
              [label]="obj.name"
              [attr.data-tree-object]="objectTreeKey(dbName, obj)"
              [attr.data-tree-table]="obj.type === 'table' ? objectTreeKey(dbName, obj) : null"
              [class.bg-[var(--accent)]/15]="isTableMultiSelected(dbName, obj.name, obj.schema)"
              [class.font-semibold]="isTableMultiSelected(dbName, obj.name, obj.schema)"
              (click)="onObjectClick($event, dbName, obj)"
              (contextmenu)="onObjectContextMenu($event, dbName, obj)"
              class="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[var(--text-primary)] select-none hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] aria-selected:font-semibold"
            >
              <span class="flex min-w-0 items-center gap-1.5">
                @if (obj.type === 'view') {
                  <svg lucideEye [size]="13" class="shrink-0 text-purple-600 dark:text-purple-400"></svg>
                } @else if (obj.type === 'materialized_view') {
                  <svg lucideLayers [size]="13" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
                } @else {
                  <svg lucideTable [size]="13" class="shrink-0 text-emerald-600 dark:text-emerald-400"></svg>
                }
                <span class="truncate">{{ obj.name }}</span>
              </span>
              @if (obj.type === 'materialized_view') {
                <span class="shrink-0 rounded bg-cyan-500/15 px-1 text-[9px] font-bold uppercase text-cyan-700 dark:text-cyan-300">
                  MV
                </span>
              } @else if (obj.rows !== undefined && obj.type === 'table') {
                <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                  {{ obj.rows }}
                </span>
              }
            </li>
          </ng-template>

          <ng-template #progItemTpl let-dbName="dbName" let-prog="prog" let-group="group">
            <li
              ngTreeItem
              [parent]="group"
              [value]="dbName + '.' + (prog.schema ? prog.schema + '.' : '') + 'prog.' + prog.kind + '.' + prog.name"
              [label]="prog.name"
              (click)="openProgrammable(dbName, prog)"
              class="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] aria-selected:font-semibold"
            >
              <span class="flex min-w-0 items-center gap-1.5">
                <span class="inline-flex h-4 min-w-5 shrink-0 items-center justify-center rounded bg-amber-500/15 px-1 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                  {{ progBadge(prog.kind) }}
                </span>
                <span class="truncate">{{ prog.name }}</span>
              </span>
            </li>
          </ng-template>
        }
      </div>
    </div>

    <!-- Database Context Menu -->
    @if (dbContextMenu(); as dbMenu) {
      <div
        role="menu"
        aria-label="Database context menu"
        data-testid="db-context-menu"
        [style.left.px]="dbMenu.x"
        [style.top.px]="dbMenu.y"
        class="fixed z-50 max-h-[calc(100vh-16px)] w-56 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none"
      >
        <div class="flex items-center justify-between gap-2 px-3 py-1">
          <span class="truncate font-mono text-[11px] font-semibold">{{ dbMenu.database }}</span>
          @if (isSystemDb(dbMenu.database)) {
            <span class="shrink-0 rounded bg-[var(--bg-elevated)] px-1 text-[9px] font-semibold uppercase text-[var(--text-muted)]">sys</span>
          }
        </div>
        <div class="my-1 border-t border-[var(--border-subtle)]"></div>
        <button
          type="button"
          role="menuitem"
          (click)="openDatabaseOverviewFromMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideTable [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Tables &amp; Sizes</span>
        </button>
        <button
          type="button"
          role="menuitem"
          (click)="openSqlFromDbMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>New SQL Query</span>
        </button>

        <div class="my-1 border-t border-[var(--border-subtle)]"></div>
        @if (isThreeLevelHierarchy()) {
          <button
            type="button"
            role="menuitem"
            [disabled]="isReadOnly() || isSystemDb(dbMenu.database)"
            (click)="createSchemaFromDbMenu(dbMenu.database)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucidePlus [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Create Schema...</span>
          </button>
        } @else {
          <button
            type="button"
            role="menuitem"
            [disabled]="isReadOnly() || isSystemDb(dbMenu.database)"
            (click)="createTableFromDbMenu(dbMenu.database)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucidePlus [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Create Table...</span>
          </button>
        }
        <button
          type="button"
          role="menuitem"
          (click)="refreshDatabaseFromMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideRefreshCw [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Refresh Database</span>
        </button>

        <div class="my-1 border-t border-[var(--border-subtle)]"></div>
        <button
          type="button"
          role="menuitem"
          (click)="openTransferFromDbMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideArrowLeftRight [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Import / Export...</span>
        </button>
        @if (devApiEnabled()) {
          <button
            type="button"
            role="menuitem"
            data-testid="db-menu-rest-api"
            (click)="openDevApiFromDbMenu(dbMenu.database)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideGlobe [size]="13" class="shrink-0 text-teal-600 dark:text-teal-400"></svg>
            <span>Expose REST / GraphQL API...</span>
          </button>
        }
        <button
          type="button"
          role="menuitem"
          (click)="copyDatabaseName(dbMenu.database, false)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Copy Name</span>
        </button>
        <button
          type="button"
          role="menuitem"
          (click)="copyDatabaseName(dbMenu.database, true)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Copy Quoted Name</span>
        </button>

        <div class="my-1 border-t border-[var(--border-subtle)]"></div>
        <button
          type="button"
          role="menuitem"
          (click)="closeDatabaseFromMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
        >
          <svg lucideX [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
          <span>Close from Explorer</span>
        </button>
        <button
          type="button"
          role="menuitem"
          [disabled]="isReadOnly() || isSystemDb(dbMenu.database)"
          (click)="dropDatabaseFromMenu(dbMenu.database)"
          class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:text-[var(--text-primary)] disabled:opacity-40 dark:text-red-400"
        >
          <svg lucideTrash2 [size]="13" class="shrink-0"></svg>
          <span>Drop Database...</span>
        </button>
      </div>
    }

    <!-- Table Context Menu -->
    @if (contextMenu(); as menu) {
      <div
        role="menu"
        aria-label="Table context menu"
        data-testid="explorer-context-menu"
        [style.left.px]="menu.x"
        [style.top.px]="menu.y"
        class="fixed z-50 max-h-[calc(100vh-16px)] w-56 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none"
      >
        @if (menu.tables.length === 1) {
          <button
            type="button"
            role="menuitem"
            (click)="openFromMenu(menu.database, menu.tables[0], 'data', menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTable [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Browse Data</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="openFromMenu(menu.database, menu.tables[0], 'structure', menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideColumns3 [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>View Structure</span>
          </button>
          @if (menu.objectType === 'materialized_view') {
            <button
              type="button"
              role="menuitem"
              (click)="openMaterializedViewDDL(menu.database, menu.tables[0], menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideFileCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>View Definition</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly() || isSystemDb(menu.database)"
              (click)="refreshMatView(menu.database, menu.tables[0], menu.schema, false)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <svg lucideRefreshCw [size]="13" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
              <span>Refresh Materialized View</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly() || isSystemDb(menu.database)"
              (click)="refreshMatView(menu.database, menu.tables[0], menu.schema, true)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <svg lucideRefreshCw [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>Refresh Concurrently</span>
            </button>
          } @else {
            <button
              type="button"
              role="menuitem"
              (click)="openFromMenu(menu.database, menu.tables[0], 'operations', menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideSettings2 [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span>Table Operations</span>
            </button>
          }

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <div class="px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Saved Filters
          </div>
          <button
            type="button"
            role="menuitem"
            data-testid="menu-save-table-filter"
            [disabled]="!hasLiveFilterForTable(menu.database, menu.tables[0], menu.schema)"
            [title]="hasLiveFilterForTable(menu.database, menu.tables[0], menu.schema) ? 'Save the current filter, SELECT, WHERE, and view settings for this table' : 'Open this table first to save its current filter'"
            (click)="openSaveFilterFromMenu(menu.database, menu.tables[0], menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
          >
            <svg lucideBookmarkPlus [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Save Current Filter...</span>
          </button>
          @for (sf of savedFiltersForTable(menu.database, menu.tables[0], menu.schema); track sf.id) {
            <button
              type="button"
              role="menuitem"
              data-testid="menu-open-saved-filter"
              (click)="openTableWithSavedFilter(menu.database, menu.tables[0], sf.id, menu.schema)"
              class="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideBookmark [size]="13" class="mt-0.5 shrink-0 text-[var(--accent)]"></svg>
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ sf.name }}</span>
                <span class="block truncate text-[10px] text-[var(--text-muted)]">{{ summarizeSavedFilter(sf) }}</span>
              </span>
            </button>
          }

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <div class="px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            SQL Snippets
          </div>
          <button
            type="button"
            role="menuitem"
            (click)="generateSnippet('select', menu.database, menu.tables[0], menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="font-mono text-[11px]">SELECT &lt;cols&gt; FROM ...</span>
          </button>
          @if (menu.objectType === 'table') {
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('insert', menu.database, menu.tables[0], menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">INSERT INTO ...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('update', menu.database, menu.tables[0], menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">UPDATE ... SET ...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('delete', menu.database, menu.tables[0], menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">DELETE FROM ...</span>
            </button>
          }
          <button
            type="button"
            role="menuitem"
            (click)="generateSnippet('count', menu.database, menu.tables[0], menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="font-mono text-[11px]">SELECT COUNT(*)</span>
          </button>
          @if (capabilities()?.supportsShowDDL) {
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('ddl', menu.database, menu.tables[0], menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideFileCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">{{ capabilities()?.ddlViewLabel || 'SHOW CREATE TABLE' }}</span>
            </button>
          }

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <button
            type="button"
            role="menuitem"
            (click)="copyIdentifier(menu.database, menu.tables[0], false, menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Copy Name</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="copyIdentifier(menu.database, menu.tables[0], true, menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Copy Qualified Name</span>
          </button>
        } @else {
          <div class="px-3 py-1 text-[11px] font-semibold text-[var(--text-muted)]">
            {{ menu.tables.length }} tables selected
          </div>
        }

        @if (menu.objectType === 'table') {
          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <button
            type="button"
            role="menuitem"
            (click)="exportFromMenu(menu.database, menu.tables, menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideDownload [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>{{ menu.tables.length > 1 ? 'Export ' + menu.tables.length + ' Tables...' : 'Export Table...' }}</span>
          </button>

          @if (maintenanceActions().length > 0) {
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
            <div class="px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Maintenance
            </div>
            @for (act of maintenanceActions(); track act.id) {
              <button
                type="button"
                role="menuitem"
                [disabled]="!act.readOnly && (isReadOnly() || isSystemDb(menu.database))"
                (click)="runBatchFromMenu(menu.database, menu.tables, act.id, menu.schema)"
                class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
              >
                <svg lucideWrench [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                <span>{{ act.label }}</span>
              </button>
            }
          }

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          @if (capabilities()?.tableOps?.supportsTruncate !== false) {
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly() || isSystemDb(menu.database)"
              (click)="runBatchFromMenu(menu.database, menu.tables, 'truncate', menu.schema)"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-amber-700 hover:bg-amber-500/10 disabled:text-[var(--text-primary)] disabled:opacity-40 dark:text-amber-300"
            >
              <svg lucideEraser [size]="13" class="shrink-0"></svg>
              <span>{{ menu.tables.length > 1 ? 'Truncate ' + menu.tables.length + ' Tables...' : 'Truncate Table...' }}</span>
            </button>
          }
          <button
            type="button"
            role="menuitem"
            [disabled]="isReadOnly() || isSystemDb(menu.database)"
            (click)="runBatchFromMenu(menu.database, menu.tables, 'drop', menu.schema)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:text-[var(--text-primary)] disabled:opacity-40 dark:text-red-400"
          >
            <svg lucideTrash2 [size]="13" class="shrink-0"></svg>
            <span>{{ menu.tables.length > 1 ? 'Drop ' + menu.tables.length + ' Tables...' : 'Drop Table...' }}</span>
          </button>
        }
      </div>
    }

    <app-table-batch-dialog #batchDialog />

    <dialog
      #createSchemaDialog
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-[var(--shadow-popover)] backdrop:bg-black/50"
    >
      <form (ngSubmit)="confirmCreateSchema()" class="space-y-4 p-5">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold">
            Create Schema in <span class="font-mono text-[var(--accent)]">{{ createSchemaDb() }}</span>
          </h3>
          <button
            type="button"
            (click)="closeCreateSchemaDialog()"
            aria-label="Close create schema dialog"
            class="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        </div>

        <label class="block space-y-1 text-xs">
          <span class="font-medium text-[var(--text-muted)]">Schema Name</span>
          <input
            [(ngModel)]="newSchemaName"
            name="newSchemaName"
            required
            placeholder="analytics"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          />
        </label>

        <label class="block space-y-1 text-xs">
          <span class="font-medium text-[var(--text-muted)]">Owner (optional)</span>
          <input
            [(ngModel)]="newSchemaOwner"
            name="newSchemaOwner"
            placeholder="Leave empty for current role"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          />
        </label>

        @if (schemaDialogError()) {
          <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
            {{ schemaDialogError() }}
          </div>
        }

        @if (schemaDialogPreviewSql()) {
          <div class="space-y-1">
            <div class="text-[11px] font-medium text-[var(--text-muted)]">SQL Preview</div>
            <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ schemaDialogPreviewSql() }}</pre>
          </div>
        }

        <div class="flex justify-end gap-2 pt-1">
          <button
            type="button"
            (click)="previewCreateSchema()"
            [disabled]="schemaDialogBusy() || !newSchemaName.trim()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium hover:opacity-85 disabled:opacity-50"
          >
            Preview SQL
          </button>
          <button
            type="button"
            (click)="closeCreateSchemaDialog()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            [disabled]="schemaDialogBusy() || !newSchemaName.trim()"
            class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
          >
            {{ schemaDialogBusy() ? 'Creating...' : 'Create Schema' }}
          </button>
        </div>
      </form>
    </dialog>

    <dialog
      #dropSchemaDialog
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-[var(--shadow-popover)] backdrop:bg-black/50"
    >
      <div class="space-y-4 p-5">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-semibold text-red-600 dark:text-red-400">Drop Schema</h3>
          <button
            type="button"
            (click)="closeDropSchemaDialog()"
            aria-label="Close drop schema dialog"
            class="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        </div>

        <p class="text-xs leading-relaxed text-[var(--text-muted)]">
          Drop schema
          <strong class="font-mono text-[var(--text-primary)]">{{ dropSchemaTarget()?.database }}.{{ dropSchemaTarget()?.schema }}</strong>?
        </p>

        <label class="flex cursor-pointer items-center gap-2 text-xs select-none">
          <input
            type="checkbox"
            name="dropSchemaCascade"
            [ngModel]="dropSchemaCascade()"
            (ngModelChange)="onDropSchemaCascadeChange(!!$event)"
            class="rounded border-[var(--border-strong)]"
          />
          <span>Drop contained objects (<span class="font-mono">CASCADE</span>)</span>
        </label>

        @if (schemaDialogError()) {
          <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
            {{ schemaDialogError() }}
          </div>
        }

        @if (schemaDialogPreviewSql()) {
          <div class="space-y-1">
            <div class="text-[11px] font-medium text-[var(--text-muted)]">SQL Preview</div>
            <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ schemaDialogPreviewSql() }}</pre>
          </div>
        }

        <div class="flex justify-end gap-2 pt-1">
          <button
            type="button"
            (click)="closeDropSchemaDialog()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            (click)="confirmDropSchema()"
            [disabled]="schemaDialogBusy()"
            class="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {{ schemaDialogBusy() ? 'Dropping...' : 'Drop Schema' }}
          </button>
        </div>
      </div>
    </dialog>

    <dialog
      #saveFilterDialog
      data-testid="save-filter-dialog"
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-[var(--shadow-popover)] backdrop:bg-black/50"
    >
      <form (ngSubmit)="confirmSaveTableFilter()" class="space-y-4 p-5">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold">
            Save Filter for
            <span class="font-mono text-[var(--accent)]">{{ saveFilterTarget()?.database }}.{{ saveFilterTarget()?.table }}</span>
          </h3>
          <button
            type="button"
            (click)="closeSaveFilterDialog()"
            aria-label="Close save filter dialog"
            class="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        </div>

        @if (saveFilterTarget(); as target) {
          <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
            <span class="font-medium text-[var(--text-primary)]">Captures:</span>
            {{ summarizeFilterStateValue(target.state) }}
          </div>
        }

        <label class="block space-y-1 text-xs">
          <span class="font-medium text-[var(--text-muted)]">Filter Name</span>
          <input
            #saveFilterDialogNameInput
            data-testid="save-filter-dialog-name"
            [value]="saveFilterName()"
            (input)="saveFilterName.set($any($event.target).value)"
            name="saveFilterDialogName"
            type="text"
            required
            placeholder="e.g. Active paid orders"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs"
          />
        </label>

        <div class="flex justify-end gap-2 pt-1">
          <button
            type="button"
            (click)="closeSaveFilterDialog()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="save-filter-dialog-confirm"
            [disabled]="!saveFilterName().trim()"
            class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
          >
            Save Filter
          </button>
        </div>
      </form>
    </dialog>
  `,
})
export class SchemaExplorerComponent {
  readonly schemaStore = inject(SchemaStoreService);
  private readonly configService = inject(ConfigService, { optional: true });
  private readonly api = inject(DbApiService);
  private readonly savedTableFilters = inject(SavedTableFilterService);
  private readonly workspace = inject(WorkspaceService);
  readonly devApiEnabled = computed(() => !!this.configService?.config()?.devApiEnabled);
  readonly auth = inject(AuthService);
  private readonly connectionStore = inject(ConnectionStoreService, { optional: true });
  private readonly clipboard = inject(Clipboard);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  private readonly batchDialogRef = viewChild<TableBatchDialogComponent>('batchDialog');
  private readonly createSchemaDialogRef = viewChild<ElementRef<HTMLDialogElement>>('createSchemaDialog');
  private readonly dropSchemaDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropSchemaDialog');
  private readonly saveFilterDialogRef = viewChild<ElementRef<HTMLDialogElement>>('saveFilterDialog');
  private readonly saveFilterDialogNameInputRef =
    viewChild<ElementRef<HTMLInputElement>>('saveFilterDialogNameInput');

  readonly saveFilterTarget = signal<{
    database: string;
    schema?: string;
    table: string;
    state: SavedTableFilterState;
  } | null>(null);
  readonly saveFilterName = signal('');

  readonly filterText = signal('');
  readonly showSystemSchemas = signal(false);
  readonly expandedDbs = signal<Record<string, boolean>>({});
  readonly expandedSchemas = signal<Record<string, boolean>>({});
  readonly selectedValues = signal<string[]>([]);
  readonly selectedTableKeys = signal<{ database: string; schema?: string; tables: string[] } | null>(null);
  private lastAnchorTable: { database: string; schema?: string; table: string } | null = null;
  readonly contextMenu = signal<ExplorerContextMenuState | null>(null);
  readonly dbContextMenu = signal<DatabaseContextMenuState | null>(null);
  readonly actionNotice = signal<{ kind: 'success' | 'error'; message: string } | null>(null);

  readonly createSchemaDb = signal('');
  newSchemaName = '';
  newSchemaOwner = '';
  readonly dropSchemaTarget = signal<{ database: string; schema: string } | null>(null);
  readonly dropSchemaCascade = signal(false);
  readonly schemaDialogPreviewSql = signal('');
  readonly schemaDialogError = signal('');
  readonly schemaDialogBusy = signal(false);

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly capabilities = computed(() => this.auth.session()?.capabilities);
  readonly isThreeLevelHierarchy = computed(
    () => this.capabilities()?.hierarchy === 'db-schema-table'
  );
  readonly systemDatabaseSet = computed(() => {
    const list = this.capabilities()?.systemDatabases;
    if (list && list.length > 0) {
      return new Set(list.map((s) => s.toLowerCase()));
    }
    return FALLBACK_SYSTEM_DATABASES;
  });
  readonly maintenanceActions = computed(
    () => this.capabilities()?.maintenanceActions ?? []
  );
  readonly multiSelection = computed(() => {
    const sel = this.selectedTableKeys();
    return sel && sel.tables.length > 1 ? sel : null;
  });

  readonly openedDatabaseItems = computed<DatabaseInfo[]>(() => {
    const allByName = new Map(
      this.schemaStore.databases().map((db) => [db.name, db] as const)
    );
    return this.schemaStore
      .openedDatabases()
      .map((name) => allByName.get(name) ?? { name });
  });

  readonly filteredOpenedDatabases = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const dbs = this.openedDatabaseItems();
    if (!q) {
      return dbs;
    }
    const objectsMap = this.schemaStore.objectsByDb();
    const progsMap = this.schemaStore.programmablesByDb();
    const includeSysSchemas = this.showSystemSchemas();
    return dbs.filter((db) => {
      if (db.name.toLowerCase().includes(q)) {
        return true;
      }
      const schemas = objectsMap[db.name]?.schemas ?? [];
      const hiddenSysSchemas = includeSysSchemas
        ? null
        : new Set(schemas.filter((s) => s.isSystem).map((s) => s.name));
      if (
        schemas.some(
          (s) => (includeSysSchemas || !s.isSystem) && s.name.toLowerCase().includes(q)
        )
      ) {
        return true;
      }
      const objs = objectsMap[db.name]?.objects ?? [];
      if (
        objs.some(
          (o) =>
            (!hiddenSysSchemas || !o.schema || !hiddenSysSchemas.has(o.schema)) &&
            o.name.toLowerCase().includes(q)
        )
      ) {
        return true;
      }
      const p = progsMap[db.name];
      if (p) {
        const allProgs = [...p.triggers, ...p.routines, ...p.events];
        return allProgs.some(
          (item) =>
            (!hiddenSysSchemas || !item.schema || !hiddenSysSchemas.has(item.schema)) &&
            item.name.toLowerCase().includes(q)
        );
      }
      return false;
    });
  });

  constructor() {
    effect(() => {
      const opened = this.schemaStore.openedDatabases();
      untracked(() => {
        this.expandedDbs.update((curr) => {
          let changed = false;
          const next = { ...curr };
          for (const name of opened) {
            if (next[name] === undefined) {
              next[name] = true;
              changed = true;
            }
          }
          return changed ? next : curr;
        });

        const sel = this.selectedTableKeys();
        if (sel && !opened.includes(sel.database)) {
          this.selectedTableKeys.set(null);
          this.lastAnchorTable = null;
        }
      });
    });

    effect(() => {
      const objsByDb = this.schemaStore.objectsByDb();
      untracked(() => {
        this.expandedSchemas.update((curr) => {
          let changed = false;
          const next = { ...curr };
          for (const [dbName, entry] of Object.entries(objsByDb)) {
            const schemas = entry.schemas ?? [];
            if (schemas.length === 0) {
              continue;
            }
            const hasAnyExpanded = schemas.some(
              (s) => next[this.schemaExpandKey(dbName, s.name)] !== undefined
            );
            if (!hasAnyExpanded) {
              const preferred =
                schemas.find((s) => s.name === 'public') ??
                schemas.find((s) => !s.isSystem) ??
                schemas[0];
              if (preferred) {
                next[this.schemaExpandKey(dbName, preferred.name)] = true;
                changed = true;
              }
            }
          }
          return changed ? next : curr;
        });

        const sel = this.selectedTableKeys();
        if (!sel) {
          return;
        }
        const entry = objsByDb[sel.database];
        if (!entry) {
          return;
        }
        const validTables = new Set(
          entry.objects
            .filter((o) => o.type === 'table' && (o.schema ?? '') === (sel.schema ?? ''))
            .map((o) => o.name)
        );
        const filtered = sel.tables.filter((t) => validTables.has(t));
        if (filtered.length !== sel.tables.length) {
          this.selectedTableKeys.set(
            filtered.length > 0
              ? { database: sel.database, schema: sel.schema, tables: filtered }
              : null
          );
        }
      });
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as Element | null;
    if (this.contextMenu()) {
      const menuEl = this.hostEl.nativeElement.querySelector('[data-testid="explorer-context-menu"]');
      if (!target || !menuEl || !menuEl.contains(target)) {
        this.contextMenu.set(null);
      }
    }
    if (this.dbContextMenu()) {
      const dbMenuEl = this.hostEl.nativeElement.querySelector('[data-testid="db-context-menu"]');
      if (!target || !dbMenuEl || !dbMenuEl.contains(target)) {
        this.dbContextMenu.set(null);
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.contextMenu() || this.dbContextMenu()) {
      this.contextMenu.set(null);
      this.dbContextMenu.set(null);
      return;
    }
    if (this.selectedTableKeys()) {
      this.clearMultiSelection();
    }
  }

  @HostListener('window:blur')
  onWindowBlur(): void {
    this.contextMenu.set(null);
    this.dbContextMenu.set(null);
  }

  isSystemDb(name: string): boolean {
    return this.systemDatabaseSet().has(name.toLowerCase());
  }

  objectTreeKey(dbName: string, obj: ObjectSummary): string {
    return obj.schema ? `${dbName}.${obj.schema}.${obj.name}` : `${dbName}.${obj.name}`;
  }

  schemaExpandKey(dbName: string, schemaName: string): string {
    return `${dbName}\u0000${schemaName}`;
  }

  isSchemaExpanded(dbName: string, schemaName: string): boolean {
    if (this.filterText().trim()) {
      return true;
    }
    return !!this.expandedSchemas()[this.schemaExpandKey(dbName, schemaName)];
  }

  toggleSchema(dbName: string, schemaName: string): void {
    const key = this.schemaExpandKey(dbName, schemaName);
    this.expandedSchemas.update((m) => ({ ...m, [key]: !this.isSchemaExpanded(dbName, schemaName) }));
  }

  onSchemaExpanded(dbName: string, schemaName: string, expanded: boolean): void {
    const key = this.schemaExpandKey(dbName, schemaName);
    this.expandedSchemas.update((m) => ({ ...m, [key]: expanded }));
  }

  schemasForDb(dbName: string): SchemaInfo[] {
    const entry = this.schemaStore.objectsByDb()[dbName];
    let schemas: SchemaInfo[] = entry?.schemas ? [...entry.schemas] : [];
    if (schemas.length === 0) {
      const seen = new Set<string>();
      for (const obj of entry?.objects ?? []) {
        const s = obj.schema || 'public';
        if (!seen.has(s)) {
          seen.add(s);
          schemas.push({ name: s });
        }
      }
    }

    if (!this.showSystemSchemas()) {
      schemas = schemas.filter((s) => !s.isSystem);
    }

    const q = this.filterText().trim().toLowerCase();
    if (!q || dbName.toLowerCase().includes(q)) {
      return schemas;
    }
    return schemas.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        this.schemaObjectsFor(dbName, s.name).length > 0 ||
        this.schemaProgrammablesFor(dbName, s.name).length > 0
    );
  }

  schemaObjectsFor(dbName: string, schemaName: string): ObjectSummary[] {
    const objs = (this.schemaStore.objectsByDb()[dbName]?.objects ?? []).filter(
      (o) => (o.schema || 'public') === schemaName
    );
    const q = this.filterText().trim().toLowerCase();
    if (!q || dbName.toLowerCase().includes(q) || schemaName.toLowerCase().includes(q)) {
      return objs;
    }
    return objs.filter((o) => o.name.toLowerCase().includes(q));
  }

  schemaProgrammablesFor(dbName: string, schemaName: string): ProgrammableSummary[] {
    const p = this.schemaStore.programmablesByDb()[dbName];
    if (!p) {
      return [];
    }
    const all = [...p.triggers, ...p.routines, ...p.events].filter(
      (item) => (item.schema || 'public') === schemaName
    );
    const q = this.filterText().trim().toLowerCase();
    if (!q || dbName.toLowerCase().includes(q) || schemaName.toLowerCase().includes(q)) {
      return all;
    }
    return all.filter((item) => item.name.toLowerCase().includes(q));
  }

  isExpanded(dbName: string): boolean {
    return !!this.expandedDbs()[dbName];
  }

  toggleDatabase(dbName: string): void {
    const next = !this.isExpanded(dbName);
    this.onDbExpanded(dbName, next);
  }

  onDbExpanded(dbName: string, expanded: boolean): void {
    this.expandedDbs.update((m) => ({ ...m, [dbName]: expanded }));
    if (expanded) {
      this.schemaStore.setActiveDatabase(dbName);
      void this.schemaStore.loadObjects(dbName);
      void this.schemaStore.loadProgrammables(dbName);
    }
  }

  objectsForDb(dbName: string): ObjectSummary[] {
    const objs = this.schemaStore.objectsByDb()[dbName]?.objects ?? [];
    const q = this.filterText().trim().toLowerCase();
    if (!q || dbName.toLowerCase().includes(q)) {
      return objs;
    }
    return objs.filter((o) => o.name.toLowerCase().includes(q));
  }

  programmablesForDb(dbName: string): ProgrammableSummary[] {
    const p = this.schemaStore.programmablesByDb()[dbName];
    if (!p) {
      return [];
    }
    const all = [...p.triggers, ...p.routines, ...p.events];
    const q = this.filterText().trim().toLowerCase();
    if (!q || dbName.toLowerCase().includes(q)) {
      return all;
    }
    return all.filter((item) => item.name.toLowerCase().includes(q));
  }

  progBadge(kind: string): string {
    switch (kind) {
      case 'trigger':
        return 'TR';
      case 'procedure':
        return 'SP';
      case 'function':
        return 'FN';
      case 'event':
        return 'EV';
      default:
        return 'VW';
    }
  }

  isTableMultiSelected(dbName: string, tableName: string, schema?: string): boolean {
    const sel = this.selectedTableKeys();
    return (
      !!sel &&
      sel.database === dbName &&
      (sel.schema ?? '') === (schema ?? '') &&
      sel.tables.includes(tableName)
    );
  }

  clearMultiSelection(): void {
    this.selectedTableKeys.set(null);
    this.lastAnchorTable = null;
  }

  onObjectClick(event: MouseEvent, dbName: string, obj: ObjectSummary): void {
    if (obj.type !== 'table') {
      this.clearMultiSelection();
      this.openObject(dbName, obj);
      return;
    }

    const objSchema = obj.schema;
    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      this.selectedTableKeys.update((curr) => {
        if (!curr || curr.database !== dbName || (curr.schema ?? '') !== (objSchema ?? '')) {
          return { database: dbName, schema: objSchema, tables: [obj.name] };
        }
        const exists = curr.tables.includes(obj.name);
        const nextTables = exists
          ? curr.tables.filter((t) => t !== obj.name)
          : [...curr.tables, obj.name];
        return nextTables.length > 0
          ? { database: dbName, schema: objSchema, tables: nextTables }
          : null;
      });
      this.lastAnchorTable = { database: dbName, schema: objSchema, table: obj.name };
      this.schemaStore.setActiveDatabase(dbName);
      return;
    }

    if (
      event.shiftKey &&
      this.lastAnchorTable?.database === dbName &&
      (this.lastAnchorTable.schema ?? '') === (objSchema ?? '')
    ) {
      event.preventDefault();
      event.stopPropagation();
      const sourceObjs =
        this.isThreeLevelHierarchy() && objSchema
          ? this.schemaObjectsFor(dbName, objSchema)
          : this.objectsForDb(dbName);
      const visibleTables = sourceObjs
        .filter((o) => o.type === 'table')
        .map((o) => o.name);
      const startIdx = visibleTables.indexOf(this.lastAnchorTable.table);
      const endIdx = visibleTables.indexOf(obj.name);
      if (startIdx !== -1 && endIdx !== -1) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        this.selectedTableKeys.set({
          database: dbName,
          schema: objSchema,
          tables: visibleTables.slice(lo, hi + 1),
        });
        this.schemaStore.setActiveDatabase(dbName);
        return;
      }
    }

    this.selectedTableKeys.set({ database: dbName, schema: objSchema, tables: [obj.name] });
    this.lastAnchorTable = { database: dbName, schema: objSchema, table: obj.name };
    this.openObject(dbName, obj);
  }

  onObjectContextMenu(event: MouseEvent, dbName: string, obj: ObjectSummary): void {
    event.preventDefault();
    event.stopPropagation();
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);

    let tables = [obj.name];
    if (obj.type === 'table') {
      const sel = this.selectedTableKeys();
      if (
        sel &&
        sel.database === dbName &&
        (sel.schema ?? '') === (obj.schema ?? '') &&
        sel.tables.includes(obj.name) &&
        sel.tables.length > 1
      ) {
        tables = [...sel.tables];
      } else {
        this.selectedTableKeys.set({ database: dbName, schema: obj.schema, tables: [obj.name] });
        this.lastAnchorTable = { database: dbName, schema: obj.schema, table: obj.name };
      }
    } else {
      this.clearMultiSelection();
    }

    const maxX = Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 236);
    const maxY = Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 768) - 420);
    const x = Math.max(8, Math.min(event.clientX, maxX));
    const y = Math.max(8, Math.min(event.clientY, maxY));

    const objectType =
      obj.type === 'materialized_view'
        ? 'materialized_view'
        : obj.type === 'view'
          ? 'view'
          : 'table';

    this.contextMenu.set({
      database: dbName,
      schema: obj.schema,
      objectType,
      tables,
      x,
      y,
    });
  }

  openFromMenu(
    dbName: string,
    table: string,
    subView: 'data' | 'structure' | 'operations',
    schema?: string
  ): void {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTableTab(dbName, table, subView, schema);
  }

  openMaterializedViewDDL(dbName: string, name: string, schema?: string): void {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openProgrammableTab(dbName, 'materialized_view', name, schema);
  }

  async refreshMatView(
    dbName: string,
    name: string,
    schema: string | undefined,
    concurrently: boolean
  ): Promise<void> {
    this.contextMenu.set(null);
    this.actionNotice.set(null);
    try {
      const res = await this.api.refreshMaterializedView(dbName, name, { schema, concurrently });
      await this.schemaStore.refreshDatabase(dbName);
      this.actionNotice.set({
        kind: 'success',
        message: res.sql || `Refreshed materialized view "${name}"`,
      });
    } catch (err: unknown) {
      const msg = extractApiError(err, 'Refresh materialized view failed');
      this.actionNotice.set({ kind: 'error', message: msg });
    }
  }

  async generateSnippet(
    kind: 'select' | 'insert' | 'update' | 'delete' | 'count' | 'ddl',
    dbName: string,
    table: string,
    schema?: string
  ): Promise<void> {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    const caps = this.capabilities();

    if (kind === 'count') {
      this.workspace.addSqlTab(dbName, buildCountSnippet(dbName, table, caps, schema), schema);
      return;
    }

    if (kind === 'ddl') {
      try {
        const ddl = schema
          ? await this.api.showCreateTable(dbName, table, schema)
          : await this.api.showCreateTable(dbName, table);
        this.workspace.addSqlTab(dbName, `${ddl};\n`, schema);
      } catch {
        this.workspace.addSqlTab(
          dbName,
          `SHOW CREATE TABLE ${qualifyTableName(dbName, table, caps, schema)};\n`,
          schema
        );
      }
      return;
    }

    const colKey = schema ? `${schema}.${table}` : table;
    let schemaOrCols: TableSchema | string[] | undefined =
      this.schemaStore.objectsByDb()[dbName]?.columns[colKey] ??
      this.schemaStore.objectsByDb()[dbName]?.columns[table];
    try {
      schemaOrCols = schema
        ? await this.api.getTableSchema(dbName, table, schema)
        : await this.api.getTableSchema(dbName, table);
    } catch {
      // Fall back cleanly to cached column names when offline or limited permissions.
    }

    let sql: string;
    switch (kind) {
      case 'select':
        sql = buildSelectSnippet(dbName, table, schemaOrCols, caps, schema);
        break;
      case 'insert':
        sql = buildInsertSnippet(dbName, table, schemaOrCols, caps, schema);
        break;
      case 'update':
        sql = buildUpdateSnippet(dbName, table, schemaOrCols, caps, schema);
        break;
      case 'delete':
        sql = buildDeleteSnippet(dbName, table, schemaOrCols, caps, schema);
        break;
    }
    this.workspace.addSqlTab(dbName, sql, schema);
  }

  copyIdentifier(dbName: string, table: string, qualified: boolean, schema?: string): void {
    this.contextMenu.set(null);
    const caps = this.capabilities();
    const text = qualified
      ? qualifyTableName(dbName, table, caps, schema)
      : quoteIdent(table, caps?.identifierQuote || '`');
    this.clipboard.copy(text);
  }

  exportTables(dbName: string, tables: string[], schema?: string): void {
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openTransferTab(dbName, tables[0], tables, schema);
  }

  exportFromMenu(dbName: string, tables: string[], schema?: string): void {
    this.contextMenu.set(null);
    this.exportTables(dbName, tables, schema);
  }

  openBatchAction(dbName: string, tables: string[], action: string, schema?: string): void {
    this.batchDialogRef()?.open(dbName, tables, action, schema);
  }

  runBatchFromMenu(dbName: string, tables: string[], action: string, schema?: string): void {
    this.contextMenu.set(null);
    this.openBatchAction(dbName, tables, action, schema);
  }

  openObject(dbName: string, obj: ObjectSummary): void {
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTableTab(dbName, obj.name, 'data', obj.schema);
  }

  savedFiltersForTable(dbName: string, table: string, schema?: string): SavedTableFilter[] {
    return this.savedTableFilters.forTable(dbName, table, schema);
  }

  hasLiveFilterForTable(dbName: string, table: string, schema?: string): boolean {
    return this.savedTableFilters.getLiveState(dbName, table, schema) !== undefined;
  }

  summarizeSavedFilter(filter: SavedTableFilter): string {
    return summarizeFilterState(filter);
  }

  summarizeFilterStateValue(state: SavedTableFilterState): string {
    return summarizeFilterState(state);
  }

  openSaveFilterFromMenu(dbName: string, table: string, schema?: string): void {
    this.contextMenu.set(null);
    const live = this.savedTableFilters.getLiveState(dbName, table, schema);
    if (!live) {
      return;
    }
    this.saveFilterTarget.set({ database: dbName, schema, table, state: live });
    this.saveFilterName.set(
      this.savedTableFilters.suggestName(dbName, table, live, schema)
    );
    this.saveFilterDialogRef()?.nativeElement.showModal?.();
    setTimeout(() => {
      const el = this.saveFilterDialogNameInputRef()?.nativeElement;
      el?.focus();
      el?.select();
    }, 0);
  }

  closeSaveFilterDialog(): void {
    this.saveFilterDialogRef()?.nativeElement.close?.();
    this.saveFilterTarget.set(null);
  }

  confirmSaveTableFilter(): void {
    const target = this.saveFilterTarget();
    const name = this.saveFilterName().trim();
    if (!target || !name) {
      return;
    }
    this.savedTableFilters.save({
      name,
      database: target.database,
      schema: target.schema,
      table: target.table,
      state: target.state,
    });
    this.closeSaveFilterDialog();
    this.actionNotice.set({
      kind: 'success',
      message: `Saved filter "${name}" for ${target.database}.${target.table}.`,
    });
  }

  openTableWithSavedFilter(
    dbName: string,
    table: string,
    savedFilterId: string,
    schema?: string
  ): void {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTableWithFilter(dbName, table, savedFilterId, schema);
  }

  openProgrammable(dbName: string, prog: ProgrammableSummary): void {
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openProgrammableTab(
      dbName,
      prog.kind as ProgrammableKind,
      prog.name,
      prog.schema,
      prog.table
    );
  }

  openDatabaseOverview(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openDatabaseTab(dbName);
  }

  openCreateTable(event: MouseEvent, dbName: string, schema?: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openCreateTableTab(dbName, schema);
  }

  openSqlForDb(event: MouseEvent, dbName: string, schema?: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.addSqlTab(dbName, undefined, schema);
  }

  openCreateSchema(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.createSchemaDb.set(dbName);
    this.newSchemaName = '';
    this.newSchemaOwner = '';
    this.schemaDialogError.set('');
    this.schemaDialogPreviewSql.set('');
    this.createSchemaDialogRef()?.nativeElement.showModal?.();
  }

  closeCreateSchemaDialog(): void {
    this.createSchemaDialogRef()?.nativeElement.close?.();
  }

  async previewCreateSchema(): Promise<void> {
    const dbName = this.createSchemaDb();
    const name = this.newSchemaName.trim();
    if (!dbName || !name) return;
    this.schemaDialogBusy.set(true);
    this.schemaDialogError.set('');
    try {
      const res = await this.api.createSchema(dbName, {
        database: dbName,
        name,
        owner: this.newSchemaOwner.trim() || undefined,
        preview: true,
      });
      this.schemaDialogPreviewSql.set(res.sql);
    } catch (err: unknown) {
      this.schemaDialogError.set(extractApiError(err, 'Preview failed'));
    } finally {
      this.schemaDialogBusy.set(false);
    }
  }

  async confirmCreateSchema(): Promise<void> {
    const dbName = this.createSchemaDb();
    const name = this.newSchemaName.trim();
    if (!dbName || !name) return;
    this.schemaDialogBusy.set(true);
    this.schemaDialogError.set('');
    try {
      await this.api.createSchema(dbName, {
        database: dbName,
        name,
        owner: this.newSchemaOwner.trim() || undefined,
      });
      this.closeCreateSchemaDialog();
      this.expandedSchemas.update((m) => ({
        ...m,
        [this.schemaExpandKey(dbName, name)]: true,
      }));
      await this.schemaStore.refreshDatabase(dbName);
    } catch (err: unknown) {
      this.schemaDialogError.set(extractApiError(err, 'Failed to create schema'));
    } finally {
      this.schemaDialogBusy.set(false);
    }
  }

  openDropSchema(event: MouseEvent, dbName: string, schemaName: string): void {
    event.stopPropagation();
    this.dropSchemaTarget.set({ database: dbName, schema: schemaName });
    this.dropSchemaCascade.set(false);
    this.schemaDialogError.set('');
    this.schemaDialogPreviewSql.set('');
    this.dropSchemaDialogRef()?.nativeElement.showModal?.();
    void this.previewDropSchema();
  }

  closeDropSchemaDialog(): void {
    this.dropSchemaDialogRef()?.nativeElement.close?.();
  }

  onDropSchemaCascadeChange(cascade: boolean): void {
    this.dropSchemaCascade.set(cascade);
    void this.previewDropSchema();
  }

  private async previewDropSchema(): Promise<void> {
    const target = this.dropSchemaTarget();
    if (!target) return;
    this.schemaDialogError.set('');
    try {
      const res = await this.api.dropSchema(
        target.database,
        target.schema,
        this.dropSchemaCascade(),
        true
      );
      this.schemaDialogPreviewSql.set(res.sql);
    } catch (err: unknown) {
      this.schemaDialogError.set(extractApiError(err, 'Preview failed'));
    }
  }

  async confirmDropSchema(): Promise<void> {
    const target = this.dropSchemaTarget();
    if (!target) return;
    this.schemaDialogBusy.set(true);
    this.schemaDialogError.set('');
    try {
      await this.api.dropSchema(
        target.database,
        target.schema,
        this.dropSchemaCascade(),
        false
      );
      this.workspace.closeTabsForSchema(target.database, target.schema);
      this.closeDropSchemaDialog();
      await this.schemaStore.refreshDatabase(target.database);
    } catch (err: unknown) {
      this.schemaDialogError.set(extractApiError(err, 'Failed to drop schema'));
    } finally {
      this.schemaDialogBusy.set(false);
    }
  }

  closeOpenedDb(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.closeDatabase(dbName);
  }

  onDatabaseContextMenu(event: MouseEvent, dbName: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);

    const maxX = Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 236);
    const maxY = Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 768) - 360);
    const x = Math.max(8, Math.min(event.clientX, maxX));
    const y = Math.max(8, Math.min(event.clientY, maxY));

    this.dbContextMenu.set({ database: dbName, x, y });
  }

  openDatabaseMenuFromButton(event: MouseEvent, dbName: string): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.dbContextMenu()?.database === dbName) {
      this.dbContextMenu.set(null);
      return;
    }
    const btn = event.currentTarget as HTMLElement | null;
    const rect = btn?.getBoundingClientRect();
    const x = rect ? rect.left : event.clientX;
    const y = rect ? rect.bottom + 4 : event.clientY;
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    const maxX = Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 236);
    const maxY = Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 768) - 360);
    this.dbContextMenu.set({
      database: dbName,
      x: Math.max(8, Math.min(x, maxX)),
      y: Math.max(8, Math.min(y, maxY)),
    });
  }

  openDatabaseOverviewFromMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openDatabaseTab(dbName);
  }

  openSqlFromDbMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.addSqlTab(dbName);
  }

  createSchemaFromDbMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.createSchemaDb.set(dbName);
    this.newSchemaName = '';
    this.newSchemaOwner = '';
    this.schemaDialogPreviewSql.set('');
    this.schemaDialogError.set('');
    this.createSchemaDialogRef()?.nativeElement.showModal?.();
  }

  createTableFromDbMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openCreateTableTab(dbName);
  }

  async refreshDatabaseFromMenu(dbName: string): Promise<void> {
    this.dbContextMenu.set(null);
    await this.schemaStore.refreshDatabase(dbName);
  }

  openTransferFromDbMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTransferTab(dbName);
  }

  openDevApiFromDbMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openDevApiTab(dbName);
  }

  copyDatabaseName(dbName: string, quoted: boolean): void {
    this.dbContextMenu.set(null);
    const q = this.capabilities()?.identifierQuote || '`';
    this.clipboard.copy(quoted ? quoteIdent(dbName, q) : dbName);
  }

  closeDatabaseFromMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.closeDatabase(dbName);
  }

  dropDatabaseFromMenu(dbName: string): void {
    this.dbContextMenu.set(null);
    this.schemaStore.requestDropDbDialog(dbName);
  }

  isConnectionError(msg: string): boolean {
    return isConnectionDroppedMessage(msg);
  }

  async reconnect(): Promise<void> {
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
      await this.refreshOpened();
    } else if (res === 'needs_credentials') {
      this.connectionStore?.requestOpenManager(sess?.connectionId);
    }
  }

  async refreshOpened(): Promise<void> {
    await this.schemaStore.loadDatabases();
    const opened = this.schemaStore.openedDatabases();
    await Promise.all(opened.map((db) => this.schemaStore.refreshDatabase(db)));
  }
}
