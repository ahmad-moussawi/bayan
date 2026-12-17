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
import { indentLess, insertTab } from '@codemirror/commands';
import { MariaSQL, MySQL, PostgreSQL, SQLite, sql } from '@codemirror/lang-sql';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';

const lightEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#ffffff',
      color: '#0f172a',
    },
    '.cm-gutters': {
      backgroundColor: '#f8fafc',
      color: '#64748b',
      borderRight: '1px solid #e2e8f0',
    },
  },
  { dark: false }
);

@Component({
  selector: 'app-sql-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      #host
      class="h-full w-full overflow-hidden rounded-md border border-[var(--border-subtle)] text-sm"
    ></div>
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
    }
    :host ::ng-deep .cm-editor {
      height: 100%;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
    }
    :host ::ng-deep .cm-scroller {
      overflow: auto;
    }
  `,
})
export class SqlEditorComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('host');

  readonly value = input<string>('');
  readonly dark = input<boolean>(false);
  readonly schema = input<Record<string, readonly string[]>>({});
  readonly dialect = input<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>('mysql');
  readonly valueChange = output<string>();
  readonly runQuery = output<string>();

  private readonly themeCompartment = new Compartment();
  private readonly sqlCompartment = new Compartment();
  private view: EditorView | null = null;
  private updatingFromEditor = false;

  constructor() {
    afterNextRender(() => {
      const container = this.host().nativeElement;

      const runQueryBinding = (editorView: EditorView) => {
        this.runQuery.emit(editorView.state.doc.toString());
        return true;
      };

      const state = EditorState.create({
        doc: this.value(),
        extensions: [
          Prec.highest(
            keymap.of([
              { key: 'Mod-Enter', preventDefault: true, run: runQueryBinding },
              { key: 'Ctrl-Enter', preventDefault: true, run: runQueryBinding },
              { key: 'Meta-Enter', preventDefault: true, run: runQueryBinding },
            ])
          ),
          basicSetup,
          keymap.of([
            {
              key: 'Tab',
              preventDefault: true,
              run: insertTab,
              shift: indentLess,
            },
          ]),
          this.sqlCompartment.of(this.buildSqlExtension()),
          this.themeCompartment.of(this.dark() ? oneDark : lightEditorTheme),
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
      const isDark = this.dark();
      if (this.view) {
        this.view.dispatch({
          effects: this.themeCompartment.reconfigure(
            isDark ? oneDark : lightEditorTheme
          ),
        });
      }
    });

    effect(() => {
      this.schema();
      this.dialect();
      if (this.view) {
        this.view.dispatch({
          effects: this.sqlCompartment.reconfigure(this.buildSqlExtension()),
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

  private buildSqlExtension() {
    const dialectName = this.dialect();
    return sql({
      dialect:
        dialectName === 'postgres'
          ? PostgreSQL
          : dialectName === 'mariadb'
            ? MariaSQL
            : dialectName === 'sqlite'
              ? SQLite
              : MySQL,
      schema: this.schema(),
      upperCaseKeywords: true,
    });
  }
}
