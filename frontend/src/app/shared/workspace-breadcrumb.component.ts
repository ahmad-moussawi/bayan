import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { LucideDatabase, LucideServer, LucideTable } from '@lucide/angular';
import { AuthService } from '../core/services/auth.service';
import { ConnectionStoreService } from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService } from '../core/services/workspace.service';

@Component({
  selector: 'app-workspace-breadcrumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideServer, LucideDatabase, LucideTable],
  template: `
    <nav
      aria-label="Breadcrumb"
      data-testid="workspace-breadcrumb"
      class="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 text-xs"
    >
      <div class="flex min-w-0 items-center gap-1.5 overflow-x-auto">
        <button
          type="button"
          data-testid="breadcrumb-server"
          (click)="goToServer()"
          class="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <svg lucideServer [size]="12" class="shrink-0"></svg>
          <span class="max-w-44 truncate">{{ serverName() }}</span>
        </button>

        <span aria-hidden="true" class="shrink-0 text-[var(--text-muted)]">/</span>

        @if (table(); as tbl) {
          <button
            type="button"
            data-testid="breadcrumb-database"
            (click)="goToDatabase()"
            class="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideDatabase [size]="12" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
            <span class="max-w-44 truncate font-mono">{{ database() }}</span>
          </button>

          @if (schemaName(); as sch) {
            <span aria-hidden="true" class="shrink-0 text-[var(--text-muted)]">/</span>
            <span class="max-w-36 truncate px-1 py-0.5 font-mono text-[var(--text-muted)]">{{ sch }}</span>
          }

          <span aria-hidden="true" class="shrink-0 text-[var(--text-muted)]">/</span>

          <span
            aria-current="page"
            data-testid="breadcrumb-table"
            class="inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 font-semibold text-[var(--text-primary)]"
          >
            <svg lucideTable [size]="12" class="shrink-0 text-emerald-600 dark:text-emerald-400"></svg>
            <span class="max-w-52 truncate font-mono">{{ tbl }}</span>
          </span>
        } @else {
          <span
            aria-current="page"
            data-testid="breadcrumb-database"
            class="inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 font-semibold text-[var(--text-primary)]"
          >
            <svg lucideDatabase [size]="12" class="shrink-0 text-cyan-600 dark:text-cyan-400"></svg>
            <span class="max-w-52 truncate font-mono">{{ database() }}</span>
          </span>
        }
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <ng-content select="[breadcrumb-actions]" />
      </div>
    </nav>
  `,
})
export class WorkspaceBreadcrumbComponent {
  private readonly authService = inject(AuthService, { optional: true });
  private readonly connectionStore = inject(ConnectionStoreService, { optional: true });
  private readonly schemaStore = inject(SchemaStoreService, { optional: true });
  private readonly workspace = inject(WorkspaceService);

  readonly tabId = input<string | undefined>(undefined);
  readonly database = input.required<string>();
  readonly schemaName = input<string | undefined>(undefined);
  readonly table = input<string | undefined>(undefined);

  readonly serverName = computed(() => {
    const sess = this.authService?.session();
    if (sess?.connectionId) {
      const saved = this.connectionStore?.getById(sess.connectionId);
      if (saved?.name) {
        return saved.name;
      }
    }
    return sess?.label || 'Server';
  });

  goToServer(): void {
    const id = this.tabId();
    const title = this.serverName();
    if (id) {
      this.workspace.navigateTabToOverview(id, title);
    } else {
      this.workspace.openOverviewTab(title);
    }
  }

  goToDatabase(): void {
    const db = this.database();
    this.schemaStore?.setActiveDatabase?.(db);
    if (this.schemaStore?.loadObjects) {
      void this.schemaStore.loadObjects(db);
    }
    const id = this.tabId();
    if (id) {
      this.workspace.navigateTabToDatabase(id, db);
    } else {
      this.workspace.openDatabaseTab(db);
    }
  }
}
