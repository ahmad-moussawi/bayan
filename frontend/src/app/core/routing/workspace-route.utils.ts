import { ActivatedRouteSnapshot, Params } from '@angular/router';
import { ProgrammableKind } from '../models/database.model';
import {
  AdminSubView,
  DevApiDashboardTab,
  TableSubView,
  TransferMode,
  WorkspaceTab,
} from '../services/workspace.service';

export type WorkspaceRouteTarget =
  | { kind: 'home' }
  | { kind: 'overview' }
  | { kind: 'database'; db: string }
  | {
      kind: 'table';
      db: string;
      table: string;
      subView: TableSubView;
      schema?: string;
      filter?: string;
    }
  | { kind: 'create-table'; db: string; schema?: string }
  | {
      kind: 'programmable';
      db: string;
      programmableKind: ProgrammableKind;
      name: string;
      schema?: string;
      table?: string;
    }
  | { kind: 'sql'; tabId?: string; db?: string; schema?: string }
  | {
      kind: 'dev-api';
      endpointId?: string;
      dashTab?: DevApiDashboardTab;
      db?: string;
      schema?: string;
    }
  | {
      kind: 'transfer';
      mode: TransferMode;
      db?: string;
      schema?: string;
      table?: string;
    }
  | { kind: 'admin'; section: AdminSubView };

const TABLE_SUB_VIEWS = new Set<string>(['data', 'structure', 'operations']);
const DEV_API_DASH_TABS = new Set<string>(['overview', 'tables', 'logs']);
const TRANSFER_MODES = new Set<string>(['export', 'import']);
const ADMIN_SUB_VIEWS = new Set<string>(['metrics', 'processes', 'users', 'variables']);
const PROGRAMMABLE_KINDS = new Set<string>([
  'view',
  'materialized_view',
  'procedure',
  'function',
  'trigger',
  'event',
]);

export function sqlTabIdToRouteParam(id: string): string {
  const match = /^sql-(\d+)$/.exec(id);
  return match ? match[1] : id;
}

export function routeParamToSqlTabId(param: string): string {
  return /^\d+$/.test(param) ? `sql-${param}` : param;
}

function cleanQueryParams(raw: Record<string, string | undefined | null>): Params {
  const out: Params = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string' && val.length > 0) {
      out[key] = val;
    }
  }
  return out;
}

export function tabToUrlCommands(
  tab: WorkspaceTab | undefined
): { commands: string[]; queryParams: Params } {
  if (!tab) {
    return { commands: ['/'], queryParams: {} };
  }

  switch (tab.kind) {
    case 'overview':
      return { commands: ['/overview'], queryParams: {} };

    case 'database':
      if (!tab.database) {
        return { commands: ['/'], queryParams: {} };
      }
      return { commands: ['/db', tab.database], queryParams: {} };

    case 'table':
      if (!tab.database || !tab.table) {
        return { commands: ['/'], queryParams: {} };
      }
      return {
        commands: ['/db', tab.database, 'tables', tab.table, tab.initialSubView ?? 'data'],
        queryParams: cleanQueryParams({
          schema: tab.schema,
          filter: tab.savedFilterId,
        }),
      };

    case 'create-table':
      if (!tab.database) {
        return { commands: ['/'], queryParams: {} };
      }
      return {
        commands: ['/db', tab.database, 'tables', 'new'],
        queryParams: cleanQueryParams({
          schema: tab.schema,
        }),
      };

    case 'programmable':
      if (!tab.database || !tab.programmableKind || !tab.programmableName) {
        return { commands: ['/'], queryParams: {} };
      }
      return {
        commands: ['/db', tab.database, 'programmables', tab.programmableKind, tab.programmableName],
        queryParams: cleanQueryParams({
          schema: tab.schema,
          table: tab.table,
        }),
      };

    case 'sql':
      return {
        commands: ['/sql', sqlTabIdToRouteParam(tab.id)],
        queryParams: {},
      };

    case 'dev-api':
      if (tab.devApiEndpointId) {
        return {
          commands: ['/api-servers', tab.devApiEndpointId, tab.devApiDashboardTab ?? 'overview'],
          queryParams: {},
        };
      }
      return { commands: ['/api-servers'], queryParams: {} };

    case 'transfer':
      return {
        commands: ['/transfer', tab.transferMode ?? 'export'],
        queryParams: {},
      };

    case 'admin':
      return {
        commands: ['/admin', tab.adminSubView ?? 'metrics'],
        queryParams: {},
      };

    default:
      return { commands: ['/'], queryParams: {} };
  }
}

export function parseActivatedRoute(root: ActivatedRouteSnapshot): WorkspaceRouteTarget {
  let leaf = root;
  while (leaf.firstChild) {
    leaf = leaf.firstChild;
  }

  const kind = leaf.data['kind'] as string | undefined;
  const params = leaf.paramMap;
  const query = leaf.queryParamMap;

  const optQuery = (name: string): string | undefined => {
    const val = query.get(name);
    return val && val.length > 0 ? val : undefined;
  };

  switch (kind) {
    case 'home':
      return { kind: 'home' };

    case 'overview':
      return { kind: 'overview' };

    case 'database': {
      const db = params.get('db');
      return db ? { kind: 'database', db } : { kind: 'home' };
    }

    case 'create-table': {
      const db = params.get('db');
      if (!db) {
        return { kind: 'home' };
      }
      return {
        kind: 'create-table',
        db,
        schema: optQuery('schema'),
      };
    }

    case 'table': {
      const db = params.get('db');
      const table = params.get('table');
      if (!db || !table) {
        return { kind: 'home' };
      }
      const rawSubView = params.get('subView') ?? '';
      const subView: TableSubView = TABLE_SUB_VIEWS.has(rawSubView)
        ? (rawSubView as TableSubView)
        : 'data';
      return {
        kind: 'table',
        db,
        table,
        subView,
        schema: optQuery('schema'),
        filter: optQuery('filter'),
      };
    }

    case 'programmable': {
      const db = params.get('db');
      const rawKind = params.get('kind') ?? '';
      const name = params.get('name');
      if (!db || !name || !PROGRAMMABLE_KINDS.has(rawKind)) {
        return { kind: 'home' };
      }
      return {
        kind: 'programmable',
        db,
        programmableKind: rawKind as ProgrammableKind,
        name,
        schema: optQuery('schema'),
        table: optQuery('table'),
      };
    }

    case 'sql': {
      const rawTabId = params.get('tabId');
      return {
        kind: 'sql',
        tabId: rawTabId ? routeParamToSqlTabId(rawTabId) : undefined,
        db: optQuery('db'),
        schema: optQuery('schema'),
      };
    }

    case 'dev-api': {
      const endpointId = params.get('endpointId') ?? undefined;
      const rawDashTab = params.get('dashTab') ?? '';
      const dashTab: DevApiDashboardTab | undefined = endpointId
        ? DEV_API_DASH_TABS.has(rawDashTab)
          ? (rawDashTab as DevApiDashboardTab)
          : 'overview'
        : undefined;
      return {
        kind: 'dev-api',
        endpointId,
        dashTab,
        db: optQuery('db'),
        schema: optQuery('schema'),
      };
    }

    case 'transfer': {
      const rawMode = params.get('mode') ?? '';
      const mode: TransferMode = TRANSFER_MODES.has(rawMode)
        ? (rawMode as TransferMode)
        : 'export';
      return {
        kind: 'transfer',
        mode,
        db: optQuery('db'),
        schema: optQuery('schema'),
        table: optQuery('table'),
      };
    }

    case 'admin': {
      const rawSection = params.get('section') ?? '';
      const section: AdminSubView = ADMIN_SUB_VIEWS.has(rawSection)
        ? (rawSection as AdminSubView)
        : 'metrics';
      return {
        kind: 'admin',
        section,
      };
    }

    default:
      return { kind: 'home' };
  }
}
