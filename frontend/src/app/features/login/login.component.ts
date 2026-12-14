import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ServerPreset } from '../../core/models/config.model';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <div class="flex h-full items-center justify-center overflow-y-auto p-6">
      <div class="w-full max-w-3xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-6 shadow-sm">
        <div class="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-4">
          <div>
            <h1 class="text-lg font-semibold tracking-tight">Connect to Database</h1>
            <p class="mt-0.5 text-xs text-[var(--text-muted)]">
              Select a configured preset or enter MySQL / MariaDB connection details.
            </p>
          </div>
          @if (configService.config(); as cfg) {
            <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              {{ cfg.mode }} mode
            </span>
          }
        </div>

        <div class="grid gap-6 md:grid-cols-12">
          <!-- Presets column -->
          @if (presets().length > 0) {
            <div class="space-y-2 md:col-span-5">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Server Presets
                </h2>
                @if (selectedPresetId()) {
                  <button
                    type="button"
                    (click)="clearPreset()"
                    class="text-xs text-[var(--accent)] hover:underline"
                  >
                    Use custom
                  </button>
                }
              </div>

              <div class="space-y-2">
                @for (srv of presets(); track srv.id) {
                  <button
                    type="button"
                    (click)="selectPreset(srv)"
                    [class.ring-2]="selectedPresetId() === srv.id"
                    [class.ring-[var(--accent)]]="selectedPresetId() === srv.id"
                    class="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-left transition hover:opacity-90"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <span class="truncate text-sm font-medium">{{ srv.name }}</span>
                      <span class="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700 dark:text-sky-300">
                        {{ srv.engine }}
                      </span>
                    </div>
                    <div class="mt-1 truncate font-mono text-xs text-[var(--text-muted)]">
                      {{ srv.socket ? srv.socket : (srv.host + ':' + (srv.port || 3306)) }}
                    </div>
                    @if (srv.ssh) {
                      <div class="mt-1 text-[11px] text-[var(--accent)]">
                        SSH Bastion: {{ srv.ssh.host }}:{{ srv.ssh.port || 22 }}
                      </div>
                    }
                  </button>
                }
              </div>
            </div>
          }

          <!-- Form column -->
          <form
            (ngSubmit)="submit()"
            [class.md:col-span-7]="presets().length > 0"
            [class.md:col-span-12]="presets().length === 0"
            class="space-y-3.5"
          >
            @if (!selectedPresetId()) {
              <div class="grid grid-cols-2 gap-3">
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
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Password</span>
                <input
                  [(ngModel)]="password"
                  name="password"
                  type="password"
                  autocomplete="current-password"
                  class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>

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
                        <option value="key">Private Key (PEM)</option>
                        <option value="password">Password</option>
                      </select>
                    </label>
                  </div>

                  @if (sshAuthMethod === 'password') {
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">SSH Password</span>
                      <input
                        [(ngModel)]="sshPassword"
                        name="sshPassword"
                        type="password"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
                      />
                    </label>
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

            @if (authService.error(); as err) {
              <div class="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {{ err }}
              </div>
            }

            <div class="pt-1">
              <button
                type="submit"
                [disabled]="authService.loggingIn()"
                class="w-full rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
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
  private readonly schemaStore = inject(SchemaStoreService);

  readonly selectedPresetId = signal<string | null>(null);
  readonly presets = () => this.configService.config()?.servers ?? [];
  readonly selectedPreset = () =>
    this.presets().find((s) => s.id === this.selectedPresetId()) ?? null;

  engine = 'mysql';
  transport: 'tcp' | 'socket' = 'tcp';
  host = '127.0.0.1';
  port = 3306;
  socket = '';
  username = 'root';
  password = '';
  database = '';
  tls = 'preferred';
  readOnly = false;

  sshEnabled = false;
  sshHost = '';
  sshPort = 22;
  sshUser = '';
  sshAuthMethod: 'key' | 'password' = 'key';
  sshPassword = '';
  sshPrivateKey = '';
  sshPassphrase = '';
  sshFingerprint = '';

  constructor() {
    effect(() => {
      const list = this.presets();
      if (list.length > 0 && this.selectedPresetId() === null) {
        this.selectPreset(list[0]);
      }
    });
  }

  selectPreset(srv: ServerPreset): void {
    this.selectedPresetId.set(srv.id);
    this.database = srv.database ?? '';
    if (srv.ssh) {
      this.sshEnabled = true;
      this.sshHost = srv.ssh.host;
      this.sshPort = srv.ssh.port ?? 22;
      this.sshUser = srv.ssh.user ?? '';
      this.sshFingerprint = srv.ssh.hostKeyFingerprint ?? '';
    } else {
      this.sshEnabled = false;
    }
  }

  clearPreset(): void {
    this.selectedPresetId.set(null);
  }

  async submit(): Promise<void> {
    const presetId = this.selectedPresetId();
    const sshPayload = this.sshEnabled
      ? {
          enabled: true,
          host: this.sshHost,
          port: Number(this.sshPort) || 22,
          user: this.sshUser,
          password: this.sshAuthMethod === 'password' ? this.sshPassword : undefined,
          privateKey: this.sshAuthMethod === 'key' ? this.sshPrivateKey : undefined,
          passphrase:
            this.sshAuthMethod === 'key' && this.sshPassphrase
              ? this.sshPassphrase
              : undefined,
          hostKeyFingerprint: this.sshFingerprint || undefined,
        }
      : undefined;

    const ok = await this.authService.login(
      presetId
        ? {
            serverId: presetId,
            username: this.username,
            password: this.password,
            database: this.database,
            readOnly: this.readOnly,
            ssh: sshPayload,
          }
        : {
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
          }
    );

    if (ok) {
      const preferred = this.authService.session()?.database || this.database || undefined;
      await this.schemaStore.loadDatabases(preferred);
    }
  }
}
