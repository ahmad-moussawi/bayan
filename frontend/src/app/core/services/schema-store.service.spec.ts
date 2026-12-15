import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DatabaseObjects, DatabaseProgrammables } from '../models/database.model';
import { DbApiService } from './db-api.service';
import {
  readPersistedConnectionDatabases,
  removePersistedConnectionDatabases,
  SchemaStoreService,
} from './schema-store.service';

describe('SchemaStoreService', () => {
  let listDatabasesSpy: ReturnType<typeof vi.fn>;
  let listObjectsSpy: ReturnType<typeof vi.fn>;
  let listProgrammablesSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    listDatabasesSpy = vi.fn();
    listObjectsSpy = vi.fn();
    listProgrammablesSpy = vi.fn();
  });

  afterEach(() => {
    localStorage.clear();
  });

  function setupService(): SchemaStoreService {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DbApiService,
          useValue: {
            listCharsets: vi.fn().mockResolvedValue([]),
            listDatabases: listDatabasesSpy,
            listObjects: listObjectsSpy,
            listProgrammables: listProgrammablesSpy,
          },
        },
      ],
    });
    return TestBed.inject(SchemaStoreService);
  }

  function makeObjects(database: string): DatabaseObjects {
    return {
      database,
      objects: [{ name: 'users', type: 'table', engine: 'InnoDB', rows: 10 }],
      columns: { users: ['id', 'name'] },
    };
  }

  function makeProgs(database: string): DatabaseProgrammables {
    return {
      database,
      views: [],
      triggers: [],
      routines: [],
      events: [],
    };
  }

  it('persists opened databases per connection and restores across reloads filtering dropped DBs', async () => {
    listDatabasesSpy.mockImplementation(() =>
      Promise.resolve([
        { name: 'app_dev', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
        { name: 'analytics', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
        { name: 'legacy', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
      ])
    );
    listObjectsSpy.mockImplementation((db: string) => Promise.resolve(makeObjects(db)));
    listProgrammablesSpy.mockImplementation((db: string) => Promise.resolve(makeProgs(db)));

    const store = setupService();
    await store.activateSession('sess-a', 'conn:dev', 'app_dev');
    expect(store.openedDatabases()).toEqual(['app_dev']);
    expect(store.activeDatabase()).toBe('app_dev');

    store.openDatabase('analytics');
    store.openDatabase('legacy');
    expect(store.openedDatabases()).toEqual(['app_dev', 'analytics', 'legacy']);
    expect(store.activeDatabase()).toBe('legacy');

    const stored = readPersistedConnectionDatabases('conn:dev');
    expect(stored).toEqual({
      openedDatabases: ['app_dev', 'analytics', 'legacy'],
      activeDatabase: 'legacy',
    });

    // Simulate page reload against a server where `legacy` was dropped.
    TestBed.resetTestingModule();
    listDatabasesSpy = vi.fn().mockResolvedValue([
      { name: 'app_dev', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
      { name: 'analytics', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
    ]);
    listObjectsSpy = vi.fn((db: string) => Promise.resolve(makeObjects(db)));
    listProgrammablesSpy = vi.fn((db: string) => Promise.resolve(makeProgs(db)));

    const reloaded = setupService();
    await reloaded.activateSession('sess-a2', 'conn:dev', 'app_dev');
    expect(reloaded.openedDatabases()).toEqual(['app_dev', 'analytics']);
    expect(reloaded.activeDatabase()).toBe('app_dev');

    removePersistedConnectionDatabases('conn:dev');
    expect(readPersistedConnectionDatabases('conn:dev')).toBeNull();
  });

  it('switches instantaneously between cached session snapshots and ignores stale async responses', async () => {
    let resolveSlowObjects!: (val: DatabaseObjects) => void;
    const slowObjectsPromise = new Promise<DatabaseObjects>((res) => {
      resolveSlowObjects = res;
    });

    listDatabasesSpy
      .mockResolvedValueOnce([{ name: 'db_one', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' }])
      .mockResolvedValueOnce([{ name: 'db_two', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' }]);
    listObjectsSpy.mockImplementation((db: string) => {
      if (db === 'db_one') {
        return slowObjectsPromise;
      }
      return Promise.resolve(makeObjects(db));
    });
    listProgrammablesSpy.mockImplementation((db: string) => Promise.resolve(makeProgs(db)));

    const store = setupService();
    await store.activateSession('sess-1', 'conn:one', 'db_one');
    expect(store.openedDatabases()).toEqual(['db_one']);

    // Switch to sess-2 while db_one listObjects is still in flight.
    await store.activateSession('sess-2', 'conn:two', 'db_two');
    expect(store.openedDatabases()).toEqual(['db_two']);
    expect(store.activeDatabase()).toBe('db_two');

    // Late resolution for db_one must not pollute sess-2's objectsByDb map.
    resolveSlowObjects(makeObjects('db_one'));
    await Promise.resolve();
    expect(store.objectsByDb()['db_one']).toBeUndefined();
    expect(store.objectsByDb()['db_two']).toBeDefined();

    // Switching back to sess-1 uses snapshot without re-calling listDatabases.
    const callsBeforeSwitchBack = listDatabasesSpy.mock.calls.length;
    await store.activateSession('sess-1', 'conn:one', 'db_one');
    expect(listDatabasesSpy.mock.calls.length).toBe(callsBeforeSwitchBack);
    expect(store.openedDatabases()).toEqual(['db_one']);
    expect(store.activeDatabase()).toBe('db_one');
    expect(store.getOpenedDatabaseCount('sess-2', 'conn:two')).toBe(1);
  });
});
