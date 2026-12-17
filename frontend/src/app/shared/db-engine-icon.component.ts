import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type DbEngineIconKind = 'mysql' | 'mariadb' | 'postgres' | 'sqlite' | 'generic';

/** Returns a human-readable database engine display name. */
export function engineDisplayName(engine?: string): string {
  const norm = engine?.trim().toLowerCase() ?? '';
  switch (norm) {
    case 'postgres':
    case 'postgresql':
      return 'PostgreSQL';
    case 'mariadb':
      return 'MariaDB';
    case 'mysql':
      return 'MySQL';
    case 'sqlite':
    case 'sqlite3':
      return 'SQLite';
    default:
      return engine?.trim() || 'Database';
  }
}

/** Renders official MySQL, MariaDB, and PostgreSQL SVG brand icons from bundled assets. */
@Component({
  selector: 'app-db-engine-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="inline-flex shrink-0 items-center justify-center leading-none"
      [attr.data-engine-icon]="normalizedEngine()"
      [title]="label()"
    >
      @if (iconSrc(); as src) {
        <img
          [src]="src"
          [attr.width]="size()"
          [attr.height]="size()"
          [style.width.px]="size()"
          [style.height.px]="size()"
          alt=""
          aria-hidden="true"
          draggable="false"
          [class]="iconClass()"
        />
      } @else {
        <!-- Generic database cylinder fallback -->
        <svg
          [attr.width]="size()"
          [attr.height]="size()"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          class="text-[var(--text-muted)]"
        >
          <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" stroke="currentColor" stroke-width="1.7" />
          <path d="M4.5 5.5v13c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-13" stroke="currentColor" stroke-width="1.7" />
          <path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8" stroke="currentColor" stroke-width="1.7" />
        </svg>
      }
    </span>
  `,
})
export class DbEngineIconComponent {
  readonly engine = input<string>('');
  readonly size = input<number>(14);

  readonly normalizedEngine = computed<DbEngineIconKind>(() => {
    const raw = this.engine()?.trim().toLowerCase() ?? '';
    if (raw === 'postgres' || raw === 'postgresql') {
      return 'postgres';
    }
    if (raw === 'mariadb') {
      return 'mariadb';
    }
    if (raw === 'mysql') {
      return 'mysql';
    }
    if (raw === 'sqlite' || raw === 'sqlite3') {
      return 'sqlite';
    }
    return 'generic';
  });

  readonly iconSrc = computed<string | null>(() => {
    switch (this.normalizedEngine()) {
      case 'postgres':
        return 'icons/postgres.svg';
      case 'mysql':
        return 'icons/mysql.svg';
      case 'mariadb':
        return 'icons/mariadb.svg';
      case 'sqlite':
        return 'icons/sqlite.svg';
      default:
        return null;
    }
  });

  readonly iconClass = computed(() => {
    const kind = this.normalizedEngine();
    if (kind === 'mariadb') {
      return 'block shrink-0 object-contain dark:brightness-[2.6] dark:saturate-150';
    }
    if (kind === 'mysql') {
      return 'block shrink-0 object-contain dark:brightness-125';
    }
    return 'block shrink-0 object-contain';
  });

  readonly label = computed(() => engineDisplayName(this.engine()));
}
