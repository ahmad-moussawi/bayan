import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExecuteQueryResponse, StatementResult } from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { SqlEditorComponent } from './sql-editor.component';

@Component({
  selector: 'app-sql-tab',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SqlEditorComponent, CdkScrollable, FormsModule],
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-3">
      <!-- Toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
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

          <button
            type="button"
            (click)="run(sql())"
            [disabled]="running()"
            class="rounded bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
          >
            {{ running() ? 'Running...' : 'Run Query' }}
          </button>

          @if (running()) {
            <button
              type="button"
              (click)="cancel()"
              class="rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-700"
            >
              Cancel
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
          <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--text-muted)]">
            {{ dialect() }}
          </span>
        </div>
      </div>

      <!-- SQL Editor -->
      <div class="min-h-40 flex-1">
        <app-sql-editor
          [value]="sql()"
          [dark]="themeService.isDark()"
          [dialect]="dialect()"
          [schema]="editorSchema()"
          (valueChange)="sqlChange.emit($event)"
          (runQuery)="run($event)"
        />
      </div>

      <!-- Results Area -->
      <div class="flex h-64 shrink-0 flex-col overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
        @if (error(); as err) {
          <div class="p-3 text-xs text-red-600 dark:text-red-400">{{ err }}</div>
        } @else if (response(); as res) {
          <!-- Statement Tabs -->
          <div class="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs">
            @for (stmtRes of res.results; track stmtRes.index) {
              <button
                type="button"
                (click)="selectedResultIndex.set(stmtRes.index)"
                [class.bg-[var(--bg-panel)]]="selectedResultIndex() === stmtRes.index"
                [class.font-semibold]="selectedResultIndex() === stmtRes.index"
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

          @if (activeResult(); as active) {
            @if (active.error) {
              <div class="p-3 font-mono text-xs text-red-600 dark:text-red-400">
                {{ active.error }}
              </div>
            } @else if (active.columns && active.columns.length > 0) {
              @if (active.truncated) {
                <div class="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  Results truncated to {{ active.rows?.length ?? 0 }} rows. Add a LIMIT clause to narrow results.
                </div>
              }
              <div cdkScrollable class="min-h-0 flex-1 overflow-auto">
                <table class="w-full border-collapse text-left text-xs">
                  <thead class="sticky top-0 bg-[var(--bg-panel)] shadow-[0_1px_0_var(--border-subtle)]">
                    <tr>
                      @for (col of active.columns; track $index) {
                        <th class="border-r border-[var(--border-subtle)] px-3 py-1.5 font-semibold whitespace-nowrap">
                          {{ col.name }}
                        </th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (row of active.rows ?? []; track $index) {
                      <tr class="hover:bg-[var(--bg-elevated)]/60">
                        @for (cell of row; track $index) {
                          <td class="max-w-72 truncate border-r border-[var(--border-subtle)] px-3 py-1 font-mono">
                            @if (cell === null || cell === undefined) {
                              <span class="rounded bg-[var(--bg-elevated)] px-1 py-0.5 text-[10px] italic text-[var(--text-muted)]">NULL</span>
                            } @else {
                              {{ formatCell(cell) }}
                            }
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <div class="p-3 text-xs text-[var(--text-muted)]">
                Statement executed in {{ active.durationMs }} ms. Rows affected: <strong>{{ active.rowsAffected ?? 0 }}</strong>.
              </div>
            }
          }
        } @else {
          <div class="p-3 text-xs text-[var(--text-muted)]">
            Run a SQL statement above to view results here.
          </div>
        }
      </div>
    </div>
  `,
})
export class SqlTabComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  readonly schemaStore = inject(SchemaStoreService);
  readonly themeService = inject(ThemeService);

  readonly sql = input<string>('');
  readonly database = input<string | undefined>(undefined);
  readonly sqlChange = output<string>();
  readonly databaseChange = output<string>();

  readonly running = signal(false);
  readonly error = signal<string | null>(null);
  readonly response = signal<ExecuteQueryResponse | null>(null);
  readonly selectedResultIndex = signal(0);
  readonly selectedDb = signal('');
  private activeQueryId: string | null = null;

  readonly dialect = computed<'mysql' | 'mariadb'>(() =>
    this.auth.session()?.engine === 'mariadb' ? 'mariadb' : 'mysql'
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

  constructor() {
    effect(() => {
      const target = this.database() ?? this.schemaStore.activeDatabase() ?? '';
      if (target && !this.selectedDb()) {
        this.selectedDb.set(target);
        void this.schemaStore.loadObjects(target);
      }
    });
  }

  onDbChange(db: string): void {
    this.selectedDb.set(db);
    this.databaseChange.emit(db);
    if (db) {
      void this.schemaStore.loadObjects(db);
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
    this.selectedResultIndex.set(0);

    try {
      const res = await this.api.executeQuery({
        queryId,
        database: this.selectedDb() || undefined,
        sql: sqlText,
      });
      this.response.set(res);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Query execution failed'));
    } finally {
      this.running.set(false);
      this.activeQueryId = null;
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
