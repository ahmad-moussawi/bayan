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
  LucideServer,
  LucideTrash2,
  LucideX,
  LucideZap,
} from '@lucide/angular';
import { ServerPreset } from '../../core/models/config.model';
import { LoginRequest } from '../../core/models/session.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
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
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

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
    LucideServer,
    LucideLock,
  ],
  template: `
    <dialog
      #connDialog
      aria-labelledby="conn-manager-title"
      closedby="any"
      class="m-auto w-full max-w-4xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-2xl"
    >
      <div class="flex h-[min(84vh,660px)] flex-col overflow-hidden text-xs">
        <!-- Header -->
        <div class="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div class="flex items-center gap-2">
            <svg lucidePlug [size]="16" class="text-[var(--accent)]"></svg>
            <div>
              <div class="flex items-center gap-2">
                <h1 id="conn-manager-title" class="text-sm font-semibold">
                  Connection Manager
                </h1>
                @if (connectionStore.storageMode() === 'file') {
                  <span
                    [title]="connectionStore.connectionsFilePath() || 'connections.yaml'"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
                  >
                    YAML: connections.yaml
                  </span>
                } @else {
                  <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    Browser storage
                  </span>
                }
              </div>
              <p class="text-[11px] text-[var(--text-muted)]">
                Save, test, and switch between multiple MySQL / MariaDB connections.
              </p>
            </div>
          </div>

          <button
            type="button"
            (click)="close()"
            aria-label="Close connection manager"
            class="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideX [size]="15"></svg>
          </button>
        </div>

        <!-- Two-pane Body -->
        <div class="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-12">
          <!-- Left Pane: Saved Connections + Presets -->
          <div class="flex min-h-0 flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/60 md:col-span-5 md:border-b-0 md:border-r">
            <div class="flex items-center gap-1.5 border-b border-[var(--border-subtle)] p-2.5">
              <div class="relative flex min-w-0 flex-1 items-center">
                <svg
                  lucideSearch
                  [size]="12"
                  class="pointer-events-none absolute left-2.5 text-[var(--text-muted)]"
                ></svg>
                <input
                  [(ngModel)]="filterText"
                  name="connFilter"
                  type="search"
                  placeholder="Filter connections..."
                  aria-label="Filter connections"
                  class="h-7 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] pl-7 pr-2 text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <button
                type="button"
                (click)="startNewConnection()"
                class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 dark:text-slate-950"
              >
                <svg lucidePlus [size]="12"></svg>
                <span>New</span>
              </button>
            </div>

            <div cdkScrollable class="min-h-0 flex-1 space-y-3 overflow-y-auto p-2.5">
              <!-- Saved Connections Section -->
              <div>
                <div class="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Saved Connections ({{ filteredSaved().length }})
                </div>

                @if (filteredSaved().length === 0) {
                  <div class="rounded-md border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[var(--text-muted)]">
                    {{ connectionStore.connections().length === 0 ? 'No saved connections yet. Fill out the form to save one.' : 'No matching connections.' }}
                  </div>
                } @else {
                  <div class="space-y-1">
                    @for (conn of filteredSaved(); track conn.id) {
                      @let selected = mode() === 'saved' && editingId() === conn.id;
                      @let active = authService.connected() && connectionStore.activeConnectionId() === conn.id;
                      <div
                        (click)="selectSaved(conn)"
                        [class.border-[var(--accent)]]="selected"
                        [class.bg-[var(--bg-panel)]]="selected"
                        [class.ring-1]="selected"
                        [class.ring-[var(--accent)]]="selected"
                        class="group flex cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-2.5 py-2 hover:bg-[var(--bg-panel)]"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <span
                            [class]="'h-2.5 w-2.5 shrink-0 rounded-full ' + colorClass(conn.color)"
                          ></span>
                          <div class="min-w-0">
                            <div class="flex items-center gap-1.5">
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
                              {{ conn.username }}&#64;{{ conn.transport === 'socket' ? conn.socket : (conn.host + ':' + (conn.port || 3306)) }}
                            </div>
                          </div>
                        </div>

                        <div class="flex shrink-0 items-center gap-1">
                          <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[9px] uppercase text-[var(--text-muted)]">
                            {{ conn.engine }}
                          </span>
                          <button
                            type="button"
                            (click)="duplicateConnection($event, conn)"
                            title="Duplicate connection"
                            aria-label="Duplicate connection"
                            class="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] opacity-70 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                          >
                            <svg lucideCopy [size]="12"></svg>
                          </button>
                          <button
                            type="button"
                            (click)="deleteConnection($event, conn)"
                            title="Delete connection"
                            aria-label="Delete connection"
                            class="inline-flex h-6 w-6 items-center justify-center rounded text-red-600 opacity-70 hover:bg-red-500/10 group-hover:opacity-100 dark:text-red-400"
                          >
                            <svg lucideTrash2 [size]="12"></svg>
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
                  <div class="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Configured Presets ({{ filteredPresets().length }})
                  </div>
                  <div class="space-y-1">
                    @for (srv of filteredPresets(); track srv.id) {
                      @let selected = mode() === 'preset' && selectedPreset()?.id === srv.id;
                      <button
                        type="button"
                        (click)="selectPreset(srv)"
                        [class.border-[var(--accent)]]="selected"
                        [class.bg-[var(--bg-panel)]]="selected"
                        [class.ring-1]="selected"
                        [class.ring-[var(--accent)]]="selected"
                        class="flex w-full items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]/70 px-2.5 py-2 text-left hover:bg-[var(--bg-panel)]"
                      >
                        <div class="flex min-w-0 items-center gap-2">
                          <svg lucideServer [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                          <div class="min-w-0">
                            <div class="truncate font-semibold">{{ srv.name }}</div>
                            <div class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {{ srv.socket ? srv.socket : (srv.host + ':' + (srv.port || 3306)) }}
                            </div>
                          </div>
                        </div>
                        <span class="shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                          {{ srv.engine }}
                        </span>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- Right Pane: Connection Form -->
          <form
            (ngSubmit)="saveAndConnect()"
            class="flex min-h-0 flex-col md:col-span-7"
          >
            <div cdkScrollable class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              @if (mode() === 'preset' && selectedPreset(); as preset) {
                <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-2.5 text-xs">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-semibold">{{ preset.name }}</span>
                    <span class="rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-blue-700 dark:text-sky-300">
                      {{ preset.engine }}
                    </span>
                  </div>
                  <div class="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                    {{ preset.socket ? preset.socket : (preset.host + ':' + (preset.port || 3306)) }}
                  </div>
                </div>
              } @else {
                <!-- Name + Color Swatch -->
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <label class="block sm:col-span-7">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Connection Name</span>
                    <input
                      [(ngModel)]="form.name"
                      name="connName"
                      type="text"
                      required
                      autofocus
                      placeholder="Local Development"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs focus:border-[var(--accent)] focus:outline-none"
                    />
                  </label>

                  <div class="sm:col-span-5">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Tag Color</span>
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

                <!-- Engine + Transport -->
                <div class="grid grid-cols-2 gap-3">
                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Engine</span>
                    <select
                      [(ngModel)]="form.engine"
                      name="connEngine"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="mysql">MySQL</option>
                      <option value="mariadb">MariaDB</option>
                    </select>
                  </label>

                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Transport</span>
                    <select
                      [(ngModel)]="form.transport"
                      name="connTransport"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="tcp">TCP / IP</option>
                      <option value="socket">Unix Socket</option>
                    </select>
                  </label>
                </div>

                @if (form.transport === 'tcp') {
                  <div class="grid grid-cols-3 gap-3">
                    <label class="col-span-2 block">
                      <span class="mb-1 block font-medium text-[var(--text-muted)]">Host</span>
                      <input
                        [(ngModel)]="form.host"
                        name="connHost"
                        type="text"
                        required
                        placeholder="127.0.0.1"
                        class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                      />
                    </label>
                    <label class="block">
                      <span class="mb-1 block font-medium text-[var(--text-muted)]">Port</span>
                      <input
                        [(ngModel)]="form.port"
                        name="connPort"
                        type="number"
                        min="1"
                        max="65535"
                        class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                      />
                    </label>
                  </div>
                } @else {
                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Unix Socket Path</span>
                    <input
                      [(ngModel)]="form.socket"
                      name="connSocket"
                      type="text"
                      required
                      placeholder="/var/run/mysqld/mysqld.sock"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                    />
                  </label>
                }
              }

              <!-- Credentials -->
              <div class="grid grid-cols-2 gap-3">
                <label class="block">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Username</span>
                  <input
                    [(ngModel)]="form.username"
                    name="connUsername"
                    type="text"
                    required
                    autocomplete="username"
                    placeholder="root"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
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
                    [placeholder]="mode() === 'saved' && savedConn()?.hasSavedPassword ? 'Saved in OS Keychain (leave blank to use)' : ''"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs placeholder:text-[11px]"
                  />
                </label>
              </div>

              @if (mode() === 'saved' && isLocalMode()) {
                <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                  <input
                    [(ngModel)]="form.rememberPassword"
                    name="connRememberPassword"
                    type="checkbox"
                    [disabled]="!connectionStore.keychainAvailable()"
                    class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                  />
                  <span>
                    {{ connectionStore.keychainAvailable() ? 'Save password in OS Keychain' : 'OS Keychain unavailable in this environment' }}
                  </span>
                </label>
              }

              <!-- Default DB + TLS -->
              <div class="grid grid-cols-2 gap-3">
                <label class="block">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Default Database (optional)</span>
                  <input
                    [(ngModel)]="form.database"
                    name="connDatabase"
                    type="text"
                    placeholder="woodb_dev"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                @if (mode() === 'saved') {
                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">TLS</span>
                    <select
                      [(ngModel)]="form.tls"
                      name="connTls"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="preferred">Preferred</option>
                      <option value="true">Required (Verify CA)</option>
                      <option value="skip-verify">Encrypted (Skip Verify)</option>
                      <option value="false">Disabled</option>
                    </select>
                  </label>
                }
              </div>

              <!-- Read-only -->
              <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <input
                  [(ngModel)]="form.readOnly"
                  name="connReadOnly"
                  type="checkbox"
                  class="rounded border-[var(--border-subtle)]"
                />
                <svg lucideLock [size]="11"></svg>
                <span>Open session in read-only mode</span>
              </label>

              <!-- SSH Bastion -->
              <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5">
                <label class="flex items-center gap-2 font-medium">
                  <input [(ngModel)]="form.sshEnabled" name="connSshEnabled" type="checkbox" />
                  <span>Connect via SSH Tunnel (Bastion)</span>
                </label>

                @if (form.sshEnabled) {
                  <div class="mt-2.5 space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                    @if (isLocalMode() && (connectionStore.localSSH()?.hosts?.length ?? 0) > 0) {
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">Import from ~/.ssh/config</span>
                        <select
                          [value]="''"
                          (change)="applyLocalSSHHost($any($event.target).value)"
                          aria-label="Import SSH host from ~/.ssh/config"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px]"
                        >
                          <option value="">Choose a host entry to auto-fill...</option>
                          @for (h of connectionStore.localSSH()?.hosts ?? []; track h.alias) {
                            <option [value]="h.alias">
                              {{ h.alias }} ({{ h.user ? h.user + '@' : '' }}{{ h.hostName || h.alias }}{{ h.port ? ':' + h.port : '' }})
                            </option>
                          }
                        </select>
                      </label>
                    }

                    <div class="grid grid-cols-3 gap-2">
                      <label class="col-span-2 block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH Host</span>
                        <input
                          [(ngModel)]="form.sshHost"
                          name="connSshHost"
                          type="text"
                          placeholder="bastion.example.com"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                        />
                      </label>
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH Port</span>
                        <input
                          [(ngModel)]="form.sshPort"
                          name="connSshPort"
                          type="number"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                        />
                      </label>
                    </div>

                    <div class="grid grid-cols-2 gap-2">
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH User</span>
                        <input
                          [(ngModel)]="form.sshUser"
                          name="connSshUser"
                          type="text"
                          placeholder="ubuntu"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                        />
                      </label>
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">Auth Method</span>
                        <select
                          [(ngModel)]="form.sshAuthMethod"
                          name="connSshAuthMethod"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
                        >
                          @if (isLocalMode()) {
                            <option value="key_file">Local Key File (~/.ssh)</option>
                            <option value="agent">SSH Agent (SSH_AUTH_SOCK)</option>
                          }
                          <option value="key">Private Key (PEM)</option>
                          <option value="password">Password</option>
                        </select>
                      </label>
                    </div>

                    @if (form.sshAuthMethod === 'password') {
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
                          [placeholder]="mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret ? 'Saved in OS Keychain (leave blank to use)' : ''"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 placeholder:text-[11px]"
                        />
                      </label>
                      @if (mode() === 'saved' && connectionStore.keychainAvailable()) {
                        <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <input [(ngModel)]="form.sshRememberSecret" name="connSshRememberSecret" type="checkbox" />
                          <span>Save SSH password in OS Keychain</span>
                        </label>
                      }
                    } @else if (form.sshAuthMethod === 'agent') {
                      <div class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-2 text-[11px]">
                        @if (connectionStore.localSSH()?.agentAvailable) {
                          <span class="text-emerald-700 dark:text-emerald-300">
                            SSH agent socket detected (<code>SSH_AUTH_SOCK</code>). Unlocked keys will be used automatically.
                          </span>
                        } @else {
                          <span class="text-amber-700 dark:text-amber-300">
                            <code>SSH_AUTH_SOCK</code> was not detected in the backend environment. Ensure your SSH agent is running before starting WooDB.
                          </span>
                        }
                      </div>
                    } @else if (form.sshAuthMethod === 'key_file') {
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">Private Key File Path</span>
                        <input
                          [(ngModel)]="form.sshPrivateKeyPath"
                          name="connSshPrivateKeyPath"
                          type="text"
                          placeholder="~/.ssh/id_ed25519"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px]"
                        />
                      </label>
                      @if ((connectionStore.localSSH()?.keys?.length ?? 0) > 0) {
                        <div class="flex flex-wrap items-center gap-1">
                          <span class="text-[10px] text-[var(--text-muted)]">Detected:</span>
                          @for (k of connectionStore.localSSH()?.keys ?? []; track k.path) {
                            <button
                              type="button"
                              (click)="form.sshPrivateKeyPath = k.displayPath"
                              [class.border-[var(--accent)]]="form.sshPrivateKeyPath === k.displayPath"
                              [class.text-[var(--accent)]]="form.sshPrivateKeyPath === k.displayPath"
                              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] hover:border-[var(--accent)]"
                            >
                              {{ k.displayPath }}
                            </button>
                          }
                        </div>
                      }
                      <label class="block">
                        <span class="mb-1 flex items-center justify-between gap-1 text-[var(--text-muted)]">
                          <span>Key Passphrase (optional)</span>
                          @if (mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret) {
                            <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                              In Keychain
                            </span>
                          }
                        </span>
                        <input
                          [(ngModel)]="form.sshPassphrase"
                          name="connSshPassphrase"
                          type="password"
                          [placeholder]="mode() === 'saved' && savedConn()?.ssh?.hasSavedSecret ? 'Saved in OS Keychain (leave blank to use)' : ''"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 placeholder:text-[11px]"
                        />
                      </label>
                      @if (mode() === 'saved' && connectionStore.keychainAvailable()) {
                        <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                          <input [(ngModel)]="form.sshRememberSecret" name="connSshRememberSecret" type="checkbox" />
                          <span>Save passphrase in OS Keychain</span>
                        </label>
                      }
                    } @else {
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">SSH Private Key (PEM, not saved)</span>
                        <textarea
                          [(ngModel)]="form.sshPrivateKey"
                          name="connSshPrivateKey"
                          rows="2"
                          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1.5 font-mono text-[11px]"
                        ></textarea>
                      </label>
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">Key Passphrase (optional, not saved)</span>
                        <input
                          [(ngModel)]="form.sshPassphrase"
                          name="connSshPassphrase"
                          type="password"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
                        />
                      </label>
                    }

                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">Host Key SHA256 Fingerprint</span>
                      <input
                        [(ngModel)]="form.sshFingerprint"
                        name="connSshFingerprint"
                        type="text"
                        placeholder="SHA256:..."
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                  </div>
                }
              </div>
            </div>

            <!-- Pinned Status / Error Banner (always visible above footer) -->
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
                class="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-md border px-3 py-2 text-xs shadow-xs"
              >
                @if (note.ok) {
                  <svg lucideCircleCheck [size]="14" class="mt-0.5 shrink-0"></svg>
                } @else {
                  <svg lucideCircleAlert [size]="14" class="mt-0.5 shrink-0"></svg>
                }
                <div class="max-h-24 min-w-0 flex-1 overflow-y-auto break-words leading-relaxed">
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

            <!-- Footer Actions -->
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 px-4 py-2.5">
              <button
                type="button"
                (click)="testConnection()"
                [disabled]="testing() || connecting()"
                class="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                <svg lucideZap [size]="13"></svg>
                <span>{{ testing() ? 'Testing...' : 'Test Connection' }}</span>
              </button>

              <div class="flex items-center gap-2">
                @if (mode() === 'saved') {
                  <button
                    type="button"
                    (click)="saveOnly()"
                    [disabled]="testing() || connecting()"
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
                    {{ connecting() ? 'Connecting...' : mode() === 'preset' ? 'Connect' : 'Save & Connect' }}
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
  readonly authService = inject(AuthService);
  readonly configService = inject(ConfigService);
  readonly connectionStore = inject(ConnectionStoreService);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('connDialog');

  readonly colorOptions = CONNECTION_COLORS;
  readonly mode = signal<'saved' | 'preset'>('saved');
  readonly editingId = signal<string | null>(null);
  readonly selectedPreset = signal<ServerPreset | null>(null);
  readonly filterText = signal('');
  readonly testing = signal(false);
  readonly connecting = signal(false);
  readonly statusNotice = signal<{ ok: boolean; message: string } | null>(null);

  readonly isLocalMode = computed(() => this.configService.config()?.mode === 'local');
  readonly savedConn = computed(() => {
    const id = this.editingId();
    return id ? this.connectionStore.getById(id) : undefined;
  });

  readonly filteredSaved = computed(() => {
    const q = this.filterText().trim().toLowerCase();
    const list = this.connectionStore.connections();
    if (!q) {
      return list;
    }
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.host ?? '').toLowerCase().includes(q) ||
        (c.socket ?? '').toLowerCase().includes(q) ||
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
        (s.socket ?? '').toLowerCase().includes(q)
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
  }

  colorClass(color: ConnectionColor): string {
    return CONNECTION_COLOR_CLASSES[color] ?? CONNECTION_COLOR_CLASSES.blue;
  }

  private emptyForm() {
    return {
      name: '',
      color: 'blue' as ConnectionColor,
      engine: 'mysql',
      transport: 'tcp' as 'tcp' | 'socket',
      host: '127.0.0.1',
      port: 3306,
      socket: '',
      username: 'root',
      password: '',
      rememberPassword: false,
      database: '',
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
    if (targetId === 'new') {
      this.startNewConnection();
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
    this.startNewConnection();
  }

  private openDialog(): void {
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }

  close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  startNewConnection(): void {
    this.mode.set('saved');
    this.selectedPreset.set(null);
    this.editingId.set(null);
    this.form = this.emptyForm();
    this.statusNotice.set(null);
  }

  selectSaved(conn: SavedConnection): void {
    this.mode.set('saved');
    this.selectedPreset.set(null);
    this.editingId.set(conn.id);
    this.statusNotice.set(null);
    this.form = {
      name: conn.name,
      color: conn.color,
      engine: conn.engine,
      transport: conn.transport,
      host: conn.host ?? '127.0.0.1',
      port: conn.port ?? 3306,
      socket: conn.socket ?? '',
      username: conn.username,
      password: '',
      rememberPassword: conn.rememberPassword === true && this.connectionStore.keychainAvailable(),
      database: conn.database ?? '',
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
  }

  selectPreset(srv: ServerPreset): void {
    this.mode.set('preset');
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
      database: srv.database ?? '',
      readOnly: srv.readOnly === true,
      sshEnabled: Boolean(srv.ssh),
      sshHost: srv.ssh?.host ?? '',
      sshPort: srv.ssh?.port ?? 22,
      sshUser: srv.ssh?.user ?? '',
      sshAuthMethod: presetAuthMethod,
      sshPrivateKeyPath: srv.ssh?.privateKeyPath ?? '',
      sshFingerprint: srv.ssh?.hostKeyFingerprint ?? '',
    };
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
    const defaultLabel =
      this.form.transport === 'socket'
        ? this.form.socket.trim() || 'Local Socket'
        : `${this.form.host.trim() || '127.0.0.1'}:${Number(this.form.port) || 3306}`;
    return {
      id: this.editingId() ?? undefined,
      name: this.form.name.trim() || defaultLabel,
      color: this.form.color,
      engine: this.form.engine,
      transport: this.form.transport,
      host: this.form.transport === 'tcp' ? this.form.host.trim() || '127.0.0.1' : undefined,
      port: this.form.transport === 'tcp' ? Number(this.form.port) || 3306 : undefined,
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

  async testConnection(): Promise<void> {
    if (this.testing() || this.connecting()) {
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
    const wasConnected = this.authService.connected();
    this.connecting.set(true);
    this.statusNotice.set(null);

    let savedProfile: SavedConnection | undefined;
    if (this.mode() === 'saved') {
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

      if (wasConnected) {
        this.schemaStore.reset();
        this.workspace.resetOnDisconnect();
      }
      const preferred =
        this.authService.session()?.database || this.form.database.trim() || undefined;
      await this.schemaStore.loadDatabases(preferred);
      this.close();
    } finally {
      this.connecting.set(false);
    }
  }
}
