import { ActivatedRouteSnapshot, convertToParamMap } from '@angular/router';
import {
  parseActivatedRoute,
  routeParamToSqlTabId,
  sqlTabIdToRouteParam,
  tabToUrlCommands,
} from './workspace-route.utils';

function makeSnapshot(opts: {
  kind?: string;
  params?: Record<string, string>;
  queryParams?: Record<string, string>;
}): ActivatedRouteSnapshot {
  const leaf = {
    firstChild: null,
    data: opts.kind ? { kind: opts.kind } : {},
    paramMap: convertToParamMap(opts.params ?? {}),
    queryParamMap: convertToParamMap(opts.queryParams ?? {}),
  } as unknown as ActivatedRouteSnapshot;

  return {
    firstChild: leaf,
    data: {},
    paramMap: convertToParamMap({}),
    queryParamMap: convertToParamMap({}),
  } as unknown as ActivatedRouteSnapshot;
}

describe('workspace-route.utils', () => {
  it('converts SQL tab IDs to and from route params', () => {
    expect(sqlTabIdToRouteParam('sql-1')).toBe('1');
    expect(sqlTabIdToRouteParam('sql-42')).toBe('42');
    expect(sqlTabIdToRouteParam('custom-tab')).toBe('custom-tab');

    expect(routeParamToSqlTabId('1')).toBe('sql-1');
    expect(routeParamToSqlTabId('42')).toBe('sql-42');
    expect(routeParamToSqlTabId('custom-tab')).toBe('custom-tab');
  });

  it('serializes every WorkspaceTab kind to canonical URL commands and query params', () => {
    expect(tabToUrlCommands(undefined)).toEqual({ commands: ['/'], queryParams: {} });

    expect(
      tabToUrlCommands({ id: 'overview', title: 'Server', kind: 'overview', closable: true })
    ).toEqual({ commands: ['/overview'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'database:my db',
        title: 'my db',
        kind: 'database',
        closable: true,
        database: 'my db',
      })
    ).toEqual({ commands: ['/db', 'my db'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'table:app.public.orders',
        title: 'orders',
        kind: 'table',
        closable: true,
        database: 'app',
        schema: 'public',
        table: 'orders',
        initialSubView: 'structure',
        savedFilterId: 'flt-1',
      })
    ).toEqual({
      commands: ['/db', 'app', 'tables', 'orders', 'structure'],
      queryParams: { schema: 'public', filter: 'flt-1' },
    });

    expect(
      tabToUrlCommands({
        id: 'create-table:app:',
        title: 'New Table',
        kind: 'create-table',
        closable: true,
        database: 'app',
        schema: '',
      })
    ).toEqual({ commands: ['/db', 'app', 'tables', 'new'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'prog:app.public.view.active_users',
        title: 'active_users',
        kind: 'programmable',
        closable: true,
        database: 'app',
        schema: 'public',
        table: 'users',
        programmableKind: 'view',
        programmableName: 'active_users',
      })
    ).toEqual({
      commands: ['/db', 'app', 'programmables', 'view', 'active_users'],
      queryParams: { schema: 'public', table: 'users' },
    });

    expect(
      tabToUrlCommands({
        id: 'sql-3',
        title: 'SQL Query 3',
        kind: 'sql',
        closable: true,
        database: 'app',
        sql: 'SELECT 1;',
      })
    ).toEqual({ commands: ['/sql', '3'], queryParams: {} });

    expect(
      tabToUrlCommands({ id: 'dev-api', title: 'API Server', kind: 'dev-api', closable: true })
    ).toEqual({ commands: ['/api-servers'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'dev-api',
        title: 'API Server',
        kind: 'dev-api',
        closable: true,
        devApiEndpointId: 'ep-1',
        devApiDashboardTab: 'logs',
      })
    ).toEqual({ commands: ['/api-servers', 'ep-1', 'logs'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'transfer',
        title: 'Import / Export',
        kind: 'transfer',
        closable: true,
        database: 'app',
        transferMode: 'import',
      })
    ).toEqual({ commands: ['/transfer', 'import'], queryParams: {} });

    expect(
      tabToUrlCommands({
        id: 'admin',
        title: 'Server Admin',
        kind: 'admin',
        closable: true,
        adminSubView: 'users',
      })
    ).toEqual({ commands: ['/admin', 'users'], queryParams: {} });
  });

  it('parses activated route snapshots and safely defaults invalid sub-views/kinds', () => {
    expect(parseActivatedRoute(makeSnapshot({ kind: 'home' }))).toEqual({ kind: 'home' });
    expect(parseActivatedRoute(makeSnapshot({ kind: 'overview' }))).toEqual({ kind: 'overview' });

    expect(
      parseActivatedRoute(
        makeSnapshot({
          kind: 'table',
          params: { db: 'shop', table: 'orders', subView: 'invalid' },
          queryParams: { schema: 'public', filter: 'f1' },
        })
      )
    ).toEqual({
      kind: 'table',
      db: 'shop',
      table: 'orders',
      subView: 'data',
      schema: 'public',
      filter: 'f1',
    });

    expect(
      parseActivatedRoute(
        makeSnapshot({
          kind: 'programmable',
          params: { db: 'shop', kind: 'bogus', name: 'x' },
        })
      )
    ).toEqual({ kind: 'home' });

    expect(
      parseActivatedRoute(
        makeSnapshot({
          kind: 'sql',
          params: { tabId: '2' },
          queryParams: { db: 'shop', schema: 'public' },
        })
      )
    ).toEqual({ kind: 'sql', tabId: 'sql-2', db: 'shop', schema: 'public' });

    expect(
      parseActivatedRoute(
        makeSnapshot({
          kind: 'dev-api',
          params: { endpointId: 'ep-9', dashTab: 'weird' },
        })
      )
    ).toEqual({ kind: 'dev-api', endpointId: 'ep-9', dashTab: 'overview', db: undefined, schema: undefined });

    expect(
      parseActivatedRoute(makeSnapshot({ kind: 'transfer', params: { mode: 'bogus' } }))
    ).toEqual({ kind: 'transfer', mode: 'export', db: undefined, schema: undefined, table: undefined });

    expect(
      parseActivatedRoute(makeSnapshot({ kind: 'admin', params: { section: 'bogus' } }))
    ).toEqual({ kind: 'admin', section: 'metrics' });
  });
});
