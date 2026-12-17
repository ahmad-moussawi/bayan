import { TestBed } from '@angular/core/testing';
import { DbEngineIconComponent, engineDisplayName } from './db-engine-icon.component';

describe('DbEngineIconComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DbEngineIconComponent],
    }).compileComponents();
  });

  it('renders bundled official SVG assets for mysql, mariadb, postgres, and SVG fallback for unknown engines', () => {
    for (const [engine, expectedKind, expectedTitle, expectedSrc] of [
      ['mysql', 'mysql', 'MySQL', 'icons/mysql.svg'],
      ['mariadb', 'mariadb', 'MariaDB', 'icons/mariadb.svg'],
      ['postgres', 'postgres', 'PostgreSQL', 'icons/postgres.svg'],
      ['postgresql', 'postgres', 'PostgreSQL', 'icons/postgres.svg'],
      ['sqlite', 'sqlite', 'SQLite', 'icons/sqlite.svg'],
    ] as const) {
      const fixture = TestBed.createComponent(DbEngineIconComponent);
      fixture.componentRef.setInput('engine', engine);
      fixture.componentRef.setInput('size', 16);
      fixture.detectChanges();

      const wrapper = fixture.nativeElement.querySelector('[data-engine-icon]') as HTMLElement;
      expect(wrapper.getAttribute('data-engine-icon')).toBe(expectedKind);
      expect(wrapper.getAttribute('title')).toBe(expectedTitle);

      const img = wrapper.querySelector('img') as HTMLImageElement;
      expect(img).toBeTruthy();
      expect(img.getAttribute('src')).toBe(expectedSrc);
      expect(img.getAttribute('width')).toBe('16');
      expect(img.getAttribute('height')).toBe('16');
    }

    const fallbackFixture = TestBed.createComponent(DbEngineIconComponent);
    fallbackFixture.componentRef.setInput('engine', 'cockroachdb');
    fallbackFixture.componentRef.setInput('size', 16);
    fallbackFixture.detectChanges();

    const fallbackWrapper = fallbackFixture.nativeElement.querySelector('[data-engine-icon]') as HTMLElement;
    expect(fallbackWrapper.getAttribute('data-engine-icon')).toBe('generic');
    expect(fallbackWrapper.querySelector('img')).toBeNull();
    expect(fallbackWrapper.querySelector('svg')).toBeTruthy();

    expect(engineDisplayName('postgres')).toBe('PostgreSQL');
    expect(engineDisplayName('mariadb')).toBe('MariaDB');
    expect(engineDisplayName('mysql')).toBe('MySQL');
    expect(engineDisplayName('sqlite')).toBe('SQLite');
  });
});
