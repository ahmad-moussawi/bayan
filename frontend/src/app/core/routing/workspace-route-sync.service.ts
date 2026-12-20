import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { SchemaStoreService } from '../services/schema-store.service';
import { WorkspaceService } from '../services/workspace.service';
import {
  WorkspaceRouteTarget,
  parseActivatedRoute,
  tabToUrlCommands,
} from './workspace-route.utils';

@Injectable({ providedIn: 'root' })
export class WorkspaceRouteSyncService {
  private readonly router = inject(Router, { optional: true });
  private readonly workspace = inject(WorkspaceService);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly ready = signal(false);
  private applyingRoute = false;
  private serverName = 'Server';
  private activationSeq = 0;

  constructor() {
    if (this.isRouterActive()) {
      this.router!.events
        .pipe(
          filter((e): e is NavigationEnd => e instanceof NavigationEnd),
          takeUntilDestroyed(this.destroyRef)
        )
        .subscribe(() => {
          if (this.ready()) {
            this.applyCurrentRoute();
          }
        });
    }

    effect(() => {
      const isReady = this.ready();
      const activeTab = this.workspace.activeTab();

      untracked(() => {
        if (!isReady || !this.isRouterActive() || this.applyingRoute) {
          return;
        }
        const { commands, queryParams } = tabToUrlCommands(activeTab);
        const tree = this.router!.createUrlTree(commands, { queryParams });
        const targetUrl = this.router!.serializeUrl(tree);
        if (targetUrl !== this.router!.url) {
          void this.router!.navigateByUrl(tree);
        }
      });
    });
  }

  private isRouterActive(): boolean {
    return !!this.router && this.router.config.length > 0;
  }

  onSessionActivated(opts: { isInitialLoad: boolean; serverName: string }): void {
    this.serverName = opts.serverName || 'Server';
    const seq = ++this.activationSeq;

    if (!this.isRouterActive()) {
      this.ready.set(true);
      return;
    }

    const router = this.router!;
    const target = parseActivatedRoute(router.routerState.snapshot.root);

    if (opts.isInitialLoad && target.kind !== 'home') {
      this.applyingRoute = true;
      try {
        this.applyRouteTarget(target);
      } finally {
        this.applyingRoute = false;
      }

      const { commands, queryParams } = tabToUrlCommands(this.workspace.activeTab());
      const tree = router.createUrlTree(commands, { queryParams });
      const normalizedUrl = router.serializeUrl(tree);
      if (normalizedUrl !== router.url) {
        this.ready.set(false);
        void router
          .navigate(commands, { queryParams, replaceUrl: true })
          .finally(() => {
            if (seq === this.activationSeq) {
              this.ready.set(true);
            }
          });
        return;
      }
      this.ready.set(true);
      return;
    }

    const { commands, queryParams } = tabToUrlCommands(this.workspace.activeTab());
    const tree = router.createUrlTree(commands, { queryParams });
    const targetUrl = router.serializeUrl(tree);
    if (targetUrl !== router.url) {
      this.ready.set(false);
      void router
        .navigate(commands, { queryParams, replaceUrl: true })
        .finally(() => {
          if (seq === this.activationSeq) {
            this.ready.set(true);
          }
        });
      return;
    }
    this.ready.set(true);
  }

  onDisconnected(resetUrl: boolean): void {
    ++this.activationSeq;
    this.ready.set(false);
    if (resetUrl && this.isRouterActive() && this.router!.url !== '/') {
      void this.router!.navigate(['/'], { replaceUrl: true });
    }
  }

  private applyCurrentRoute(): void {
    if (!this.isRouterActive()) {
      return;
    }
    const router = this.router!;
    const target = parseActivatedRoute(router.routerState.snapshot.root);
    const activeTab = this.workspace.activeTab();

    if (target.kind === 'home' && !this.workspace.activeTabId()) {
      return;
    }

    if (activeTab) {
      const { commands, queryParams } = tabToUrlCommands(activeTab);
      const activeUrl = router.serializeUrl(
        router.createUrlTree(commands, { queryParams })
      );
      if (activeUrl === router.url) {
        return;
      }
    }

    this.applyingRoute = true;
    try {
      this.applyRouteTarget(target);
    } finally {
      this.applyingRoute = false;
    }
  }

  private applyRouteTarget(target: WorkspaceRouteTarget): void {
    switch (target.kind) {
      case 'home':
        this.workspace.activeTabId.set(undefined);
        break;

      case 'overview':
        this.workspace.openOverviewTab(this.serverName);
        break;

      case 'database':
        this.ensureDatabaseContext(target.db);
        this.workspace.openDatabaseTab(target.db);
        break;

      case 'table': {
        this.ensureDatabaseContext(target.db);
        const existing = this.workspace.tabs().find(
          (t) =>
            t.kind === 'table' &&
            t.database === target.db &&
            (t.schema ?? '') === (target.schema ?? '') &&
            t.table === target.table
        );
        if (target.filter && existing?.savedFilterId !== target.filter) {
          this.workspace.openTableWithFilter(target.db, target.table, target.filter, target.schema);
          const activeId = this.workspace.activeTabId();
          if (activeId && target.subView !== 'data') {
            this.workspace.updateTableSubView(activeId, target.subView);
          }
        } else {
          this.workspace.openTableTab(target.db, target.table, target.subView, target.schema);
        }
        break;
      }

      case 'create-table':
        this.ensureDatabaseContext(target.db);
        this.workspace.openOrFocusCreateTableTab(target.db, target.schema);
        break;

      case 'programmable':
        this.ensureDatabaseContext(target.db);
        this.workspace.openProgrammableTab(
          target.db,
          target.programmableKind,
          target.name,
          target.schema,
          target.table
        );
        break;

      case 'sql':
        if (target.tabId) {
          this.workspace.openOrFocusSqlTab(target.tabId, target.db, target.schema);
        } else {
          const firstSql = this.workspace.tabs().find((t) => t.kind === 'sql');
          if (firstSql) {
            this.workspace.activeTabId.set(firstSql.id);
          } else {
            this.workspace.addSqlTab(target.db, undefined, target.schema);
          }
        }
        break;

      case 'dev-api':
        this.workspace.openDevApiTab(
          target.db,
          target.schema,
          target.endpointId,
          target.dashTab
        );
        break;

      case 'transfer':
        this.workspace.openTransferTab(
          target.db,
          target.table,
          undefined,
          target.schema,
          target.mode
        );
        break;

      case 'admin':
        this.workspace.openAdminTab(target.section);
        break;
    }
  }

  private ensureDatabaseContext(db: string): void {
    if (!db) {
      return;
    }
    if (!this.schemaStore.openedDatabases().includes(db)) {
      this.schemaStore.openDatabase(db);
    }
    this.schemaStore.setActiveDatabase(db);
  }
}
