import { TestBed } from '@angular/core/testing';
import { startCompletion } from '@codemirror/autocomplete';
import { vi } from 'vitest';
import { SqlClauseInputComponent } from './sql-clause-input.component';

describe('SqlClauseInputComponent', () => {
  beforeEach(async () => {
    if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: () => [][Symbol.iterator](),
        }) as unknown as DOMRectList;
    }

    await TestBed.configureTestingModule({
      imports: [SqlClauseInputComponent],
    }).compileComponents();
  });

  it('renders SQL syntax highlighting, stays single-line, emits submit/escape, and autocompletes table columns', async () => {
    const fixture = TestBed.createComponent(SqlClauseInputComponent);
    const values: string[] = [];
    let submits = 0;
    let escapes = 0;

    fixture.componentRef.setInput('value', "id > 5 AND status = 'active'");
    fixture.componentRef.setInput('tableName', 'orders');
    fixture.componentRef.setInput('columns', [
      { name: 'id', type: 'bigint', nullable: false },
      { name: 'status', type: 'varchar(32)', nullable: false },
      { name: 'customer_email', type: 'varchar(255)', nullable: true },
    ]);
    fixture.componentRef.setInput('dialect', 'mysql');
    fixture.componentInstance.valueChange.subscribe((v) => values.push(v));
    fixture.componentInstance.submitClause.subscribe(() => submits++);
    fixture.componentInstance.escapeClause.subscribe(() => escapes++);

    fixture.detectChanges();
    await fixture.whenStable();

    const contentEl = fixture.nativeElement.querySelector('.cm-content') as HTMLElement;
    expect(contentEl).toBeTruthy();
    expect(contentEl.textContent).toBe("id > 5 AND status = 'active'");
    // CodeMirror SQL highlighting produces styled spans
    expect(contentEl.querySelectorAll('span').length).toBeGreaterThan(0);

    // Enter emits submitClause when autocomplete is not open
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    expect(submits).toBe(1);

    // Ctrl+Enter also emits submitClause
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
    );
    expect(submits).toBe(2);

    // Escape emits escapeClause
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(escapes).toBe(1);

    // Multi-line text collapses to single line
    fixture.componentInstance.setValue('id > 1\nAND\r\nstatus = "paid"');
    fixture.detectChanges();
    expect(values[values.length - 1]).toBe('id > 1 AND status = "paid"');

    // Trigger autocomplete for current table column prefix
    fixture.componentInstance.setValue('cust');
    fixture.detectChanges();
    const view = (
      fixture.componentInstance as unknown as {
        view: {
          dispatch: (tr: unknown) => void;
          state: { doc: { length: number } };
        };
      }
    ).view;
    view.dispatch({
      selection: { anchor: view.state.doc.length, head: view.state.doc.length },
    });
    startCompletion(view as never);

    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('.cm-tooltip-autocomplete');
      expect(tooltip?.textContent).toContain('customer_email');
    });

    // Escape closes active completion instead of emitting escapeClause
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(escapes).toBe(1);
  });
});
