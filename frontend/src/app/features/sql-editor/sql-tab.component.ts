import {
  CdkFixedSizeVirtualScroll,
  CdkScrollable,
  CdkVirtualForOf,
  CdkVirtualScrollViewport,
} from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBraces,
  LucideHistory,
  LucideListVideo,
  LucidePlay,
  LucideRefreshCw,
  LucideSquare,
  LucideTable,
  LucideX,
} from '@lucide/angular';
import {
  ExecuteQueryResponse,
  ExplainResult,
  ResultColumn,
  StatementResult,
} from '../../core/models/database.model';
import {
  AuthService,
  extractApiError,
  isConnectionDroppedError,
  isConnectionDroppedMessage,
} from '../../core/services/auth.service';
import { ConnectionStoreService, buildLoginRequest } from '../../core/services/connection-store.service';
import { DbApiService } from '../../core/services/db-api.service';
import { QueryLibraryService } from '../../core/services/query-library.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { JsonResultViewerComponent } from '../../shared/json-result-viewer.component';
import { SqlEditorComponent } from './sql-editor.component';
import { countSqlStatements } from './sql-statement.utils';

@Component({
  selector: 'app-sql-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SqlEditorComponent,
    JsonResultViewerComponent,
    CdkScrollable,
    CdkVirtualScrollViewport,
    CdkFixedSizeVirtualScroll,
    CdkVirtualForOf,
    FormsModule,
    LucideBraces,
    LucidePlay,
    LucideListVideo,
    LucideRefreshCw,
    LucideSquare,
    LucideTable,
    LucideHistory,
    LucideX,
  ],
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-3">
      <!-- Toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 shadow-[var(--shadow-xs)]">
        <div class="flex flex-wrap items-center gap-2">
          <select
            [ngModel]="selectedDb()"
            (ngModelChange)="onDbChange($event)"
            name="sqlDatabase"
            aria-label="Target database"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 text-xs"
          >
            <option value="">(no database selected)</option>
            @for (db of schemaStore.databases(); track db.name) {
              <option [value]="db.name">{{ db.name }}</option>
            }
          </select>

          @if (supportsSchemas()) {
            <select
              [ngModel]="selectedSchema()"
              (ngModelChange)="onSchemaChange($event)"
              name="sqlSchema"
              aria-label="Target schema"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono text-xs"
            >
              <option value="">(default search_path)</option>
              @for (sch of schemas(); track sch.name) {
                <option [value]="sch.name">{{ sch.name }}</option>
              }
            </select>
          }

          <button
            type="button"
            data-testid="sql-run-btn"
            (click)="runCurrent()"
            [disabled]="running()"
            title="Run query at cursor or selected SQL (Cmd/Ctrl+Enter)"
            class="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
          >
            <svg lucidePlay [size]="12"></svg>
            <span>{{ running() ? 'Running...' : hasEditorSelection() ? 'Run Selection' : 'Run Query' }}</span>
          </button>

          @if (statementCount() > 1 && !hasEditorSelection()) {
            <button
              type="button"
              data-testid="sql-run-all-btn"
              (click)="run(sql())"
              [disabled]="running()"
              title="Run all statements in editor (Cmd/Ctrl+Shift+Enter)"
              class="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85 disabled:opacity-50"
            >
              <svg lucideListVideo [size]="12"></svg>
              <span>Run All</span>
            </button>
          }

          <button
            type="button"
            (click)="explainCurrent()"
            [disabled]="running()"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85 disabled:opacity-50"
          >
            Explain
          </button>

          @if (running()) {
            <button
              type="button"
              (click)="cancel()"
              class="inline-flex items-center gap-1 rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
            >
              <svg lucideSquare [size]="11"></svg>
              <span>Cancel</span>
            </button>
          }

          <span class="hidden text-xs text-[var(--text-muted)] sm:inline">
            Cmd/Ctrl+Enter
          </span>
        </div>

        <div class="flex items-center gap-2">
          @if (response(); as res) {
            <span class="text-xs text-[var(--text-muted)]">
              {{ res.totalDurationMs }} ms
            </span>
          }
          <button
            type="button"
            (click)="libraryOpen.set(!libraryOpen())"
            [class.ring-1]="libraryOpen()"
            [class.ring-[var(--accent)]]="libraryOpen()"
            class="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85"
          >
            <svg lucideHistory [size]="13"></svg>
            <span>History &amp; Snippets</span>
          </button>
          <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--text-muted)]">
            {{ dialect() }}
          </span>
        </div>
      </div>

      <!-- Editor + Resizable Splitter + Results -->
      <div #splitContainer class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <!-- Editor + Optional Library Side Drawer -->
        <div class="flex min-h-28 flex-1 gap-3 overflow-hidden">
        <div class="min-w-0 flex-1 overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[var(--shadow-xs)]">
          <app-sql-editor
            [value]="sql()"
            [dark]="themeService.isDark()"
            [dialect]="dialect()"
            [schema]="editorSchema()"
            (valueChange)="sqlChange.emit($event)"
            (runQuery)="run($event)"
            (runAllQuery)="run($event)"
            (hasSelectionChange)="hasEditorSelection.set($event)"
          />
        </div>

        @if (libraryOpen()) {
          <aside class="flex w-72 shrink-0 flex-col overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs shadow-[var(--shadow-xs)]">
            <div class="flex border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1">
              <button
                type="button"
                (click)="libraryTab.set('history')"
                [class.bg-[var(--bg-panel)]]="libraryTab() === 'history'"
                [class.font-semibold]="libraryTab() === 'history'"
                [class.shadow-[var(--shadow-xs)]]="libraryTab() === 'history'"
                class="flex-1 rounded py-1"
              >
                History ({{ queryLibrary.history().length }})
              </button>
              <button
                type="button"
                (click)="libraryTab.set('snippets')"
                [class.bg-[var(--bg-panel)]]="libraryTab() === 'snippets'"
                [class.font-semibold]="libraryTab() === 'snippets'"
                [class.shadow-[var(--shadow-xs)]]="libraryTab() === 'snippets'"
                class="flex-1 rounded py-1"
              >
                Snippets ({{ queryLibrary.snippets().length }})
              </button>
            </div>

            @if (libraryTab() === 'history') {
              <div class="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1.5">
                <span class="text-[11px] text-[var(--text-muted)]">Recent queries</span>
                @if (queryLibrary.history().length > 0) {
                  <button
                    type="button"
                    (click)="queryLibrary.clearHistory()"
                    class="text-[11px] text-red-600 hover:underline dark:text-red-400"
                  >
                    Clear
                  </button>
                }
              </div>
              <div cdkScrollable class="min-h-0 flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto">
                @for (item of queryLibrary.history(); track item.id) {
                  <button
                    type="button"
                    (click)="loadFromLibrary(item.sql, item.database)"
                    class="block w-full p-2.5 text-left hover:bg-[var(--bg-elevated)]"
                  >
                    <div class="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                      <span>{{ item.database || '(no db)' }} • {{ item.durationMs }} ms</span>
                      <span [class.text-emerald-600]="item.success" [class.text-red-600]="!item.success">
                        {{ item.success ? 'OK' : 'ERR' }}
                      </span>
                    </div>
                    <div class="mt-1 line-clamp-2 font-mono text-[11px]">{{ item.sql }}</div>
                  </button>
                } @empty {
                  <p class="p-3 text-[var(--text-muted)]">No queries executed yet.</p>
                }
              </div>
            } @else {
              <form
                (ngSubmit)="saveCurrentSnippet()"
                class="space-y-1.5 border-b border-[var(--border-subtle)] p-2.5"
              >
                <div class="flex gap-1.5">
                  <input
                    [(ngModel)]="newSnippetName"
                    name="newSnippetName"
                    type="text"
                    placeholder="Snippet name..."
                    class="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 text-xs"
                  />
                  <button
                    type="submit"
                    [disabled]="!newSnippetName.trim() || !sql().trim()"
                    class="rounded bg-[var(--accent)] px-2.5 py-1 font-semibold text-white disabled:opacity-40 dark:text-slate-950"
                  >
                    Save
                  </button>
                </div>
              </form>
              <div cdkScrollable class="min-h-0 flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto">
                @for (snip of queryLibrary.snippets(); track snip.id) {
                  <div class="flex items-start justify-between gap-2 p-2.5 hover:bg-[var(--bg-elevated)]">
                    <button
                      type="button"
                      (click)="loadFromLibrary(snip.sql, snip.database)"
                      class="min-w-0 flex-1 text-left"
                    >
                      <div class="truncate font-semibold">{{ snip.name }}</div>
                      <div class="mt-0.5 line-clamp-2 font-mono text-[11px] text-[var(--text-muted)]">
                        {{ snip.sql }}
                      </div>
                    </button>
                    <button
                      type="button"
                      (click)="queryLibrary.deleteSnippet(snip.id)"
                      aria-label="Delete snippet"
                      class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      <svg lucideX [size]="13"></svg>
                    </button>
                  </div>
                } @empty {
                  <p class="p-3 text-[var(--text-muted)]">Save reusable SQL snippets above.</p>
                }
              </div>
            }
          </aside>
        }
      </div>

      <!-- Horizontal Resize Splitter -->
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize results panel. Use Up and Down arrow keys to resize."
        tabindex="0"
        title="Drag to resize results panel (double-click to reset)"
        (pointerdown)="startResultResize($event)"
        (pointermove)="onResultResizeMove($event)"
        (pointerup)="stopResultResize($event)"
        (pointercancel)="stopResultResize($event)"
        (lostpointercapture)="onResultLostCapture()"
        (dblclick)="workspace.resetSqlResultHeight()"
        (keydown)="onResultSplitterKeydown($event)"
        class="group flex h-2.5 shrink-0 cursor-row-resize touch-none [-webkit-user-select:none] select-none items-center justify-center focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      >
        <div
          [class.bg-[var(--accent)]]="resizingResults()"
          [class.w-16]="resizingResults()"
          class="h-1 w-10 rounded-full bg-[var(--border-subtle)] transition-all group-hover:w-16 group-hover:bg-[var(--accent)]"
        ></div>
      </div>

      <!-- Results / EXPLAIN Area -->
      <div
        [style.height.px]="workspace.sqlResultHeight()"
        class="flex shrink-0 flex-col overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[var(--shadow-xs)]"
      >
        @if (error(); as err) {
          <div class="flex flex-wrap items-center justify-between gap-2 p-3 text-xs text-red-600 dark:text-red-400">
            <span class="min-w-0 break-words">{{ err }}</span>
            @if (isConnectionError(err)) {
              <button
                type="button"
                data-testid="sql-reconnect-btn"
                (click)="reconnect()"
                [disabled]="auth.reconnecting?.() ?? false"
                class="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
              >
                <svg lucideRefreshCw [size]="11" [class.animate-spin]="auth.reconnecting?.() ?? false"></svg>
                <span>{{ (auth.reconnecting?.() ?? false) ? 'Reconnecting...' : 'Reconnect' }}</span>
              </button>
            }
          </div>
        } @else if (explainResult(); as exp) {
          <div class="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs">
            <span class="font-semibold">EXPLAIN Plan</span>
            <span class="font-mono text-[11px] text-[var(--text-muted)] truncate max-w-lg">{{ exp.sql }}</span>
          </div>
          <div cdkScrollable class="min-h-0 flex-1 overflow-auto p-2 space-y-3">
            <table class="w-full border-collapse text-left text-xs">
              <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <tr>
                  @for (col of exp.columns; track $index) {
                    <th class="px-2.5 py-1.5 font-semibold whitespace-nowrap">{{ col.name }}</th>
                  }
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @for (row of exp.rows; track $index) {
                  <tr>
                    @for (cell of row; track $index; let colIdx = $index) {
                      <td class="px-2.5 py-1.5 font-mono whitespace-nowrap">
                        @if (exp.columns[colIdx].name === 'type' && cell) {
                          <span
                            class="rounded px-1.5 py-0.5 text-[10px] font-bold"
                            [class.bg-red-500/15]="cell === 'ALL'"
                            [class.text-red-700]="cell === 'ALL'"
                            [class.dark:text-red-300]="cell === 'ALL'"
                            [class.bg-amber-500/15]="cell === 'index'"
                            [class.text-amber-700]="cell === 'index'"
                            [class.dark:text-amber-300]="cell === 'index'"
                            [class.bg-emerald-500/15]="cell !== 'ALL' && cell !== 'index'"
                            [class.text-emerald-700]="cell !== 'ALL' && cell !== 'index'"
                            [class.dark:text-emerald-300]="cell !== 'ALL' && cell !== 'index'"
                          >
                            {{ cell }}
                          </span>
                        } @else if (cell === null || cell === undefined) {
                          <span class="italic text-[var(--text-muted)]">NULL</span>
                        } @else {
                          {{ formatCell(cell) }}
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>

            @if (exp.rawJson) {
              <details class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2 text-xs">
                <summary class="cursor-pointer font-medium text-[var(--text-muted)]">
                  EXPLAIN FORMAT=JSON
                </summary>
                <pre class="mt-2 overflow-x-auto font-mono text-[11px]">{{ exp.rawJson }}</pre>
              </details>
            }
          </div>
        } @else if (response(); as res) {
          <!-- Statement Tabs -->
          <div class="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs">
            <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              @for (stmtRes of res.results; track stmtRes.index) {
                <button
                  type="button"
                  (click)="selectedResultIndex.set(stmtRes.index)"
                  [class.bg-[var(--bg-panel)]]="selectedResultIndex() === stmtRes.index"
                  [class.font-semibold]="selectedResultIndex() === stmtRes.index"
                  [class.shadow-[var(--shadow-xs)]]="selectedResultIndex() === stmtRes.index"
                  class="flex shrink-0 items-center gap-1.5 rounded px-2.5 py-1"
                >
                  <span>Result {{ stmtRes.index + 1 }}</span>
                  @if (stmtRes.error) {
                    <span class="text-red-600 dark:text-red-400">(error)</span>
                  } @else if (stmtRes.columns) {
                    <span class="text-[var(--text-muted)]">({{ stmtRes.rows?.length ?? 0 }} rows)</span>
                  } @else {
                    <span class="text-[var(--text-muted)]">({{ stmtRes.rowsAffected ?? 0 }} affected)</span>
                  }
                </button>
              }
            </div>

            @if (activeResult(); as activeForToggle) {
              @if (!activeForToggle.error && activeForToggle.columns && activeForToggle.columns.length > 0) {
                <div
                  role="group"
                  aria-label="Result view mode"
                  data-testid="sql-result-view-mode-toggle"
                  class="inline-flex h-6 shrink-0 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5"
                >
                  <button
                    type="button"
                    data-testid="sql-result-view-grid-btn"
                    (click)="resultViewMode.set('grid')"
                    [attr.aria-pressed]="resultViewMode() === 'grid'"
                    [class.bg-[var(--bg-panel)]]="resultViewMode() === 'grid'"
                    [class.text-[var(--text-primary)]]="resultViewMode() === 'grid'"
                    [class.font-semibold]="resultViewMode() === 'grid'"
                    [class.shadow-[var(--shadow-xs)]]="resultViewMode() === 'grid'"
                    [class.text-[var(--text-muted)]]="resultViewMode() !== 'grid'"
                    title="Grid view"
                    class="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] hover:text-[var(--text-primary)]"
                  >
                    <svg lucideTable [size]="11"></svg>
                    <span>Grid</span>
                  </button>
                  <button
                    type="button"
                    data-testid="sql-result-view-json-btn"
                    (click)="resultViewMode.set('json')"
                    [attr.aria-pressed]="resultViewMode() === 'json'"
                    [class.bg-[var(--bg-panel)]]="resultViewMode() === 'json'"
                    [class.text-[var(--accent)]]="resultViewMode() === 'json'"
                    [class.font-semibold]="resultViewMode() === 'json'"
                    [class.shadow-[var(--shadow-xs)]]="resultViewMode() === 'json'"
                    [class.text-[var(--text-muted)]]="resultViewMode() !== 'json'"
                    title="JSON view"
                    class="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] hover:text-[var(--text-primary)]"
                  >
                    <svg lucideBraces [size]="11"></svg>
                    <span>JSON</span>
                  </button>
                </div>
              }
            }
          </div>

          @if (activeResult(); as active) {
            @if (active.error) {
              <div class="flex flex-wrap items-center justify-between gap-2 p-3 font-mono text-xs text-red-600 dark:text-red-400">
                <span class="min-w-0 break-words">{{ active.error }}</span>
                @if (isConnectionError(active.error)) {
                  <button
                    type="button"
                    data-testid="sql-reconnect-btn"
                    (click)="reconnect()"
                    [disabled]="auth.reconnecting?.() ?? false"
                    class="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--accent)] px-2.5 font-sans text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
                  >
                    <svg lucideRefreshCw [size]="11" [class.animate-spin]="auth.reconnecting?.() ?? false"></svg>
                    <span>{{ (auth.reconnecting?.() ?? false) ? 'Reconnecting...' : 'Reconnect' }}</span>
                  </button>
                }
              </div>
            } @else if (active.columns && active.columns.length > 0) {
              @if (active.truncated) {
                <div class="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Results truncated to {{ active.rows?.length ?? 0 }} rows. Add a LIMIT clause to narrow results.
                </div>
              }
              @if (resultViewMode() === 'json') {
                <app-json-result-viewer
                  [columns]="active.columns"
                  [rows]="active.rows ?? []"
                  emptyMessage="Query returned 0 rows."
                />
              } @else {
                <div
                  #resultHeader
                  class="shrink-0 overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] shadow-[0_1px_0_var(--border-subtle)]"
                >
                <div
                  [style.width.px]="resultTableWidth()"
                  class="flex text-left text-xs font-semibold"
                >
                  @for (col of active.columns; track $index) {
                    <div
                      [style.width.px]="getResultColumnWidth(col)"
                      [title]="col.name"
                      class="shrink-0 overflow-hidden text-ellipsis whitespace-nowrap border-r border-[var(--border-subtle)] px-3 py-1.5"
                    >
                      {{ col.name }}
                    </div>
                  }
                </div>
              </div>
              <cdk-virtual-scroll-viewport
                #resultViewport
                [itemSize]="28"
                [minBufferPx]="280"
                [maxBufferPx]="560"
                (scroll)="onResultScroll($event)"
                class="min-h-0 flex-1 overflow-auto"
              >
                <div
                  *cdkVirtualFor="let row of active.rows ?? []; let rowIdx = index; trackBy: trackResultRow"
                  [style.width.px]="resultTableWidth()"
                  [class.bg-[var(--bg-panel)]]="rowIdx % 2 === 0"
                  [class.bg-[var(--bg-row-alt)]]="rowIdx % 2 === 1"
                  class="flex h-[28px] items-center border-b border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-elevated)]/60"
                >
                  @for (cell of row; track $index; let colIdx = $index) {
                    <div
                      [style.width.px]="getResultColumnWidth(active.columns[colIdx])"
                      [title]="cell === null || cell === undefined ? 'NULL' : formatCell(cell)"
                      class="shrink-0 overflow-hidden text-ellipsis whitespace-nowrap border-r border-[var(--border-subtle)] px-3 py-1 font-mono"
                    >
                      @if (cell === null || cell === undefined) {
                        <span class="rounded bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px] italic text-[var(--text-muted)]">NULL</span>
                      } @else {
                        {{ formatCell(cell) }}
                      }
                    </div>
                  }
                </div>
              </cdk-virtual-scroll-viewport>
              }
            } @else {
              <div class="p-3 text-xs text-[var(--text-muted)]">
                Statement executed in {{ active.durationMs }} ms. Rows affected: <strong>{{ active.rowsAffected ?? 0 }}</strong>.
              </div>
            }
          }
        } @else {
          <div class="p-3 text-xs text-[var(--text-muted)]">
            Run a SQL statement or click Explain above to view results here.
          </div>
        }
        </div>
      </div>
    </div>
  `,
})
export class SqlTabComponent {
  private readonly api = inject(DbApiService);
  readonly auth = inject(AuthService);
  private readonly connectionStore = inject(ConnectionStoreService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  readonly schemaStore = inject(SchemaStoreService);
  readonly themeService = inject(ThemeService);
  readonly queryLibrary = inject(QueryLibraryService);
  readonly workspace = inject(WorkspaceService);

  private readonly editorRef = viewChild(SqlEditorComponent);
  private readonly splitContainerRef = viewChild<ElementRef<HTMLDivElement>>('splitContainer');
  private readonly resultHeaderRef = viewChild<ElementRef<HTMLDivElement>>('resultHeader');
  private readonly resultViewportRef = viewChild<CdkVirtualScrollViewport>('resultViewport');
  readonly resizingResults = signal(false);
  private dragStartY = 0;
  private dragStartHeight = 260;
  private activeResizePointerId: number | null = null;
  private activeResizeHandle: HTMLElement | null = null;

  readonly sql = input<string>('');
  readonly database = input<string | undefined>(undefined);
  readonly schemaName = input<string | undefined>(undefined);
  readonly sqlChange = output<string>();
  readonly databaseChange = output<string>();
  readonly schemaChange = output<string>();

  readonly running = signal(false);
  readonly error = signal<string | null>(null);
  readonly response = signal<ExecuteQueryResponse | null>(null);
  readonly explainResult = signal<ExplainResult | null>(null);
  readonly selectedResultIndex = signal(0);
  readonly resultViewMode = signal<'grid' | 'json'>('grid');
  readonly selectedDb = signal('');
  readonly selectedSchema = signal('');
  readonly libraryOpen = signal(false);
  readonly libraryTab = signal<'history' | 'snippets'>('history');
  readonly hasEditorSelection = signal(false);
  newSnippetName = '';
  private activeQueryId: string | null = null;

  readonly statementCount = computed(() => countSqlStatements(this.sql(), this.dialect()));

  readonly dialect = computed<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>(() => {
    const eng = this.auth.session()?.engine;
    if (eng === 'postgres') return 'postgres';
    if (eng === 'mariadb') return 'mariadb';
    if (eng === 'sqlite') return 'sqlite';
    return 'mysql';
  });

  readonly supportsSchemas = computed(() => !!this.auth.session()?.capabilities?.supportsSchemas);

  readonly schemas = computed(() =>
    (this.schemaStore.objectsByDb()[this.selectedDb()]?.schemas ?? []).filter((s) => !s.isSystem)
  );

  readonly editorSchema = computed(() =>
    this.schemaStore.getEditorSchema(this.selectedDb())
  );

  readonly activeResult = computed<StatementResult | null>(() => {
    const res = this.response();
    if (!res || res.results.length === 0) {
      return null;
    }
    return res.results[this.selectedResultIndex()] ?? res.results[0];
  });

  readonly resultTableWidth = computed(() =>
    (this.activeResult()?.columns ?? []).reduce((sum, col) => sum + this.getResultColumnWidth(col), 0)
  );

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.activeResizePointerId = null;
      this.activeResizeHandle = null;
      this.resizingResults.set(false);
    });

    effect(() => {
      const target = this.database() ?? this.schemaStore.activeDatabase() ?? '';
      if (target && !this.selectedDb()) {
        this.selectedDb.set(target);
        void this.schemaStore.loadObjects(target);
      }
    });

    effect(() => {
      const inputSchema = this.schemaName();
      if (inputSchema !== undefined) {
        this.selectedSchema.set(inputSchema);
        if (inputSchema !== '') {
          this.autoSelectedSchemaForDb = untracked(() => this.selectedDb()) || null;
        }
      }
    });

    effect(() => {
      if (!this.supportsSchemas()) {
        return;
      }
      const db = this.selectedDb();
      const list = this.schemas();
      if (!db || list.length === 0 || this.autoSelectedSchemaForDb === db) {
        return;
      }
      this.autoSelectedSchemaForDb = db;
      if (!untracked(() => this.selectedSchema())) {
        const preferred = list.find((s) => s.name === 'public')?.name ?? list[0].name;
        this.selectedSchema.set(preferred);
      }
    });

    effect(() => {
      this.workspace.sqlResultHeight();
      this.selectedResultIndex();
      this.response();
      this.resultViewMode();
      queueMicrotask(() => {
        this.resultViewportRef()?.checkViewportSize();
      });
    });

    effect(() => {
      this.selectedResultIndex();
      this.response();
      queueMicrotask(() => {
        const vp = this.resultViewportRef();
        if (vp) {
          vp.scrollToOffset(0);
        }
        const headerEl = this.resultHeaderRef()?.nativeElement;
        if (headerEl) {
          headerEl.scrollLeft = 0;
        }
      });
    });
  }

  trackResultRow(index: number): number {
    return index;
  }

  onResultScroll(event: Event): void {
    const headerEl = this.resultHeaderRef()?.nativeElement;
    const scroller = event.target as HTMLElement | null;
    if (headerEl && scroller) {
      headerEl.scrollLeft = scroller.scrollLeft;
    }
  }

  private clampResultHeight(height: number): number {
    const containerHeight = this.splitContainerRef()?.nativeElement.clientHeight ?? 0;
    const dynamicMax =
      containerHeight > 0 ? Math.min(640, Math.max(200, containerHeight - 120)) : 640;
    return Math.min(dynamicMax, Math.max(120, Math.round(height)));
  }

  startResultResize(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement | null;
    if (!handle) {
      return;
    }
    this.dragStartY = event.clientY;
    this.dragStartHeight = this.workspace.sqlResultHeight();
    this.activeResizePointerId = event.pointerId;
    this.activeResizeHandle = handle;
    handle.setPointerCapture?.(event.pointerId);
    this.resizingResults.set(true);
  }

  onResultResizeMove(event: PointerEvent): void {
    if (this.activeResizePointerId !== event.pointerId) {
      return;
    }
    const nextHeight = this.clampResultHeight(
      this.dragStartHeight + (this.dragStartY - event.clientY)
    );
    this.workspace.setSqlResultHeight(nextHeight);
  }

  stopResultResize(event: PointerEvent): void {
    if (this.activeResizePointerId !== event.pointerId) {
      return;
    }
    if (this.activeResizeHandle?.hasPointerCapture?.(event.pointerId)) {
      this.activeResizeHandle.releasePointerCapture(event.pointerId);
    }
    this.activeResizePointerId = null;
    this.activeResizeHandle = null;
    this.resizingResults.set(false);
  }

  onResultLostCapture(): void {
    this.activeResizePointerId = null;
    this.activeResizeHandle = null;
    this.resizingResults.set(false);
  }

  onResultSplitterKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.workspace.setSqlResultHeight(
        this.clampResultHeight(this.workspace.sqlResultHeight() + 24)
      );
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.workspace.setSqlResultHeight(
        this.clampResultHeight(this.workspace.sqlResultHeight() - 24)
      );
    }
  }

  onDbChange(db: string): void {
    this.autoSelectedSchemaForDb = null;
    this.selectedDb.set(db);
    this.selectedSchema.set('');
    this.databaseChange.emit(db);
    this.schemaChange.emit('');
    if (db) {
      void this.schemaStore.loadObjects(db);
    }
  }

  onSchemaChange(schema: string): void {
    this.autoSelectedSchemaForDb = this.selectedDb() || null;
    this.selectedSchema.set(schema);
    this.schemaChange.emit(schema);
  }

  private autoSelectedSchemaForDb: string | null = null;

  runCurrent(): void {
    const text = this.editorRef()?.getExecutableSql() ?? this.sql();
    void this.run(text);
  }

  explainCurrent(): void {
    const text = this.editorRef()?.getExecutableSql() ?? this.sql();
    void this.explain(text);
  }

  isConnectionError(msg: string): boolean {
    return isConnectionDroppedMessage(msg);
  }

  async reconnect(): Promise<void> {
    if (typeof this.auth.reconnect !== 'function') {
      return;
    }
    const sess = this.auth.session();
    let fallbackReq = undefined;
    if (sess?.connectionId && this.connectionStore) {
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
    const res = await this.auth.reconnect(fallbackReq);
    if (res === 'reconnected') {
      this.error.set(null);
    } else if (res === 'needs_credentials') {
      this.connectionStore?.requestOpenManager(sess?.connectionId);
    }
  }

  async run(sqlText: string): Promise<void> {
    if (!sqlText.trim() || this.running()) {
      return;
    }

    const queryId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `q-${Date.now()}`;
    this.activeQueryId = queryId;

    this.running.set(true);
    this.error.set(null);
    this.explainResult.set(null);
    this.selectedResultIndex.set(0);

    try {
      const res = await this.api.executeQuery({
        queryId,
        database: this.selectedDb() || undefined,
        schema: this.selectedSchema() || undefined,
        sql: sqlText,
      });
      this.response.set(res);
      const firstErr = res.results.find((r) => r.error)?.error;
      this.queryLibrary.recordHistory({
        database: this.selectedDb() || undefined,
        sql: sqlText,
        durationMs: res.totalDurationMs,
        success: !firstErr,
        error: firstErr,
      });
    } catch (err: unknown) {
      const msg = extractApiError(err, 'Query execution failed');
      this.error.set(msg);
      if (isConnectionDroppedError(err)) {
        this.auth.markConnectionLost?.(msg);
      }
      this.queryLibrary.recordHistory({
        database: this.selectedDb() || undefined,
        sql: sqlText,
        durationMs: 0,
        success: false,
        error: msg,
      });
    } finally {
      this.running.set(false);
      this.activeQueryId = null;
    }
  }

  async explain(sqlText: string): Promise<void> {
    if (!sqlText.trim() || this.running()) {
      return;
    }
    this.running.set(true);
    this.error.set(null);
    this.response.set(null);
    try {
      const sch = this.selectedSchema() || undefined;
      const exp = sch
        ? await this.api.explainQuery(this.selectedDb(), sqlText, sch)
        : await this.api.explainQuery(this.selectedDb(), sqlText);
      this.explainResult.set(exp);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'EXPLAIN failed'));
    } finally {
      this.running.set(false);
    }
  }

  async cancel(): Promise<void> {
    if (!this.activeQueryId) {
      return;
    }
    try {
      await this.api.cancelQuery(this.activeQueryId);
    } catch {
      // Query may have already completed.
    }
  }

  loadFromLibrary(sqlText: string, db?: string): void {
    this.sqlChange.emit(sqlText);
    if (db) {
      this.onDbChange(db);
    }
  }

  saveCurrentSnippet(): void {
    if (!this.newSnippetName.trim() || !this.sql().trim()) {
      return;
    }
    this.queryLibrary.saveSnippet(
      this.newSnippetName,
      this.sql(),
      this.selectedDb() || undefined
    );
    this.newSnippetName = '';
  }

  getResultColumnWidth(col: ResultColumn | undefined): number {
    if (!col) {
      return 180;
    }
    const t = (col.type || '').toLowerCase();
    let baseWidth = 168;
    if (t.startsWith('tinyint(1)') || t === 'bool' || t === 'boolean') {
      baseWidth = 96;
    } else if (/^(tinyint|smallint|mediumint|int|bigint|year|float|double|decimal|numeric)/.test(t)) {
      baseWidth = 116;
    } else if (t === 'date') {
      baseWidth = 120;
    } else if (t === 'time') {
      baseWidth = 112;
    } else if (/^(datetime|timestamp)/.test(t)) {
      baseWidth = 172;
    } else if (/text|json|blob/.test(t)) {
      baseWidth = 220;
    } else if (/^(varchar|char|enum|set)/.test(t)) {
      baseWidth = 180;
    }
    const headerMin = col.name.length * 8 + 40;
    return Math.min(240, Math.max(96, baseWidth, headerMin));
  }

  formatCell(val: unknown): string {
    if (typeof val === 'string') {
      return val;
    }
    if (typeof val === 'number' || typeof val === 'boolean') {
      return String(val);
    }
    return JSON.stringify(val);
  }
}
