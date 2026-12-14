import { Tab, TabContent, TabList, TabPanel, Tabs } from '@angular/aria/tabs';
import { Toolbar, ToolbarWidget } from '@angular/aria/toolbar';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { ThemeService } from '../core/services/theme.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { SchemaExplorerComponent } from '../features/explorer/schema-explorer.component';
import { AdminTabComponent } from '../features/admin/admin-tab.component';
import { LoginComponent } from '../features/login/login.component';
import { CommandPaletteComponent } from '../features/search/command-palette.component';
import { SqlTabComponent } from '../features/sql-editor/sql-tab.component';
import { ProgrammableViewerComponent } from '../features/structure/programmable-viewer.component';
import { TableDesignerComponent } from '../features/structure/table-designer.component';
import { TableBrowserComponent } from '../features/table-browser/table-browser.component';
import { TransferTabComponent } from '../features/transfer/transfer-tab.component';

@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tabs,
    TabList,
    Tab,
    TabPanel,
    TabContent,
    Toolbar,
    ToolbarWidget,
    CdkScrollable,
    LoginComponent,
    SchemaExplorerComponent,
    TableBrowserComponent,
    TableDesignerComponent,
    ProgrammableViewerComponent,
    TransferTabComponent,
    AdminTabComponent,
    CommandPaletteComponent,
    SqlTabComponent,
  ],
  template: `
    <div class="flex h-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <!-- Top Bar -->
      <header
        ngToolbar
        orientation="horizontal"
        aria-label="WooDB main toolbar"
        class="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3"
      >
        <div class="flex items-center gap-2.5">
          @if (authService.connected()) {
            <button
              type="button"
              ngToolbarWidget
              (click)="toggleSidebar()"
              [attr.aria-expanded]="sidebarOpen()"
              aria-label="Toggle sidebar"
              class="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-medium hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              {{ sidebarOpen() ? '◧' : '☰' }}
            </button>
          }

          <div class="flex items-center gap-2">
            <span class="inline-flex h-6 w-6 items-center justify-center rounded bg-[var(--accent)] text-xs font-bold text-white dark:text-slate-950">
              W
            </span>
            <span class="text-sm font-semibold tracking-tight">WooDB</span>
            @if (configService.config(); as cfg) {
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {{ cfg.mode }}
              </span>
            }
            @if (authService.session()?.readOnly || configService.config()?.readOnly) {
              <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                READ-ONLY
              </span>
            }
          </div>
        </div>

        <div class="flex items-center gap-2">
          @if (authService.session(); as sess) {
            <button
              type="button"
              ngToolbarWidget
              (click)="openPalette()"
              class="hidden h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] md:inline-flex"
            >
              <span>Search</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1 font-mono text-[10px]">⌘K</kbd>
            </button>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.openTransferTab(schemaStore.activeDatabase() || undefined)"
              class="hidden h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:opacity-85 sm:inline-flex"
            >
              Import / Export
            </button>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.openAdminTab()"
              class="hidden h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:opacity-85 sm:inline-flex"
            >
              Admin
            </button>

            <span class="hidden items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] lg:inline-flex">
              <span class="h-2 w-2 rounded-full bg-emerald-500"></span>
              <span class="font-mono">{{ sess.username }}&#64;{{ sess.label }}</span>
              <span class="text-[var(--text-muted)]">({{ sess.engine }})</span>
            </span>

            <button
              type="button"
              ngToolbarWidget
              (click)="disconnect()"
              class="inline-flex h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:opacity-85"
            >
              Disconnect
            </button>
          } @else {
            <span class="hidden items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-muted)] sm:inline-flex">
              <span class="h-2 w-2 rounded-full bg-slate-400"></span>
              Not connected
            </span>
          }

          <button
            type="button"
            ngToolbarWidget
            (click)="themeService.toggle()"
            [attr.aria-label]="themeService.isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
            class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium hover:opacity-85 focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            <span>{{ themeService.isDark() ? '☀' : '☾' }}</span>
            <span>{{ themeService.isDark() ? 'Light' : 'Dark' }}</span>
          </button>
        </div>
      </header>

      <!-- Body -->
      @if (authService.checking()) {
        <div class="flex flex-1 items-center justify-center text-sm text-[var(--text-muted)]">
          Checking session...
        </div>
      } @else if (!authService.connected()) {
        <main class="min-h-0 flex-1 overflow-hidden">
          <app-login />
        </main>
      } @else {
        <div class="flex min-h-0 flex-1 overflow-hidden">
          @if (sidebarOpen()) {
            <aside
              aria-label="Database schema explorer"
              class="flex w-72 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-panel)]"
            >
              <app-schema-explorer class="h-full" />
            </aside>
          }

          <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div ngTabs class="flex min-h-0 flex-1 flex-col">
              <div class="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2">
                <div
                  ngTabList
                  [(selectedTab)]="workspace.activeTabId"
                  orientation="horizontal"
                  selectionMode="follow"
                  class="flex min-w-0 items-center gap-1 overflow-x-auto"
                >
                  @for (tab of workspace.tabs(); track tab.id) {
                    <div
                      ngTab
                      [value]="tab.id"
                      class="group flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors aria-selected:bg-[var(--bg-elevated)] aria-selected:text-[var(--text-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      @if (tab.kind === 'table') {
                        <span class="rounded bg-emerald-500/15 px-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">T</span>
                      } @else if (tab.kind === 'create-table') {
                        <span class="rounded bg-emerald-500/15 px-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">+TBL</span>
                      } @else if (tab.kind === 'programmable') {
                        <span class="rounded bg-amber-500/15 px-1 text-[10px] font-bold text-amber-700 dark:text-amber-300">DDL</span>
                      } @else if (tab.kind === 'transfer') {
                        <span class="rounded bg-purple-500/15 px-1 text-[10px] font-bold text-purple-700 dark:text-purple-300">XFR</span>
                      } @else if (tab.kind === 'admin') {
                        <span class="rounded bg-rose-500/15 px-1 text-[10px] font-bold text-rose-700 dark:text-rose-300">ADM</span>
                      } @else if (tab.kind === 'sql') {
                        <span class="rounded bg-blue-500/15 px-1 text-[10px] font-bold text-blue-700 dark:text-sky-300">SQL</span>
                      }
                      <span>{{ tab.title }}</span>
                      @if (tab.closable) {
                        <button
                          type="button"
                          (click)="closeTab($event, tab.id)"
                          [attr.aria-label]="'Close ' + tab.title"
                          class="rounded px-1 text-[11px] text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                        >
                          ×
                        </button>
                      }
                    </div>
                  }
                </div>

                <button
                  type="button"
                  (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
                  class="ml-2 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85"
                >
                  + New SQL
                </button>
              </div>

              <!-- Tab Panels -->
              <div class="min-h-0 flex-1 overflow-hidden">
                @for (tab of workspace.tabs(); track tab.id) {
                  <div
                    ngTabPanel
                    [value]="tab.id"
                    [preserveContent]="true"
                    class="h-full overflow-hidden"
                  >
                    <ng-template ngTabContent>
                      @if (tab.kind === 'overview') {
                        <div cdkScrollable class="h-full overflow-y-auto p-6">
                          <div class="mx-auto max-w-4xl space-y-6">
                            <div class="flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <h1 class="text-xl font-semibold tracking-tight">
                                  Connected Workspace
                                </h1>
                                <p class="mt-1 text-sm text-[var(--text-muted)]">
                                  Browse tables, design schemas, import/export dumps, or press <kbd class="rounded border border-[var(--border-subtle)] px-1 font-mono text-xs">Cmd/Ctrl+K</kbd> to search.
                                </p>
                              </div>
                              <div class="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  (click)="workspace.openTransferTab(schemaStore.activeDatabase() || undefined)"
                                  class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium hover:opacity-85"
                                >
                                  Import / Export
                                </button>
                                @if (!authService.session()?.readOnly && schemaStore.activeDatabase()) {
                                  <button
                                    type="button"
                                    (click)="workspace.openCreateTableTab(schemaStore.activeDatabase())"
                                    class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium hover:opacity-85"
                                  >
                                    + New Table
                                  </button>
                                }
                                <button
                                  type="button"
                                  (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
                                  class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 dark:text-slate-950"
                                >
                                  + Open SQL Query
                                </button>
                              </div>
                            </div>

                            <div class="grid gap-4 sm:grid-cols-2">
                              @if (authService.session(); as sess) {
                                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                                  <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                    Active Connection
                                  </h2>
                                  <dl class="mt-3 space-y-2 text-sm">
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">Engine</dt>
                                      <dd class="font-mono text-xs uppercase">{{ sess.engine }}</dd>
                                    </div>
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">Server Version</dt>
                                      <dd class="font-mono text-xs">{{ sess.serverVersion || '-' }}</dd>
                                    </div>
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">Target</dt>
                                      <dd class="font-mono text-xs">{{ sess.label }}</dd>
                                    </div>
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">User</dt>
                                      <dd class="font-mono text-xs">{{ sess.username }}</dd>
                                    </div>
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">Read-Only</dt>
                                      <dd class="font-mono text-xs">{{ sess.readOnly }}</dd>
                                    </div>
                                  </dl>
                                </div>
                              }

                              <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                                <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                  Server Summary
                                </h2>
                                <dl class="mt-3 space-y-2 text-sm">
                                  <div class="flex justify-between gap-4">
                                    <dt class="text-[var(--text-muted)]">Databases Loaded</dt>
                                    <dd class="font-mono text-xs">{{ schemaStore.databases().length }}</dd>
                                  </div>
                                  @if (configService.config(); as cfg) {
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">WooDB Version</dt>
                                      <dd class="font-mono text-xs">{{ cfg.version }}</dd>
                                    </div>
                                    <div class="flex justify-between gap-4">
                                      <dt class="text-[var(--text-muted)]">Hosting Mode</dt>
                                      <dd class="font-mono text-xs">{{ cfg.mode }}</dd>
                                    </div>
                                  }
                                </dl>
                              </div>
                            </div>
                          </div>
                        </div>
                      } @else if (tab.kind === 'table' && tab.database && tab.table) {
                        <app-table-browser
                          [database]="tab.database"
                          [table]="tab.table"
                        />
                      } @else if (tab.kind === 'create-table' && tab.database) {
                        <app-table-designer
                          [tabId]="tab.id"
                          [database]="tab.database"
                        />
                      } @else if (
                        tab.kind === 'programmable' &&
                        tab.database &&
                        tab.programmableKind &&
                        tab.programmableName
                      ) {
                        <app-programmable-viewer
                          [tabId]="tab.id"
                          [database]="tab.database"
                          [kind]="tab.programmableKind"
                          [name]="tab.programmableName"
                        />
                      } @else if (tab.kind === 'transfer') {
                        <app-transfer-tab
                          [initialDatabase]="tab.database"
                          [initialTable]="tab.table"
                        />
                      } @else if (tab.kind === 'admin') {
                        <app-admin-tab />
                      } @else {
                        <app-sql-tab
                          [sql]="tab.sql ?? ''"
                          [database]="tab.database"
                          (sqlChange)="workspace.updateSql(tab.id, $event)"
                          (databaseChange)="workspace.updateSqlDatabase(tab.id, $event)"
                        />
                      }
                    </ng-template>
                  </div>
                }
              </div>
            </div>
          </main>
        </div>

        <app-command-palette #palette />
      }
    </div>
  `,
})
export class ShellComponent {
  readonly configService = inject(ConfigService);
  readonly authService = inject(AuthService);
  readonly schemaStore = inject(SchemaStoreService);
  readonly themeService = inject(ThemeService);
  readonly workspace = inject(WorkspaceService);

  private readonly paletteRef = viewChild<CommandPaletteComponent>('palette');
  readonly sidebarOpen = signal(true);

  constructor() {
    effect(() => {
      const sess = this.authService.session();
      if (
        sess &&
        this.schemaStore.databases().length === 0 &&
        !this.schemaStore.loadingDatabases()
      ) {
        void this.schemaStore.loadDatabases(sess.database || undefined);
      }
    });
  }

  toggleSidebar(): void {
    this.sidebarOpen.update((open) => !open);
  }

  openPalette(): void {
    this.paletteRef()?.open();
  }

  closeTab(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.workspace.closeTab(id);
  }

  async disconnect(): Promise<void> {
    await this.authService.logout();
    this.schemaStore.reset();
    this.workspace.resetOnDisconnect();
  }
}
