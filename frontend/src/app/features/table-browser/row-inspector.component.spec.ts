import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { RowInspectorComponent } from './row-inspector.component';

describe('RowInspectorComponent', () => {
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
      imports: [RowInspectorComponent],
      providers: [{ provide: Clipboard, useValue: { copy: vi.fn().mockReturnValue(true) } }],
    }).compileComponents();
  });

  it('hides NULL and Copy field actions until hovered', async () => {
    const fixture = TestBed.createComponent(RowInspectorComponent);
    fixture.componentRef.setInput('columns', [
      { name: 'id', type: 'bigint' },
      { name: 'name', type: 'varchar(100)' },
    ]);
    fixture.componentRef.setInput('row', [1, 'Alice']);
    fixture.detectChanges();
    await fixture.whenStable();

    const el: HTMLElement = fixture.nativeElement;
    const actions = el.querySelectorAll('[data-testid="inspector-field-actions"]');
    expect(actions.length).toBe(2);
    actions.forEach((node) => {
      expect(node.classList.contains('opacity-0')).toBe(true);
      expect(node.classList.contains('group-hover:opacity-100')).toBe(true);
      expect(node.classList.contains('pointer-events-none')).toBe(true);
    });
  });

  it('pretty-prints JSON without dirtying, validates edits, formats/minifies, and opens expanded modal', async () => {
    const fixture = TestBed.createComponent(RowInspectorComponent);
    const saved: Record<string, string | null>[] = [];
    fixture.componentInstance.saveChanges.subscribe((c) => saved.push(c));

    fixture.componentRef.setInput('columns', [
      { name: 'id', type: 'bigint' },
      { name: 'meta', type: 'jsonb' },
      { name: 'payload_text', type: 'text' },
    ]);
    fixture.componentRef.setInput('row', [1, '{"paid":true,"total":42}', '{"tag":"vip"}']);
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    const el: HTMLElement = fixture.nativeElement;

    // Both jsonb column and JSON-object text column use CodeMirror JSON editor
    expect(el.querySelectorAll('[data-testid="inspector-json-field"]').length).toBe(2);
    expect(comp.drafts()['meta'].value).toBe('{\n  "paid": true,\n  "total": 42\n}');
    // Auto-pretty-print must NOT falsely mark row dirty
    expect(comp.dirtyCount()).toBe(0);

    // Minify marks dirty and keeps valid
    const minifyBtn = el.querySelector('[data-testid="json-minify-btn"]') as HTMLButtonElement;
    minifyBtn.click();
    fixture.detectChanges();
    expect(comp.drafts()['meta'].value).toBe('{"paid":true,"total":42}');
    expect(comp.dirtyCount()).toBe(1);
    expect(comp.hasInvalidDirtyJson()).toBe(false);

    // Invalid JSON on jsonb column disables save and shows error
    comp.onFieldInput('meta', '{"paid": }');
    fixture.detectChanges();
    expect(comp.hasInvalidDirtyJson()).toBe(true);
    expect(el.querySelector('[data-testid="json-validation-error"]')).toBeTruthy();

    comp.commitAllChanges();
    expect(saved.length).toBe(0);

    // Valid JSON allows saving and emits updated string
    comp.onFieldInput('meta', '{"paid":false}');
    fixture.detectChanges();
    expect(comp.hasInvalidDirtyJson()).toBe(false);
    comp.formatJsonField('meta', 2);
    fixture.detectChanges();
    expect(comp.drafts()['meta'].value).toBe('{\n  "paid": false\n}');

    comp.commitAllChanges();
    expect(saved).toEqual([{ meta: '{\n  "paid": false\n}' }]);

    // Open expanded JSON modal
    const expandBtn = el.querySelector('[data-testid="json-expand-btn"]') as HTMLButtonElement;
    expandBtn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const modal = el.querySelector('[data-testid="json-editor-modal"]') as HTMLElement;
    expect(modal.textContent).toContain('Valid JSON');
    expect(modal.querySelector('app-json-code-editor')).toBeTruthy();

    comp.closeJsonModal();
    fixture.detectChanges();
    expect(comp.expandedJsonCol()).toBeNull();
  });
});
