import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideDatabase,
  LucideDownload,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideServer,
  LucideTable,
  LucideTerminal,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { ConnectionStoreService } from '../../core/services/connection-store.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

const DEFAULT_SYSTEM_DATABASES = [
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
];

@Component({
  selector: 'app-server-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    FormsModule,
    LucideDatabase,
    LucideDownload,
    LucidePlus,
    LucideRefreshCw,
    LucideSearch,
    LucideServer,
    LucideTable,
    LucideTerminal,
  ],
  template: `
    <div cdkScrollable class="h-full overflow-y-auto bg-[var(--bg-app)] p-6 text-xs text-[var(--text-primary)]">
      <div class="mx-auto max-w-5xl space-y-5">
        <!-- Header -->
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--accent)] shadow-[var(--shadow-xs)]">
              <svg lucideServer [size]="18"></svg>
            </div>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="truncate text-lg font-semibold tracking-tight">{{ serverName() }}</h1>
                @if (authService.session(); as sess) {
                  <span class="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                    {{ sess.engine }}
                  </span>
                  @if (sess.serverVersion) {
                    <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                      {{ sess.serverVersion }}
                    </span>
                  }
                  @if (isReadOnly()) {
                    <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      Read-Only
                    </span>
                  }
                }
              </div>
              <p class="mt-0.5 text-xs text-[var(--text-muted)]">
                Select a database below to inspect its tables and sizes, or press
                <kbd class="rounded border border-[var(--border-subtle)] px-1 font-mono text-[11px]">Cmd/Ctrl+K</kbd>
                to search.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (!isReadOnly()) {
              <button
                type="button"
                (click)="schemaStore.requestCreateDbDialog()"
                class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 font-medium hover:bg-[var(--bg-elevated)]"
              >
                <svg lucidePlus [size]="13"></svg>
                <span>New Database</span>
              </button>
            }
            <button
              type="button"
              (click)="workspace.openTransferTab(schemaStore.activeDatabase() || undefined)"
              class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 font-medium hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideDownload [size]="13"></svg>
              <span>Import / Export</span>
            </button>
            <button
              type="button"
              (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
              class="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              <svg lucideTerminal [size]="13"></svg>
              <span>New SQL Query</span>
            </button>
            <button
              type="button"
              (click)="refreshDatabases()"
              [disabled]="schemaStore.loadingDatabases()"
              aria-label="Refresh server databases"
              class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
            >
              <svg lucideRefreshCw [size]="13" [class.animate-spin]="schemaStore.loadingDatabases()"></svg>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <!-- Summary Cards -->
        <div class="grid gap-4 sm:grid-cols-2">
          @if (authService.session(); as sess) {
            <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-sm)]">
              <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Active Connection
              </h2>
              <dl class="mt-3 space-y-2 text-xs">
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Engine</dt>
                  <dd class="font-mono uppercase">{{ sess.engine }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Server Version</dt>
                  <dd class="font-mono">{{ sess.serverVersion || '-' }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Target</dt>
                  <dd class="font-mono">{{ sess.label }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">User</dt>
                  <dd class="font-mono">{{ sess.username }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Read-Only</dt>
                  <dd class="font-mono">{{ isReadOnly() }}</dd>
                </div>
              </dl>
            </div>
          }

          <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-sm)]">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Server Summary
            </h2>
            <dl class="mt-3 space-y-2 text-xs">
              <div class="flex justify-between gap-4">
                <dt class="text-[var(--text-muted)]">Total Databases</dt>
                <dd class="font-mono">{{ schemaStore.databases().length }}</dd>
              </div>
              <div class="flex justify-between gap-4">
                <dt class="text-[var(--text-muted)]">Opened in Explorer</dt>
                <dd class="font-mono">{{ schemaStore.openedDatabases().length }}</dd>
              </div>
              @if (configService?.config(); as cfg) {
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Bayan Version</dt>
                  <dd class="font-mono">{{ cfg.version }}</dd>
                </div>
                <div class="flex justify-between gap-4">
                  <dt class="text-[var(--text-muted)]">Hosting Mode</dt>
                  <dd class="font-mono">{{ cfg.mode }}</dd>
                </div>
              }
            </dl>
          </div>
        </div>

        <!-- Clickable Server Databases List -->
        <div
          data-testid="server-databases-list"
          class="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[var(--shadow-sm)]"
        >
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
            <div class="flex items-center gap-2">
              <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Databases ({{ visibleDatabases().length }})
              </h2>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <label class="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <input
                  [ngModel]="showSystemDbs()"
                  (ngModelChange)="showSystemDbs.set($event)"
                  name="serverOverviewShowSystemDbs"
                  type="checkbox"
                />
                <span>Show system</span>
              </label>

              <div class="relative">
                <svg
                  lucideSearch
                  [size]="13"
                  class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
                ></svg>
                <input
                  [ngModel]="filterText()"
                  (ngModelChange)="filterText.set($event)"
                  name="serverOverviewDbFilter"
                  type="search"
                  placeholder="Filter databases..."
                  aria-label="Filter databases"
                  class="h-7 w-56 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] pr-2.5 pl-8 text-xs focus:outline-1 focus:outline-[var(--accent)]"
                />
              </div>
            </div>
          </div>

          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-left text-xs">
              <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th scope="col" class="px-4 py-2">Database</th>
                  <th scope="col" class="px-4 py-2">Charset</th>
                  <th scope="col" class="px-4 py-2">Collation</th>
                  <th scope="col" class="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @for (db of visibleDatabases(); track db.name) {
                  <tr class="hover:bg-[var(--bg-elevated)]/50">
                    <td class="px-4 py-2">
                      <div class="flex items-center gap-2">
                        <svg lucideDatabase [size]="13" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
                        <button
                          type="button"
                          (click)="browseDatabase(db.name, $event)"
                          class="font-mono font-semibold hover:text-[var(--accent)] hover:underline"
                        >
                          {{ db.name }}
                        </button>
                        @if (openedSet().has(db.name)) {
                          <span class="rounded bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            Opened
                          </span>
                        }
                        @if (isSystemDb(db.name)) {
                          <span class="rounded bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                            System
                          </span>
                        }
                      </div>
                    </td>
                    <td class="px-4 py-2 font-mono text-[11px] text-[var(--text-muted)]">
                      {{ db.charset || '—' }}
                    </td>
                    <td class="px-4 py-2 font-mono text-[11px] text-[var(--text-muted)]">
                      {{ db.collation || '—' }}
                    </td>
                    <td class="px-4 py-2 text-right">
                      <div class="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          (click)="browseDatabase(db.name, $event)"
                          title="Browse tables and sizes"
                          class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
                        >
                          <svg lucideTable [size]="12"></svg>
                          <span>Browse Tables</span>
                        </button>
                        <button
                          type="button"
                          (click)="openSqlForDb(db.name)"
                          title="New SQL query"
                          [attr.aria-label]="'New SQL query in ' + db.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-app)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideTerminal [size]="12"></svg>
                        </button>
                        <button
                          type="button"
                          (click)="exportDb(db.name)"
                          title="Export database"
                          [attr.aria-label]="'Export ' + db.name"
                          class="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-app)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideDownload [size]="12"></svg>
                        </button>
                      </div>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="4" class="px-4 py-6 text-center text-[var(--text-muted)]">
                      @if (schemaStore.loadingDatabases()) {
                        Loading databases...
                      } @else {
                        No matching databases found.
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `,
})
export class ServerOverviewComponent {
  readonly authService = inject(AuthService);
  readonly configService = inject(ConfigService, { optional: true });
  private readonly connectionStore = inject(ConnectionStoreService, { optional: true });
  readonly schemaStore = inject(SchemaStoreService);
  readonly workspace = inject(WorkspaceService);

  readonly tabId = input<string | undefined>(undefined);

  readonly filterText = signal('');
  readonly showSystemDbs = signal(false);

  readonly isReadOnly = computed(
    () => !!this.authService.session()?.readOnly || !!this.configService?.config()?.readOnly
  );

  readonly serverName = computed(() => {
    const sess = this.authService.session();
    if (sess?.connectionId) {
      const saved = this.connectionStore?.getById(sess.connectionId);
      if (saved?.name) {
        return saved.name;
      }
    }
    return sess?.label || 'Server';
  });

  readonly openedSet = computed(() => new Set(this.schemaStore.openedDatabases()));

  readonly systemDatabases = computed(() => {
    const list = this.authService.session()?.capabilities?.systemDatabases;
    return new Set((list && list.length > 0 ? list : DEFAULT_SYSTEM_DATABASES).map((d) => d.toLowerCase()));
  });

  readonly visibleDatabases = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const includeSystem = this.showSystemDbs();
    const sys = this.systemDatabases();
    return this.schemaStore.databases().filter((db) => {
      if (!includeSystem && sys.has(db.name.toLowerCase())) {
        return false;
      }
      if (q) {
        return `${db.name} ${db.charset ?? ''} ${db.collation ?? ''}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  });

  isSystemDb(name: string): boolean {
    return this.systemDatabases().has(name.toLowerCase());
  }

  refreshDatabases(): void {
    void this.schemaStore.loadDatabases();
  }

  browseDatabase(dbName: string, event?: MouseEvent): void {
    this.schemaStore.openDatabase(dbName);
    const id = this.tabId();
    if (id && !(event?.metaKey || event?.ctrlKey)) {
      this.workspace.navigateTabToDatabase(id, dbName);
    } else {
      this.workspace.openDatabaseTab(dbName);
    }
  }

  openSqlForDb(dbName: string): void {
    this.schemaStore.openDatabase(dbName);
    this.workspace.addSqlTab(dbName);
  }

  exportDb(dbName: string): void {
    this.schemaStore.openDatabase(dbName);
    this.workspace.openTransferTab(dbName);
  }
}
