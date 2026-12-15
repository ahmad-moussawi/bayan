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
});
