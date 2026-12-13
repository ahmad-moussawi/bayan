import { Tree, TreeItem, TreeItemGroup } from '@angular/aria/tree';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ObjectSummary,
  ProgrammableKind,
  ProgrammableSummary,
} from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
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
  imports: [Tree, TreeItem, TreeItemGroup, CdkScrollable, FormsModule],
  template: `
    <div class="flex h-full flex-col">
      <div class="space-y-2 border-b border-[var(--border-subtle)] p-2.5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Databases
          </h2>
          <div class="flex items-center gap-2">
            @if (!isReadOnly()) {
              <button
                type="button"
                (click)="openCreateDbDialog()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-medium hover:opacity-85"
              >
                + DB
              </button>
            }
            <button
              type="button"
              (click)="refreshAll()"
              [disabled]="schemaStore.loadingDatabases()"
              class="text-[11px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
            >
              {{ schemaStore.loadingDatabases() ? 'Loading...' : 'Refresh' }}
            </button>
          </div>
        </div>

        <input
          [(ngModel)]="filterText"
          name="schemaFilter"
          type="search"
          placeholder="Filter databases or objects..."
          aria-label="Filter databases or objects"
          class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1 text-xs focus:outline-1 focus:outline-[var(--accent)]"
        />
      </div>

      @if (schemaStore.error(); as err) {
        <div class="m-2.5 rounded-md border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }

      <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto p-1.5">
        @if (filteredDatabases().length === 0 && !schemaStore.loadingDatabases()) {
          <p class="p-2 text-xs text-[var(--text-muted)]">No matching databases.</p>
        } @else {
          <ul
            ngTree
            #tree="ngTree"
            [(value)]="selectedValues"
            orientation="vertical"
            selectionMode="explicit"
            class="space-y-0.5 text-xs"
          >
            @for (db of filteredDatabases(); track db.name) {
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
                    <span class="w-3 shrink-0 text-[10px] text-[var(--text-muted)]">
                      {{ isExpanded(db.name) ? '▾' : '▸' }}
                    </span>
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
                    @if (!isReadOnly() && !isSystemDb(db.name)) {
                      <button
                        type="button"
                        (click)="openDropDbDialog($event, db.name)"
                        title="Drop database"
                        class="rounded px-1 py-0.5 text-[10px] font-medium text-red-600 hover:bg-red-500/15 dark:text-red-400"
                      >
                        ×
                      </button>
                    }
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
                            <span
                              class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[9px] font-bold uppercase"
                              [class.bg-emerald-500/15]="obj.type === 'table'"
                              [class.text-emerald-700]="obj.type === 'table'"
                              [class.dark:text-emerald-300]="obj.type === 'table'"
                              [class.bg-purple-500/15]="obj.type === 'view'"
                              [class.text-purple-700]="obj.type === 'view'"
                              [class.dark:text-purple-300]="obj.type === 'view'"
                            >
                              {{ obj.type === 'view' ? 'V' : 'T' }}
                            </span>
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

      <!-- Create Database Dialog -->
      <dialog
        #createDbDialog
        aria-labelledby="create-db-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitCreateDb(false)" class="space-y-4 text-xs">
          <h1 id="create-db-title" class="text-sm font-semibold">Create Database</h1>

          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Database Name</span>
            <input
              [(ngModel)]="newDbName"
              name="newDbName"
              type="text"
              required
              autofocus
              placeholder="my_database"
              class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
            />
          </label>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Charset</span>
              <select
                [(ngModel)]="newDbCharset"
                (ngModelChange)="onCharsetChange($event)"
                name="newDbCharset"
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-xs"
              >
                <option value="">Server default</option>
                @for (cs of schemaStore.charsets(); track cs.charset) {
                  <option [value]="cs.charset">{{ cs.charset }}</option>
                }
              </select>
            </label>

            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Collation</span>
              <select
                [(ngModel)]="newDbCollation"
                name="newDbCollation"
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-xs"
              >
                <option value="">Charset default</option>
                @for (col of availableCollations(); track col) {
                  <option [value]="col">{{ col }}</option>
                }
              </select>
            </label>
          </div>

          @if (dbDialogPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          @if (dbDialogError(); as err) {
            <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-red-700 dark:text-red-300">
              {{ err }}
            </div>
          }

          <div class="flex justify-end gap-2">
            <button
              type="button"
              (click)="closeCreateDbDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitCreateDb(true)"
              [disabled]="!newDbName.trim() || dbDialogBusy()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              [disabled]="!newDbName.trim() || dbDialogBusy()"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:text-slate-950"
            >
              Create
            </button>
          </div>
        </form>
      </dialog>

      <!-- Drop Database Confirmation Dialog -->
      <dialog
        #dropDbDialog
        aria-labelledby="drop-db-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="drop-db-title" class="text-sm font-semibold text-red-600 dark:text-red-400">
            Drop Database <span class="font-mono">{{ dropDbTarget() }}</span>?
          </h1>
          <p class="text-[var(--text-muted)]">
            This permanently deletes all tables and data in <code class="font-mono">{{ dropDbTarget() }}</code>.
            Type the database name to confirm.
          </p>

          @if (dropDbPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          <input
            [(ngModel)]="dropDbConfirmName"
            name="dropDbConfirmName"
            type="text"
            [placeholder]="dropDbTarget()"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          />

          @if (dbDialogError(); as err) {
            <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-red-700 dark:text-red-300">
              {{ err }}
            </div>
          }

          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDropDbDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDropDb()"
              [disabled]="dropDbConfirmName !== dropDbTarget() || dbDialogBusy()"
              class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              Drop Database
            </button>
          </div>
        </div>
      </dialog>
    </div>
  `,
})
export class SchemaExplorerComponent {
  readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly api = inject(DbApiService);

  private readonly createDbDialogRef = viewChild<ElementRef<HTMLDialogElement>>('createDbDialog');
  private readonly dropDbDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropDbDialog');

  readonly filterText = signal('');
  readonly expandedDbs = signal<Record<string, boolean>>({});
  readonly selectedValues = signal<string[]>([]);
  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);

  newDbName = '';
  newDbCharset = 'utf8mb4';
  newDbCollation = 'utf8mb4_unicode_ci';
  readonly dbDialogPreviewSQL = signal<string | null>(null);
  readonly dbDialogError = signal<string | null>(null);
  readonly dbDialogBusy = signal(false);

  readonly dropDbTarget = signal('');
  readonly dropDbPreviewSQL = signal<string | null>(null);
  dropDbConfirmName = '';

  readonly availableCollations = computed(() => {
    const cs = this.schemaStore.charsets().find((c) => c.charset === this.newDbCharset);
    return cs?.collations ?? [];
  });

  readonly filteredDatabases = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const dbs = this.schemaStore.databases();
    if (!q) {
      return dbs;
    }
    const objectsMap = this.schemaStore.objectsByDb();
    return dbs.filter((db) => {
      if (db.name.toLowerCase().includes(q)) {
        return true;
      }
      const objs = objectsMap[db.name]?.objects ?? [];
      return objs.some((o) => o.name.toLowerCase().includes(q));
    });
  });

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

  async openCreateDbDialog(): Promise<void> {
    this.newDbName = '';
    this.dbDialogPreviewSQL.set(null);
    this.dbDialogError.set(null);
    await this.schemaStore.loadCharsets();
    const utf8mb4 = this.schemaStore.charsets().find((c) => c.charset === 'utf8mb4');
    if (utf8mb4) {
      this.newDbCharset = utf8mb4.charset;
      this.newDbCollation = utf8mb4.defaultCollation;
    }
    this.createDbDialogRef()?.nativeElement.showModal();
  }

  closeCreateDbDialog(): void {
    this.createDbDialogRef()?.nativeElement.close();
  }

  onCharsetChange(charset: string): void {
    const cs = this.schemaStore.charsets().find((c) => c.charset === charset);
    this.newDbCollation = cs?.defaultCollation ?? '';
  }

  async submitCreateDb(preview: boolean): Promise<void> {
    if (!this.newDbName.trim()) {
      return;
    }
    this.dbDialogBusy.set(true);
    this.dbDialogError.set(null);
    try {
      const res = await this.api.createDatabase({
        name: this.newDbName.trim(),
        charset: this.newDbCharset || undefined,
        collation: this.newDbCollation || undefined,
        preview,
      });
      if (preview) {
        this.dbDialogPreviewSQL.set(res.sql);
      } else {
        this.closeCreateDbDialog();
        await this.schemaStore.loadDatabases(this.newDbName.trim());
      }
    } catch (err: unknown) {
      this.dbDialogError.set(extractApiError(err, 'Failed to create database'));
    } finally {
      this.dbDialogBusy.set(false);
    }
  }

  async openDropDbDialog(event: MouseEvent, dbName: string): Promise<void> {
    event.stopPropagation();
    this.dropDbTarget.set(dbName);
    this.dropDbConfirmName = '';
    this.dbDialogError.set(null);
    this.dropDbPreviewSQL.set(null);
    try {
      const prev = await this.api.dropDatabase(dbName, true);
      this.dropDbPreviewSQL.set(prev.sql);
    } catch {
      this.dropDbPreviewSQL.set(`DROP DATABASE \`${dbName}\``);
    }
    this.dropDbDialogRef()?.nativeElement.showModal();
  }

  closeDropDbDialog(): void {
    this.dropDbDialogRef()?.nativeElement.close();
  }

  async confirmDropDb(): Promise<void> {
    const dbName = this.dropDbTarget();
    if (!dbName || this.dropDbConfirmName !== dbName) {
      return;
    }
    this.dbDialogBusy.set(true);
    this.dbDialogError.set(null);
    try {
      await this.api.dropDatabase(dbName, false);
      this.closeDropDbDialog();
      this.workspace.closeTabsForDatabase(dbName);
      await this.schemaStore.loadDatabases();
    } catch (err: unknown) {
      this.dbDialogError.set(extractApiError(err, 'Failed to drop database'));
    } finally {
      this.dbDialogBusy.set(false);
    }
  }

  async refreshAll(): Promise<void> {
    await this.schemaStore.loadDatabases();
    const expanded = Object.entries(this.expandedDbs())
      .filter(([, isOpen]) => isOpen)
      .map(([name]) => name);
    await Promise.all(expanded.map((db) => this.schemaStore.refreshDatabase(db)));
  }
}
