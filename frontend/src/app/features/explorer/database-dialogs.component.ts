import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideCheck,
  LucideDatabase,
  LucideFolderOpen,
  LucidePlus,
  LucideRefreshCw,
  LucideSearch,
  LucideTriangleExclamationPoint,
  LucideX,
} from '@lucide/angular';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

const DEFAULT_SYSTEM_DATABASES = [
  'information_schema',
  'mysql',
  'performance_schema',
  'sys',
];

@Component({
  selector: 'app-database-dialogs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    LucideFolderOpen,
    LucideDatabase,
    LucidePlus,
    LucideRefreshCw,
    LucideSearch,
    LucideCheck,
    LucideX,
    LucideTriangleExclamationPoint,
  ],
  template: `
    <!-- Open Database Dialog -->
    <dialog
      #openDbDialog
      aria-labelledby="open-db-title"
      closedby="any"
      class="m-auto w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-0 text-[var(--text-primary)] shadow-2xl"
    >
      <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3 text-xs">
        <div class="flex items-center gap-2">
          <svg lucideFolderOpen [size]="15" class="text-[var(--accent)]"></svg>
          <h1 id="open-db-title" class="text-sm font-semibold">Open Databases</h1>
        </div>
        <div class="flex items-center gap-1.5">
          @if (!isReadOnly()) {
            <button
              type="button"
              (click)="switchToCreateDb()"
              class="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium hover:opacity-85"
            >
              <svg lucidePlus [size]="12"></svg>
              <span>New DB</span>
            </button>
          }
          <button
            type="button"
            (click)="refreshServerDatabases()"
            [disabled]="schemaStore.loadingDatabases()"
            title="Refresh server database list"
            aria-label="Refresh server database list"
            class="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:opacity-85 disabled:opacity-40"
          >
            <svg lucideRefreshCw [size]="12" [class.animate-spin]="schemaStore.loadingDatabases()"></svg>
          </button>
          <button
            type="button"
            (click)="closeOpenDbDialog()"
            aria-label="Close open database dialog"
            class="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <svg lucideX [size]="14"></svg>
          </button>
        </div>
      </div>

      <div class="space-y-2.5 p-4 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="relative flex min-w-0 flex-1 items-center">
            <svg
              lucideSearch
              [size]="13"
              class="pointer-events-none absolute left-2.5 text-[var(--text-muted)]"
            ></svg>
            <input
              #openSearchInput
              [ngModel]="openSearch()"
              (ngModelChange)="openSearch.set($event)"
              name="openDbSearch"
              type="search"
              placeholder="Search server databases..."
              aria-label="Search server databases"
              class="h-8 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] pl-8 pr-2.5 text-xs focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <label class="flex shrink-0 cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            <input
              [ngModel]="showSystemDbs()"
              (ngModelChange)="showSystemDbs.set($event)"
              name="showSystemDbs"
              type="checkbox"
            />
            <span>Show system</span>
          </label>
        </div>

        <div class="max-h-72 divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]">
          @if (schemaStore.loadingDatabases() && schemaStore.databases().length === 0) {
            <div class="p-4 text-center text-[var(--text-muted)]">Loading databases...</div>
          } @else {
            @for (db of selectableDatabases(); track db.name) {
              @let selected = isDbSelected(db.name);
              @let alreadyOpen = isDbAlreadyOpened(db.name);
              <button
                type="button"
                (click)="toggleDbSelection(db.name)"
                (dblclick)="openSingleAndClose(db.name)"
                class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-elevated)]"
                [class.bg-[var(--accent)]/8]="selected"
              >
                <div class="flex min-w-0 items-center gap-2">
                  <span
                    class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                    [class.border-[var(--accent)]]="selected"
                    [class.bg-[var(--accent)]]="selected"
                    [class.text-white]="selected"
                    [class.dark:text-slate-950]="selected"
                    [class.border-[var(--border-subtle)]]="!selected"
                    [class.bg-[var(--bg-panel)]]="!selected"
                  >
                    @if (selected) {
                      <svg lucideCheck [size]="11"></svg>
                    }
                  </span>
                  <svg lucideDatabase [size]="13" class="shrink-0 text-[var(--text-muted)]"></svg>
                  <span class="truncate font-mono font-medium">{{ db.name }}</span>
                  @if (alreadyOpen) {
                    <span class="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      Opened
                    </span>
                  }
                </div>
                @if (db.charset || db.collation) {
                  <span class="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                    {{ db.charset || db.collation }}
                  </span>
                }
              </button>
            } @empty {
              <div class="p-4 text-center text-[var(--text-muted)]">
                No matching databases found.
              </div>
            }
          }
        </div>

        <div class="flex items-center justify-between gap-3 pt-1">
          <span class="min-w-0 flex-1 text-[11px] text-[var(--text-muted)]">
            {{ selectedDbs().size }} selected · double-click to open
          </span>
          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              (click)="closeOpenDbDialog()"
              class="whitespace-nowrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="applyOpenSelection()"
              class="whitespace-nowrap rounded-md bg-[var(--accent)] px-3.5 py-1.5 font-semibold text-white hover:opacity-90 dark:text-slate-950"
            >
              Open Selected
            </button>
          </div>
        </div>
      </div>
    </dialog>

    <!-- Create Database Dialog -->
    <dialog
      #createDbDialog
      aria-labelledby="create-db-title"
      closedby="any"
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
    >
      <form (ngSubmit)="submitCreateDb(false)" class="space-y-4 text-xs">
        <div class="flex items-center justify-between">
          <h1 id="create-db-title" class="text-sm font-semibold">Create Database</h1>
          <button
            type="button"
            (click)="closeCreateDbDialog()"
            aria-label="Close create database dialog"
            class="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideX [size]="14"></svg>
          </button>
        </div>

        <label class="block">
          <span class="mb-1 block font-medium text-[var(--text-muted)]">Database Name</span>
          <input
            #createDbInput
            [(ngModel)]="newDbName"
            name="newDbName"
            type="text"
            required
            placeholder="my_database"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          />
        </label>

        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">{{ isPostgres() ? 'Encoding' : 'Charset' }}</span>
            <select
              [(ngModel)]="newDbCharset"
              (ngModelChange)="onCharsetChange($event)"
              name="newDbCharset"
              class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-xs"
            >
              <option value="">Server default</option>
              @for (cs of schemaStore.charsets(); track cs.charset) {
                <option [value]="cs.charset">{{ cs.charset }}</option>
              }
            </select>
          </label>

          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Collation</span>
            <select
              [(ngModel)]="newDbCollation"
              name="newDbCollation"
              class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5 text-xs"
            >
              <option value="">{{ isPostgres() ? 'Server default' : 'Charset default' }}</option>
              @for (col of availableCollations(); track col) {
                <option [value]="col">{{ col }}</option>
              }
            </select>
          </label>
        </div>

        @if (isPostgres()) {
          <div class="grid grid-cols-2 gap-3">
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Owner (optional)</span>
              <input
                [(ngModel)]="newDbOwner"
                name="newDbOwner"
                type="text"
                placeholder="Current role"
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
              />
            </label>

            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Template (optional)</span>
              <input
                [(ngModel)]="newDbTemplate"
                name="newDbTemplate"
                type="text"
                placeholder="template0 / template1"
                class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
          </div>
        }

        @if (dbDialogPreviewSQL(); as sql) {
          <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
        }

        @if (dbDialogError(); as err) {
          <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-red-700 dark:text-red-300">
            {{ err }}
          </div>
        }

        <div class="flex justify-end gap-2">
          <button
            type="button"
            (click)="closeCreateDbDialog()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            (click)="submitCreateDb(true)"
            [disabled]="!newDbName.trim() || dbDialogBusy()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium disabled:opacity-40"
          >
            Preview SQL
          </button>
          <button
            type="submit"
            [disabled]="!newDbName.trim() || dbDialogBusy()"
            class="rounded-md bg-[var(--accent)] px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:text-slate-950"
          >
            Create
          </button>
        </div>
      </form>
    </dialog>

    <!-- Guarded Drop Database Confirmation Dialog (Menu Bar only) -->
    <dialog
      #dropDbDialog
      aria-labelledby="drop-db-title"
      closedby="any"
      class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
    >
      <div class="space-y-4 text-xs">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2 text-red-600 dark:text-red-400">
            <svg lucideTriangleExclamationPoint [size]="16"></svg>
            <h1 id="drop-db-title" class="text-sm font-semibold">Drop Database</h1>
          </div>
          <button
            type="button"
            (click)="closeDropDbDialog()"
            aria-label="Close drop database dialog"
            class="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)]"
          >
            <svg lucideX [size]="14"></svg>
          </button>
        </div>

        <label class="block">
          <span class="mb-1 block font-medium text-[var(--text-muted)]">Target Database</span>
          <select
            [ngModel]="dropDbTarget()"
            (ngModelChange)="onDropTargetChange($event)"
            name="dropDbTarget"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          >
            <option value="">Select a database...</option>
            @for (db of nonSystemDatabases(); track db.name) {
              <option [value]="db.name">{{ db.name }}</option>
            }
          </select>
        </label>

        @if (dropDbTarget()) {
          <p class="text-[var(--text-muted)]">
            This permanently deletes all tables and data in
            <code class="font-mono font-semibold text-[var(--text-primary)]">{{ dropDbTarget() }}</code>.
            Type the exact database name below to confirm.
          </p>

          @if (dropDbPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono text-[11px]">{{ sql }}</pre>
          }

          @if (isPostgres()) {
            <label class="flex items-center gap-2 text-[var(--text-muted)]">
              <input
                [ngModel]="dropDbForce()"
                (ngModelChange)="onDropForceChange($event)"
                name="dropDbForce"
                type="checkbox"
              />
              <span>Force disconnect active sessions (<code class="font-mono">WITH (FORCE)</code>)</span>
            </label>
          }

          <input
            [(ngModel)]="dropDbConfirmName"
            name="dropDbConfirmName"
            type="text"
            [placeholder]="dropDbTarget()"
            class="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-xs"
          />
        }

        @if (dbDialogError(); as err) {
          <div class="rounded-md border border-red-500/30 bg-red-500/10 p-2 text-red-700 dark:text-red-300">
            {{ err }}
          </div>
        }

        <div class="flex justify-end gap-2">
          <button
            type="button"
            autofocus
            (click)="closeDropDbDialog()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
          >
            Cancel
          </button>
          <button
            type="button"
            (click)="confirmDropDb()"
            [disabled]="!dropDbTarget() || dropDbConfirmName !== dropDbTarget() || dbDialogBusy()"
            class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-40"
          >
            Drop Database
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class DatabaseDialogsComponent {
  readonly schemaStore = inject(SchemaStoreService);
  private readonly auth = inject(AuthService);
  private readonly api = inject(DbApiService);
  private readonly workspace = inject(WorkspaceService);

  private readonly openDbDialogRef = viewChild<ElementRef<HTMLDialogElement>>('openDbDialog');
  private readonly createDbDialogRef = viewChild<ElementRef<HTMLDialogElement>>('createDbDialog');
  private readonly dropDbDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropDbDialog');
  private readonly openSearchInputRef = viewChild<ElementRef<HTMLInputElement>>('openSearchInput');
  private readonly createDbInputRef = viewChild<ElementRef<HTMLInputElement>>('createDbInput');

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly isPostgres = computed(() => this.auth.session()?.engine === 'postgres');
  readonly systemDatabases = computed(() => {
    const list = this.auth.session()?.capabilities?.systemDatabases;
    return new Set((list && list.length > 0 ? list : DEFAULT_SYSTEM_DATABASES).map((d) => d.toLowerCase()));
  });

  // Open DB dialog state
  readonly openSearch = signal('');
  readonly showSystemDbs = signal(false);
  readonly selectedDbs = signal<Set<string>>(new Set());

  // Create DB dialog state
  newDbName = '';
  newDbCharset = 'utf8mb4';
  newDbCollation = 'utf8mb4_unicode_ci';
  newDbOwner = '';
  newDbTemplate = '';
  readonly dbDialogPreviewSQL = signal<string | null>(null);
  readonly dbDialogError = signal<string | null>(null);
  readonly dbDialogBusy = signal(false);

  // Drop DB dialog state
  readonly dropDbTarget = signal('');
  readonly dropDbForce = signal(false);
  readonly dropDbPreviewSQL = signal<string | null>(null);
  dropDbConfirmName = '';

  private lastOpenSeq = this.schemaStore.openDbDialogSeq();
  private lastCreateSeq = this.schemaStore.createDbDialogSeq();
  private lastDropSeq = this.schemaStore.dropDbDialogSeq();

  readonly availableCollations = computed(() => {
    const cs = this.schemaStore.charsets().find((c) => c.charset === this.newDbCharset);
    return cs?.collations ?? [];
  });

  readonly nonSystemDatabases = computed(() => {
    const sys = this.systemDatabases();
    return this.schemaStore.databases().filter((d) => !sys.has(d.name.toLowerCase()));
  });

  readonly selectableDatabases = computed(() => {
    const q = this.openSearch().trim().toLowerCase();
    const includeSystem = this.showSystemDbs();
    const sys = this.systemDatabases();
    return this.schemaStore.databases().filter((db) => {
      if (!includeSystem && sys.has(db.name.toLowerCase())) {
        return false;
      }
      if (q && !db.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  });

  constructor() {
    effect(() => {
      const seq = this.schemaStore.openDbDialogSeq();
      if (seq > this.lastOpenSeq) {
        this.lastOpenSeq = seq;
        untracked(() => this.showOpenDbDialog());
      }
    });

    effect(() => {
      const seq = this.schemaStore.createDbDialogSeq();
      if (seq > this.lastCreateSeq) {
        this.lastCreateSeq = seq;
        untracked(() => void this.showCreateDbDialog());
      }
    });

    effect(() => {
      const seq = this.schemaStore.dropDbDialogSeq();
      if (seq > this.lastDropSeq) {
        this.lastDropSeq = seq;
        untracked(() => void this.showDropDbDialog());
      }
    });
  }

  private showOpenDbDialog(): void {
    this.openSearch.set('');
    this.selectedDbs.set(new Set(this.schemaStore.openedDatabases()));
    if (this.schemaStore.databases().length === 0) {
      void this.schemaStore.loadDatabases();
    }
    const dlg = this.openDbDialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
      setTimeout(() => this.openSearchInputRef()?.nativeElement.focus(), 0);
    }
  }

  closeOpenDbDialog(): void {
    this.openDbDialogRef()?.nativeElement.close();
  }

  async refreshServerDatabases(): Promise<void> {
    await this.schemaStore.loadDatabases();
  }

  isDbSelected(name: string): boolean {
    return this.selectedDbs().has(name);
  }

  isDbAlreadyOpened(name: string): boolean {
    return this.schemaStore.openedDatabases().includes(name);
  }

  toggleDbSelection(name: string): void {
    this.selectedDbs.update((curr) => {
      const next = new Set(curr);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }

  openSingleAndClose(name: string): void {
    this.schemaStore.openDatabase(name);
    this.closeOpenDbDialog();
  }

  applyOpenSelection(): void {
    this.schemaStore.setOpenedDatabases(Array.from(this.selectedDbs()));
    this.closeOpenDbDialog();
  }

  switchToCreateDb(): void {
    this.closeOpenDbDialog();
    this.schemaStore.requestCreateDbDialog();
  }

  private async showCreateDbDialog(): Promise<void> {
    this.newDbName = '';
    this.newDbOwner = '';
    this.newDbTemplate = '';
    this.dbDialogPreviewSQL.set(null);
    this.dbDialogError.set(null);
    await this.schemaStore.loadCharsets();
    if (this.isPostgres()) {
      this.newDbCharset = '';
      this.newDbCollation = '';
    } else {
      const utf8mb4 = this.schemaStore.charsets().find((c) => c.charset === 'utf8mb4');
      if (utf8mb4) {
        this.newDbCharset = utf8mb4.charset;
        this.newDbCollation = utf8mb4.defaultCollation;
      } else {
        this.newDbCharset = '';
        this.newDbCollation = '';
      }
    }
    const dlg = this.createDbDialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
      setTimeout(() => this.createDbInputRef()?.nativeElement.focus(), 0);
    }
  }

  closeCreateDbDialog(): void {
    this.createDbDialogRef()?.nativeElement.close();
  }

  onCharsetChange(charset: string): void {
    if (this.isPostgres()) {
      this.newDbCollation = '';
      return;
    }
    const cs = this.schemaStore.charsets().find((c) => c.charset === charset);
    this.newDbCollation = cs?.defaultCollation ?? '';
  }

  async submitCreateDb(preview: boolean): Promise<void> {
    const name = this.newDbName.trim();
    if (!name) {
      return;
    }
    this.dbDialogBusy.set(true);
    this.dbDialogError.set(null);
    try {
      const res = await this.api.createDatabase({
        name,
        charset: this.newDbCharset || undefined,
        collation: this.newDbCollation || undefined,
        owner: this.newDbOwner.trim() || undefined,
        template: this.newDbTemplate.trim() || undefined,
        preview,
      });
      if (preview) {
        this.dbDialogPreviewSQL.set(res.sql);
      } else {
        this.closeCreateDbDialog();
        await this.schemaStore.loadDatabases(name);
      }
    } catch (err: unknown) {
      this.dbDialogError.set(extractApiError(err, 'Failed to create database'));
    } finally {
      this.dbDialogBusy.set(false);
    }
  }

  private async showDropDbDialog(): Promise<void> {
    if (this.schemaStore.databases().length === 0) {
      await this.schemaStore.loadDatabases();
    }
    const requestedTarget = this.schemaStore.dropDbTargetRequest?.() ?? null;
    if (this.schemaStore.dropDbTargetRequest) {
      this.schemaStore.dropDbTargetRequest.set(null);
    }
    const active = this.schemaStore.activeDatabase();
    const nonSys = this.nonSystemDatabases();
    const sys = this.systemDatabases();
    const initialTarget =
      requestedTarget && !sys.has(requestedTarget.toLowerCase())
        ? requestedTarget
        : active && !sys.has(active.toLowerCase())
          ? active
          : (nonSys[0]?.name ?? '');

    this.dropDbConfirmName = '';
    this.dropDbForce.set(false);
    this.dbDialogError.set(null);
    await this.onDropTargetChange(initialTarget);
    const dlg = this.dropDbDialogRef()?.nativeElement;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }

  async onDropTargetChange(target: string): Promise<void> {
    this.dropDbTarget.set(target);
    this.dropDbConfirmName = '';
    this.dbDialogError.set(null);
    this.dropDbPreviewSQL.set(null);
    if (!target) {
      return;
    }
    try {
      const prev = await this.api.dropDatabase(target, true, this.dropDbForce());
      this.dropDbPreviewSQL.set(prev.sql);
    } catch {
      const q = this.auth.session()?.capabilities?.identifierQuote || '`';
      this.dropDbPreviewSQL.set(`DROP DATABASE ${q}${target}${q}`);
    }
  }

  async onDropForceChange(force: boolean): Promise<void> {
    this.dropDbForce.set(force);
    const target = this.dropDbTarget();
    if (!target) {
      return;
    }
    try {
      const prev = await this.api.dropDatabase(target, true, force);
      this.dropDbPreviewSQL.set(prev.sql);
    } catch {
      // Ignore preview refresh error
    }
  }

  closeDropDbDialog(): void {
    this.dropDbDialogRef()?.nativeElement.close();
  }

  async confirmDropDb(): Promise<void> {
    const dbName = this.dropDbTarget();
    if (!dbName || this.dropDbConfirmName !== dbName) {
      return;
    }
    this.dbDialogBusy.set(true);
    this.dbDialogError.set(null);
    try {
      await this.api.dropDatabase(dbName, false, this.dropDbForce());
      this.closeDropDbDialog();
      this.workspace.closeTabsForDatabase(dbName);
      this.schemaStore.closeDatabase(dbName);
      await this.schemaStore.loadDatabases();
    } catch (err: unknown) {
      this.dbDialogError.set(extractApiError(err, 'Failed to drop database'));
    } finally {
      this.dbDialogBusy.set(false);
    }
  }
}
