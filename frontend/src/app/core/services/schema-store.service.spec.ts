import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DatabaseObjects, DatabaseProgrammables } from '../models/database.model';
import { ConfigService } from './config.service';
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
    sessionStorage.clear();
    listDatabasesSpy = vi.fn();
    listObjectsSpy = vi.fn();
    listProgrammablesSpy = vi.fn();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  function setupService(mode: 'local' | 'server' = 'local'): SchemaStoreService {
    const configSig = signal({
      mode,
      readOnly: false,
      version: '0.1.0-dev',
      connectionsStorage: mode === 'local' ? ('file' as const) : ('browser' as const),
      keychainAvailable: mode === 'local',
      supportedEngines: ['mysql', 'mariadb'],
      servers: [],
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ConfigService,
          useValue: { config: configSig },
        },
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

  it('persists opened databases per connection and restores across switches/reloads filtering dropped DBs', async () => {
    listDatabasesSpy.mockImplementation(() =>
      Promise.resolve([
        { name: 'app_dev', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
        { name: 'analytics', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
        { name: 'legacy', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
      ])
    );
    listObjectsSpy.mockImplementation((db: string) => Promise.resolve(makeObjects(db)));
    listProgrammablesSpy.mockImplementation((db: string) => Promise.resolve(makeProgs(db)));

    const store = setupService('local');
    await store.activateSession('sess-a', 'conn:dev', 'app_dev');
    expect(store.openedDatabases()).toEqual(['app_dev']);
    expect(store.activeDatabase()).toBe('app_dev');

    store.openDatabase('analytics');
    store.openDatabase('legacy');
    expect(store.openedDatabases()).toEqual(['app_dev', 'analytics', 'legacy']);
    expect(store.activeDatabase()).toBe('legacy');
    expect(store.getOpenedDatabaseCount('conn:dev')).toBe(3);

    expect(readPersistedConnectionDatabases('conn:dev', 'local')).toEqual({
      openedDatabases: ['app_dev', 'analytics', 'legacy'],
      activeDatabase: 'legacy',
    });

    // Simulate reconnecting to conn:dev later when `legacy` was dropped on the server.
    TestBed.resetTestingModule();
    listDatabasesSpy = vi.fn().mockResolvedValue([
      { name: 'app_dev', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
      { name: 'analytics', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
    ]);
    listObjectsSpy = vi.fn((db: string) => Promise.resolve(makeObjects(db)));
    listProgrammablesSpy = vi.fn((db: string) => Promise.resolve(makeProgs(db)));

    const reloaded = setupService('local');
    await reloaded.activateSession('sess-a2', 'conn:dev', 'app_dev');
    expect(reloaded.openedDatabases()).toEqual(['app_dev', 'analytics']);
    expect(reloaded.activeDatabase()).toBe('app_dev');

    removePersistedConnectionDatabases('conn:dev');
    expect(readPersistedConnectionDatabases('conn:dev', 'local')).toBeNull();
  });

  it('uses sessionStorage in server mode and clears it on disconnect', async () => {
    listDatabasesSpy.mockResolvedValue([
      { name: 'billing', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' },
    ]);
    listObjectsSpy.mockImplementation((db: string) => Promise.resolve(makeObjects(db)));
    listProgrammablesSpy.mockImplementation((db: string) => Promise.resolve(makeProgs(db)));

    const store = setupService('server');
    await store.activateSession('sess-srv', 'preset:prod:reader', 'billing');
    expect(store.openedDatabases()).toEqual(['billing']);
    expect(readPersistedConnectionDatabases('preset:prod:reader', 'local')).toBeNull();
    expect(readPersistedConnectionDatabases('preset:prod:reader', 'session')).toEqual({
      openedDatabases: ['billing'],
      activeDatabase: 'billing',
    });

    store.clearServerModePersistedDatabases();
    expect(readPersistedConnectionDatabases('preset:prod:reader', 'session')).toBeNull();
  });

  it('ignores stale async responses after switching sessions', async () => {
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

    const store = setupService('local');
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
    expect(store.getOpenedDatabaseCount('conn:one')).toBe(1);
    expect(store.getOpenedDatabaseCount('conn:two')).toBe(1);
  });
});
