import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

export type StoredScheme = 'light' | 'dark' | null;
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'color-scheme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;

  private readonly systemPrefersDark = signal<boolean>(this.mediaQuery?.matches ?? false);
  readonly storedScheme = signal<StoredScheme>(this.readStoredScheme());

  readonly resolvedTheme = computed<ResolvedTheme>(() => {
    const stored = this.storedScheme();
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
    return this.systemPrefersDark() ? 'dark' : 'light';
  });

  readonly isDark = computed(() => this.resolvedTheme() === 'dark');

  constructor() {
    this.applyToDocument(this.storedScheme(), this.resolvedTheme());

    if (this.mediaQuery) {
      const onMediaChange = (event: MediaQueryListEvent) => {
        this.systemPrefersDark.set(event.matches);
        this.applyToDocument(this.storedScheme(), this.resolvedTheme());
      };
      this.mediaQuery.addEventListener('change', onMediaChange);
      this.destroyRef.onDestroy(() =>
        this.mediaQuery?.removeEventListener('change', onMediaChange)
      );
    }

    if (typeof window !== 'undefined') {
      const onStorage = (event: StorageEvent) => {
        if (event.key === STORAGE_KEY || event.key === null) {
          this.storedScheme.set(this.readStoredScheme());
          this.applyToDocument(this.storedScheme(), this.resolvedTheme());
        }
      };
      window.addEventListener('storage', onStorage);
      this.destroyRef.onDestroy(() => window.removeEventListener('storage', onStorage));
    }
  }

  /**
   * Two-state header toggle: switches to the opposite of the currently rendered
   * scheme, removing the stored override when returning to match the OS preference.
   */
  toggle(): void {
    const target: ResolvedTheme = this.resolvedTheme() === 'dark' ? 'light' : 'dark';
    const system: ResolvedTheme = this.systemPrefersDark() ? 'dark' : 'light';

    if (target === system) {
      this.writeStoredScheme(null);
      this.storedScheme.set(null);
    } else {
      this.writeStoredScheme(target);
      this.storedScheme.set(target);
    }
    this.applyToDocument(this.storedScheme(), this.resolvedTheme());
  }

  private readStoredScheme(): StoredScheme {
    try {
      const val = localStorage.getItem(STORAGE_KEY);
      if (val === 'light' || val === 'dark') {
        return val;
      }
    } catch {
      // Ignore storage access errors in restricted contexts.
    }
    return null;
  }

  private writeStoredScheme(value: StoredScheme): void {
    try {
      if (value === null) {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, value);
      }
    } catch {
      // Theme still applies to current document even if persistence fails.
    }
  }

  private applyToDocument(stored: StoredScheme, resolved: ResolvedTheme): void {
    if (typeof document === 'undefined') {
      return;
    }
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', stored ?? 'light dark');
    }
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  }
}
