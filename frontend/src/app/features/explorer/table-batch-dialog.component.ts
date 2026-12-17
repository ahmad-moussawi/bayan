import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DDLResult } from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

@Component({
  selector: 'app-table-batch-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule],
  template: `
    <dialog
      #batchDialog
      aria-labelledby="table-batch-title"
      class="m-auto w-full max-w-2xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-xs text-[var(--text-primary)] shadow-xl"
    >
      <div class="space-y-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h1 id="table-batch-title" class="text-sm font-semibold">
              {{ titleText() }}
            </h1>
            <p class="mt-0.5 text-[var(--text-muted)]">
              Database <span class="font-mono font-medium text-[var(--text-primary)]">{{ database() }}</span>
              · {{ tables().length }} {{ tables().length === 1 ? 'table' : 'tables' }} selected
            </p>
          </div>
        </div>

        <div class="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2">
          @for (tbl of tables(); track tbl) {
            <span class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[11px]">
              {{ tbl }}
            </span>
          }
        </div>

        @if (isDestructive()) {
          <div class="rounded-md border border-red-500/35 bg-red-500/10 p-2.5 text-[11px] text-red-700 dark:text-red-300">
            @if (action() === 'drop') {
              <strong>Destructive action:</strong> Selected tables and all of their rows, indexes, and triggers will be permanently deleted.
            } @else {
              <strong>Destructive action:</strong> All rows inside the selected tables will be permanently removed.
              @if (tableOps()?.truncateNote; as note) {
                <div class="mt-1 text-[var(--text-primary)]/90">{{ note }}</div>
              }
            }
          </div>

          <div class="flex flex-wrap gap-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-3">
            @if (tableOps()?.ignoreForeignKeys) {
              <label class="flex items-center gap-2">
                <input
                  [ngModel]="ignoreForeignKeys()"
                  (ngModelChange)="onOptionChange('ignoreForeignKeys', $event)"
                  name="batchIgnoreFk"
                  type="checkbox"
                />
                <span>Ignore foreign key checks</span>
              </label>
            }
            @if (action() === 'drop' && tableOps()?.ifExists) {
              <label class="flex items-center gap-2">
                <input
                  [ngModel]="ifExists()"
                  (ngModelChange)="onOptionChange('ifExists', $event)"
                  name="batchIfExists"
                  type="checkbox"
                />
                <span>Use IF EXISTS</span>
              </label>
            }
            @if (tableOps()?.cascade) {
              <label class="flex items-center gap-2">
                <input
                  [ngModel]="cascade()"
                  (ngModelChange)="onOptionChange('cascade', $event)"
                  name="batchCascade"
                  type="checkbox"
                />
                <span>CASCADE dependent objects</span>
              </label>
            }
            @if (action() === 'truncate' && tableOps()?.restartIdentity) {
              <label class="flex items-center gap-2">
                <input
                  [ngModel]="restartIdentity()"
                  (ngModelChange)="onOptionChange('restartIdentity', $event)"
                  name="batchRestartId"
                  type="checkbox"
                />
                <span>RESTART IDENTITY</span>
              </label>
            }
          </div>
        } @else if (maintenanceDescription(); as desc) {
          <p class="text-[11px] text-[var(--text-muted)]">{{ desc }}</p>
        }

        @if (previewSQL(); as sql) {
          <div>
            <div class="mb-1 text-[11px] font-medium text-[var(--text-muted)]">SQL Preview</div>
            <pre class="max-h-40 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          </div>
        }

        @if (error(); as err) {
          <div class="rounded-md border border-red-500/35 bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
            {{ err }}
          </div>
        }

        @if (result(); as res) {
          @if (res.executed && res.columns && res.columns.length > 0) {
            <div class="max-h-48 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)]">
              <table class="w-full border-collapse text-left text-[11px]">
                <thead class="sticky top-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <tr>
                    @for (col of res.columns; track $index) {
                      <th class="px-2.5 py-1.5 font-semibold">{{ col.name }}</th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-[var(--border-subtle)]">
                  @for (row of res.rows ?? []; track $index) {
                    <tr>
                      @for (cell of row; track $index) {
                        <td class="px-2.5 py-1 font-mono">{{ cell }}</td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }

        <div class="flex justify-end gap-2 pt-1">
          <button
            type="button"
            (click)="close()"
            [disabled]="running()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-1.5 font-medium hover:opacity-85 disabled:opacity-40"
          >
            {{ hasMaintenanceResult() ? 'Close' : 'Cancel' }}
          </button>
          @if (!hasMaintenanceResult()) {
            <button
              type="button"
              (click)="execute()"
              [disabled]="running() || tables().length === 0"
              [class.bg-red-600]="isDestructive()"
              [class.hover:bg-red-700]="isDestructive()"
              [class.text-white]="isDestructive()"
              [class.bg-[var(--accent)]]="!isDestructive()"
              [class.text-white]="!isDestructive()"
              [class.dark:text-slate-950]="!isDestructive()"
              class="rounded-md px-4 py-1.5 font-semibold hover:opacity-90 disabled:opacity-40"
            >
              {{ running() ? 'Running...' : executeButtonLabel() }}
            </button>
          }
        </div>
      </div>
    </dialog>
  `,
})
export class TableBatchDialogComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('batchDialog');

  readonly completed = output<{ database: string; action: string; tables: string[] }>();

  readonly database = signal('');
  readonly schema = signal<string | undefined>(undefined);
  readonly tables = signal<string[]>([]);
  readonly action = signal<string>('truncate');
  readonly ignoreForeignKeys = signal(false);
  readonly ifExists = signal(true);
  readonly cascade = signal(false);
  readonly restartIdentity = signal(false);

  readonly running = signal(false);
  readonly previewSQL = signal<string | null>(null);
  readonly result = signal<DDLResult | null>(null);
  readonly error = signal<string | null>(null);

  readonly capabilities = computed(() => this.auth.session()?.capabilities);
  readonly tableOps = computed(() => this.capabilities()?.tableOps);
  readonly isDestructive = computed(
    () => this.action() === 'truncate' || this.action() === 'drop'
  );
  readonly maintenanceDescription = computed(() => {
    const id = this.action();
    return (
      this.capabilities()?.maintenanceActions?.find((m) => m.id === id)?.description ??
      null
    );
  });
  readonly hasMaintenanceResult = computed(() => {
    const r = this.result();
    return !!r?.executed && !!r.columns && r.columns.length > 0;
  });

  readonly titleText = computed(() => {
    const act = this.action();
    const count = this.tables().length;
    const noun = count === 1 ? 'Table' : `${count} Tables`;
    if (act === 'truncate') {
      return `Truncate ${noun}`;
    }
    if (act === 'drop') {
      return `Drop ${noun}`;
    }
    const label =
      this.capabilities()?.maintenanceActions?.find((m) => m.id === act)?.label ?? act;
    return count === 1 ? label : `${label} (${count} Tables)`;
  });

  readonly executeButtonLabel = computed(() => {
    const act = this.action();
    if (act === 'drop') {
      return this.tables().length === 1 ? 'Drop Table' : `Drop ${this.tables().length} Tables`;
    }
    if (act === 'truncate') {
      return this.tables().length === 1
        ? 'Truncate Table'
        : `Truncate ${this.tables().length} Tables`;
    }
    return 'Execute';
  });

  open(database: string, tables: string[], action: string, schema?: string): void {
    this.database.set(database);
    this.schema.set(schema);
    this.tables.set([...tables]);
    this.action.set(action);
    this.ignoreForeignKeys.set(false);
    this.ifExists.set(true);
    this.cascade.set(false);
    this.restartIdentity.set(false);
    this.previewSQL.set(null);
    this.result.set(null);
    this.error.set(null);
    this.dialogRef()?.nativeElement.showModal?.();
    void this.loadPreview();
  }

  close(): void {
    this.dialogRef()?.nativeElement.close?.();
  }

  onOptionChange(
    option: 'ignoreForeignKeys' | 'ifExists' | 'cascade' | 'restartIdentity',
    checked: boolean
  ): void {
    switch (option) {
      case 'ignoreForeignKeys':
        this.ignoreForeignKeys.set(checked);
        break;
      case 'ifExists':
        this.ifExists.set(checked);
        break;
      case 'cascade':
        this.cascade.set(checked);
        break;
      case 'restartIdentity':
        this.restartIdentity.set(checked);
        break;
    }
    void this.loadPreview();
  }

  async loadPreview(): Promise<void> {
    const dbName = this.database();
    const tbls = this.tables();
    if (!dbName || tbls.length === 0) {
      return;
    }
    try {
      const req = {
        ...(this.schema() ? { schema: this.schema() } : {}),
        tables: tbls,
        action: this.action(),
        ignoreForeignKeys: this.ignoreForeignKeys(),
        cascade: this.cascade(),
        restartIdentity: this.restartIdentity(),
        ifExists: this.ifExists(),
        preview: true,
      };
      const res = await this.api.batchTableOperation(dbName, req);
      this.previewSQL.set(res.sql);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to preview SQL'));
    }
  }

  async execute(): Promise<void> {
    const dbName = this.database();
    const tbls = this.tables();
    if (!dbName || tbls.length === 0 || this.running()) {
      return;
    }

    this.running.set(true);
    this.error.set(null);
    try {
      const req = {
        ...(this.schema() ? { schema: this.schema() } : {}),
        tables: tbls,
        action: this.action(),
        ignoreForeignKeys: this.ignoreForeignKeys(),
        cascade: this.cascade(),
        restartIdentity: this.restartIdentity(),
        ifExists: this.ifExists(),
        preview: false,
      };
      const res = await this.api.batchTableOperation(dbName, req);
      this.result.set(res);
      if (res.sql) {
        this.previewSQL.set(res.sql);
      }

      if (this.action() === 'drop') {
        const sch = this.schema();
        for (const tbl of tbls) {
          this.workspace.closeTableTab(dbName, tbl, sch);
        }
      }
      await this.schemaStore.refreshDatabase(dbName);
      this.completed.emit({
        database: dbName,
        action: this.action(),
        tables: [...tbls],
      });

      if (!res.columns || res.columns.length === 0) {
        this.close();
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Operation failed'));
    } finally {
      this.running.set(false);
    }
  }
}
