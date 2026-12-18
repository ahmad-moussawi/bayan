import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheck,
  LucideCircleAlert,
  LucideCircleCheck,
  LucideCopy,
  LucideLock,
  LucidePlug,
  LucidePlus,
  LucideSave,
  LucideSearch,
  LucideTrash2,
  LucideX,
  LucideZap,
} from '@lucide/angular';
import { ServerPreset } from '../../core/models/config.model';
import { LoginRequest, defaultPortForEngine } from '../../core/models/session.model';
import { DbEngineIconComponent } from '../../shared/db-engine-icon.component';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import {
  CONNECTION_COLOR_CLASSES,
  CONNECTION_COLORS,
  ConnectionColor,
  ConnectionStoreService,
  SSHAuthMethod,
  SaveConnectionInput,
  SavedConnection,
  buildLoginRequest,
} from '../../core/services/connection-store.service';

@Component({
  selector: 'app-connection-manager-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    CdkScrollable,
    LucidePlus,
    LucideSearch,
    LucideCopy,
    LucideTrash2,
    LucideX,
    LucideCheck,
    LucideCircleAlert,
    LucideCircleCheck,
    LucidePlug,
    LucideSave,
    LucideZap,
    LucideLock,
    DbEngineIconComponent,
  ],
  template: `
    <dialog
      #connDialog
      aria-labelledby="conn-manager-title"
      closedby="any"
      (pointerdown)="onDialogPointerDown($event)"
      (pointerup)="onDialogPointerUp($event)"
      (close)="onDialogClose()"
      class="m-auto w-[min(94vw,52rem)] max-h-[calc(100dvh-1.5rem)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-2xl"
    >
      <div class="flex h-[min(calc(100dvh-1.5rem),540px)] max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden text-xs">
        <!-- Header -->
        <div class="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
          <div class="flex min-w-0 items-center gap-2">
            <svg lucidePlug [size]="15" class="shrink-0 text-[var(--accent)]"></svg>
            <h1 id="conn-manager-title" class="text-sm font-semibold">Connections</h1>
            @if (connectionStore.storageMode() === 'file') {
              <span
                [title]="connectionStore.connectionsFilePath() || 'connections.yaml'"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
              >
                connections.yaml
              </span>
            } @else {
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                Browser
              </span>
            }
            @if (configService.config(); as cfg) {
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                {{ cfg.mode }}
              </span>
            }
          </div>

          <button
            type="button"
            (click)="close()"
            aria-label="Close connections dialog"
            class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideX [size]="15"></svg>
          </button>
        </div>

        <!-- Two-pane Body -->
        <div class="grid min-h-0 flex-1 grid-cols-1 overflow-hidden sm:grid-cols-12">
          <!-- Left Pane: Saved Connections + Presets -->
          <div class="flex min-h-0 max-h-36 flex-col overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/60 sm:col-span-4 sm:max-h-none sm:border-b-0 sm:border-r">
            <div class="flex shrink-0 items-center gap-1.5 border-b border-[var(--border-subtle)] p-2">
              <div class="relative flex min-w-0 flex-1 items-center">
                <svg
                  lucideSearch
                  [size]="12"
                  class="pointer-events-none absolute left-2 text-[var(--text-muted)]"
                ></svg>
                <input
                  [(ngModel)]="filterText"
                  name="connFilter"
                  type="search"
                  placeholder="Filter..."
                  aria-label="Filter connections"
                  class="h-7 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] pl-6.5 pr-2 text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <button
                type="button"
                (click)="startNewConnection(true)"
                class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[var(--accent)] px-2 text-[11px] font-semibold text-white hover:opacity-90 dark:text-slate-950"
              >
                <svg lucidePlus [size]="12"></svg>
                <span>New</span>
              </button>
            </div>

            <div cdkScrollable class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2">
              <!-- Saved Connections Section -->
              <div>
                <div class="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Saved ({{ filteredSaved().length }})
                </div>

                @if (filteredSaved().length === 0) {
                  <div class="rounded-md border border-dashed border-[var(--border-subtle)] px-2.5 py-3 text-center text-[11px] text-[var(--text-muted)]">
                    {{ connectionStore.connections().length === 0 ? 'No saved connections yet.' : 'No matches.' }}
                  </div>
                } @else {
                  <div class="space-y-1">
                    @for (conn of filteredSaved(); track conn.id) {
                      @let selected = mode() === 'saved' && editingId() === conn.id;
                      @let active = authService.connected() && connectionStore.activeConnectionId() === conn.id;
                      <div
                        (click)="selectSaved(conn)"
                        (dblclick)="connectSavedOnDoubleClick(conn)"
                        title="Click to edit · Double-click to connect"
                        [class.border-[var(--accent)]]="selected"
                        [class.bg-[var(--bg-panel)]]="selected"
                        [class.ring-1]="selected"
                        [class.ring-[var(--accent)]]="selected"
                        class="group flex cursor-pointer items-center justify-between gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-2 py-1.5 hover:bg-[var(--bg-panel)]"
                      >
                        <div class="flex min-w-0 items-center gap-1.5">
                          <span
                            [class]="'h-2 w-2 shrink-0 rounded-full ' + colorClass(conn.color)"
                          ></span>
                          <app-db-engine-icon [engine]="conn.engine" [size]="15" class="shrink-0" />
                          <div class="min-w-0">
                            <div class="flex items-center gap-1">
                              <span class="truncate font-semibold">{{ conn.name }}</span>
                              @if (active) {
                                <span class="shrink-0 rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                                  Active
                                </span>
                              }
                              @if (conn.ssh?.enabled) {
                                <span class="shrink-0 rounded bg-[var(--bg-elevated)] px-1 py-0.2 font-mono text-[9px] text-[var(--text-muted)]">
                                  SSH
                                </span>
                              }
                            </div>
                            <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              @if (conn.engine === 'sqlite') {
                                {{ conn.database || ':memory:' }}
                              } @else {
                                {{ conn.username }}&#64;{{ conn.transport === 'socket' ? conn.socket : (conn.host + ':' + (conn.port || defaultPort(conn.engine))) }}
                              }
                            </div>
                          </div>
                        </div>

                        <div
                          (dblclick)="$event.stopPropagation()"
                          class="flex shrink-0 items-center gap-0.5"
                        >
                          <button
                            type="button"
                            (click)="duplicateConnection($event, conn)"
                            title="Duplicate connection"
                            aria-label="Duplicate connection"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] opacity-70 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                          >
                            <svg lucideCopy [size]="11"></svg>
                          </button>
                          <button
                            type="button"
                            (click)="deleteConnection($event, conn)"
                            title="Delete connection"
                            aria-label="Delete connection"
                            class="inline-flex h-5 w-5 items-center justify-center rounded text-red-600 opacity-70 hover:bg-red-500/10 group-hover:opacity-100 dark:text-red-400"
                          >
                            <svg lucideTrash2 [size]="11"></svg>
                          </button>
                        </div>
                      </div>
                    }
                  </div>
                }
              </div>

              <!-- Server Presets Section -->
              @if (filteredPresets().length > 0) {
                <div>
                  <div class="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Presets ({{ filteredPresets().length }})
                  </div>
                  <div class="space-y-1">
                    @for (srv of filteredPresets(); track srv.id) {
                      @let selected = mode() === 'preset' && selectedPreset()?.id === srv.id;
                      <button
                        type="button"
                        (click)="selectPreset(srv)"
                        (dblclick)="connectPresetOnDoubleClick(srv)"
                        title="Click to select · Double-click to connect"
                        [class.border-[var(--accent)]]="selected"
                        [class.bg-[var(--bg-panel)]]="selected"
                        [class.ring-1]="selected"
                        [class.ring-[var(--accent)]]="selected"
                        class="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-2 py-1.5 text-left hover:bg-[var(--bg-panel)]"
                      >
                        <div class="flex min-w-0 items-center gap-1.5">
                          <app-db-engine-icon [engine]="srv.engine" [size]="15" class="shrink-0" />
                          <div class="min-w-0">
                            <div class="truncate font-semibold">{{ srv.name }}</div>
                            <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              @if (srv.engine === 'sqlite') {
                                {{ srv.database || 'SQLite' }}
                              } @else {
                                {{ srv.socket ? srv.socket : (srv.host + ':' + (srv.port || defaultPort(srv.engine))) }}
                              }
                            </div>
                          </div>
                        </div>
                        <span class="shrink-0 rounded bg-blue-500/15 px-1 py-0.5 font-mono text-[9px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                          {{ srv.engine }}
                        </span>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Right Pane: Tabbed Connection Form -->
          <form
            (ngSubmit)="saveAndConnect()"
            novalidate
            class="flex min-h-0 flex-1 flex-col overflow-hidden sm:col-span-8"
          >
            <!-- Tab Strip -->
            <div
              role="tablist"
              aria-label="Connection configuration sections"
              class="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/30 px-4 pt-1.5"
            >
              <button
                type="button"
                role="tab"
                [attr.aria-selected]="activeFormTab() === 'general'"
                (click)="activeFormTab.set('general')"
                [class.border-[var(--accent)]]="activeFormTab() === 'general'"
                [class.text-[var(--text-primary)]]="activeFormTab() === 'general'"
                [class.font-semibold]="activeFormTab() === 'general'"
                [class.border-transparent]="activeFormTab() !== 'general'"
                [class.text-[var(--text-muted)]]="activeFormTab() !== 'general'"
                class="border-b-2 px-2.5 pb-1.5 text-xs hover:text-[var(--text-primary)]"
              >
                General
              </button>
              @if (form.engine !== 'sqlite') {
                <button
                  type="button"
                  role="tab"
                  [attr.aria-selected]="activeFormTab() === 'ssh'"
                  (click)="activeFormTab.set('ssh')"
                  [class.border-[var(--accent)]]="activeFormTab() === 'ssh'"
                  [class.text-[var(--text-primary)]]="activeFormTab() === 'ssh'"
                  [class.font-semibold]="activeFormTab() === 'ssh'"
                  [class.border-transparent]="activeFormTab() !== 'ssh'"
                  [class.text-[var(--text-muted)]]="activeFormTab() !== 'ssh'"
                  class="inline-flex items-center gap-1.5 border-b-2 px-2.5 pb-1.5 text-xs hover:text-[var(--text-primary)]"
                >
                  <span>SSH Tunnel</span>
                  @if (form.sshEnabled) {
                    <span class="rounded bg-emerald-500/15 px-1 py-0.2 font-mono text-[9px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">
                      ON
                    </span>
                  }
                </button>
              }
            </div>

            <!-- Scrollable Tab Panel -->
            <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              @if (activeFormTab() === 'general') {
                <div class="space-y-2.5">
                  @if (mode() === 'preset' && selectedPreset(); as preset) {
                    <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 px-3 py-2 text-xs">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-semibold">{{ preset.name }}</span>
                        <span class="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-blue-700 dark:text-sky-300">
                          <app-db-engine-icon [engine]="preset.engine" [size]="13" />
                          <span>{{ preset.engine }}</span>
                        </span>
                      </div>
                      <div class="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                        @if (preset.engine === 'sqlite') {
                          {{ preset.database || 'SQLite' }}
                        } @else {
                          {{ preset.socket ? preset.socket : (preset.host + ':' + (preset.port || defaultPort(preset.engine))) }}
                        }
                      </div>
                    </div>
                  } @else {
                    <!-- Row 1: Name + Color -->
                    <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                      <label class="block sm:col-span-7">
                        <span class="mb-1 block font-medium text-[var(--text-muted)]">Name</span>
                        <input
                          [(ngModel)]="form.name"
                          name="connName"
                          type="text"
                          autofocus
                          [placeholder]="form.engine === 'sqlite' ? 'Optional (defaults to file name)' : 'Optional (defaults to host:port)'"
                          class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-xs focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>

                      <div class="sm:col-span-5">
                        <span class="mb-1 block font-medium text-[var(--text-muted)]">Color</span>
                        <div class="flex h-8 items-center gap-1.5">
                          @for (c of colorOptions; track c) {
                            <button
                              type="button"
                              (click)="form.color = c"
                              [attr.aria-label]="'Color ' + c"
                              [attr.aria-pressed]="form.color === c"
                              [class]="'inline-flex h-5 w-5 items-center justify-center rounded-full transition-transform ' + colorClass(c)"
                              [class.ring-2]="form.color === c"
                              [class.ring-offset-2]="form.color === c"
                              [class.ring-[var(--text-primary)]]="form.color === c"
                            >
                              @if (form.color === c) {
                                <svg lucideCheck [size]="11" class="text-white"></svg>
                              }
                            </button>
                          }
                        </div>
                      </div>
                    </div>

                    <!-- Row 2: Database Engine Picker -->
                    <div>
                      <span class="mb-1 block font-medium text-[var(--text-muted)]">Engine</span>
                      <div
                        role="radiogroup"
                        aria-label="Database engine"
                        [class]="visibleEngineOptions().length === 4 ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-3 gap-1.5'"
                      >
                        @for (opt of visibleEngineOptions(); track opt.id) {
                          @let activeEngine = form.engine === opt.id;
                          <button
                            type="button"
                            role="radio"
                            [attr.aria-checked]="activeEngine"
                            [attr.data-engine-option]="opt.id"
                            (click)="onEngineChange(opt.id)"
                            [class.border-[var(--accent)]]="activeEngine"
                            [class.bg-[var(--accent)]/10]="activeEngine"
                            [class.ring-1]="activeEngine"
                            [class.ring-[var(--accent)]]="activeEngine"
                            [class.font-semibold]="activeEngine"
                            [class.border-[var(--border-subtle)]]="!activeEngine"
                            [class.bg-[var(--bg-app)]]="!activeEngine"
                            class="flex h-8 items-center justify-center gap-1.5 rounded-md border px-2 text-xs transition-colors hover:bg-[var(--bg-elevated)]"
                          >
                            <app-db-engine-icon [engine]="opt.id" [size]="15" />
                            <span>{{ opt.label }}</span>
                          </button>
                        }
                      </div>
                    </div>
                  }

                  @if (form.engine === 'sqlite') {
                    <!-- SQLite File Path & Options -->
                    <div>
                      <label for="conn-sqlite-path" class="mb-1 block font-medium text-[var(--text-muted)]">
                        SQLite Database File Path
                      </label>
                      <div class="flex items-center gap-2">
                        <input
                          id="conn-sqlite-path"
                          [(ngModel)]="form.database"
                          name="connDatabase"
                          type="text"
                          required
                          [disabled]="mode() === 'preset'"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          placeholder="/path/to/database.sqlite or :memory:"
                          class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs disabled:opacity-60"
                        />
                        @if (isDesktop() && mode() === 'saved') {
                          <button
                            type="button"
                            (click)="browseSqliteFile()"
                            data-testid="browse-sqlite-btn"
                            class="h-8 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:bg-[var(--bg-panel)]"
                          >
                            Browse...
                          </button>
                        }
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                      <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <input
                          [(ngModel)]="form.readOnly"
                          name="connReadOnly"
                          type="checkbox"
                          [disabled]="(mode() === 'preset' && !!selectedPreset()?.readOnly) || !!configService.config()?.readOnly"
                          class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                        />
                        <svg lucideLock [size]="11"></svg>
                        <span>Read-only session</span>
                      </label>

                      <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <input
                          [(ngModel)]="form.createIfMissing"
                          name="connCreateIfMissing"
                          type="checkbox"
                          [disabled]="form.readOnly || mode() === 'preset'"
                          class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                        />
                        <span>Create file if missing</span>
                      </label>
                    </div>
                  } @else {
                    @if (mode() === 'saved') {
                      <!-- Row 3: Host/Port or Socket -->
                      <div class="grid grid-cols-12 gap-2.5">
                        @if (form.transport === 'tcp') {
                          <div class="col-span-9">
                            <div class="mb-1 flex items-center justify-between gap-1">
                              <label for="conn-host" class="font-medium text-[var(--text-muted)]">Host</label>
                              <button
                                type="button"
                                (click)="toggleTransport()"
                                class="text-[10px] font-medium text-[var(--accent)] hover:underline"
                              >
                                Use socket
                              </button>
                            </div>
                            <input
                              id="conn-host"
                              [(ngModel)]="form.host"
                              name="connHost"
                              type="text"
                              required
                              autocorrect="off"
                              autocapitalize="none"
                              spellcheck="false"
                              placeholder="127.0.0.1"
                              class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                            />
                          </div>
                          <label class="col-span-3 block">
                            <span class="mb-1 block font-medium text-[var(--text-muted)]">Port</span>
                            <input
                              [(ngModel)]="form.port"
                              name="connPort"
                              type="number"
                              min="1"
                              max="65535"
                              class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                            />
                          </label>
                        } @else {
                          <div class="col-span-12">
                            <div class="mb-1 flex items-center justify-between gap-1">
                              <label for="conn-socket" class="font-medium text-[var(--text-muted)]">Unix Socket</label>
                              <button
                                type="button"
                                (click)="toggleTransport()"
                                class="text-[10px] font-medium text-[var(--accent)] hover:underline"
                              >
                                Use TCP
                              </button>
                            </div>
                            <input
                              id="conn-socket"
                              [(ngModel)]="form.socket"
                              name="connSocket"
                              type="text"
                              required
                              autocorrect="off"
                              autocapitalize="none"
                              spellcheck="false"
                              [placeholder]="form.engine === 'postgres' ? '/var/run/postgresql' : '/var/run/mysqld/mysqld.sock'"
                              class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                            />
                          </div>
                        }
                      </div>
                    }

                    <!-- Row 3: Credentials -->
                    <div class="grid grid-cols-2 gap-2.5">
                      <label class="block">
                        <span class="mb-1 block font-medium text-[var(--text-muted)]">Username</span>
                        <input
                          [(ngModel)]="form.username"
                          name="connUsername"
                          type="text"
                          required
                          autocomplete="username"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          [placeholder]="form.engine === 'postgres' ? 'postgres' : 'root'"
                          class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                        />
                      </label>

                      <label class="block">
                        <span class="mb-1 flex items-center justify-between gap-1 font-medium text-[var(--text-muted)]">
                          <span>Password</span>
                          @if (mode() === 'saved' && savedConn()?.hasSavedPassword) {
                            <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                              In Keychain
                            </span>
                          }
                        </span>
                        <input
                          [(ngModel)]="form.password"
                          name="connPassword"
                          type="password"
                          autocomplete="current-password"
                          [placeholder]="mode() === 'saved' && savedConn()?.hasSavedPassword ? 'Saved in Keychain' : ''"
                          class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-xs placeholder:text-[11px]"
                        />
                      </label>
                    </div>

                    <!-- Row 4: Default DB + TLS -->
                    <div class="grid grid-cols-2 gap-2.5">
                      <label class="block">
                        <span class="mb-1 block font-medium text-[var(--text-muted)]">Database (optional)</span>
                        <input
                          [(ngModel)]="form.database"
                          name="connDatabase"
                          type="text"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          [placeholder]="form.engine === 'postgres' ? 'postgres' : 'bayan_dev'"
                          class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                        />
                      </label>

                      @if (mode() === 'saved') {
                        <label class="block">
                          <span class="mb-1 block font-medium text-[var(--text-muted)]">TLS</span>
                          <select
                            [(ngModel)]="form.tls"
                            name="connTls"
                            class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-xs"
                          >
                            <option value="preferred">{{ form.engine === 'postgres' ? 'Prefer' : 'Preferred' }}</option>
                            <option value="skip-verify">{{ form.engine === 'postgres' ? 'Require (skip verify)' : 'Skip Verify' }}</option>
                            <option value="true">Verify CA</option>
                            @if (form.engine === 'postgres') {
                              <option value="verify-full">Verify Full</option>
                            }
                            <option value="false">Disabled</option>
                          </select>
                        </label>
                      }
                    </div>

                    <!-- Row 5: Checkboxes -->
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
                      <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <input
                          [(ngModel)]="form.readOnly"
                          name="connReadOnly"
                          type="checkbox"
                          [disabled]="(mode() === 'preset' && !!selectedPreset()?.readOnly) || !!configService.config()?.readOnly"
                          class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                        />
                        <svg lucideLock [size]="11"></svg>
                        <span>Read-only session</span>
                      </label>

                      @if (mode() === 'saved' && isLocalMode()) {
                        <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                          <input
                            [(ngModel)]="form.rememberPassword"
                            name="connRememberPassword"
                            type="checkbox"
                            [disabled]="!connectionStore.keychainAvailable()"
                            class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                          />
                          <span>
                            {{ connectionStore.keychainAvailable() ? 'Save password in Keychain' : 'Keychain unavailable' }}
                          </span>
                        </label>
                      }
                    </div>
                  }
                </div>
              } @else {
                <!-- SSH Tunnel Tab -->
                <div class="space-y-2.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <label class="flex items-center gap-2 font-medium">
                      <input [(ngModel)]="form.sshEnabled" name="connSshEnabled" type="checkbox" />
                      <span>Enable SSH Tunnel</span>
                    </label>

                    @if (form.sshEnabled && isLocalMode() && (connectionStore.localSSH()?.hosts?.length ?? 0) > 0) {
                      <select
                        [value]="''"
                        (change)="applyLocalSSHHost($any($event.target).value)"
                        aria-label="Import SSH host from ~/.ssh/config"
                        class="h-7 max-w-52 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px]"
                      >
                        <option value="">Import ~/.ssh/config...</option>
                        @for (h of connectionStore.localSSH()?.hosts ?? []; track h.alias) {
                          <option [value]="h.alias">
                            {{ h.alias }} ({{ h.user ? h.user + '@' : '' }}{{ h.hostName || h.alias }}{{ h.port ? ':' + h.port : '' }})
                          </option>
                        }
                      </select>
                    }
                  </div>

                  @if (!form.sshEnabled) {
                    <div class="rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-app)]/50 px-3 py-4 text-[11px] text-[var(--text-muted)]">
                      Enable SSH tunneling to route database traffic through a bastion host.
                    </div>
                  } @else {
                    <!-- Row 2: SSH Host + Port + User -->
                    <div class="grid grid-cols-12 gap-2">
                      <label class="col-span-6 block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH Host</span>
                        <input
                          [(ngModel)]="form.sshHost"
                          name="connSshHost"
                          type="text"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          placeholder="bastion.example.com"
                          class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono"
                        />
                      </label>
                      <label class="col-span-2 block">
                        <span class="mb-1 block text-[var(--text-muted)]">Port</span>
                        <input
                          [(ngModel)]="form.sshPort"
                          name="connSshPort"
                          type="number"
                          class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono"
                        />
                      </label>
                      <label class="col-span-4 block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH User</span>
                        <input
                          [(ngModel)]="form.sshUser"
                          name="connSshUser"
                          type="text"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          placeholder="ubuntu"
                          class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono"
                        />
                      </label>
                    </div>

                    <!-- Row 3: Auth Method + Primary Auth Control -->
                    <div class="grid grid-cols-12 gap-2">
                      <label class="col-span-5 block">
                        <span class="mb-1 block text-[var(--text-muted)]">Auth Method</span>
                        <select
                          [(ngModel)]="form.sshAuthMethod"
                          name="connSshAuthMethod"
                          class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2"
                        >
                          @if (isLocalMode()) {
                            <option value="key_file">Local Key (~/.ssh)</option>
                            <option value="agent">SSH Agent</option>
                          }
                          <option value="key">PEM Key</option>
                          <option value="password">Password</option>
                        </select>
                      </label>

                      <div class="col-span-7">
                        @if (form.sshAuthMethod === 'key_file') {
                          <label class="block">
                            <span class="mb-1 block text-[var(--text-muted)]">Key File Path</span>
                            <input
                              [(ngModel)]="form.sshPrivateKeyPath"
                              name="connSshPrivateKeyPath"
                              type="text"
                              autocorrect="off"
                              autocapitalize="none"
                              spellcheck="false"
                              placeholder="~/.ssh/id_ed25519"
                              class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px]"
                            />
                          </label>
                        } @else if (form.sshAuthMethod === 'password') {
                          <label class="block">
                            <span class="mb-1 flex items-center justify-between gap-1 text-[var(--text-muted)]">
                              <span>SSH Password</span>
                              @if (mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret) {
                                <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  In Keychain
                                </span>
                              }
                            </span>
                            <input
                              [(ngModel)]="form.sshPassword"
                              name="connSshPassword"
                              type="password"
                              [placeholder]="mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret ? 'Saved in Keychain' : ''"
                              class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 placeholder:text-[11px]"
                            />
                          </label>
                        } @else if (form.sshAuthMethod === 'agent') {
                          <div>
                            <span class="mb-1 block text-[var(--text-muted)]">Agent Status</span>
                            <div class="flex h-8 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-[11px]">
                              @if (connectionStore.localSSH()?.agentAvailable) {
                                <span class="truncate text-emerald-700 dark:text-emerald-300">
                                  SSH_AUTH_SOCK detected
                                </span>
                              } @else {
                                <span class="truncate text-amber-700 dark:text-amber-300">
                                  SSH_AUTH_SOCK not detected
                                </span>
                              }
                            </div>
                          </div>
                        } @else {
                          <label class="block">
                            <span class="mb-1 block text-[var(--text-muted)]">PEM Key (not saved)</span>
                            <textarea
                              [(ngModel)]="form.sshPrivateKey"
                              name="connSshPrivateKey"
                              rows="2"
                              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1.5 font-mono text-[11px]"
                            ></textarea>
                          </label>
                        }
                      </div>
                    </div>

                    @if (form.sshAuthMethod === 'key_file' && (connectionStore.localSSH()?.keys?.length ?? 0) > 0) {
                      <div class="flex flex-wrap items-center gap-1">
                        <span class="text-[10px] text-[var(--text-muted)]">Detected:</span>
                        @for (k of connectionStore.localSSH()?.keys ?? []; track k.path) {
                          <button
                            type="button"
                            (click)="form.sshPrivateKeyPath = k.displayPath"
                            [class.border-[var(--accent)]]="form.sshPrivateKeyPath === k.displayPath"
                            [class.text-[var(--accent)]]="form.sshPrivateKeyPath === k.displayPath"
                            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-0.5 font-mono text-[10px] hover:border-[var(--accent)]"
                          >
                            {{ k.displayPath }}
                          </button>
                        }
                      </div>
                    }

                    <!-- Row 4: Passphrase + Fingerprint -->
                    <div class="grid grid-cols-2 gap-2">
                      @if (form.sshAuthMethod === 'key_file' || form.sshAuthMethod === 'key') {
                        <label class="block">
                          <span class="mb-1 flex items-center justify-between gap-1 text-[var(--text-muted)]">
                            <span>Key Passphrase (optional)</span>
                            @if (form.sshAuthMethod === 'key_file' && mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret) {
                              <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                                In Keychain
                              </span>
                            }
                          </span>
                          <input
                            [(ngModel)]="form.sshPassphrase"
                            name="connSshPassphrase"
                            type="password"
                            [placeholder]="form.sshAuthMethod === 'key_file' && mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret ? 'Saved in Keychain' : ''"
                            class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 placeholder:text-[11px]"
                          />
                        </label>
                      }

                      <label
                        [class.col-span-2]="form.sshAuthMethod !== 'key_file' && form.sshAuthMethod !== 'key'"
                        class="block"
                      >
                        <span class="mb-1 block text-[var(--text-muted)]">Host Key SHA256 (optional)</span>
                        <input
                          [(ngModel)]="form.sshFingerprint"
                          name="connSshFingerprint"
                          type="text"
                          autocorrect="off"
                          autocapitalize="none"
                          spellcheck="false"
                          placeholder="SHA256:..."
                          class="h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 font-mono text-[11px]"
                        />
                      </label>
                    </div>

                    @if (mode() === 'saved' && connectionStore.keychainAvailable() && (form.sshAuthMethod === 'password' || form.sshAuthMethod === 'key_file')) {
                      <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <input [(ngModel)]="form.sshRememberSecret" name="connSshRememberSecret" type="checkbox" />
                        <span>
                          {{ form.sshAuthMethod === 'password' ? 'Save SSH password in Keychain' : 'Save passphrase in Keychain' }}
                        </span>
                      </label>
                    }
                  }
                </div>
              }
            </div>

            <!-- Pinned Status / Error Banner -->
            @if (statusNotice(); as note) {
              <div
                [attr.role]="note.ok ? 'status' : 'alert'"
                aria-live="polite"
                [class.border-emerald-500/40]="note.ok"
                [class.bg-emerald-500/10]="note.ok"
                [class.text-emerald-700]="note.ok"
                [class.dark:text-emerald-300]="note.ok"
                [class.border-red-500/40]="!note.ok"
                [class.bg-red-500/10]="!note.ok"
                [class.text-red-700]="!note.ok"
                [class.dark:text-red-300]="!note.ok"
                class="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-md border px-3 py-1.5 text-xs shadow-xs"
              >
                @if (note.ok) {
                  <svg lucideCircleCheck [size]="14" class="mt-0.5 shrink-0"></svg>
                } @else {
                  <svg lucideCircleAlert [size]="14" class="mt-0.5 shrink-0"></svg>
                }
                <div class="max-h-20 min-w-0 flex-1 overflow-y-auto break-words leading-relaxed">
                  {{ note.message }}
                </div>
                <button
                  type="button"
                  (click)="statusNotice.set(null)"
                  aria-label="Dismiss message"
                  class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-70 hover:opacity-100"
                >
                  <svg lucideX [size]="12"></svg>
                </button>
              </div>
            }

            <!-- Pinned Compact Footer -->
            <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-4 py-2">
              <button
                type="button"
                (click)="testConnection()"
                [disabled]="testing() || connecting()"
                class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                <svg lucideZap [size]="13"></svg>
                <span>{{ testing() ? 'Testing...' : 'Test' }}</span>
              </button>

              <div class="flex items-center gap-2">
                @if (mode() === 'saved') {
                  <button
                    type="button"
                    (click)="saveOnly()"
                    [disabled]="testing() || connecting() || !hasUnsavedChanges()"
                    class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                  >
                    <svg lucideSave [size]="13"></svg>
                    <span>Save</span>
                  </button>
                }

                <button
                  type="submit"
                  [disabled]="testing() || connecting()"
                  class="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3.5 font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
                >
                  <svg lucidePlug [size]="13"></svg>
                  <span>
                    {{ connecting() ? 'Connecting...' : hasUnsavedChanges() ? 'Save & Connect' : 'Connect' }}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </dialog>
  `,
})
export class ConnectionManagerDialogComponent {
  private readonly api = inject(DbApiService);
  readonly authService = inject(AuthService);
  readonly configService = inject(ConfigService);
  readonly connectionStore = inject(ConnectionStoreService);

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('connDialog');

  readonly colorOptions = CONNECTION_COLORS;
  readonly engineOptions = [
    { id: 'mysql', label: 'MySQL' },
    { id: 'mariadb', label: 'MariaDB' },
    { id: 'postgres', label: 'PostgreSQL' },
    { id: 'sqlite', label: 'SQLite' },
  ] as const;
  readonly visibleEngineOptions = computed(() =>
    this.isLocalMode()
      ? this.engineOptions
      : this.engineOptions.filter((o) => o.id !== 'sqlite')
  );
  readonly isDesktop = computed(() => this.configService.config()?.desktop === true);
  readonly mode = signal<'saved' | 'preset'>('saved');
  readonly activeFormTab = signal<'general' | 'ssh'>('general');
  readonly dialogOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly selectedPreset = signal<ServerPreset | null>(null);
  readonly filterText = signal('');
  readonly testing = signal(false);
  readonly connecting = signal(false);
  readonly statusNotice = signal<{ ok: boolean; message: string } | null>(null);

  private userRequestedNew = false;
  private pressedOutsideDialog = false;
  private savedFormSnapshot = '';

  readonly isLocalMode = computed(() => this.configService.config()?.mode === 'local');
  readonly savedConn = computed(() => {
    const id = this.editingId();
    return id ? this.connectionStore.getById(id) : undefined;
  });

  readonly filteredSaved = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const isLocal = this.isLocalMode();
    const list = this.connectionStore
      .connections()
      .filter((c) => isLocal || c.engine !== 'sqlite');
    if (!q) {
      return list;
    }
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.host ?? '').toLowerCase().includes(q) ||
        (c.socket ?? '').toLowerCase().includes(q) ||
        (c.database ?? '').toLowerCase().includes(q) ||
        (c.engine ?? '').toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q)
    );
  });

  readonly filteredPresets = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const list = this.configService.config()?.servers ?? [];
    if (!q) {
      return list;
    }
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.host ?? '').toLowerCase().includes(q) ||
        (s.socket ?? '').toLowerCase().includes(q) ||
        (s.database ?? '').toLowerCase().includes(q) ||
        (s.engine ?? '').toLowerCase().includes(q)
    );
  });

  form = this.emptyForm();

  private lastOpenSeq = 0;

  constructor() {
    effect(() => {
      const seq = this.connectionStore.managerOpenSeq();
      if (seq > this.lastOpenSeq) {
        this.lastOpenSeq = seq;
        untracked(() => {
          this.prepareOpen(this.connectionStore.managerTargetId());
          this.openDialog();
        });
      }
    });

    effect(() => {
      const saved = this.connectionStore.connections();
      const presets = this.configService.config()?.servers ?? [];
      if (!this.dialogOpen() || this.userRequestedNew || this.editingId() || this.selectedPreset()) {
        return;
      }
      untracked(() => {
        const activeId = this.connectionStore.activeConnectionId();
        const activeConn = activeId ? this.connectionStore.getById(activeId) : undefined;
        if (activeConn) {
          this.selectSaved(activeConn);
        } else if (saved[0]) {
          this.selectSaved(saved[0]);
        } else if (presets[0]) {
          this.selectPreset(presets[0]);
        }
      });
    });
  }

  toggleTransport(): void {
    this.form.transport = this.form.transport === 'tcp' ? 'socket' : 'tcp';
  }

  defaultPort(engine?: string): number {
    return defaultPortForEngine(engine);
  }

  onEngineChange(nextEngine: string): void {
    const prevEngine = this.form.engine;
    this.form.engine = nextEngine;
    if (nextEngine === 'sqlite') {
      this.form.transport = 'file';
      this.form.port = 0;
      this.form.username = '';
      this.form.password = '';
      this.form.sshEnabled = false;
      this.activeFormTab.set('general');
      return;
    }
    if (prevEngine === 'sqlite' || this.form.transport === 'file') {
      this.form.transport = 'tcp';
      if (!this.form.host.trim()) {
        this.form.host = '127.0.0.1';
      }
    }
    const prevDefaultPort = defaultPortForEngine(prevEngine);
    const nextDefaultPort = defaultPortForEngine(nextEngine);
    if (!this.form.port || Number(this.form.port) === prevDefaultPort) {
      this.form.port = nextDefaultPort;
    }
    const trimmedUser = this.form.username.trim();
    if (nextEngine === 'postgres' && (trimmedUser === '' || trimmedUser === 'root')) {
      this.form.username = 'postgres';
    } else if (nextEngine !== 'postgres' && (trimmedUser === '' || trimmedUser === 'postgres')) {
      this.form.username = 'root';
    }
    if (nextEngine !== 'postgres' && this.form.tls === 'verify-full') {
      this.form.tls = 'true';
    }
  }

  async browseSqliteFile(): Promise<void> {
    try {
      const res = await this.api.desktopPickDatabaseFile();
      if (!res.cancelled && res.path) {
        this.form.database = res.path;
      }
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Failed to pick SQLite file'),
      });
    }
  }

  colorClass(color: ConnectionColor): string {
    return CONNECTION_COLOR_CLASSES[color] ?? CONNECTION_COLOR_CLASSES.blue;
  }

  private emptyForm() {
    return {
      name: '',
      color: 'blue' as ConnectionColor,
      engine: 'mysql',
      transport: 'tcp' as 'tcp' | 'socket' | 'file',
      host: '127.0.0.1',
      port: 3306,
      socket: '',
      username: 'root',
      password: '',
      rememberPassword: false,
      database: '',
      createIfMissing: false,
      tls: 'preferred',
      readOnly: false,
      sshEnabled: false,
      sshHost: '',
      sshPort: 22,
      sshUser: '',
      sshAuthMethod: (this.isLocalMode() ? 'key_file' : 'key') as SSHAuthMethod,
      sshPassword: '',
      sshPrivateKey: '',
      sshPrivateKeyPath: '',
      sshPassphrase: '',
      sshRememberSecret: false,
      sshFingerprint: '',
    };
  }

  applyLocalSSHHost(alias: string): void {
    const entry = this.connectionStore.localSSH()?.hosts.find((h) => h.alias === alias);
    if (!entry) {
      return;
    }
    this.form.sshHost = entry.hostName || entry.alias;
    if (entry.port && entry.port > 0) {
      this.form.sshPort = entry.port;
    }
    if (entry.user) {
      this.form.sshUser = entry.user;
    }
    if (entry.identityFile) {
      this.form.sshPrivateKeyPath = entry.identityFile;
      this.form.sshAuthMethod = 'key_file';
    }
  }

  private prepareOpen(targetId: string | null): void {
    this.statusNotice.set(null);
    this.userRequestedNew = false;
    if (targetId === 'new') {
      this.startNewConnection(true);
      return;
    }
    if (targetId) {
      const found = this.connectionStore.getById(targetId);
      if (found) {
        this.selectSaved(found);
        return;
      }
    }
    const activeId = this.connectionStore.activeConnectionId();
    const activeConn = activeId ? this.connectionStore.getById(activeId) : undefined;
    if (activeConn) {
      this.selectSaved(activeConn);
      return;
    }
    const first = this.connectionStore.connections()[0];
    if (first) {
      this.selectSaved(first);
      return;
    }
    const firstPreset = this.configService.config()?.servers?.[0];
    if (firstPreset) {
      this.selectPreset(firstPreset);
      return;
    }
    this.startNewConnection(false);
  }

  private openDialog(): void {
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      this.dialogOpen.set(true);
      dlg.showModal();
    }
  }

  close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  onDialogClose(): void {
    this.dialogOpen.set(false);
  }

  onDialogPointerDown(event: PointerEvent): void {
    if ('closedBy' in HTMLDialogElement.prototype) {
      return;
    }
    const dlg = this.dialogRef()?.nativeElement;
    this.pressedOutsideDialog = !!dlg && this.isOutsideRect(event, dlg.getBoundingClientRect());
  }

  onDialogPointerUp(event: PointerEvent): void {
    if ('closedBy' in HTMLDialogElement.prototype || !this.pressedOutsideDialog) {
      this.pressedOutsideDialog = false;
      return;
    }
    this.pressedOutsideDialog = false;
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && this.isOutsideRect(event, dlg.getBoundingClientRect())) {
      dlg.close();
    }
  }

  private isOutsideRect(e: PointerEvent, r: DOMRect): boolean {
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  private serializeFormState(): string {
    const keychainReady = this.connectionStore.keychainAvailable();
    const rememberPwd = keychainReady && this.form.rememberPassword;
    const rememberSshSecret =
      this.form.sshEnabled &&
      keychainReady &&
      this.form.sshRememberSecret &&
      (this.form.sshAuthMethod === 'password' || this.form.sshAuthMethod === 'key_file');
    const sshSecret = rememberSshSecret
      ? this.form.sshAuthMethod === 'password'
        ? this.form.sshPassword
        : this.form.sshPassphrase
      : '';

    return JSON.stringify({
      name: this.form.name.trim(),
      color: this.form.color,
      engine: this.form.engine,
      transport: this.form.transport,
      host: this.form.transport === 'tcp' ? this.form.host.trim() : '',
      port: this.form.transport === 'tcp' ? Number(this.form.port) || 0 : 0,
      socket: this.form.transport === 'socket' ? this.form.socket.trim() : '',
      username: this.form.username.trim(),
      rememberPassword: rememberPwd,
      password: rememberPwd ? this.form.password : '',
      database: this.form.database.trim(),
      createIfMissing: this.form.createIfMissing === true,
      tls: this.form.tls,
      readOnly: this.form.readOnly,
      sshEnabled: this.form.sshEnabled,
      sshHost: this.form.sshEnabled ? this.form.sshHost.trim() : '',
      sshPort: this.form.sshEnabled ? Number(this.form.sshPort) || 0 : 0,
      sshUser: this.form.sshEnabled ? this.form.sshUser.trim() : '',
      sshAuthMethod: this.form.sshEnabled ? this.form.sshAuthMethod : '',
      sshPrivateKeyPath:
        this.form.sshEnabled && this.form.sshAuthMethod === 'key_file'
          ? this.form.sshPrivateKeyPath.trim()
          : '',
      sshRememberSecret: rememberSshSecret,
      sshSecret,
      sshFingerprint: this.form.sshEnabled ? this.form.sshFingerprint.trim() : '',
    });
  }

  hasUnsavedChanges(): boolean {
    if (this.mode() === 'preset') {
      return false;
    }
    if (this.editingId() === null) {
      return true;
    }
    return this.serializeFormState() !== this.savedFormSnapshot;
  }

  startNewConnection(manual = true): void {
    this.userRequestedNew = manual;
    this.mode.set('saved');
    this.activeFormTab.set('general');
    this.selectedPreset.set(null);
    this.editingId.set(null);
    this.form = this.emptyForm();
    this.savedFormSnapshot = '';
    this.statusNotice.set(null);
  }

  selectSaved(conn: SavedConnection): void {
    this.userRequestedNew = false;
    this.mode.set('saved');
    this.activeFormTab.set('general');
    this.selectedPreset.set(null);
    this.editingId.set(conn.id);
    this.statusNotice.set(null);
    this.form = {
      name: conn.name,
      color: conn.color,
      engine: conn.engine,
      transport: conn.transport,
      host: conn.host ?? '127.0.0.1',
      port: conn.port ?? defaultPortForEngine(conn.engine),
      socket: conn.socket ?? '',
      username: conn.username,
      password: '',
      rememberPassword: conn.rememberPassword === true && this.connectionStore.keychainAvailable(),
      database: conn.database ?? '',
      createIfMissing: conn.createIfMissing === true,
      tls: conn.tls ?? 'preferred',
      readOnly: conn.readOnly === true,
      sshEnabled: conn.ssh?.enabled === true,
      sshHost: conn.ssh?.host ?? '',
      sshPort: conn.ssh?.port ?? 22,
      sshUser: conn.ssh?.user ?? '',
      sshAuthMethod:
        conn.ssh?.authMethod ??
        (conn.ssh?.privateKeyPath ? 'key_file' : this.isLocalMode() ? 'key_file' : 'key'),
      sshPassword: '',
      sshPrivateKey: '',
      sshPrivateKeyPath: conn.ssh?.privateKeyPath ?? '',
      sshPassphrase: '',
      sshRememberSecret:
        conn.ssh?.rememberSecret === true && this.connectionStore.keychainAvailable(),
      sshFingerprint: conn.ssh?.hostKeyFingerprint ?? '',
    };
    this.savedFormSnapshot = this.serializeFormState();
  }

  selectPreset(srv: ServerPreset): void {
    this.userRequestedNew = false;
    this.mode.set('preset');
    this.activeFormTab.set('general');
    this.selectedPreset.set(srv);
    this.editingId.set(null);
    this.statusNotice.set(null);
    const presetAuthMethod: SSHAuthMethod = srv.ssh?.useAgent
      ? 'agent'
      : srv.ssh?.privateKeyPath
        ? 'key_file'
        : this.isLocalMode()
          ? 'key_file'
          : 'key';
    this.form = {
      ...this.emptyForm(),
      name: srv.name,
      engine: srv.engine,
      transport: (srv.engine === 'sqlite' ? 'file' : 'tcp') as 'tcp' | 'socket' | 'file',
      username: '',
      database: srv.database ?? '',
      createIfMissing: srv.createIfMissing === true,
      readOnly: srv.readOnly === true,
      sshEnabled: Boolean(srv.ssh),
      sshHost: srv.ssh?.host ?? '',
      sshPort: srv.ssh?.port ?? 22,
      sshUser: srv.ssh?.user ?? '',
      sshAuthMethod: presetAuthMethod,
      sshPrivateKeyPath: srv.ssh?.privateKeyPath ?? '',
      sshFingerprint: srv.ssh?.hostKeyFingerprint ?? '',
    };
    this.savedFormSnapshot = '';
  }

  connectSavedOnDoubleClick(conn: SavedConnection): void {
    if (this.connecting() || this.testing()) {
      return;
    }
    this.selectSaved(conn);
    void this.saveAndConnect();
  }

  connectPresetOnDoubleClick(srv: ServerPreset): void {
    if (this.connecting() || this.testing()) {
      return;
    }
    this.selectPreset(srv);
    void this.saveAndConnect();
  }

  async duplicateConnection(event: MouseEvent, conn: SavedConnection): Promise<void> {
    event.stopPropagation();
    try {
      const copy = await this.connectionStore.duplicate(conn.id);
      if (copy) {
        this.selectSaved(copy);
      }
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Failed to duplicate connection'),
      });
    }
  }

  async deleteConnection(event: MouseEvent, conn: SavedConnection): Promise<void> {
    event.stopPropagation();
    try {
      await this.connectionStore.remove(conn.id);
      if (this.mode() === 'saved' && this.editingId() === conn.id) {
        const next = this.connectionStore.connections()[0];
        if (next) {
          this.selectSaved(next);
        } else {
          this.startNewConnection();
        }
      }
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Failed to delete connection'),
      });
    }
  }

  private buildSaveInput(): SaveConnectionInput {
    if (this.form.engine === 'sqlite') {
      const dbPath = this.form.database.trim();
      const defaultLabel = dbPath ? dbPath.split(/[\\/]/).pop() || dbPath : 'SQLite Database';
      return {
        id: this.editingId() ?? undefined,
        name: this.form.name.trim() || defaultLabel,
        color: this.form.color,
        engine: 'sqlite',
        transport: 'file',
        username: '',
        database: dbPath || undefined,
        createIfMissing: this.form.createIfMissing === true && !this.form.readOnly,
        readOnly: this.form.readOnly,
      };
    }
    const defPort = defaultPortForEngine(this.form.engine);
    const defaultLabel =
      this.form.transport === 'socket'
        ? this.form.socket.trim() || 'Local Socket'
        : `${this.form.host.trim() || '127.0.0.1'}:${Number(this.form.port) || defPort}`;
    return {
      id: this.editingId() ?? undefined,
      name: this.form.name.trim() || defaultLabel,
      color: this.form.color,
      engine: this.form.engine,
      transport: this.form.transport,
      host: this.form.transport === 'tcp' ? this.form.host.trim() || '127.0.0.1' : undefined,
      port: this.form.transport === 'tcp' ? Number(this.form.port) || defPort : undefined,
      socket: this.form.transport === 'socket' ? this.form.socket.trim() : undefined,
      username: this.form.username.trim(),
      password:
        this.connectionStore.keychainAvailable() && this.form.rememberPassword
          ? this.form.password
          : undefined,
      rememberPassword: this.connectionStore.keychainAvailable() && this.form.rememberPassword,
      database: this.form.database.trim() || undefined,
      tls: this.form.tls,
      readOnly: this.form.readOnly,
      ssh: this.form.sshEnabled
        ? {
            enabled: true,
            host: this.form.sshHost.trim(),
            port: Number(this.form.sshPort) || 22,
            user: this.form.sshUser.trim(),
            authMethod: this.form.sshAuthMethod,
            privateKeyPath:
              this.form.sshAuthMethod === 'key_file'
                ? this.form.sshPrivateKeyPath.trim() || undefined
                : undefined,
            rememberSecret:
              this.connectionStore.keychainAvailable() &&
              this.form.sshRememberSecret &&
              (this.form.sshAuthMethod === 'password' || this.form.sshAuthMethod === 'key_file'),
            secret:
              this.connectionStore.keychainAvailable() && this.form.sshRememberSecret
                ? this.form.sshAuthMethod === 'password'
                  ? this.form.sshPassword
                  : this.form.sshAuthMethod === 'key_file'
                    ? this.form.sshPassphrase
                    : undefined
                : undefined,
            hostKeyFingerprint: this.form.sshFingerprint.trim() || undefined,
          }
        : undefined,
    };
  }

  private buildCurrentLoginRequest(saved?: SavedConnection): LoginRequest {
    const preset = this.selectedPreset();
    if (this.mode() === 'preset' && preset) {
      return {
        serverId: preset.id,
        username: this.form.username.trim(),
        password: this.form.password,
        database: this.form.database.trim() || undefined,
        readOnly: this.form.readOnly,
        ssh: this.form.sshEnabled
          ? {
              enabled: true,
              host: this.form.sshHost.trim(),
              port: Number(this.form.sshPort) || 22,
              user: this.form.sshUser.trim(),
              password: this.form.sshAuthMethod === 'password' ? this.form.sshPassword : undefined,
              privateKey: this.form.sshAuthMethod === 'key' ? this.form.sshPrivateKey : undefined,
              privateKeyPath:
                this.form.sshAuthMethod === 'key_file'
                  ? this.form.sshPrivateKeyPath.trim() || undefined
                  : undefined,
              passphrase:
                (this.form.sshAuthMethod === 'key' || this.form.sshAuthMethod === 'key_file') &&
                this.form.sshPassphrase
                  ? this.form.sshPassphrase
                  : undefined,
              useAgent: this.form.sshAuthMethod === 'agent' ? true : undefined,
              hostKeyFingerprint: this.form.sshFingerprint.trim() || undefined,
            }
          : undefined,
      };
    }

    const profile: SavedConnection = saved ?? {
      ...this.buildSaveInput(),
      id: this.editingId() ?? 'draft',
      createdAt: '',
      updatedAt: '',
    };

    return buildLoginRequest(profile, {
      password: this.form.password,
      sshPassword: this.form.sshPassword,
      sshPrivateKey: this.form.sshPrivateKey,
      sshPassphrase: this.form.sshPassphrase,
    });
  }

  async saveOnly(): Promise<SavedConnection | null> {
    if (this.mode() !== 'saved') {
      return null;
    }
    if (!this.validateForm()) {
      return null;
    }
    try {
      const saved = await this.connectionStore.save(this.buildSaveInput());
      this.editingId.set(saved.id);
      this.form.name = saved.name;
      if (saved.hasSavedPassword) {
        this.form.password = '';
      }
      if (saved.ssh?.hasSavedSecret) {
        this.form.sshPassword = '';
        this.form.sshPassphrase = '';
      }
      this.savedFormSnapshot = this.serializeFormState();
      this.statusNotice.set({ ok: true, message: `Saved connection "${saved.name}".` });
      return saved;
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Failed to save connection'),
      });
      return null;
    }
  }

  private validateForm(): boolean {
    if (this.form.engine === 'sqlite') {
      if (!this.form.database.trim()) {
        this.activeFormTab.set('general');
        this.statusNotice.set({ ok: false, message: 'SQLite database file path is required.' });
        return false;
      }
      return true;
    }
    if (this.mode() === 'saved') {
      if (this.form.transport === 'tcp' && !this.form.host.trim()) {
        this.activeFormTab.set('general');
        this.statusNotice.set({ ok: false, message: 'Host is required.' });
        return false;
      }
      if (this.form.transport === 'socket' && !this.form.socket.trim()) {
        this.activeFormTab.set('general');
        this.statusNotice.set({ ok: false, message: 'Unix socket path is required.' });
        return false;
      }
    }
    if (!this.form.username.trim()) {
      this.activeFormTab.set('general');
      this.statusNotice.set({ ok: false, message: 'Username is required.' });
      return false;
    }
    return true;
  }

  async testConnection(): Promise<void> {
    if (this.testing() || this.connecting()) {
      return;
    }
    if (!this.validateForm()) {
      return;
    }
    this.testing.set(true);
    this.statusNotice.set(null);
    try {
      const res = await this.authService.testConnection(this.buildCurrentLoginRequest());
      const verLabel = res.serverVersion ? ` (${res.serverVersion})` : '';
      this.statusNotice.set({
        ok: true,
        message: `Connected cleanly to ${res.engine.toUpperCase()}${verLabel} in ${res.latencyMs} ms.`,
      });
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Connection test failed'),
      });
    } finally {
      this.testing.set(false);
    }
  }

  async saveAndConnect(): Promise<void> {
    if (this.connecting() || this.testing()) {
      return;
    }
    if (!this.validateForm()) {
      return;
    }
    this.connecting.set(true);
    this.statusNotice.set(null);

    let savedProfile: SavedConnection | undefined =
      this.mode() === 'saved' ? this.savedConn() : undefined;
    if (this.mode() === 'saved' && this.hasUnsavedChanges()) {
      try {
        savedProfile = await this.connectionStore.save(this.buildSaveInput());
        this.editingId.set(savedProfile.id);
        this.form.name = savedProfile.name;
        if (savedProfile.hasSavedPassword) {
          this.form.password = '';
        }
        if (savedProfile.ssh?.hasSavedSecret) {
          this.form.sshPassword = '';
          this.form.sshPassphrase = '';
        }
        this.savedFormSnapshot = this.serializeFormState();
      } catch (err: unknown) {
        this.statusNotice.set({
          ok: false,
          message: extractApiError(err, 'Failed to save connection'),
        });
        this.connecting.set(false);
        return;
      }
    }

    try {
      const ok = await this.authService.login(this.buildCurrentLoginRequest(savedProfile));
      if (!ok) {
        this.statusNotice.set({
          ok: false,
          message: this.authService.error() || 'Failed to connect',
        });
        return;
      }

      if (savedProfile) {
        await this.connectionStore.markUsed(savedProfile.id);
      } else {
        this.connectionStore.setActiveConnectionId(null);
      }

      this.close();
    } finally {
      this.connecting.set(false);
    }
  }
}
