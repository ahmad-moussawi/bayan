import { Clipboard } from '@angular/cdk/clipboard';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { LucideCheck, LucideCopy } from '@lucide/angular';
import { SqlTokenKind, formatDDLPreview, tokenizeSql } from './sql-preview.utils';

@Component({
  selector: 'app-sql-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [LucideCopy, LucideCheck],
  template: `
    <div
      data-testid="sql-preview"
      class="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]"
    >
      <div class="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-2.5 py-1 text-[10px]">
        <span class="font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {{ label() }}
        </span>
        <button
          type="button"
          data-testid="sql-preview-copy"
          (click)="copySql()"
          class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          @if (copied()) {
            <svg lucideCheck [size]="11" class="text-emerald-600 dark:text-emerald-400"></svg>
            <span>Copied</span>
          } @else {
            <svg lucideCopy [size]="11"></svg>
            <span>Copy</span>
          }
        </button>
      </div>
      <pre
        data-testid="sql-preview-code"
        class="max-h-56 overflow-auto whitespace-pre p-3 font-mono text-[11px] leading-relaxed"
      >@for (tok of tokens(); track $index) {<span [class]="tokenClass(tok.kind)">{{ tok.text }}</span>}</pre>
    </div>
  `,
})
export class SqlPreviewComponent {
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly sql = input.required<string>();
  readonly label = input<string>('SQL Preview');

  readonly copied = signal(false);
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  readonly formattedSql = computed(() => formatDDLPreview(this.sql()));
  readonly tokens = computed(() => tokenizeSql(this.formattedSql()));

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.copyTimer) {
        clearTimeout(this.copyTimer);
      }
    });
  }

  tokenClass(kind: SqlTokenKind): string {
    switch (kind) {
      case 'keyword':
        return 'font-semibold text-blue-700 dark:text-sky-400';
      case 'type':
        return 'font-medium text-purple-700 dark:text-violet-300';
      case 'identifier':
        return 'text-teal-700 dark:text-teal-300';
      case 'string':
        return 'text-emerald-700 dark:text-emerald-300';
      case 'number':
        return 'text-amber-700 dark:text-amber-300';
      case 'comment':
        return 'italic text-[var(--text-muted)]';
      default:
        return 'text-[var(--text-primary)]';
    }
  }

  async copySql(): Promise<void> {
    const text = this.formattedSql();
    let ok = false;

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }

    if (!ok && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      this.hostEl.nativeElement.appendChild(textarea);
      try {
        textarea.focus();
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      } catch {
        ok = false;
      } finally {
        textarea.remove();
      }
    }

    if (!ok) {
      ok = this.clipboard.copy(text);
    }

    if (!ok) {
      return;
    }

    this.copied.set(true);
    if (this.copyTimer) {
      clearTimeout(this.copyTimer);
    }
    this.copyTimer = setTimeout(() => {
      this.copied.set(false);
      this.copyTimer = null;
    }, 1500);
  }
}
