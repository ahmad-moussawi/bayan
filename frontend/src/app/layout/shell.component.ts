import { Tab, TabContent, TabList, TabPanel, Tabs } from '@angular/aria/tabs';
import { Toolbar, ToolbarWidget } from '@angular/aria/toolbar';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideArrowLeftRight,
  LucideChevronDown,
  LucideDatabase,
  LucideFolderOpen,
  LucideLock,
  LucideLogOut,
  LucidePanelLeft,
  LucidePanelRight,
  LucidePlug,
  LucidePlus,
  LucideSearch,
  LucideShield,
  LucideX,
} from '@lucide/angular';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import {
  CONNECTION_COLOR_CLASSES,
  ConnectionColor,
  ConnectionStoreService,
  SavedConnection,
  buildLoginRequest,
} from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { AdminTabComponent } from '../features/admin/admin-tab.component';
import { ConnectionManagerDialogComponent } from '../features/connections/connection-manager-dialog.component';
import { DatabaseDialogsComponent } from '../features/explorer/database-dialogs.component';
import { SchemaExplorerComponent } from '../features/explorer/schema-explorer.component';
import { LoginComponent } from '../features/login/login.component';
import { CommandPaletteComponent } from '../features/search/command-palette.component';
import { SqlTabComponent } from '../features/sql-editor/sql-tab.component';
import { ProgrammableViewerComponent } from '../features/structure/programmable-viewer.component';
import { TableDesignerComponent } from '../features/structure/table-designer.component';
import { TableBrowserComponent } from '../features/table-browser/table-browser.component';
import { TransferTabComponent } from '../features/transfer/transfer-tab.component';
import { MenuBarComponent } from './menu-bar.component';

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
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    LoginComponent,
    SchemaExplorerComponent,
    DatabaseDialogsComponent,
    TableBrowserComponent,
    TableDesignerComponent,
    ProgrammableViewerComponent,
    TransferTabComponent,
    AdminTabComponent,
    ConnectionManagerDialogComponent,
    CommandPaletteComponent,
    MenuBarComponent,
    SqlTabComponent,
    LucidePanelLeft,
    LucidePanelRight,
    LucidePlug,
    LucideSearch,
    LucideArrowLeftRight,
    LucideShield,
    LucideLogOut,
    LucidePlus,
    LucideX,
    LucideChevronDown,
    LucideDatabase,
    LucideFolderOpen,
    LucideLock,
  ],
  template: `
    <div class="flex h-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <!-- Windows-Style Top Menu Bar -->
      <app-menu-bar
        (openSearch)="openPalette()"
        (disconnect)="disconnect()"
      />

      <!-- Top Toolbar -->
      <header
        ngToolbar
        orientation="horizontal"
        aria-label="WooDB main toolbar"
        class="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3"
      >
        <!-- Left: Brand + Clickable Connection Switcher -->
        <div class="flex min-w-0 items-center gap-2">
          <div class="flex shrink-0 items-center gap-1.5">
            <span class="inline-flex h-5 w-5 items-center justify-center rounded bg-[var(--accent)] text-[11px] font-bold text-white dark:text-slate-950">
              W
            </span>
            <span class="text-xs font-semibold tracking-tight">WooDB</span>
          </div>

          <span class="h-4 w-px shrink-0 bg-[var(--border-subtle)]" aria-hidden="true"></span>

          @if (authService.session(); as sess) {
            <button
              type="button"
              ngToolbarWidget
              cdkOverlayOrigin
              #connOrigin="cdkOverlayOrigin"
              (click)="toggleConnMenu()"
              [attr.aria-expanded]="connMenuOpen()"
              title="Connection details & actions"
              class="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 text-xs hover:bg-[var(--bg-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <span class="h-2 w-2 shrink-0 rounded-full bg-emerald-500"></span>
              <span class="max-w-44 truncate font-mono text-[11px] font-medium">
                {{ sess.username }}&#64;{{ sess.label }}
              </span>
              @if (schemaStore.activeDatabase()) {
                <span class="hidden max-w-28 truncate font-mono text-[11px] text-[var(--text-muted)] sm:inline">
                  / {{ schemaStore.activeDatabase() }}
                </span>
              }
              @if (sess.readOnly || configService.config()?.readOnly) {
                <span class="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.2 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  <svg lucideLock [size]="10"></svg>
                  <span>RO</span>
                </span>
              }
              <svg lucideChevronDown [size]="12" class="shrink-0 text-[var(--text-muted)]"></svg>
            </button>

            <ng-template
              cdkConnectedOverlay
              [cdkConnectedOverlayOrigin]="connOrigin"
              [cdkConnectedOverlayOpen]="connMenuOpen()"
              [cdkConnectedOverlayHasBackdrop]="true"
              cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
              [cdkConnectedOverlayPositions]="connMenuPositions"
              (backdropClick)="connMenuOpen.set(false)"
              (detach)="connMenuOpen.set(false)"
            >
              <div class="w-72 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-xl">
                <div class="space-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-3 py-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate font-mono text-[11px] font-semibold">
                      {{ sess.username }}&#64;{{ sess.label }}
                    </span>
                    <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                      {{ sess.engine }}
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                    <span>Version: <strong class="font-mono text-[var(--text-primary)]">{{ sess.serverVersion || '-' }}</strong></span>
                    @if (configService.config(); as cfg) {
                      <span>Mode: <strong class="font-mono uppercase text-[var(--text-primary)]">{{ cfg.mode }}</strong></span>
                    }
                  </div>
                </div>

                <div class="p-1">
                  <button
                    type="button"
                    (click)="openConnectionManager()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucidePlug [size]="14" class="text-[var(--text-muted)]"></svg>
                    <span>Manage Connections...</span>
                  </button>
                  <button
                    type="button"
                    (click)="openDbFromMenu()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideFolderOpen [size]="14" class="text-[var(--text-muted)]"></svg>
                    <span>Open Database...</span>
                  </button>
                  <button
                    type="button"
                    (click)="openOverviewFromMenu()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideDatabase [size]="14" class="text-[var(--text-muted)]"></svg>
                    <span>Workspace Overview</span>
                  </button>
                  <button
                    type="button"
                    (click)="openTransferFromMenu()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideArrowLeftRight [size]="14" class="text-[var(--text-muted)]"></svg>
                    <span>Import / Export</span>
                  </button>
                  <button
                    type="button"
                    (click)="openAdminFromMenu()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideShield [size]="14" class="text-[var(--text-muted)]"></svg>
                    <span>Server Admin &amp; Metrics</span>
                  </button>
                </div>

                @if (connectionStore.connections().length > 0) {
                  <div class="border-t border-[var(--border-subtle)] p-1">
                    <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Switch Connection
                    </div>
                    <div class="max-h-40 space-y-0.5 overflow-y-auto">
                      @for (conn of connectionStore.connections(); track conn.id) {
                        @let isCurrent = connectionStore.activeConnectionId() === conn.id;
                        <button
                          type="button"
                          (click)="switchConnection(conn)"
                          [class.bg-[var(--bg-elevated)]]="isCurrent"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
                        >
                          <span class="flex min-w-0 items-center gap-2">
                            <span [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(conn.color)"></span>
                            <span class="truncate font-medium">{{ conn.name }}</span>
                          </span>
                          <span class="shrink-0 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                            {{ isCurrent ? 'Active' : conn.engine }}
                          </span>
                        </button>
                      }
                    </div>
                  </div>
                }

                <div class="border-t border-[var(--border-subtle)] p-1">
                  <button
                    type="button"
                    (click)="disconnect()"
                    class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <svg lucideLogOut [size]="14"></svg>
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>
            </ng-template>
          } @else {
            <span class="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <span class="h-2 w-2 rounded-full bg-slate-400"></span>
              <span>Not connected</span>
            </span>
            @if (configService.config(); as cfg) {
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {{ cfg.mode }}
              </span>
            }
          }
        </div>

        @if (!authService.connected() && !authService.checking()) {
          <button
            type="button"
            ngToolbarWidget
            (click)="connectionStore.requestOpenManager()"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)]"
          >
            <svg lucidePlug [size]="13"></svg>
            <span>Connections</span>
          </button>
        }

        <!-- Center: Search Trigger -->
        @if (authService.connected()) {
          <button
            type="button"
            ngToolbarWidget
            (click)="openPalette()"
            class="hidden h-7 w-56 items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-xs text-[var(--text-muted)] hover:border-[var(--accent)]/50 hover:text-[var(--text-primary)] md:inline-flex lg:w-72"
          >
            <span class="flex items-center gap-1.5 truncate">
              <svg lucideSearch [size]="13"></svg>
              <span class="truncate">Search tables, commands...</span>
            </span>
            <kbd class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1 font-mono text-[10px]">
              ⌘K
            </kbd>
          </button>
        }

        <!-- Right: Compact Actions + Adjacent Panel Toggles -->
        @if (authService.connected()) {
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              ngToolbarWidget
              (click)="openPalette()"
              title="Quick Search (Cmd/Ctrl+K)"
              aria-label="Quick Search"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] md:hidden"
            >
              <svg lucideSearch [size]="14"></svg>
            </button>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
              title="New SQL Query"
              class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <svg lucidePlus [size]="13"></svg>
              <span class="hidden sm:inline">SQL</span>
            </button>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.openTransferTab(schemaStore.activeDatabase() || undefined)"
              title="Import / Export"
              aria-label="Import and Export"
              class="hidden h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] sm:inline-flex"
            >
              <svg lucideArrowLeftRight [size]="14"></svg>
            </button>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.openAdminTab()"
              title="Server Admin & Metrics"
              aria-label="Server Admin and Metrics"
              class="hidden h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 hover:bg-[var(--bg-elevated)] sm:inline-flex"
            >
              <svg lucideShield [size]="14"></svg>
            </button>

            <span class="h-4 w-px bg-[var(--border-subtle)]" aria-hidden="true"></span>

            <!-- Adjacent Panel Toggle Pair -->
            <div
              role="group"
              aria-label="Panel visibility toggles"
              class="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-0.5"
            >
              <button
                type="button"
                ngToolbarWidget
                (click)="workspace.toggleLeftPanel()"
                [attr.aria-expanded]="workspace.leftPanelOpen()"
                [class.bg-[var(--bg-panel)]]="workspace.leftPanelOpen()"
                [class.text-[var(--accent)]]="workspace.leftPanelOpen()"
                [class.shadow-2xs]="workspace.leftPanelOpen()"
                [class.text-[var(--text-muted)]]="!workspace.leftPanelOpen()"
                aria-label="Toggle left sidebar"
                title="Toggle left sidebar (Schema)"
                class="inline-flex h-6 w-7 items-center justify-center rounded transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <svg lucidePanelLeft [size]="14"></svg>
              </button>
              <button
                type="button"
                ngToolbarWidget
                (click)="workspace.toggleRightPanel()"
                [attr.aria-expanded]="workspace.rightPanelOpen()"
                [class.bg-[var(--bg-panel)]]="workspace.rightPanelOpen()"
                [class.text-[var(--accent)]]="workspace.rightPanelOpen()"
                [class.shadow-2xs]="workspace.rightPanelOpen()"
                [class.text-[var(--text-muted)]]="!workspace.rightPanelOpen()"
                aria-label="Toggle right panel"
                title="Toggle right panel (Row Inspector)"
                class="inline-flex h-6 w-7 items-center justify-center rounded transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
              >
                <svg lucidePanelRight [size]="14"></svg>
              </button>
            </div>
          </div>
        }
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
          @if (workspace.leftPanelOpen()) {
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
                          class="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] hover:bg-black/10 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
                        >
                          <svg lucideX [size]="12"></svg>
                        </button>
                      }
                    </div>
                  }
                </div>

                <button
                  type="button"
                  (click)="workspace.addSqlTab(schemaStore.activeDatabase() || undefined)"
                  class="ml-2 inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85"
                >
                  <svg lucidePlus [size]="13"></svg>
                  <span>New SQL</span>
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

          @if (workspace.rightPanelOpen() && !isActiveTabTable()) {
            <aside
              aria-label="Right row inspector panel"
              [style.width.px]="workspace.rightPanelWidth()"
              class="flex shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs"
            >
              <div class="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1.5">
                <span class="font-semibold">Row Inspector</span>
                <button
                  type="button"
                  (click)="workspace.rightPanelOpen.set(false)"
                  aria-label="Close right panel"
                  class="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  <svg lucideX [size]="14"></svg>
                </button>
              </div>
              <div class="p-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
                Open a table and click any row to inspect and edit its fields vertically.
              </div>
            </aside>
          }
        </div>

        <app-database-dialogs />
        <app-command-palette #palette />
      }
      <app-connection-manager-dialog />
    </div>
  `,
})
export class ShellComponent {
  readonly configService = inject(ConfigService);
  readonly authService = inject(AuthService);
  readonly connectionStore = inject(ConnectionStoreService);
  readonly schemaStore = inject(SchemaStoreService);
  readonly workspace = inject(WorkspaceService);

  private readonly paletteRef = viewChild<CommandPaletteComponent>('palette');
  readonly connMenuOpen = signal(false);
  readonly connMenuPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  ];

  readonly isActiveTabTable = computed(() => {
    const id = this.workspace.activeTabId();
    return this.workspace.tabs().find((t) => t.id === id)?.kind === 'table';
  });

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

  toggleConnMenu(): void {
    this.connMenuOpen.update((open) => !open);
  }

  connColorClass(color: ConnectionColor): string {
    return CONNECTION_COLOR_CLASSES[color] ?? CONNECTION_COLOR_CLASSES.blue;
  }

  openConnectionManager(targetId?: string): void {
    this.connMenuOpen.set(false);
    this.connectionStore.requestOpenManager(targetId);
  }

  async switchConnection(conn: SavedConnection): Promise<void> {
    this.connMenuOpen.set(false);
    if (this.connectionStore.activeConnectionId() === conn.id && this.authService.connected()) {
      return;
    }
    const sshQuick =
      !conn.ssh?.enabled ||
      conn.ssh.authMethod === 'key_file' ||
      conn.ssh.authMethod === 'agent' ||
      conn.ssh.hasSavedSecret === true;
    const hasPassword = conn.hasSavedPassword === true || conn.rememberPassword === true;
    const canQuickConnect = sshQuick && hasPassword;
    if (!canQuickConnect) {
      this.connectionStore.requestOpenManager(conn.id);
      return;
    }

    const ok = await this.authService.login(buildLoginRequest(conn));
    if (!ok) {
      this.connectionStore.requestOpenManager(conn.id);
      return;
    }
    await this.connectionStore.markUsed(conn.id);
    this.schemaStore.reset();
    this.workspace.resetOnDisconnect();
    const preferred = this.authService.session()?.database || conn.database || undefined;
    await this.schemaStore.loadDatabases(preferred);
  }

  openDbFromMenu(): void {
    this.connMenuOpen.set(false);
    this.schemaStore.requestOpenDbDialog();
  }

  openOverviewFromMenu(): void {
    this.connMenuOpen.set(false);
    this.workspace.activeTabId.set('overview');
  }

  openTransferFromMenu(): void {
    this.connMenuOpen.set(false);
    this.workspace.openTransferTab(this.schemaStore.activeDatabase() || undefined);
  }

  openAdminFromMenu(): void {
    this.connMenuOpen.set(false);
    this.workspace.openAdminTab();
  }

  openPalette(): void {
    this.paletteRef()?.open();
  }

  closeTab(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.workspace.closeTab(id);
  }

  async disconnect(): Promise<void> {
    this.connMenuOpen.set(false);
    await this.authService.logout();
    this.connectionStore.setActiveConnectionId(null);
    this.schemaStore.reset();
    this.workspace.resetOnDisconnect();
  }
}
