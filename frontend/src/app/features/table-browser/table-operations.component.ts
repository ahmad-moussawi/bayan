import { Clipboard } from '@angular/cdk/clipboard';
import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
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
  selector: 'app-table-operations',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkScrollable, FormsModule],
  template: `
    <div cdkScrollable class="h-full space-y-5 overflow-y-auto p-4 text-xs">
      @if (error(); as err) {
        <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }

      <!-- SHOW CREATE TABLE -->
      <section class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {{ capabilities()?.ddlViewLabel || 'SHOW CREATE TABLE' }}
          </h3>
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="loadCreateDDL()"
              [disabled]="loadingDDL()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              Refresh
            </button>
            <button
              type="button"
              (click)="copyDDL()"
              [disabled]="!createDDL()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              {{ copied() ? 'Copied' : 'Copy' }}
            </button>
            <button
              type="button"
              (click)="openDDLInSqlTab()"
              [disabled]="!createDDL()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              Open in SQL Tab
            </button>
          </div>
        </div>
        <pre class="max-h-64 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 font-mono text-[11px]">{{ loadingDDL() ? 'Loading...' : (createDDL() || '-') }}</pre>
      </section>

      <!-- Maintenance -->
      <section class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3">
        <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Table Maintenance
        </h3>
        <div class="flex flex-wrap gap-2">
          @for (act of maintenanceActions(); track act.id) {
            @if (act.readOnly || !isReadOnly()) {
              <button
                type="button"
                (click)="runMaintenance(act.id)"
                [disabled]="busy()"
                [title]="act.description || act.label"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium hover:opacity-85 disabled:opacity-40"
              >
                {{ act.label }}
              </button>
            }
          }
        </div>

        @if (maintenanceResult(); as res) {
          <div class="space-y-2">
            <div class="font-mono text-[11px] text-[var(--text-muted)]">{{ res.sql }}</div>
            @if (res.columns && res.columns.length > 0) {
              <div class="overflow-x-auto rounded border border-[var(--border-subtle)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      @for (col of res.columns; track $index) {
                        <th class="px-2.5 py-1.5">{{ col.name }}</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (row of res.rows ?? []; track $index) {
                      <tr>
                        @for (cell of row; track $index) {
                          <td class="px-2.5 py-1.5 font-mono">{{ cell }}</td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        }
      </section>

      @if (!isReadOnly()) {
        <!-- Rename Table -->
        <section class="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-4 space-y-3">
          <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Rename Table
          </h3>
          <div class="flex flex-wrap items-center gap-2">
            <input
              [(ngModel)]="renameNewName"
              name="renameNewName"
              type="text"
              placeholder="new_table_name"
              class="w-60 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
            <button
              type="button"
              (click)="rename(true)"
              [disabled]="!renameNewName.trim() || busy()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium disabled:opacity-40"
            >
              Preview SQL
            </button>
            <button
              type="button"
              (click)="rename(false)"
              [disabled]="!renameNewName.trim() || busy()"
              class="rounded bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:text-slate-950"
            >
              Rename
            </button>
          </div>
          @if (renamePreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }
        </section>

        <!-- Danger Zone -->
        <section class="rounded-lg border border-red-500/30 bg-red-500/5 p-4 space-y-3">
          <h3 class="text-[11px] font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
            Danger Zone
          </h3>
          <div class="flex flex-wrap gap-3">
            @if (capabilities()?.tableOps?.supportsTruncate !== false) {
              <button
                type="button"
                (click)="openConfirmOp('truncate')"
                class="rounded border border-red-500/40 bg-[var(--bg-panel)] px-3 py-1.5 font-semibold text-red-600 hover:bg-red-500/10 dark:text-red-400"
              >
                Truncate Table
              </button>
            }
            <button
              type="button"
              (click)="openConfirmOp('drop')"
              class="rounded bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              Drop Table
            </button>
          </div>
        </section>
      }

      <!-- Truncate / Drop Confirmation Dialog -->
      <dialog
        #opDialog
        aria-labelledby="op-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="op-dialog-title" class="text-sm font-semibold text-red-600 dark:text-red-400">
            {{ confirmAction() === 'drop' ? 'Drop' : 'Truncate' }} Table <span class="font-mono">{{ table() }}</span>?
          </h1>
          <p class="text-[var(--text-muted)]">
            @if (confirmAction() === 'drop') {
              This permanently deletes the table and all its data. Type <code class="font-mono">{{ table() }}</code> to confirm.
            } @else {
              This removes all rows from <code class="font-mono">{{ database() }}.{{ schemaName() ? schemaName() + '.' : '' }}{{ table() }}</code>.
            }
          </p>
          @if (confirmAction() === 'truncate' && capabilities()?.tableOps?.truncateNote; as note) {
            <div
              data-testid="truncate-emulation-note"
              class="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200"
            >
              {{ note }}
            </div>
          }

          @if (capabilities()?.tableOps?.cascade || (confirmAction() === 'truncate' && capabilities()?.tableOps?.restartIdentity)) {
            <div class="flex flex-wrap gap-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40 p-2.5">
              @if (capabilities()?.tableOps?.cascade) {
                <label class="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    name="confirmCascade"
                    [ngModel]="confirmCascade()"
                    (ngModelChange)="onConfirmOptionChange('cascade', !!$event)"
                  />
                  <span>CASCADE</span>
                </label>
              }
              @if (confirmAction() === 'truncate' && capabilities()?.tableOps?.restartIdentity) {
                <label class="flex cursor-pointer items-center gap-2 select-none">
                  <input
                    type="checkbox"
                    name="confirmRestartIdentity"
                    [ngModel]="confirmRestartIdentity()"
                    (ngModelChange)="onConfirmOptionChange('restartIdentity', !!$event)"
                  />
                  <span>RESTART IDENTITY</span>
                </label>
              }
            </div>
          }

          @if (confirmPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          @if (confirmAction() === 'drop') {
            <input
              [(ngModel)]="confirmTableInput"
              name="confirmTableInput"
              type="text"
              [placeholder]="table()"
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          }

          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeConfirmOp()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="executeConfirmOp()"
              [disabled]="busy() || (confirmAction() === 'drop' && confirmTableInput !== table())"
              class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              {{ confirmAction() === 'drop' ? 'Drop Table' : 'Truncate Table' }}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  `,
})
export class TableOperationsComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly clipboard = inject(Clipboard);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);

  readonly database = input.required<string>();
  readonly schemaName = input<string>('');
  readonly table = input.required<string>();

  private readonly opDialogRef = viewChild<ElementRef<HTMLDialogElement>>('opDialog');

  readonly capabilities = computed(() => this.auth.session()?.capabilities);
  readonly maintenanceActions = computed(
    () => this.capabilities()?.maintenanceActions ?? []
  );
  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly createDDL = signal('');
  readonly loadingDDL = signal(false);
  readonly copied = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly maintenanceResult = signal<DDLResult | null>(null);

  renameNewName = '';
  readonly renamePreviewSQL = signal<string | null>(null);

  readonly confirmAction = signal<'truncate' | 'drop'>('truncate');
  readonly confirmCascade = signal(false);
  readonly confirmRestartIdentity = signal(false);
  readonly confirmPreviewSQL = signal<string | null>(null);
  confirmTableInput = '';

  constructor() {
    effect(() => {
      this.database();
      this.schemaName();
      const tbl = this.table();
      this.renameNewName = tbl;
      this.renamePreviewSQL.set(null);
      this.maintenanceResult.set(null);
      void this.loadCreateDDL();
    });
  }

  async loadCreateDDL(): Promise<void> {
    this.loadingDDL.set(true);
    this.error.set(null);
    this.copied.set(false);
    try {
      const sch = this.schemaName() || undefined;
      const ddl = sch
        ? await this.api.showCreateTable(this.database(), this.table(), sch)
        : await this.api.showCreateTable(this.database(), this.table());
      this.createDDL.set(ddl);
    } catch (err: unknown) {
      this.error.set(
        extractApiError(err, `Failed to fetch ${this.capabilities()?.ddlViewLabel || 'SHOW CREATE TABLE'}`)
      );
    } finally {
      this.loadingDDL.set(false);
    }
  }

  copyDDL(): void {
    this.clipboard.copy(this.createDDL());
    this.copied.set(true);
  }

  openDDLInSqlTab(): void {
    this.workspace.addSqlTab(this.database(), this.createDDL(), this.schemaName() || undefined);
  }

  async runMaintenance(action: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const res = await this.api.tableOperation(this.database(), this.table(), {
        schema: this.schemaName() || undefined,
        action,
      });
      this.maintenanceResult.set(res);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, `Failed to ${action} table`));
    } finally {
      this.busy.set(false);
    }
  }

  async rename(preview: boolean): Promise<void> {
    const nextName = this.renameNewName.trim();
    if (!nextName) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const sch = this.schemaName() || undefined;
      const res = await this.api.tableOperation(this.database(), this.table(), {
        schema: sch,
        action: 'rename',
        newName: nextName,
        preview,
      });
      if (preview) {
        this.renamePreviewSQL.set(res.sql);
      } else {
        const db = this.database();
        const oldName = this.table();
        await this.schemaStore.refreshDatabase(db);
        this.workspace.renameTableTab(db, oldName, nextName, sch);
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to rename table'));
    } finally {
      this.busy.set(false);
    }
  }

  async openConfirmOp(action: 'truncate' | 'drop'): Promise<void> {
    this.confirmAction.set(action);
    this.confirmTableInput = '';
    this.confirmCascade.set(false);
    this.confirmRestartIdentity.set(false);
    this.confirmPreviewSQL.set(null);
    await this.loadConfirmPreview();
    this.opDialogRef()?.nativeElement.showModal();
  }

  onConfirmOptionChange(option: 'cascade' | 'restartIdentity', checked: boolean): void {
    if (option === 'cascade') {
      this.confirmCascade.set(checked);
    } else {
      this.confirmRestartIdentity.set(checked);
    }
    void this.loadConfirmPreview();
  }

  private async loadConfirmPreview(): Promise<void> {
    const action = this.confirmAction();
    try {
      const res = await this.api.tableOperation(this.database(), this.table(), {
        schema: this.schemaName() || undefined,
        action,
        cascade: this.confirmCascade() || undefined,
        restartIdentity: action === 'truncate' && this.confirmRestartIdentity() ? true : undefined,
        preview: true,
      });
      this.confirmPreviewSQL.set(res.sql);
    } catch {
      const target = this.schemaName()
        ? `${this.schemaName()}.${this.table()}`
        : `${this.database()}.${this.table()}`;
      this.confirmPreviewSQL.set(`${action.toUpperCase()} TABLE ${target}`);
    }
  }

  closeConfirmOp(): void {
    this.opDialogRef()?.nativeElement.close();
  }

  async executeConfirmOp(): Promise<void> {
    const action = this.confirmAction();
    const sch = this.schemaName() || undefined;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.tableOperation(this.database(), this.table(), {
        schema: sch,
        action,
        cascade: this.confirmCascade() || undefined,
        restartIdentity: action === 'truncate' && this.confirmRestartIdentity() ? true : undefined,
        preview: false,
      });
      this.closeConfirmOp();
      const db = this.database();
      const tbl = this.table();
      await this.schemaStore.refreshDatabase(db);
      if (action === 'drop') {
        this.workspace.closeTableTab(db, tbl, sch);
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, `Failed to ${action} table`));
    } finally {
      this.busy.set(false);
    }
  }
}
