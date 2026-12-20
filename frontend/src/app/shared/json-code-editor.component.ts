import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { indentLess, insertTab } from '@codemirror/commands';
import { StreamLanguage, bracketMatching } from '@codemirror/language';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { minimalSetup } from 'codemirror';

export interface JsonValidationResult {
  valid: boolean;
  error?: string;
  summary?: string;
}

export function validateJsonText(text: string): JsonValidationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { valid: false, error: 'Empty JSON value' };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed === null) {
      return { valid: true, summary: 'null' };
    }
    if (Array.isArray(parsed)) {
      return { valid: true, summary: `${parsed.length} ${parsed.length === 1 ? 'item' : 'items'}` };
    }
    if (typeof parsed === 'object') {
      const count = Object.keys(parsed as Record<string, unknown>).length;
      return { valid: true, summary: `${count} ${count === 1 ? 'key' : 'keys'}` };
    }
    return { valid: true, summary: typeof parsed };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Invalid JSON';
    return { valid: false, error: msg };
  }
}

export function tryFormatJson(text: string, indent?: number): string | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return JSON.stringify(parsed, null, indent);
  } catch {
    return null;
  }
}

export function isJsonContainerString(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }
  const first = trimmed[0];
  if (first !== '{' && first !== '[') {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}

interface JsonStreamState {
  expectKeyStack: boolean[];
}

const jsonStreamLanguage = StreamLanguage.define<JsonStreamState>({
  name: 'json',
  startState: () => ({ expectKeyStack: [] }),
  token(stream, state) {
    if (stream.eatSpace()) {
      return null;
    }

    const ch = stream.peek();
    if (ch === '{') {
      stream.next();
      state.expectKeyStack.push(true);
      return 'brace';
    }
    if (ch === '}') {
      stream.next();
      state.expectKeyStack.pop();
      return 'brace';
    }
    if (ch === '[') {
      stream.next();
      state.expectKeyStack.push(false);
      return 'squareBracket';
    }
    if (ch === ']') {
      stream.next();
      state.expectKeyStack.pop();
      return 'squareBracket';
    }
    if (ch === ':') {
      stream.next();
      if (state.expectKeyStack.length > 0) {
        state.expectKeyStack[state.expectKeyStack.length - 1] = false;
      }
      return 'punctuation';
    }
    if (ch === ',') {
      stream.next();
      if (state.expectKeyStack.length > 0) {
        // Object frames resume expecting a key after ','
        // (we distinguish object frames conservatively via lookahead)
        const rest = stream.string.slice(stream.pos);
        if (/^\s*"(?:\\.|[^"\\])*"\s*:/.test(rest)) {
          state.expectKeyStack[state.expectKeyStack.length - 1] = true;
        }
      }
      return 'punctuation';
    }

    if (ch === '"') {
      stream.next();
      let escaped = false;
      while (!stream.eol()) {
        const next = stream.next();
        if (escaped) {
          escaped = false;
        } else if (next === '\\') {
          escaped = true;
        } else if (next === '"') {
          break;
        }
      }
      const isKey = /^\s*:/.test(stream.string.slice(stream.pos));
      return isKey ? 'propertyName' : 'string';
    }

    if (stream.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) {
      return 'number';
    }
    if (stream.match(/^(?:true|false)\b/)) {
      return 'bool';
    }
    if (stream.match(/^null\b/)) {
      return 'null';
    }

    stream.next();
    return null;
  },
});

const lightJsonTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg-app)',
      color: 'var(--text-primary)',
    },
    '.cm-content': {
      caretColor: 'var(--text-primary)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--bg-subtle)',
      color: 'var(--text-muted)',
      borderRight: '1px solid var(--border-subtle)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-placeholder': {
      color: 'var(--text-muted)',
      fontStyle: 'italic',
    },
  },
  { dark: false }
);

const darkJsonTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'var(--bg-app)',
      color: 'var(--text-primary)',
    },
    '.cm-content': {
      caretColor: 'var(--text-primary)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--bg-subtle)',
      color: 'var(--text-muted)',
      borderRight: '1px solid var(--border-subtle)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-placeholder': {
      color: 'var(--text-muted)',
      fontStyle: 'italic',
    },
  },
  { dark: true }
);

@Component({
  selector: 'app-json-code-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block w-full min-w-0',
  },
  template: `<div #host class="w-full overflow-hidden"></div>`,
  styles: `
    :host ::ng-deep .cm-editor {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      line-height: 1.5;
    }
    :host ::ng-deep .cm-editor.cm-focused {
      outline: none;
    }
    :host ::ng-deep .cm-scroller {
      overflow: auto;
      min-height: var(--json-editor-min-h, 4.5rem);
      max-height: var(--json-editor-max-h, 14rem);
    }
    :host ::ng-deep .cm-content {
      padding: 6px 8px;
    }
  `,
})
export class JsonCodeEditorComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');

  readonly value = input<string>('');
  readonly placeholderText = input<string>('{}');
  readonly ariaLabel = input<string>('JSON editor');
  readonly dark = input<boolean>(false);
  readonly readOnly = input<boolean>(false);
  readonly showLineNumbers = input<boolean>(false);
  readonly minHeight = input<string>('4.5rem');
  readonly maxHeight = input<string>('14rem');

  readonly valueChange = output<string>();
  readonly commit = output<void>();
  readonly escapeKey = output<void>();

  private readonly themeCompartment = new Compartment();
  private readonly readOnlyCompartment = new Compartment();
  private readonly lineNumbersCompartment = new Compartment();
  private readonly placeholderCompartment = new Compartment();
  private readonly ariaCompartment = new Compartment();

  private view: EditorView | null = null;
  private updatingFromEditor = false;

  focus(): void {
    this.view?.focus();
  }

  constructor() {
    afterNextRender(() => {
      const container = this.host().nativeElement;

      const keybindings = Prec.highest(
        keymap.of([
          {
            key: 'Mod-Enter',
            preventDefault: true,
            run: () => {
              this.commit.emit();
              return true;
            },
          },
          {
            key: 'Ctrl-Enter',
            preventDefault: true,
            run: () => {
              this.commit.emit();
              return true;
            },
          },
          {
            key: 'Meta-Enter',
            preventDefault: true,
            run: () => {
              this.commit.emit();
              return true;
            },
          },
          {
            key: 'Escape',
            preventDefault: true,
            run: () => {
              this.escapeKey.emit();
              return true;
            },
          },
          {
            key: 'Tab',
            preventDefault: true,
            run: (view) => (this.readOnly() ? false : insertTab(view)),
            shift: (view) => (this.readOnly() ? false : indentLess(view)),
          },
        ])
      );

      const state = EditorState.create({
        doc: this.value(),
        extensions: [
          keybindings,
          minimalSetup,
          jsonStreamLanguage,
          bracketMatching(),
          closeBrackets(),
          keymap.of([...closeBracketsKeymap]),
          this.lineNumbersCompartment.of(this.showLineNumbers() ? lineNumbers() : []),
          this.readOnlyCompartment.of(this.buildReadOnlyExtension()),
          this.themeCompartment.of(this.buildThemeExtension()),
          this.placeholderCompartment.of(placeholder(this.placeholderText())),
          this.ariaCompartment.of(
            EditorView.contentAttributes.of({ 'aria-label': this.ariaLabel() })
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              this.updatingFromEditor = true;
              this.valueChange.emit(update.state.doc.toString());
              this.updatingFromEditor = false;
            }
          }),
        ],
      });

      this.view = new EditorView({
        state,
        parent: container,
      });
      this.applyDimensions();
    });

    effect(() => {
      this.minHeight();
      this.maxHeight();
      this.applyDimensions();
    });

    effect(() => {
      this.dark();
      if (this.view) {
        this.view.dispatch({
          effects: this.themeCompartment.reconfigure(this.buildThemeExtension()),
        });
      }
    });

    effect(() => {
      this.readOnly();
      if (this.view) {
        this.view.dispatch({
          effects: this.readOnlyCompartment.reconfigure(this.buildReadOnlyExtension()),
        });
      }
    });

    effect(() => {
      this.showLineNumbers();
      if (this.view) {
        this.view.dispatch({
          effects: this.lineNumbersCompartment.reconfigure(
            this.showLineNumbers() ? lineNumbers() : []
          ),
        });
      }
    });

    effect(() => {
      const text = this.placeholderText();
      if (this.view) {
        this.view.dispatch({
          effects: this.placeholderCompartment.reconfigure(placeholder(text)),
        });
      }
    });

    effect(() => {
      const label = this.ariaLabel();
      if (this.view) {
        this.view.dispatch({
          effects: this.ariaCompartment.reconfigure(
            EditorView.contentAttributes.of({ 'aria-label': label })
          ),
        });
      }
    });

    effect(() => {
      const incoming = this.value();
      if (this.view && !this.updatingFromEditor) {
        const current = this.view.state.doc.toString();
        if (incoming !== current) {
          this.view.dispatch({
            changes: { from: 0, to: current.length, insert: incoming },
          });
        }
      }
    });

    this.destroyRef.onDestroy(() => {
      this.view?.destroy();
      this.view = null;
    });
  }

  private applyDimensions(): void {
    const el = this.host()?.nativeElement;
    if (!el) {
      return;
    }
    el.style.setProperty('--json-editor-min-h', this.minHeight());
    el.style.setProperty('--json-editor-max-h', this.maxHeight());
  }

  private buildThemeExtension() {
    return this.dark() ? [oneDark, darkJsonTheme] : lightJsonTheme;
  }

  private buildReadOnlyExtension() {
    const ro = this.readOnly();
    return [EditorState.readOnly.of(ro), EditorView.editable.of(!ro)];
  }
}
