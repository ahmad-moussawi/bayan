import { Tree, TreeItem, TreeItemGroup } from '@angular/aria/tree';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ObjectSummary } from '../../core/models/database.model';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

@Component({
  selector: 'app-schema-explorer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Tree, TreeItem, TreeItemGroup, CdkScrollable, FormsModule],
  template: `
    <div class="flex h-full flex-col">
      <div class="space-y-2 border-b border-[var(--border-subtle)] p-2.5">
        <div class="flex items-center justify-between">
          <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Databases
          </h2>
          <button
            type="button"
            (click)="refreshAll()"
            [disabled]="schemaStore.loadingDatabases()"
            class="text-[11px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
          >
            {{ schemaStore.loadingDatabases() ? 'Loading...' : 'Refresh' }}
          </button>
        </div>

        <input
          [(ngModel)]="filterText"
          name="schemaFilter"
          type="search"
          placeholder="Filter databases or tables..."
          aria-label="Filter databases or tables"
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
                  <button
                    type="button"
                    (click)="openSqlForDb($event, db.name)"
                    title="New SQL query in this database"
                    class="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] opacity-0 hover:bg-black/10 hover:text-[var(--text-primary)] group-hover:opacity-100 dark:hover:bg-white/10"
                  >
                    +SQL
                  </button>
                </div>

                <ul role="group" [hidden]="!isExpanded(db.name)" class="ml-3.5 border-l border-[var(--border-subtle)] pl-1.5">
                  <ng-template ngTreeItemGroup [ownedBy]="dbItem" #group="ngTreeItemGroup">
                    @if (schemaStore.loadingDb()[db.name]) {
                      <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">Loading objects...</li>
                    } @else if (objectsForDb(db.name).length === 0) {
                      <li class="px-2 py-1 text-[11px] text-[var(--text-muted)]">No tables</li>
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

  readonly filterText = signal('');
  readonly expandedDbs = signal<Record<string, boolean>>({});
  readonly selectedValues = signal<string[]>([]);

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

  openObject(dbName: string, obj: ObjectSummary): void {
    this.schemaStore.activeDatabase.set(dbName);
    this.workspace.openTableTab(dbName, obj.name);
  }

  openSqlForDb(event: MouseEvent, dbName: string): void {
    event.stopPropagation();
    this.schemaStore.activeDatabase.set(dbName);
    void this.schemaStore.loadObjects(dbName);
    this.workspace.addSqlTab(dbName);
  }

  async refreshAll(): Promise<void> {
    await this.schemaStore.loadDatabases();
    const expanded = Object.entries(this.expandedDbs())
      .filter(([, isOpen]) => isOpen)
      .map(([name]) => name);
    await Promise.all(expanded.map((db) => this.schemaStore.loadObjects(db, true)));
  }
}
