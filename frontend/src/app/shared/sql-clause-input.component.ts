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
import {
  Completion,
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
  completionStatus,
} from '@codemirror/autocomplete';
import { MariaSQL, MySQL, PostgreSQL, SQLNamespace, SQLite, sql } from '@codemirror/lang-sql';
import { bracketMatching } from '@codemirror/language';
import { Compartment, EditorState, Prec, Transaction } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, placeholder, tooltips } from '@codemirror/view';
import { minimalSetup } from 'codemirror';
import { ColumnInfo } from '../core/models/database.model';

const transparentLightClauseTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'transparent',
      color: 'var(--text-primary)',
    },
    '.cm-content': {
      caretColor: 'var(--text-primary)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-placeholder': {
      color: 'var(--text-muted)',
    },
  },
  { dark: false }
);

const transparentDarkClauseTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: 'transparent',
      color: 'var(--text-primary)',
    },
    '.cm-content': {
      caretColor: 'var(--text-primary)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-placeholder': {
      color: 'var(--text-muted)',
    },
  },
  { dark: true }
);

@Component({
  selector: 'app-sql-clause-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block min-w-0 flex-1 overflow-hidden',
  },
  template: `<div #host class="w-full overflow-hidden"></div>`,
  styles: `
    :host ::ng-deep .cm-editor {
      background: transparent;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      line-height: 1.45;
    }
    :host ::ng-deep .cm-editor.cm-focused {
      outline: none;
    }
    :host ::ng-deep .cm-scroller {
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
    }
    :host ::ng-deep .cm-scroller::-webkit-scrollbar {
      display: none;
    }
    :host ::ng-deep .cm-content {
      padding: 1px 0;
      min-height: 18px;
      white-space: pre;
    }
    :host ::ng-deep .cm-line {
      padding: 0;
    }
  `,
})
export class SqlClauseInputComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');

  readonly value = input<string>('');
  readonly placeholderText = input<string>('');
  readonly ariaLabel = input<string>('SQL expression');
  readonly dark = input<boolean>(false);
  readonly dialect = input<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>('mysql');
  readonly tableName = input<string>('');
  readonly columns = input<ColumnInfo[]>([]);
  readonly editorSchema = input<Record<string, readonly string[]>>({});

  readonly valueChange = output<string>();
  readonly submitClause = output<void>();
  readonly escapeClause = output<void>();

  private readonly themeCompartment = new Compartment();
  private readonly sqlCompartment = new Compartment();
  private readonly placeholderCompartment = new Compartment();
  private readonly ariaCompartment = new Compartment();

  private view: EditorView | null = null;
  private updatingFromEditor = false;

  focus(): void {
    if (!this.view) {
      return;
    }
    const len = this.view.state.doc.length;
    this.view.focus();
    this.view.dispatch({
      selection: { anchor: len, head: len },
    });
  }

  setValue(next: string): void {
    const normalized = next.replace(/\r?\n/g, ' ');
    if (this.view) {
      const current = this.view.state.doc.toString();
      if (normalized !== current) {
        this.view.dispatch({
          changes: { from: 0, to: current.length, insert: normalized },
        });
        return;
      }
    }
    this.valueChange.emit(normalized);
  }

  constructor() {
    afterNextRender(() => {
      const container = this.host().nativeElement;

      const singleLineFilter = EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged) {
          return tr;
        }
        let hasNewline = false;
        tr.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
          if (inserted.lines > 1) {
            hasNewline = true;
          }
        });
        if (!hasNewline) {
          return tr;
        }
        const replacementChanges: { from: number; to: number; insert: string }[] = [];
        tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
          replacementChanges.push({
            from: fromA,
            to: toA,
            insert: inserted.toString().replace(/\r?\n/g, ' '),
          });
        });
        return tr.startState.update({
          changes: replacementChanges,
          selection: tr.selection,
          userEvent: tr.annotation(Transaction.userEvent),
        });
      });

      const keybindings = Prec.highest(
        keymap.of([
          {
            key: 'Enter',
            preventDefault: true,
            run: (view) => {
              if (completionStatus(view.state) === 'active') {
                return acceptCompletion(view);
              }
              this.submitClause.emit();
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            preventDefault: true,
            run: (view) => {
              if (completionStatus(view.state) === 'active') {
                closeCompletion(view);
              }
              this.submitClause.emit();
              return true;
            },
          },
          {
            key: 'Ctrl-Enter',
            preventDefault: true,
            run: (view) => {
              if (completionStatus(view.state) === 'active') {
                closeCompletion(view);
              }
              this.submitClause.emit();
              return true;
            },
          },
          {
            key: 'Meta-Enter',
            preventDefault: true,
            run: (view) => {
              if (completionStatus(view.state) === 'active') {
                closeCompletion(view);
              }
              this.submitClause.emit();
              return true;
            },
          },
          {
            key: 'Escape',
            preventDefault: true,
            run: (view) => {
              if (completionStatus(view.state) === 'active') {
                return closeCompletion(view);
              }
              this.escapeClause.emit();
              return true;
            },
          },
        ])
      );

      const tooltipParent = typeof document !== 'undefined' ? document.body : undefined;

      const state = EditorState.create({
        doc: this.value().replace(/\r?\n/g, ' '),
        extensions: [
          keybindings,
          singleLineFilter,
          minimalSetup,
          bracketMatching(),
          closeBrackets(),
          keymap.of([...closeBracketsKeymap, ...completionKeymap]),
          autocompletion({ activateOnTyping: true, icons: false }),
          tooltips({ parent: tooltipParent }),
          this.sqlCompartment.of(this.buildSqlExtension()),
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
      this.dialect();
      this.tableName();
      this.columns();
      this.editorSchema();
      if (this.view) {
        this.view.dispatch({
          effects: this.sqlCompartment.reconfigure(this.buildSqlExtension()),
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
      const incoming = this.value().replace(/\r?\n/g, ' ');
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

  private buildThemeExtension() {
    return this.dark() ? [oneDark, transparentDarkClauseTheme] : transparentLightClauseTheme;
  }

  private buildSqlExtension() {
    const dialectName = this.dialect();
    const dialectObj =
      dialectName === 'postgres'
        ? PostgreSQL
        : dialectName === 'mariadb'
          ? MariaSQL
          : dialectName === 'sqlite'
            ? SQLite
            : MySQL;

    const schemaMap: Record<string, SQLNamespace> = { ...this.editorSchema() };
    const cols = this.columns();
    const activeTable = this.tableName() || '__current__';
    if (cols.length > 0) {
      const colCompletions: Completion[] = cols.map((col) => ({
        label: col.name,
        type: 'property',
        detail: col.type,
        boost: 5,
      }));
      schemaMap[activeTable] = colCompletions;
    }

    return sql({
      dialect: dialectObj,
      schema: schemaMap,
      defaultTable: cols.length > 0 ? activeTable : undefined,
      upperCaseKeywords: true,
    });
  }
}
