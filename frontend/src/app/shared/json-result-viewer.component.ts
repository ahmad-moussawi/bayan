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
  untracked,
} from '@angular/core';
import {
  LucideCheck,
  LucideChevronDown,
  LucideChevronRight,
  LucideChevronsDownUp,
  LucideChevronsUpDown,
  LucideCopy,
} from '@lucide/angular';
import { ResultColumn } from '../core/models/database.model';
import {
  JsonToken,
  formatRowSummary,
  rowsToJsonObjects,
  tokenizeJson,
} from './json-result.utils';

interface RenderedJsonRow {
  index: number;
  keyCount: number;
  summary: string;
  jsonText: string;
  tokens: JsonToken[];
  isLast: boolean;
}

const DEFAULT_VISIBLE_LIMIT = 100;

@Component({
  selector: 'app-json-result-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CdkScrollable,
    LucideCheck,
    LucideChevronDown,
    LucideChevronRight,
    LucideChevronsDownUp,
    LucideChevronsUpDown,
    LucideCopy,
  ],
  host: {
    class: 'flex min-h-0 flex-col overflow-hidden bg-[var(--bg-app)]',
    '[class.flex-1]': '!embedded()',
    '[class.max-h-96]': 'embedded()',
  },
  template: `
    <!-- Slim JSON Toolbar -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
      <div class="flex items-center gap-2">
        <span class="font-medium text-[var(--text-primary)]">
          {{ totalRows() }} {{ totalRows() === 1 ? 'row' : 'rows' }}
        </span>
        @if (hasMoreRows()) {
          <span class="text-[var(--text-muted)]">
            (showing {{ visibleRows().length }} of {{ totalRows() }})
          </span>
        }
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-testid="json-pretty-toggle"
          (click)="togglePretty()"
          [attr.aria-pressed]="pretty()"
          [class.border-[var(--accent)]]="pretty()"
          [class.bg-[var(--accent)]/10]="pretty()"
          [class.text-[var(--accent)]]="pretty()"
          title="Toggle between pretty-printed and compact JSON"
          class="inline-flex h-5 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          {{ pretty() ? 'Pretty' : 'Compact' }}
        </button>

        @if (pretty() && visibleRows().length > 0) {
          <button
            type="button"
            data-testid="json-collapse-all-btn"
            (click)="toggleCollapseAll()"
            [title]="allVisibleCollapsed() ? 'Expand all visible rows' : 'Collapse all visible rows'"
            class="inline-flex h-5 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            @if (allVisibleCollapsed()) {
              <svg lucideChevronsUpDown [size]="11"></svg>
              <span>Expand All</span>
            } @else {
              <svg lucideChevronsDownUp [size]="11"></svg>
              <span>Collapse All</span>
            }
          </button>
        }

        <button
          type="button"
          data-testid="json-copy-all-btn"
          (click)="copyAll()"
          title="Copy all rows as JSON"
          class="inline-flex h-5 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          @if (copiedAll()) {
            <svg lucideCheck [size]="11" class="text-emerald-600 dark:text-emerald-400"></svg>
            <span>Copied</span>
          } @else {
            <svg lucideCopy [size]="11"></svg>
            <span>Copy JSON</span>
          }
        </button>
      </div>
    </div>

    <!-- Scrollable JSON Body -->
    <div cdkScrollable class="min-h-0 flex-auto overflow-auto p-3 font-mono text-xs">
      @if (totalRows() === 0) {
        <div class="space-y-1.5">
          <div class="text-[var(--text-muted)]">[]</div>
          <p class="font-sans text-xs text-[var(--text-muted)]">{{ emptyMessage() }}</p>
        </div>
      } @else {
        <div class="text-[var(--text-muted)]">[</div>

        <div class="space-y-1 py-1 pl-2">
          @for (row of visibleRows(); track row.index) {
            @let collapsed = pretty() && isCollapsed(row.index);
            @let selected = selectedRowIndex() === row.index;
            <div
              data-testid="json-row-item"
              (click)="rowSelect.emit(row.index)"
              [class.bg-[var(--accent)]/8]="selected"
              [class.border-[var(--accent)]/45]="selected"
              [class.border-transparent]="!selected"
              class="group flex items-start gap-2 rounded border px-2 py-1 transition-colors hover:bg-[var(--bg-panel)]/80"
            >
              <!-- Gutter: Index + Collapse Toggle -->
              <div class="flex shrink-0 items-center gap-1 pt-0.5 text-[10px] text-[var(--text-muted)] select-none">
                <span class="min-w-6 text-right tabular-nums">{{ row.index + 1 }}</span>
                @if (pretty()) {
                  <button
                    type="button"
                    data-testid="json-row-toggle"
                    (click)="toggleRowCollapse($event, row.index)"
                    [attr.aria-expanded]="!collapsed"
                    [attr.aria-label]="collapsed ? 'Expand row ' + (row.index + 1) : 'Collapse row ' + (row.index + 1)"
                    class="inline-flex h-4 w-4 items-center justify-center rounded hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    @if (collapsed) {
                      <svg lucideChevronRight [size]="12"></svg>
                    } @else {
                      <svg lucideChevronDown [size]="12"></svg>
                    }
                  </button>
                }
              </div>

              <!-- Row JSON Content -->
              @if (collapsed) {
                <button
                  type="button"
                  (click)="toggleRowCollapse($event, row.index)"
                  class="flex min-w-0 flex-1 items-center gap-2 text-left leading-5"
                >
                  <span class="truncate text-[var(--text-primary)]">{{ row.summary }}</span>
                  <span class="shrink-0 rounded bg-[var(--bg-elevated)] px-1.5 py-0 font-sans text-[10px] text-[var(--text-muted)]">
                    {{ row.keyCount }} {{ row.keyCount === 1 ? 'key' : 'keys' }}
                  </span>
                  @if (!row.isLast) {
                    <span class="text-[var(--text-muted)]">,</span>
                  }
                </button>
              } @else {
                <pre class="m-0 min-w-0 flex-1 whitespace-pre-wrap break-all leading-5">@for (tok of row.tokens; track $index) {<span [class]="tokenClass(tok.kind)">{{ tok.text }}</span>}@if (!row.isLast) {<span class="text-[var(--text-muted)]">,</span>}</pre>
              }

              <!-- Per-row Copy Button -->
              <button
                type="button"
                data-testid="json-copy-row-btn"
                (click)="copyRow($event, row)"
                [attr.aria-label]="'Copy row ' + (row.index + 1) + ' as JSON'"
                title="Copy row JSON"
                class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:opacity-100 group-hover:opacity-100"
                [class.opacity-0]="copiedRowIndex() !== row.index"
                [class.opacity-100]="copiedRowIndex() === row.index"
              >
                @if (copiedRowIndex() === row.index) {
                  <svg lucideCheck [size]="12" class="text-emerald-600 dark:text-emerald-400"></svg>
                } @else {
                  <svg lucideCopy [size]="12"></svg>
                }
              </button>
            </div>
          }

          @if (hasMoreRows()) {
            <div class="flex flex-wrap items-center gap-2 px-2 py-2 font-sans text-xs text-[var(--text-muted)]">
              <span>{{ remainingRows() }} more {{ remainingRows() === 1 ? 'row' : 'rows' }} hidden</span>
              <button
                type="button"
                data-testid="json-show-more-btn"
                (click)="showMore()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                Show {{ nextBatchCount() }} more
              </button>
              <button
                type="button"
                data-testid="json-show-all-btn"
                (click)="showAll()"
                class="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                Show all ({{ totalRows() }})
              </button>
            </div>
          }
        </div>

        <div class="text-[var(--text-muted)]">]</div>
      }
    </div>
  `,
})
export class JsonResultViewerComponent {
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);

  readonly columns = input.required<ResultColumn[]>();
  readonly rows = input.required<unknown[][]>();
  readonly selectedRowIndex = input<number | null>(null);
  readonly emptyMessage = input<string>('No rows found.');
  readonly embedded = input<boolean>(false);

  readonly rowSelect = output<number>();

  readonly pretty = signal(true);
  readonly collapsedRows = signal<Set<number>>(new Set());
  readonly visibleLimit = signal(DEFAULT_VISIBLE_LIMIT);
  readonly copiedAll = signal(false);
  readonly copiedRowIndex = signal<number | null>(null);

  private copyAllTimer: ReturnType<typeof setTimeout> | null = null;
  private copyRowTimer: ReturnType<typeof setTimeout> | null = null;

  readonly jsonObjects = computed<Record<string, unknown>[]>(() =>
    rowsToJsonObjects(this.columns(), this.rows())
  );

  readonly totalRows = computed(() => this.jsonObjects().length);

  readonly visibleRows = computed<RenderedJsonRow[]>(() => {
    const objs = this.jsonObjects();
    const limit = this.visibleLimit();
    const count = Math.min(objs.length, limit);
    const indent = this.pretty() ? 2 : undefined;
    const out: RenderedJsonRow[] = [];

    for (let i = 0; i < count; i++) {
      const obj = objs[i];
      const jsonText = JSON.stringify(obj, null, indent);
      out.push({
        index: i,
        keyCount: Object.keys(obj).length,
        summary: formatRowSummary(obj),
        jsonText,
        tokens: tokenizeJson(jsonText),
        isLast: i === objs.length - 1,
      });
    }
    return out;
  });

  readonly hasMoreRows = computed(() => this.totalRows() > this.visibleLimit());
  readonly remainingRows = computed(() => Math.max(0, this.totalRows() - this.visibleLimit()));
  readonly nextBatchCount = computed(() => Math.min(DEFAULT_VISIBLE_LIMIT, this.remainingRows()));

  readonly allVisibleCollapsed = computed(() => {
    const vis = this.visibleRows();
    if (vis.length === 0) {
      return false;
    }
    const collapsed = this.collapsedRows();
    return vis.every((row) => collapsed.has(row.index));
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copyAllTimer) {
        clearTimeout(this.copyAllTimer);
      }
      if (this.copyRowTimer) {
        clearTimeout(this.copyRowTimer);
      }
    });

    effect(() => {
      this.rows();
      untracked(() => {
        this.visibleLimit.set(DEFAULT_VISIBLE_LIMIT);
        this.collapsedRows.set(new Set());
      });
    });
  }

  tokenClass(kind: JsonToken['kind']): string {
    switch (kind) {
      case 'key':
        return 'font-medium text-indigo-700 dark:text-sky-300';
      case 'string':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'number':
        return 'text-amber-700 dark:text-amber-300';
      case 'boolean':
        return 'font-medium text-violet-700 dark:text-violet-300';
      case 'null':
        return 'italic text-rose-600 dark:text-rose-400';
      case 'punct':
        return 'text-[var(--text-muted)]';
      default:
        return '';
    }
  }

  isCollapsed(index: number): boolean {
    return this.collapsedRows().has(index);
  }

  togglePretty(): void {
    this.pretty.update((p) => !p);
  }

  toggleRowCollapse(event: Event, index: number): void {
    event.stopPropagation();
    this.collapsedRows.update((curr) => {
      const next = new Set(curr);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  toggleCollapseAll(): void {
    const vis = this.visibleRows();
    if (this.allVisibleCollapsed()) {
      this.collapsedRows.set(new Set());
    } else {
      const next = new Set<number>();
      for (const row of vis) {
        next.add(row.index);
      }
      this.collapsedRows.set(next);
    }
  }

  showMore(): void {
    this.visibleLimit.update((curr) => curr + DEFAULT_VISIBLE_LIMIT);
  }

  showAll(): void {
    this.visibleLimit.set(this.totalRows());
  }

  copyAll(): void {
    const indent = this.pretty() ? 2 : undefined;
    const text = JSON.stringify(this.jsonObjects(), null, indent);
    this.clipboard.copy(text);
    this.copiedAll.set(true);
    if (this.copyAllTimer) {
      clearTimeout(this.copyAllTimer);
    }
    this.copyAllTimer = setTimeout(() => this.copiedAll.set(false), 1500);
  }

  copyRow(event: Event, row: RenderedJsonRow): void {
    event.stopPropagation();
    this.clipboard.copy(row.jsonText);
    this.copiedRowIndex.set(row.index);
    if (this.copyRowTimer) {
      clearTimeout(this.copyRowTimer);
    }
    this.copyRowTimer = setTimeout(() => this.copiedRowIndex.set(null), 1500);
  }
}
