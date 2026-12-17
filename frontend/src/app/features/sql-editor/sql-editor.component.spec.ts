import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SqlEditorComponent } from './sql-editor.component';

describe('SqlEditorComponent', () => {
  beforeEach(async () => {
    if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({ length: 0, item: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }) as unknown as DOMRectList;
    }

    await TestBed.configureTestingModule({
      imports: [SqlEditorComponent],
    }).compileComponents();
  });

  it('emits runQuery on Ctrl+Enter and Meta+Enter without inserting a newline', async () => {
    const fixture = TestBed.createComponent(SqlEditorComponent);
    fixture.componentRef.setInput('value', 'SELECT 1;');
    const emitted: string[] = [];
    fixture.componentInstance.runQuery.subscribe((sql) => emitted.push(sql));

    fixture.detectChanges();
    await fixture.whenStable();

    const contentEl = fixture.nativeElement.querySelector('.cm-content') as HTMLElement;
    expect(contentEl).toBeTruthy();

    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
    );
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true })
    );

    await vi.waitFor(() => {
      expect(emitted).toEqual(['SELECT 1;', 'SELECT 1;']);
    });
    expect(contentEl.textContent).toBe('SELECT 1;');
  });

  it('inserts a tab on Tab and outdents on Shift+Tab instead of moving focus', async () => {
    const fixture = TestBed.createComponent(SqlEditorComponent);
    fixture.componentRef.setInput('value', 'SELECT 1;');
    const values: string[] = [];
    fixture.componentInstance.valueChange.subscribe((sql) => values.push(sql));

    fixture.detectChanges();
    await fixture.whenStable();

    const contentEl = fixture.nativeElement.querySelector('.cm-content') as HTMLElement;
    expect(contentEl).toBeTruthy();

    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    contentEl.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(true);

    await vi.waitFor(() => {
      expect(values[values.length - 1]).toBe('\tSELECT 1;');
    });

    const shiftTabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    contentEl.dispatchEvent(shiftTabEvent);
    expect(shiftTabEvent.defaultPrevented).toBe(true);

    // CodeMirror default indentUnit is 2 spaces vs 4-column tab, so first Shift+Tab steps to 2 spaces.
    await vi.waitFor(() => {
      expect(values[values.length - 1]).toBe('  SELECT 1;');
    });

    const shiftTabEvent2 = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    contentEl.dispatchEvent(shiftTabEvent2);
    expect(shiftTabEvent2.defaultPrevented).toBe(true);

    await vi.waitFor(() => {
      expect(values[values.length - 1]).toBe('SELECT 1;');
    });
  });

  it('supports postgres dialect highlighting and Ctrl+Enter execution', async () => {
    const fixture = TestBed.createComponent(SqlEditorComponent);
    fixture.componentRef.setInput('dialect', 'postgres');
    fixture.componentRef.setInput('value', 'SELECT now();');
    const emitted: string[] = [];
    fixture.componentInstance.runQuery.subscribe((sql) => emitted.push(sql));

    fixture.detectChanges();
    await fixture.whenStable();

    const contentEl = fixture.nativeElement.querySelector('.cm-content') as HTMLElement;
    expect(contentEl.textContent).toBe('SELECT now();');
    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
    );
    await vi.waitFor(() => {
      expect(emitted).toEqual(['SELECT now();']);
    });
  });
});
