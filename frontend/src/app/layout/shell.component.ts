import { TabContent, TabPanel, Tabs } from '@angular/aria/tabs';
import { Toolbar, ToolbarWidget } from '@angular/aria/toolbar';
import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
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
import { RouterOutlet } from '@angular/router';
import {
  LucideArrowLeftRight,
  LucideChevronDown,
  LucideCircleAlert,
  LucideDatabase,
  LucideFolderOpen,
  LucideLock,
  LucideLogOut,
  LucideMoon,
  LucidePanelLeft,
  LucidePanelRight,
  LucidePlug,
  LucideRefreshCw,
  LucideSearch,
  LucideShield,
  LucideSun,
  LucideWifiOff,
  LucideX,
} from '@lucide/angular';
import {
  SessionInfo,
  savedConnectionPersistenceKey,
  sessionPersistenceKey,
} from '../core/models/session.model';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import { DevApiService } from '../core/services/dev-api.service';
import {
  CONNECTION_COLOR_CLASSES,
  ConnectionColor,
  ConnectionStoreService,
  SavedConnection,
  buildLoginRequest,
} from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { ThemeService } from '../core/services/theme.service';
import { WorkspaceService } from '../core/services/workspace.service';
import { WorkspaceRouteSyncService } from '../core/routing/workspace-route-sync.service';
import { DbEngineIconComponent } from '../shared/db-engine-icon.component';
import { AdminTabComponent } from '../features/admin/admin-tab.component';
import { ConnectionManagerDialogComponent } from '../features/connections/connection-manager-dialog.component';
import { DatabaseOverviewComponent } from '../features/database-overview/database-overview.component';
import { DevApiTabComponent } from '../features/dev-api/dev-api-tab.component';
import { DatabaseDialogsComponent } from '../features/explorer/database-dialogs.component';
import { SchemaExplorerComponent } from '../features/explorer/schema-explorer.component';
import { CommandPaletteComponent } from '../features/search/command-palette.component';
import { ServerOverviewComponent } from '../features/server-overview/server-overview.component';
import { SqlTabComponent } from '../features/sql-editor/sql-tab.component';
import { ProgrammableViewerComponent } from '../features/structure/programmable-viewer.component';
import { TableDesignerComponent } from '../features/structure/table-designer.component';
import { TableBrowserComponent } from '../features/table-browser/table-browser.component';
import { TransferTabComponent } from '../features/transfer/transfer-tab.component';
import { MenuBarComponent } from './menu-bar.component';
import { WorkspaceTabBarComponent } from './workspace-tab-bar.component';

@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Tabs,
    TabPanel,
    TabContent,
    Toolbar,
    ToolbarWidget,
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    FormsModule,
    RouterOutlet,
    SchemaExplorerComponent,
    ServerOverviewComponent,
    DatabaseOverviewComponent,
    DatabaseDialogsComponent,
    TableBrowserComponent,
    TableDesignerComponent,
    ProgrammableViewerComponent,
    TransferTabComponent,
    AdminTabComponent,
    DevApiTabComponent,
    ConnectionManagerDialogComponent,
    CommandPaletteComponent,
    MenuBarComponent,
    WorkspaceTabBarComponent,
    SqlTabComponent,
    DbEngineIconComponent,
    LucidePanelLeft,
    LucidePanelRight,
    LucidePlug,
    LucideRefreshCw,
    LucideSearch,
    LucideArrowLeftRight,
    LucideShield,
    LucideLogOut,
    LucideMoon,
    LucideSun,
    LucideWifiOff,
    LucideX,
    LucideChevronDown,
    LucideCircleAlert,
    LucideDatabase,
    LucideFolderOpen,
    LucideLock,
  ],
  template: `
    <div class="flex h-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <!-- Unified Top Bar (Option 3: Ultra-Minimal Chrome) -->
      <header
        aria-label="Bayan top bar"
        class="relative z-30 grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 shadow-[var(--shadow-xs)]"
      >
        <!-- Left: Brand + Clickable Connection Switcher -->
        <div class="flex min-w-0 items-center gap-2 justify-self-start">
          <div
            [title]="'Bayan' + (configService.config()?.version ? ' v' + configService.config()!.version : '')"
            class="flex shrink-0 items-center gap-1.5"
          >
            <span class="inline-flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-indigo-500 via-blue-500 to-cyan-500 text-white shadow-xs">
              <svg
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <ellipse cx="11.5" cy="5.2" rx="5.5" ry="2.2" />
                <path d="M6 5.2v13.6" />
                <path d="M17 5.2v3.3c0 1.6-1.2 2.8-2.8 3.2" />
                <path d="M6 11.2c2.5 1.1 5.8 1.2 8.5.5" />
                <path d="M14.2 11.7c2.4.5 3.8 2 3.8 3.9 0 2.3-2.5 3.9-6.5 3.9-2.2 0-4.2-.3-5.5-.7" />
              </svg>
            </span>
            @if (!authService.connected()) {
              <span class="text-xs font-semibold tracking-tight">Bayan</span>
            }
          </div>

          @if (authService.session(); as sess) {
            <button
              type="button"
              cdkOverlayOrigin
              #connOrigin="cdkOverlayOrigin"
              (click)="toggleConnMenu()"
              [attr.aria-expanded]="connMenuOpen()"
              title="Switch connection & actions (Cmd/Ctrl+Shift+K)"
              class="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-transparent bg-[var(--bg-elevated)]/55 px-2 text-xs transition-colors hover:border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <span
                [class]="
                  'h-2 w-2 shrink-0 rounded-full ' +
                  (connectionLostMessage()
                    ? 'animate-pulse bg-rose-500'
                    : connColorClass(activeSessionColor()))
                "
              ></span>
              <app-db-engine-icon [engine]="sess.engine" [size]="14" class="shrink-0" />
              <span class="max-w-44 truncate font-mono text-[11px] font-medium xl:max-w-56">
                {{ sessionDisplayLabel(sess) }}
              </span>
              @if (connectionLostMessage()) {
                <span class="inline-flex shrink-0 items-center rounded bg-rose-500/15 px-1.5 py-0.2 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                  Disconnected
                </span>
              }
              @if (schemaStore.activeDatabase()) {
                <span class="hidden max-w-24 truncate font-mono text-[11px] text-[var(--text-muted)] xl:inline">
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
              (backdropClick)="closeConnMenu()"
              (detach)="closeConnMenu()"
            >
              <div class="w-80 overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)]">
                <!-- Current Session Header -->
                <div class="space-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 px-3 py-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="flex min-w-0 items-center gap-1.5">
                      <span [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(activeSessionColor())"></span>
                      <span class="truncate font-mono text-[11px] font-semibold">
                        {{ sess.label }}
                      </span>
                    </span>
                    <div class="flex shrink-0 items-center gap-1">
                      @if (sess.sshEnabled) {
                        <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          SSH
                        </span>
                      }
                      <span class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                        <app-db-engine-icon [engine]="sess.engine" [size]="12" />
                        <span>{{ sess.engine }}</span>
                      </span>
                    </div>
                  </div>
                  <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {{ sessionSubLabel(sess) }}
                  </div>
                  <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                    <span>Version: <strong class="font-mono text-[var(--text-primary)]">{{ sess.serverVersion || '-' }}</strong></span>
                    @if (configService.config(); as cfg) {
                      <span>Mode: <strong class="font-mono uppercase text-[var(--text-primary)]">{{ cfg.mode }}</strong></span>
                    }
                  </div>
                </div>

                <!-- Search / Filter -->
                <div class="border-b border-[var(--border-subtle)] px-2.5 py-2">
                  <div class="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 focus-within:border-[var(--accent)]">
                    <svg lucideSearch [size]="12" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <input
                      #connFilterInput
                      [ngModel]="connSearch()"
                      (ngModelChange)="onConnSearchChange($event)"
                      (keydown)="onConnFilterKeydown($event)"
                      name="connSwitcherSearch"
                      type="text"
                      placeholder="Switch connection..."
                      aria-label="Filter saved connections"
                      class="w-full bg-transparent text-xs outline-none placeholder:text-[var(--text-muted)]"
                    />
                    <kbd class="shrink-0 rounded border border-[var(--border-subtle)] px-1 font-mono text-[9px] text-[var(--text-muted)]">
                      Esc
                    </kbd>
                  </div>
                </div>

                <!-- Inline Switch Error -->
                @if (switchError(); as err) {
                  <div class="flex items-start gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-700 dark:text-red-300">
                    <svg lucideCircleAlert [size]="13" class="mt-0.5 shrink-0"></svg>
                    <div class="min-w-0 flex-1 break-words">{{ err.message }}</div>
                    <div class="flex shrink-0 items-center gap-1">
                      @if (err.connectionId) {
                        <button
                          type="button"
                          (click)="openConnectionManager(err.connectionId)"
                          class="rounded border border-red-500/40 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-red-500/15"
                        >
                          Edit
                        </button>
                      }
                      <button
                        type="button"
                        (click)="switchError.set(null)"
                        aria-label="Dismiss switch error"
                        class="rounded p-0.5 hover:bg-red-500/15"
                      >
                        <svg lucideX [size]="11"></svg>
                      </button>
                    </div>
                  </div>
                }

                <!-- Saved Connections List -->
                <div class="max-h-64 overflow-y-auto p-1">
                  <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Switch Connection ({{ filteredSavedConnections().length }})
                  </div>
                  @if (filteredSavedConnections().length > 0) {
                    <div class="space-y-0.5">
                      @for (conn of filteredSavedConnections(); track conn.id; let idx = $index) {
                        @let isCurrent = connectionStore.activeConnectionId() === conn.id;
                        @let isHighlighted = highlightedConnIdx() === idx;
                        @let dbCount = savedOpenedDbCount(conn);
                        @let busy = switchingConnectionId() === conn.id;
                        <button
                          type="button"
                          (click)="switchConnection(conn)"
                          (mouseenter)="highlightedConnIdx.set(idx)"
                          [disabled]="authService.loggingIn()"
                          [class.bg-[var(--bg-elevated)]]="isCurrent || isHighlighted"
                          class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-60"
                        >
                          <div class="flex min-w-0 items-center gap-2">
                            <span [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(conn.color)"></span>
                            <app-db-engine-icon [engine]="conn.engine" [size]="15" class="shrink-0" />
                            <div class="min-w-0">
                              <div class="flex items-center gap-1.5">
                                <span class="truncate font-medium">{{ conn.name }}</span>
                                @if (conn.ssh?.enabled) {
                                  <span class="shrink-0 rounded bg-[var(--bg-app)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]">
                                    SSH
                                  </span>
                                }
                              </div>
                              <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                                @if (conn.engine === 'sqlite') {
                                  {{ conn.database || ':memory:' }}
                                } @else {
                                  {{ conn.username }}&#64;{{ savedHostLabel(conn) }}
                                }
                              </div>
                            </div>
                          </div>
                          <div class="flex shrink-0 items-center gap-1">
                            @if (dbCount > 0) {
                              <span
                                [title]="dbCount + ' saved opened database(s)'"
                                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]"
                              >
                                {{ dbCount }} DB
                              </span>
                            }
                            @if (isCurrent) {
                              <span class="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                                Active
                              </span>
                            } @else {
                              <span class="font-mono text-[10px] uppercase text-[var(--text-muted)]">
                                {{ busy ? '...' : conn.engine }}
                              </span>
                            }
                          </div>
                        </button>
                      }
                    </div>
                  } @else {
                    <div class="px-3 py-3 text-center text-[11px] text-[var(--text-muted)]">
                      {{ connectionStore.connections().length === 0 ? 'No saved connections yet.' : 'No matching connections.' }}
                    </div>
                  }
                </div>

                <!-- Compact Workspace Actions -->
                <div class="grid grid-cols-2 gap-0.5 border-t border-[var(--border-subtle)] p-1">
                  <button
                    type="button"
                    (click)="openConnectionManager()"
                    class="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucidePlug [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">Manage...</span>
                  </button>
                  <button
                    type="button"
                    (click)="openDbFromMenu()"
                    class="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideFolderOpen [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">Open DB...</span>
                  </button>
                  <button
                    type="button"
                    (click)="openTransferFromMenu()"
                    class="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideArrowLeftRight [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">Import / Export</span>
                  </button>
                  <button
                    type="button"
                    (click)="openAdminFromMenu()"
                    class="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideShield [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">Server Admin</span>
                  </button>
                  <button
                    type="button"
                    (click)="openOverviewFromMenu()"
                    class="col-span-2 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] hover:bg-[var(--bg-elevated)]"
                  >
                    <svg lucideDatabase [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                    <span class="truncate">Workspace Overview</span>
                  </button>
                </div>

                <!-- Footer Disconnect -->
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

        <!-- Center: True-Centered Search Trigger / Disconnected Action -->
        <div class="flex items-center justify-self-center">
          @if (authService.connected()) {
            <button
              type="button"
              data-testid="top-bar-search-btn"
              (click)="openPalette()"
              class="hidden h-7 w-64 items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]/80 px-2.5 text-xs text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-app)] hover:text-[var(--text-primary)] md:inline-flex lg:w-80 xl:w-96"
            >
              <span class="flex items-center gap-1.5 truncate">
                <svg lucideSearch [size]="13" class="shrink-0"></svg>
                <span class="truncate">Search tables, commands...</span>
              </span>
              <kbd class="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1 font-mono text-[10px]">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              (click)="openPalette()"
              title="Quick Search (Cmd/Ctrl+K)"
              aria-label="Quick Search"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] md:hidden"
            >
              <svg lucideSearch [size]="14"></svg>
            </button>
          } @else if (!authService.checking()) {
            <button
              type="button"
              (click)="connectionStore.requestOpenManager()"
              class="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <svg lucidePlug [size]="13"></svg>
              <span>Connections</span>
            </button>
          }
        </div>

        <!-- Right: Borderless Utility Controls + App Menu -->
        <div
          ngToolbar
          orientation="horizontal"
          aria-label="Utility controls"
          class="flex shrink-0 items-center gap-1 justify-self-end"
        >
          <button
            type="button"
            ngToolbarWidget
            data-testid="top-bar-theme-toggle"
            (click)="themeService.toggle()"
            [attr.aria-label]="themeService.isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
            [title]="themeService.isDark() ? 'Switch to light theme' : 'Switch to dark theme'"
            class="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            @if (themeService.isDark()) {
              <svg lucideSun [size]="14"></svg>
            } @else {
              <svg lucideMoon [size]="14"></svg>
            }
          </button>

          @if (authService.connected()) {
            @if (devApiService && devApiService.activeCount() > 0) {
              <button
                type="button"
                ngToolbarWidget
                data-testid="top-bar-dev-api-pill"
                (click)="workspace.openDevApiTab()"
                title="Open running Dev API endpoints"
                class="inline-flex h-6 items-center gap-1.5 rounded-full border border-teal-500/35 bg-teal-500/12 px-2 text-[10px] font-semibold text-teal-700 hover:bg-teal-500/20 dark:text-teal-300"
              >
                <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-teal-500"></span>
                <span>API ({{ devApiService.activeCount() }})</span>
              </button>
            }

            <span class="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" aria-hidden="true"></span>

            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.toggleLeftPanel()"
              [attr.aria-expanded]="workspace.leftPanelOpen()"
              [class.bg-[var(--accent)]/12]="workspace.leftPanelOpen()"
              [class.text-[var(--accent)]]="workspace.leftPanelOpen()"
              [class.text-[var(--text-muted)]]="!workspace.leftPanelOpen()"
              aria-label="Toggle left sidebar"
              title="Toggle left sidebar (Schema)"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <svg lucidePanelLeft [size]="14"></svg>
            </button>
            <button
              type="button"
              ngToolbarWidget
              (click)="workspace.toggleRightPanel()"
              [attr.aria-expanded]="workspace.rightPanelOpen()"
              [class.bg-[var(--accent)]/12]="workspace.rightPanelOpen()"
              [class.text-[var(--accent)]]="workspace.rightPanelOpen()"
              [class.text-[var(--text-muted)]]="!workspace.rightPanelOpen()"
              aria-label="Toggle right panel"
              title="Toggle right panel (Row Inspector)"
              class="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <svg lucidePanelRight [size]="14"></svg>
            </button>

            <span class="mx-0.5 h-3.5 w-px shrink-0 bg-[var(--border-subtle)]" aria-hidden="true"></span>
          }

          <app-menu-bar
            (openSearch)="openPalette()"
            (openConnectionSwitcher)="openConnMenu()"
            (disconnect)="disconnect()"
          />
        </div>
      </header>

      @if (authService.connected() && connectionLostMessage(); as lostMsg) {
        <div
          role="alert"
          data-testid="connection-lost-banner"
          class="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-xs text-rose-800 dark:text-rose-200"
        >
          <div class="flex min-w-0 items-center gap-2">
            <svg lucideWifiOff [size]="14" class="shrink-0 text-rose-600 dark:text-rose-400"></svg>
            <span class="shrink-0 font-semibold">Connection lost</span>
            <span class="min-w-0 truncate font-mono text-[11px] opacity-90" [title]="lostMsg">
              {{ lostMsg }}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="reconnect-btn"
              (click)="reconnectNow()"
              [disabled]="authService.reconnecting?.() ?? false"
              class="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <svg lucideRefreshCw [size]="11" [class.animate-spin]="authService.reconnecting?.() ?? false"></svg>
              <span>{{ (authService.reconnecting?.() ?? false) ? 'Reconnecting...' : 'Reconnect' }}</span>
            </button>
            <button
              type="button"
              (click)="openConnectionManager(authService.session()?.connectionId)"
              class="h-6 whitespace-nowrap rounded border border-rose-500/35 bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              Edit Connection
            </button>
            <button
              type="button"
              (click)="authService.clearConnectionLost?.()"
              aria-label="Dismiss connection lost banner"
              class="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-rose-500/15"
            >
              <svg lucideX [size]="13"></svg>
            </button>
          </div>
        </div>
      }

      <!-- Body -->
      @if (authService.checking()) {
        <div class="flex flex-1 items-center justify-center text-sm text-[var(--text-muted)]">
          Checking session...
        </div>
      } @else if (!authService.connected()) {
        <main class="flex min-h-0 flex-1 items-center justify-center p-6">
          <div class="flex max-w-sm flex-col items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 text-center shadow-[var(--shadow-md)]">
            <span class="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent)] text-base font-bold text-white shadow-sm dark:text-slate-950">
              W
            </span>
            <h1 class="text-base font-semibold tracking-tight">Not connected to a database</h1>
            <p class="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Open the Connection Manager to connect to a MySQL, MariaDB, or PostgreSQL server.
            </p>
            <button
              type="button"
              (click)="connectionStore.requestOpenManager()"
              class="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              <svg lucidePlug [size]="14"></svg>
              <span>Connect to Database</span>
            </button>
          </div>
        </main>
      } @else {
        @for (activeSid of workspaceSessionIds(); track activeSid) {
          <div class="flex min-h-0 flex-1 overflow-hidden">
          @if (workspace.leftPanelOpen()) {
            <aside
              aria-label="Database schema explorer"
              class="relative z-10 flex w-72 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[var(--shadow-sidebar-right)]"
            >
              <app-schema-explorer class="h-full" />
            </aside>
          }

          <main class="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div ngTabs class="flex min-h-0 flex-1 flex-col">
              <app-workspace-tab-bar />

              <!-- Tab Panels -->
              <div class="min-h-0 flex-1 overflow-hidden">
                @if (workspace.tabs().length === 0 || !workspace.activeTabId()) {
                  <app-server-overview />
                }
                @if (workspace.tabs().length > 0) {
                  <div [class.hidden]="!workspace.activeTabId()" class="h-full overflow-hidden">
                  @for (tab of workspace.tabs(); track tab.id) {
                    <div
                      ngTabPanel
                      [value]="tab.id"
                      [preserveContent]="true"
                      class="h-full overflow-hidden"
                    >
                      <ng-template ngTabContent>
                        @if (tab.kind === 'overview') {
                          <app-server-overview [tabId]="tab.id" />
                        } @else if (tab.kind === 'database' && tab.database) {
                          <app-database-overview [tabId]="tab.id" [database]="tab.database" />
                        } @else if (tab.kind === 'table' && tab.database && tab.table) {
                          <app-table-browser
                            [tabId]="tab.id"
                            [database]="tab.database"
                            [schemaName]="tab.schema ?? ''"
                            [table]="tab.table"
                            [initialSubView]="tab.initialSubView"
                            [savedFilterId]="tab.savedFilterId"
                            [savedFilterApplySeq]="tab.savedFilterApplySeq ?? 0"
                          />
                        } @else if (tab.kind === 'create-table' && tab.database) {
                          <app-table-designer
                            [tabId]="tab.id"
                            [database]="tab.database"
                            [schemaName]="tab.schema ?? ''"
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
                            [schemaName]="tab.schema ?? ''"
                            [tableName]="tab.table ?? ''"
                            [kind]="tab.programmableKind"
                            [name]="tab.programmableName"
                          />
                        } @else if (tab.kind === 'transfer') {
                          <app-transfer-tab
                            [initialDatabase]="tab.database"
                            [initialSchema]="tab.schema"
                            [initialTable]="tab.table"
                            [initialTables]="tab.tables"
                            [initialMode]="tab.transferMode"
                          />
                        } @else if (tab.kind === 'admin') {
                          <app-admin-tab [initialSubView]="tab.adminSubView" />
                        } @else if (tab.kind === 'dev-api') {
                          <app-dev-api-tab
                            [initialDatabase]="tab.database"
                            [initialSchema]="tab.schema"
                            [initialEndpointId]="tab.devApiEndpointId"
                            [initialDashboardTab]="tab.devApiDashboardTab"
                          />
                        } @else {
                          <app-sql-tab
                            [sql]="tab.sql ?? ''"
                            [database]="tab.database"
                            [schemaName]="tab.schema"
                            (sqlChange)="workspace.updateSql(tab.id, $event)"
                            (databaseChange)="workspace.updateSqlDatabase(tab.id, $event)"
                            (schemaChange)="workspace.updateSqlSchema(tab.id, $event)"
                          />
                        }
                      </ng-template>
                    </div>
                  }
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
      }
      <app-connection-manager-dialog />
      <router-outlet />
    </div>
  `,
})
export class ShellComponent {
  readonly configService = inject(ConfigService);
  readonly authService = inject(AuthService);
  readonly devApiService = inject(DevApiService, { optional: true });
  readonly connectionStore = inject(ConnectionStoreService);
  readonly schemaStore = inject(SchemaStoreService);
  readonly themeService = inject(ThemeService);
  readonly workspace = inject(WorkspaceService);
  private readonly routeSync = inject(WorkspaceRouteSyncService);

  private readonly paletteRef = viewChild<CommandPaletteComponent>('palette');
  private readonly connFilterInputRef = viewChild<ElementRef<HTMLInputElement>>('connFilterInput');
  private readonly syncedSessionId = signal<string | null>(null);
  private syncedPersistenceKey: string | null = null;
  readonly workspaceMountKey = signal<string | null>(null);
  private hasAutoOpenedModal = false;

  readonly workspaceSessionIds = computed(() => {
    const key = this.workspaceMountKey();
    return key ? [key] : [];
  });

  readonly connectionLostMessage = computed(() => this.authService.connectionLost?.() ?? null);

  readonly connMenuOpen = signal(false);
  readonly connSearch = signal('');
  readonly highlightedConnIdx = signal(0);
  readonly switchingConnectionId = signal<string | null>(null);
  readonly switchError = signal<{ connectionId?: string; message: string } | null>(null);
  readonly connMenuPositions: ConnectedPosition[] = [
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  ];

  readonly isActiveTabTable = computed(() => {
    const id = this.workspace.activeTabId();
    return this.workspace.tabs().find((t) => t.id === id)?.kind === 'table';
  });

  readonly activeSessionColor = computed<ConnectionColor>(() => {
    const sess = this.authService.session();
    return sess ? this.sessionColor(sess) : 'emerald';
  });

  readonly filteredSavedConnections = computed(() => {
    const q = this.connSearch().trim().toLowerCase();
    const isLocal = this.configService.config()?.mode === 'local';
    const list = this.connectionStore
      .connections()
      .filter((c) => isLocal || c.engine !== 'sqlite');
    if (!q) {
      return list;
    }
    return list.filter((c) =>
      `${c.name} ${c.username} ${c.host ?? ''} ${c.socket ?? ''} ${c.database ?? ''} ${c.engine}`
        .toLowerCase()
        .includes(q)
    );
  });

  constructor() {
    effect(() => {
      const checking = this.authService.checking();
      const sess = this.authService.session();
      const cfgLoading = this.configService.loading();

      untracked(() => {
        if (sess) {
          this.hasAutoOpenedModal = false;
        } else if (!checking && !this.hasAutoOpenedModal) {
          this.hasAutoOpenedModal = true;
          this.connectionStore.requestOpenManager();
        }

        if (!sess) {
          if (this.syncedSessionId() !== null) {
            this.syncedSessionId.set(null);
            this.syncedPersistenceKey = null;
            this.workspaceMountKey.set(null);
            this.schemaStore.reset();
            this.devApiService?.reset();
            this.routeSync.onDisconnected(false);
            this.workspace.resetOnDisconnect();
            this.connectionStore.setActiveConnectionId(null);
          }
          return;
        }

        if (cfgLoading) {
          return;
        }

        if (sess.id !== this.syncedSessionId()) {
          const nextKey = sessionPersistenceKey(sess);
          if (this.syncedPersistenceKey !== null && nextKey === this.syncedPersistenceKey) {
            // Same connection reconnected with a new session ID: preserve open workspace tabs.
            this.syncedSessionId.set(sess.id);
            this.connectionStore.setActiveConnectionId(sess.connectionId ?? null);
            this.devApiService?.reset();
            if (this.schemaStore.databases().length === 0) {
              void this.schemaStore.loadDatabases(sess.database || undefined);
            }
          } else {
            const isInitialLoad = this.syncedPersistenceKey === null;
            this.devApiService?.reset();
            this.workspace.activateSession(nextKey);
            this.syncedPersistenceKey = nextKey;
            this.workspaceMountKey.set(sess.id);
            this.connectionStore.setActiveConnectionId(sess.connectionId ?? null);
            void this.schemaStore.activateSession(
              sess.id,
              nextKey,
              sess.database || undefined
            );
            this.syncedSessionId.set(sess.id);
            this.routeSync.onSessionActivated({
              isInitialLoad,
              serverName: this.activeServerName(),
            });
          }
        }
      });
    });
  }

  @HostListener('document:keydown', ['$event'])
  onGlobalKeydown(event: KeyboardEvent): void {
    if (
      (event.metaKey || event.ctrlKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === 'k' &&
      this.authService.connected()
    ) {
      event.preventDefault();
      if (this.connMenuOpen()) {
        this.closeConnMenu();
      } else {
        this.openConnMenu();
      }
    }
  }

  openConnMenu(): void {
    this.connSearch.set('');
    this.highlightedConnIdx.set(0);
    this.switchError.set(null);
    this.connMenuOpen.set(true);
    setTimeout(() => this.connFilterInputRef()?.nativeElement.focus());
  }

  closeConnMenu(): void {
    this.connMenuOpen.set(false);
    this.switchError.set(null);
  }

  toggleConnMenu(): void {
    if (this.connMenuOpen()) {
      this.closeConnMenu();
    } else {
      this.openConnMenu();
    }
  }

  onConnSearchChange(val: string): void {
    this.connSearch.set(val);
    this.highlightedConnIdx.set(0);
  }

  onConnFilterKeydown(event: KeyboardEvent): void {
    const savedList = this.filteredSavedConnections();
    const total = savedList.length;

    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeConnMenu();
      return;
    }
    if (total === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.highlightedConnIdx.update((i) => (i + 1) % total);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.highlightedConnIdx.update((i) => (i - 1 + total) % total);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = savedList[this.highlightedConnIdx()];
      if (target) {
        void this.switchConnection(target);
      }
    }
  }

  connColorClass(color: ConnectionColor): string {
    return CONNECTION_COLOR_CLASSES[color] ?? CONNECTION_COLOR_CLASSES.blue;
  }

  sessionColor(sess: SessionInfo): ConnectionColor {
    if (sess.connectionId) {
      const saved = this.connectionStore.getById(sess.connectionId);
      if (saved) {
        return saved.color;
      }
    }
    return 'emerald';
  }

  sessionDisplayLabel(sess: SessionInfo): string {
    if (sess.engine === 'sqlite' || !sess.username) {
      return sess.label;
    }
    return `${sess.username}@${sess.label}`;
  }

  sessionSubLabel(sess: SessionInfo): string {
    if (sess.engine === 'sqlite') {
      return sess.database || sess.label;
    }
    return `${sess.username}@${this.connHostLabel(sess)}`;
  }

  connHostLabel(sess: SessionInfo): string {
    if (sess.engine === 'sqlite') {
      return sess.database || sess.label || ':memory:';
    }
    if (sess.socket) {
      return sess.socket;
    }
    const defPort = sess.engine === 'postgres' ? 5432 : 3306;
    return `${sess.host || '127.0.0.1'}:${sess.port || defPort}`;
  }

  savedHostLabel(conn: SavedConnection): string {
    if (conn.engine === 'sqlite') {
      return conn.database || ':memory:';
    }
    if (conn.transport === 'socket') {
      return conn.socket || 'socket';
    }
    const defPort = conn.engine === 'postgres' ? 5432 : 3306;
    return `${conn.host || '127.0.0.1'}:${conn.port || defPort}`;
  }

  savedOpenedDbCount(conn: SavedConnection): number {
    return this.schemaStore.getOpenedDatabaseCount(savedConnectionPersistenceKey(conn.id));
  }

  openConnectionManager(targetId?: string): void {
    this.closeConnMenu();
    this.connectionStore.requestOpenManager(targetId);
  }

  async switchConnection(conn: SavedConnection): Promise<void> {
    if (this.authService.loggingIn()) {
      return;
    }
    if (this.connectionStore.activeConnectionId() === conn.id && this.authService.connected()) {
      this.closeConnMenu();
      return;
    }
    this.switchError.set(null);

    const sshQuick =
      !conn.ssh?.enabled ||
      conn.ssh.authMethod === 'key_file' ||
      conn.ssh.authMethod === 'agent' ||
      conn.ssh.hasSavedSecret === true;
    const hasPassword = conn.hasSavedPassword === true || conn.rememberPassword === true;
    const canQuickConnect = conn.engine === 'sqlite' || (sshQuick && hasPassword);
    if (!canQuickConnect) {
      this.closeConnMenu();
      this.connectionStore.requestOpenManager(conn.id);
      return;
    }

    this.switchingConnectionId.set(conn.id);
    try {
      const ok = await this.authService.login(buildLoginRequest(conn));
      if (!ok) {
        this.switchError.set({
          connectionId: conn.id,
          message: this.authService.error() || `Unable to connect to "${conn.name}".`,
        });
        return;
      }
      await this.connectionStore.markUsed(conn.id);
      this.closeConnMenu();
    } finally {
      this.switchingConnectionId.set(null);
    }
  }

  openDbFromMenu(): void {
    this.closeConnMenu();
    this.schemaStore.requestOpenDbDialog();
  }

  activeServerName(): string {
    const sess = this.authService.session();
    if (sess?.connectionId) {
      const saved = this.connectionStore.getById(sess.connectionId);
      if (saved?.name) {
        return saved.name;
      }
    }
    return sess?.label || 'Server';
  }

  openOverviewFromMenu(): void {
    this.closeConnMenu();
    this.workspace.openOverviewTab(this.activeServerName());
  }

  openTransferFromMenu(): void {
    this.closeConnMenu();
    this.workspace.openTransferTab(this.schemaStore.activeDatabase() || undefined);
  }

  openAdminFromMenu(): void {
    this.closeConnMenu();
    this.workspace.openAdminTab();
  }

  openPalette(): void {
    this.paletteRef()?.open();
  }

  async reconnectNow(): Promise<void> {
    const sess = this.authService.session();
    let fallbackReq = undefined;
    if (sess?.connectionId) {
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
    const result = await this.authService.reconnect(fallbackReq);
    if (result === 'needs_credentials') {
      this.connectionStore.requestOpenManager(sess?.connectionId);
    }
  }

  async disconnect(): Promise<void> {
    this.closeConnMenu();
    await this.authService.logout();
    if (this.configService.config()?.mode === 'server') {
      this.schemaStore.clearServerModePersistedDatabases();
      this.workspace.clearServerModePersistedWorkspace();
    }
    if (!this.authService.connected()) {
      this.connectionStore.setActiveConnectionId(null);
      this.schemaStore.reset();
      this.devApiService?.reset();
      this.routeSync.onDisconnected(true);
      this.workspace.resetOnDisconnect();
    }
  }
}
