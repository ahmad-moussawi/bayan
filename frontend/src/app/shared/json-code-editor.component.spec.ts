import { TestBed } from '@angular/core/testing';
import {
  JsonCodeEditorComponent,
  isJsonContainerString,
  tryFormatJson,
  validateJsonText,
} from './json-code-editor.component';

describe('json-code-editor helpers', () => {
  it('validates JSON text and computes concise summaries', () => {
    expect(validateJsonText('')).toMatchObject({ valid: false });
    expect(validateJsonText('{bad')).toMatchObject({ valid: false });
    expect(validateJsonText('{"a":1,"b":2}')).toEqual({ valid: true, summary: '2 keys' });
    expect(validateJsonText('[1]')).toEqual({ valid: true, summary: '1 item' });
    expect(validateJsonText('null')).toEqual({ valid: true, summary: 'null' });
    expect(validateJsonText('"hi"')).toEqual({ valid: true, summary: 'string' });
  });

  it('formats and detects JSON container strings safely', () => {
    expect(tryFormatJson('{"a":1}', 2)).toBe('{\n  "a": 1\n}');
    expect(tryFormatJson('{\n  "a": 1\n}')).toBe('{"a":1}');
    expect(tryFormatJson('{bad', 2)).toBeNull();
    expect(isJsonContainerString('{"a":1}')).toBe(true);
    expect(isJsonContainerString('[1,2]')).toBe(true);
    expect(isJsonContainerString('"just a string"')).toBe(false);
    expect(isJsonContainerString('{invalid')).toBe(false);
  });
});

describe('JsonCodeEditorComponent', () => {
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
      imports: [JsonCodeEditorComponent],
    }).compileComponents();
  });

  it('renders highlighted JSON and emits commit and escapeKey', async () => {
    const fixture = TestBed.createComponent(JsonCodeEditorComponent);
    let commits = 0;
    let escapes = 0;
    fixture.componentRef.setInput('value', '{\n  "name": "Bayan",\n  "count": 3,\n  "active": true\n}');
    fixture.componentInstance.commit.subscribe(() => commits++);
    fixture.componentInstance.escapeKey.subscribe(() => escapes++);

    fixture.detectChanges();
    await fixture.whenStable();

    const contentEl = fixture.nativeElement.querySelector('.cm-content') as HTMLElement;
    expect(contentEl).toBeTruthy();
    expect(contentEl.textContent).toContain('"name": "Bayan"');
    expect(contentEl.querySelectorAll('span').length).toBeGreaterThan(0);

    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
    );
    expect(commits).toBe(1);

    contentEl.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    expect(escapes).toBe(1);

    fixture.componentRef.setInput('readOnly', true);
    fixture.detectChanges();
    expect(contentEl.getAttribute('contenteditable')).toBe('false');
  });
});
