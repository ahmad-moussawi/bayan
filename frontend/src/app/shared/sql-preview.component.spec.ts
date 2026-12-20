import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SqlPreviewComponent } from './sql-preview.component';

describe('SqlPreviewComponent', () => {
  const sampleSql =
    'ALTER TABLE `orders` ADD CONSTRAINT `fk_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('copies formatted multiline SQL using navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    try {
      await TestBed.configureTestingModule({
        imports: [SqlPreviewComponent],
      }).compileComponents();

      const fixture = TestBed.createComponent(SqlPreviewComponent);
      fixture.componentRef.setInput('sql', sampleSql);
      fixture.detectChanges();

      await fixture.componentInstance.copySql();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toContain('\n  ADD CONSTRAINT');
      expect(fixture.componentInstance.copied()).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
    }
  });

  it('falls back to an in-host textarea copy when navigator.clipboard is unavailable', async () => {
    const origClipboard = navigator.clipboard;
    const origExecCommand = document.execCommand;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });

    let capturedParent: Node | null = null;
    const execMock = vi.fn((cmd: string) => {
      capturedParent = document.activeElement?.parentNode ?? null;
      return cmd === 'copy';
    });
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execMock,
    });

    try {
      await TestBed.configureTestingModule({
        imports: [SqlPreviewComponent],
      }).compileComponents();

      const fixture = TestBed.createComponent(SqlPreviewComponent);
      fixture.componentRef.setInput('sql', sampleSql);
      fixture.detectChanges();

      await fixture.componentInstance.copySql();
      expect(execMock).toHaveBeenCalledWith('copy');
      expect(capturedParent).toBe(fixture.nativeElement);
      expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
      expect(fixture.componentInstance.copied()).toBe(true);
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: origClipboard,
      });
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: origExecCommand,
      });
    }
  });
});
