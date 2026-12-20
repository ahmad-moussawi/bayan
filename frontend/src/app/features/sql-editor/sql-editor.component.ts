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
import { extractRunnableSql } from './sql-statement.utils';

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
  readonly runAllQuery = output<string>();
  readonly hasSelectionChange = output<boolean>();

  private readonly themeCompartment = new Compartment();
  private readonly sqlCompartment = new Compartment();
  private view: EditorView | null = null;
  private updatingFromEditor = false;
  private lastHasSelection = false;

  getExecutableSql(): string {
    if (!this.view) {
      return extractRunnableSql(this.value(), 0, 0, this.dialect());
    }
    const sel = this.view.state.selection.main;
    return extractRunnableSql(this.view.state.doc.toString(), sel.from, sel.to, this.dialect());
  }

  constructor() {
    afterNextRender(() => {
      const container = this.host().nativeElement;

      const runQueryBinding = () => {
        this.runQuery.emit(this.getExecutableSql());
        return true;
      };

      const runAllQueryBinding = (editorView: EditorView) => {
        this.runAllQuery.emit(editorView.state.doc.toString());
        return true;
      };

      const state = EditorState.create({
        doc: this.value(),
        extensions: [
          Prec.highest(
            keymap.of([
              { key: 'Mod-Shift-Enter', preventDefault: true, run: runAllQueryBinding },
              { key: 'Ctrl-Shift-Enter', preventDefault: true, run: runAllQueryBinding },
              { key: 'Meta-Shift-Enter', preventDefault: true, run: runAllQueryBinding },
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
            if (update.selectionSet || update.docChanged) {
              const sel = update.state.selection.main;
              const hasSel =
                sel.from !== sel.to &&
                update.state.doc.sliceString(sel.from, sel.to).trim().length > 0;
              if (hasSel !== this.lastHasSelection) {
                this.lastHasSelection = hasSel;
                this.hasSelectionChange.emit(hasSel);
              }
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
