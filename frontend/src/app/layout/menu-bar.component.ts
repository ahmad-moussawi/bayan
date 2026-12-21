import {
  CdkConnectedOverlay,
  CdkOverlayOrigin,
  ConnectedPosition,
} from '@angular/cdk/overlay';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  LucideArrowLeftRight,
  LucideDatabase,
  LucideFolderOpen,
  LucideGlobe,
  LucideInfo,
  LucideKeyboard,
  LucideLayoutGrid,
  LucideLogOut,
  LucideMenu,
  LucidePlug,
  LucidePlus,
  LucideRefreshCw,
  LucideShield,
  LucideTable2,
  LucideTerminal,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import { ConnectionStoreService } from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { WorkspaceService } from '../core/services/workspace.service';

const MENU_POSITIONS: ConnectedPosition[] = [
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 6 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -6 },
];

@Component({
  selector: 'app-menu-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0 items-center' },
  imports: [
    CdkOverlayOrigin,
    CdkConnectedOverlay,
    LucideArrowLeftRight,
    LucideDatabase,
    LucideFolderOpen,
    LucideGlobe,
    LucideInfo,
    LucideKeyboard,
    LucideLayoutGrid,
    LucideLogOut,
    LucideMenu,
    LucidePlug,
    LucidePlus,
    LucideRefreshCw,
    LucideShield,
    LucideTable2,
    LucideTerminal,
    LucideTrash2,
    LucideX,
  ],
  template: `
    <button
      type="button"
      cdkOverlayOrigin
      #menuOrigin="cdkOverlayOrigin"
      data-testid="app-menu-trigger"
      (click)="toggleMenu()"
      [attr.aria-expanded]="menuOpen()"
      aria-haspopup="menu"
      aria-label="Application menu"
      title="Menu"
      [class.bg-[var(--bg-elevated)]]="menuOpen()"
      [class.text-[var(--text-primary)]]="menuOpen()"
      [class.text-[var(--text-muted)]]="!menuOpen()"
      class="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
    >
      <svg lucideMenu [size]="15"></svg>
    </button>

    <ng-template
      cdkConnectedOverlay
      [cdkConnectedOverlayOrigin]="menuOrigin"
      [cdkConnectedOverlayOpen]="menuOpen()"
      [cdkConnectedOverlayHasBackdrop]="true"
      cdkConnectedOverlayBackdropClass="cdk-overlay-transparent-backdrop"
      [cdkConnectedOverlayPositions]="menuPositions"
      (backdropClick)="closeMenu()"
      (detach)="closeMenu()"
    >
      <div
        role="menu"
        aria-label="Application menu"
        data-testid="app-menu-popover"
        (keydown.escape)="closeMenu()"
        class="max-h-[80vh] w-64 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1.5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
      >
        @if (authService.connected()) {
          <!-- Workspace -->
          <div class="px-1.5">
            <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Workspace
            </div>
            <button
              type="button"
              role="menuitem"
              data-testid="app-menu-new-sql"
              (click)="runAction('new-sql')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideTerminal [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">New SQL Query</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="runAction('open-db')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideFolderOpen [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Open Database...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly() || !schemaStore.activeDatabase()"
              (click)="runAction('new-table')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:pointer-events-none disabled:opacity-40"
            >
              <svg lucideTable2 [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">New Table...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="!schemaStore.activeDatabase()"
              (click)="runAction('tables-overview')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:pointer-events-none disabled:opacity-40"
            >
              <svg lucideLayoutGrid [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Database Tables &amp; Sizes</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="runAction('overview')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideDatabase [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Workspace Overview</span>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="runAction('refresh-schema')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideRefreshCw [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Refresh Schema</span>
            </button>
            @if (canCloseActiveTab()) {
              <button
                type="button"
                role="menuitem"
                (click)="runAction('close-tab')"
                class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
              >
                <svg lucideX [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                <span class="flex-1 truncate">Close Active Tab</span>
              </button>
            }
          </div>

          <div class="my-1.5 border-t border-[var(--border-subtle)]"></div>

          <!-- Tools & Database -->
          <div class="px-1.5">
            <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Tools &amp; Database
            </div>
            <button
              type="button"
              role="menuitem"
              (click)="runAction('transfer')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideArrowLeftRight [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Import / Export...</span>
            </button>
            @if (configService.config()?.devApiEnabled) {
              <button
                type="button"
                role="menuitem"
                data-testid="app-menu-dev-api"
                (click)="runAction('dev-api')"
                class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
              >
                <svg lucideGlobe [size]="13" class="shrink-0 text-teal-600 dark:text-teal-400"></svg>
                <span class="flex-1 truncate">REST / GraphQL API...</span>
              </button>
            }
            <button
              type="button"
              role="menuitem"
              (click)="runAction('admin')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideShield [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Server Admin &amp; Metrics</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly()"
              (click)="runAction('create-db')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:pointer-events-none disabled:opacity-40"
            >
              <svg lucidePlus [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Create Database...</span>
            </button>
            <button
              type="button"
              role="menuitem"
              [disabled]="isReadOnly()"
              (click)="runAction('drop-db')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:pointer-events-none disabled:opacity-40 dark:text-red-400"
            >
              <svg lucideTrash2 [size]="13" class="shrink-0"></svg>
              <span class="flex-1 truncate">Drop Database...</span>
            </button>
          </div>

          <div class="my-1.5 border-t border-[var(--border-subtle)]"></div>
        }

        <!-- Connection -->
        <div class="px-1.5">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Connection
          </div>
          <button
            type="button"
            role="menuitem"
            (click)="runAction('connections')"
            class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucidePlug [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="flex-1 truncate">Manage Connections...</span>
          </button>
          @if (authService.connected()) {
            <button
              type="button"
              role="menuitem"
              (click)="runAction('switch-connection')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <svg lucideRefreshCw [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
              <span class="flex-1 truncate">Switch Connection...</span>
              <kbd class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">⌘⇧K</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              (click)="runAction('disconnect')"
              class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-red-600 hover:bg-red-500/10 dark:text-red-400"
            >
              <svg lucideLogOut [size]="13" class="shrink-0"></svg>
              <span class="flex-1 truncate">Disconnect</span>
            </button>
          }
        </div>

        <div class="my-1.5 border-t border-[var(--border-subtle)]"></div>

        <!-- Help -->
        <div class="px-1.5">
          <div class="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Help
          </div>
          <button
            type="button"
            role="menuitem"
            (click)="runAction('shortcuts')"
            class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideKeyboard [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="flex-1 truncate">Keyboard Shortcuts</span>
          </button>
          <button
            type="button"
            role="menuitem"
            (click)="runAction('about')"
            class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideInfo [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
            <span class="flex-1 truncate">About Bayan</span>
          </button>
        </div>
      </div>
    </ng-template>

    <!-- About / Shortcuts Dialog -->
    <dialog
      #aboutDialog
      aria-labelledby="about-title"
      closedby="any"
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
    >
      <div class="space-y-4 text-xs">
        <div class="flex items-center gap-3">
          <span class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent)] text-white dark:text-slate-950">
            @if (aboutMode() === 'shortcuts') {
              <svg lucideKeyboard [size]="18"></svg>
            } @else {
              <svg lucideDatabase [size]="18"></svg>
            }
          </span>
          <div>
            <h1 id="about-title" class="text-sm font-semibold">
              {{ aboutMode() === 'shortcuts' ? 'Keyboard Shortcuts' : 'About Bayan' }}
            </h1>
            <p class="text-[var(--text-muted)]">
              Cross-platform phpMyAdmin alternative (Go + Angular)
            </p>
          </div>
        </div>

        @if (aboutMode() === 'about') {
          <dl class="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
            <div class="flex justify-between">
              <dt class="text-[var(--text-muted)]">Version</dt>
              <dd class="font-mono">{{ configService.config()?.version || 'dev' }}</dd>
            </div>
            @if (commitHash(); as commit) {
              <div class="flex justify-between">
                <dt class="text-[var(--text-muted)]">Commit</dt>
                <dd class="font-mono">{{ commit }}</dd>
              </div>
            }
            <div class="flex justify-between">
              <dt class="text-[var(--text-muted)]">Mode</dt>
              <dd class="font-mono uppercase">{{ configService.config()?.mode || 'local' }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-[var(--text-muted)]">Engines</dt>
              <dd class="font-mono">{{ configService.config()?.supportedEngines?.join(', ') || 'mysql, mariadb, postgres' }}</dd>
            </div>
            @if (authService.session(); as sess) {
              <div class="flex justify-between">
                <dt class="text-[var(--text-muted)]">Connected</dt>
                <dd class="font-mono">{{ sess.engine }} ({{ sess.serverVersion || '-' }})</dd>
              </div>
            }
          </dl>
        } @else {
          <ul class="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3">
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Switch Connection</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Cmd / Ctrl + Shift + K</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Quick Search</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Cmd / Ctrl + K</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Run Query at Cursor / Selection</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Cmd / Ctrl + Enter</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Run All Queries</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Cmd / Ctrl + Shift + Enter</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Inspect Row (Vertical)</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Click Row</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Inline Edit Cell</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Double-click / F2 / Enter</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Save / Next / Cancel Inline</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Enter / Tab / Esc</kbd>
            </li>
            <li class="flex justify-between gap-4">
              <span class="text-[var(--text-muted)]">Set Cell to NULL</span>
              <kbd class="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono">Alt+0 / Cmd+Shift+Del</kbd>
            </li>
          </ul>
        }

        <div class="flex justify-end">
          <button
            type="button"
            autofocus
            (click)="closeAbout()"
            class="rounded-md bg-[var(--accent)] px-3.5 py-1.5 font-semibold text-white dark:text-slate-950"
          >
            Close
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class MenuBarComponent {
  readonly authService = inject(AuthService);
  readonly configService = inject(ConfigService);
  readonly connectionStore = inject(ConnectionStoreService);
  readonly schemaStore = inject(SchemaStoreService);
  readonly workspace = inject(WorkspaceService);

  readonly openSearch = output<void>();
  readonly openConnectionSwitcher = output<void>();
  readonly disconnect = output<void>();

  private readonly aboutDialogRef = viewChild<ElementRef<HTMLDialogElement>>('aboutDialog');

  readonly menuPositions = MENU_POSITIONS;
  readonly menuOpen = signal(false);
  readonly aboutMode = signal<'about' | 'shortcuts'>('about');

  readonly isReadOnly = computed(() => this.authService.session()?.readOnly ?? true);
  readonly commitHash = computed(() => {
    const commit = this.configService.config()?.commit?.trim();
    return commit && commit !== 'none' ? commit : null;
  });
  readonly canCloseActiveTab = computed(() => {
    const id = this.workspace.activeTabId();
    return !!id && this.workspace.canCloseTab(id);
  });

  toggleMenu(): void {
    this.menuOpen.update((v) => !v);
  }

  closeMenu(): void {
    this.menuOpen.set(false);
  }

  runAction(action: string): void {
    this.closeMenu();
    switch (action) {
      case 'connections':
        this.connectionStore.requestOpenManager();
        break;
      case 'switch-connection':
        this.openConnectionSwitcher.emit();
        break;
      case 'open-db':
        this.schemaStore.requestOpenDbDialog();
        break;
      case 'tables-overview':
        if (this.schemaStore.activeDatabase()) {
          this.workspace.openDatabaseTab(this.schemaStore.activeDatabase());
        }
        break;
      case 'create-db':
        this.schemaStore.requestCreateDbDialog();
        break;
      case 'drop-db':
        this.schemaStore.requestDropDbDialog();
        break;
      case 'new-sql':
        this.workspace.addSqlTab(this.schemaStore.activeDatabase() || undefined);
        break;
      case 'new-table':
        if (this.schemaStore.activeDatabase()) {
          this.workspace.openCreateTableTab(this.schemaStore.activeDatabase());
        }
        break;
      case 'transfer':
        this.workspace.openTransferTab(this.schemaStore.activeDatabase() || undefined);
        break;
      case 'dev-api':
        this.workspace.openDevApiTab(this.schemaStore.activeDatabase() || undefined);
        break;
      case 'close-tab': {
        const id = this.workspace.activeTabId();
        if (id) {
          this.workspace.closeTab(id);
        }
        break;
      }
      case 'disconnect':
        this.disconnect.emit();
        break;
      case 'search':
        this.openSearch.emit();
        break;
      case 'refresh-schema':
        void this.schemaStore.loadDatabases();
        if (this.schemaStore.activeDatabase()) {
          void this.schemaStore.refreshDatabase(this.schemaStore.activeDatabase());
        }
        break;
      case 'overview':
        this.workspace.openOverviewTab();
        break;
      case 'admin':
        this.workspace.openAdminTab();
        break;
      case 'shortcuts':
        this.aboutMode.set('shortcuts');
        this.aboutDialogRef()?.nativeElement.showModal();
        break;
      case 'about':
        this.aboutMode.set('about');
        this.aboutDialogRef()?.nativeElement.showModal();
        break;
    }
  }

  closeAbout(): void {
    this.aboutDialogRef()?.nativeElement.close();
  }
}
