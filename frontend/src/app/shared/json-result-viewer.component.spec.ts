import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { JsonResultViewerComponent } from './json-result-viewer.component';

describe('JsonResultViewerComponent', () => {
  let copySpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    copySpy = vi.fn().mockReturnValue(true);
    await TestBed.configureTestingModule({
      imports: [JsonResultViewerComponent],
      providers: [{ provide: Clipboard, useValue: { copy: copySpy } }],
    }).compileComponents();
  });

  it('renders empty state when there are no rows', () => {
    const fixture = TestBed.createComponent(JsonResultViewerComponent);
    fixture.componentRef.setInput('columns', [{ name: 'id', type: 'int' }]);
    fixture.componentRef.setInput('rows', []);
    fixture.componentRef.setInput('emptyMessage', 'Nothing here.');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('[]');
    expect(el.textContent).toContain('Nothing here.');
    expect(el.querySelector('[data-testid="json-collapse-all-btn"]')).toBeNull();
  });

  it('renders rows as syntax-highlighted JSON and supports pretty/compact, collapse, copy, and rowSelect', () => {
    const fixture = TestBed.createComponent(JsonResultViewerComponent);
    const cols = [
      { name: 'id', type: 'bigint' },
      { name: 'meta', type: 'json' },
      { name: 'note', type: 'varchar(50)' },
    ];
    const rows = [
      [1, '{"flag":true}', null],
      [2, '{"flag":false}', 'second'],
    ];

    const selected: number[] = [];
    fixture.componentInstance.rowSelect.subscribe((idx) => selected.push(idx));
    fixture.componentRef.setInput('columns', cols);
    fixture.componentRef.setInput('rows', rows);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const rowItems = el.querySelectorAll('[data-testid="json-row-item"]');
    expect(rowItems.length).toBe(2);
    expect(rowItems[0].textContent).toContain('"flag": true');
    expect(rowItems[0].textContent).toContain('null');

    // Click row emits rowSelect
    (rowItems[1] as HTMLElement).click();
    expect(selected).toEqual([1]);

    // Collapse first row
    const firstToggle = rowItems[0].querySelector('[data-testid="json-row-toggle"]') as HTMLButtonElement;
    firstToggle.click();
    fixture.detectChanges();
    expect(firstToggle.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelectorAll('[data-testid="json-row-item"]')[0].textContent).toContain('3 keys');

    // Expand all via toolbar button (since not all rows are collapsed, first click collapses all)
    const collapseAllBtn = el.querySelector('[data-testid="json-collapse-all-btn"]') as HTMLButtonElement;
    collapseAllBtn.click();
    fixture.detectChanges();
    expect(collapseAllBtn.textContent).toContain('Expand All');
    collapseAllBtn.click();
    fixture.detectChanges();
    expect(collapseAllBtn.textContent).toContain('Collapse All');

    // Copy single row
    const copyRowBtn = el.querySelectorAll('[data-testid="json-copy-row-btn"]')[0] as HTMLButtonElement;
    copyRowBtn.click();
    expect(copySpy).toHaveBeenLastCalledWith(
      JSON.stringify({ id: 1, meta: { flag: true }, note: null }, null, 2)
    );

    // Toggle to compact and copy all
    const prettyToggle = el.querySelector('[data-testid="json-pretty-toggle"]') as HTMLButtonElement;
    prettyToggle.click();
    fixture.detectChanges();
    expect(prettyToggle.textContent?.trim()).toBe('Compact');

    const copyAllBtn = el.querySelector('[data-testid="json-copy-all-btn"]') as HTMLButtonElement;
    copyAllBtn.click();
    expect(copySpy).toHaveBeenLastCalledWith(
      JSON.stringify([
        { id: 1, meta: { flag: true }, note: null },
        { id: 2, meta: { flag: false }, note: 'second' },
      ])
    );
  });

  it('caps rendered rows at 100 and reveals more or all while Copy JSON copies every row', () => {
    const fixture = TestBed.createComponent(JsonResultViewerComponent);
    const cols = [{ name: 'id', type: 'int' }];
    const rows = Array.from({ length: 135 }, (_, i) => [i + 1]);

    fixture.componentRef.setInput('columns', cols);
    fixture.componentRef.setInput('rows', rows);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid="json-row-item"]').length).toBe(100);
    expect(el.textContent).toContain('showing 100 of 135');

    // Copy all copies all 135 rows even while capped
    (el.querySelector('[data-testid="json-copy-all-btn"]') as HTMLButtonElement).click();
    const copiedText = copySpy.mock.lastCall?.[0] as string;
    expect(JSON.parse(copiedText).length).toBe(135);

    // Show more expands to 135
    (el.querySelector('[data-testid="json-show-more-btn"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid="json-row-item"]').length).toBe(135);
    expect(el.querySelector('[data-testid="json-show-more-btn"]')).toBeNull();
  });
});
