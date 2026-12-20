import { Clipboard } from '@angular/cdk/clipboard';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheck,
  LucideCopy,
  LucideExternalLink,
  LucideEye,
  LucideEyeOff,
  LucideGlobe,
  LucideKey,
  LucideLock,
  LucideLockOpen,
  LucidePlay,
  LucideRefreshCw,
  LucideSquare,
  LucideTerminal,
} from '@lucide/angular';
import { ObjectSummary, SchemaInfo } from '../../core/models/database.model';
import { DevApiEndpoint, DevApiTableSummary } from '../../core/models/dev-api.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { DevApiService } from '../../core/services/dev-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';

interface WailsWindow {
  runtime?: {
    BrowserOpenURL?: (url: string) => void;
  };
}

@Component({
  selector: 'app-dev-api-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    FormsModule,
    LucideGlobe,
    LucidePlay,
    LucideSquare,
    LucideRefreshCw,
    LucideCopy,
    LucideCheck,
    LucideExternalLink,
    LucideKey,
    LucideLock,
    LucideLockOpen,
    LucideEye,
    LucideEyeOff,
    LucideTerminal,
  ],
  template: `
    <div class="flex h-full flex-col overflow-hidden bg-[var(--bg-app)] text-xs text-[var(--text-primary)]">
      <!-- Header -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-2.5">
        <div class="flex items-center gap-2.5">
          <span class="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-500/15 text-teal-700 dark:text-teal-300">
            <svg lucideGlobe [size]="15"></svg>
          </span>
          <div>
            <div class="flex items-center gap-2">
              <h1 class="text-sm font-semibold">REST API Server</h1>
              <span class="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-bold text-teal-700 dark:text-teal-300">
                REST
              </span>
              <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                GraphQL · Soon
              </span>
            </div>
            <p class="text-[11px] text-[var(--text-muted)]">
              @if (isServerMode()) {
                Expose any database under this server's <span class="font-mono">/dev-api/&lt;id&gt;</span> path with OpenAPI 3.1 and interactive docs.
              } @else {
                Expose any database on <span class="font-mono">127.0.0.1</span> with OpenAPI 3.1 and interactive docs.
              }
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="dev-api-refresh-list"
          (click)="refreshList()"
          [disabled]="devApi.loading()"
          class="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 font-medium hover:opacity-85 disabled:opacity-50"
        >
          <svg lucideRefreshCw [size]="13" [class.animate-spin]="devApi.loading()"></svg>
          <span>Refresh</span>
        </button>
      </div>

      <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto p-4">
        <div class="mx-auto grid max-w-6xl gap-4 lg:grid-cols-[minmax(340px,420px)_1fr]">
          <!-- Start New Endpoint Form -->
          <section class="h-fit space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-xs)]">
            <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Start New Endpoint
            </h2>

            <div class="grid gap-2.5 sm:grid-cols-2">
              <label class="space-y-1">
                <span class="font-medium text-[var(--text-muted)]">Database</span>
                <select
                  data-testid="dev-api-db-select"
                  [ngModel]="selectedDatabase()"
                  (ngModelChange)="onDatabaseChange($event)"
                  name="devApiDatabase"
                  class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                >
                  @for (db of availableDatabases(); track db) {
                    <option [value]="db">{{ db }}</option>
                  }
                </select>
              </label>

              @if (supportsSchemas()) {
                <label class="space-y-1">
                  <span class="font-medium text-[var(--text-muted)]">Schema</span>
                  <select
                    data-testid="dev-api-schema-select"
                    [ngModel]="selectedSchema()"
                    (ngModelChange)="onSchemaChange($event)"
                    name="devApiSchema"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                  >
                    <option value="">Default (public)</option>
                    @for (sch of availableSchemas(); track sch.name) {
                      <option [value]="sch.name">{{ sch.name }}</option>
                    }
                  </select>
                </label>
              }

              @if (isServerMode()) {
                <div
                  data-testid="dev-api-mounted-note"
                  [class.sm:col-span-2]="!supportsSchemas()"
                  class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]"
                >
                  Path-mounted under <span class="font-mono text-[var(--text-primary)]">/dev-api/&lt;id&gt;</span> on this Bayan server (no extra port required).
                </div>
              } @else {
                <label class="space-y-1" [class.sm:col-span-2]="!supportsSchemas()">
                  <span class="font-medium text-[var(--text-muted)]">Port (127.0.0.1)</span>
                  <input
                    data-testid="dev-api-port-input"
                    type="number"
                    min="0"
                    max="65535"
                    [ngModel]="port()"
                    (ngModelChange)="port.set($event)"
                    name="devApiPort"
                    placeholder="Auto (0) or e.g. 4000"
                    class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>
              }
            </div>

            <!-- Access Mode -->
            <div class="space-y-1.5">
              <span class="font-medium text-[var(--text-muted)]">Access Mode</span>
              <div
                role="group"
                aria-label="API access mode"
                class="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1"
              >
                <button
                  type="button"
                  data-testid="dev-api-mode-ro"
                  [attr.aria-pressed]="readOnly()"
                  (click)="readOnly.set(true)"
                  [class.bg-[var(--bg-panel)]]="readOnly()"
                  [class.shadow-xs]="readOnly()"
                  [class.font-semibold]="readOnly()"
                  class="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors"
                >
                  <svg lucideLock [size]="12"></svg>
                  <span>Read-Only</span>
                </button>
                <button
                  type="button"
                  data-testid="dev-api-mode-rw"
                  [attr.aria-pressed]="!readOnly()"
                  [disabled]="sessionReadOnly()"
                  (click)="readOnly.set(false)"
                  [class.bg-[var(--bg-panel)]]="!readOnly()"
                  [class.shadow-xs]="!readOnly()"
                  [class.font-semibold]="!readOnly()"
                  class="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <svg lucideLockOpen [size]="12"></svg>
                  <span>Read-Write</span>
                </button>
              </div>
              @if (sessionReadOnly()) {
                <p class="text-[11px] text-amber-700 dark:text-amber-300">
                  Active connection is read-only; mutations are disabled.
                </p>
              }
            </div>

            <!-- Optional API Key -->
            <div class="space-y-1">
              <div class="flex items-center justify-between">
                <span class="inline-flex items-center gap-1 font-medium text-[var(--text-muted)]">
                  <svg lucideKey [size]="12"></svg>
                  <span>API Key (optional)</span>
                </span>
                <button
                  type="button"
                  data-testid="dev-api-gen-key"
                  (click)="generateApiKey()"
                  class="text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  Generate
                </button>
              </div>
              <div class="flex gap-1">
                <input
                  data-testid="dev-api-key-input"
                  [type]="showApiKey() ? 'text' : 'password'"
                  [ngModel]="apiKey()"
                  (ngModelChange)="apiKey.set($event)"
                  name="devApiKey"
                  autocomplete="off"
                  placeholder="Leave empty for no auth"
                  class="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  (click)="showApiKey.set(!showApiKey())"
                  [attr.aria-label]="showApiKey() ? 'Hide API key' : 'Show API key'"
                  class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  @if (showApiKey()) {
                    <svg lucideEyeOff [size]="13"></svg>
                  } @else {
                    <svg lucideEye [size]="13"></svg>
                  }
                </button>
              </div>
            </div>

            <!-- CORS -->
            <label class="block space-y-1">
              <span class="font-medium text-[var(--text-muted)]">CORS Origins (comma-separated)</span>
              <input
                [ngModel]="corsOriginsInput()"
                (ngModelChange)="corsOriginsInput.set($event)"
                name="devApiCors"
                placeholder="*"
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
              />
            </label>

            <!-- Table allowlist chips -->
            @if (availableObjects().length > 0) {
              <div class="space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="font-medium text-[var(--text-muted)]">
                    Tables &amp; Views
                    @if (selectedTables().length > 0) {
                      ({{ selectedTables().length }} selected)
                    } @else {
                      (all {{ availableObjects().length }})
                    }
                  </span>
                  @if (selectedTables().length > 0) {
                    <button
                      type="button"
                      (click)="selectedTables.set([])"
                      class="text-[11px] font-medium text-[var(--accent)] hover:underline"
                    >
                      Expose all
                    </button>
                  }
                </div>
                <div class="flex max-h-28 flex-wrap gap-1 overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1.5">
                  @for (obj of availableObjects(); track (obj.schema || '') + '.' + obj.name) {
                    <button
                      type="button"
                      [attr.aria-pressed]="isTableSelected(obj.name)"
                      (click)="toggleTable(obj.name)"
                      [class.bg-teal-500/20]="isTableSelected(obj.name)"
                      [class.border-teal-500/40]="isTableSelected(obj.name)"
                      [class.text-teal-700]="isTableSelected(obj.name)"
                      [class.dark:text-teal-300]="isTableSelected(obj.name)"
                      class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[11px] hover:border-[var(--accent)]"
                    >
                      {{ obj.name }}
                    </button>
                  }
                </div>
              </div>
            }

            @if (startError()) {
              <div role="alert" class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-700 dark:text-red-300">
                {{ startError() }}
              </div>
            }

            <button
              type="button"
              data-testid="dev-api-start-btn"
              [disabled]="starting() || !selectedDatabase()"
              (click)="start()"
              class="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-teal-600 px-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              <svg lucidePlay [size]="13"></svg>
              <span>{{ starting() ? 'Starting...' : 'Start REST API' }}</span>
            </button>

            <!-- CLI Equivalent -->
            <div class="space-y-1 border-t border-[var(--border-subtle)] pt-3">
              <div class="flex items-center justify-between">
                <span class="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                  <svg lucideTerminal [size]="12"></svg>
                  <span>CLI Equivalent</span>
                </span>
                <button
                  type="button"
                  (click)="copyText(cliCommand(), 'cli')"
                  class="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  @if (copiedKey() === 'cli') {
                    <svg lucideCheck [size]="11"></svg>
                    <span>Copied</span>
                  } @else {
                    <svg lucideCopy [size]="11"></svg>
                    <span>Copy</span>
                  }
                </button>
              </div>
              <pre
                data-testid="dev-api-cli-preview"
                class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 font-mono text-[10px] leading-relaxed"
              >{{ cliCommand() }}</pre>
            </div>
          </section>

          <!-- Running Endpoints -->
          <section class="space-y-3">
            <div class="flex items-center justify-between">
              <h2 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Running Endpoints ({{ devApi.endpoints().length }})
              </h2>
            </div>

            @if (devApi.error()) {
              <div role="alert" class="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-[11px] text-red-700 dark:text-red-300">
                {{ devApi.error() }}
              </div>
            }

            @if (devApi.endpoints().length === 0) {
              <div class="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-8 text-center">
                <div class="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400">
                  <svg lucideGlobe [size]="18"></svg>
                </div>
                <h3 class="text-sm font-semibold">No REST API endpoints running</h3>
                <p class="mt-1 text-[11px] text-[var(--text-muted)]">
                  Start an endpoint on the left to expose tables and views as a local REST API with OpenAPI docs.
                </p>
              </div>
            } @else {
              @for (ep of devApi.endpoints(); track ep.id) {
                <article
                  [attr.data-testid]="'dev-api-endpoint-' + ep.id"
                  class="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-xs)]"
                >
                  <div class="flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true"></span>
                        <h3 class="font-mono text-sm font-semibold">
                          {{ ep.database }}@if (ep.schema) {<span>.{{ ep.schema }}</span>}
                        </h3>
                        <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          {{ ep.engine }}
                        </span>
                        <span
                          [class]="
                            ep.readOnly
                              ? 'rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300'
                              : 'rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300'
                          "
                        >
                          {{ ep.readOnly ? 'Read-Only' : 'Read-Write' }}
                        </span>
                        @if (ep.mounted) {
                          <span class="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                            Mounted
                          </span>
                        }
                        @if (ep.hasApiKey) {
                          <span class="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                            <svg lucideKey [size]="10"></svg>
                            API Key
                          </span>
                        }
                      </div>
                      <div class="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                        <span>{{ ep.tables.length }} exposed</span>
                        <span>· {{ ep.requestCount }} requests</span>
                      </div>
                    </div>

                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        [attr.data-testid]="'dev-api-refresh-' + ep.id"
                        [disabled]="isBusy(ep.id)"
                        (click)="refreshEndpoint(ep.id)"
                        class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                      >
                        <svg lucideRefreshCw [size]="12" [class.animate-spin]="isBusy(ep.id)"></svg>
                        <span>Refresh Schema</span>
                      </button>
                      <button
                        type="button"
                        [attr.data-testid]="'dev-api-stop-' + ep.id"
                        [disabled]="isBusy(ep.id)"
                        (click)="stopEndpoint(ep.id)"
                        class="inline-flex h-7 items-center gap-1 rounded-md border border-red-500/35 bg-red-500/10 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                      >
                        <svg lucideSquare [size]="11"></svg>
                        <span>Stop</span>
                      </button>
                    </div>
                  </div>

                  <!-- Endpoint URLs -->
                  <div class="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5">
                    @for (link of endpointLinks(ep); track link.key) {
                      <div class="flex items-center gap-2">
                        <span class="w-24 shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                          {{ link.label }}
                        </span>
                        <code class="min-w-0 flex-1 truncate font-mono text-[11px]">{{ link.url }}</code>
                        <button
                          type="button"
                          [attr.aria-label]="'Copy ' + link.label + ' URL'"
                          (click)="copyText(link.url, ep.id + ':' + link.key)"
                          class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] font-medium hover:bg-[var(--bg-elevated)]"
                        >
                          @if (copiedKey() === ep.id + ':' + link.key) {
                            <svg lucideCheck [size]="11"></svg>
                            <span>Copied</span>
                          } @else {
                            <svg lucideCopy [size]="11"></svg>
                            <span>Copy</span>
                          }
                        </button>
                        @if (isDesktop()) {
                          <button
                            type="button"
                            [attr.data-testid]="'dev-api-open-' + ep.id + '-' + link.key"
                            (click)="openDesktopLink(link.url)"
                            class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] font-medium hover:bg-[var(--bg-elevated)]"
                          >
                            <svg lucideExternalLink [size]="11"></svg>
                            <span>Open</span>
                          </button>
                        } @else {
                          <a
                            [href]="link.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            [attr.data-testid]="'dev-api-open-' + ep.id + '-' + link.key"
                            class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] font-medium hover:bg-[var(--bg-elevated)]"
                          >
                            <svg lucideExternalLink [size]="11"></svg>
                            <span>Open</span>
                          </a>
                        }
                      </div>
                    }
                  </div>

                  <!-- Exposed Resources -->
                  <details class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                    <summary class="cursor-pointer select-none px-3 py-2 text-[11px] font-medium">
                      Exposed Tables &amp; Views ({{ ep.tables.length }})
                    </summary>
                    <div class="overflow-x-auto border-t border-[var(--border-subtle)]">
                      <table class="w-full border-collapse text-left text-[11px]">
                        <thead>
                          <tr class="border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                            <th class="px-3 py-1.5">Resource</th>
                            <th class="px-3 py-1.5">Type</th>
                            <th class="px-3 py-1.5">Primary Key</th>
                            <th class="px-3 py-1.5">Methods</th>
                            <th class="px-3 py-1.5 text-right">curl</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (tbl of ep.tables; track tbl.name) {
                            <tr class="border-b border-[var(--border-subtle)] last:border-b-0">
                              <td class="px-3 py-1.5 font-mono font-medium">{{ tbl.name }}</td>
                              <td class="px-3 py-1.5 text-[var(--text-muted)]">{{ tbl.type }}</td>
                              <td class="px-3 py-1.5 font-mono text-[var(--text-muted)]">
                                {{ tbl.primaryKey.length > 0 ? tbl.primaryKey.join(', ') : '—' }}
                              </td>
                              <td class="px-3 py-1.5">
                                <div class="flex flex-wrap gap-1">
                                  <span class="rounded bg-emerald-500/15 px-1 font-mono text-[9px] font-bold text-emerald-700 dark:text-emerald-300">GET</span>
                                  @if (tbl.writable) {
                                    <span class="rounded bg-blue-500/15 px-1 font-mono text-[9px] font-bold text-blue-700 dark:text-blue-300">POST</span>
                                    @if (tbl.primaryKey.length > 0) {
                                      <span class="rounded bg-amber-500/15 px-1 font-mono text-[9px] font-bold text-amber-700 dark:text-amber-300">PATCH</span>
                                      <span class="rounded bg-red-500/15 px-1 font-mono text-[9px] font-bold text-red-700 dark:text-red-300">DELETE</span>
                                    }
                                  }
                                </div>
                              </td>
                              <td class="px-3 py-1.5 text-right">
                                <button
                                  type="button"
                                  [attr.aria-label]="'Copy curl command for ' + tbl.name"
                                  (click)="copyText(curlForTable(ep, tbl), ep.id + ':curl:' + tbl.name)"
                                  class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] hover:bg-[var(--bg-elevated)]"
                                >
                                  @if (copiedKey() === ep.id + ':curl:' + tbl.name) {
                                    <svg lucideCheck [size]="10"></svg>
                                    <span>Copied</span>
                                  } @else {
                                    <svg lucideCopy [size]="10"></svg>
                                    <span>Copy curl</span>
                                  }
                                </button>
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  </details>
                </article>
              }
            }
          </section>
        </div>
      </div>
    </div>
  `,
})
export class DevApiTabComponent {
  readonly authService = inject(AuthService);
  readonly devApi = inject(DevApiService);
  private readonly configService = inject(ConfigService, { optional: true });
  private readonly dbApi = inject(DbApiService);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);

  readonly initialDatabase = input<string | undefined>(undefined);
  readonly initialSchema = input<string | undefined>(undefined);

  readonly selectedDatabase = signal('');
  readonly selectedSchema = signal('');
  readonly port = signal<number | string>('');
  readonly readOnly = signal(true);
  readonly apiKey = signal('');
  readonly showApiKey = signal(false);
  readonly corsOriginsInput = signal('*');
  readonly selectedTables = signal<string[]>([]);
  readonly starting = signal(false);
  readonly startError = signal<string | null>(null);
  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly copiedKey = signal<string | null>(null);

  private readonly loadedSchemas = signal<SchemaInfo[]>([]);
  private readonly loadedObjects = signal<ObjectSummary[]>([]);
  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private objectsReqSeq = 0;

  readonly sessionReadOnly = computed(() => this.authService.session()?.readOnly ?? false);
  readonly isServerMode = computed(() => this.configService?.config()?.mode === 'server');
  readonly isDesktop = computed(() => {
    if (this.configService?.config()?.desktop) {
      return true;
    }
    const wailsRuntime = (globalThis as WailsWindow).runtime;
    if (typeof wailsRuntime?.BrowserOpenURL === 'function') {
      return true;
    }
    const loc = globalThis.location;
    return (
      loc?.protocol === 'wails:' ||
      loc?.hostname === 'wails' ||
      loc?.hostname === 'wails.localhost'
    );
  });
  readonly supportsSchemas = computed(
    () => this.authService.session()?.capabilities?.supportsSchemas ?? false
  );

  readonly availableDatabases = computed(() => {
    const names = this.schemaStore.databases().map((d) => d.name);
    const active = this.selectedDatabase();
    if (active && !names.includes(active)) {
      return [active, ...names];
    }
    return names;
  });

  readonly availableSchemas = computed(() =>
    this.loadedSchemas().filter((s) => !s.isSystem)
  );

  readonly availableObjects = computed(() => {
    const sch = this.selectedSchema();
    const list = this.loadedObjects().filter(
      (o) => o.type === 'table' || o.type === 'view' || o.type === 'materialized_view'
    );
    if (!this.supportsSchemas() || !sch) {
      return list;
    }
    return list.filter((o) => o.schema === sch);
  });

  readonly cliCommand = computed(() => {
    const sess = this.authService.session();
    const parts = ['bayan api'];
    const db = this.selectedDatabase() || sess?.database || 'mydb';
    if (sess?.connectionId) {
      parts.push(`--connection ${quoteShell(sess.label || sess.connectionId)}`);
    } else if (sess?.engine === 'sqlite') {
      const sqlitePath = sess.database && sess.database !== 'main' ? sess.database : './dev.sqlite';
      parts.push(`--engine sqlite --database ${quoteShell(sqlitePath)}`);
    } else {
      parts.push(`--engine ${sess?.engine || 'postgres'}`);
      if (sess?.host) {
        parts.push(`--host ${quoteShell(sess.host)}`);
      }
      if (sess?.port) {
        parts.push(`--db-port ${sess.port}`);
      }
      if (sess?.username) {
        parts.push(`--user ${quoteShell(sess.username)}`);
      }
      parts.push(`--database ${quoteShell(db)}`);
    }
    if (this.supportsSchemas() && this.selectedSchema()) {
      parts.push(`--schema ${quoteShell(this.selectedSchema())}`);
    }
    const portNum = this.parsedPort();
    parts.push(`--addr 127.0.0.1:${portNum > 0 ? portNum : 4000}`);
    if (!this.readOnly() && !this.sessionReadOnly()) {
      parts.push('--writable');
    }
    if (this.apiKey().trim()) {
      parts.push('--api-key <your-key>');
    }
    const cors = this.parsedCors();
    if (cors.length > 0 && !(cors.length === 1 && cors[0] === '*')) {
      parts.push(`--cors ${quoteShell(cors.join(','))}`);
    }
    if (this.selectedTables().length > 0) {
      parts.push(`--tables ${quoteShell(this.selectedTables().join(','))}`);
    }
    return parts.join(' ');
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copyTimer) {
        clearTimeout(this.copyTimer);
        this.copyTimer = null;
      }
    });

    effect(() => {
      const initDb = this.initialDatabase();
      const initSch = this.initialSchema();
      const fallbackDb = this.schemaStore.activeDatabase() || this.schemaStore.databases()[0]?.name || '';
      untracked(() => {
        const targetDb = initDb || this.selectedDatabase() || fallbackDb;
        if (targetDb && targetDb !== this.selectedDatabase()) {
          this.selectedDatabase.set(targetDb);
          this.selectedTables.set([]);
          this.selectedSchema.set(initSch ?? '');
          void this.loadObjectsFor(targetDb);
        } else if (initSch !== undefined) {
          this.selectedSchema.set(initSch);
        }
      });
    });

    effect(() => {
      if (this.sessionReadOnly()) {
        untracked(() => this.readOnly.set(true));
      }
    });

    void this.devApi.loadEndpoints();
  }

  onDatabaseChange(db: string): void {
    this.selectedDatabase.set(db);
    this.selectedSchema.set('');
    this.selectedTables.set([]);
    void this.loadObjectsFor(db);
  }

  onSchemaChange(schema: string): void {
    this.selectedSchema.set(schema);
    this.selectedTables.set([]);
  }

  toggleTable(name: string): void {
    this.selectedTables.update((list) =>
      list.includes(name) ? list.filter((t) => t !== name) : [...list, name]
    );
  }

  isTableSelected(name: string): boolean {
    return this.selectedTables().includes(name);
  }

  generateApiKey(): void {
    const bytes = new Uint8Array(24);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    this.apiKey.set(`by_${hex}`);
    this.showApiKey.set(true);
  }

  async start(): Promise<void> {
    const database = this.selectedDatabase().trim();
    if (!database) {
      this.startError.set('Select a database first.');
      return;
    }
    const portNum = this.parsedPort();
    if (portNum !== 0 && (portNum < 1024 || portNum > 65535)) {
      this.startError.set('Port must be 0 (auto) or between 1024 and 65535.');
      return;
    }
    this.starting.set(true);
    this.startError.set(null);
    try {
      await this.devApi.startEndpoint({
        database,
        schema: this.selectedSchema().trim() || undefined,
        port: portNum,
        readOnly: this.sessionReadOnly() ? true : this.readOnly(),
        apiKey: this.apiKey().trim() || undefined,
        corsOrigins: this.parsedCors(),
        tables: this.selectedTables().length > 0 ? this.selectedTables() : undefined,
      });
    } catch (err) {
      this.startError.set(extractApiError(err, 'Failed to start REST API endpoint'));
    } finally {
      this.starting.set(false);
    }
  }

  async refreshList(): Promise<void> {
    await this.devApi.loadEndpoints();
  }

  isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  private setBusy(id: string, busy: boolean): void {
    this.busyIds.update((prev) => {
      const next = new Set(prev);
      if (busy) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  }

  async refreshEndpoint(id: string): Promise<void> {
    this.setBusy(id, true);
    try {
      await this.devApi.refreshEndpoint(id);
    } catch (err) {
      this.devApi.error.set(extractApiError(err, 'Failed to refresh endpoint schema'));
    } finally {
      this.setBusy(id, false);
    }
  }

  async stopEndpoint(id: string): Promise<void> {
    this.setBusy(id, true);
    try {
      await this.devApi.stopEndpoint(id);
    } catch (err) {
      this.devApi.error.set(extractApiError(err, 'Failed to stop REST API endpoint'));
    } finally {
      this.setBusy(id, false);
    }
  }

  endpointLinks(ep: DevApiEndpoint): { key: string; label: string; url: string }[] {
    return [
      { key: 'rest', label: 'REST Base', url: ep.restBaseUrl },
      { key: 'docs', label: 'Docs UI', url: ep.docsUrl },
      { key: 'openapi', label: 'OpenAPI 3.1', url: ep.openApiUrl },
    ];
  }

  openDesktopLink(url: string): void {
    const wailsOpen = (globalThis as WailsWindow).runtime?.BrowserOpenURL;
    if (this.configService?.config()?.desktop) {
      void this.devApi.openDesktopUrl(url).catch((err) => {
        if (typeof wailsOpen === 'function') {
          wailsOpen(url);
          return;
        }
        this.devApi.error.set(extractApiError(err, 'Failed to open URL in browser'));
      });
      return;
    }
    if (typeof wailsOpen === 'function') {
      wailsOpen(url);
      return;
    }
    void this.devApi.openDesktopUrl(url).catch((err) => {
      this.devApi.error.set(extractApiError(err, 'Failed to open URL in browser'));
    });
  }

  curlForTable(ep: DevApiEndpoint, tbl: DevApiTableSummary): string {
    const auth = ep.hasApiKey ? " -H 'Authorization: Bearer <your-key>'" : '';
    return `curl${auth} ${quoteShell(`${ep.baseUrl}${tbl.rowPath}?limit=10`)}`;
  }

  copyText(text: string, key: string): void {
    this.clipboard.copy(text);
    this.copiedKey.set(key);
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => {
      this.copiedKey.set(null);
    }, 1400);
  }

  private parsedPort(): number {
    const raw = String(this.port() ?? '').trim();
    if (!raw) {
      return 0;
    }
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : -1;
  }

  private parsedCors(): string[] {
    return this.corsOriginsInput()
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  private async loadObjectsFor(database: string): Promise<void> {
    const seq = ++this.objectsReqSeq;
    if (!database) {
      this.loadedObjects.set([]);
      this.loadedSchemas.set([]);
      return;
    }
    try {
      const res = await this.dbApi.listObjects(database);
      if (seq !== this.objectsReqSeq) {
        return;
      }
      this.loadedObjects.set(res.objects ?? []);
      this.loadedSchemas.set(res.schemas ?? []);
    } catch {
      if (seq !== this.objectsReqSeq) {
        return;
      }
      this.loadedObjects.set([]);
      this.loadedSchemas.set([]);
    }
  }
}

export function quoteShell(value: string): string {
  if (/^[a-zA-Z0-9._:/@-]+$/.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}
