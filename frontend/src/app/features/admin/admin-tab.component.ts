import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ProcessInfo,
  ServerStatus,
  ServerVariable,
  UserAccount,
} from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

const PRIVILEGE_LIST = [
  'ALL PRIVILEGES',
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'CREATE',
  'ALTER',
  'DROP',
  'INDEX',
  'REFERENCES',
  'CREATE VIEW',
  'SHOW VIEW',
  'CREATE ROUTINE',
  'ALTER ROUTINE',
  'EXECUTE',
  'TRIGGER',
  'EVENT',
];

@Component({
  selector: 'app-admin-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkScrollable, FormsModule],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <!-- Sub-navigation -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-2">
        <div class="flex items-center gap-3">
          <h1 class="text-xs font-semibold">{{ isSqlite() ? 'SQLite Database Info & PRAGMAs' : 'Server Administration' }}</h1>
          <div class="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              (click)="switchView('metrics')"
              [class.bg-[var(--bg-panel)]]="subView() === 'metrics'"
              [class.font-semibold]="subView() === 'metrics'"
              [class.shadow-[var(--shadow-xs)]]="subView() === 'metrics'"
              class="rounded px-2.5 py-1"
            >
              {{ isSqlite() ? 'Database Info' : 'Metrics' }}
            </button>
            @if (capabilities()?.supportsProcessList !== false) {
              <button
                type="button"
                (click)="switchView('processes')"
                [class.bg-[var(--bg-panel)]]="subView() === 'processes'"
                [class.font-semibold]="subView() === 'processes'"
                [class.shadow-[var(--shadow-xs)]]="subView() === 'processes'"
                class="rounded px-2.5 py-1"
              >
                Process List
              </button>
            }
            @if (capabilities()?.supportsUsers !== false) {
              <button
                type="button"
                (click)="switchView('users')"
                [class.bg-[var(--bg-panel)]]="subView() === 'users'"
                [class.font-semibold]="subView() === 'users'"
                [class.shadow-[var(--shadow-xs)]]="subView() === 'users'"
                class="rounded px-2.5 py-1"
              >
                Users &amp; Privileges
              </button>
            }
            <button
              type="button"
              (click)="switchView('variables')"
              [class.bg-[var(--bg-panel)]]="subView() === 'variables'"
              [class.font-semibold]="subView() === 'variables'"
              [class.shadow-[var(--shadow-xs)]]="subView() === 'variables'"
              class="rounded px-2.5 py-1"
            >
              {{ isSqlite() ? 'PRAGMAs' : 'Variables' }}
            </button>
          </div>
        </div>

        <div class="flex items-center gap-2 text-xs">
          @if (subView() === 'metrics' || subView() === 'processes') {
            <label class="flex items-center gap-1.5 text-[var(--text-muted)]">
              <span>Auto:</span>
              <select
                [ngModel]="refreshIntervalSec()"
                (ngModelChange)="setAutoRefresh($event)"
                name="adminAutoRefresh"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 text-[var(--text-primary)]"
              >
                <option [ngValue]="0">Off</option>
                <option [ngValue]="2">2s</option>
                <option [ngValue]="5">5s</option>
                <option [ngValue]="10">10s</option>
              </select>
            </label>
          }
          <button
            type="button"
            (click)="refreshActive()"
            [disabled]="loading()"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
          >
            {{ loading() ? 'Loading...' : 'Refresh' }}
          </button>
        </div>
      </div>

      @if (error(); as err) {
        <div class="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }

      <!-- Metrics -->
      @if (subView() === 'metrics') {
        <div cdkScrollable class="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          @if (status(); as st) {
            @if (!isSqlite()) {
              <div class="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">Uptime</div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ formatUptime(st.uptimeSec) }}</div>
                </div>
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">Connections</div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ st.threadsConnected }}</div>
                </div>
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">
                    {{ isPostgres() ? 'Active Queries' : 'Threads Running' }}
                  </div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ st.threadsRunning }}</div>
                </div>
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">Queries / sec</div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ qps() === null ? '-' : qps() }}</div>
                </div>
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">
                    {{ isPostgres() ? 'Transactions' : 'Total Questions' }}
                  </div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ st.questions }}</div>
                </div>
                <div class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                  <div class="text-[11px] text-[var(--text-muted)]">
                    {{ isPostgres() ? 'Deadlocks' : 'Slow Queries' }}
                  </div>
                  <div class="mt-1 font-mono text-base font-semibold">{{ st.slowQueries }}</div>
                </div>
              </div>
            }

            <div class="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <table class="w-full border-collapse text-left">
                <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <tr>
                    <th class="px-3 py-2">{{ isSqlite() ? 'SQLite Property' : 'Status Counter' }}</th>
                    <th class="px-3 py-2">Value</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[var(--border-subtle)]">
                  @for (entry of metricEntries(); track entry[0]) {
                    <tr>
                      <td class="px-3 py-1.5 font-mono font-medium">{{ entry[0] }}</td>
                      <td class="px-3 py-1.5 font-mono text-[var(--text-muted)]">{{ entry[1] }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }

      <!-- Process List -->
      @else if (subView() === 'processes') {
        <div cdkScrollable class="min-h-0 flex-1 overflow-auto p-4 text-xs">
          <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <table class="w-full border-collapse text-left">
              <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <tr>
                  <th class="px-3 py-2">ID</th>
                  <th class="px-3 py-2">User</th>
                  <th class="px-3 py-2">Host</th>
                  <th class="px-3 py-2">DB</th>
                  <th class="px-3 py-2">Command</th>
                  <th class="px-3 py-2">Time</th>
                  <th class="px-3 py-2">State</th>
                  <th class="px-3 py-2">Info</th>
                  @if (!isReadOnly()) {
                    <th class="px-3 py-2 text-right">Actions</th>
                  }
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @for (p of processes(); track p.id) {
                  <tr class="hover:bg-[var(--bg-elevated)]/60">
                    <td class="px-3 py-1.5 font-mono">{{ p.id }}</td>
                    <td class="px-3 py-1.5 font-mono">{{ p.user }}</td>
                    <td class="px-3 py-1.5 font-mono text-[var(--text-muted)]">{{ p.host }}</td>
                    <td class="px-3 py-1.5 font-mono">{{ p.database || '-' }}</td>
                    <td class="px-3 py-1.5">{{ p.command }}</td>
                    <td class="px-3 py-1.5 font-mono">{{ p.time }}s</td>
                    <td class="px-3 py-1.5 text-[var(--text-muted)]">{{ p.state }}</td>
                    <td class="max-w-72 truncate px-3 py-1.5 font-mono">{{ p.info }}</td>
                    @if (!isReadOnly()) {
                      <td class="px-3 py-1.5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          (click)="killProc(p.id, true)"
                          class="text-amber-600 hover:underline dark:text-amber-300"
                        >
                          Kill Query
                        </button>
                        <button
                          type="button"
                          (click)="killProc(p.id, false)"
                          class="text-red-600 hover:underline dark:text-red-400"
                        >
                          Kill Conn
                        </button>
                      </td>
                    }
                  </tr>
                } @empty {
                  <tr>
                    <td [attr.colspan]="isReadOnly() ? 8 : 9" class="p-4 text-center text-[var(--text-muted)]">
                      No active processes returned.
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      <!-- Users & Privileges -->
      @else if (subView() === 'users') {
        <div class="grid min-h-0 flex-1 gap-4 overflow-hidden p-4 text-xs md:grid-cols-12">
          <!-- Accounts list -->
          <div class="flex min-h-0 flex-col rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] md:col-span-5">
            <div class="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
              <span class="font-semibold">Accounts ({{ users().length }})</span>
              @if (!isReadOnly()) {
                <button
                  type="button"
                  (click)="openCreateUserDialog()"
                  class="rounded bg-[var(--accent)] px-2.5 py-1 font-semibold text-white dark:text-slate-950"
                >
                  + Create {{ supportsUserHost() ? 'User' : 'Role' }}
                </button>
              }
            </div>
            <div cdkScrollable class="min-h-0 flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto">
              @for (u of users(); track u.user + '@' + u.host) {
                <div
                  (click)="selectUser(u)"
                  [class.bg-[var(--bg-elevated)]]="selectedUser()?.user === u.user && selectedUser()?.host === u.host"
                  class="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 hover:bg-[var(--bg-elevated)]/60"
                >
                  <div class="min-w-0">
                    <div class="truncate font-mono font-semibold">
                      @if (supportsUserHost()) {
                        '{{ u.user }}'&#64;'{{ u.host }}'
                      } @else {
                        {{ u.user }}
                      }
                    </div>
                    <div class="flex flex-wrap items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <span>{{ u.plugin || 'default' }}</span>
                      @for (attr of u.attributes ?? []; track attr) {
                        <span class="rounded bg-[var(--bg-elevated)] px-1 py-0.2 font-mono text-[9px] font-semibold">
                          {{ attr }}
                        </span>
                      }
                      @if (u.locked) {
                        <span class="ml-1 text-red-600 dark:text-red-400">(locked)</span>
                      }
                    </div>
                  </div>
                  @if (!isReadOnly()) {
                    <button
                      type="button"
                      (click)="openDropUserDialog($event, u)"
                      class="rounded px-1.5 py-0.5 text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      Drop
                    </button>
                  }
                </div>
              }
            </div>
          </div>

          <!-- Grants & Privilege Editor -->
          <div cdkScrollable class="min-h-0 space-y-4 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 md:col-span-7">
            @if (selectedUser(); as sel) {
              <div>
                <h2 class="text-sm font-semibold font-mono">
                  @if (supportsUserHost()) {
                    '{{ sel.user }}'&#64;'{{ sel.host }}'
                  } @else {
                    {{ sel.user }}
                  }
                </h2>
                <h3 class="mt-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Current Grants
                </h3>
                <div class="space-y-1">
                  @for (g of userGrants(); track $index) {
                    <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ g }}</pre>
                  } @empty {
                    <p class="text-[var(--text-muted)]">No grants returned.</p>
                  }
                </div>
              </div>

              @if (!isReadOnly()) {
                <div class="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Grant / Revoke Privileges
                  </h3>

                  <div [class]="isPostgres() ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'">
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">
                        {{ isPostgres() ? 'Database' : 'Database (* for global)' }}
                      </span>
                      <input
                        [(ngModel)]="privDb"
                        name="privDb"
                        list="bayan-priv-dbs"
                        [placeholder]="isPostgres() ? 'postgres' : '*'"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                      />
                    </label>
                    @if (isPostgres()) {
                      <label class="block">
                        <span class="mb-1 block text-[var(--text-muted)]">Schema (optional)</span>
                        <input
                          [(ngModel)]="privSchema"
                          name="privSchema"
                          placeholder="public"
                          class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                        />
                      </label>
                    }
                    <label class="block">
                      <span class="mb-1 block text-[var(--text-muted)]">Table (* for all)</span>
                      <input
                        [(ngModel)]="privTable"
                        name="privTable"
                        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                      />
                    </label>
                  </div>
                  <datalist id="bayan-priv-dbs">
                    @if (!isPostgres()) {
                      <option value="*"></option>
                    }
                    @for (db of schemaStore.databases(); track db.name) {
                      <option [value]="db.name"></option>
                    }
                  </datalist>

                  <div class="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 sm:grid-cols-3">
                    @for (p of privilegeList(); track p) {
                      <label class="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          [checked]="selectedPrivileges().has(p)"
                          (change)="togglePrivilege(p, $any($event.target).checked)"
                        />
                        <span class="font-mono text-[11px]">{{ p }}</span>
                      </label>
                    }
                  </div>

                  <label class="flex items-center gap-2">
                    <input [(ngModel)]="withGrantOption" name="withGrantOption" type="checkbox" />
                    <span>WITH GRANT OPTION</span>
                  </label>

                  @if (userPreviewSQL(); as sql) {
                    <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ sql }}</pre>
                  }

                  <div class="flex flex-wrap gap-2">
                    <button
                      type="button"
                      (click)="applyPrivileges('grant', true)"
                      [disabled]="selectedPrivileges().size === 0 || busy()"
                      class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium disabled:opacity-40"
                    >
                      Preview Grant
                    </button>
                    <button
                      type="button"
                      (click)="applyPrivileges('grant', false)"
                      [disabled]="selectedPrivileges().size === 0 || busy()"
                      class="rounded bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:text-slate-950"
                    >
                      Grant
                    </button>
                    <button
                      type="button"
                      (click)="applyPrivileges('revoke', false)"
                      [disabled]="selectedPrivileges().size === 0 || busy()"
                      class="rounded bg-red-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              }
            } @else {
              <p class="text-[var(--text-muted)]">Select a user account to inspect and manage grants.</p>
            }
          </div>
        </div>
      }

      <!-- Server Variables -->
      @else {
        <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 text-xs">
          <form (ngSubmit)="loadVariables()" class="flex items-center gap-2">
            <input
              [(ngModel)]="varFilter"
              name="varFilter"
              type="search"
              [placeholder]="isSqlite() ? 'Filter PRAGMAs (e.g. journal_mode)...' : 'Filter global variables (e.g. max_connections)...'"
              class="w-80 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 font-mono"
            />
            <button
              type="submit"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Filter
            </button>
          </form>

          <div cdkScrollable class="min-h-0 flex-1 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <table class="w-full border-collapse text-left">
              <thead class="sticky top-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <tr>
                  <th class="px-3 py-2">Variable</th>
                  <th class="px-3 py-2">Value</th>
                  @if (!isReadOnly()) {
                    <th class="px-3 py-2 text-right">Edit</th>
                  }
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @for (v of variables(); track v.name) {
                  <tr class="hover:bg-[var(--bg-elevated)]/60">
                    <td class="px-3 py-1.5 font-mono font-semibold">
                      <span [title]="v.description || ''">{{ v.name }}</span>
                      @if (v.context) {
                        <span class="ml-1.5 rounded bg-[var(--bg-elevated)] px-1 text-[9px] font-normal text-[var(--text-muted)]">
                          {{ v.context }}
                        </span>
                      }
                    </td>
                    <td class="max-w-lg truncate px-3 py-1.5 font-mono text-[var(--text-muted)]">
                      {{ v.value }}{{ v.unit ? ' ' + v.unit : '' }}
                    </td>
                    @if (!isReadOnly()) {
                      <td class="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          (click)="openVarDialog(v)"
                          class="text-[var(--accent)] hover:underline"
                        >
                          Edit
                        </button>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      <!-- Create User Dialog -->
      <dialog
        #createUserDialog
        aria-labelledby="create-user-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitCreateUser(false)" class="space-y-3 text-xs">
          <h1 id="create-user-title" class="text-sm font-semibold">
            Create {{ supportsUserHost() ? 'User' : 'Role' }}
          </h1>
          <div [class]="supportsUserHost() ? 'grid grid-cols-2 gap-2' : ''">
            <label class="block">
              <span class="mb-1 block text-[var(--text-muted)]">{{ supportsUserHost() ? 'Username' : 'Role Name' }}</span>
              <input [(ngModel)]="newUser" name="newUser" required autofocus class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 font-mono" />
            </label>
            @if (supportsUserHost()) {
              <label class="block">
                <span class="mb-1 block text-[var(--text-muted)]">Host</span>
                <input [(ngModel)]="newHost" name="newHost" required class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 font-mono" />
              </label>
            }
          </div>
          <label class="block">
            <span class="mb-1 block text-[var(--text-muted)]">Password</span>
            <input [(ngModel)]="newPassword" name="newPassword" type="password" class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5" />
          </label>
          @if (isPostgres()) {
            <div class="grid grid-cols-2 gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5">
              <label class="flex items-center gap-1.5">
                <input [(ngModel)]="newLogin" name="newLogin" type="checkbox" />
                <span>LOGIN</span>
              </label>
              <label class="flex items-center gap-1.5">
                <input [(ngModel)]="newSuperuser" name="newSuperuser" type="checkbox" />
                <span>SUPERUSER</span>
              </label>
              <label class="flex items-center gap-1.5">
                <input [(ngModel)]="newCreateDB" name="newCreateDB" type="checkbox" />
                <span>CREATEDB</span>
              </label>
              <label class="flex items-center gap-1.5">
                <input [(ngModel)]="newCreateRole" name="newCreateRole" type="checkbox" />
                <span>CREATEROLE</span>
              </label>
            </div>
          }
          @if (userModalSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ sql }}</pre>
          }
          <div class="flex justify-end gap-2">
            <button type="button" (click)="closeCreateUserDialog()" class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">Cancel</button>
            <button type="button" (click)="submitCreateUser(true)" class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">Preview SQL</button>
            <button type="submit" [disabled]="busy()" class="rounded bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950">Create</button>
          </div>
        </form>
      </dialog>

      <!-- Drop User Dialog -->
      <dialog
        #dropUserDialog
        aria-labelledby="drop-user-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="drop-user-title" class="text-sm font-semibold text-red-600 dark:text-red-400">
            @if (supportsUserHost()) {
              Drop User '{{ dropTarget()?.user }}'&#64;'{{ dropTarget()?.host }}'?
            } @else {
              Drop Role '{{ dropTarget()?.user }}'?
            }
          </h1>
          @if (userModalSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ sql }}</pre>
          }
          <div class="flex justify-end gap-2">
            <button type="button" autofocus (click)="closeDropUserDialog()" class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">Cancel</button>
            <button type="button" (click)="confirmDropUser()" class="rounded bg-red-600 px-3 py-1.5 font-semibold text-white">
              Drop {{ supportsUserHost() ? 'User' : 'Role' }}
            </button>
          </div>
        </div>
      </dialog>

      <!-- Edit Variable Dialog -->
      <dialog
        #varDialog
        aria-labelledby="var-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitVar(false)" class="space-y-3 text-xs">
          <h1 id="var-dialog-title" class="font-mono text-sm font-semibold">
            {{ isPostgres() ? 'ALTER SYSTEM SET' : isSqlite() ? 'PRAGMA' : 'SET GLOBAL' }} {{ editingVarName }}
          </h1>
          <input [(ngModel)]="editingVarValue" name="editingVarValue" autofocus class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono" />
          @if (varModalSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[11px]">{{ sql }}</pre>
          }
          <div class="flex justify-end gap-2">
            <button type="button" (click)="closeVarDialog()" class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">Cancel</button>
            <button type="button" (click)="submitVar(true)" class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">Preview SQL</button>
            <button type="submit" class="rounded bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950">Apply</button>
          </div>
        </form>
      </dialog>
    </div>
  `,
})
export class AdminTabComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService, { optional: true });

  readonly initialSubView = input<'metrics' | 'processes' | 'users' | 'variables' | undefined>(undefined);

  private readonly createUserDialogRef = viewChild<ElementRef<HTMLDialogElement>>('createUserDialog');
  private readonly dropUserDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropUserDialog');
  private readonly varDialogRef = viewChild<ElementRef<HTMLDialogElement>>('varDialog');

  readonly subView = signal<'metrics' | 'processes' | 'users' | 'variables'>('metrics');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly capabilities = computed(() => this.auth.session()?.capabilities);
  readonly isPostgres = computed(() => this.capabilities()?.engine === 'postgres');
  readonly isSqlite = computed(() => this.capabilities()?.engine === 'sqlite');
  readonly supportsUserHost = computed(() => this.capabilities()?.supportsUserHost !== false);

  // Metrics & QPS
  readonly status = signal<ServerStatus | null>(null);
  readonly qps = signal<number | null>(null);
  private prevQuestions: { count: number; ts: number } | null = null;
  readonly refreshIntervalSec = signal(0);
  private timer: ReturnType<typeof setInterval> | null = null;

  readonly metricEntries = computed(() =>
    Object.entries(this.status()?.metrics ?? {}).sort(([a], [b]) => a.localeCompare(b))
  );

  // Processes
  readonly processes = signal<ProcessInfo[]>([]);

  // Users & Privileges
  readonly users = signal<UserAccount[]>([]);
  readonly selectedUser = signal<UserAccount | null>(null);
  readonly userGrants = signal<string[]>([]);
  readonly privilegeList = computed(() => {
    const avail = this.capabilities()?.availablePrivileges;
    return avail && avail.length > 0 ? avail : PRIVILEGE_LIST;
  });
  readonly selectedPrivileges = signal<Set<string>>(new Set(['SELECT']));
  privDb = '*';
  privSchema = '';
  privTable = '*';
  withGrantOption = false;
  readonly userPreviewSQL = signal<string | null>(null);
  readonly userModalSQL = signal<string | null>(null);
  readonly dropTarget = signal<UserAccount | null>(null);
  newUser = '';
  newHost = '%';
  newPassword = '';
  newSuperuser = false;
  newCreateDB = false;
  newCreateRole = false;
  newLogin = true;

  // Variables
  readonly variables = signal<ServerVariable[]>([]);
  varFilter = '';
  editingVarName = '';
  editingVarValue = '';
  readonly varModalSQL = signal<string | null>(null);

  constructor() {
    void this.loadStatus();
    effect(() => {
      const target = this.initialSubView();
      untracked(() => {
        if (target && target !== this.subView()) {
          this.subView.set(target);
          void this.refreshActive();
        }
      });
    });
    effect(() => {
      const pg = this.isPostgres();
      const activeDb = this.schemaStore.activeDatabase();
      const firstDb = this.schemaStore.databases()[0]?.name ?? '';
      untracked(() => {
        if (pg && (this.privDb === '*' || !this.privDb)) {
          const fallback = activeDb || firstDb;
          if (fallback) {
            this.privDb = fallback;
          }
        }
      });
    });
    this.destroyRef.onDestroy(() => this.clearTimer());
  }

  switchView(view: 'metrics' | 'processes' | 'users' | 'variables'): void {
    this.subView.set(view);
    this.workspace?.updateAdminSubView(view);
    void this.refreshActive();
  }

  async refreshActive(): Promise<void> {
    switch (this.subView()) {
      case 'metrics':
        await this.loadStatus();
        break;
      case 'processes':
        await this.loadProcesses();
        break;
      case 'users':
        await this.loadUsers();
        break;
      case 'variables':
        await this.loadVariables();
        break;
    }
  }

  setAutoRefresh(sec: number): void {
    this.refreshIntervalSec.set(Number(sec) || 0);
    this.clearTimer();
    const s = this.refreshIntervalSec();
    if (s > 0) {
      this.timer = setInterval(() => {
        if (this.subView() === 'metrics' || this.subView() === 'processes') {
          void this.refreshActive();
        }
      }, s * 1000);
    }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async loadStatus(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const st = await this.api.getServerStatus();
      const now = Date.now();
      if (this.prevQuestions && now > this.prevQuestions.ts) {
        const dt = (now - this.prevQuestions.ts) / 1000;
        const dq = st.questions - this.prevQuestions.count;
        if (dq >= 0 && dt > 0) {
          this.qps.set(Math.round((dq / dt) * 10) / 10);
        }
      }
      this.prevQuestions = { count: st.questions, ts: now };
      this.status.set(st);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to fetch server status'));
    } finally {
      this.loading.set(false);
    }
  }

  async loadProcesses(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.processes.set(await this.api.listProcesses());
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load process list'));
    } finally {
      this.loading.set(false);
    }
  }

  async killProc(id: number, queryOnly: boolean): Promise<void> {
    this.error.set(null);
    try {
      await this.api.killProcess(id, queryOnly);
      await this.loadProcesses();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to kill process'));
    }
  }

  async loadUsers(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const list = await this.api.listUsers();
      this.users.set(list);
      const current = this.selectedUser();
      if (current) {
        await this.selectUser(current);
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to list users'));
    } finally {
      this.loading.set(false);
    }
  }

  async selectUser(u: UserAccount): Promise<void> {
    this.selectedUser.set(u);
    this.userPreviewSQL.set(null);
    try {
      const targetDb = this.isPostgres()
        ? (this.privDb.trim() && this.privDb.trim() !== '*' ? this.privDb.trim() : this.schemaStore.activeDatabase()) || undefined
        : undefined;
      this.userGrants.set(await this.api.showUserGrants(u.user, u.host, targetDb));
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load grants'));
    }
  }

  togglePrivilege(p: string, checked: boolean): void {
    this.selectedPrivileges.update((set) => {
      const next = new Set(set);
      if (checked) {
        next.add(p);
      } else {
        next.delete(p);
      }
      return next;
    });
  }

  async applyPrivileges(action: 'grant' | 'revoke', preview: boolean): Promise<void> {
    const u = this.selectedUser();
    if (!u) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const res = await this.api.changePrivileges({
        action,
        user: u.user,
        host: u.host,
        privileges: Array.from(this.selectedPrivileges()),
        database: this.isPostgres() ? this.privDb.trim() : (this.privDb.trim() || '*'),
        schema: this.privSchema.trim() || undefined,
        table: this.privTable.trim() || '*',
        withGrantOption: this.withGrantOption,
        preview,
      });
      if (preview) {
        this.userPreviewSQL.set(res.sql);
      } else {
        this.userPreviewSQL.set(res.sql);
        await this.selectUser(u);
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to update privileges'));
    } finally {
      this.busy.set(false);
    }
  }

  openCreateUserDialog(): void {
    this.newUser = '';
    this.newHost = '%';
    this.newPassword = '';
    this.newSuperuser = false;
    this.newCreateDB = false;
    this.newCreateRole = false;
    this.newLogin = true;
    this.userModalSQL.set(null);
    this.createUserDialogRef()?.nativeElement.showModal();
  }

  closeCreateUserDialog(): void {
    this.createUserDialogRef()?.nativeElement.close();
  }

  async submitCreateUser(preview: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const res = await this.api.createUser({
        user: this.newUser.trim(),
        host: this.newHost.trim() || '%',
        password: this.newPassword,
        ...(this.isPostgres()
          ? {
              superuser: this.newSuperuser,
              createDb: this.newCreateDB,
              createRole: this.newCreateRole,
              login: this.newLogin,
            }
          : {}),
        preview,
      });
      if (preview) {
        this.userModalSQL.set(res.sql);
      } else {
        this.closeCreateUserDialog();
        await this.loadUsers();
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to create user'));
    } finally {
      this.busy.set(false);
    }
  }

  async openDropUserDialog(event: MouseEvent, u: UserAccount): Promise<void> {
    event.stopPropagation();
    this.dropTarget.set(u);
    this.userModalSQL.set(null);
    try {
      const res = await this.api.dropUser(u.user, u.host, true);
      this.userModalSQL.set(res.sql);
    } catch {
      this.userModalSQL.set(
        this.supportsUserHost()
          ? `DROP USER '${u.user}'@'${u.host}'`
          : `DROP ROLE "${u.user}"`
      );
    }
    this.dropUserDialogRef()?.nativeElement.showModal();
  }

  closeDropUserDialog(): void {
    this.dropUserDialogRef()?.nativeElement.close();
  }

  async confirmDropUser(): Promise<void> {
    const target = this.dropTarget();
    if (!target) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.dropUser(target.user, target.host, false);
      this.closeDropUserDialog();
      if (
        this.selectedUser()?.user === target.user &&
        this.selectedUser()?.host === target.host
      ) {
        this.selectedUser.set(null);
        this.userGrants.set([]);
      }
      await this.loadUsers();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to drop user'));
    } finally {
      this.busy.set(false);
    }
  }

  async loadVariables(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.variables.set(await this.api.listVariables(this.varFilter.trim()));
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load variables'));
    } finally {
      this.loading.set(false);
    }
  }

  openVarDialog(v: ServerVariable): void {
    this.editingVarName = v.name;
    this.editingVarValue = v.value;
    this.varModalSQL.set(null);
    this.varDialogRef()?.nativeElement.showModal();
  }

  closeVarDialog(): void {
    this.varDialogRef()?.nativeElement.close();
  }

  async submitVar(preview: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const res = await this.api.setGlobalVariable(
        this.editingVarName,
        this.editingVarValue,
        preview
      );
      if (preview) {
        this.varModalSQL.set(res.sql);
      } else {
        this.closeVarDialog();
        await this.loadVariables();
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to set variable'));
    } finally {
      this.busy.set(false);
    }
  }

  formatUptime(sec: number): string {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
  }
}
