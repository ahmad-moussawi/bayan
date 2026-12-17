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
});
