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
import { ExportOptions, ExportProgressEvent, ImportProgressEvent } from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { formatBytes, formatDuration } from '../../shared/format.utils';

@Component({
  selector: 'app-transfer-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkScrollable, FormsModule],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <!-- Sub-view Header -->
      <div class="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-2">
        <div class="flex items-center gap-3">
          <h1 class="text-xs font-semibold">Data Transfer</h1>
          <div class="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              (click)="setMode('export')"
              [class.bg-[var(--bg-panel)]]="mode() === 'export'"
              [class.font-semibold]="mode() === 'export'"
              [class.shadow-[var(--shadow-xs)]]="mode() === 'export'"
              class="rounded px-3 py-1"
            >
              Export
            </button>
            <button
              type="button"
              (click)="setMode('import')"
              [class.bg-[var(--bg-panel)]]="mode() === 'import'"
              [class.font-semibold]="mode() === 'import'"
              [class.shadow-[var(--shadow-xs)]]="mode() === 'import'"
              class="rounded px-3 py-1"
            >
              Import
            </button>
          </div>
        </div>
      </div>

      <div cdkScrollable class="min-h-0 flex-1 overflow-y-auto p-6">
        @if (mode() === 'export') {
          <div class="mx-auto max-w-2xl space-y-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-xs">
            <div>
              <h2 class="text-sm font-semibold">Streaming Export</h2>
              <p class="mt-0.5 text-[var(--text-muted)]">
                Streams SQL dumps, CSV, or JSON directly from the server without buffering whole tables in memory.
              </p>
            </div>

            <div [class]="supportsSchemas() ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'">
              <label class="block">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Database</span>
                <select
                  [ngModel]="exportDb()"
                  (ngModelChange)="onExportDbChange($event)"
                  name="exportDb"
                  class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
                >
                  <option value="">Select database...</option>
                  @for (db of schemaStore.databases(); track db.name) {
                    <option [value]="db.name">{{ db.name }}</option>
                  }
                </select>
              </label>

              @if (supportsSchemas()) {
                <label class="block">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Schema</span>
                  <select
                    [ngModel]="exportSchema()"
                    (ngModelChange)="onExportSchemaChange($event)"
                    name="exportSchema"
                    class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
                  >
                    <option value="">All user schemas</option>
                    @for (sch of schemasFor(exportDb()); track sch.name) {
                      <option [value]="sch.name">{{ sch.name }}</option>
                    }
                  </select>
                </label>
              }

              <label class="block">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Format</span>
                <select
                  [ngModel]="exportFormat()"
                  (ngModelChange)="exportFormat.set($event)"
                  name="exportFormat"
                  class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
                >
                  <option value="sql">SQL Dump (.sql)</option>
                  <option value="csv">CSV (.csv)</option>
                  <option value="json">JSON (.json)</option>
                </select>
              </label>
            </div>

            @if (exportFormat() === 'sql') {
              <div class="space-y-2">
                <div class="flex items-center justify-between">
                  <span class="font-medium text-[var(--text-muted)]">
                    Tables ({{ selectedSqlTables().size === 0 ? 'All base tables' : selectedSqlTables().size + ' selected' }})
                  </span>
                  @if (selectedSqlTables().size > 0) {
                    <button
                      type="button"
                      (click)="clearSqlTables()"
                      class="text-[var(--accent)] hover:underline"
                    >
                      Reset to all
                    </button>
                  }
                </div>
                <div class="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 sm:grid-cols-3">
                  @for (tbl of availableTables(exportDb(), exportSchema()); track tbl) {
                    <label class="flex items-center gap-1.5 truncate">
                      <input
                        type="checkbox"
                        [checked]="selectedSqlTables().has(tbl)"
                        (change)="toggleSqlTable(tbl, $any($event.target).checked)"
                      />
                      <span class="truncate font-mono">{{ tbl }}</span>
                    </label>
                  } @empty {
                    <span class="text-[var(--text-muted)]">No tables loaded for this database.</span>
                  }
                </div>
              </div>

              <div class="grid gap-3 sm:grid-cols-3">
                <label class="flex items-center gap-2">
                  <input [(ngModel)]="includeStructure" name="includeStructure" type="checkbox" />
                  <span>Include CREATE TABLE</span>
                </label>
                <label class="flex items-center gap-2">
                  <input [(ngModel)]="includeData" name="includeData" type="checkbox" />
                  <span>Include INSERT data</span>
                </label>
                <label class="flex items-center gap-2">
                  <span>Batch:</span>
                  <input
                    [(ngModel)]="batchSize"
                    name="batchSize"
                    type="number"
                    min="1"
                    max="2000"
                    class="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                </label>
              </div>
            } @else {
              <label class="block">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Table</span>
                <select
                  [(ngModel)]="singleExportTable"
                  name="singleExportTable"
                  class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
                >
                  <option value="">Select table...</option>
                  @for (tbl of availableTables(exportDb(), exportSchema()); track tbl) {
                    <option [value]="tbl">{{ tbl }}</option>
                  }
                </select>
              </label>
            }

            <div class="flex flex-wrap items-center gap-6 border-t border-[var(--border-subtle)] pt-3">
              <label class="flex items-center gap-2">
                <span class="text-[var(--text-muted)]">Line Endings:</span>
                <select
                  [(ngModel)]="lineEnding"
                  name="lineEnding"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1"
                >
                  <option value="lf">LF (\n)</option>
                  <option value="crlf">CRLF (\r\n)</option>
                </select>
              </label>

              <label class="flex items-center gap-2">
                <input [(ngModel)]="exportGzip" name="exportGzip" type="checkbox" />
                <span>Compress with Gzip (.gz)</span>
              </label>
            </div>

            @if (exportFormat() === 'sql' && hasAdvancedExportOptions()) {
              @if (exportCaps(); as expCaps) {
                <details
                  data-testid="advanced-export-options"
                  class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3"
                >
                  <summary class="cursor-pointer font-semibold text-[var(--text-primary)] select-none">
                    Advanced SQL Options
                  </summary>

                  <div class="mt-3 grid gap-4 sm:grid-cols-2">
                    @if (includeStructure) {
                      <div class="space-y-2">
                        <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Structure
                        </div>
                        @if (expCaps.createDatabase) {
                          <label class="flex items-center gap-2">
                            <input [(ngModel)]="createDatabase" name="expCreateDatabase" type="checkbox" />
                            <span>Include CREATE DATABASE</span>
                          </label>
                        }
                        @if (expCaps.createSchema) {
                          <label class="flex items-center gap-2">
                            <input [(ngModel)]="createSchema" name="expCreateSchema" type="checkbox" />
                            <span>Include CREATE SCHEMA IF NOT EXISTS</span>
                          </label>
                        }
                        @if (expCaps.dropTable) {
                          <label class="flex items-center gap-2">
                            <input [(ngModel)]="dropTable" name="expDropTable" type="checkbox" />
                            <span>Add DROP TABLE IF EXISTS</span>
                          </label>
                        }
                        @if (expCaps.dropCascade && dropTable) {
                          <label class="flex items-center gap-2 pl-4">
                            <input [(ngModel)]="dropCascade" name="expDropCascade" type="checkbox" />
                            <span>Use CASCADE on DROP TABLE</span>
                          </label>
                        }
                        @if (expCaps.createIfNotExists) {
                          <label class="flex items-center gap-2">
                            <input [(ngModel)]="createIfNotExists" name="expCreateIfNotExists" type="checkbox" />
                            <span>Use CREATE TABLE IF NOT EXISTS</span>
                          </label>
                        }
                        @if (expCaps.includeAutoInc) {
                          <label class="flex items-center gap-2">
                            <input [(ngModel)]="includeAutoInc" name="expIncludeAutoInc" type="checkbox" />
                            <span>Include AUTO_INCREMENT value</span>
                          </label>
                        }
                      </div>
                    }

                    <div class="space-y-2">
                      <div class="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Data &amp; Transaction
                      </div>
                      @if (includeData && (expCaps.insertIgnore || expCaps.replaceInto || expCaps.onConflictDoNothing || expCaps.copyData)) {
                        <label class="block">
                          <span class="mb-1 block text-[var(--text-muted)]">Data Export Mode</span>
                          <select
                            [(ngModel)]="insertMode"
                            name="expInsertMode"
                            class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
                          >
                            <option value="insert">INSERT INTO (batched)</option>
                            @if (expCaps.insertIgnore) {
                              <option value="insert_ignore">INSERT IGNORE INTO</option>
                            }
                            @if (expCaps.replaceInto) {
                              <option value="replace">REPLACE INTO</option>
                            }
                            @if (expCaps.onConflictDoNothing) {
                              <option value="on_conflict_nothing">INSERT ... ON CONFLICT DO NOTHING</option>
                            }
                            @if (expCaps.copyData) {
                              <option value="copy">COPY ... FROM stdin (pg_dump)</option>
                            }
                          </select>
                        </label>
                      }
                      @if (includeData && expCaps.completeInserts && insertMode !== 'copy') {
                        <label class="flex items-center gap-2">
                          <input [(ngModel)]="completeInserts" name="expCompleteInserts" type="checkbox" />
                          <span>Complete inserts (include column names)</span>
                        </label>
                      }
                      @if (includeData && expCaps.resetSequences) {
                        <label class="flex items-center gap-2">
                          <input [(ngModel)]="resetSequences" name="expResetSequences" type="checkbox" />
                          <span>Reset serial/identity sequences (setval)</span>
                        </label>
                      }
                      @if (expCaps.disableForeignKeys) {
                        <label class="flex items-center gap-2">
                          <input [(ngModel)]="disableForeignKeys" name="expDisableForeignKeys" type="checkbox" />
                          <span>Disable foreign key checks during import</span>
                        </label>
                      }
                      @if (includeData && expCaps.lockTables) {
                        <label class="flex items-center gap-2">
                          <input [(ngModel)]="lockTables" name="expLockTables" type="checkbox" />
                          <span>Lock tables around INSERTs</span>
                        </label>
                      }
                      @if (expCaps.singleTransaction) {
                        <label class="flex items-center gap-2">
                          <input [(ngModel)]="singleTransaction" name="expSingleTransaction" type="checkbox" />
                          <span>Wrap dump in single transaction</span>
                        </label>
                      }
                    </div>
                  </div>
                </details>
              }
            }

            @if (exportProgress(); as ep) {
              <div
                data-testid="export-progress"
                class="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="font-medium capitalize">
                      {{ ep.phase === 'running' ? 'Exporting' : ep.phase }}
                    </span>
                    @if (ep.currentTable) {
                      <span class="truncate font-mono text-[11px] text-[var(--text-primary)]">
                        {{ ep.currentTable }}
                      </span>
                    }
                    @if (ep.totalTables > 0) {
                      <span class="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                        ({{ ep.tablesDone }}/{{ ep.totalTables }} {{ ep.totalTables === 1 ? 'table' : 'tables' }})
                      </span>
                    }
                  </div>
                  <span class="font-mono text-[11px] text-[var(--text-muted)]">
                    @if (exportPercent() > 0 || ep.phase === 'done') {
                      {{ exportPercent() }}% •
                    }
                    {{ ep.rowsExported.toLocaleString() }} rows •
                    {{ formatBytes(ep.bytesWritten) }}
                    @if (exportElapsedMs() >= 500 && ep.bytesWritten > 0) {
                      • {{ formatBytes((ep.bytesWritten / exportElapsedMs()) * 1000) }}/s
                    }
                    • {{ formatDuration(exportElapsedMs()) }}
                  </span>
                </div>
                <div class="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                  @if (ep.phase === 'running' && exportPercent() === 0) {
                    <div class="h-full w-1/3 animate-pulse rounded-full bg-[var(--accent)]/80"></div>
                  } @else {
                    <div
                      class="h-full transition-all"
                      [class.bg-[var(--accent)]]="ep.phase !== 'error' && ep.phase !== 'cancelled'"
                      [class.bg-amber-500]="ep.phase === 'cancelled'"
                      [class.bg-red-500]="ep.phase === 'error'"
                      [style.width.%]="exportPercent()"
                    ></div>
                  }
                </div>
              </div>
            }

            @if (exportMessage(); as msg) {
              <div class="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-emerald-700 dark:text-emerald-300">
                {{ msg }}
              </div>
            }
            @if (exportError(); as err) {
              <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
                {{ err }}
              </div>
            }

            <div class="flex justify-end gap-2">
              @if (exporting()) {
                <button
                  type="button"
                  (click)="abortExport()"
                  class="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
                >
                  Abort
                </button>
              }
              <button
                type="button"
                (click)="downloadExport()"
                [disabled]="!canDownloadExport() || exporting()"
                class="rounded-md bg-[var(--accent)] px-4 py-2 font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
              >
                {{ exporting() ? 'Exporting...' : (isDesktop() ? 'Save Export As...' : 'Download Export') }}
              </button>
            </div>
          </div>
        } @else {
          <!-- Import -->
          <div class="mx-auto max-w-2xl space-y-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-xs">
            <div>
              <h2 class="text-sm font-semibold">Streaming Import</h2>
              <p class="mt-0.5 text-[var(--text-muted)]">
                Upload <code class="font-mono">.sql</code>, <code class="font-mono">.sql.gz</code>, or <code class="font-mono">.csv</code> files with live Server-Sent Events progress.
              </p>
            </div>

            @if (isReadOnly()) {
              <div class="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
                Import is disabled because this session is in read-only mode.
              </div>
            } @else {
              <div [class]="supportsSchemas() ? 'grid gap-3 sm:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'">
                <label class="block">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Target Database</span>
                  <select
                    [ngModel]="importDb()"
                    (ngModelChange)="onImportDbChange($event)"
                    name="importDb"
                    class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
                  >
                    <option value="">Select database...</option>
                    @for (db of schemaStore.databases(); track db.name) {
                      <option [value]="db.name">{{ db.name }}</option>
                    }
                  </select>
                </label>

                @if (supportsSchemas()) {
                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Target Schema</span>
                    <select
                      [ngModel]="importSchema()"
                      (ngModelChange)="onImportSchemaChange($event)"
                      name="importSchema"
                      class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
                    >
                      <option value="">Default (public / dump)</option>
                      @for (sch of schemasFor(importDb()); track sch.name) {
                        <option [value]="sch.name">{{ sch.name }}</option>
                      }
                    </select>
                  </label>
                }

                <label class="block">
                  <span class="mb-1 block font-medium text-[var(--text-muted)]">Format</span>
                  <select
                    [ngModel]="importFormat()"
                    (ngModelChange)="importFormat.set($event)"
                    name="importFormat"
                    class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
                  >
                    <option value="sql">SQL (.sql / .sql.gz)</option>
                    <option value="csv">CSV (.csv / .csv.gz)</option>
                  </select>
                </label>
              </div>

              @if (importFormat() === 'csv') {
                <div class="grid gap-3 sm:grid-cols-2 items-center">
                  <label class="block">
                    <span class="mb-1 block font-medium text-[var(--text-muted)]">Target Table</span>
                    <select
                      [(ngModel)]="importTable"
                      name="importTable"
                      class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
                    >
                      <option value="">Select table...</option>
                      @for (tbl of availableTables(importDb(), importSchema()); track tbl) {
                        <option [value]="tbl">{{ tbl }}</option>
                      }
                    </select>
                  </label>
                  <label class="flex items-center gap-2 pt-4">
                    <input [(ngModel)]="csvHasHeader" name="csvHasHeader" type="checkbox" />
                    <span>First row contains column names</span>
                  </label>
                </div>
              } @else {
                <label class="flex items-center gap-2">
                  <input [(ngModel)]="stopOnError" name="stopOnError" type="checkbox" />
                  <span>Stop on first SQL statement error</span>
                </label>
              }

              <div class="block">
                <span class="mb-1 block font-medium text-[var(--text-muted)]">Source File</span>
                @if (isDesktop()) {
                  <div class="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 text-xs">
                    <span class="min-w-0 flex-1 truncate font-mono text-[var(--text-muted)]">
                      @if (pickedDesktopFile(); as picked) {
                        <strong class="text-[var(--text-primary)]">{{ picked.name }}</strong> ({{ formatBytes(picked.size) }})
                      } @else {
                        No file selected
                      }
                    </span>
                    <button
                      type="button"
                      (click)="pickDesktopImportFile()"
                      class="shrink-0 rounded bg-[var(--bg-elevated)] px-3 py-1 font-medium hover:opacity-85"
                    >
                      Choose File...
                    </button>
                  </div>
                } @else {
                  <input
                    type="file"
                    accept=".sql,.gz,.csv,.txt"
                    (change)="onFileSelected($event)"
                    class="block w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-[var(--bg-elevated)] file:px-3 file:py-1 file:text-xs file:font-medium"
                  />
                }
              </div>

              @if (importProgress(); as p) {
                <div
                  data-testid="import-progress"
                  class="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3"
                >
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-medium capitalize">{{ p.phase }}</span>
                    <span class="font-mono text-[11px] text-[var(--text-muted)]">
                      {{ progressPercent() }}% •
                      @if (p.totalBytes > 0) {
                        {{ formatBytes(p.bytesRead) }} / {{ formatBytes(p.totalBytes) }} •
                      } @else if (p.bytesRead > 0) {
                        {{ formatBytes(p.bytesRead) }} •
                      }
                      {{ p.processed.toLocaleString() }} {{ importFormat() === 'csv' ? 'rows' : 'statements' }} •
                      {{ p.rowsAffected.toLocaleString() }} affected
                      @if (importElapsedMs() >= 500 && p.bytesRead > 0) {
                        • {{ formatBytes((p.bytesRead / importElapsedMs()) * 1000) }}/s
                      }
                      • {{ formatDuration(importElapsedMs()) }}
                    </span>
                  </div>
                  <div class="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      class="h-full transition-all"
                      [class.bg-[var(--accent)]]="!importPaused()"
                      [class.bg-amber-500]="importPaused()"
                      [style.width.%]="progressPercent()"
                    ></div>
                  </div>
                </div>
              }

              @if (importError(); as err) {
                <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
                  {{ err }}
                </div>
              }

              <div class="flex justify-end gap-2">
                @if (importing()) {
                  <button
                    type="button"
                    (click)="togglePauseImport()"
                    [disabled]="!activeImportId()"
                    class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 font-semibold hover:opacity-85 disabled:opacity-40"
                  >
                    {{ importPaused() ? 'Resume' : 'Pause' }}
                  </button>
                  <button
                    type="button"
                    (click)="abortImport()"
                    class="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700"
                  >
                    Abort
                  </button>
                }
                <button
                  type="button"
                  (click)="startImport()"
                  [disabled]="!canStartImport() || importing()"
                  class="rounded-md bg-[var(--accent)] px-4 py-2 font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
                >
                  {{ importing() ? 'Importing...' : 'Start Import' }}
                </button>
              </div>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class TransferTabComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly configService = inject(ConfigService);
  private readonly destroyRef = inject(DestroyRef);
  readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService, { optional: true });
  private destroyed = false;

  readonly initialDatabase = input<string | undefined>(undefined);
  readonly initialSchema = input<string | undefined>(undefined);
  readonly initialTable = input<string | undefined>(undefined);
  readonly initialTables = input<string[] | undefined>(undefined);
  readonly initialMode = input<'export' | 'import' | undefined>(undefined);

  readonly mode = signal<'export' | 'import'>('export');
  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly isDesktop = computed(() => this.configService.config()?.desktop === true);
  readonly supportsSchemas = computed(
    () => !!this.auth.session()?.capabilities?.supportsSchemas
  );
  readonly exportCaps = computed(() => this.auth.session()?.capabilities?.exportOptions);
  readonly hasAdvancedExportOptions = computed(() => {
    const c = this.exportCaps();
    return !!c && Object.values(c).some(Boolean);
  });

  // Export state
  readonly exportDb = signal('');
  readonly exportSchema = signal('');
  readonly exportFormat = signal<'sql' | 'csv' | 'json'>('sql');
  readonly selectedSqlTables = signal<Set<string>>(new Set());
  readonly exporting = signal(false);
  readonly activeExportId = signal<string | null>(null);
  readonly exportProgress = signal<ExportProgressEvent | null>(null);
  readonly exportElapsedMs = signal(0);
  readonly exportMessage = signal<string | null>(null);
  readonly exportError = signal<string | null>(null);
  private exportAbortController: AbortController | null = null;
  private exportElapsedTimer: ReturnType<typeof setInterval> | null = null;
  singleExportTable = '';
  includeStructure = true;
  includeData = true;
  batchSize = 250;
  lineEnding: 'lf' | 'crlf' = 'lf';
  exportGzip = false;
  dropTable = true;
  dropCascade = false;
  createIfNotExists = false;
  createSchema = true;
  createDatabase = false;
  disableForeignKeys = true;
  private engineDefaulted: string | null = null;
  lockTables = false;
  insertMode: 'insert' | 'insert_ignore' | 'replace' | 'on_conflict_nothing' | 'copy' = 'insert';
  completeInserts = true;
  singleTransaction = false;
  includeAutoInc = true;
  resetSequences = true;

  // Import state
  readonly importDb = signal('');
  readonly importSchema = signal('');
  readonly importFormat = signal<'sql' | 'csv'>('sql');
  importTable = '';
  csvHasHeader = true;
  stopOnError = true;
  readonly selectedFile = signal<File | null>(null);
  readonly pickedDesktopFile = signal<{ token: string; name: string; size: number } | null>(null);
  readonly importing = signal(false);
  readonly importPaused = signal(false);
  readonly activeImportId = signal<string | null>(null);
  readonly importProgress = signal<ImportProgressEvent | null>(null);
  readonly importElapsedMs = signal(0);
  readonly importError = signal<string | null>(null);
  private abortController: AbortController | null = null;
  private importElapsedTimer: ReturnType<typeof setInterval> | null = null;

  readonly formatBytes = formatBytes;
  readonly formatDuration = formatDuration;

  readonly exportPercent = computed(() => {
    const ep = this.exportProgress();
    if (!ep) {
      return 0;
    }
    if (ep.phase === 'done') {
      return 100;
    }
    if (ep.approxTotalRows > 0 && (this.exportFormat() !== 'sql' || this.includeData)) {
      return Math.min(99, Math.round((ep.rowsExported / ep.approxTotalRows) * 100));
    }
    if (ep.totalTables > 0) {
      return Math.min(99, Math.round((ep.tablesDone / ep.totalTables) * 100));
    }
    return 0;
  });

  readonly progressPercent = computed(() => {
    const p = this.importProgress();
    if (!p) {
      return 0;
    }
    if (p.phase === 'done') {
      return 100;
    }
    if (p.totalBytes <= 0) {
      return 0;
    }
    return Math.min(100, Math.round((p.bytesRead / p.totalBytes) * 100));
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.abortController?.abort();
      this.exportAbortController?.abort();
      this.stopImportTimer();
      this.stopExportTimer();
    });
    effect(() => {
      const target = this.initialMode();
      untracked(() => {
        if (target && target !== this.mode()) {
          this.mode.set(target);
        }
      });
    });
    effect(() => {
      const eng = this.auth.session()?.engine;
      if (eng && this.engineDefaulted !== eng) {
        this.engineDefaulted = eng;
        this.disableForeignKeys = eng !== 'postgres';
      }
    });
    effect(() => {
      const db = this.initialDatabase() || this.schemaStore.activeDatabase() || '';
      const sch = this.initialSchema();
      const tbl = this.initialTable();
      const tbls = this.initialTables();
      untracked(() => {
        if (db && (tbls && tbls.length > 0 ? this.exportDb() !== db : !this.exportDb())) {
          this.onExportDbChange(db);
        }
        if (db && !this.importDb()) {
          this.onImportDbChange(db);
        }
        const stripSchema = (name: string) =>
          sch && this.supportsSchemas() && name.startsWith(`${sch}.`)
            ? name.slice(sch.length + 1)
            : name;
        if (sch) {
          this.exportSchema.set(sch);
          this.importSchema.set(sch);
        }
        if (tbl) {
          const normalized = stripSchema(tbl);
          this.singleExportTable = normalized;
          this.importTable = normalized;
        }
        if (tbls && tbls.length > 0) {
          this.setMode('export');
          this.exportFormat.set('sql');
          this.selectedSqlTables.set(new Set(tbls.map(stripSchema)));
        }
      });
    });
  }

  setMode(next: 'export' | 'import'): void {
    this.mode.set(next);
    this.workspace?.updateTransferMode(next);
  }

  schemasFor(db: string) {
    if (!db) {
      return [];
    }
    return (this.schemaStore.objectsByDb()[db]?.schemas ?? []).filter((s) => !s.isSystem);
  }

  availableTables(db: string, schemaFilter = ''): string[] {
    if (!db) {
      return [];
    }
    const entry = this.schemaStore.objectsByDb()[db];
    if (!entry) {
      return [];
    }
    const sysSchemas = new Set(
      (entry.schemas ?? []).filter((s) => s.isSystem).map((s) => s.name)
    );
    return entry.objects
      .filter((o) => {
        if (o.type !== 'table') {
          return false;
        }
        if (this.supportsSchemas()) {
          if (schemaFilter) {
            return (o.schema || 'public') === schemaFilter;
          }
          if (o.schema && sysSchemas.has(o.schema)) {
            return false;
          }
        }
        return true;
      })
      .map((o) =>
        this.supportsSchemas() && !schemaFilter
          ? `${o.schema || 'public'}.${o.name}`
          : o.name
      );
  }

  onExportDbChange(db: string): void {
    this.exportDb.set(db);
    this.exportSchema.set('');
    this.selectedSqlTables.set(new Set());
    this.singleExportTable = '';
    if (db) {
      void this.schemaStore.loadObjects(db);
    }
  }

  onExportSchemaChange(sch: string): void {
    this.exportSchema.set(sch);
    this.selectedSqlTables.set(new Set());
    this.singleExportTable = '';
  }

  onImportDbChange(db: string): void {
    this.importDb.set(db);
    this.importSchema.set('');
    this.importTable = '';
    if (db) {
      void this.schemaStore.loadObjects(db);
    }
  }

  onImportSchemaChange(sch: string): void {
    this.importSchema.set(sch);
    this.importTable = '';
  }

  toggleSqlTable(tbl: string, checked: boolean): void {
    this.selectedSqlTables.update((set) => {
      const next = new Set(set);
      if (checked) {
        next.add(tbl);
      } else {
        next.delete(tbl);
      }
      return next;
    });
  }

  clearSqlTables(): void {
    this.selectedSqlTables.set(new Set());
  }

  canDownloadExport(): boolean {
    if (!this.exportDb()) {
      return false;
    }
    if (this.exportFormat() !== 'sql' && !this.singleExportTable) {
      return false;
    }
    return true;
  }

  buildCurrentExportOptions(): ExportOptions {
    const fmt = this.exportFormat();
    const tables =
      fmt === 'sql'
        ? Array.from(this.selectedSqlTables())
        : [this.singleExportTable];
    const caps = this.exportCaps();

    const sch = this.exportSchema().trim();
    const opts: ExportOptions = {
      database: this.exportDb(),
      ...(sch ? { schema: sch } : {}),
      tables,
      format: fmt,
      includeStructure: this.includeStructure,
      includeData: this.includeData,
      batchSize: this.batchSize,
      lineEnding: this.lineEnding,
      gzip: this.exportGzip,
    };

    if (fmt === 'sql' && caps) {
      if (caps.dropTable) {
        opts.dropTable = this.dropTable;
      }
      if (caps.dropCascade) {
        opts.dropCascade = this.dropCascade;
      }
      if (caps.createIfNotExists) {
        opts.createIfNotExists = this.createIfNotExists;
      }
      if (caps.createSchema) {
        opts.createSchema = this.createSchema;
      }
      if (caps.createDatabase) {
        opts.createDatabase = this.createDatabase;
      }
      if (caps.disableForeignKeys) {
        opts.disableForeignKeys = this.disableForeignKeys;
      }
      if (caps.lockTables) {
        opts.lockTables = this.lockTables;
      }
      if (
        caps.insertIgnore ||
        caps.replaceInto ||
        caps.onConflictDoNothing ||
        caps.copyData
      ) {
        opts.insertMode = this.insertMode;
      }
      if (caps.completeInserts) {
        opts.completeInserts = this.completeInserts;
      }
      if (caps.singleTransaction) {
        opts.singleTransaction = this.singleTransaction;
      }
      if (caps.includeAutoInc) {
        opts.includeAutoInc = this.includeAutoInc;
      }
      if (caps.resetSequences) {
        opts.resetSequences = this.resetSequences;
      }
    }
    return opts;
  }

  private startExportTimer(): void {
    this.stopExportTimer();
    const start = Date.now();
    this.exportElapsedMs.set(0);
    this.exportElapsedTimer = setInterval(() => {
      this.exportElapsedMs.set(Date.now() - start);
    }, 250);
  }

  private stopExportTimer(): void {
    if (this.exportElapsedTimer !== null) {
      clearInterval(this.exportElapsedTimer);
      this.exportElapsedTimer = null;
    }
  }

  private startImportTimer(): void {
    this.stopImportTimer();
    const start = Date.now();
    this.importElapsedMs.set(0);
    this.importElapsedTimer = setInterval(() => {
      this.importElapsedMs.set(Date.now() - start);
    }, 250);
  }

  private stopImportTimer(): void {
    if (this.importElapsedTimer !== null) {
      clearInterval(this.importElapsedTimer);
      this.importElapsedTimer = null;
    }
  }

  async downloadExport(): Promise<void> {
    if (!this.canDownloadExport() || this.exporting()) {
      return;
    }

    const baseOpts = this.buildCurrentExportOptions();
    const exportId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `exp-${Date.now()}`;
    const opts: ExportOptions = { ...baseOpts, exportId };

    this.activeExportId.set(exportId);
    this.exporting.set(true);
    this.exportMessage.set(null);
    this.exportError.set(null);
    this.exportProgress.set({
      exportId,
      phase: 'running',
      tablesDone: 0,
      totalTables: opts.tables?.length ?? 0,
      rowsExported: 0,
      approxTotalRows: 0,
      bytesWritten: 0,
    });
    this.startExportTimer();

    this.exportAbortController = new AbortController();
    const onEvent = (ev: ExportProgressEvent) => {
      this.exportProgress.set(ev);
      if (ev.phase === 'done') {
        if (ev.savedPath) {
          this.exportMessage.set(`Saved export to ${ev.savedPath}`);
        } else {
          this.exportMessage.set(
            `Export finished (${ev.rowsExported.toLocaleString()} rows, ${formatBytes(ev.bytesWritten)})`
          );
        }
      } else if (ev.phase === 'cancelled') {
        // Clear progress card quietly if dismissed before any tables/rows ran (e.g. desktop Save dialog cancelled).
        if (!ev.currentTable && ev.rowsExported === 0 && ev.bytesWritten === 0) {
          this.exportProgress.set(null);
        } else {
          this.exportError.set('Export cancelled');
        }
      } else if (ev.phase === 'error' && ev.error) {
        this.exportError.set(ev.error);
      }
    };

    try {
      if (this.isDesktop()) {
        await this.api.desktopExportStream(
          opts,
          this.auth.csrfToken(),
          onEvent,
          this.exportAbortController.signal,
          this.auth.session()?.id ?? null
        );
      } else {
        const progressPromise = this.api.exportProgressStream(
          exportId,
          onEvent,
          this.exportAbortController.signal,
          this.auth.session()?.id ?? null
        );
        const url = this.api.buildExportUrl(opts);
        const link = document.createElement('a');
        link.href = url;
        link.download = '';
        document.body.appendChild(link);
        link.click();
        link.remove();
        await progressPromise;
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') {
        this.exportProgress.update((curr) =>
          curr ? { ...curr, phase: 'cancelled' } : null
        );
        this.exportError.set('Export aborted by user');
      } else {
        this.exportError.set(extractApiError(err, 'Export failed'));
      }
    } finally {
      this.stopExportTimer();
      this.exporting.set(false);
      this.activeExportId.set(null);
      this.exportAbortController = null;
    }
  }

  abortExport(): void {
    const id = this.activeExportId();
    if (id) {
      void this.api.cancelExport(id).catch(() => undefined);
    }
    this.exportAbortController?.abort();
  }

  onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    this.selectedFile.set(inputEl.files?.[0] ?? null);
    this.importError.set(null);
    this.importProgress.set(null);
  }

  async pickDesktopImportFile(): Promise<void> {
    this.importError.set(null);
    try {
      const res = await this.api.desktopPickImportFile();
      if (!res.cancelled && res.fileToken && res.name !== undefined) {
        this.pickedDesktopFile.set({
          token: res.fileToken,
          name: res.name,
          size: res.size ?? 0,
        });
        this.importProgress.set(null);
      }
    } catch (err: unknown) {
      this.importError.set(extractApiError(err, 'Failed to select file'));
    }
  }

  canStartImport(): boolean {
    if (!this.importDb()) {
      return false;
    }
    if (this.isDesktop() ? !this.pickedDesktopFile() : !this.selectedFile()) {
      return false;
    }
    if (this.importFormat() === 'csv' && !this.importTable) {
      return false;
    }
    return true;
  }

  async startImport(): Promise<void> {
    if (!this.canStartImport()) {
      return;
    }

    const desktopPicked = this.pickedDesktopFile();
    const browserFile = this.selectedFile();
    const totalBytes = this.isDesktop() ? (desktopPicked?.size ?? 0) : (browserFile?.size ?? 0);

    const importId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `imp-${Date.now()}`;

    this.activeImportId.set(importId);
    this.importPaused.set(false);
    this.importing.set(true);
    this.importError.set(null);
    this.importProgress.set({
      importId,
      phase: 'running',
      processed: 0,
      rowsAffected: 0,
      bytesRead: 0,
      totalBytes,
    });
    this.startImportTimer();

    this.abortController = new AbortController();
    const onEvent = (ev: ImportProgressEvent) => {
      this.importProgress.set(ev);
      this.importPaused.set(ev.phase === 'paused');
      if (ev.phase === 'error' && ev.error) {
        this.importError.set(ev.error);
      }
    };

    try {
      if (this.isDesktop() && desktopPicked) {
        await this.api.desktopImportStream(
          {
            importId,
            fileToken: desktopPicked.token,
            database: this.importDb(),
            schema: this.importSchema().trim() || undefined,
            table: this.importFormat() === 'csv' ? this.importTable : undefined,
            format: this.importFormat(),
            hasHeader: this.csvHasHeader,
            stopOnError: this.stopOnError,
          },
          this.auth.csrfToken(),
          onEvent,
          this.abortController.signal,
          this.auth.session()?.id ?? null
        );
      } else if (browserFile) {
        const form = new FormData();
        form.append('importId', importId);
        form.append('database', this.importDb());
        if (this.importSchema().trim()) {
          form.append('schema', this.importSchema().trim());
        }
        form.append('format', this.importFormat());
        if (this.importFormat() === 'csv') {
          form.append('table', this.importTable);
          form.append('hasHeader', String(this.csvHasHeader));
        } else {
          form.append('stopOnError', String(this.stopOnError));
        }
        form.append('totalBytes', String(browserFile.size));
        form.append('file', browserFile, browserFile.name);

        await this.api.importStream(
          form,
          this.auth.csrfToken(),
          onEvent,
          this.abortController.signal,
          this.auth.session()?.id ?? null
        );
      }
      if (!this.destroyed) {
        await this.schemaStore.refreshDatabase(this.importDb());
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') {
        this.importError.set('Import aborted by user');
      } else {
        this.importError.set(
          err instanceof Error ? err.message : 'Import failed'
        );
      }
    } finally {
      this.stopImportTimer();
      this.importing.set(false);
      this.importPaused.set(false);
      this.activeImportId.set(null);
      this.abortController = null;
    }
  }

  async togglePauseImport(): Promise<void> {
    const importId = this.activeImportId();
    if (!importId || !this.importing()) {
      return;
    }
    try {
      if (this.importPaused()) {
        await this.api.resumeImport(importId);
        this.importPaused.set(false);
      } else {
        await this.api.pauseImport(importId);
        this.importPaused.set(true);
      }
    } catch (err: unknown) {
      this.importError.set(err instanceof Error ? err.message : 'Unable to toggle pause state');
    }
  }

  abortImport(): void {
    this.abortController?.abort();
  }
}
