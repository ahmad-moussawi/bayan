import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideSearch } from '@lucide/angular';
import { ProgrammableKind, SearchResult } from '../../core/models/database.model';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { ConnectionStoreService } from '../../core/services/connection-store.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceService } from '../../core/services/workspace.service';

interface PaletteItem {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  action: () => void;
}

@Component({
  selector: 'app-command-palette',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, LucideSearch],
  template: `
    <dialog
      #paletteDialog
      aria-labelledby="palette-title"
      closedby="any"
      (close)="onClosed()"
      class="mx-auto mt-20 w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-2xl"
    >
      <div class="flex items-center gap-2 border-b border-[var(--border-subtle)] p-3">
        <svg lucideSearch [size]="15" class="shrink-0 text-[var(--text-muted)]"></svg>
        <h1 id="palette-title" class="sr-only">Quick Search &amp; Commands</h1>
        <input
          #searchInput
          [ngModel]="query()"
          (ngModelChange)="onQueryChange($event)"
          (keydown)="onInputKeydown($event)"
          name="paletteQuery"
          type="search"
          autofocus
          placeholder="Search databases, tables, views, routines, or commands..."
          class="w-full bg-transparent text-sm outline-none placeholder:text-[var(--text-muted)]"
        />
      </div>

      <div class="max-h-80 overflow-y-auto p-1.5 text-xs">
        @if (searching()) {
          <div class="px-3 py-2 text-[var(--text-muted)]">Searching...</div>
        }

        @for (item of items(); track item.id; let i = $index) {
          <button
            type="button"
            (click)="selectItem(item)"
            [class.bg-[var(--bg-elevated)]]="selectedIndex() === i"
            class="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-[var(--bg-elevated)]"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <span class="inline-flex h-5 min-w-9 shrink-0 items-center justify-center rounded bg-[var(--bg-elevated)] px-1.5 text-[10px] font-bold uppercase text-[var(--text-muted)]">
                {{ item.badge }}
              </span>
              <span class="truncate font-medium">{{ item.title }}</span>
            </div>
            <span class="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
              {{ item.subtitle }}
            </span>
          </button>
        } @empty {
          @if (!searching()) {
            <div class="px-3 py-4 text-center text-[var(--text-muted)]">
              No matching objects or commands.
            </div>
          }
        }
      </div>
    </dialog>
  `,
})
export class CommandPaletteComponent {
  private readonly api = inject(DbApiService);
  private readonly authService = inject(AuthService, { optional: true });
  private readonly configService = inject(ConfigService, { optional: true });
  private readonly connectionStore = inject(ConnectionStoreService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);
  private readonly themeService = inject(ThemeService);

  private destroyed = false;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.onClosed();
    });
  }

  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('paletteDialog');
  private readonly inputRef = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  readonly query = signal('');
  readonly remoteResults = signal<SearchResult[]>([]);
  readonly searching = signal(false);
  readonly selectedIndex = signal(0);
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  readonly items = computed<PaletteItem[]>(() => {
    const q = this.query().trim().toLowerCase();
    const commands: PaletteItem[] = [
      {
        id: 'cmd:connections',
        badge: 'CMD',
        title: 'Manage Connections...',
        subtitle: `${this.connectionStore.connections().length} saved`,
        action: () => this.connectionStore.requestOpenManager(),
      },
      {
        id: 'cmd:open-db',
        badge: 'CMD',
        title: 'Open Database...',
        subtitle: `${this.schemaStore.openedDatabases().length} opened`,
        action: () => this.schemaStore.requestOpenDbDialog(),
      },
      {
        id: 'cmd:db-overview',
        badge: 'CMD',
        title: 'Database Tables & Sizes',
        subtitle: this.schemaStore.activeDatabase() || 'Select a database',
        action: () => {
          const activeDb = this.schemaStore.activeDatabase();
          if (activeDb) {
            this.workspace.openDatabaseTab(activeDb);
          } else {
            this.schemaStore.requestOpenDbDialog();
          }
        },
      },
      {
        id: 'cmd:sql',
        badge: 'CMD',
        title: 'New SQL Query Tab',
        subtitle: this.schemaStore.activeDatabase() || 'Workspace',
        action: () =>
          this.workspace.addSqlTab(this.schemaStore.activeDatabase() || undefined),
      },
      {
        id: 'cmd:transfer',
        badge: 'CMD',
        title: 'Open Import / Export Wizard',
        subtitle: 'SQL / CSV / JSON',
        action: () =>
          this.workspace.openTransferTab(this.schemaStore.activeDatabase() || undefined),
      },
      {
        id: 'cmd:admin',
        badge: 'CMD',
        title: 'Open Server Admin & Users',
        subtitle: 'Metrics, Processes, Users, Variables',
        action: () => this.workspace.openAdminTab(),
      },
      ...(this.configService?.config()?.devApiEnabled
        ? [
            {
              id: 'cmd:dev-api',
              badge: 'API',
              title: 'Open Dev API Server (REST & GraphQL)',
              subtitle: 'Expose database as REST + OpenAPI',
              action: () =>
                this.workspace.openDevApiTab(this.schemaStore.activeDatabase() || undefined),
            },
          ]
        : []),
      {
        id: 'cmd:theme',
        badge: 'CMD',
        title: 'Toggle Light / Dark Theme',
        subtitle: this.themeService.isDark() ? 'Currently Dark' : 'Currently Light',
        action: () => this.themeService.toggle(),
      },
    ];

    const filteredCmds = q
      ? commands.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.subtitle.toLowerCase().includes(q)
        )
      : commands;

    const openedSet = new Set(this.schemaStore.openedDatabases());
    const dbItems: PaletteItem[] = this.remoteResults()
      .filter((r) => r.kind !== 'column' && (r.kind === 'database' || openedSet.has(r.database)))
      .map((r, idx) => ({
        id: `res:${r.kind}:${r.database}:${r.table ?? ''}:${r.name}:${idx}`,
        badge: r.kind.slice(0, 4).toUpperCase(),
        title: r.name,
        subtitle: r.detail ? `${r.database} • ${r.detail}` : r.database,
        action: () => this.activateSearchResult(r),
      }));

    return [...dbItems, ...filteredCmds];
  });

  @HostListener('window:keydown', ['$event'])
  onWindowKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.open();
    }
  }

  open(): void {
    this.query.set('');
    this.remoteResults.set([]);
    this.selectedIndex.set(0);
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
      queueMicrotask(() => this.inputRef()?.nativeElement.focus());
    }
  }

  close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  onClosed(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  onQueryChange(val: string): void {
    this.query.set(val);
    this.selectedIndex.set(0);

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    const trimmed = val.trim();
    if (!trimmed) {
      this.remoteResults.set([]);
      this.searching.set(false);
      return;
    }

    this.searching.set(true);
    this.debounceTimer = setTimeout(() => {
      void this.fetchSearch(trimmed);
    }, 180);
  }

  private async fetchSearch(q: string): Promise<void> {
    const startSessionId = this.authService?.session()?.id ?? null;
    try {
      const results = await this.api.globalSearch(q, this.schemaStore.openedDatabases());
      if (
        !this.destroyed &&
        (this.authService?.session()?.id ?? null) === startSessionId &&
        this.query().trim() === q
      ) {
        this.remoteResults.set(results);
      }
    } catch {
      if (!this.destroyed && (this.authService?.session()?.id ?? null) === startSessionId) {
        this.remoteResults.set([]);
      }
    } finally {
      if (!this.destroyed) {
        this.searching.set(false);
      }
    }
  }

  onInputKeydown(event: KeyboardEvent): void {
    const list = this.items();
    if (list.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.selectedIndex.update((i) => (i + 1) % list.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.selectedIndex.update((i) => (i - 1 + list.length) % list.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = list[this.selectedIndex()];
      if (target) {
        this.selectItem(target);
      }
    }
  }

  selectItem(item: PaletteItem): void {
    this.close();
    item.action();
  }

  private activateSearchResult(r: SearchResult): void {
    if (r.kind === 'database') {
      this.schemaStore.openDatabase(r.database);
      this.workspace.openDatabaseTab(r.database);
      return;
    }
    this.schemaStore.setActiveDatabase(r.database);
    if (r.kind === 'table' || r.kind === 'view') {
      this.workspace.openTableTab(r.database, r.table || r.name, undefined, r.schema);
    } else if (r.kind === 'materialized_view') {
      this.workspace.openProgrammableTab(r.database, 'materialized_view', r.name, r.schema);
    } else if (r.kind === 'routine') {
      const lower = (r.detail ?? '').toLowerCase();
      const progKind = (lower.includes('function') ? 'function' : 'procedure') as ProgrammableKind;
      this.workspace.openProgrammableTab(r.database, progKind, r.name, r.schema);
    }
  }
}
