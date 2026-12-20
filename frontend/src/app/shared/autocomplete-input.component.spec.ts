import { TestBed } from '@angular/core/testing';
import { AutocompleteInputComponent, AutocompleteOption } from './autocomplete-input.component';

describe('AutocompleteInputComponent', () => {
  const options: AutocompleteOption[] = [
    { value: 'id', detail: 'bigint', badge: 'PK' },
    { value: 'user_id', detail: 'bigint' },
    { value: 'status', detail: 'varchar(32)' },
    { value: 'created_at', detail: 'datetime' },
  ];

  it('filters options with prefix priority and selects on Enter without submitting parent form', async () => {
    await TestBed.configureTestingModule({
      imports: [AutocompleteInputComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(AutocompleteInputComponent);
    const comp = fixture.componentInstance;
    fixture.componentRef.setInput('options', options);
    fixture.componentRef.setInput('testId', 'col-ac');
    let emitted = '';
    comp.valueChange.subscribe((v) => {
      emitted = v;
      fixture.componentRef.setInput('value', v);
    });
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('[data-testid="col-ac"]') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('[role="option"]').length).toBe(4);

    // Query "id" ranks prefix match "id" before substring match "user_id"
    input.value = 'id';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const opts = Array.from(
      fixture.nativeElement.querySelectorAll('[role="option"]')
    ) as HTMLButtonElement[];
    expect(opts.length).toBe(2);
    expect(opts[0].textContent).toContain('id');
    expect(opts[1].textContent).toContain('user_id');

    // ArrowDown highlights user_id, Enter selects it and prevents default form submit
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
    const enterEv = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    input.dispatchEvent(enterEv);
    fixture.detectChanges();
    expect(enterEv.defaultPrevented).toBe(true);
    expect(emitted).toBe('user_id');
    expect(fixture.nativeElement.querySelector('[role="listbox"]')).toBeNull();
  });

  it('supports multiComma mode by replacing only the last token and excluding already-selected options', async () => {
    await TestBed.configureTestingModule({
      imports: [AutocompleteInputComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(AutocompleteInputComponent);
    const comp = fixture.componentInstance;
    fixture.componentRef.setInput('options', options);
    fixture.componentRef.setInput('multiComma', true);
    fixture.componentRef.setInput('value', 'user_id, cr');
    fixture.componentRef.setInput('testId', 'idx-ac');
    let emitted = '';
    comp.valueChange.subscribe((v) => (emitted = v));
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('[data-testid="idx-ac"]') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();

    const visible = Array.from(
      fixture.nativeElement.querySelectorAll('[role="option"]')
    ) as HTMLButtonElement[];
    expect(visible.length).toBe(1);
    expect(visible[0].textContent).toContain('created_at');

    // Escape closes dropdown and stops propagation so <dialog> stays open
    const escEv = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    input.dispatchEvent(escEv);
    fixture.detectChanges();
    expect(escEv.defaultPrevented).toBe(true);
    expect(comp.open()).toBe(false);

    // Reopen and pick option with mousedown
    input.dispatchEvent(new FocusEvent('focus'));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[role="option"]') as HTMLButtonElement).dispatchEvent(
      new MouseEvent('mousedown', { cancelable: true })
    );
    expect(emitted).toBe('user_id, created_at');
  });
});
