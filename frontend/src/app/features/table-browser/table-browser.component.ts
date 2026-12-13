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
import {
  AlterTableRequest,
  ColumnInfo,
  ResultColumn,
  RowFilter,
  RowPage,
  TableSchema,
} from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { TableOperationsComponent } from './table-operations.component';

interface InspectedCell {
  rowIndex: number;
  column: ResultColumn;
  rowKey: Record<string, unknown>;
  rawValue: unknown;
  displayText: string;
  isNull: boolean;
}

interface InsertFieldState {
  column: ColumnInfo;
  isNull: boolean;
  value: string;
}

@Component({
  selector: 'app-table-browser',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkScrollable, FormsModule, TableOperationsComponent],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <!-- Top Action Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
        <div class="flex items-center gap-3">
          <div class="font-mono text-xs font-semibold">
            <span class="text-[var(--text-muted)]">{{ database() }}.</span><span>{{ table() }}</span>
          </div>

          <div class="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
            <button
              type="button"
              (click)="subView.set('data')"
              [class.bg-[var(--bg-panel)]]="subView() === 'data'"
              [class.font-semibold]="subView() === 'data'"
              class="rounded px-2.5 py-1 transition-colors"
            >
              Data
            </button>
            <button
              type="button"
              (click)="subView.set('structure')"
              [class.bg-[var(--bg-panel)]]="subView() === 'structure'"
              [class.font-semibold]="subView() === 'structure'"
              class="rounded px-2.5 py-1 transition-colors"
            >
              Structure
            </button>
            <button
              type="button"
              (click)="subView.set('operations')"
              [class.bg-[var(--bg-panel)]]="subView() === 'operations'"
              [class.font-semibold]="subView() === 'operations'"
              class="rounded px-2.5 py-1 transition-colors"
            >
              Operations
            </button>
          </div>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            (click)="refresh()"
            [disabled]="loading()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85 disabled:opacity-50"
          >
            Refresh
          </button>

          @if (subView() === 'data' && !isReadOnly()) {
            <button
              type="button"
              (click)="openInsertDialog()"
              class="rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              + Insert Row
            </button>

            @if (selectedCount() > 0) {
              <button
                type="button"
                (click)="openDeleteDialog()"
                class="rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
              >
                Delete ({{ selectedCount() }})
              </button>
            }
          }
        </div>
      </div>

      @if (error(); as err) {
        <div class="border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }

      @if (subView() === 'data') {
        <!-- Filter Bar -->
        <form
          (ngSubmit)="applyFilter()"
          class="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 py-2 text-xs"
        >
          <select
            [(ngModel)]="filterCol"
            name="filterCol"
            aria-label="Filter column"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
          >
            <option value="">Column...</option>
            @for (col of schema()?.columns ?? []; track col.name) {
              <option [value]="col.name">{{ col.name }}</option>
            }
          </select>

          <select
            [(ngModel)]="filterOp"
            name="filterOp"
            aria-label="Filter operator"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
          >
            <option value="=">=</option>
            <option value="!=">!=</option>
            <option value="LIKE">LIKE</option>
            <option value=">">&gt;</option>
            <option value=">=">&gt;=</option>
            <option value="<">&lt;</option>
            <option value="<=">&lt;=</option>
            <option value="IS NULL">IS NULL</option>
            <option value="IS NOT NULL">IS NOT NULL</option>
          </select>

          @if (filterOp !== 'IS NULL' && filterOp !== 'IS NOT NULL') {
            <input
              [(ngModel)]="filterVal"
              name="filterVal"
              type="text"
              placeholder="Value..."
              aria-label="Filter value"
              class="min-w-40 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1"
            />
          }

          <button
            type="submit"
            [disabled]="!filterCol"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium hover:opacity-85 disabled:opacity-40"
          >
            Filter
          </button>

          @if (activeFilters().length > 0) {
            <button
              type="button"
              (click)="clearFilter()"
              class="text-[var(--accent)] hover:underline"
            >
              Clear
            </button>
          }
        </form>

        <!-- Data Grid -->
        <div cdkScrollable class="min-h-0 flex-1 overflow-auto bg-[var(--bg-app)]">
          @if (loading() && !rowPage()) {
            <div class="p-6 text-xs text-[var(--text-muted)]">Loading rows...</div>
          } @else if (rowPage(); as pageData) {
            <table class="w-full border-collapse text-left text-xs">
              <thead class="sticky top-0 z-10 bg-[var(--bg-panel)] shadow-[0_1px_0_var(--border-subtle)]">
                <tr>
                  @if (!isReadOnly()) {
                    <th class="w-9 border-r border-[var(--border-subtle)] px-2.5 py-2 text-center">
                      <input
                        type="checkbox"
                        [checked]="allSelected()"
                        (change)="toggleSelectAll($any($event.target).checked)"
                        aria-label="Select all rows on page"
                      />
                    </th>
                  }
                  @for (col of pageData.columns; track col.name) {
                    <th class="border-r border-[var(--border-subtle)] px-3 py-2 font-semibold whitespace-nowrap">
                      <button
                        type="button"
                        (click)="toggleSort(col.name)"
                        class="flex items-center gap-1.5 hover:text-[var(--accent)]"
                      >
                        <span>{{ col.name }}</span>
                        <span class="text-[10px] font-normal text-[var(--text-muted)]">{{ col.type }}</span>
                        @if (sortColumn() === col.name) {
                          <span class="text-[var(--accent)]">
                            {{ sortDir() === 'asc' ? '▲' : '▼' }}
                          </span>
                        }
                      </button>
                    </th>
                  }
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @if (pageData.rows.length === 0) {
                  <tr>
                    <td
                      [attr.colspan]="pageData.columns.length + (isReadOnly() ? 0 : 1)"
                      class="p-6 text-center text-[var(--text-muted)]"
                    >
                      No rows found.
                    </td>
                  </tr>
                } @else {
                  @for (row of pageData.rows; track $index; let rowIdx = $index) {
                    <tr class="hover:bg-[var(--bg-elevated)]/60">
                      @if (!isReadOnly()) {
                        <td class="border-r border-[var(--border-subtle)] px-2.5 py-1.5 text-center">
                          <input
                            type="checkbox"
                            [checked]="isRowSelected(rowIdx)"
                            (change)="toggleRowSelect(rowIdx, $any($event.target).checked)"
                            [attr.aria-label]="'Select row ' + (rowIdx + 1)"
                          />
                        </td>
                      }
                      @for (cell of row; track $index; let colIdx = $index) {
                        <td
                          (click)="openCellInspector(rowIdx, colIdx)"
                          title="Click to inspect or edit cell"
                          class="max-w-72 cursor-pointer truncate border-r border-[var(--border-subtle)] px-3 py-1.5 font-mono"
                        >
                          @if (cell === null || cell === undefined) {
                            <span class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] italic text-[var(--text-muted)]">
                              NULL
                            </span>
                          } @else {
                            {{ formatCell(cell) }}
                          }
                        </td>
                      }
                    </tr>
                  }
                }
              </tbody>
            </table>
          }
        </div>

        <!-- Pagination Footer -->
        @if (rowPage(); as pageData) {
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-muted)]">
            <div>
              Showing <strong class="text-[var(--text-primary)]">{{ rangeStart() }}–{{ rangeEnd() }}</strong>
              of <strong class="text-[var(--text-primary)]">{{ pageData.totalRows }}</strong> rows
            </div>

            <div class="flex items-center gap-2">
              <label class="flex items-center gap-1">
                <span>Rows:</span>
                <select
                  [ngModel]="pageSize()"
                  (ngModelChange)="changePageSize($event)"
                  name="pageSize"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[var(--text-primary)]"
                >
                  <option [ngValue]="25">25</option>
                  <option [ngValue]="50">50</option>
                  <option [ngValue]="100">100</option>
                  <option [ngValue]="250">250</option>
                </select>
              </label>

              <button
                type="button"
                (click)="goToPage(page() - 1)"
                [disabled]="page() <= 1 || loading()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--text-primary)] disabled:opacity-40"
              >
                Prev
              </button>
              <span>Page {{ page() }} / {{ totalPages() }}</span>
              <button
                type="button"
                (click)="goToPage(page() + 1)"
                [disabled]="page() >= totalPages() || loading()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium text-[var(--text-primary)] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        }
      } @else if (subView() === 'structure') {
        <!-- Editable Structure Sub-view -->
        <div cdkScrollable class="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 text-xs">
          @if (schema(); as s) {
            <div class="flex flex-wrap gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
              <div><span class="text-[var(--text-muted)]">Engine:</span> <strong>{{ s.engine || '-' }}</strong></div>
              <div><span class="text-[var(--text-muted)]">Collation:</span> <strong>{{ s.collation || '-' }}</strong></div>
              @if (s.comment) {
                <div><span class="text-[var(--text-muted)]">Comment:</span> {{ s.comment }}</div>
              }
            </div>

            <!-- Columns -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Columns ({{ s.columns.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openColumnModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Column
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Name</th>
                      <th class="px-3 py-2">Type</th>
                      <th class="px-3 py-2">Nullable</th>
                      <th class="px-3 py-2">Key</th>
                      <th class="px-3 py-2">Default</th>
                      <th class="px-3 py-2">Extra</th>
                      <th class="px-3 py-2">Comment</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (col of s.columns; track col.name) {
                      <tr>
                        <td class="px-3 py-2 font-mono font-semibold">{{ col.name }}</td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">{{ col.type }}</td>
                        <td class="px-3 py-2">{{ col.nullable ? 'YES' : 'NO' }}</td>
                        <td class="px-3 py-2">
                          @if (col.key) {
                            <span class="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                              {{ col.key }}
                            </span>
                          }
                        </td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">
                          {{ col.default === undefined ? 'NULL' : col.default }}
                        </td>
                        <td class="px-3 py-2 font-mono text-[var(--text-muted)]">{{ col.extra }}</td>
                        <td class="px-3 py-2 text-[var(--text-muted)]">{{ col.comment }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              (click)="openColumnModal(col)"
                              class="text-[var(--accent)] hover:underline"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              (click)="dropColumnWithConfirm(col.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            <!-- Indexes -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Indexes ({{ s.indexes.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openIndexModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Index
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Name</th>
                      <th class="px-3 py-2">Columns</th>
                      <th class="px-3 py-2">Unique</th>
                      <th class="px-3 py-2">Type</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (idx of s.indexes; track idx.name) {
                      <tr>
                        <td class="px-3 py-2 font-mono font-semibold">{{ idx.name }}</td>
                        <td class="px-3 py-2 font-mono">{{ idx.columns.join(', ') }}</td>
                        <td class="px-3 py-2">{{ idx.unique ? 'YES' : 'NO' }}</td>
                        <td class="px-3 py-2">{{ idx.type }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right">
                            <button
                              type="button"
                              (click)="dropIndexWithConfirm(idx.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    } @empty {
                      <tr><td [attr.colspan]="isReadOnly() ? 4 : 5" class="px-3 py-3 text-[var(--text-muted)]">No indexes.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>

            <!-- Foreign Keys -->
            <section>
              <div class="mb-2 flex items-center justify-between">
                <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Foreign Keys ({{ s.foreignKeys.length }})
                </h3>
                @if (!isReadOnly()) {
                  <button
                    type="button"
                    (click)="openFKModal()"
                    class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
                  >
                    + Add Foreign Key
                  </button>
                }
              </div>
              <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
                <table class="w-full border-collapse text-left">
                  <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                    <tr>
                      <th class="px-3 py-2">Constraint</th>
                      <th class="px-3 py-2">Column</th>
                      <th class="px-3 py-2">References</th>
                      <th class="px-3 py-2">On Update</th>
                      <th class="px-3 py-2">On Delete</th>
                      @if (!isReadOnly()) {
                        <th class="px-3 py-2 text-right">Actions</th>
                      }
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-[var(--border-subtle)]">
                    @for (fk of s.foreignKeys; track fk.name + fk.column) {
                      <tr>
                        <td class="px-3 py-2 font-mono">{{ fk.name }}</td>
                        <td class="px-3 py-2 font-mono font-semibold">{{ fk.column }}</td>
                        <td class="px-3 py-2 font-mono">{{ fk.referencedTable }}.{{ fk.referencedColumn }}</td>
                        <td class="px-3 py-2">{{ fk.onUpdate }}</td>
                        <td class="px-3 py-2">{{ fk.onDelete }}</td>
                        @if (!isReadOnly()) {
                          <td class="px-3 py-2 text-right">
                            <button
                              type="button"
                              (click)="dropFKWithConfirm(fk.name)"
                              class="text-red-600 hover:underline dark:text-red-400"
                            >
                              Drop
                            </button>
                          </td>
                        }
                      </tr>
                    } @empty {
                      <tr><td [attr.colspan]="isReadOnly() ? 5 : 6" class="px-3 py-3 text-[var(--text-muted)]">No foreign keys.</td></tr>
                    }
                  </tbody>
                </table>
              </div>
            </section>
          }
        </div>
      } @else {
        <app-table-operations
          class="min-h-0 flex-1"
          [database]="database()"
          [table]="table()"
        />
      }

      <!-- Cell Inspector / Inline Edit Dialog -->
      <dialog
        #cellDialog
        aria-labelledby="cell-dialog-title"
        (close)="onCellDialogClosed()"
        class="m-auto w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        @if (inspectedCell(); as cell) {
          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <h1 id="cell-dialog-title" class="font-mono text-sm font-semibold">
                {{ cell.column.name }}
                <span class="ml-1.5 text-xs font-normal text-[var(--text-muted)]">({{ cell.column.type }})</span>
              </h1>
              <button
                type="button"
                (click)="copyCell()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium hover:opacity-85"
              >
                {{ copied() ? 'Copied' : 'Copy' }}
              </button>
            </div>

            @if (!isReadOnly() && !cell.column.isBinary) {
              <label class="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <input [(ngModel)]="editNull" name="editNull" type="checkbox" />
                <span>Set value to SQL NULL</span>
              </label>

              <textarea
                [(ngModel)]="editValue"
                [disabled]="editNull"
                name="editValue"
                rows="8"
                autofocus
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-xs disabled:opacity-50"
              ></textarea>
            } @else {
              <pre class="max-h-72 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 font-mono text-xs">{{ cell.isNull ? 'NULL' : cell.displayText }}</pre>
            }

            <div class="flex justify-end gap-2">
              <button
                type="button"
                (click)="closeCellDialog()"
                class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
              >
                Close
              </button>
              @if (!isReadOnly() && !cell.column.isBinary) {
                <button
                  type="button"
                  (click)="saveCellEdit()"
                  [disabled]="saving()"
                  class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 dark:text-slate-950"
                >
                  {{ saving() ? 'Saving...' : 'Save Change' }}
                </button>
              }
            </div>
          </div>
        }
      </dialog>

      <!-- Insert Row Dialog -->
      <dialog
        #insertDialog
        aria-labelledby="insert-dialog-title"
        class="m-auto w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitInsert()" class="space-y-4">
          <h1 id="insert-dialog-title" class="text-sm font-semibold">
            Insert Row into <span class="font-mono">{{ table() }}</span>
          </h1>

          <div class="max-h-96 space-y-2.5 overflow-y-auto pr-1">
            @for (field of insertFields(); track field.column.name; let i = $index) {
              <div class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 text-xs">
                <div class="mb-1.5 flex items-center justify-between gap-2">
                  <span class="font-mono font-semibold">
                    {{ field.column.name }}
                    <span class="ml-1 font-normal text-[var(--text-muted)]">{{ field.column.type }}</span>
                  </span>
                  @if (field.column.nullable || field.column.autoIncrement || field.column.default !== undefined) {
                    <label class="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                      <input [(ngModel)]="field.isNull" [name]="'ins_null_' + i" type="checkbox" />
                      <span>{{ field.column.autoIncrement ? 'DEFAULT / NULL' : 'NULL' }}</span>
                    </label>
                  }
                </div>
                <input
                  [(ngModel)]="field.value"
                  [name]="'ins_val_' + i"
                  [disabled]="field.isNull"
                  [attr.autofocus]="i === 0 ? '' : null"
                  type="text"
                  [placeholder]="field.column.autoIncrement ? 'Auto-increment' : (field.column.default ?? '')"
                  class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-xs disabled:opacity-50"
                />
              </div>
            }
          </div>

          <div class="flex justify-end gap-2">
            <button
              type="button"
              (click)="closeInsertDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              [disabled]="saving()"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 dark:text-slate-950"
            >
              {{ saving() ? 'Inserting...' : 'Insert Row' }}
            </button>
          </div>
        </form>
      </dialog>

      <!-- Delete Rows Dialog -->
      <dialog
        #deleteDialog
        aria-labelledby="delete-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4">
          <h1 id="delete-dialog-title" class="text-sm font-semibold">
            Delete {{ selectedCount() }} selected row(s)?
          </h1>
          <p class="text-xs text-[var(--text-muted)]">
            This will permanently delete the selected row(s) from <code class="font-mono">{{ database() }}.{{ table() }}</code>.
          </p>
          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDeleteDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDelete()"
              [disabled]="saving()"
              class="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {{ saving() ? 'Deleting...' : 'Delete' }}
            </button>
          </div>
        </div>
      </dialog>

      <!-- Add / Edit Column Dialog -->
      <dialog
        #columnDialog
        aria-labelledby="column-dialog-title"
        class="m-auto w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitColumnAlter(false)" class="space-y-3 text-xs">
          <h1 id="column-dialog-title" class="text-sm font-semibold">
            {{ colEditingOrigName ? 'Modify Column ' + colEditingOrigName : 'Add Column' }}
          </h1>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Name</span>
              <input
                [(ngModel)]="colForm.name"
                name="colFormName"
                type="text"
                required
                autofocus
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Type</span>
              <input
                [(ngModel)]="colForm.type"
                name="colFormType"
                type="text"
                required
                placeholder="VARCHAR(255)"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Default (optional)</span>
              <input
                [(ngModel)]="colForm.defaultValue"
                name="colFormDefault"
                type="text"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Comment</span>
              <input
                [(ngModel)]="colForm.comment"
                name="colFormComment"
                type="text"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
              />
            </label>
          </div>

          <div class="flex flex-wrap gap-4">
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.nullable" name="colFormNull" type="checkbox" />
              <span>Nullable</span>
            </label>
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.autoIncrement" name="colFormAI" type="checkbox" />
              <span>AUTO_INCREMENT</span>
            </label>
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="colForm.defaultExpr" name="colFormExpr" type="checkbox" />
              <span>Expression default (e.g. CURRENT_TIMESTAMP)</span>
            </label>
          </div>

          @if (alterPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          <div class="flex justify-end gap-2 pt-1">
            <button
              type="button"
              (click)="closeColumnDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitColumnAlter(true)"
              [disabled]="saving()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              [disabled]="saving()"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Apply
            </button>
          </div>
        </form>
      </dialog>

      <!-- Add Index Dialog -->
      <dialog
        #indexDialog
        aria-labelledby="index-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitIndexAlter(false)" class="space-y-3 text-xs">
          <h1 id="index-dialog-title" class="text-sm font-semibold">Add Index</h1>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Index Name</span>
            <input
              [(ngModel)]="idxForm.name"
              name="idxFormName"
              type="text"
              autofocus
              placeholder="idx_email"
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Columns (comma-separated)</span>
            <input
              [(ngModel)]="idxForm.columnsCsv"
              name="idxFormCols"
              type="text"
              required
              placeholder="email"
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <div class="flex items-center gap-4">
            <label class="flex items-center gap-1.5">
              <input [(ngModel)]="idxForm.unique" name="idxFormUnique" type="checkbox" />
              <span>Unique</span>
            </label>
            <select
              [(ngModel)]="idxForm.type"
              name="idxFormType"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1"
            >
              <option value="BTREE">BTREE</option>
              <option value="HASH">HASH</option>
              <option value="FULLTEXT">FULLTEXT</option>
            </select>
          </div>

          @if (alterPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          <div class="flex justify-end gap-2">
            <button
              type="button"
              (click)="closeIndexDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitIndexAlter(true)"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Add Index
            </button>
          </div>
        </form>
      </dialog>

      <!-- Add Foreign Key Dialog -->
      <dialog
        #fkDialog
        aria-labelledby="fk-dialog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <form (ngSubmit)="submitFKAlter(false)" class="space-y-3 text-xs">
          <h1 id="fk-dialog-title" class="text-sm font-semibold">Add Foreign Key</h1>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Constraint Name (optional)</span>
            <input
              [(ngModel)]="fkForm.name"
              name="fkFormName"
              type="text"
              autofocus
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Local Column</span>
            <input
              [(ngModel)]="fkForm.column"
              name="fkFormCol"
              type="text"
              required
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Referenced Table</span>
              <input
                [(ngModel)]="fkForm.referencedTable"
                name="fkFormRefTbl"
                type="text"
                required
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Referenced Column</span>
              <input
                [(ngModel)]="fkForm.referencedColumn"
                name="fkFormRefCol"
                type="text"
                required
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
              />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">On Delete</span>
              <select
                [(ngModel)]="fkForm.onDelete"
                name="fkFormDel"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="">Default</option>
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="SET NULL">SET NULL</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">On Update</span>
              <select
                [(ngModel)]="fkForm.onUpdate"
                name="fkFormUpd"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="">Default</option>
                <option value="CASCADE">CASCADE</option>
                <option value="RESTRICT">RESTRICT</option>
                <option value="NO ACTION">NO ACTION</option>
              </select>
            </label>
          </div>

          @if (alterPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          <div class="flex justify-end gap-2">
            <button
              type="button"
              (click)="closeFKDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="submitFKAlter(true)"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Preview SQL
            </button>
            <button
              type="submit"
              class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white dark:text-slate-950"
            >
              Add FK
            </button>
          </div>
        </form>
      </dialog>

      <!-- Drop Structure Item Confirmation Dialog -->
      <dialog
        #dropAlterDialog
        aria-labelledby="drop-alter-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="drop-alter-title" class="text-sm font-semibold">Confirm Schema Change</h1>
          @if (alterPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }
          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDropAlterDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDropAlter()"
              [disabled]="saving()"
              class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700"
            >
              Execute Drop
            </button>
          </div>
        </div>
      </dialog>
    </div>
  `,
})
export class TableBrowserComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly clipboard = inject(Clipboard);
  private readonly schemaStore = inject(SchemaStoreService);

  readonly database = input.required<string>();
  readonly table = input.required<string>();

  private readonly cellDialogRef = viewChild<ElementRef<HTMLDialogElement>>('cellDialog');
  private readonly insertDialogRef = viewChild<ElementRef<HTMLDialogElement>>('insertDialog');
  private readonly deleteDialogRef = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly columnDialogRef = viewChild<ElementRef<HTMLDialogElement>>('columnDialog');
  private readonly indexDialogRef = viewChild<ElementRef<HTMLDialogElement>>('indexDialog');
  private readonly fkDialogRef = viewChild<ElementRef<HTMLDialogElement>>('fkDialog');
  private readonly dropAlterDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropAlterDialog');

  readonly subView = signal<'data' | 'structure' | 'operations'>('data');
  readonly schema = signal<TableSchema | null>(null);
  readonly rowPage = signal<RowPage | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly page = signal(1);
  readonly pageSize = signal(50);
  readonly sortColumn = signal('');
  readonly sortDir = signal<'asc' | 'desc' | ''>('');
  readonly activeFilters = signal<RowFilter[]>([]);
  readonly selectedRowIndices = signal<Set<number>>(new Set());

  readonly inspectedCell = signal<InspectedCell | null>(null);
  readonly insertFields = signal<InsertFieldState[]>([]);
  readonly copied = signal(false);
  readonly alterPreviewSQL = signal<string | null>(null);

  filterCol = '';
  filterOp = '=';
  filterVal = '';
  editValue = '';
  editNull = false;

  colEditingOrigName: string | null = null;
  colForm = {
    name: '',
    type: 'VARCHAR(255)',
    nullable: true,
    defaultValue: '',
    defaultExpr: false,
    autoIncrement: false,
    comment: '',
  };
  idxForm = { name: '', columnsCsv: '', unique: false, type: 'BTREE' };
  fkForm = {
    name: '',
    column: '',
    referencedTable: '',
    referencedColumn: 'id',
    onDelete: 'CASCADE',
    onUpdate: '',
  };
  private pendingDropAlter: AlterTableRequest | null = null;

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly selectedCount = computed(() => this.selectedRowIndices().size);

  readonly allSelected = computed(() => {
    const rows = this.rowPage()?.rows ?? [];
    return rows.length > 0 && this.selectedRowIndices().size === rows.length;
  });

  readonly totalPages = computed(() => {
    const p = this.rowPage();
    if (!p || p.totalRows <= 0) {
      return 1;
    }
    return Math.max(1, Math.ceil(p.totalRows / p.pageSize));
  });

  readonly rangeStart = computed(() => {
    const p = this.rowPage();
    if (!p || p.totalRows === 0 || p.rows.length === 0) {
      return 0;
    }
    return (p.page - 1) * p.pageSize + 1;
  });

  readonly rangeEnd = computed(() => {
    const p = this.rowPage();
    if (!p || p.rows.length === 0) {
      return 0;
    }
    return (p.page - 1) * p.pageSize + p.rows.length;
  });

  constructor() {
    effect(() => {
      const db = this.database();
      const tbl = this.table();
      this.page.set(1);
      this.sortColumn.set('');
      this.sortDir.set('');
      this.activeFilters.set([]);
      this.selectedRowIndices.set(new Set());
      void this.loadAll(db, tbl);
    });
  }

  async refresh(): Promise<void> {
    await this.loadAll(this.database(), this.table());
  }

  private async loadAll(db: string, tbl: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [schemaRes, rowsRes] = await Promise.all([
        this.api.getTableSchema(db, tbl),
        this.api.queryRows(db, tbl, {
          page: this.page(),
          pageSize: this.pageSize(),
          sortColumn: this.sortColumn(),
          sortDir: this.sortDir(),
          filters: this.activeFilters(),
        }),
      ]);
      this.schema.set(schemaRes);
      this.rowPage.set(rowsRes);
      this.selectedRowIndices.set(new Set());
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load table data'));
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRowsOnly(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const rowsRes = await this.api.queryRows(this.database(), this.table(), {
        page: this.page(),
        pageSize: this.pageSize(),
        sortColumn: this.sortColumn(),
        sortDir: this.sortDir(),
        filters: this.activeFilters(),
      });
      this.rowPage.set(rowsRes);
      this.selectedRowIndices.set(new Set());
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load rows'));
    } finally {
      this.loading.set(false);
    }
  }

  toggleSort(colName: string): void {
    if (this.sortColumn() !== colName) {
      this.sortColumn.set(colName);
      this.sortDir.set('asc');
    } else if (this.sortDir() === 'asc') {
      this.sortDir.set('desc');
    } else {
      this.sortColumn.set('');
      this.sortDir.set('');
    }
    this.page.set(1);
    void this.loadRowsOnly();
  }

  applyFilter(): void {
    if (!this.filterCol) {
      return;
    }
    this.activeFilters.set([
      {
        column: this.filterCol,
        operator: this.filterOp,
        value: this.filterVal,
      },
    ]);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  clearFilter(): void {
    this.filterCol = '';
    this.filterOp = '=';
    this.filterVal = '';
    this.activeFilters.set([]);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  goToPage(nextPage: number): void {
    if (nextPage < 1 || nextPage > this.totalPages()) {
      return;
    }
    this.page.set(nextPage);
    void this.loadRowsOnly();
  }

  changePageSize(size: number): void {
    this.pageSize.set(Number(size) || 50);
    this.page.set(1);
    void this.loadRowsOnly();
  }

  isRowSelected(rowIdx: number): boolean {
    return this.selectedRowIndices().has(rowIdx);
  }

  toggleRowSelect(rowIdx: number, checked: boolean): void {
    this.selectedRowIndices.update((set) => {
      const next = new Set(set);
      if (checked) {
        next.add(rowIdx);
      } else {
        next.delete(rowIdx);
      }
      return next;
    });
  }

  toggleSelectAll(checked: boolean): void {
    if (!checked) {
      this.selectedRowIndices.set(new Set());
      return;
    }
    const rows = this.rowPage()?.rows ?? [];
    this.selectedRowIndices.set(new Set(rows.map((_, idx) => idx)));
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

  private buildRowKey(rowIdx: number): Record<string, unknown> {
    const pageData = this.rowPage();
    if (!pageData) {
      return {};
    }
    const row = pageData.rows[rowIdx];
    const key: Record<string, unknown> = {};
    const pkCols = pageData.primaryKey ?? [];

    if (pkCols.length > 0) {
      for (const pk of pkCols) {
        const idx = pageData.columns.findIndex((c) => c.name === pk);
        if (idx !== -1) {
          key[pk] = row[idx];
        }
      }
      return key;
    }

    pageData.columns.forEach((col, idx) => {
      if (!col.isBinary) {
        key[col.name] = row[idx];
      }
    });
    return key;
  }

  openCellInspector(rowIdx: number, colIdx: number): void {
    const pageData = this.rowPage();
    if (!pageData) {
      return;
    }
    const col = pageData.columns[colIdx];
    const raw = pageData.rows[rowIdx][colIdx];
    const isNull = raw === null || raw === undefined;
    let displayText = isNull ? '' : this.formatCell(raw);

    if (!isNull && typeof raw === 'string' && (raw.startsWith('{') || raw.startsWith('['))) {
      try {
        displayText = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // Keep raw string if not valid JSON
      }
    }

    this.inspectedCell.set({
      rowIndex: rowIdx,
      column: col,
      rowKey: this.buildRowKey(rowIdx),
      rawValue: raw,
      displayText,
      isNull,
    });
    this.editNull = isNull;
    this.editValue = isNull ? '' : this.formatCell(raw);
    this.copied.set(false);
    this.cellDialogRef()?.nativeElement.showModal();
  }

  closeCellDialog(): void {
    this.cellDialogRef()?.nativeElement.close();
  }

  onCellDialogClosed(): void {
    this.inspectedCell.set(null);
  }

  copyCell(): void {
    const cell = this.inspectedCell();
    if (!cell) {
      return;
    }
    this.clipboard.copy(cell.isNull ? 'NULL' : cell.displayText);
    this.copied.set(true);
  }

  async saveCellEdit(): Promise<void> {
    const cell = this.inspectedCell();
    if (!cell) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.api.updateRow(this.database(), this.table(), cell.rowKey, {
        [cell.column.name]: this.editNull ? null : this.editValue,
      });
      this.closeCellDialog();
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to update cell'));
    } finally {
      this.saving.set(false);
    }
  }

  openInsertDialog(): void {
    const cols = this.schema()?.columns ?? [];
    this.insertFields.set(
      cols.map((column) => ({
        column,
        isNull: column.autoIncrement || (column.nullable && column.default === undefined),
        value: column.default ?? '',
      }))
    );
    this.insertDialogRef()?.nativeElement.showModal();
  }

  closeInsertDialog(): void {
    this.insertDialogRef()?.nativeElement.close();
  }

  async submitInsert(): Promise<void> {
    const values: Record<string, unknown> = {};
    for (const f of this.insertFields()) {
      if (f.column.autoIncrement && f.isNull) {
        continue;
      }
      values[f.column.name] = f.isNull ? null : f.value;
    }

    this.saving.set(true);
    this.error.set(null);
    try {
      await this.api.insertRow(this.database(), this.table(), values);
      this.closeInsertDialog();
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to insert row'));
    } finally {
      this.saving.set(false);
    }
  }

  openDeleteDialog(): void {
    if (this.selectedCount() === 0) {
      return;
    }
    this.deleteDialogRef()?.nativeElement.showModal();
  }

  closeDeleteDialog(): void {
    this.deleteDialogRef()?.nativeElement.close();
  }

  async confirmDelete(): Promise<void> {
    const keys = Array.from(this.selectedRowIndices()).map((idx) => this.buildRowKey(idx));
    if (keys.length === 0) {
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    try {
      await this.api.deleteRows(this.database(), this.table(), keys);
      this.closeDeleteDialog();
      await this.loadRowsOnly();
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to delete rows'));
    } finally {
      this.saving.set(false);
    }
  }

  // Structure DDL handlers
  openColumnModal(col?: ColumnInfo): void {
    this.alterPreviewSQL.set(null);
    if (col) {
      this.colEditingOrigName = col.name;
      this.colForm = {
        name: col.name,
        type: col.type,
        nullable: col.nullable,
        defaultValue: col.default ?? '',
        defaultExpr: (col.default ?? '').toUpperCase().startsWith('CURRENT_TIMESTAMP'),
        autoIncrement: !!col.autoIncrement,
        comment: col.comment ?? '',
      };
    } else {
      this.colEditingOrigName = null;
      this.colForm = {
        name: '',
        type: 'VARCHAR(255)',
        nullable: true,
        defaultValue: '',
        defaultExpr: false,
        autoIncrement: false,
        comment: '',
      };
    }
    this.columnDialogRef()?.nativeElement.showModal();
  }

  closeColumnDialog(): void {
    this.columnDialogRef()?.nativeElement.close();
  }

  async submitColumnAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: this.colEditingOrigName ? 'modify_column' : 'add_column',
      column: {
        name: this.colEditingOrigName ?? this.colForm.name.trim(),
        newName: this.colEditingOrigName ? this.colForm.name.trim() : undefined,
        type: this.colForm.type.trim(),
        nullable: this.colForm.nullable,
        default: this.colForm.defaultValue.trim() !== '' ? this.colForm.defaultValue : null,
        defaultExpr: this.colForm.defaultExpr,
        autoIncrement: this.colForm.autoIncrement,
        comment: this.colForm.comment.trim() || undefined,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeColumnDialog());
  }

  openIndexModal(): void {
    this.alterPreviewSQL.set(null);
    this.idxForm = { name: '', columnsCsv: '', unique: false, type: 'BTREE' };
    this.indexDialogRef()?.nativeElement.showModal();
  }

  closeIndexDialog(): void {
    this.indexDialogRef()?.nativeElement.close();
  }

  async submitIndexAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: 'add_index',
      index: {
        name: this.idxForm.name.trim(),
        columns: this.idxForm.columnsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        unique: this.idxForm.unique,
        type: this.idxForm.type,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeIndexDialog());
  }

  openFKModal(): void {
    this.alterPreviewSQL.set(null);
    this.fkForm = {
      name: '',
      column: '',
      referencedTable: '',
      referencedColumn: 'id',
      onDelete: 'CASCADE',
      onUpdate: '',
    };
    this.fkDialogRef()?.nativeElement.showModal();
  }

  closeFKDialog(): void {
    this.fkDialogRef()?.nativeElement.close();
  }

  async submitFKAlter(preview: boolean): Promise<void> {
    const req: AlterTableRequest = {
      action: 'add_fk',
      foreignKey: {
        name: this.fkForm.name.trim() || undefined,
        column: this.fkForm.column.trim(),
        referencedTable: this.fkForm.referencedTable.trim(),
        referencedColumn: this.fkForm.referencedColumn.trim(),
        onDelete: this.fkForm.onDelete || undefined,
        onUpdate: this.fkForm.onUpdate || undefined,
      },
      preview,
    };
    await this.runAlter(req, preview, () => this.closeFKDialog());
  }

  async dropColumnWithConfirm(colName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_column', columnName: colName, preview: true });
  }

  async dropIndexWithConfirm(idxName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_index', indexName: idxName, preview: true });
  }

  async dropFKWithConfirm(fkName: string): Promise<void> {
    await this.openDropAlter({ action: 'drop_fk', foreignKeyName: fkName, preview: true });
  }

  private async openDropAlter(req: AlterTableRequest): Promise<void> {
    this.pendingDropAlter = { ...req, preview: false };
    this.alterPreviewSQL.set(null);
    try {
      const res = await this.api.alterTable(this.database(), this.table(), req);
      this.alterPreviewSQL.set(res.sql);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Unable to preview DDL'));
      return;
    }
    this.dropAlterDialogRef()?.nativeElement.showModal();
  }

  closeDropAlterDialog(): void {
    this.dropAlterDialogRef()?.nativeElement.close();
    this.pendingDropAlter = null;
  }

  async confirmDropAlter(): Promise<void> {
    if (!this.pendingDropAlter) {
      return;
    }
    await this.runAlter(this.pendingDropAlter, false, () => this.closeDropAlterDialog());
  }

  private async runAlter(
    req: AlterTableRequest,
    preview: boolean,
    onSuccessClose: () => void
  ): Promise<void> {
    this.saving.set(true);
    this.error.set(null);
    try {
      const res = await this.api.alterTable(this.database(), this.table(), req);
      if (preview) {
        this.alterPreviewSQL.set(res.sql);
      } else {
        onSuccessClose();
        await this.refresh();
        await this.schemaStore.refreshDatabase(this.database());
      }
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'ALTER TABLE failed'));
    } finally {
      this.saving.set(false);
    }
  }
}
