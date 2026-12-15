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
  LucideChevronDown,
  LucideCircleAlert,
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
import {
  SessionInfo,
  savedConnectionPersistenceKey,
  sessionPersistenceKey,
} from '../core/models/session.model';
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
    FormsModule,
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
    LucideCircleAlert,
    LucideDatabase,
    LucideFolderOpen,
    LucideLock,
  ],
  template: `
    <div class="flex h-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <!-- Windows-Style Top Menu Bar -->
      <app-menu-bar
        (openSearch)="openPalette()"
        (openConnectionSwitcher)="openConnMenu()"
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
              title="Switch connection & actions (Cmd/Ctrl+Shift+K)"
              class="inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-2 text-xs hover:bg-[var(--bg-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <span [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(activeSessionColor())"></span>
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
              @if (authService.sessions().length > 1) {
                <span class="rounded bg-[var(--accent)]/15 px-1 py-0.2 font-mono text-[10px] font-semibold text-[var(--accent)]">
                  {{ authService.sessions().length }} live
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
              <div class="w-80 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] shadow-xl">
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
                      <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                        {{ sess.engine }}
                      </span>
                    </div>
                  </div>
                  <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {{ sess.username }}&#64;{{ connHostLabel(sess) }}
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
                      aria-label="Filter active and saved connections"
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

                <!-- Active & Saved Connections List -->
                <div class="max-h-64 overflow-y-auto">
                  @if (filteredActiveSessions().length > 0) {
                    <div class="p-1">
                      <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Active Connections ({{ authService.sessions().length }})
                      </div>
                      <div class="space-y-0.5">
                        @for (liveSess of filteredActiveSessions(); track liveSess.id; let idx = $index) {
                          @let isCurrent = liveSess.id === sess.id;
                          @let isHighlighted = highlightedConnIdx() === idx;
                          @let dbCount = sessionOpenedDbCount(liveSess);
                          <div
                            (click)="activateLiveSession(liveSess.id)"
                            (mouseenter)="highlightedConnIdx.set(idx)"
                            [class.bg-[var(--bg-elevated)]]="isCurrent || isHighlighted"
                            class="group flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 hover:bg-[var(--bg-elevated)]"
                          >
                            <div class="flex min-w-0 items-center gap-2">
                              <span
                                [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(sessionColor(liveSess))"
                              ></span>
                              <div class="min-w-0">
                                <div class="flex items-center gap-1.5">
                                  <span class="truncate font-medium">{{ liveSess.label }}</span>
                                  @if (liveSess.sshEnabled) {
                                    <span class="shrink-0 rounded bg-[var(--bg-app)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]">
                                      SSH
                                    </span>
                                  }
                                </div>
                                <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                                  {{ liveSess.username }}&#64;{{ connHostLabel(liveSess) }}
                                </div>
                              </div>
                            </div>
                            <div class="flex shrink-0 items-center gap-1">
                              @if (dbCount > 0) {
                                <span
                                  [title]="dbCount + ' opened database(s)'"
                                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]"
                                >
                                  {{ dbCount }} DB
                                </span>
                              }
                              @if (isCurrent) {
                                <span class="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                                  Active
                                </span>
                              }
                              <button
                                type="button"
                                (click)="disconnectLiveSession($event, liveSess)"
                                [attr.aria-label]="'Disconnect ' + liveSess.label"
                                title="Disconnect this connection"
                                class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] opacity-70 hover:bg-red-500/15 hover:text-red-600 group-hover:opacity-100 dark:hover:text-red-400"
                              >
                                <svg lucideX [size]="11"></svg>
                              </button>
                            </div>
                          </div>
                        }
                      </div>
                    </div>
                  }

                  @if (availableSavedConnections().length > 0) {
                    <div
                      [class.border-t]="filteredActiveSessions().length > 0"
                      class="border-[var(--border-subtle)] p-1"
                    >
                      <div class="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Saved Connections
                      </div>
                      <div class="space-y-0.5">
                        @for (conn of availableSavedConnections(); track conn.id; let sIdx = $index) {
                          @let combinedIdx = filteredActiveSessions().length + sIdx;
                          @let isHighlighted = highlightedConnIdx() === combinedIdx;
                          @let dbCount = savedOpenedDbCount(conn);
                          @let busy = switchingConnectionId() === conn.id;
                          <button
                            type="button"
                            (click)="switchConnection(conn)"
                            (mouseenter)="highlightedConnIdx.set(combinedIdx)"
                            [disabled]="busy"
                            [class.bg-[var(--bg-elevated)]]="isHighlighted"
                            class="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-60"
                          >
                            <div class="flex min-w-0 items-center gap-2">
                              <span [class]="'h-2 w-2 shrink-0 rounded-full ' + connColorClass(conn.color)"></span>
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
                                  {{ conn.username }}&#64;{{ savedHostLabel(conn) }}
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
                              <span class="font-mono text-[10px] uppercase text-[var(--text-muted)]">
                                {{ busy ? '...' : conn.engine }}
                              </span>
                            </div>
                          </button>
                        }
                      </div>
                    </div>
                  }

                  @if (filteredActiveSessions().length === 0 && availableSavedConnections().length === 0) {
                    <div class="px-3 py-4 text-center text-[11px] text-[var(--text-muted)]">
                      No matching connections.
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
                <div class="flex items-center gap-1 border-t border-[var(--border-subtle)] p-1">
                  <button
                    type="button"
                    (click)="disconnect()"
                    class="flex flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <svg lucideLogOut [size]="14"></svg>
                    <span>Disconnect</span>
                  </button>
                  @if (authService.sessions().length > 1) {
                    <button
                      type="button"
                      (click)="disconnectAll()"
                      class="rounded-md px-2.5 py-1.5 text-[11px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      Disconnect All ({{ authService.sessions().length }})
                    </button>
                  }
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
        @for (activeSid of workspaceSessionIds(); track activeSid) {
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
        }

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
  private readonly connFilterInputRef = viewChild<ElementRef<HTMLInputElement>>('connFilterInput');
  private readonly syncedSessionId = signal<string | null>(null);

  readonly workspaceSessionIds = computed(() => {
    const id = this.syncedSessionId();
    return id ? [id] : [];
  });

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

  readonly filteredActiveSessions = computed(() => {
    const q = this.connSearch().trim().toLowerCase();
    const list = this.authService.sessions();
    if (!q) {
      return list;
    }
    return list.filter((s) =>
      `${s.label} ${s.username} ${s.host ?? ''} ${s.socket ?? ''} ${s.engine}`
        .toLowerCase()
        .includes(q)
    );
  });

  readonly availableSavedConnections = computed(() => {
    const q = this.connSearch().trim().toLowerCase();
    const liveIds = new Set(
      this.authService
        .sessions()
        .map((s) => s.connectionId)
        .filter((id): id is string => !!id)
    );
    const list = this.connectionStore.connections().filter((c) => !liveIds.has(c.id));
    if (!q) {
      return list;
    }
    return list.filter((c) =>
      `${c.name} ${c.username} ${c.host ?? ''} ${c.socket ?? ''} ${c.engine}`
        .toLowerCase()
        .includes(q)
    );
  });

  constructor() {
    effect(() => {
      const sess = this.authService.session();
      const liveList = this.authService.sessions();

      untracked(() => {
        const validIds = new Set(liveList.map((s) => s.id));
        this.schemaStore.pruneSessions(validIds);
        this.workspace.pruneSessions(validIds);

        if (!sess) {
          if (this.syncedSessionId() !== null) {
            this.syncedSessionId.set(null);
            this.schemaStore.clearAllSessions();
            this.workspace.clearAllSessions();
            this.connectionStore.setActiveConnectionId(null);
          }
          return;
        }

        if (sess.id !== this.syncedSessionId()) {
          this.connectionStore.setActiveConnectionId(sess.connectionId ?? null);
          this.workspace.activateSession(sess.id);
          void this.schemaStore.activateSession(
            sess.id,
            sessionPersistenceKey(sess),
            sess.database || undefined
          );
          this.syncedSessionId.set(sess.id);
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
    const activeList = this.filteredActiveSessions();
    const savedList = this.availableSavedConnections();
    const total = activeList.length + savedList.length;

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
      const idx = this.highlightedConnIdx();
      if (idx < activeList.length) {
        const target = activeList[idx];
        if (target) {
          void this.activateLiveSession(target.id);
        }
      } else {
        const target = savedList[idx - activeList.length];
        if (target) {
          void this.switchConnection(target);
        }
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

  connHostLabel(sess: SessionInfo): string {
    if (sess.socket) {
      return sess.socket;
    }
    return `${sess.host || '127.0.0.1'}:${sess.port || 3306}`;
  }

  savedHostLabel(conn: SavedConnection): string {
    if (conn.transport === 'socket') {
      return conn.socket || 'socket';
    }
    return `${conn.host || '127.0.0.1'}:${conn.port || 3306}`;
  }

  sessionOpenedDbCount(sess: SessionInfo): number {
    return this.schemaStore.getOpenedDatabaseCount(sess.id, sessionPersistenceKey(sess));
  }

  savedOpenedDbCount(conn: SavedConnection): number {
    return this.schemaStore.getOpenedDatabaseCount(null, savedConnectionPersistenceKey(conn.id));
  }

  openConnectionManager(targetId?: string): void {
    this.closeConnMenu();
    this.connectionStore.requestOpenManager(targetId);
  }

  async activateLiveSession(sessionId: string): Promise<void> {
    if (this.authService.session()?.id === sessionId) {
      this.closeConnMenu();
      return;
    }
    this.switchError.set(null);
    const ok = await this.authService.activateSession(sessionId);
    if (ok) {
      this.closeConnMenu();
    } else {
      this.switchError.set({
        message: this.authService.error() || 'Failed to switch connection',
      });
    }
  }

  async disconnectLiveSession(event: MouseEvent, sess: SessionInfo): Promise<void> {
    event.stopPropagation();
    const ok = await this.authService.disconnectSession(sess.id);
    if (ok) {
      this.schemaStore.removeSession(sess.id);
      this.workspace.removeSession(sess.id);
      if (!this.authService.connected()) {
        this.closeConnMenu();
      }
    } else {
      this.switchError.set({
        message: this.authService.error() || 'Failed to disconnect connection',
      });
    }
  }

  async switchConnection(conn: SavedConnection): Promise<void> {
    this.switchError.set(null);
    const existingLive = this.authService
      .sessions()
      .find((s) => s.connectionId === conn.id);
    if (existingLive) {
      await this.activateLiveSession(existingLive.id);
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

  openOverviewFromMenu(): void {
    this.closeConnMenu();
    this.workspace.activeTabId.set('overview');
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

  closeTab(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.workspace.closeTab(id);
  }

  async disconnect(): Promise<void> {
    const activeId = this.authService.session()?.id;
    this.closeConnMenu();
    await this.authService.logout(false);
    if (activeId) {
      this.schemaStore.removeSession(activeId);
      this.workspace.removeSession(activeId);
    }
    if (!this.authService.connected()) {
      this.connectionStore.setActiveConnectionId(null);
      this.schemaStore.clearAllSessions();
      this.workspace.clearAllSessions();
    }
  }

  async disconnectAll(): Promise<void> {
    this.closeConnMenu();
    await this.authService.logout(true);
    this.connectionStore.setActiveConnectionId(null);
    this.schemaStore.clearAllSessions();
    this.workspace.clearAllSessions();
  }
}
