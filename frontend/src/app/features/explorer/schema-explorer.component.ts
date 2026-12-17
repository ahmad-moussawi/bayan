import { Tree, TreeItem, TreeItemGroup } from '@angular/aria/tree';
import { Clipboard } from '@angular/cdk/clipboard';
import { CdkScrollable } from '@angular/cdk/scrolling';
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
  LucideChevronDown,
  LucideChevronRight,
  LucideCode,
  LucideColumns3,
  LucideCopy,
  LucideDatabase,
  LucideDownload,
  LucideEraser,
  LucideEye,
  LucideFileCode,
  LucideFolderOpen,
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
  TableSchema,
} from '../../core/models/database.model';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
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

const SYSTEM_DATABASES = new Set([
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
]);

export interface ExplorerContextMenuState {
  database: string;
  objectType: 'table' | 'view';
  tables: string[];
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
    FormsModule,
    TableBatchDialogComponent,
    LucideChevronDown,
    LucideChevronRight,
    LucideCode,
    LucideColumns3,
    LucideCopy,
    LucideDatabase,
    LucideDownload,
    LucideEraser,
    LucideEye,
    LucideFileCode,
    LucideFolderOpen,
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
        }
      </div>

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
                  (click)="openBatchAction(sel.database, sel.tables, 'truncate')"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-medium hover:bg-[var(--bg-elevated)]"
                >
                  Truncate
                </button>
              }
              <button
                type="button"
                (click)="openBatchAction(sel.database, sel.tables, 'drop')"
                class="rounded border border-red-500/35 bg-[var(--bg-panel)] px-1.5 py-0.5 font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
              >
                Drop
              </button>
            }
            <button
              type="button"
              (click)="exportTables(sel.database, sel.tables)"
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
        <div class="m-2.5 rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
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
                <div class="group flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-[var(--bg-elevated)]">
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
                    <svg lucideDatabase [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">{{ db.name }}</span>
                  </button>
                  <div class="flex shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100">
                    <button
                      type="button"
                      data-testid="open-db-overview-btn"
                      (click)="openDatabaseOverview($event, db.name)"
                      title="View all tables & sizes"
                      [attr.aria-label]="'View tables and sizes for ' + db.name"
                      class="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                    >
                      Tables
                    </button>
                    @if (!isReadOnly() && !isSystemDb(db.name)) {
                      <button
                        type="button"
                        (click)="openCreateTable($event, db.name)"
                        title="Create table in this database"
                        class="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                      >
                        +TBL
                      </button>
                    }
                    <button
                      type="button"
                      (click)="openSqlForDb($event, db.name)"
                      title="New SQL query in this database"
                      class="rounded px-1 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                    >
                      +SQL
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
                    } @else if (objectsForDb(db.name).length === 0 && programmablesForDb(db.name).length === 0) {
                      <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">No objects</li>
                    } @else {
                      @for (obj of objectsForDb(db.name); track obj.name) {
                        <li
                          ngTreeItem
                          [parent]="group"
                          [value]="db.name + '.' + obj.name"
                          [label]="obj.name"
                          [attr.data-tree-table]="obj.type === 'table' ? db.name + '.' + obj.name : null"
                          [class.bg-[var(--accent)]/15]="isTableMultiSelected(db.name, obj.name)"
                          [class.font-semibold]="isTableMultiSelected(db.name, obj.name)"
                          (click)="onObjectClick($event, db.name, obj)"
                          (contextmenu)="onObjectContextMenu($event, db.name, obj)"
                          class="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[var(--text-primary)] select-none hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] aria-selected:font-semibold"
                        >
                          <span class="flex min-w-0 items-center gap-1.5">
                            @if (obj.type === 'view') {
                              <svg lucideEye [size]="13" class="shrink-0 text-purple-600 dark:text-purple-400"></svg>
                            } @else {
                              <svg lucideTable [size]="13" class="shrink-0 text-emerald-600 dark:text-emerald-400"></svg>
                            }
                            <span class="truncate">{{ obj.name }}</span>
                          </span>
                          @if (obj.rows !== undefined && obj.type === 'table') {
                            <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                              {{ obj.rows }}
                            </span>
                          }
                        </li>
                      }

                      @for (prog of programmablesForDb(db.name); track prog.kind + ':' + prog.name) {
                        <li
                          ngTreeItem
                          [parent]="group"
                          [value]="db.name + '.prog.' + prog.kind + '.' + prog.name"
                          [label]="prog.name"
                          (click)="openProgrammable(db.name, prog)"
                          class="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] aria-selected:font-semibold"
                        >
                          <span class="flex min-w-0 items-center gap-1.5">
                            <span class="inline-flex h-4 min-w-5 shrink-0 items-center justify-center rounded bg-amber-500/15 px-1 text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                              {{ progBadge(prog.kind) }}
                            </span>
                            <span class="truncate">{{ prog.name }}</span>
                          </span>
                        </li>
                      }
                    }
                  </ng-template>
                </ul>
              </li>
            }
          </ul>
        }
      </div>
    </div>

    <!-- Table Context Menu -->
    @if (contextMenu(); as menu) {
      <div
        role="menu"
        aria-label="Table context menu"
        data-testid="explorer-context-menu"
        [style.left.px]="menu.x"
        [style.top.px]="menu.y"
        class="fixed z-50 w-56 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none"
      >
        @if (menu.tables.length === 1) {
          <button
            type="button"
            role="menuitem"
            (click)="openFromMenu(menu.database, menu.tables[0], 'data')"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTable [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Browse Data</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="openFromMenu(menu.database, menu.tables[0], 'structure')"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideColumns3 [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>View Structure</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="openFromMenu(menu.database, menu.tables[0], 'operations')"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideSettings2 [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Table Operations</span>
          </button>

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <div class="px-3 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            SQL Snippets
          </div>
          <button
            type="button"
            role="menuitem"
            (click)="generateSnippet('select', menu.database, menu.tables[0])"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="font-mono text-[11px]">SELECT &lt;cols&gt; FROM ...</span>
          </button>
          @if (menu.objectType === 'table') {
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('insert', menu.database, menu.tables[0])"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">INSERT INTO ...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('update', menu.database, menu.tables[0])"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">UPDATE ... SET ...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('delete', menu.database, menu.tables[0])"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">DELETE FROM ...</span>
            </button>
          }
          <button
            type="button"
            role="menuitem"
            (click)="generateSnippet('count', menu.database, menu.tables[0])"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="font-mono text-[11px]">SELECT COUNT(*)</span>
          </button>
          @if (capabilities()?.supportsShowDDL) {
            <button
              type="button"
              role="menuitem"
              (click)="generateSnippet('ddl', menu.database, menu.tables[0])"
              class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideFileCode [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="font-mono text-[11px]">SHOW CREATE TABLE</span>
            </button>
          }

          <div class="my-1 border-t border-[var(--border-subtle)]"></div>
          <button
            type="button"
            role="menuitem"
            (click)="copyIdentifier(menu.database, menu.tables[0], false)"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideCopy [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span>Copy Name</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="copyIdentifier(menu.database, menu.tables[0], true)"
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
            (click)="exportFromMenu(menu.database, menu.tables)"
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
                (click)="runBatchFromMenu(menu.database, menu.tables, act.id)"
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
              (click)="runBatchFromMenu(menu.database, menu.tables, 'truncate')"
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
            (click)="runBatchFromMenu(menu.database, menu.tables, 'drop')"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:text-[var(--text-primary)] disabled:opacity-40 dark:text-red-400"
          >
            <svg lucideTrash2 [size]="13" class="shrink-0"></svg>
            <span>{{ menu.tables.length > 1 ? 'Drop ' + menu.tables.length + ' Tables...' : 'Drop Table...' }}</span>
          </button>
        }
      </div>
    }

    <app-table-batch-dialog #batchDialog />
  `,
})
export class SchemaExplorerComponent {
  readonly schemaStore = inject(SchemaStoreService);
  private readonly api = inject(DbApiService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly clipboard = inject(Clipboard);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  private readonly batchDialogRef = viewChild<TableBatchDialogComponent>('batchDialog');

  readonly filterText = signal('');
  readonly expandedDbs = signal<Record<string, boolean>>({});
  readonly selectedValues = signal<string[]>([]);
  readonly selectedTableKeys = signal<{ database: string; tables: string[] } | null>(null);
  private lastAnchorTable: { database: string; table: string } | null = null;
  readonly contextMenu = signal<ExplorerContextMenuState | null>(null);

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly capabilities = computed(() => this.auth.session()?.capabilities);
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
    return dbs.filter((db) => {
      if (db.name.toLowerCase().includes(q)) {
        return true;
      }
      const objs = objectsMap[db.name]?.objects ?? [];
      if (objs.some((o) => o.name.toLowerCase().includes(q))) {
        return true;
      }
      const p = progsMap[db.name];
      if (p) {
        const allProgs = [...p.triggers, ...p.routines, ...p.events];
        return allProgs.some((item) => item.name.toLowerCase().includes(q));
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
        const sel = this.selectedTableKeys();
        if (!sel) {
          return;
        }
        const entry = objsByDb[sel.database];
        if (!entry) {
          return;
        }
        const validTables = new Set(
          entry.objects.filter((o) => o.type === 'table').map((o) => o.name)
        );
        const filtered = sel.tables.filter((t) => validTables.has(t));
        if (filtered.length !== sel.tables.length) {
          this.selectedTableKeys.set(
            filtered.length > 0 ? { database: sel.database, tables: filtered } : null
          );
        }
      });
    });
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const menu = this.contextMenu();
    if (!menu) {
      return;
    }
    const target = event.target as Element | null;
    const menuEl = this.hostEl.nativeElement.querySelector('[data-testid="explorer-context-menu"]');
    if (!target || !menuEl || !menuEl.contains(target)) {
      this.contextMenu.set(null);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.contextMenu()) {
      this.contextMenu.set(null);
      return;
    }
    if (this.selectedTableKeys()) {
      this.clearMultiSelection();
    }
  }

  @HostListener('window:blur')
  onWindowBlur(): void {
    this.contextMenu.set(null);
  }

  isSystemDb(name: string): boolean {
    return SYSTEM_DATABASES.has(name.toLowerCase());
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

  isTableMultiSelected(dbName: string, tableName: string): boolean {
    const sel = this.selectedTableKeys();
    return !!sel && sel.database === dbName && sel.tables.includes(tableName);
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

    if (event.metaKey || event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
      this.selectedTableKeys.update((curr) => {
        if (!curr || curr.database !== dbName) {
          return { database: dbName, tables: [obj.name] };
        }
        const exists = curr.tables.includes(obj.name);
        const nextTables = exists
          ? curr.tables.filter((t) => t !== obj.name)
          : [...curr.tables, obj.name];
        return nextTables.length > 0 ? { database: dbName, tables: nextTables } : null;
      });
      this.lastAnchorTable = { database: dbName, table: obj.name };
      this.schemaStore.setActiveDatabase(dbName);
      return;
    }

    if (event.shiftKey && this.lastAnchorTable?.database === dbName) {
      event.preventDefault();
      event.stopPropagation();
      const visibleTables = this.objectsForDb(dbName)
        .filter((o) => o.type === 'table')
        .map((o) => o.name);
      const startIdx = visibleTables.indexOf(this.lastAnchorTable.table);
      const endIdx = visibleTables.indexOf(obj.name);
      if (startIdx !== -1 && endIdx !== -1) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        this.selectedTableKeys.set({
          database: dbName,
          tables: visibleTables.slice(lo, hi + 1),
        });
        this.schemaStore.setActiveDatabase(dbName);
        return;
      }
    }

    this.selectedTableKeys.set({ database: dbName, tables: [obj.name] });
    this.lastAnchorTable = { database: dbName, table: obj.name };
    this.openObject(dbName, obj);
  }

  onObjectContextMenu(event: MouseEvent, dbName: string, obj: ObjectSummary): void {
    event.preventDefault();
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);

    let tables = [obj.name];
    if (obj.type === 'table') {
      const sel = this.selectedTableKeys();
      if (sel && sel.database === dbName && sel.tables.includes(obj.name) && sel.tables.length > 1) {
        tables = [...sel.tables];
      } else {
        this.selectedTableKeys.set({ database: dbName, tables: [obj.name] });
        this.lastAnchorTable = { database: dbName, table: obj.name };
      }
    } else {
      this.clearMultiSelection();
    }

    const maxX = Math.max(8, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 236);
    const maxY = Math.max(8, (typeof window !== 'undefined' ? window.innerHeight : 768) - 420);
    const x = Math.max(8, Math.min(event.clientX, maxX));
    const y = Math.max(8, Math.min(event.clientY, maxY));

    this.contextMenu.set({
      database: dbName,
      objectType: obj.type === 'view' ? 'view' : 'table',
      tables,
      x,
      y,
    });
  }

  openFromMenu(
    dbName: string,
    table: string,
    subView: 'data' | 'structure' | 'operations'
  ): void {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTableTab(dbName, table, subView);
  }

  async generateSnippet(
    kind: 'select' | 'insert' | 'update' | 'delete' | 'count' | 'ddl',
    dbName: string,
    table: string
  ): Promise<void> {
    this.contextMenu.set(null);
    this.schemaStore.setActiveDatabase(dbName);
    const caps = this.capabilities();

    if (kind === 'count') {
      this.workspace.addSqlTab(dbName, buildCountSnippet(dbName, table, caps));
      return;
    }

    if (kind === 'ddl') {
      try {
        const ddl = await this.api.showCreateTable(dbName, table);
        this.workspace.addSqlTab(dbName, `${ddl};\n`);
      } catch {
        this.workspace.addSqlTab(
          dbName,
          `SHOW CREATE TABLE ${qualifyTableName(dbName, table, caps)};\n`
        );
      }
      return;
    }

    let schemaOrCols: TableSchema | string[] | undefined =
      this.schemaStore.objectsByDb()[dbName]?.columns[table];
    try {
      schemaOrCols = await this.api.getTableSchema(dbName, table);
    } catch {
      // Fall back cleanly to cached column names when offline or limited permissions.
    }

    let sql: string;
    switch (kind) {
      case 'select':
        sql = buildSelectSnippet(dbName, table, schemaOrCols, caps);
        break;
      case 'insert':
        sql = buildInsertSnippet(dbName, table, schemaOrCols, caps);
        break;
      case 'update':
        sql = buildUpdateSnippet(dbName, table, schemaOrCols, caps);
        break;
      case 'delete':
        sql = buildDeleteSnippet(dbName, table, schemaOrCols, caps);
        break;
    }
    this.workspace.addSqlTab(dbName, sql);
  }

  copyIdentifier(dbName: string, table: string, qualified: boolean): void {
    this.contextMenu.set(null);
    const caps = this.capabilities();
    const text = qualified
      ? qualifyTableName(dbName, table, caps)
      : quoteIdent(table, caps?.identifierQuote || '`');
    this.clipboard.copy(text);
  }

  exportTables(dbName: string, tables: string[]): void {
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openTransferTab(dbName, tables[0], tables);
  }

  exportFromMenu(dbName: string, tables: string[]): void {
    this.contextMenu.set(null);
    this.exportTables(dbName, tables);
  }

  openBatchAction(dbName: string, tables: string[], action: string): void {
    this.batchDialogRef()?.open(dbName, tables, action);
  }

  runBatchFromMenu(dbName: string, tables: string[], action: string): void {
    this.contextMenu.set(null);
    this.openBatchAction(dbName, tables, action);
  }

  openObject(dbName: string, obj: ObjectSummary): void {
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openTableTab(dbName, obj.name);
  }

  openProgrammable(dbName: string, prog: ProgrammableSummary): void {
    this.schemaStore.setActiveDatabase(dbName);
    this.workspace.openProgrammableTab(
      dbName,
      prog.kind as ProgrammableKind,
      prog.name
    );
  }

  openDatabaseOverview(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openDatabaseTab(dbName);
  }

  openCreateTable(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openCreateTableTab(dbName);
  }

  openSqlForDb(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.setActiveDatabase(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.addSqlTab(dbName);
  }

  closeOpenedDb(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.closeDatabase(dbName);
  }

  async refreshOpened(): Promise<void> {
    await this.schemaStore.loadDatabases();
    const opened = this.schemaStore.openedDatabases();
    await Promise.all(opened.map((db) => this.schemaStore.refreshDatabase(db)));
  }
}
