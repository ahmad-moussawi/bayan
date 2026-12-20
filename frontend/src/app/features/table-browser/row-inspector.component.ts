import { Clipboard } from '@angular/cdk/clipboard';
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
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheck,
  LucideChevronLeft,
  LucideChevronRight,
  LucideCopy,
  LucideMaximize2,
  LucideRotateCcw,
  LucideSave,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { ResultColumn } from '../../core/models/database.model';
import { ThemeService } from '../../core/services/theme.service';
import {
  JsonCodeEditorComponent,
  JsonValidationResult,
  isJsonContainerString,
  tryFormatJson,
  validateJsonText,
} from '../../shared/json-code-editor.component';

interface FieldDraft {
  value: string;
  isNull: boolean;
}

@Component({
  selector: 'app-row-inspector',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    FormsModule,
    JsonCodeEditorComponent,
    LucideChevronLeft,
    LucideChevronRight,
    LucideCopy,
    LucideCheck,
    LucideMaximize2,
    LucideX,
    LucideSearch,
    LucideRotateCcw,
    LucideSave,
  ],
  template: `
    <aside
      aria-label="Vertical row inspector"
      [style.width.px]="width()"
      class="relative z-10 flex h-full shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs shadow-[var(--shadow-sidebar-left)]"
    >
      <!-- Left-Edge Resize Handle -->
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize row inspector. Use Left and Right arrow keys to resize."
        tabindex="0"
        title="Drag to resize row inspector (double-click to reset)"
        (pointerdown)="startWidthResize($event)"
        (pointermove)="onWidthResizeMove($event)"
        (pointerup)="stopWidthResize($event)"
        (pointercancel)="stopWidthResize($event)"
        (lostpointercapture)="onWidthLostCapture()"
        (dblclick)="widthReset.emit()"
        (keydown)="onResizeKeydown($event)"
        [class.bg-[var(--accent)]/60]="resizingWidth()"
        class="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize touch-none [-webkit-user-select:none] select-none hover:bg-[var(--accent)]/60 focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
      ></div>
      <!-- Compact Header -->
      <div class="flex items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          @if (row() !== null) {
            <span class="font-semibold">Row #{{ rowNumber() }}</span>
            <span class="text-[11px] text-[var(--text-muted)]">/ {{ totalPageRows() }}</span>
          } @else {
            <span class="font-semibold">Row Inspector</span>
          }
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            (click)="navigateRow.emit(-1)"
            [disabled]="row() === null || rowNumber() <= 1"
            title="Previous row"
            aria-label="Previous row"
            class="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:opacity-85 disabled:opacity-35"
          >
            <svg lucideChevronLeft [size]="13"></svg>
          </button>
          <button
            type="button"
            (click)="navigateRow.emit(1)"
            [disabled]="row() === null || rowNumber() >= totalPageRows()"
            title="Next row"
            aria-label="Next row"
            class="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:opacity-85 disabled:opacity-35"
          >
            <svg lucideChevronRight [size]="13"></svg>
          </button>
          <button
            type="button"
            (click)="copyRowJSON()"
            [disabled]="row() === null"
            title="Copy row as JSON"
            aria-label="Copy row as JSON"
            class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-35"
          >
            @if (copiedKey() === '__row__') {
              <svg lucideCheck [size]="12" class="text-emerald-600 dark:text-emerald-400"></svg>
            } @else {
              <svg lucideCopy [size]="12"></svg>
            }
            <span>JSON</span>
          </button>
          <button
            type="button"
            (click)="closePanel.emit()"
            title="Close right panel"
            aria-label="Close row inspector"
            class="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideX [size]="14"></svg>
          </button>
        </div>
      </div>

      <!-- Compact Filter -->
      <div class="border-b border-[var(--border-subtle)] px-2 py-1.5">
        <div class="relative flex items-center">
          <svg
            lucideSearch
            [size]="12"
            class="pointer-events-none absolute left-2 text-[var(--text-muted)]"
          ></svg>
          <input
            [(ngModel)]="fieldFilter"
            name="inspectorFieldFilter"
            type="search"
            placeholder="Filter columns..."
            aria-label="Filter row inspector columns"
            class="h-7 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] pl-6 pr-2 text-[11px] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
      </div>

      @if (row() === null) {
        <div class="p-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
          Click any row in the grid to inspect and edit its fields vertically.
        </div>
      } @else {
        <!-- Compact Direct-Input Fields -->
        <div cdkScrollable class="min-h-0 flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto">
          @for (item of filteredFields(); track item.column.name; let idx = $index) {
            @let draft = getDraft(item.column.name, item.raw);
            @let dirty = isFieldDirty(item.column.name);
            @let fieldRO = isFieldReadOnly(item.column);
            <div
              data-testid="inspector-field"
              class="group px-2.5 py-1.5"
            >
              <div class="mb-1 flex items-center justify-between gap-1">
                <div class="flex min-w-0 items-center gap-1">
                  <label
                    [for]="'insp-f-' + idx"
                    class="truncate font-mono text-[11px] font-semibold"
                  >
                    {{ item.column.name }}
                  </label>
                  @if (isPK(item.column.name)) {
                    <span class="shrink-0 rounded bg-blue-500/15 px-1 text-[9px] font-bold text-blue-700 dark:text-sky-300">
                      PK
                    </span>
                  }
                  @if (!readOnly() && item.column.readOnly) {
                    <span
                      data-testid="inspector-field-ro-badge"
                      title="Computed or aliased column is read-only"
                      class="shrink-0 rounded bg-slate-500/15 px-1 text-[9px] font-bold text-slate-600 dark:text-slate-300"
                    >
                      RO
                    </span>
                  }
                  <span class="truncate font-mono text-[10px] text-[var(--text-muted)]">
                    {{ item.column.type }}
                  </span>
                  @if (dirty) {
                    <span
                      title="Unsaved change"
                      class="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                    ></span>
                  }
                </div>

                <div
                  data-testid="inspector-field-actions"
                  class="flex shrink-0 items-center gap-1 transition-opacity duration-100 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
                  [class.opacity-0]="copiedKey() !== item.column.name"
                  [class.pointer-events-none]="copiedKey() !== item.column.name"
                  [class.opacity-100]="copiedKey() === item.column.name"
                  [class.pointer-events-auto]="copiedKey() === item.column.name"
                >
                  @if (!fieldRO && !item.column.isBinary) {
                    <button
                      type="button"
                      (click)="toggleNull(item.column.name)"
                      [class.border-[var(--accent)]]="draft.isNull"
                      [class.bg-[var(--accent)]/15]="draft.isNull"
                      [class.text-[var(--accent)]]="draft.isNull"
                      [class.text-[var(--text-muted)]]="!draft.isNull"
                      title="Toggle SQL NULL"
                      class="rounded border border-[var(--border-subtle)] px-1 py-0 font-mono text-[9px] font-semibold hover:opacity-85"
                    >
                      NULL
                    </button>
                  }
                  <button
                    type="button"
                    (click)="copyField(item.column.name, draft)"
                    title="Copy value"
                    [attr.aria-label]="'Copy ' + item.column.name"
                    class="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    @if (copiedKey() === item.column.name) {
                      <svg lucideCheck [size]="11" class="text-emerald-600 dark:text-emerald-400"></svg>
                    } @else {
                      <svg lucideCopy [size]="11"></svg>
                    }
                  </button>
                </div>
              </div>

              @if (item.column.isBinary) {
                <div class="truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-2 py-1 font-mono text-[11px] text-[var(--text-muted)]">
                  {{ draft.isNull ? 'NULL' : draft.value || 'Binary' }}
                </div>
              } @else if (isJsonField(item.column.name)) {
                @if (draft.isNull) {
                  <button
                    type="button"
                    data-testid="inspector-json-null"
                    (click)="!fieldRO && initJsonValueFromNull(item.column.name)"
                    [disabled]="fieldRO"
                    class="flex h-7 w-full items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 text-left font-mono text-[11px] italic text-[var(--text-muted)] hover:border-[var(--border-strong)] disabled:cursor-default disabled:hover:border-[var(--border-subtle)]"
                  >
                    <span>NULL</span>
                    @if (!fieldRO) {
                      <span class="font-sans text-[10px] not-italic opacity-0 transition-opacity group-hover:opacity-100">
                        Click to edit JSON
                      </span>
                    }
                  </button>
                } @else {
                  @let validation = getJsonValidation(draft.value);
                  <div
                    data-testid="inspector-json-field"
                    class="overflow-hidden rounded border bg-[var(--bg-app)]"
                    [class.border-rose-500]="!validation.valid"
                    [class.border-[var(--accent)]]="validation.valid && dirty"
                    [class.border-[var(--border-subtle)]]="validation.valid && !dirty"
                  >
                    <div class="flex items-center justify-between gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[10px]">
                      <div class="flex min-w-0 items-center gap-1.5">
                        @if (validation.valid) {
                          <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"></span>
                          <span class="font-mono font-semibold text-[var(--text-primary)]">JSON</span>
                          @if (validation.summary) {
                            <span class="truncate text-[var(--text-muted)]">{{ validation.summary }}</span>
                          }
                        } @else {
                          <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500"></span>
                          <span class="font-semibold text-rose-600 dark:text-rose-400">Invalid JSON</span>
                        }
                      </div>
                      <div class="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        @if (!fieldRO) {
                          <button
                            type="button"
                            data-testid="json-format-btn"
                            (click)="formatJsonField(item.column.name, 2)"
                            [disabled]="!validation.valid"
                            title="Format JSON (2 spaces)"
                            class="rounded px-1 py-0.5 font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-35"
                          >
                            Format
                          </button>
                          <button
                            type="button"
                            data-testid="json-minify-btn"
                            (click)="formatJsonField(item.column.name)"
                            [disabled]="!validation.valid"
                            title="Minify JSON"
                            class="rounded px-1 py-0.5 font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-35"
                          >
                            Minify
                          </button>
                        }
                        <button
                          type="button"
                          data-testid="json-expand-btn"
                          (click)="openJsonModal(item.column.name)"
                          title="Expand JSON editor"
                          [attr.aria-label]="'Expand ' + item.column.name + ' JSON editor'"
                          class="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                          <svg lucideMaximize2 [size]="10"></svg>
                        </button>
                      </div>
                    </div>

                    <app-json-code-editor
                      [value]="draft.value"
                      [dark]="themeService.isDark()"
                      [readOnly]="fieldRO"
                      [ariaLabel]="item.column.name + ' JSON editor'"
                      (valueChange)="onFieldInput(item.column.name, $event)"
                      (commit)="onJsonCommit()"
                      (escapeKey)="revertField(item.column.name, item.raw)"
                    />

                    @if (!validation.valid && validation.error) {
                      <div
                        data-testid="json-validation-error"
                        class="border-t border-rose-500/30 bg-rose-500/10 px-2 py-1 font-mono text-[10px] text-rose-700 dark:text-rose-300"
                      >
                        {{ validation.error }}
                      </div>
                    }
                  </div>
                }
              } @else if (isMultilineField(item.column, draft.value)) {
                <textarea
                  [id]="'insp-f-' + idx"
                  [value]="draft.isNull ? '' : draft.value"
                  (input)="onFieldInput(item.column.name, $any($event.target).value)"
                  (keydown)="onTextareaKeydown($event, item.column.name, item.raw)"
                  [readOnly]="fieldRO"
                  [placeholder]="draft.isNull ? 'NULL' : ''"
                  rows="2"
                  class="block min-h-[2.25rem] max-h-36 w-full resize-y [field-sizing:content] rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] leading-snug placeholder:italic placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  [class.border-[var(--accent)]]="dirty"
                ></textarea>
              } @else {
                <input
                  [id]="'insp-f-' + idx"
                  type="text"
                  [value]="draft.isNull ? '' : draft.value"
                  (input)="onFieldInput(item.column.name, $any($event.target).value)"
                  (keydown)="onInputKeydown($event, item.column.name, item.raw)"
                  [readOnly]="fieldRO"
                  [placeholder]="draft.isNull ? 'NULL' : ''"
                  class="block h-7 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-0.5 font-mono text-[11px] placeholder:italic placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  [class.border-[var(--accent)]]="dirty"
                />
              }
            </div>
          } @empty {
            <p class="p-3 text-[11px] text-[var(--text-muted)]">No matching columns.</p>
          }
        </div>

        <!-- Sticky Unsaved Action Bar -->
        @if (!readOnly() && dirtyCount() > 0) {
          <div class="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
            <span class="text-[11px] font-medium text-[var(--accent)]">
              {{ dirtyCount() }} unsaved
            </span>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                (click)="resetDrafts()"
                [disabled]="saving()"
                title="Discard unsaved edits"
                class="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium hover:opacity-85 disabled:opacity-40"
              >
                <svg lucideRotateCcw [size]="11"></svg>
                <span>Reset</span>
              </button>
              <button
                type="button"
                (click)="commitAllChanges()"
                [disabled]="saving() || hasInvalidDirtyJson()"
                [title]="hasInvalidDirtyJson() ? 'Fix invalid JSON before saving' : 'Save changes'"
                class="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
              >
                <svg lucideSave [size]="11"></svg>
                <span>{{ saving() ? 'Saving...' : 'Save' }}</span>
              </button>
            </div>
          </div>
        }
      }
    </aside>

    <!-- Expanded JSON Editor Modal -->
    <dialog
      #jsonModal
      data-testid="json-editor-modal"
      (close)="onJsonModalClose()"
      class="m-auto w-full max-w-3xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-[var(--shadow-popover)] backdrop:bg-black/50"
    >
      @if (expandedJsonField(); as jf) {
        @let modalRO = isFieldReadOnly(jf.column);
        <div class="flex flex-col">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <div class="flex min-w-0 items-center gap-2">
              <span class="truncate font-mono text-xs font-semibold">{{ jf.column.name }}</span>
              <span class="font-mono text-[11px] text-[var(--text-muted)]">{{ jf.column.type }}</span>
              @if (jf.validation.valid) {
                <span class="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  <span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                  <span>Valid JSON{{ jf.validation.summary ? ' · ' + jf.validation.summary : '' }}</span>
                </span>
              } @else {
                <span class="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
                  <span class="h-1.5 w-1.5 rounded-full bg-rose-500"></span>
                  <span>Invalid JSON</span>
                </span>
              }
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              @if (!modalRO) {
                <button
                  type="button"
                  (click)="formatJsonField(jf.column.name, 2)"
                  [disabled]="!jf.validation.valid"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  Format
                </button>
                <button
                  type="button"
                  (click)="formatJsonField(jf.column.name)"
                  [disabled]="!jf.validation.valid"
                  class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  Minify
                </button>
              }
              <button
                type="button"
                (click)="copyField(jf.column.name, jf.draft)"
                class="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--bg-elevated)]"
              >
                @if (copiedKey() === jf.column.name) {
                  <svg lucideCheck [size]="11" class="text-emerald-600 dark:text-emerald-400"></svg>
                  <span>Copied</span>
                } @else {
                  <svg lucideCopy [size]="11"></svg>
                  <span>Copy</span>
                }
              </button>
              <button
                type="button"
                (click)="closeJsonModal()"
                class="rounded bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 dark:text-slate-950"
              >
                Done
              </button>
            </div>
          </div>

          <app-json-code-editor
            [value]="jf.draft.value"
            [dark]="themeService.isDark()"
            [readOnly]="modalRO"
            [showLineNumbers]="true"
            minHeight="18rem"
            maxHeight="62vh"
            [ariaLabel]="jf.column.name + ' expanded JSON editor'"
            (valueChange)="onFieldInput(jf.column.name, $event)"
            (commit)="closeJsonModal()"
            (escapeKey)="closeJsonModal()"
          />

          @if (!jf.validation.valid && jf.validation.error) {
            <div class="border-t border-rose-500/30 bg-rose-500/10 px-4 py-1.5 font-mono text-[11px] text-rose-700 dark:text-rose-300">
              {{ jf.validation.error }}
            </div>
          }
        </div>
      }
    </dialog>
  `,
})
export class RowInspectorComponent {
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);
  readonly themeService = inject(ThemeService);

  private readonly jsonModalRef = viewChild<ElementRef<HTMLDialogElement>>('jsonModal');

  readonly columns = input.required<ResultColumn[]>();
  readonly row = input<unknown[] | null>(null);
  readonly rowNumber = input<number>(0);
  readonly totalPageRows = input<number>(0);
  readonly primaryKey = input<string[]>([]);
  readonly readOnly = input<boolean>(false);
  readonly saving = input<boolean>(false);
  readonly width = input<number>(320);

  readonly closePanel = output<void>();
  readonly navigateRow = output<-1 | 1>();
  readonly saveChanges = output<Record<string, string | null>>();
  readonly widthChange = output<number>();
  readonly widthReset = output<void>();

  readonly fieldFilter = signal('');
  readonly copiedKey = signal<string | null>(null);
  readonly drafts = signal<Record<string, FieldDraft>>({});
  private readonly initialValues = signal<Record<string, string>>({});
  readonly expandedJsonCol = signal<string | null>(null);
  readonly resizingWidth = signal(false);

  private copyTimer: ReturnType<typeof setTimeout> | null = null;
  private dragStartX = 0;
  private dragStartWidth = 320;
  private activeResizePointerId: number | null = null;
  private activeResizeHandle: HTMLElement | null = null;

  readonly jsonFields = computed<Set<string>>(() => {
    const cols = this.columns();
    const row = this.row();
    const set = new Set<string>();
    cols.forEach((col, idx) => {
      const raw = row?.[idx];
      if (/\bjsonb?\b/i.test(col.type)) {
        set.add(col.name);
      } else if (raw !== null && raw !== undefined && typeof raw === 'object') {
        set.add(col.name);
      } else if (typeof raw === 'string' && isJsonContainerString(raw)) {
        set.add(col.name);
      }
    });
    return set;
  });

  readonly expandedJsonField = computed(() => {
    const colName = this.expandedJsonCol();
    const row = this.row();
    if (!colName || !row) {
      return null;
    }
    const cols = this.columns();
    const idx = cols.findIndex((c) => c.name === colName);
    if (idx === -1) {
      return null;
    }
    const column = cols[idx];
    const raw = row[idx];
    const draft = this.getDraft(colName, raw);
    const validation = this.getJsonValidation(draft.value);
    return { column, raw, draft, validation };
  });

  readonly filteredFields = computed(() => {
    const q = this.fieldFilter().trim().toLowerCase();
    const cols = this.columns();
    const vals = this.row() ?? [];
    return cols
      .map((column, idx) => ({ column, raw: vals[idx] }))
      .filter(({ column }) => !q || column.name.toLowerCase().includes(q));
  });

  readonly dirtyMap = computed<Record<string, string | null>>(() => {
    const row = this.row();
    if (!row) {
      return {};
    }
    const cols = this.columns();
    const currentDrafts = this.drafts();
    const initVals = this.initialValues();
    const changes: Record<string, string | null> = {};

    cols.forEach((col, idx) => {
      if (col.isBinary) {
        return;
      }
      const raw = row[idx];
      const origIsNull = raw === null || raw === undefined;
      const origText = origIsNull ? '' : (initVals[col.name] ?? this.rawToText(raw));
      const draft = currentDrafts[col.name];
      if (!draft) {
        return;
      }
      if (draft.isNull !== origIsNull || (!draft.isNull && draft.value !== origText)) {
        changes[col.name] = draft.isNull ? null : draft.value;
      }
    });

    return changes;
  });

  readonly dirtyCount = computed(() => Object.keys(this.dirtyMap()).length);

  readonly hasInvalidDirtyJson = computed(() => {
    const dirty = this.dirtyMap();
    const cols = this.columns();
    for (const col of cols) {
      if (!/\bjsonb?\b/i.test(col.type)) {
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(dirty, col.name)) {
        continue;
      }
      const nextVal = dirty[col.name];
      if (nextVal !== null && !validateJsonText(nextVal).valid) {
        return true;
      }
    }
    return false;
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.activeResizePointerId = null;
      this.activeResizeHandle = null;
      this.resizingWidth.set(false);
      if (this.copyTimer) {
        clearTimeout(this.copyTimer);
      }
    });

    effect(() => {
      this.copiedKey.set(null);
      this.expandedJsonCol.set(null);
      this.jsonModalRef()?.nativeElement.close?.();
      this.initDrafts(this.columns(), this.row());
    });
  }

  private clampWidth(nextWidth: number): number {
    const viewportMax =
      typeof window !== 'undefined' ? Math.max(260, window.innerWidth - 320) : 720;
    const dynamicMax = Math.min(720, viewportMax);
    return Math.min(dynamicMax, Math.max(240, Math.round(nextWidth)));
  }

  startWidthResize(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement | null;
    if (!handle) {
      return;
    }
    this.dragStartX = event.clientX;
    this.dragStartWidth = this.width();
    this.activeResizePointerId = event.pointerId;
    this.activeResizeHandle = handle;
    handle.setPointerCapture?.(event.pointerId);
    this.resizingWidth.set(true);
  }

  onWidthResizeMove(event: PointerEvent): void {
    if (this.activeResizePointerId !== event.pointerId) {
      return;
    }
    const nextWidth = this.clampWidth(this.dragStartWidth + (this.dragStartX - event.clientX));
    this.widthChange.emit(nextWidth);
  }

  stopWidthResize(event: PointerEvent): void {
    if (this.activeResizePointerId !== event.pointerId) {
      return;
    }
    if (this.activeResizeHandle?.hasPointerCapture?.(event.pointerId)) {
      this.activeResizeHandle.releasePointerCapture(event.pointerId);
    }
    this.activeResizePointerId = null;
    this.activeResizeHandle = null;
    this.resizingWidth.set(false);
  }

  onWidthLostCapture(): void {
    this.activeResizePointerId = null;
    this.activeResizeHandle = null;
    this.resizingWidth.set(false);
  }

  onResizeKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.widthChange.emit(this.clampWidth(this.width() + 24));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.widthChange.emit(this.clampWidth(this.width() - 24));
    }
  }

  private initDrafts(cols: ResultColumn[], row: unknown[] | null): void {
    if (!row) {
      this.drafts.set({});
      this.initialValues.set({});
      return;
    }
    const next: Record<string, FieldDraft> = {};
    const nextInit: Record<string, string> = {};
    cols.forEach((col, idx) => {
      const raw = row[idx];
      const isNull = raw === null || raw === undefined;
      let text = isNull ? '' : this.rawToText(raw);
      const shouldPrettyJson =
        !isNull &&
        (/\bjsonb?\b/i.test(col.type) ||
          typeof raw === 'object' ||
          (typeof raw === 'string' && isJsonContainerString(raw)));
      if (shouldPrettyJson) {
        text = tryFormatJson(text, 2) ?? text;
      }
      next[col.name] = { isNull, value: text };
      nextInit[col.name] = text;
    });
    this.drafts.set(next);
    this.initialValues.set(nextInit);
  }

  isJsonField(name: string): boolean {
    return this.jsonFields().has(name);
  }

  getJsonValidation(value: string): JsonValidationResult {
    return validateJsonText(value);
  }

  isFieldReadOnly(col: ResultColumn): boolean {
    return this.readOnly() || !!col.readOnly;
  }

  private isColumnNameReadOnly(colName: string): boolean {
    const col = this.columns().find((c) => c.name === colName);
    return !col || this.isFieldReadOnly(col);
  }

  initJsonValueFromNull(colName: string): void {
    if (this.isColumnNameReadOnly(colName)) {
      return;
    }
    this.drafts.update((curr) => {
      const prev = curr[colName];
      const value = prev?.value?.trim() ? prev.value : '{}';
      return {
        ...curr,
        [colName]: { value, isNull: false },
      };
    });
  }

  formatJsonField(colName: string, indent?: number): void {
    if (this.isColumnNameReadOnly(colName)) {
      return;
    }
    const draft = this.drafts()[colName];
    if (!draft || draft.isNull) {
      return;
    }
    const formatted = tryFormatJson(draft.value, indent);
    if (formatted === null) {
      return;
    }
    this.onFieldInput(colName, formatted);
  }

  openJsonModal(colName: string): void {
    this.expandedJsonCol.set(colName);
    this.jsonModalRef()?.nativeElement.showModal?.();
  }

  closeJsonModal(): void {
    this.jsonModalRef()?.nativeElement.close?.();
    this.expandedJsonCol.set(null);
  }

  onJsonModalClose(): void {
    this.expandedJsonCol.set(null);
  }

  onJsonCommit(): void {
    if (this.dirtyCount() > 0 && !this.readOnly() && !this.saving() && !this.hasInvalidDirtyJson()) {
      this.commitAllChanges();
    }
  }

  isPK(name: string): boolean {
    return this.primaryKey().includes(name);
  }

  isFieldDirty(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.dirtyMap(), name);
  }

  getDraft(colName: string, raw: unknown): FieldDraft {
    const existing = this.drafts()[colName];
    if (existing) {
      return existing;
    }
    const isNull = raw === null || raw === undefined;
    return { isNull, value: isNull ? '' : this.rawToText(raw) };
  }

  isMultilineField(col: ResultColumn, value: string): boolean {
    const t = col.type.toLowerCase();
    if (/text|json|blob/.test(t)) {
      return true;
    }
    return value.includes('\n') || value.length > 80;
  }

  rawToText(raw: unknown): string {
    if (typeof raw === 'string') {
      return raw;
    }
    if (typeof raw === 'number' || typeof raw === 'boolean') {
      return String(raw);
    }
    return JSON.stringify(raw);
  }

  onFieldInput(colName: string, value: string): void {
    if (this.isColumnNameReadOnly(colName)) {
      return;
    }
    this.drafts.update((curr) => ({
      ...curr,
      [colName]: { value, isNull: false },
    }));
  }

  toggleNull(colName: string): void {
    if (this.isColumnNameReadOnly(colName)) {
      return;
    }
    this.drafts.update((curr) => {
      const prev = curr[colName] ?? { value: '', isNull: false };
      return {
        ...curr,
        [colName]: { value: prev.value, isNull: !prev.isNull },
      };
    });
  }

  onInputKeydown(event: KeyboardEvent, colName: string, raw: unknown): void {
    if (event.key === 'Enter') {
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      event.preventDefault();
      if (this.dirtyCount() > 0 && !this.readOnly() && !this.saving()) {
        this.commitAllChanges();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.revertField(colName, raw);
    }
  }

  onTextareaKeydown(event: KeyboardEvent, colName: string, raw: unknown): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (this.dirtyCount() > 0 && !this.readOnly() && !this.saving()) {
        this.commitAllChanges();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.revertField(colName, raw);
    }
  }

  revertField(colName: string, raw: unknown): void {
    const isNull = raw === null || raw === undefined;
    const origText = isNull ? '' : (this.initialValues()[colName] ?? this.rawToText(raw));
    this.drafts.update((curr) => ({
      ...curr,
      [colName]: { isNull, value: origText },
    }));
  }

  resetDrafts(): void {
    this.initDrafts(this.columns(), this.row());
  }

  commitAllChanges(): void {
    if (this.hasInvalidDirtyJson()) {
      return;
    }
    const changes = this.dirtyMap();
    if (Object.keys(changes).length === 0) {
      return;
    }
    this.saveChanges.emit(changes);
  }

  private markCopied(key: string): void {
    this.copiedKey.set(key);
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => this.copiedKey.set(null), 1500);
  }

  copyField(colName: string, draft: FieldDraft): void {
    const text = draft.isNull ? 'NULL' : draft.value;
    this.clipboard.copy(text);
    this.markCopied(colName);
  }

  copyRowJSON(): void {
    const row = this.row();
    if (!row) {
      return;
    }
    const obj: Record<string, unknown> = {};
    const cols = this.columns();
    cols.forEach((col, i) => {
      obj[col.name] = row[i] ?? null;
    });
    this.clipboard.copy(JSON.stringify(obj, null, 2));
    this.markCopied('__row__');
  }
}
