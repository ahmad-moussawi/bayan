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
  LucideChevronDown,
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
import {
  DevApiEndpoint,
  DevApiRequestLog,
  DevApiTableSummary,
} from '../../core/models/dev-api.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { DevApiService } from '../../core/services/dev-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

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
    LucideChevronDown,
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
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-5 py-3">
        <div class="flex items-center gap-3">
          <span class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-teal-500/15 text-teal-700 dark:text-teal-300">
            <svg lucideGlobe [size]="16"></svg>
          </span>
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-sm font-semibold">Dev API Server</h1>
              @if (devApi.endpoints().length > 0) {
                <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <span class="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true"></span>
                  {{ devApi.endpoints().length }} running
                </span>
              }
            </div>
            <p class="text-[11px] text-[var(--text-muted)]">
              @if (isServerMode()) {
                Expose any database under <span class="font-mono">/dev-api/&lt;id&gt;</span> and open the interactive REST &amp; GraphQL playgrounds.
              } @else {
                Expose any database on <span class="font-mono">127.0.0.1</span> and open the interactive REST &amp; GraphQL playgrounds.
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

      <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto p-5">
        <div class="mx-auto max-w-5xl space-y-5">
          @if (selectedEndpoint(); as activeEp) {
            <!-- Running Endpoint Dashboard View -->
            <section class="space-y-4">
              <!-- Dashboard Header -->
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-xs)]">
                <div class="min-w-0 space-y-1.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="dev-api-back-btn"
                      (click)="closeEndpointDashboard()"
                      class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium hover:opacity-85"
                    >
                      <span>&larr; All Endpoints</span>
                    </button>
                    <span class="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true"></span>
                    <h2 class="font-mono text-sm font-semibold">
                      {{ activeEp.database }}@if (activeEp.schema) {<span>.{{ activeEp.schema }}</span>}
                    </h2>
                    <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                      {{ activeEp.engine }}
                    </span>
                    @if (activeEp.mounted) {
                      <span class="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300">
                        Mounted
                      </span>
                    }
                    @if (activeEp.hasApiKey) {
                      <span class="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                        <svg lucideKey [size]="10"></svg>
                        API Key
                      </span>
                    }
                  </div>

                  <!-- Live Config Controls -->
                  <div class="flex flex-wrap items-center gap-2 pt-0.5">
                    <label
                      class="inline-flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors"
                      [class.border-sky-500/45]="activeEp.enableRest"
                      [class.bg-sky-500/10]="activeEp.enableRest"
                      [class.text-sky-800]="activeEp.enableRest"
                      [class.dark:text-sky-200]="activeEp.enableRest"
                      [class.border-[var(--border-subtle)]]="!activeEp.enableRest"
                      [class.bg-[var(--bg-app)]]="!activeEp.enableRest"
                    >
                      <input
                        type="checkbox"
                        data-testid="dev-api-live-rest"
                        [checked]="activeEp.enableRest"
                        [disabled]="isBusy(activeEp.id) || (activeEp.enableRest && !activeEp.enableGraphql)"
                        (change)="toggleLiveProtocol(activeEp, 'rest', $event)"
                        class="h-3.5 w-3.5 rounded accent-sky-600"
                      />
                      <span>REST</span>
                    </label>
                    <label
                      class="inline-flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors"
                      [class.border-fuchsia-500/45]="activeEp.enableGraphql"
                      [class.bg-fuchsia-500/10]="activeEp.enableGraphql"
                      [class.text-fuchsia-800]="activeEp.enableGraphql"
                      [class.dark:text-fuchsia-200]="activeEp.enableGraphql"
                      [class.border-[var(--border-subtle)]]="!activeEp.enableGraphql"
                      [class.bg-[var(--bg-app)]]="!activeEp.enableGraphql"
                    >
                      <input
                        type="checkbox"
                        data-testid="dev-api-live-graphql"
                        [checked]="activeEp.enableGraphql"
                        [disabled]="isBusy(activeEp.id) || (activeEp.enableGraphql && !activeEp.enableRest)"
                        (change)="toggleLiveProtocol(activeEp, 'graphql', $event)"
                        class="h-3.5 w-3.5 rounded accent-fuchsia-600"
                      />
                      <span>GraphQL</span>
                    </label>
                    <label
                      class="inline-flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors"
                      [class.border-amber-500/45]="activeEp.readOnly"
                      [class.bg-amber-500/10]="activeEp.readOnly"
                      [class.text-amber-800]="activeEp.readOnly"
                      [class.dark:text-amber-200]="activeEp.readOnly"
                      [class.border-emerald-500/45]="!activeEp.readOnly"
                      [class.bg-emerald-500/10]="!activeEp.readOnly"
                      [class.text-emerald-800]="!activeEp.readOnly"
                      [class.dark:text-emerald-200]="!activeEp.readOnly"
                    >
                      <input
                        type="checkbox"
                        data-testid="dev-api-live-ro"
                        [checked]="activeEp.readOnly"
                        [disabled]="isBusy(activeEp.id) || sessionReadOnly()"
                        (change)="toggleLiveReadOnly(activeEp, $event)"
                        class="h-3.5 w-3.5 rounded accent-amber-600"
                      />
                      <span>{{ activeEp.readOnly ? 'Read-Only' : 'Read-Only (off — Writable)' }}</span>
                    </label>
                  </div>
                </div>

                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    [attr.data-testid]="'dev-api-refresh-' + activeEp.id"
                    [disabled]="isBusy(activeEp.id)"
                    (click)="refreshEndpoint(activeEp.id)"
                    class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                  >
                    <svg lucideRefreshCw [size]="12" [class.animate-spin]="isBusy(activeEp.id)"></svg>
                    <span>Refresh Schema</span>
                  </button>
                  <button
                    type="button"
                    [attr.data-testid]="'dev-api-stop-' + activeEp.id"
                    [disabled]="isBusy(activeEp.id)"
                    (click)="stopEndpoint(activeEp.id)"
                    class="inline-flex h-7 items-center gap-1 rounded-md border border-red-500/35 bg-red-500/10 px-2.5 text-[11px] font-semibold text-red-700 hover:bg-red-500/20 disabled:opacity-50 dark:text-red-300"
                  >
                    <svg lucideSquare [size]="11"></svg>
                    <span>Stop</span>
                  </button>
                </div>
              </div>

              @if (devApi.error()) {
                <div role="alert" class="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-[11px] text-red-700 dark:text-red-300">
                  {{ devApi.error() }}
                </div>
              }

              <!-- Dashboard Tabs -->
              <div role="tablist" class="flex items-center gap-1 border-b border-[var(--border-subtle)]">
                <button
                  type="button"
                  role="tab"
                  data-testid="dev-api-dash-tab-overview"
                  [attr.aria-selected]="dashboardTab() === 'overview'"
                  (click)="setDashboardTab('overview')"
                  [class.border-[var(--accent)]]="dashboardTab() === 'overview'"
                  [class.text-[var(--text-primary)]]="dashboardTab() === 'overview'"
                  [class.font-semibold]="dashboardTab() === 'overview'"
                  [class.border-transparent]="dashboardTab() !== 'overview'"
                  [class.text-[var(--text-muted)]]="dashboardTab() !== 'overview'"
                  class="-mb-px border-b-2 px-3 py-2 text-xs hover:text-[var(--text-primary)]"
                >
                  Overview
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="dev-api-dash-tab-tables"
                  [attr.aria-selected]="dashboardTab() === 'tables'"
                  (click)="setDashboardTab('tables')"
                  [class.border-[var(--accent)]]="dashboardTab() === 'tables'"
                  [class.text-[var(--text-primary)]]="dashboardTab() === 'tables'"
                  [class.font-semibold]="dashboardTab() === 'tables'"
                  [class.border-transparent]="dashboardTab() !== 'tables'"
                  [class.text-[var(--text-muted)]]="dashboardTab() !== 'tables'"
                  class="-mb-px border-b-2 px-3 py-2 text-xs hover:text-[var(--text-primary)]"
                >
                  Tables ({{ activeEp.tables.length }}/{{ (activeEp.allTables ?? activeEp.tables).length }})
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="dev-api-dash-tab-logs"
                  [attr.aria-selected]="dashboardTab() === 'logs'"
                  (click)="setDashboardTab('logs')"
                  [class.border-[var(--accent)]]="dashboardTab() === 'logs'"
                  [class.text-[var(--text-primary)]]="dashboardTab() === 'logs'"
                  [class.font-semibold]="dashboardTab() === 'logs'"
                  [class.border-transparent]="dashboardTab() !== 'logs'"
                  [class.text-[var(--text-muted)]]="dashboardTab() !== 'logs'"
                  class="-mb-px border-b-2 px-3 py-2 text-xs hover:text-[var(--text-primary)]"
                >
                  Request Logs
                </button>
              </div>

              @if (dashboardTab() === 'overview') {
                <!-- Live Stats -->
                <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div class="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
                    <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Requests</div>
                    <div class="mt-1 font-mono text-xl font-semibold">{{ activeEp.requestCount }}</div>
                  </div>
                  <div class="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
                    <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Errors</div>
                    <div
                      class="mt-1 font-mono text-xl font-semibold"
                      [class.text-red-600]="(activeEp.errorCount ?? 0) > 0"
                      [class.dark:text-red-400]="(activeEp.errorCount ?? 0) > 0"
                    >
                      {{ activeEp.errorCount ?? 0 }}
                    </div>
                  </div>
                  <div class="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
                    <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Avg Latency</div>
                    <div class="mt-1 font-mono text-xl font-semibold">{{ activeEp.avgLatencyMs ?? 0 }} <span class="text-xs font-normal text-[var(--text-muted)]">ms</span></div>
                  </div>
                  <div class="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3.5">
                    <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Active Tables</div>
                    <div class="mt-1 font-mono text-xl font-semibold">{{ activeEp.tables.length }} <span class="text-xs font-normal text-[var(--text-muted)]">/ {{ (activeEp.allTables ?? activeEp.tables).length }}</span></div>
                  </div>
                </div>

                <!-- Primary Playground Hero Cards -->
                @if (primaryPlaygroundLinks(activeEp).length > 0) {
                  <div
                    class="grid gap-3"
                    [class.sm:grid-cols-2]="primaryPlaygroundLinks(activeEp).length > 1"
                  >
                    @for (link of primaryPlaygroundLinks(activeEp); track link.key) {
                      <div
                        [attr.data-testid]="'dev-api-primary-card-' + activeEp.id + '-' + link.key"
                        [class]="
                          link.theme === 'rest'
                            ? 'flex flex-col gap-3 rounded-xl border border-sky-500/30 bg-sky-500/[0.06] p-3.5 dark:bg-sky-500/[0.08]'
                            : 'flex flex-col gap-3 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/[0.06] p-3.5 dark:bg-fuchsia-500/[0.08]'
                        "
                      >
                        <div class="flex flex-wrap items-start justify-between gap-2">
                          <div class="min-w-0 space-y-0.5">
                            <div class="flex items-center gap-2">
                              <span
                                [class]="
                                  link.theme === 'rest'
                                    ? 'rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-800 dark:text-sky-200'
                                    : 'rounded bg-fuchsia-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fuchsia-800 dark:text-fuchsia-200'
                                "
                              >
                                {{ link.protocol }}
                              </span>
                              <h4 class="text-sm font-semibold">{{ link.label }}</h4>
                            </div>
                            <p class="text-[11px] text-[var(--text-muted)]">{{ link.description }}</p>
                          </div>

                          @if (isDesktop()) {
                            <button
                              type="button"
                              [attr.data-testid]="'dev-api-open-' + activeEp.id + '-' + link.key"
                              (click)="openDesktopLink(link.url)"
                              [class]="
                                link.theme === 'rest'
                                  ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700'
                                  : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-fuchsia-600 px-3 text-xs font-semibold text-white hover:bg-fuchsia-700'
                              "
                            >
                              <svg lucideExternalLink [size]="12"></svg>
                              <span>Open Playground</span>
                            </button>
                          } @else {
                            <a
                              [href]="link.url"
                              target="_blank"
                              rel="noopener noreferrer"
                              [attr.data-testid]="'dev-api-open-' + activeEp.id + '-' + link.key"
                              [class]="
                                link.theme === 'rest'
                                  ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700'
                                  : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-fuchsia-600 px-3 text-xs font-semibold text-white hover:bg-fuchsia-700'
                              "
                            >
                              <svg lucideExternalLink [size]="12"></svg>
                              <span>Open Playground</span>
                            </a>
                          }
                        </div>

                        <div class="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5">
                          <code class="min-w-0 flex-1 truncate font-mono text-[11px] font-medium">{{ link.url }}</code>
                          <button
                            type="button"
                            [attr.aria-label]="'Copy ' + link.label + ' URL'"
                            (click)="copyText(link.url, activeEp.id + ':' + link.key)"
                            class="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[10px] font-medium hover:opacity-85"
                          >
                            @if (copiedKey() === activeEp.id + ':' + link.key) {
                              <svg lucideCheck [size]="11"></svg>
                              <span>Copied</span>
                            } @else {
                              <svg lucideCopy [size]="11"></svg>
                              <span>Copy</span>
                            }
                          </button>
                        </div>
                      </div>
                    }
                  </div>
                }

                <!-- Secondary Technical Endpoints -->
                @if (secondaryEndpointLinks(activeEp).length > 0) {
                  <div class="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
                    @for (link of secondaryEndpointLinks(activeEp); track link.key) {
                      <div class="flex items-center gap-2">
                        <span class="w-24 shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                          {{ link.label }}
                        </span>
                        <code class="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">{{ link.url }}</code>
                        <button
                          type="button"
                          [attr.aria-label]="'Copy ' + link.label + ' URL'"
                          (click)="copyText(link.url, activeEp.id + ':' + link.key)"
                          class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[10px] font-medium hover:opacity-85"
                        >
                          @if (copiedKey() === activeEp.id + ':' + link.key) {
                            <svg lucideCheck [size]="11"></svg>
                            <span>Copied</span>
                          } @else {
                            <svg lucideCopy [size]="11"></svg>
                            <span>Copy</span>
                          }
                        </button>
                      </div>
                    }
                  </div>
                }
              }

              @if (dashboardTab() === 'tables') {
                <div class="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="search"
                      [ngModel]="tableFilter()"
                      (ngModelChange)="tableFilter.set($event)"
                      placeholder="Filter tables or views..."
                      aria-label="Filter tables or views"
                      class="h-8 min-w-[200px] flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-xs"
                    />
                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="dev-api-tables-enable-all"
                        [disabled]="isBusy(activeEp.id)"
                        (click)="setAllTablesActive(activeEp, true)"
                        class="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                      >
                        Activate All
                      </button>
                      <button
                        type="button"
                        data-testid="dev-api-tables-disable-all"
                        [disabled]="isBusy(activeEp.id)"
                        (click)="setAllTablesActive(activeEp, false)"
                        class="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                      >
                        Deactivate All
                      </button>
                    </div>
                  </div>

                  <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                    <table class="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr class="border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                          <th class="px-3 py-2">Active</th>
                          <th class="px-3 py-2">Resource</th>
                          <th class="px-3 py-2">Type</th>
                          <th class="px-3 py-2">PK</th>
                          <th class="px-3 py-2">Columns / FKs</th>
                          <th class="px-3 py-2">Read-Only</th>
                          <th class="px-3 py-2 text-right">Quick Copy</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (tbl of filteredDashboardTables(); track tbl.name) {
                          <tr
                            class="border-b border-[var(--border-subtle)] last:border-b-0"
                            [class.opacity-55]="tbl.active === false"
                          >
                            <td class="px-3 py-2">
                              <input
                                type="checkbox"
                                [attr.data-testid]="'dev-api-table-active-' + tbl.name"
                                [attr.aria-label]="'Activate ' + tbl.name"
                                [checked]="tbl.active !== false"
                                [disabled]="isBusy(activeEp.id)"
                                (change)="toggleTableActive(activeEp, tbl, $event)"
                                class="h-3.5 w-3.5 cursor-pointer rounded accent-teal-600"
                              />
                            </td>
                            <td class="px-3 py-2 font-mono font-medium">{{ tbl.name }}</td>
                            <td class="px-3 py-2 text-[var(--text-muted)]">{{ tbl.type }}</td>
                            <td class="px-3 py-2 font-mono text-[var(--text-muted)]">
                              {{ tbl.primaryKey.length > 0 ? tbl.primaryKey.join(', ') : '—' }}
                            </td>
                            <td class="px-3 py-2 font-mono text-[var(--text-muted)]">
                              {{ tbl.columnCount }} / {{ tbl.foreignKeyCount }}
                            </td>
                            <td class="px-3 py-2">
                              @if (tbl.type === 'table' && !activeEp.readOnly && tbl.active !== false) {
                                <label class="inline-flex cursor-pointer items-center gap-1.5 text-[11px]">
                                  <input
                                    type="checkbox"
                                    [attr.data-testid]="'dev-api-table-ro-' + tbl.name"
                                    [attr.aria-label]="'Set ' + tbl.name + ' read-only'"
                                    [checked]="!!tbl.readOnlyOverride"
                                    [disabled]="isBusy(activeEp.id)"
                                    (change)="toggleTableReadOnly(activeEp, tbl, $event)"
                                    class="h-3.5 w-3.5 cursor-pointer rounded accent-amber-600"
                                  />
                                  <span class="text-[var(--text-muted)]">{{ tbl.readOnlyOverride ? 'RO' : 'RW' }}</span>
                                </label>
                              } @else {
                                <span class="text-[var(--text-muted)]">RO</span>
                              }
                            </td>
                            <td class="px-3 py-2 text-right">
                              @if (tbl.active !== false) {
                                <div class="inline-flex items-center gap-1">
                                  @if (activeEp.enableRest) {
                                    <button
                                      type="button"
                                      (click)="copyText(curlForTable(activeEp, tbl), activeEp.id + ':curl:' + tbl.name)"
                                      class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] hover:bg-[var(--bg-elevated)]"
                                    >
                                      {{ copiedKey() === activeEp.id + ':curl:' + tbl.name ? 'Copied' : 'REST curl' }}
                                    </button>
                                  }
                                  @if (activeEp.enableGraphql) {
                                    <button
                                      type="button"
                                      (click)="copyText(graphqlCurlForTable(activeEp, tbl), activeEp.id + ':gql:' + tbl.name)"
                                      class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] hover:bg-[var(--bg-elevated)]"
                                    >
                                      {{ copiedKey() === activeEp.id + ':gql:' + tbl.name ? 'Copied' : 'GraphQL' }}
                                    </button>
                                  }
                                </div>
                              }
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>
              }

              @if (dashboardTab() === 'logs') {
                <div class="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="inline-flex items-center gap-1" role="group" aria-label="Filter request logs">
                      @for (f of logFilterOptions; track f.id) {
                        <button
                          type="button"
                          [attr.data-testid]="'dev-api-logs-filter-' + f.id"
                          [attr.aria-pressed]="logFilter() === f.id"
                          (click)="logFilter.set(f.id)"
                          [class.bg-[var(--bg-elevated)]]="logFilter() === f.id"
                          [class.border-[var(--accent)]]="logFilter() === f.id"
                          [class.font-semibold]="logFilter() === f.id"
                          class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1 text-[11px]"
                        >
                          {{ f.label }}
                        </button>
                      }
                    </div>
                    <div class="flex items-center gap-2">
                      <label class="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <input
                          type="checkbox"
                          [checked]="logsAutoRefresh()"
                          (change)="toggleLogsAutoRefresh($event)"
                          class="h-3.5 w-3.5 rounded accent-teal-600"
                        />
                        <span>Auto-refresh</span>
                      </label>
                      <button
                        type="button"
                        (click)="loadLogs(activeEp.id)"
                        [disabled]="logsLoading()"
                        class="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                      >
                        <svg lucideRefreshCw [size]="11" [class.animate-spin]="logsLoading()"></svg>
                        <span>Refresh</span>
                      </button>
                      <button
                        type="button"
                        data-testid="dev-api-logs-clear"
                        (click)="clearLogs(activeEp.id)"
                        class="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[11px] font-medium hover:opacity-85"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  @if (filteredLogs().length === 0) {
                    <div class="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-app)] p-6 text-center text-[11px] text-[var(--text-muted)]">
                      No matching requests recorded yet.
                    </div>
                  } @else {
                    <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                      <table class="w-full border-collapse text-left text-[11px]">
                        <thead>
                          <tr class="border-b border-[var(--border-subtle)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                            <th class="px-3 py-1.5">Time</th>
                            <th class="px-3 py-1.5">Protocol</th>
                            <th class="px-3 py-1.5">Method</th>
                            <th class="px-3 py-1.5">Path / Operation</th>
                            <th class="px-3 py-1.5">Status</th>
                            <th class="px-3 py-1.5 text-right">Latency</th>
                            <th class="px-3 py-1.5 text-right">Size</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (entry of filteredLogs(); track entry.id) {
                            <tr
                              class="cursor-pointer border-b border-[var(--border-subtle)] hover:bg-[var(--bg-panel)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)] last:border-b-0"
                              tabindex="0"
                              [attr.aria-expanded]="expandedLogId() === entry.id"
                              (click)="toggleLogDetail(entry.id)"
                              (keydown.enter)="toggleLogDetail(entry.id)"
                              (keydown.space)="$event.preventDefault(); toggleLogDetail(entry.id)"
                            >
                              <td class="whitespace-nowrap px-3 py-1.5 font-mono text-[var(--text-muted)]">
                                {{ formatLogTime(entry.timestamp) }}
                              </td>
                              <td class="px-3 py-1.5">
                                <span
                                  [class]="
                                    entry.protocol === 'graphql'
                                      ? 'rounded bg-fuchsia-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-fuchsia-700 dark:text-fuchsia-300'
                                      : entry.protocol === 'rest'
                                        ? 'rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-sky-700 dark:text-sky-300'
                                        : 'rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[var(--text-muted)]'
                                  "
                                >
                                  {{ entry.protocol }}
                                </span>
                              </td>
                              <td class="px-3 py-1.5 font-mono font-semibold">{{ entry.method }}</td>
                              <td class="max-w-[300px] truncate px-3 py-1.5 font-mono">
                                {{ entry.operation || entry.path }}
                              </td>
                              <td class="px-3 py-1.5">
                                <span
                                  [class]="
                                    entry.status >= 400 || entry.hasGqlErrors
                                      ? 'rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-700 dark:text-red-300'
                                      : 'rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300'
                                  "
                                >
                                  {{ entry.status }}{{ entry.hasGqlErrors ? ' (GQL err)' : '' }}
                                </span>
                              </td>
                              <td class="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-muted)]">
                                {{ entry.durationMs }} ms
                              </td>
                              <td class="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-muted)]">
                                {{ formatBytes(entry.bytes) }}
                              </td>
                            </tr>
                            @if (expandedLogId() === entry.id) {
                              <tr class="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] last:border-b-0">
                                <td colspan="7" class="px-3 py-2 font-mono text-[11px] text-[var(--text-muted)]">
                                  <div><strong>Path:</strong> {{ entry.path }}{{ entry.query ? '?' + entry.query : '' }}</div>
                                  @if (entry.operation) {
                                    <div><strong>Operation:</strong> {{ entry.operation }}</div>
                                  }
                                  @if (entry.remoteAddr) {
                                    <div><strong>Client:</strong> {{ entry.remoteAddr }}</div>
                                  }
                                  @if (entry.error) {
                                    <div class="text-red-700 dark:text-red-300"><strong>Error:</strong> {{ entry.error }}</div>
                                  }
                                </td>
                              </tr>
                            }
                          }
                        </tbody>
                      </table>
                    </div>
                  }
                </div>
              }
            </section>
          } @else {
          <!-- Compact Quick Launch Card -->
          <section class="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-xs)]">
            <div class="flex flex-wrap items-end gap-3">
              <label class="min-w-[160px] flex-1 space-y-1">
                <span class="text-[11px] font-medium text-[var(--text-muted)]">Database</span>
                <select
                  data-testid="dev-api-db-select"
                  [ngModel]="selectedDatabase()"
                  (ngModelChange)="onDatabaseChange($event)"
                  name="devApiDatabase"
                  class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                >
                  @for (db of availableDatabases(); track db) {
                    <option [value]="db">{{ db }}</option>
                  }
                </select>
              </label>

              @if (supportsSchemas()) {
                <label class="min-w-[130px] space-y-1">
                  <span class="text-[11px] font-medium text-[var(--text-muted)]">Schema</span>
                  <select
                    data-testid="dev-api-schema-select"
                    [ngModel]="selectedSchema()"
                    (ngModelChange)="onSchemaChange($event)"
                    name="devApiSchema"
                    class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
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
                  class="flex h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-[11px] text-[var(--text-muted)]"
                >
                  Mounted at&nbsp;<span class="font-mono text-[var(--text-primary)]">/dev-api/&lt;id&gt;</span>
                </div>
              } @else {
                <label class="w-32 space-y-1">
                  <span class="text-[11px] font-medium text-[var(--text-muted)]">Port (127.0.0.1)</span>
                  <input
                    data-testid="dev-api-port-input"
                    type="number"
                    min="0"
                    max="65535"
                    [ngModel]="port()"
                    (ngModelChange)="port.set($event)"
                    name="devApiPort"
                    placeholder="Auto (0)"
                    class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 font-mono text-xs"
                  />
                </label>
              }

              <!-- Protocols (Checkboxes) -->
              <div class="space-y-1">
                <span class="block text-[11px] font-medium text-[var(--text-muted)]">Protocols</span>
                <div
                  role="group"
                  aria-label="API protocols"
                  class="inline-flex h-8 items-center gap-1.5"
                >
                  <label
                    class="inline-flex h-8 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors"
                    [class.bg-sky-500/12]="enableRest()"
                    [class.border-sky-500/45]="enableRest()"
                    [class.text-sky-800]="enableRest()"
                    [class.dark:text-sky-200]="enableRest()"
                    [class.font-semibold]="enableRest()"
                    [class.border-[var(--border-subtle)]]="!enableRest()"
                    [class.bg-[var(--bg-app)]]="!enableRest()"
                  >
                    <input
                      type="checkbox"
                      data-testid="dev-api-proto-rest"
                      [checked]="enableRest()"
                      (change)="onLaunchProtocolToggle('rest', $event)"
                      class="h-3.5 w-3.5 cursor-pointer rounded accent-sky-600"
                    />
                    <span>REST</span>
                  </label>
                  <label
                    class="inline-flex h-8 cursor-pointer select-none items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors"
                    [class.bg-fuchsia-500/12]="enableGraphql()"
                    [class.border-fuchsia-500/45]="enableGraphql()"
                    [class.text-fuchsia-800]="enableGraphql()"
                    [class.dark:text-fuchsia-200]="enableGraphql()"
                    [class.font-semibold]="enableGraphql()"
                    [class.border-[var(--border-subtle)]]="!enableGraphql()"
                    [class.bg-[var(--bg-app)]]="!enableGraphql()"
                  >
                    <input
                      type="checkbox"
                      data-testid="dev-api-proto-graphql"
                      [checked]="enableGraphql()"
                      (change)="onLaunchProtocolToggle('graphql', $event)"
                      class="h-3.5 w-3.5 cursor-pointer rounded accent-fuchsia-600"
                    />
                    <span>GraphQL</span>
                  </label>
                </div>
              </div>

              <!-- Access Mode -->
              <div class="space-y-1">
                <span class="block text-[11px] font-medium text-[var(--text-muted)]">Access</span>
                <div
                  role="group"
                  aria-label="API access mode"
                  class="inline-flex h-8 items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5"
                >
                  <button
                    type="button"
                    data-testid="dev-api-mode-ro"
                    [attr.aria-pressed]="readOnly()"
                    (click)="readOnly.set(true)"
                    [class.bg-[var(--bg-panel)]]="readOnly()"
                    [class.shadow-xs]="readOnly()"
                    [class.font-semibold]="readOnly()"
                    class="inline-flex h-full items-center gap-1 rounded px-2 text-[11px] transition-colors"
                  >
                    <svg lucideLock [size]="11"></svg>
                    <span>RO</span>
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
                    class="inline-flex h-full items-center gap-1 rounded px-2 text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <svg lucideLockOpen [size]="11"></svg>
                    <span>RW</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                data-testid="dev-api-start-btn"
                [disabled]="starting() || !selectedDatabase() || (!enableRest() && !enableGraphql())"
                (click)="start()"
                class="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md bg-teal-600 px-4 font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                <svg lucidePlay [size]="13"></svg>
                <span>{{ starting() ? 'Starting...' : 'Start API Server' }}</span>
              </button>
            </div>

            @if (!enableRest() && !enableGraphql()) {
              <p class="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                Enable at least one protocol (REST or GraphQL).
              </p>
            }
            @if (sessionReadOnly()) {
              <p class="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                Active connection is read-only; mutations are disabled.
              </p>
            }
            @if (startError()) {
              <div role="alert" class="mt-2.5 rounded-md border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-700 dark:text-red-300">
                {{ startError() }}
              </div>
            }

            <!-- Collapsible Advanced Options & CLI -->
            <div class="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
              <button
                type="button"
                data-testid="dev-api-advanced-toggle"
                [attr.aria-expanded]="showAdvanced()"
                (click)="showAdvanced.set(!showAdvanced())"
                class="flex w-full items-center justify-between text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <span class="inline-flex items-center gap-1.5">
                  <svg
                    lucideChevronDown
                    [size]="13"
                    class="transition-transform"
                    [class.-rotate-90]="!showAdvanced()"
                  ></svg>
                  <span>Advanced options &amp; CLI</span>
                </span>
                @if (!showAdvanced() && advancedSummary()) {
                  <span class="font-mono text-[10px] text-[var(--text-muted)]">{{ advancedSummary() }}</span>
                }
              </button>

              @if (showAdvanced()) {
                <div class="mt-3 grid gap-3 md:grid-cols-2">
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
                    <div class="space-y-1.5 md:col-span-2">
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

                  <!-- CLI Equivalent -->
                  <div class="space-y-1 md:col-span-2">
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
                </div>
              }
            </div>
          </section>

          <!-- Running Endpoints (Full-Width Primary Section) -->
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
              <div class="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-panel)] p-10 text-center">
                <div class="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-teal-500/12 text-teal-600 dark:text-teal-400">
                  <svg lucideGlobe [size]="18"></svg>
                </div>
                <h3 class="text-sm font-semibold">No Dev API endpoints running</h3>
                <p class="mt-1 text-[11px] text-[var(--text-muted)]">
                  Pick a database above and click <span class="font-semibold text-[var(--text-primary)]">Start API Server</span> to launch interactive REST &amp; GraphQL playgrounds.
                </p>
              </div>
            } @else {
              @for (ep of devApi.endpoints(); track ep.id) {
                <article
                  [attr.data-testid]="'dev-api-endpoint-' + ep.id"
                  class="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 shadow-[var(--shadow-xs)]"
                >
                  <!-- Endpoint Header -->
                  <div class="flex flex-wrap items-center justify-between gap-2">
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
                      <div class="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        <span>{{ ep.tables.length }} exposed</span>
                        <span>· {{ ep.requestCount }} requests</span>
                      </div>
                    </div>

                    <div class="flex items-center gap-1.5">
                      <button
                        type="button"
                        [attr.data-testid]="'dev-api-manage-' + ep.id"
                        (click)="openEndpointDashboard(ep.id)"
                        class="inline-flex h-7 items-center gap-1 rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-500/20 dark:text-teal-300"
                      >
                        <span>Manage</span>
                      </button>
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

                  <!-- Primary Playground Hero Cards -->
                  @if (primaryPlaygroundLinks(ep).length > 0) {
                    <div
                      class="grid gap-3"
                      [class.sm:grid-cols-2]="primaryPlaygroundLinks(ep).length > 1"
                    >
                      @for (link of primaryPlaygroundLinks(ep); track link.key) {
                        <div
                          [attr.data-testid]="'dev-api-primary-card-' + ep.id + '-' + link.key"
                          [class]="
                            link.theme === 'rest'
                              ? 'flex flex-col gap-3 rounded-xl border border-sky-500/30 bg-sky-500/[0.06] p-3.5 dark:bg-sky-500/[0.08]'
                              : 'flex flex-col gap-3 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/[0.06] p-3.5 dark:bg-fuchsia-500/[0.08]'
                          "
                        >
                          <div class="flex flex-wrap items-start justify-between gap-2">
                            <div class="min-w-0 space-y-0.5">
                              <div class="flex items-center gap-2">
                                <span
                                  [class]="
                                    link.theme === 'rest'
                                      ? 'rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-800 dark:text-sky-200'
                                      : 'rounded bg-fuchsia-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fuchsia-800 dark:text-fuchsia-200'
                                  "
                                >
                                  {{ link.protocol }}
                                </span>
                                <h4 class="text-sm font-semibold">{{ link.label }}</h4>
                              </div>
                              <p class="text-[11px] text-[var(--text-muted)]">{{ link.description }}</p>
                            </div>

                            @if (isDesktop()) {
                              <button
                                type="button"
                                [attr.data-testid]="'dev-api-open-' + ep.id + '-' + link.key"
                                (click)="openDesktopLink(link.url)"
                                [class]="
                                  link.theme === 'rest'
                                    ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700'
                                    : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-fuchsia-600 px-3 text-xs font-semibold text-white hover:bg-fuchsia-700'
                                "
                              >
                                <svg lucideExternalLink [size]="12"></svg>
                                <span>Open Playground</span>
                              </button>
                            } @else {
                              <a
                                [href]="link.url"
                                target="_blank"
                                rel="noopener noreferrer"
                                [attr.data-testid]="'dev-api-open-' + ep.id + '-' + link.key"
                                [class]="
                                  link.theme === 'rest'
                                    ? 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700'
                                    : 'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-fuchsia-600 px-3 text-xs font-semibold text-white hover:bg-fuchsia-700'
                                "
                              >
                                <svg lucideExternalLink [size]="12"></svg>
                                <span>Open Playground</span>
                              </a>
                            }
                          </div>

                          <div class="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5">
                            <code class="min-w-0 flex-1 truncate font-mono text-[11px] font-medium">{{ link.url }}</code>
                            <button
                              type="button"
                              [attr.aria-label]="'Copy ' + link.label + ' URL'"
                              (click)="copyText(link.url, ep.id + ':' + link.key)"
                              class="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[10px] font-medium hover:opacity-85"
                            >
                              @if (copiedKey() === ep.id + ':' + link.key) {
                                <svg lucideCheck [size]="11"></svg>
                                <span>Copied</span>
                              } @else {
                                <svg lucideCopy [size]="11"></svg>
                                <span>Copy</span>
                              }
                            </button>
                          </div>
                        </div>
                      }
                    </div>
                  }

                  <!-- Secondary Technical Endpoints -->
                  @if (secondaryEndpointLinks(ep).length > 0) {
                    <div class="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5">
                      @for (link of secondaryEndpointLinks(ep); track link.key) {
                        <div class="flex items-center gap-2">
                          <span class="w-24 shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                            {{ link.label }}
                          </span>
                          <code class="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--text-muted)]">{{ link.url }}</code>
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
                  }

                  <!-- Exposed Resources (Collapsed by default) -->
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
                                <div class="inline-flex items-center gap-1">
                                  @if (ep.enableRest) {
                                    <button
                                      type="button"
                                      [attr.aria-label]="'Copy REST curl command for ' + tbl.name"
                                      (click)="copyText(curlForTable(ep, tbl), ep.id + ':curl:' + tbl.name)"
                                      class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] hover:bg-[var(--bg-elevated)]"
                                    >
                                      @if (copiedKey() === ep.id + ':curl:' + tbl.name) {
                                        <svg lucideCheck [size]="10"></svg>
                                        <span>Copied</span>
                                      } @else {
                                        <svg lucideCopy [size]="10"></svg>
                                        <span>Copy REST curl</span>
                                      }
                                    </button>
                                  }
                                  @if (ep.enableGraphql) {
                                    <button
                                      type="button"
                                      [attr.aria-label]="'Copy GraphQL curl command for ' + tbl.name"
                                      (click)="copyText(graphqlCurlForTable(ep, tbl), ep.id + ':gql:' + tbl.name)"
                                      class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[10px] hover:bg-[var(--bg-elevated)]"
                                    >
                                      @if (copiedKey() === ep.id + ':gql:' + tbl.name) {
                                        <svg lucideCheck [size]="10"></svg>
                                        <span>Copied</span>
                                      } @else {
                                        <svg lucideCopy [size]="10"></svg>
                                        <span>Copy GraphQL</span>
                                      }
                                    </button>
                                  }
                                </div>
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
          }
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
  private readonly workspace = inject(WorkspaceService, { optional: true });
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);

  readonly initialDatabase = input<string | undefined>(undefined);
  readonly initialSchema = input<string | undefined>(undefined);
  readonly initialEndpointId = input<string | undefined>(undefined);
  readonly initialDashboardTab = input<'overview' | 'tables' | 'logs' | undefined>(undefined);

  readonly selectedDatabase = signal('');
  readonly selectedSchema = signal('');
  readonly port = signal<number | string>('');
  readonly enableRest = signal(true);
  readonly enableGraphql = signal(true);
  readonly readOnly = signal(true);
  readonly apiKey = signal('');
  readonly showApiKey = signal(false);
  readonly corsOriginsInput = signal('*');
  readonly selectedTables = signal<string[]>([]);
  readonly starting = signal(false);
  readonly startError = signal<string | null>(null);
  readonly busyIds = signal<ReadonlySet<string>>(new Set());
  readonly copiedKey = signal<string | null>(null);
  readonly showAdvanced = signal(false);
  readonly selectedEndpointId = signal<string | null>(null);
  readonly dashboardTab = signal<'overview' | 'tables' | 'logs'>('overview');
  readonly tableFilter = signal('');
  readonly logs = signal<DevApiRequestLog[]>([]);
  readonly logsLoading = signal(false);
  readonly logFilter = signal<'all' | 'rest' | 'graphql' | 'errors'>('all');
  readonly logsAutoRefresh = signal(true);
  readonly expandedLogId = signal<number | null>(null);
  private readonly endpointsLoaded = signal(false);
  private lastLogsEndpointId: string | null = null;

  readonly logFilterOptions: { id: 'all' | 'rest' | 'graphql' | 'errors'; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'rest', label: 'REST' },
    { id: 'graphql', label: 'GraphQL' },
    { id: 'errors', label: 'Errors' },
  ];

  private readonly loadedSchemas = signal<SchemaInfo[]>([]);
  private readonly loadedObjects = signal<ObjectSummary[]>([]);
  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private logsPollTimer: ReturnType<typeof setInterval> | null = null;
  private objectsReqSeq = 0;
  private logsReqSeq = 0;

  readonly selectedEndpoint = computed(() => {
    const id = this.selectedEndpointId();
    if (!id) {
      return null;
    }
    return this.devApi.endpoints().find((e) => e.id === id) ?? null;
  });

  readonly filteredDashboardTables = computed(() => {
    const ep = this.selectedEndpoint();
    if (!ep) {
      return [];
    }
    const list = ep.allTables ?? ep.tables;
    const q = this.tableFilter().trim().toLowerCase();
    if (!q) {
      return list;
    }
    return list.filter(
      (t) => t.name.toLowerCase().includes(q) || t.type.toLowerCase().includes(q)
    );
  });

  readonly filteredLogs = computed(() => {
    const f = this.logFilter();
    const list = this.logs();
    if (f === 'all') {
      return list;
    }
    if (f === 'errors') {
      return list.filter((e) => e.status >= 400 || !!e.hasGqlErrors);
    }
    return list.filter((e) => e.protocol === f);
  });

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

  readonly advancedSummary = computed(() => {
    const parts: string[] = [];
    if (this.apiKey().trim()) {
      parts.push('API key set');
    }
    const cors = this.parsedCors();
    if (cors.length > 0 && !(cors.length === 1 && cors[0] === '*')) {
      parts.push(`CORS: ${cors.length}`);
    }
    if (this.selectedTables().length > 0) {
      parts.push(`${this.selectedTables().length} tables`);
    }
    return parts.join(' · ');
  });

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
    const restOn = this.enableRest();
    const gqlOn = this.enableGraphql();
    let subcmd = 'bayan api';
    if (restOn && !gqlOn) {
      subcmd = 'bayan rest';
    } else if (!restOn && gqlOn) {
      subcmd = 'bayan graphql';
    }
    const parts = [subcmd];
    const db = this.selectedDatabase() || sess?.database || 'mydb';
    if (sess?.connectionId) {
      parts.push(`--connection ${quoteShell(sess.label || sess.connectionId)}`);
      if (sess.engine !== 'sqlite' && db && db !== sess.database) {
        parts.push(`--database ${quoteShell(db)}`);
      }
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
      this.stopLogsPolling();
    });

    effect(() => {
      const initEpId = this.initialEndpointId();
      const initDashTab = this.initialDashboardTab();
      untracked(() => {
        if (initEpId) {
          if (initEpId !== this.selectedEndpointId()) {
            this.logsReqSeq++;
            this.stopLogsPolling();
            this.selectedEndpointId.set(initEpId);
            this.tableFilter.set('');
            this.logs.set([]);
            this.logsLoading.set(false);
            this.expandedLogId.set(null);
            this.lastLogsEndpointId = null;
            this.dashboardTab.set(initDashTab ?? 'overview');
          } else if (initDashTab && initDashTab !== this.dashboardTab()) {
            this.dashboardTab.set(initDashTab);
            if (initDashTab === 'logs') {
              this.lastLogsEndpointId = initEpId;
              void this.loadLogs(initEpId);
              this.syncLogsPolling();
            } else {
              this.lastLogsEndpointId = null;
              this.stopLogsPolling();
            }
          }
        } else if (this.selectedEndpointId() !== null) {
          this.logsReqSeq++;
          this.stopLogsPolling();
          this.selectedEndpointId.set(null);
          this.logs.set([]);
          this.logsLoading.set(false);
          this.expandedLogId.set(null);
          this.lastLogsEndpointId = null;
        }
      });
    });

    effect(() => {
      const ep = this.selectedEndpoint();
      const tab = this.dashboardTab();
      untracked(() => {
        if (ep && tab === 'logs' && this.lastLogsEndpointId !== ep.id) {
          this.lastLogsEndpointId = ep.id;
          void this.loadLogs(ep.id);
          this.syncLogsPolling();
        } else if (!ep || tab !== 'logs') {
          this.lastLogsEndpointId = null;
        }
      });
    });

    effect(() => {
      const id = this.selectedEndpointId();
      const loaded = this.endpointsLoaded();
      const loading = this.devApi.loading();
      if (id && loaded && !loading && !this.devApi.endpoints().some((e) => e.id === id)) {
        untracked(() => this.closeEndpointDashboard());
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

    void this.devApi.loadEndpoints().finally(() => this.endpointsLoaded.set(true));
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
    if (!this.enableRest() && !this.enableGraphql()) {
      this.startError.set('Enable at least one protocol (REST or GraphQL).');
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
        enableRest: this.enableRest(),
        enableGraphql: this.enableGraphql(),
        apiKey: this.apiKey().trim() || undefined,
        corsOrigins: this.parsedCors(),
        tables: this.selectedTables().length > 0 ? this.selectedTables() : undefined,
      });
    } catch (err) {
      this.startError.set(extractApiError(err, 'Failed to start Dev API endpoint'));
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
      if (this.selectedEndpointId() === id) {
        this.closeEndpointDashboard();
      }
    } catch (err) {
      this.devApi.error.set(extractApiError(err, 'Failed to stop Dev API endpoint'));
    } finally {
      this.setBusy(id, false);
    }
  }

  onLaunchProtocolToggle(proto: 'rest' | 'graphql', ev: Event): void {
    const checked = (ev.target as HTMLInputElement).checked;
    if (proto === 'rest') {
      this.enableRest.set(checked);
    } else {
      this.enableGraphql.set(checked);
    }
  }

  openEndpointDashboard(id: string): void {
    this.logsReqSeq++;
    this.selectedEndpointId.set(id);
    this.dashboardTab.set('overview');
    this.tableFilter.set('');
    this.logs.set([]);
    this.logsLoading.set(false);
    this.expandedLogId.set(null);
    this.lastLogsEndpointId = null;
    this.stopLogsPolling();
    this.workspace?.updateDevApiState(id, 'overview');
  }

  closeEndpointDashboard(): void {
    this.logsReqSeq++;
    this.stopLogsPolling();
    this.selectedEndpointId.set(null);
    this.logs.set([]);
    this.logsLoading.set(false);
    this.expandedLogId.set(null);
    this.lastLogsEndpointId = null;
    this.workspace?.updateDevApiState(undefined, undefined);
  }

  setDashboardTab(tab: 'overview' | 'tables' | 'logs'): void {
    this.dashboardTab.set(tab);
    const id = this.selectedEndpointId();
    this.workspace?.updateDevApiState(id ?? undefined, id ? tab : undefined);
    if (tab === 'logs' && id) {
      this.lastLogsEndpointId = id;
      void this.loadLogs(id);
      this.syncLogsPolling();
    } else {
      this.lastLogsEndpointId = null;
      this.stopLogsPolling();
    }
  }

  toggleLogsAutoRefresh(ev: Event): void {
    this.logsAutoRefresh.set((ev.target as HTMLInputElement).checked);
    this.syncLogsPolling();
  }

  private syncLogsPolling(): void {
    this.stopLogsPolling();
    const id = this.selectedEndpointId();
    if (!id || this.dashboardTab() !== 'logs' || !this.logsAutoRefresh()) {
      return;
    }
    this.logsPollTimer = setInterval(() => {
      const curId = this.selectedEndpointId();
      if (curId && this.dashboardTab() === 'logs' && !this.logsLoading()) {
        void this.loadLogs(curId);
      }
    }, 2000);
  }

  private stopLogsPolling(): void {
    if (this.logsPollTimer) {
      clearInterval(this.logsPollTimer);
      this.logsPollTimer = null;
    }
  }

  async loadLogs(id: string): Promise<void> {
    const seq = ++this.logsReqSeq;
    this.logsLoading.set(true);
    try {
      const entries = await this.devApi.getLogs(id, 100);
      if (seq === this.logsReqSeq && this.selectedEndpointId() === id) {
        this.logs.set(entries);
      }
    } catch (err) {
      if (seq === this.logsReqSeq && this.selectedEndpointId() === id) {
        this.devApi.error.set(extractApiError(err, 'Failed to load request logs'));
      }
    } finally {
      if (seq === this.logsReqSeq) {
        this.logsLoading.set(false);
      }
    }
  }

  async clearLogs(id: string): Promise<void> {
    const seq = ++this.logsReqSeq;
    this.logsLoading.set(false);
    try {
      await this.devApi.clearLogs(id);
      if (seq === this.logsReqSeq && this.selectedEndpointId() === id) {
        this.logs.set([]);
        this.expandedLogId.set(null);
      }
    } catch (err) {
      if (this.selectedEndpointId() === id) {
        this.devApi.error.set(extractApiError(err, 'Failed to clear request logs'));
      }
    }
  }

  toggleLogDetail(id: number): void {
    this.expandedLogId.update((cur) => (cur === id ? null : id));
  }

  async toggleLiveProtocol(ep: DevApiEndpoint, proto: 'rest' | 'graphql', ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const checked = input.checked;
    this.setBusy(ep.id, true);
    try {
      const updated = await this.devApi.updateEndpoint(
        ep.id,
        proto === 'rest' ? { enableRest: checked } : { enableGraphql: checked }
      );
      input.checked = proto === 'rest' ? updated.enableRest : updated.enableGraphql;
    } catch (err) {
      input.checked = proto === 'rest' ? ep.enableRest : ep.enableGraphql;
      this.devApi.error.set(extractApiError(err, 'Failed to update endpoint protocols'));
    } finally {
      this.setBusy(ep.id, false);
    }
  }

  async toggleLiveReadOnly(ep: DevApiEndpoint, ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const checked = input.checked;
    this.setBusy(ep.id, true);
    try {
      const updated = await this.devApi.updateEndpoint(ep.id, { readOnly: checked });
      input.checked = updated.readOnly;
    } catch (err) {
      input.checked = ep.readOnly;
      this.devApi.error.set(extractApiError(err, 'Failed to update endpoint access mode'));
    } finally {
      this.setBusy(ep.id, false);
    }
  }

  async toggleTableActive(ep: DevApiEndpoint, tbl: DevApiTableSummary, ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const checked = input.checked;
    const all = ep.allTables ?? ep.tables;
    const active = all
      .filter((t) => (t.name === tbl.name ? checked : t.active !== false))
      .map((t) => t.name);
    this.setBusy(ep.id, true);
    try {
      const updated = await this.devApi.updateEndpoint(ep.id, { activeTables: active });
      const updatedTbl = (updated.allTables ?? updated.tables).find((t) => t.name === tbl.name);
      input.checked = updatedTbl ? updatedTbl.active !== false : tbl.active !== false;
    } catch (err) {
      input.checked = tbl.active !== false;
      this.devApi.error.set(extractApiError(err, 'Failed to update active tables'));
    } finally {
      this.setBusy(ep.id, false);
    }
  }

  async setAllTablesActive(ep: DevApiEndpoint, active: boolean): Promise<void> {
    const all = ep.allTables ?? ep.tables;
    const next = active ? all.map((t) => t.name) : [];
    this.setBusy(ep.id, true);
    try {
      await this.devApi.updateEndpoint(ep.id, { activeTables: next });
    } catch (err) {
      this.devApi.error.set(extractApiError(err, 'Failed to update active tables'));
    } finally {
      this.setBusy(ep.id, false);
    }
  }

  async toggleTableReadOnly(ep: DevApiEndpoint, tbl: DevApiTableSummary, ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const checked = input.checked;
    const all = ep.allTables ?? ep.tables;
    const roTables = all
      .filter((t) => (t.name === tbl.name ? checked : !!t.readOnlyOverride))
      .map((t) => t.name);
    this.setBusy(ep.id, true);
    try {
      const updated = await this.devApi.updateEndpoint(ep.id, { readOnlyTables: roTables });
      const updatedTbl = (updated.allTables ?? updated.tables).find((t) => t.name === tbl.name);
      input.checked = updatedTbl ? !!updatedTbl.readOnlyOverride : !!tbl.readOnlyOverride;
    } catch (err) {
      input.checked = !!tbl.readOnlyOverride;
      this.devApi.error.set(extractApiError(err, 'Failed to update table read-only mode'));
    } finally {
      this.setBusy(ep.id, false);
    }
  }

  formatLogTime(ts: string): string {
    try {
      const d = new Date(ts);
      return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return ts;
    }
  }

  formatBytes(n: number): string {
    if (!n || n < 1024) {
      return `${n || 0} B`;
    }
    return `${(n / 1024).toFixed(1)} KB`;
  }

  primaryPlaygroundLinks(
    ep: DevApiEndpoint
  ): { key: string; protocol: string; label: string; description: string; url: string; theme: 'rest' | 'graphql' }[] {
    const links: {
      key: string;
      protocol: string;
      label: string;
      description: string;
      url: string;
      theme: 'rest' | 'graphql';
    }[] = [];
    if (ep.enableRest && ep.docsUrl) {
      links.push({
        key: 'docs',
        protocol: 'REST',
        label: 'REST Playground',
        description: 'Interactive REST client & OpenAPI explorer',
        url: ep.docsUrl,
        theme: 'rest',
      });
    }
    if (ep.enableGraphql && ep.graphqlUrl) {
      links.push({
        key: 'graphql',
        protocol: 'GraphQL',
        label: 'GraphQL Playground',
        description: 'Interactive GraphQL query & schema explorer',
        url: ep.graphqlUrl,
        theme: 'graphql',
      });
    }
    return links;
  }

  secondaryEndpointLinks(ep: DevApiEndpoint): { key: string; label: string; url: string }[] {
    const links: { key: string; label: string; url: string }[] = [];
    if (ep.enableRest && ep.restBaseUrl) {
      links.push({ key: 'rest', label: 'REST Base', url: ep.restBaseUrl });
    }
    if (ep.enableRest && ep.openApiUrl) {
      links.push({ key: 'openapi', label: 'OpenAPI 3.1', url: ep.openApiUrl });
    }
    if (ep.enableGraphql && ep.graphqlSdlUrl) {
      links.push({ key: 'graphql-sdl', label: 'GraphQL SDL', url: ep.graphqlSdlUrl });
    }
    return links;
  }

  endpointLinks(ep: DevApiEndpoint): { key: string; label: string; url: string }[] {
    return [
      ...this.primaryPlaygroundLinks(ep).map(({ key, label, url }) => ({ key, label, url })),
      ...this.secondaryEndpointLinks(ep),
    ];
  }

  graphqlCurlForTable(ep: DevApiEndpoint, tbl: DevApiTableSummary): string {
    const auth = ep.hasApiKey ? " -H 'Authorization: Bearer <your-key>'" : '';
    const field = sanitizeGraphQLIdent(tbl.name);
    const pkField = tbl.primaryKey.length > 0 ? sanitizeGraphQLIdent(tbl.primaryKey[0]) : '__typename';
    const body = JSON.stringify({ query: `query { ${field}(limit: 10) { ${pkField} } }` });
    const url = ep.graphqlUrl || `${ep.baseUrl}/graphql`;
    return `curl -X POST${auth} -H 'Content-Type: application/json' -d ${quoteShell(body)} ${quoteShell(url)}`;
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

function sanitizeGraphQLIdent(raw: string): string {
  const cleaned = raw.replace(/[^_a-zA-Z0-9]/g, '_');
  if (!cleaned) {
    return '_item';
  }
  if (/^[0-9]/.test(cleaned)) {
    return `_${cleaned}`;
  }
  if (cleaned.startsWith('__')) {
    return `f_${cleaned}`;
  }
  return cleaned;
}
