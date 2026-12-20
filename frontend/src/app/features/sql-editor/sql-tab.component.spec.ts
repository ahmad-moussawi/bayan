import { provideHttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SessionInfo } from '../../core/models/session.model';
import { AuthService } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { SqlTabComponent } from './sql-tab.component';

function makePgSession(): SessionInfo {
  return {
    id: 's1',
    label: 'PG Local',
    engine: 'postgres',
    username: 'postgres',
    readOnly: false,
    serverVersion: 'PostgreSQL 17.0',
    capabilities: {
      engine: 'postgres',
      hierarchy: 'db-schema-table',
      identifierQuote: '"',
      supportsUsers: true,
      supportsProcessList: true,
      supportsRoutines: true,
      supportsExplain: true,
      supportsSchemas: true,
    },
  };
}

describe('SqlTabComponent', () => {
  it('defaults to public schema once per database and preserves manual selection of default search_path', async () => {
    await TestBed.configureTestingModule({
      imports: [SqlTabComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            session: signal(makePgSession()),
            csrfToken: signal('csrf'),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            listObjects: vi.fn().mockResolvedValue({
              database: 'appdb',
              schemas: [{ name: 'public' }, { name: 'reporting' }],
              objects: [],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const schemaStore = TestBed.inject(SchemaStoreService);
    schemaStore.databases.set([{ name: 'appdb' }]);
    schemaStore.objectsByDb.set({
      appdb: {
        database: 'appdb',
        schemas: [{ name: 'public' }, { name: 'reporting' }],
        objects: [],
        columns: {},
      },
    });

    const fixture = TestBed.createComponent(SqlTabComponent);
    fixture.componentRef.setInput('database', 'appdb');
    fixture.detectChanges();
    await fixture.whenStable();

    const comp = fixture.componentInstance;
    expect(comp.selectedSchema()).toBe('public');

    // Selecting empty string ("(default search_path)") must not snap back to 'public'.
    comp.onSchemaChange('');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(comp.selectedSchema()).toBe('');
  });

  it('shows Run All button for multi-statement scripts and runs only cursor query by default', async () => {
    const executeSpy = vi.fn().mockResolvedValue({
      queryId: 'q1',
      results: [{ index: 0, statement: 'SELECT 1;', columns: [], rows: [], durationMs: 1 }],
      totalDurationMs: 1,
    });

    await TestBed.configureTestingModule({
      imports: [SqlTabComponent],
      providers: [
        provideHttpClient(),
        {
          provide: AuthService,
          useValue: {
            session: signal(makePgSession()),
            csrfToken: signal('csrf'),
          },
        },
        {
          provide: DbApiService,
          useValue: {
            executeQuery: executeSpy,
            listObjects: vi.fn().mockResolvedValue({
              database: 'appdb',
              schemas: [{ name: 'public' }],
              objects: [],
              columns: {},
            }),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SqlTabComponent);
    const script = 'SELECT 1;\nSELECT 2;';
    fixture.componentRef.setInput('database', 'appdb');
    fixture.componentRef.setInput('sql', script);
    fixture.detectChanges();
    await fixture.whenStable();

    const hostEl: HTMLElement = fixture.nativeElement;
    const runBtn = hostEl.querySelector('[data-testid="sql-run-btn"]') as HTMLButtonElement;
    const runAllBtn = hostEl.querySelector('[data-testid="sql-run-all-btn"]') as HTMLButtonElement;
    expect(runBtn).toBeTruthy();
    expect(runAllBtn).toBeTruthy();

    runBtn.click();
    await fixture.whenStable();
    expect(executeSpy).toHaveBeenCalledWith(expect.objectContaining({ sql: 'SELECT 1;' }));

    runAllBtn.click();
    await fixture.whenStable();
    expect(executeSpy).toHaveBeenLastCalledWith(expect.objectContaining({ sql: script }));
  });

  it('toggles SQL query results between Grid and JSON views and disambiguates duplicate columns', async () => {
    const prevScrollTo = HTMLElement.prototype.scrollTo;
    HTMLElement.prototype.scrollTo = vi.fn();
    try {
      const executeSpy = vi.fn().mockResolvedValue({
        queryId: 'q2',
        results: [
          {
            index: 0,
            statement: 'SELECT u.id, o.id, o.meta FROM users u JOIN orders o ON o.user_id = u.id;',
            columns: [
              { name: 'id', type: 'bigint' },
              { name: 'id', type: 'bigint' },
              { name: 'meta', type: 'jsonb' },
            ],
            rows: [[1, 99, '{"paid":true}']],
            durationMs: 2,
          },
        ],
        totalDurationMs: 2,
      });

      await TestBed.configureTestingModule({
        imports: [SqlTabComponent],
        providers: [
          provideHttpClient(),
          {
            provide: AuthService,
            useValue: {
              session: signal(makePgSession()),
              csrfToken: signal('csrf'),
            },
          },
          {
            provide: DbApiService,
            useValue: {
              executeQuery: executeSpy,
              listObjects: vi.fn().mockResolvedValue({
                database: 'appdb',
                schemas: [{ name: 'public' }],
                objects: [],
                columns: {},
              }),
            },
          },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(SqlTabComponent);
      fixture.componentRef.setInput('database', 'appdb');
      fixture.componentRef.setInput(
        'sql',
        'SELECT u.id, o.id, o.meta FROM users u JOIN orders o ON o.user_id = u.id;'
      );
      fixture.detectChanges();
      await fixture.whenStable();

      const hostEl: HTMLElement = fixture.nativeElement;
      // Before running a query with columns, toggle is hidden
      expect(hostEl.querySelector('[data-testid="sql-result-view-mode-toggle"]')).toBeNull();

      (hostEl.querySelector('[data-testid="sql-run-btn"]') as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();

      const jsonBtn = hostEl.querySelector(
        '[data-testid="sql-result-view-json-btn"]'
      ) as HTMLButtonElement;
      const gridBtn = hostEl.querySelector(
        '[data-testid="sql-result-view-grid-btn"]'
      ) as HTMLButtonElement;
      expect(jsonBtn).toBeTruthy();
      expect(hostEl.querySelector('cdk-virtual-scroll-viewport')).toBeTruthy();

      jsonBtn.click();
      fixture.detectChanges();

      expect(hostEl.querySelector('cdk-virtual-scroll-viewport')).toBeNull();
      const viewer = hostEl.querySelector('app-json-result-viewer');
      expect(viewer).toBeTruthy();
      expect(viewer?.textContent).toContain('"id": 1');
      expect(viewer?.textContent).toContain('"id_2": 99');
      expect(viewer?.textContent).toContain('"paid": true');

      gridBtn.click();
      fixture.detectChanges();
      expect(hostEl.querySelector('cdk-virtual-scroll-viewport')).toBeTruthy();
      expect(hostEl.querySelector('app-json-result-viewer')).toBeNull();
    } finally {
      HTMLElement.prototype.scrollTo = prevScrollTo;
    }
  });
});
