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
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheck,
  LucideChevronLeft,
  LucideChevronRight,
  LucideCopy,
  LucideRotateCcw,
  LucideSave,
  LucideSearch,
  LucideX,
} from '@lucide/angular';
import { ResultColumn } from '../../core/models/database.model';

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
    LucideChevronLeft,
    LucideChevronRight,
    LucideCopy,
    LucideCheck,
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
            <div class="px-2.5 py-1.5">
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

                <div class="flex shrink-0 items-center gap-1">
                  @if (!readOnly() && !item.column.isBinary) {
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
              } @else if (isMultilineField(item.column, draft.value)) {
                <textarea
                  [id]="'insp-f-' + idx"
                  [value]="draft.isNull ? '' : draft.value"
                  (input)="onFieldInput(item.column.name, $any($event.target).value)"
                  (keydown)="onTextareaKeydown($event, item.column.name, item.raw)"
                  [readOnly]="readOnly()"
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
                  [readOnly]="readOnly()"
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
                [disabled]="saving()"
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
  `,
})
export class RowInspectorComponent {
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);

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
  readonly resizingWidth = signal(false);

  private dragStartX = 0;
  private dragStartWidth = 320;
  private activeResizePointerId: number | null = null;
  private activeResizeHandle: HTMLElement | null = null;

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
    const changes: Record<string, string | null> = {};

    cols.forEach((col, idx) => {
      if (col.isBinary) {
        return;
      }
      const raw = row[idx];
      const origIsNull = raw === null || raw === undefined;
      const origText = origIsNull ? '' : this.rawToText(raw);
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

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.activeResizePointerId = null;
      this.activeResizeHandle = null;
      this.resizingWidth.set(false);
    });

    effect(() => {
      this.copiedKey.set(null);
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
      return;
    }
    const next: Record<string, FieldDraft> = {};
    cols.forEach((col, idx) => {
      const raw = row[idx];
      const isNull = raw === null || raw === undefined;
      next[col.name] = {
        isNull,
        value: isNull ? '' : this.rawToText(raw),
      };
    });
    this.drafts.set(next);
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
    this.drafts.update((curr) => ({
      ...curr,
      [colName]: { value, isNull: false },
    }));
  }

  toggleNull(colName: string): void {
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

  private revertField(colName: string, raw: unknown): void {
    const isNull = raw === null || raw === undefined;
    this.drafts.update((curr) => ({
      ...curr,
      [colName]: { isNull, value: isNull ? '' : this.rawToText(raw) },
    }));
  }

  resetDrafts(): void {
    this.initDrafts(this.columns(), this.row());
  }

  commitAllChanges(): void {
    const changes = this.dirtyMap();
    if (Object.keys(changes).length === 0) {
      return;
    }
    this.saveChanges.emit(changes);
  }

  copyField(colName: string, draft: FieldDraft): void {
    const text = draft.isNull ? 'NULL' : draft.value;
    this.clipboard.copy(text);
    this.copiedKey.set(colName);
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
    this.copiedKey.set('__row__');
  }
}
