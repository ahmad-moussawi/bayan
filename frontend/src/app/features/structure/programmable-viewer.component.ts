import { Clipboard } from '@angular/cdk/clipboard';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ProgrammableKind } from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { ThemeService } from '../../core/services/theme.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { SqlEditorComponent } from '../sql-editor/sql-editor.component';

@Component({
  selector: 'app-programmable-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SqlEditorComponent],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
        <div class="flex items-center gap-2 text-xs">
          <span class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
            {{ kind() }}
          </span>
          <span class="font-mono font-semibold">
            {{ database() }}.{{ schemaName() ? schemaName() + '.' : '' }}{{ name() }}@if (kind() === 'trigger' && tableName()) { <span class="font-normal text-[var(--text-muted)]">on {{ tableName() }}</span> }
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          @if (kind() === 'materialized_view' && !isReadOnly()) {
            <button
              type="button"
              (click)="refreshMatView(false)"
              [disabled]="refreshing() || loading()"
              class="rounded bg-[var(--accent)] px-2.5 py-1 font-semibold text-white hover:opacity-90 disabled:opacity-50 dark:text-slate-950"
            >
              {{ refreshing() ? 'Refreshing...' : 'Refresh Data' }}
            </button>
            <button
              type="button"
              (click)="refreshMatView(true)"
              [disabled]="refreshing() || loading()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium disabled:opacity-50"
            >
              Refresh Concurrently
            </button>
          }
          <button
            type="button"
            (click)="load()"
            [disabled]="loading()"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
          >
            Reload DDL
          </button>
          <button
            type="button"
            (click)="copyDDL()"
            [disabled]="!ddl()"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
          >
            {{ copied() ? 'Copied' : 'Copy DDL' }}
          </button>
          <button
            type="button"
            (click)="openInSqlTab()"
            [disabled]="!ddl()"
            class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
          >
            Open in SQL Tab
          </button>
          @if (!isReadOnly()) {
            <button
              type="button"
              (click)="openDropDialog()"
              class="rounded bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
            >
              Drop
            </button>
          }
        </div>
      </div>

      @if (error(); as err) {
        <div class="border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }
      @if (notice(); as msg) {
        <div class="border-b border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          {{ msg }}
        </div>
      }

      <div class="min-h-0 flex-1 p-3">
        @if (loading()) {
          <p class="text-xs text-[var(--text-muted)]">Loading DDL...</p>
        } @else {
          <app-sql-editor
            [value]="ddl()"
            [dark]="themeService.isDark()"
            [dialect]="dialect()"
            (valueChange)="ddl.set($event)"
          />
        }
      </div>

      <dialog
        #dropDialog
        aria-labelledby="drop-prog-title"
        class="m-auto w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-xl"
      >
        <div class="space-y-4 text-xs">
          <h1 id="drop-prog-title" class="text-sm font-semibold">
            Drop {{ kind() }} <span class="font-mono">{{ name() }}</span>@if (kind() === 'trigger' && tableName()) { <span class="font-normal text-[var(--text-muted)]">on {{ tableName() }}</span> }?
          </h1>
          @if (dropPreviewSQL(); as sql) {
            <pre class="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 font-mono">{{ sql }}</pre>
          }
          <div class="flex justify-end gap-2">
            <button
              type="button"
              autofocus
              (click)="closeDropDialog()"
              class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              (click)="confirmDrop()"
              [disabled]="dropping()"
              class="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-40"
            >
              {{ dropping() ? 'Dropping...' : 'Drop' }}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  `,
})
export class ProgrammableViewerComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly clipboard = inject(Clipboard);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);
  readonly themeService = inject(ThemeService);

  readonly tabId = input.required<string>();
  readonly database = input.required<string>();
  readonly schemaName = input<string>('');
  readonly tableName = input<string>('');
  readonly kind = input.required<ProgrammableKind>();
  readonly name = input.required<string>();

  private readonly dropDialogRef = viewChild<ElementRef<HTMLDialogElement>>('dropDialog');

  readonly ddl = signal('');
  readonly loading = signal(false);
  readonly refreshing = signal(false);
  readonly dropping = signal(false);
  readonly copied = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly dropPreviewSQL = signal<string | null>(null);

  readonly isReadOnly = computed(() => this.auth.session()?.readOnly ?? true);
  readonly dialect = computed<'mysql' | 'mariadb' | 'postgres' | 'sqlite'>(() => {
    const eng = this.auth.session()?.engine;
    if (eng === 'postgres') return 'postgres';
    if (eng === 'mariadb') return 'mariadb';
    if (eng === 'sqlite') return 'sqlite';
    return 'mysql';
  });

  constructor() {
    effect(() => {
      this.database();
      this.schemaName();
      this.tableName();
      this.kind();
      this.name();
      void this.load();
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.notice.set(null);
    this.copied.set(false);
    try {
      const sch = this.schemaName() || undefined;
      const tbl = this.tableName() || undefined;
      const text = await this.api.showCreateProgrammable(
        this.database(),
        this.kind(),
        this.name(),
        sch,
        tbl
      );
      this.ddl.set(text);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to load object DDL'));
    } finally {
      this.loading.set(false);
    }
  }

  async refreshMatView(concurrently: boolean): Promise<void> {
    this.refreshing.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const res = await this.api.refreshMaterializedView(this.database(), this.name(), {
        schema: this.schemaName() || undefined,
        concurrently,
      });
      await this.schemaStore.refreshDatabase(this.database());
      this.notice.set(res.sql || `Refreshed materialized view ${this.name()}`);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to refresh materialized view'));
    } finally {
      this.refreshing.set(false);
    }
  }

  copyDDL(): void {
    this.clipboard.copy(this.ddl());
    this.copied.set(true);
  }

  openInSqlTab(): void {
    this.workspace.addSqlTab(this.database(), this.ddl(), this.schemaName() || undefined);
  }

  async openDropDialog(): Promise<void> {
    try {
      const res = await this.api.dropProgrammable(
        this.database(),
        this.kind(),
        this.name(),
        true,
        this.schemaName() || undefined,
        this.tableName() || undefined
      );
      this.dropPreviewSQL.set(res.sql);
    } catch {
      const prefix = this.schemaName() ? `${this.schemaName()}.` : `${this.database()}.`;
      this.dropPreviewSQL.set(
        `DROP ${this.kind().replace('_', ' ').toUpperCase()} ${prefix}${this.name()}`
      );
    }
    this.dropDialogRef()?.nativeElement.showModal();
  }

  closeDropDialog(): void {
    this.dropDialogRef()?.nativeElement.close();
  }

  async confirmDrop(): Promise<void> {
    this.dropping.set(true);
    this.error.set(null);
    try {
      await this.api.dropProgrammable(
        this.database(),
        this.kind(),
        this.name(),
        false,
        this.schemaName() || undefined,
        this.tableName() || undefined
      );
      this.closeDropDialog();
      await this.schemaStore.refreshDatabase(this.database());
      this.workspace.closeTab(this.tabId());
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to drop object'));
    } finally {
      this.dropping.set(false);
    }
  }
}
