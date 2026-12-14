import { Tree, TreeItem, TreeItemGroup } from '@angular/aria/tree';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideChevronDown,
  LucideChevronRight,
  LucideDatabase,
  LucideEye,
  LucideFolderOpen,
  LucideRefreshCw,
  LucideTable,
  LucideX,
} from '@lucide/angular';
import {
  DatabaseInfo,
  ObjectSummary,
  ProgrammableKind,
  ProgrammableSummary,
} from '../../core/models/database.model';
import { AuthService } from '../../core/services/auth.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

const SYSTEM_DATABASES = new Set([
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
]);

@Component({
  selector: 'app-schema-explorer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tree,
    TreeItem,
    TreeItemGroup,
    CdkScrollable,
    FormsModule,
    LucideChevronDown,
    LucideChevronRight,
    LucideDatabase,
    LucideEye,
    LucideFolderOpen,
    LucideRefreshCw,
    LucideTable,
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
                          (click)="openObject(db.name, obj)"
                          class="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] aria-selected:bg-[var(--bg-elevated)] aria-selected:font-semibold"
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
  `,
})
export class SchemaExplorerComponent {
  readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);

  readonly filterText = signal('');
  readonly expandedDbs = signal<Record<string, boolean>>({});
  readonly selectedValues = signal<string[]>([]);
  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);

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
      });
    });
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
      this.schemaStore.activeDatabase.set(dbName);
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

  openObject(dbName: string, obj: ObjectSummary): void {
    this.schemaStore.activeDatabase.set(dbName);
    this.workspace.openTableTab(dbName, obj.name);
  }

  openProgrammable(dbName: string, prog: ProgrammableSummary): void {
    this.schemaStore.activeDatabase.set(dbName);
    this.workspace.openProgrammableTab(
      dbName,
      prog.kind as ProgrammableKind,
      prog.name
    );
  }

  openCreateTable(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.activeDatabase.set(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.openCreateTableTab(dbName);
  }

  openSqlForDb(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.activeDatabase.set(dbName);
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
