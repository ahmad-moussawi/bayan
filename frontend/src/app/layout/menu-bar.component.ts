import { Menu, MenuBar, MenuItem } from '@angular/aria/menu';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideCheck, LucideDatabase, LucideKeyboard } from '@lucide/angular';
import { AuthService } from '../core/services/auth.service';
import { ConfigService } from '../core/services/config.service';
import { ConnectionStoreService } from '../core/services/connection-store.service';
import { SchemaStoreService } from '../core/services/schema-store.service';
import { ThemeService } from '../core/services/theme.service';
import { WorkspaceService } from '../core/services/workspace.service';

@Component({
  selector: 'app-menu-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0 items-center' },
  imports: [MenuBar, Menu, MenuItem, LucideCheck, LucideDatabase, LucideKeyboard],
  template: `
    <nav
      aria-label="Application menu bar"
      class="flex items-center text-xs select-none"
    >
      <div
        ngMenuBar
        #menuBar="ngMenuBar"
        (itemSelected)="onAction($event)"
        class="flex items-center gap-0.5"
      >
        <!-- File -->
        <div class="relative">
          <button
            type="button"
            ngMenuItem
            value="menu:file"
            [submenu]="fileMenu"
            class="rounded px-2 py-1 hover:bg-[var(--bg-elevated)] aria-expanded:bg-[var(--bg-elevated)]"
          >
            File
          </button>
          <div
            ngMenu
            #fileMenu="ngMenu"
            [hidden]="!fileMenu.visible()"
            class="absolute left-0 top-full z-50 mt-0.5 min-w-52 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
          >
            <button
              type="button"
              ngMenuItem
              value="file:connections"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <span>Manage Connections...</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:switch-connection"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Switch Connection...</span>
              <span class="font-mono text-[10px] text-[var(--text-muted)]">⌘/Ctrl+Shift+K</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:open-db"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Open Database...</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:new-sql"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>New SQL Query</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:new-table"
              [disabled]="!authService.connected() || isReadOnly() || !schemaStore.activeDatabase()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>New Table...</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:transfer"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Import / Export...</span>
            </button>
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
            <button
              type="button"
              ngMenuItem
              value="file:close-tab"
              [disabled]="!canCloseActiveTab()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Close Active Tab</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="file:disconnect"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Disconnect</span>
            </button>
          </div>
        </div>

        <!-- Edit -->
        <div class="relative">
          <button
            type="button"
            ngMenuItem
            value="menu:edit"
            [submenu]="editMenu"
            class="rounded px-2 py-1 hover:bg-[var(--bg-elevated)] aria-expanded:bg-[var(--bg-elevated)]"
          >
            Edit
          </button>
          <div
            ngMenu
            #editMenu="ngMenu"
            [hidden]="!editMenu.visible()"
            class="absolute left-0 top-full z-50 mt-0.5 min-w-52 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
          >
            <button
              type="button"
              ngMenuItem
              value="edit:search"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Quick Search...</span>
              <span class="font-mono text-[10px] text-[var(--text-muted)]">⌘/Ctrl+K</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="edit:refresh-schema"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Refresh Schema</span>
            </button>
          </div>
        </div>

        <!-- View -->
        <div class="relative">
          <button
            type="button"
            ngMenuItem
            value="menu:view"
            [submenu]="viewMenu"
            class="rounded px-2 py-1 hover:bg-[var(--bg-elevated)] aria-expanded:bg-[var(--bg-elevated)]"
          >
            View
          </button>
          <div
            ngMenu
            #viewMenu="ngMenu"
            [hidden]="!viewMenu.visible()"
            class="absolute left-0 top-full z-50 mt-0.5 min-w-56 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
          >
            <button
              type="button"
              ngMenuItem
              value="view:toggle-left-panel"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Left Sidebar (Schema)</span>
              @if (workspace.leftPanelOpen()) {
                <svg lucideCheck [size]="13"></svg>
              }
            </button>
            <button
              type="button"
              ngMenuItem
              value="view:toggle-right-panel"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Right Panel (Row Inspector)</span>
              @if (workspace.rightPanelOpen()) {
                <svg lucideCheck [size]="13"></svg>
              }
            </button>
            <button
              type="button"
              ngMenuItem
              value="view:toggle-theme"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <span>{{ themeService.isDark() ? 'Switch to Light Theme' : 'Switch to Dark Theme' }}</span>
            </button>
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
            <button
              type="button"
              ngMenuItem
              value="view:overview"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Overview</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="view:admin"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Server Admin &amp; Metrics</span>
            </button>
          </div>
        </div>

        <!-- Database -->
        <div class="relative">
          <button
            type="button"
            ngMenuItem
            value="menu:database"
            [submenu]="dbMenu"
            class="rounded px-2 py-1 hover:bg-[var(--bg-elevated)] aria-expanded:bg-[var(--bg-elevated)]"
          >
            Database
          </button>
          <div
            ngMenu
            #dbMenu="ngMenu"
            [hidden]="!dbMenu.visible()"
            class="absolute left-0 top-full z-50 mt-0.5 min-w-56 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
          >
            <button
              type="button"
              ngMenuItem
              value="db:open-db"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Open Database...</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="db:tables-overview"
              [disabled]="!authService.connected() || !schemaStore.activeDatabase()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Database Tables &amp; Sizes</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="db:create-db"
              [disabled]="!authService.connected() || isReadOnly()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Create Database...</span>
            </button>
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
            <button
              type="button"
              ngMenuItem
              value="db:new-sql"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Open SQL Query</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="db:admin"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Metrics &amp; Process List</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="db:users"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Users &amp; Privileges</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="db:transfer"
              [disabled]="!authService.connected()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)] disabled:opacity-40"
            >
              <span>Import / Export Wizard</span>
            </button>
            <div class="my-1 border-t border-[var(--border-subtle)]"></div>
            <button
              type="button"
              ngMenuItem
              value="db:drop-db"
              [disabled]="!authService.connected() || isReadOnly()"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10 disabled:opacity-40 dark:text-red-400"
            >
              <span>Drop Database...</span>
            </button>
          </div>
        </div>

        <!-- Help -->
        <div class="relative">
          <button
            type="button"
            ngMenuItem
            value="menu:help"
            [submenu]="helpMenu"
            class="rounded px-2 py-1 hover:bg-[var(--bg-elevated)] aria-expanded:bg-[var(--bg-elevated)]"
          >
            Help
          </button>
          <div
            ngMenu
            #helpMenu="ngMenu"
            [hidden]="!helpMenu.visible()"
            class="absolute left-0 top-full z-50 mt-0.5 min-w-48 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] py-1 shadow-[var(--shadow-popover)]"
          >
            <button
              type="button"
              ngMenuItem
              value="help:shortcuts"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <span>Keyboard Shortcuts</span>
            </button>
            <button
              type="button"
              ngMenuItem
              value="help:about"
              class="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--bg-elevated)]"
            >
              <span>About Bayan</span>
            </button>
          </div>
        </div>
      </div>
    </nav>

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
  readonly themeService = inject(ThemeService);
  readonly workspace = inject(WorkspaceService);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  readonly openSearch = output<void>();
  readonly openConnectionSwitcher = output<void>();
  readonly disconnect = output<void>();

  private readonly menuBarRef = viewChild<MenuBar<string>>('menuBar');
  private readonly aboutDialogRef = viewChild<ElementRef<HTMLDialogElement>>('aboutDialog');
  readonly aboutMode = signal<'about' | 'shortcuts'>('about');

  readonly isReadOnly = computed(() => this.authService.session()?.readOnly ?? true);
  readonly canCloseActiveTab = computed(() => {
    const id = this.workspace.activeTabId();
    return !!id && this.workspace.canCloseTab(id);
  });

  @HostListener('document:pointerdown', ['$event'])
  onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (target && !this.hostEl.nativeElement.contains(target)) {
      this.menuBarRef()?.close();
    }
  }

  onAction(action: string | undefined): void {
    this.menuBarRef()?.close();
    if (!action || action.startsWith('menu:')) {
      return;
    }

    switch (action) {
      case 'file:connections':
        this.connectionStore.requestOpenManager();
        break;
      case 'file:switch-connection':
        this.openConnectionSwitcher.emit();
        break;
      case 'file:open-db':
      case 'db:open-db':
        this.schemaStore.requestOpenDbDialog();
        break;
      case 'db:tables-overview':
        if (this.schemaStore.activeDatabase()) {
          this.workspace.openDatabaseTab(this.schemaStore.activeDatabase());
        }
        break;
      case 'db:create-db':
        this.schemaStore.requestCreateDbDialog();
        break;
      case 'db:drop-db':
        this.schemaStore.requestDropDbDialog();
        break;
      case 'file:new-sql':
      case 'db:new-sql':
        this.workspace.addSqlTab(this.schemaStore.activeDatabase() || undefined);
        break;
      case 'file:new-table':
        if (this.schemaStore.activeDatabase()) {
          this.workspace.openCreateTableTab(this.schemaStore.activeDatabase());
        }
        break;
      case 'file:transfer':
      case 'db:transfer':
        this.workspace.openTransferTab(this.schemaStore.activeDatabase() || undefined);
        break;
      case 'file:close-tab': {
        const id = this.workspace.activeTabId();
        if (id) {
          this.workspace.closeTab(id);
        }
        break;
      }
      case 'file:disconnect':
        this.disconnect.emit();
        break;
      case 'edit:search':
        this.openSearch.emit();
        break;
      case 'edit:refresh-schema':
        void this.schemaStore.loadDatabases();
        if (this.schemaStore.activeDatabase()) {
          void this.schemaStore.refreshDatabase(this.schemaStore.activeDatabase());
        }
        break;
      case 'view:toggle-left-panel':
        this.workspace.toggleLeftPanel();
        break;
      case 'view:toggle-right-panel':
        this.workspace.toggleRightPanel();
        break;
      case 'view:toggle-theme':
        this.themeService.toggle();
        break;
      case 'view:overview':
        this.workspace.openOverviewTab();
        break;
      case 'view:admin':
      case 'db:admin':
      case 'db:users':
        this.workspace.openAdminTab();
        break;
      case 'help:shortcuts':
        this.aboutMode.set('shortcuts');
        this.aboutDialogRef()?.nativeElement.showModal();
        break;
      case 'help:about':
        this.aboutMode.set('about');
        this.aboutDialogRef()?.nativeElement.showModal();
        break;
    }
  }

  closeAbout(): void {
    this.aboutDialogRef()?.nativeElement.close();
  }
}
