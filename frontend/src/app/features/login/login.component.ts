import { CdkScrollable } from '@angular/cdk/scrolling';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBookmarkPlus,
  LucideCircleAlert,
  LucideCircleCheck,
  LucidePlug,
  LucidePlus,
  LucideX,
  LucideZap,
} from '@lucide/angular';
import { ServerPreset } from '../../core/models/config.model';
import { LoginRequest } from '../../core/models/session.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import {
  CONNECTION_COLOR_CLASSES,
  ConnectionColor,
  ConnectionStoreService,
  SSHAuthMethod,
  SavedConnection,
  buildLoginRequest,
} from '../../core/services/connection-store.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    CdkScrollable,
    LucidePlug,
    LucidePlus,
    LucideZap,
    LucideBookmarkPlus,
    LucideCircleAlert,
    LucideCircleCheck,
    LucideX,
  ],
  template: `
    <div class="flex h-full items-center justify-center overflow-hidden p-4 sm:p-6">
      <div class="flex max-h-[calc(100vh-4.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-sm">
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-6 py-4">
          <div>
            <h1 class="text-lg font-semibold tracking-tight">Connect to Database</h1>
            <p class="mt-0.5 text-xs text-[var(--text-muted)]">
              Select a saved connection, choose a server preset, or enter MySQL / MariaDB details.
            </p>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="connectionStore.requestOpenManager()"
              class="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85"
            >
              <svg lucidePlug [size]="12"></svg>
              <span>Manage Connections</span>
            </button>
            @if (configService.config(); as cfg) {
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {{ cfg.mode }} mode
              </span>
            }
          </div>
        </div>

        <div class="grid min-h-0 flex-1 overflow-hidden md:grid-cols-12">
          <!-- Left Column: Saved Connections + Server Presets -->
          <div cdkScrollable class="min-h-0 space-y-4 overflow-y-auto border-b border-[var(--border-subtle)] p-5 md:col-span-5 md:border-b-0 md:border-r">
            <!-- Saved Connections -->
            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Saved Connections
                </h2>
                <div class="flex items-center gap-2">
                  @if (selectedSavedId() || selectedPresetId()) {
                    <button
                      type="button"
                      (click)="clearSelection()"
                      class="text-xs text-[var(--accent)] hover:underline"
                    >
                      Custom
                    </button>
                  }
                  <button
                    type="button"
                    (click)="connectionStore.requestOpenManager('new')"
                    class="inline-flex items-center gap-0.5 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    <svg lucidePlus [size]="12"></svg>
                    <span>New</span>
                  </button>
                </div>
              </div>

              @if (savedConnections().length === 0) {
                <div class="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-app)]/50 p-3 text-xs text-[var(--text-muted)]">
                  No saved connections yet. Use <strong>Save</strong> below or open the Connection Manager.
                </div>
              } @else {
                <div class="space-y-1.5">
                  @for (conn of savedConnections(); track conn.id) {
                    <button
                      type="button"
                      (click)="selectSaved(conn)"
                      [class.ring-2]="selectedSavedId() === conn.id"
                      [class.ring-[var(--accent)]]="selectedSavedId() === conn.id"
                      class="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-left transition hover:opacity-90"
                    >
                      <div class="flex items-center justify-between gap-2">
                        <span class="flex min-w-0 items-center gap-2">
                          <span [class]="'h-2 w-2 shrink-0 rounded-full ' + colorClass(conn.color)"></span>
                          <span class="truncate text-xs font-semibold">{{ conn.name }}</span>
                        </span>
                        <span class="shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                          {{ conn.engine }}
                        </span>
                      </div>
                      <div class="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {{ conn.username }}&#64;{{ conn.transport === 'socket' ? conn.socket : (conn.host + ':' + (conn.port || 3306)) }}
                      </div>
                      @if (conn.ssh?.enabled) {
                        <div class="mt-0.5 text-[10px] text-[var(--accent)]">
                          SSH Bastion: {{ conn.ssh?.host }}:{{ conn.ssh?.port || 22 }}
                        </div>
                      }
                    </button>
                  }
                </div>
              }
            </div>

            <!-- Server Presets -->
            @if (presets().length > 0) {
              <div class="space-y-2">
                <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Server Presets
                </h2>
                <div class="space-y-1.5">
                  @for (srv of presets(); track srv.id) {
                    <button
                      type="button"
                      (click)="selectPreset(srv)"
                      [class.ring-2]="selectedPresetId() === srv.id"
                      [class.ring-[var(--accent)]]="selectedPresetId() === srv.id"
                      class="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-left transition hover:opacity-90"
                    >
                      <div class="flex items-center justify-between gap-2">
                        <span class="truncate text-xs font-semibold">{{ srv.name }}</span>
                        <span class="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                          {{ srv.engine }}
                        </span>
                      </div>
                      <div class="mt-1 truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {{ srv.socket ? srv.socket : (srv.host + ':' + (srv.port || 3306)) }}
                      </div>
                      @if (srv.ssh) {
                        <div class="mt-0.5 text-[10px] text-[var(--accent)]">
                          SSH Bastion: {{ srv.ssh.host }}:{{ srv.ssh.port || 22 }}
                        </div>
                      }
                    </button>
                  }
                </div>
              </div>
            }
          </div>

          <!-- Form column -->
          <form (ngSubmit)="submit()" class="flex min-h-0 flex-col md:col-span-7">
            <div cdkScrollable class="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-5">
            @if (!selectedPresetId()) {
              <div class="grid grid-cols-3 gap-3">
                <label class="block text-xs">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Connection Name (optional)</span>
                  <input
                    [(ngModel)]="connectionName"
                    name="connectionName"
                    type="text"
                    placeholder="My Server"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                  />
                </label>

                <label class="block text-xs">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Engine</span>
                  <select
                    [(ngModel)]="engine"
                    name="engine"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                  >
                    <option value="mysql">MySQL</option>
                    <option value="mariadb">MariaDB</option>
                  </select>
                </label>

                <label class="block text-xs">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Transport</span>
                  <select
                    [(ngModel)]="transport"
                    name="transport"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                  >
                    <option value="tcp">TCP / IP</option>
                    <option value="socket">Unix Socket</option>
                  </select>
                </label>
              </div>

              @if (transport === 'tcp') {
                <div class="grid grid-cols-3 gap-3">
                  <label class="col-span-2 block text-xs">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Host</span>
                    <input
                      [(ngModel)]="host"
                      name="host"
                      type="text"
                      required
                      placeholder="127.0.0.1"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                    />
                  </label>
                  <label class="block text-xs">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Port</span>
                    <input
                      [(ngModel)]="port"
                      name="port"
                      type="number"
                      min="1"
                      max="65535"
                      class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                    />
                  </label>
                </div>
              } @else {
                <label class="block text-xs">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Unix Socket Path</span>
                  <input
                    [(ngModel)]="socket"
                    name="socket"
                    type="text"
                    required
                    placeholder="/var/run/mysqld/mysqld.sock"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-sm"
                  />
                </label>
              }
            } @else {
              <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-muted)]">
                Connecting to preset: <strong class="text-[var(--text-primary)]">{{ selectedPreset()?.name }}</strong>
              </div>
            }

            <div class="grid grid-cols-2 gap-3">
              <label class="block text-xs">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Username</span>
                <input
                  [(ngModel)]="username"
                  name="username"
                  type="text"
                  required
                  autocomplete="username"
                  placeholder="root"
                  class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                />
              </label>

              <label class="block text-xs">
                <span class="mb-1 flex items-center justify-between gap-1 font-medium text-[var(--text-muted)]">
                  <span>Password</span>
                  @if (!selectedPresetId() && selectedSavedConn()?.hasSavedPassword) {
                    <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                      In Keychain
                    </span>
                  }
                </span>
                <input
                  [(ngModel)]="password"
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  [placeholder]="!selectedPresetId() && selectedSavedConn()?.hasSavedPassword ? 'Saved in OS Keychain (leave blank to use)' : ''"
                  class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm placeholder:text-xs"
                />
              </label>
            </div>

            @if (!selectedPresetId() && isLocalMode()) {
              <label class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <input
                  [(ngModel)]="rememberPassword"
                  name="rememberPassword"
                  type="checkbox"
                  [disabled]="!connectionStore.keychainAvailable()"
                  class="rounded border-[var(--border-subtle)] disabled:opacity-40"
                />
                <span>
                  {{ connectionStore.keychainAvailable() ? 'Save password in OS Keychain when saved' : 'OS Keychain unavailable in this environment' }}
                </span>
              </label>
            }

            <div class="grid grid-cols-2 gap-3">
              <label class="block text-xs">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Default Database (optional)</span>
                <input
                  [(ngModel)]="database"
                  name="database"
                  type="text"
                  placeholder="woodb_dev"
                  class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                />
              </label>

              @if (!selectedPresetId()) {
                <label class="block text-xs">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">TLS</span>
                  <select
                    [(ngModel)]="tls"
                    name="tls"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                  >
                    <option value="preferred">Preferred</option>
                    <option value="true">Required (Verify CA)</option>
                    <option value="skip-verify">Encrypted (Skip Verify)</option>
                    <option value="false">Disabled</option>
                  </select>
                </label>
              }
            </div>

            <!-- SSH Tunnel -->
            <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 text-xs">
              <label class="flex items-center gap-2 font-medium">
                <input [(ngModel)]="sshEnabled" name="sshEnabled" type="checkbox" />
                <span>Connect via SSH Tunnel (Bastion)</span>
              </label>

              @if (sshEnabled) {
                <div class="mt-3 space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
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
                        [(ngModel)]="sshHost"
                        name="sshHost"
                        type="text"
                        placeholder="bastion.example.com"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                      />
                    </label>
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">SSH Port</span>
                      <input
                        [(ngModel)]="sshPort"
                        name="sshPort"
                        type="number"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                      />
                    </label>
                  </div>

                  <div class="grid grid-cols-2 gap-2">
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">SSH User</span>
                      <input
                        [(ngModel)]="sshUser"
                        name="sshUser"
                        type="text"
                        placeholder="ubuntu"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono"
                      />
                    </label>
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">Auth Method</span>
                      <select
                        [(ngModel)]="sshAuthMethod"
                        name="sshAuthMethod"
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

                  @if (sshAuthMethod === 'password') {
                    <label class="block">
                      <span class="mb-1 flex items-center justify-between gap-1 text-[var(--text-muted)]">
                        <span>SSH Password</span>
                        @if (!selectedPresetId() && selectedSavedConn()?.ssh?.hasSavedSecret) {
                          <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                            In Keychain
                          </span>
                        }
                      </span>
                      <input
                        [(ngModel)]="sshPassword"
                        name="sshPassword"
                        type="password"
                        [placeholder]="!selectedPresetId() && selectedSavedConn()?.ssh?.hasSavedSecret ? 'Saved in OS Keychain (leave blank to use)' : ''"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 placeholder:text-[11px]"
                      />
                    </label>
                    @if (!selectedPresetId() && connectionStore.keychainAvailable()) {
                      <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <input [(ngModel)]="sshRememberSecret" name="sshRememberSecret" type="checkbox" />
                        <span>Save SSH password in OS Keychain</span>
                      </label>
                    }
                  } @else if (sshAuthMethod === 'agent') {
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
                  } @else if (sshAuthMethod === 'key_file') {
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">Private Key File Path</span>
                      <input
                        [(ngModel)]="sshPrivateKeyPath"
                        name="sshPrivateKeyPath"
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
                            (click)="sshPrivateKeyPath = k.displayPath"
                            [class.border-[var(--accent)]]="sshPrivateKeyPath === k.displayPath"
                            [class.text-[var(--accent)]]="sshPrivateKeyPath === k.displayPath"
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
                        @if (!selectedPresetId() && selectedSavedConn()?.ssh?.hasSavedSecret) {
                          <span class="rounded bg-emerald-500/15 px-1 py-0.2 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                            In Keychain
                          </span>
                        }
                      </span>
                      <input
                        [(ngModel)]="sshPassphrase"
                        name="sshPassphrase"
                        type="password"
                        [placeholder]="!selectedPresetId() && selectedSavedConn()?.ssh?.hasSavedSecret ? 'Saved in OS Keychain (leave blank to use)' : ''"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 placeholder:text-[11px]"
                      />
                    </label>
                    @if (!selectedPresetId() && connectionStore.keychainAvailable()) {
                      <label class="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <input [(ngModel)]="sshRememberSecret" name="sshRememberSecret" type="checkbox" />
                        <span>Save passphrase in OS Keychain</span>
                      </label>
                    }
                  } @else {
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">SSH Private Key (PEM)</span>
                      <textarea
                        [(ngModel)]="sshPrivateKey"
                        name="sshPrivateKey"
                        rows="3"
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2 font-mono text-[11px]"
                      ></textarea>
                    </label>
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">Key Passphrase (optional)</span>
                      <input
                        [(ngModel)]="sshPassphrase"
                        name="sshPassphrase"
                        type="password"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
                      />
                    </label>
                  }

                  <label class="block">
                    <span class="mb-1 block text-[var(--text-muted)]">Host Key SHA256 Fingerprint (optional pin)</span>
                    <input
                      [(ngModel)]="sshFingerprint"
                      name="sshFingerprint"
                      type="text"
                      placeholder="SHA256:..."
                      class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 font-mono text-[11px]"
                    />
                  </label>
                </div>
              }
            </div>

            <label class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <input
                [(ngModel)]="readOnly"
                name="readOnly"
                type="checkbox"
                class="rounded border-[var(--border-subtle)]"
              />
              <span>Open session in read-only mode</span>
            </label>
            </div>

            <!-- Pinned Status / Error Banners (always visible above buttons) -->
            @if (statusNotice() || authService.error()) {
              <div class="shrink-0 space-y-1.5 border-t border-[var(--border-subtle)] px-5 pt-3">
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
                    class="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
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
                      aria-label="Dismiss status message"
                      class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-70 hover:opacity-100"
                    >
                      <svg lucideX [size]="12"></svg>
                    </button>
                  </div>
                }

                @if (authService.error(); as err) {
                  <div
                    role="alert"
                    aria-live="polite"
                    class="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
                  >
                    <svg lucideCircleAlert [size]="14" class="mt-0.5 shrink-0"></svg>
                    <div class="max-h-24 min-w-0 flex-1 overflow-y-auto break-words leading-relaxed">
                      {{ err }}
                    </div>
                    <button
                      type="button"
                      (click)="authService.error.set(null)"
                      aria-label="Dismiss connection error"
                      class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded opacity-70 hover:opacity-100"
                    >
                      <svg lucideX [size]="12"></svg>
                    </button>
                  </div>
                }
              </div>
            }

            <div class="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/30 px-5 py-3">
              <button
                type="button"
                (click)="testConnection()"
                [disabled]="testing() || authService.loggingIn()"
                class="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                <svg lucideZap [size]="13"></svg>
                <span>{{ testing() ? 'Testing...' : 'Test Connection' }}</span>
              </button>

              @if (!selectedPresetId()) {
                <button
                  type="button"
                  (click)="saveProfile()"
                  [disabled]="testing() || authService.loggingIn()"
                  class="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                >
                  <svg lucideBookmarkPlus [size]="13"></svg>
                  <span>Save Connection</span>
                </button>
              }

              <button
                type="submit"
                [disabled]="authService.loggingIn() || testing()"
                class="flex-1 rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
              >
                {{ authService.loggingIn() ? 'Connecting...' : 'Connect' }}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `,
})
export class LoginComponent {
  readonly configService = inject(ConfigService);
  readonly authService = inject(AuthService);
  readonly connectionStore = inject(ConnectionStoreService);
  private readonly schemaStore = inject(SchemaStoreService);

  readonly selectedSavedId = signal<string | null>(null);
  readonly selectedPresetId = signal<string | null>(null);
  readonly testing = signal(false);
  readonly statusNotice = signal<{ ok: boolean; message: string } | null>(null);

  readonly savedConnections = () => this.connectionStore.connections();
  readonly presets = () => this.configService.config()?.servers ?? [];
  readonly selectedPreset = () =>
    this.presets().find((s) => s.id === this.selectedPresetId()) ?? null;
  readonly selectedSavedConn = computed(() => {
    const id = this.selectedSavedId();
    return id ? this.connectionStore.getById(id) : undefined;
  });
  readonly isLocalMode = computed(() => this.configService.config()?.mode === 'local');

  connectionName = '';
  engine = 'mysql';
  transport: 'tcp' | 'socket' = 'tcp';
  host = '127.0.0.1';
  port = 3306;
  socket = '';
  username = 'root';
  password = '';
  rememberPassword = false;
  database = '';
  tls = 'preferred';
  readOnly = false;

  sshEnabled = false;
  sshHost = '';
  sshPort = 22;
  sshUser = '';
  sshAuthMethod: SSHAuthMethod = 'key';
  sshPassword = '';
  sshPrivateKey = '';
  sshPrivateKeyPath = '';
  sshPassphrase = '';
  sshRememberSecret = false;
  sshFingerprint = '';

  constructor() {
    effect(() => {
      const local = this.isLocalMode();
      if (
        local &&
        !this.selectedSavedId() &&
        !this.selectedPresetId() &&
        !this.sshPrivateKey &&
        this.sshAuthMethod === 'key'
      ) {
        this.sshAuthMethod = 'key_file';
      }
    });

    effect(() => {
      const saved = this.savedConnections();
      const presets = this.presets();
      if (this.selectedSavedId() || this.selectedPresetId()) {
        return;
      }
      if (saved.length > 0) {
        this.selectSaved(saved[0]);
      } else if (presets.length > 0) {
        this.selectPreset(presets[0]);
      }
    });
  }

  applyLocalSSHHost(alias: string): void {
    const entry = this.connectionStore.localSSH()?.hosts.find((h) => h.alias === alias);
    if (!entry) {
      return;
    }
    this.sshHost = entry.hostName || entry.alias;
    if (entry.port && entry.port > 0) {
      this.sshPort = entry.port;
    }
    if (entry.user) {
      this.sshUser = entry.user;
    }
    if (entry.identityFile) {
      this.sshPrivateKeyPath = entry.identityFile;
      this.sshAuthMethod = 'key_file';
    }
  }

  colorClass(color: ConnectionColor): string {
    return CONNECTION_COLOR_CLASSES[color] ?? CONNECTION_COLOR_CLASSES.blue;
  }

  selectSaved(conn: SavedConnection): void {
    this.selectedSavedId.set(conn.id);
    this.selectedPresetId.set(null);
    this.statusNotice.set(null);
    this.connectionName = conn.name;
    this.engine = conn.engine;
    this.transport = conn.transport;
    this.host = conn.host ?? '127.0.0.1';
    this.port = conn.port ?? 3306;
    this.socket = conn.socket ?? '';
    this.username = conn.username;
    this.password = '';
    this.rememberPassword = conn.rememberPassword === true && this.connectionStore.keychainAvailable();
    this.database = conn.database ?? '';
    this.tls = conn.tls ?? 'preferred';
    this.readOnly = conn.readOnly === true;
    if (conn.ssh?.enabled) {
      this.sshEnabled = true;
      this.sshHost = conn.ssh.host ?? '';
      this.sshPort = conn.ssh.port ?? 22;
      this.sshUser = conn.ssh.user ?? '';
      this.sshAuthMethod =
        conn.ssh.authMethod ??
        (conn.ssh.privateKeyPath ? 'key_file' : this.isLocalMode() ? 'key_file' : 'key');
      this.sshPrivateKeyPath = conn.ssh.privateKeyPath ?? '';
      this.sshRememberSecret =
        conn.ssh.rememberSecret === true && this.connectionStore.keychainAvailable();
      this.sshFingerprint = conn.ssh.hostKeyFingerprint ?? '';
    } else {
      this.sshEnabled = false;
      this.sshPrivateKeyPath = '';
      this.sshRememberSecret = false;
    }
  }

  selectPreset(srv: ServerPreset): void {
    this.selectedPresetId.set(srv.id);
    this.selectedSavedId.set(null);
    this.statusNotice.set(null);
    this.database = srv.database ?? '';
    this.readOnly = srv.readOnly === true;
    if (srv.ssh) {
      this.sshEnabled = true;
      this.sshHost = srv.ssh.host;
      this.sshPort = srv.ssh.port ?? 22;
      this.sshUser = srv.ssh.user ?? '';
      this.sshAuthMethod = srv.ssh.useAgent
        ? 'agent'
        : srv.ssh.privateKeyPath
          ? 'key_file'
          : this.isLocalMode()
            ? 'key_file'
            : 'key';
      this.sshPrivateKeyPath = srv.ssh.privateKeyPath ?? '';
      this.sshFingerprint = srv.ssh.hostKeyFingerprint ?? '';
    } else {
      this.sshEnabled = false;
      this.sshPrivateKeyPath = '';
    }
  }

  clearSelection(): void {
    this.selectedPresetId.set(null);
    this.selectedSavedId.set(null);
    this.connectionName = '';
    this.sshAuthMethod = this.isLocalMode() ? 'key_file' : 'key';
    this.sshPrivateKeyPath = '';
    this.statusNotice.set(null);
  }

  private buildPayload(): LoginRequest {
    const presetId = this.selectedPresetId();
    const sshPayload = this.sshEnabled
      ? {
          enabled: true,
          host: this.sshHost,
          port: Number(this.sshPort) || 22,
          user: this.sshUser,
          password: this.sshAuthMethod === 'password' ? this.sshPassword : undefined,
          privateKey: this.sshAuthMethod === 'key' ? this.sshPrivateKey : undefined,
          privateKeyPath:
            this.sshAuthMethod === 'key_file'
              ? this.sshPrivateKeyPath.trim() || undefined
              : undefined,
          passphrase:
            (this.sshAuthMethod === 'key' || this.sshAuthMethod === 'key_file') &&
            this.sshPassphrase
              ? this.sshPassphrase
              : undefined,
          useAgent: this.sshAuthMethod === 'agent' ? true : undefined,
          hostKeyFingerprint: this.sshFingerprint || undefined,
        }
      : undefined;

    if (presetId) {
      return {
        serverId: presetId,
        username: this.username,
        password: this.password,
        database: this.database,
        readOnly: this.readOnly,
        ssh: sshPayload,
      };
    }

    const savedId = this.selectedSavedId();
    const savedConn = savedId ? this.connectionStore.getById(savedId) : undefined;
    if (savedConn) {
      return buildLoginRequest(
        {
          ...savedConn,
          name: this.connectionName.trim() || savedConn.name,
          engine: this.engine,
          transport: this.transport,
          host: this.host,
          port: Number(this.port) || 3306,
          socket: this.socket,
          username: this.username,
          database: this.database || undefined,
          tls: this.tls,
          readOnly: this.readOnly,
          ssh: this.sshEnabled
            ? {
                enabled: true,
                host: this.sshHost,
                port: Number(this.sshPort) || 22,
                user: this.sshUser,
                authMethod: this.sshAuthMethod,
                privateKeyPath:
                  this.sshAuthMethod === 'key_file'
                    ? this.sshPrivateKeyPath.trim() || undefined
                    : undefined,
                hostKeyFingerprint: this.sshFingerprint || undefined,
              }
            : undefined,
        },
        {
          password: this.password,
          sshPassword: this.sshPassword,
          sshPrivateKey: this.sshPrivateKey,
          sshPassphrase: this.sshPassphrase,
        }
      );
    }

    return {
      label: this.connectionName.trim() || undefined,
      engine: this.engine,
      host: this.transport === 'tcp' ? this.host : undefined,
      port: this.transport === 'tcp' ? Number(this.port) || 3306 : undefined,
      socket: this.transport === 'socket' ? this.socket : undefined,
      username: this.username,
      password: this.password,
      database: this.database,
      tls: this.tls,
      readOnly: this.readOnly,
      ssh: sshPayload,
    };
  }

  async saveProfile(): Promise<void> {
    if (this.selectedPresetId()) {
      return;
    }
    const fallbackLabel =
      this.transport === 'socket'
        ? this.socket.trim() || 'Local Socket'
        : `${this.host.trim() || '127.0.0.1'}:${Number(this.port) || 3306}`;
    const existing = this.selectedSavedId()
      ? this.connectionStore.getById(this.selectedSavedId()!)
      : undefined;

    try {
      const saved = await this.connectionStore.save({
        id: existing?.id,
        name: this.connectionName.trim() || fallbackLabel,
        color: existing?.color ?? 'blue',
        engine: this.engine,
        transport: this.transport,
        host: this.transport === 'tcp' ? this.host.trim() || '127.0.0.1' : undefined,
        port: this.transport === 'tcp' ? Number(this.port) || 3306 : undefined,
        socket: this.transport === 'socket' ? this.socket.trim() : undefined,
        username: this.username.trim(),
        password:
          this.connectionStore.keychainAvailable() && this.rememberPassword
            ? this.password
            : undefined,
        rememberPassword: this.connectionStore.keychainAvailable() && this.rememberPassword,
        database: this.database.trim() || undefined,
        tls: this.tls,
        readOnly: this.readOnly,
        ssh: this.sshEnabled
          ? {
              enabled: true,
              host: this.sshHost.trim(),
              port: Number(this.sshPort) || 22,
              user: this.sshUser.trim(),
              authMethod: this.sshAuthMethod,
              privateKeyPath:
                this.sshAuthMethod === 'key_file'
                  ? this.sshPrivateKeyPath.trim() || undefined
                  : undefined,
              rememberSecret:
                this.connectionStore.keychainAvailable() &&
                this.sshRememberSecret &&
                (this.sshAuthMethod === 'password' || this.sshAuthMethod === 'key_file'),
              secret:
                this.connectionStore.keychainAvailable() && this.sshRememberSecret
                  ? this.sshAuthMethod === 'password'
                    ? this.sshPassword
                    : this.sshAuthMethod === 'key_file'
                      ? this.sshPassphrase
                      : undefined
                  : undefined,
              hostKeyFingerprint: this.sshFingerprint.trim() || undefined,
            }
          : undefined,
      });
      this.selectedSavedId.set(saved.id);
      this.connectionName = saved.name;
      if (saved.hasSavedPassword) {
        this.password = '';
      }
      if (saved.ssh?.hasSavedSecret) {
        this.sshPassword = '';
        this.sshPassphrase = '';
      }
      this.statusNotice.set({ ok: true, message: `Saved connection "${saved.name}".` });
    } catch (err: unknown) {
      this.statusNotice.set({
        ok: false,
        message: extractApiError(err, 'Failed to save connection'),
      });
    }
  }

  async testConnection(): Promise<void> {
    if (this.testing() || this.authService.loggingIn()) {
      return;
    }
    this.testing.set(true);
    this.statusNotice.set(null);
    try {
      const res = await this.authService.testConnection(this.buildPayload());
      const ver = res.serverVersion ? ` (${res.serverVersion})` : '';
      this.statusNotice.set({
        ok: true,
        message: `Connected cleanly to ${res.engine.toUpperCase()}${ver} in ${res.latencyMs} ms.`,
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

  async submit(): Promise<void> {
    this.statusNotice.set(null);
    const savedId = this.selectedSavedId();
    const ok = await this.authService.login(this.buildPayload());

    if (ok) {
      if (savedId) {
        await this.connectionStore.markUsed(savedId);
      } else {
        this.connectionStore.setActiveConnectionId(null);
      }
      const preferred = this.authService.session()?.database || this.database || undefined;
      await this.schemaStore.loadDatabases(preferred);
    }
  }
}
