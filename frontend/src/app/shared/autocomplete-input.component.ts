import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';

export interface AutocompleteOption {
  value: string;
  detail?: string;
  badge?: string;
}

@Component({
  selector: 'app-autocomplete-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="relative">
      <input
        type="text"
        autocomplete="off"
        spellcheck="false"
        [attr.name]="inputName() || null"
        [attr.data-testid]="testId() || null"
        [value]="value()"
        [placeholder]="placeholder()"
        [required]="required()"
        role="combobox"
        aria-autocomplete="list"
        [attr.aria-expanded]="dropdownVisible()"
        (focus)="onFocus()"
        (blur)="onBlur()"
        (input)="onInput($any($event.target).value)"
        (keydown)="onKeydown($event)"
        class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
      />

      @if (dropdownVisible()) {
        <ul
          role="listbox"
          [attr.data-testid]="testId() ? testId() + '-listbox' : null"
          class="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] p-1 text-xs shadow-[var(--shadow-popover)]"
        >
          @for (opt of filteredOptions(); track opt.value; let idx = $index) {
            <li>
              <button
                type="button"
                role="option"
                [attr.aria-selected]="highlightedIndex() === idx"
                [class.bg-[var(--bg-elevated)]]="highlightedIndex() === idx"
                (mousedown)="$event.preventDefault(); selectOption(opt)"
                (mouseenter)="highlightedIndex.set(idx)"
                class="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
              >
                <span class="flex min-w-0 items-center gap-1.5">
                  <span class="truncate font-mono text-[11px] font-medium text-[var(--text-primary)]">
                    {{ opt.value }}
                  </span>
                  @if (opt.badge) {
                    <span class="shrink-0 rounded bg-blue-500/15 px-1 py-0 text-[9px] font-bold text-blue-700 dark:text-sky-300">
                      {{ opt.badge }}
                    </span>
                  }
                </span>
                @if (opt.detail) {
                  <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                    {{ opt.detail }}
                  </span>
                }
              </button>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class AutocompleteInputComponent {
  readonly value = input<string>('');
  readonly options = input<readonly AutocompleteOption[]>([]);
  readonly multiComma = input<boolean>(false);
  readonly placeholder = input<string>('');
  readonly required = input<boolean>(false);
  readonly inputName = input<string>('');
  readonly testId = input<string>('');

  readonly valueChange = output<string>();
  readonly optionSelected = output<AutocompleteOption>();

  readonly open = signal(false);
  readonly highlightedIndex = signal(0);

  readonly filteredOptions = computed(() => {
    const opts = this.options();
    if (opts.length === 0) {
      return [];
    }
    const raw = this.value() ?? '';
    let query = '';
    const chosen = new Set<string>();

    if (this.multiComma()) {
      const parts = raw.split(',');
      for (let i = 0; i < parts.length - 1; i++) {
        const tok = parts[i].trim().toLowerCase();
        if (tok) {
          chosen.add(tok);
        }
      }
      query = (parts[parts.length - 1] ?? '').trim().toLowerCase();
    } else {
      query = raw.trim().toLowerCase();
    }

    const prefixMatches: AutocompleteOption[] = [];
    const substringMatches: AutocompleteOption[] = [];
    for (const opt of opts) {
      const lower = opt.value.toLowerCase();
      if (this.multiComma() && chosen.has(lower)) {
        continue;
      }
      if (!query || lower.startsWith(query)) {
        prefixMatches.push(opt);
      } else if (lower.includes(query)) {
        substringMatches.push(opt);
      }
    }
    return [...prefixMatches, ...substringMatches];
  });

  readonly dropdownVisible = computed(
    () => this.open() && this.filteredOptions().length > 0
  );

  onFocus(): void {
    this.open.set(true);
    this.highlightedIndex.set(0);
  }

  onBlur(): void {
    this.open.set(false);
  }

  onInput(next: string): void {
    this.valueChange.emit(next);
    this.open.set(true);
    this.highlightedIndex.set(0);
  }

  onKeydown(event: KeyboardEvent): void {
    const list = this.filteredOptions();
    if (event.key === 'ArrowDown') {
      if (list.length === 0) {
        return;
      }
      event.preventDefault();
      if (!this.open()) {
        this.open.set(true);
        this.highlightedIndex.set(0);
      } else {
        this.highlightedIndex.update((i) => (i + 1) % list.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      if (list.length === 0) {
        return;
      }
      event.preventDefault();
      if (!this.open()) {
        this.open.set(true);
        this.highlightedIndex.set(list.length - 1);
      } else {
        this.highlightedIndex.update((i) => (i - 1 + list.length) % list.length);
      }
      return;
    }
    if (event.key === 'Enter' && this.dropdownVisible()) {
      const idx = Math.min(this.highlightedIndex(), list.length - 1);
      const target = list[idx];
      if (target) {
        event.preventDefault();
        this.selectOption(target);
      }
      return;
    }
    if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.open.set(false);
    }
  }

  selectOption(opt: AutocompleteOption): void {
    let nextValue = opt.value;
    if (this.multiComma()) {
      const parts = (this.value() ?? '').split(',');
      const prefix = parts
        .slice(0, -1)
        .map((p) => p.trim())
        .filter(Boolean);
      prefix.push(opt.value);
      nextValue = prefix.join(', ');
    }
    this.valueChange.emit(nextValue);
    this.optionSelected.emit(opt);
    this.open.set(false);
    this.highlightedIndex.set(0);
  }
}
