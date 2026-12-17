import { CdkScrollable } from '@angular/cdk/scrolling';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideX } from '@lucide/angular';
import {
  ColumnSpec,
  CreateTableRequest,
  ForeignKeySpec,
  IndexSpec,
} from '../../core/models/database.model';
import { AuthService, extractApiError } from '../../core/services/auth.service';
import { DbApiService } from '../../core/services/db-api.service';
import { SchemaStoreService } from '../../core/services/schema-store.service';
import { WorkspaceService } from '../../core/services/workspace.service';

interface DesignerColumnRow {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  autoIncrement: boolean;
  defaultValue: string;
  defaultExpr: boolean;
  comment: string;
}

interface DesignerIndexRow {
  name: string;
  columnsCsv: string;
  unique: boolean;
  type: string;
}

interface DesignerFKRow {
  name: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onDelete: string;
  onUpdate: string;
}

const MYSQL_COMMON_TYPES = [
  'BIGINT UNSIGNED',
  'INT',
  'VARCHAR(255)',
  'TEXT',
  'BOOLEAN',
  'DECIMAL(10,2)',
  'DATETIME',
  'TIMESTAMP',
  'JSON',
  'BLOB',
];

const POSTGRES_COMMON_TYPES = [
  'bigint',
  'integer',
  'smallint',
  'text',
  'varchar(255)',
  'boolean',
  'numeric(10,2)',
  'double precision',
  'timestamp with time zone',
  'date',
  'uuid',
  'jsonb',
  'bytea',
];

const SQLITE_COMMON_TYPES = [
  'INTEGER',
  'TEXT',
  'REAL',
  'BLOB',
  'NUMERIC',
  'VARCHAR(255)',
  'DATETIME',
];

@Component({
  selector: 'app-table-designer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkScrollable, FormsModule, LucideX],
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <!-- Header -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-2.5">
        <div class="text-xs">
          <span class="font-semibold">Create Table</span>
          <span class="mx-1.5 text-[var(--text-muted)]">in</span>
          <code class="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono">
            {{ database() }}{{ schemaName() ? '.' + schemaName() : '' }}
          </code>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            (click)="previewSQL()"
            [disabled]="busy()"
            class="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-medium hover:opacity-85"
          >
            Preview SQL
          </button>
          <button
            type="button"
            (click)="create()"
            [disabled]="busy() || !tableName.trim()"
            class="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:text-slate-950"
          >
            {{ busy() ? 'Creating...' : 'Create Table' }}
          </button>
        </div>
      </div>

      @if (error(); as err) {
        <div class="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300">
          {{ err }}
        </div>
      }

      <div cdkScrollable class="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        <!-- Table Metadata -->
        <div class="grid gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 sm:grid-cols-4">
          <label class="block">
            <span class="mb-1 block font-medium text-[var(--text-muted)]">Table Name</span>
            <input
              [(ngModel)]="tableName"
              name="tableName"
              type="text"
              placeholder="orders"
              class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono"
            />
          </label>
          @if (!isPostgres() && !isSqlite()) {
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Engine</span>
              <select
                [(ngModel)]="engine"
                name="engine"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="InnoDB">InnoDB</option>
                <option value="MyISAM">MyISAM</option>
                <option value="MEMORY">MEMORY</option>
              </select>
            </label>
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Charset</span>
              <select
                [(ngModel)]="charset"
                name="charset"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1.5"
              >
                <option value="utf8mb4">utf8mb4</option>
                <option value="utf8">utf8</option>
                <option value="latin1">latin1</option>
              </select>
            </label>
          }
          @if (!isSqlite()) {
            <label class="block">
              <span class="mb-1 block font-medium text-[var(--text-muted)]">Comment</span>
              <input
                [(ngModel)]="comment"
                name="comment"
                type="text"
                placeholder="Optional comment"
                class="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 py-1.5"
              />
            </label>
          }
        </div>

        <!-- Columns -->
        <section class="space-y-2">
          <div class="flex items-center justify-between">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Columns
            </h2>
            <button
              type="button"
              (click)="addColumn()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              + Add Column
            </button>
          </div>

          <div class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
            <table class="w-full border-collapse text-left">
              <thead class="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                <tr>
                  <th class="px-2.5 py-2">Name</th>
                  <th class="px-2.5 py-2">Type</th>
                  <th class="px-2.5 py-2 text-center">Null</th>
                  <th class="px-2.5 py-2 text-center">PK</th>
                  <th class="px-2.5 py-2 text-center">{{ isPostgres() ? 'Identity' : 'AI' }}</th>
                  <th class="px-2.5 py-2">Default</th>
                  <th class="px-2.5 py-2 text-center">Expr</th>
                  @if (!isSqlite()) {
                    <th class="px-2.5 py-2">Comment</th>
                  }
                  <th class="px-2.5 py-2"></th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[var(--border-subtle)]">
                @for (col of columns(); track $index; let i = $index) {
                  <tr>
                    <td class="p-1.5">
                      <input
                        [(ngModel)]="col.name"
                        [name]="'col_name_' + i"
                        type="text"
                        class="w-36 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                      />
                    </td>
                    <td class="p-1.5">
                      <input
                        [(ngModel)]="col.type"
                        [name]="'col_type_' + i"
                        list="woodb-common-types"
                        type="text"
                        class="w-40 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                      />
                    </td>
                    <td class="p-1.5 text-center">
                      <input [(ngModel)]="col.nullable" [name]="'col_null_' + i" type="checkbox" />
                    </td>
                    <td class="p-1.5 text-center">
                      <input [(ngModel)]="col.primaryKey" [name]="'col_pk_' + i" type="checkbox" />
                    </td>
                    <td class="p-1.5 text-center">
                      <input [(ngModel)]="col.autoIncrement" [name]="'col_ai_' + i" type="checkbox" />
                    </td>
                    <td class="p-1.5">
                      <input
                        [(ngModel)]="col.defaultValue"
                        [name]="'col_def_' + i"
                        type="text"
                        placeholder="none"
                        class="w-32 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                      />
                    </td>
                    <td class="p-1.5 text-center">
                      <input
                        [(ngModel)]="col.defaultExpr"
                        [name]="'col_expr_' + i"
                        type="checkbox"
                        title="Treat default as SQL expression (e.g. CURRENT_TIMESTAMP)"
                      />
                    </td>
                    @if (!isSqlite()) {
                      <td class="p-1.5">
                        <input
                          [(ngModel)]="col.comment"
                          [name]="'col_cmt_' + i"
                          type="text"
                          class="w-32 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1"
                        />
                      </td>
                    }
                    <td class="p-1.5 text-right">
                      <button
                        type="button"
                        (click)="removeColumn(i)"
                        [disabled]="columns().length <= 1"
                        aria-label="Remove column"
                        class="inline-flex h-6 w-6 items-center justify-center rounded text-red-600 hover:bg-red-500/10 disabled:opacity-30 dark:text-red-400"
                      >
                        <svg lucideX [size]="13"></svg>
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <datalist id="woodb-common-types">
            @for (t of commonTypes(); track t) {
              <option [value]="t"></option>
            }
          </datalist>
        </section>

        <!-- Indexes -->
        <section class="space-y-2">
          <div class="flex items-center justify-between">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Indexes
            </h2>
            <button
              type="button"
              (click)="addIndex()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              + Add Index
            </button>
          </div>
          @if (indexes().length > 0) {
            <div class="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
              @for (idx of indexes(); track $index; let i = $index) {
                <div class="grid grid-cols-12 items-center gap-2">
                  <input
                    [(ngModel)]="idx.name"
                    [name]="'idx_name_' + i"
                    placeholder="idx_name"
                    class="col-span-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <input
                    [(ngModel)]="idx.columnsCsv"
                    [name]="'idx_cols_' + i"
                    placeholder="col1, col2"
                    class="col-span-4 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <select
                    [(ngModel)]="idx.type"
                    [name]="'idx_type_' + i"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1"
                  >
                    @for (m of indexMethods(); track m) {
                      <option [value]="m">{{ m }}</option>
                    }
                  </select>
                  <label class="col-span-2 flex items-center gap-1.5">
                    <input [(ngModel)]="idx.unique" [name]="'idx_uq_' + i" type="checkbox" />
                    <span>Unique</span>
                  </label>
                  <button
                    type="button"
                    (click)="removeIndex(i)"
                    aria-label="Remove index"
                    class="col-span-1 inline-flex h-6 w-6 items-center justify-center justify-self-end rounded text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <svg lucideX [size]="13"></svg>
                  </button>
                </div>
              }
            </div>
          }
        </section>

        <!-- Foreign Keys -->
        <section class="space-y-2">
          <div class="flex items-center justify-between">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Foreign Keys
            </h2>
            <button
              type="button"
              (click)="addFK()"
              class="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-medium"
            >
              + Add Foreign Key
            </button>
          </div>
          @if (foreignKeys().length > 0) {
            <div class="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3">
              @for (fk of foreignKeys(); track $index; let i = $index) {
                <div class="grid grid-cols-12 items-center gap-2">
                  <input
                    [(ngModel)]="fk.name"
                    [name]="'fk_name_' + i"
                    placeholder="fk_name"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <input
                    [(ngModel)]="fk.column"
                    [name]="'fk_col_' + i"
                    placeholder="column"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <input
                    [(ngModel)]="fk.referencedTable"
                    [name]="'fk_reftbl_' + i"
                    list="woodb-ref-tables"
                    placeholder="ref_table"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <input
                    [(ngModel)]="fk.referencedColumn"
                    [name]="'fk_refcol_' + i"
                    placeholder="ref_col"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2 py-1 font-mono"
                  />
                  <select
                    [(ngModel)]="fk.onDelete"
                    [name]="'fk_del_' + i"
                    class="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-1"
                  >
                    <option value="">ON DELETE (default)</option>
                    <option value="CASCADE">CASCADE</option>
                    <option value="RESTRICT">RESTRICT</option>
                    <option value="SET NULL">SET NULL</option>
                    <option value="NO ACTION">NO ACTION</option>
                  </select>
                  <select
                    [(ngModel)]="fk.onUpdate"
                    [name]="'fk_upd_' + i"
                    class="col-span-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-app)] px-1.5 py-1"
                  >
                    <option value="">UPD</option>
                    <option value="CASCADE">CASCADE</option>
                    <option value="RESTRICT">RESTRICT</option>
                    <option value="NO ACTION">NO ACTION</option>
                  </select>
                  <button
                    type="button"
                    (click)="removeFK(i)"
                    aria-label="Remove foreign key"
                    class="col-span-1 inline-flex h-6 w-6 items-center justify-center justify-self-end rounded text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <svg lucideX [size]="13"></svg>
                  </button>
                </div>
              }
            </div>
            <datalist id="woodb-ref-tables">
              @for (tbl of existingTables(); track tbl) {
                <option [value]="tbl"></option>
              }
            </datalist>
          }
        </section>

        <!-- SQL Preview -->
        @if (sqlPreview(); as sql) {
          <section class="space-y-1.5">
            <h2 class="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              SQL Preview
            </h2>
            <pre class="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-3 font-mono text-xs">{{ sql }}</pre>
          </section>
        }
      </div>
    </div>
  `,
})
export class TableDesignerComponent {
  private readonly api = inject(DbApiService);
  private readonly auth = inject(AuthService);
  private readonly schemaStore = inject(SchemaStoreService);
  private readonly workspace = inject(WorkspaceService);

  readonly tabId = input.required<string>();
  readonly database = input.required<string>();
  readonly schemaName = input<string>('');

  readonly isPostgres = computed(
    () => this.auth.session()?.capabilities?.engine === 'postgres'
  );
  readonly isSqlite = computed(
    () => this.auth.session()?.capabilities?.engine === 'sqlite'
  );
  readonly commonTypes = computed(() =>
    this.isPostgres()
      ? POSTGRES_COMMON_TYPES
      : this.isSqlite()
        ? SQLITE_COMMON_TYPES
        : MYSQL_COMMON_TYPES
  );
  readonly indexMethods = computed(() =>
    this.isPostgres()
      ? ['BTREE', 'HASH', 'GIN', 'GIST', 'BRIN']
      : this.isSqlite()
        ? ['BTREE']
        : ['BTREE', 'HASH', 'FULLTEXT']
  );

  tableName = '';
  engine = 'InnoDB';
  charset = 'utf8mb4';
  comment = '';

  readonly columns = signal<DesignerColumnRow[]>([
    {
      name: 'id',
      type: 'BIGINT UNSIGNED',
      nullable: false,
      primaryKey: true,
      autoIncrement: true,
      defaultValue: '',
      defaultExpr: false,
      comment: '',
    },
    {
      name: 'created_at',
      type: 'TIMESTAMP',
      nullable: false,
      primaryKey: false,
      autoIncrement: false,
      defaultValue: 'CURRENT_TIMESTAMP',
      defaultExpr: true,
      comment: '',
    },
  ]);

  readonly indexes = signal<DesignerIndexRow[]>([]);
  readonly foreignKeys = signal<DesignerFKRow[]>([]);
  readonly sqlPreview = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  private initializedForPg = false;

  readonly existingTables = computed(() => {
    const objs = this.schemaStore.objectsByDb()[this.database()]?.objects ?? [];
    const sch = this.schemaName();
    return objs
      .filter((o) => o.type === 'table' && (!sch || !o.schema || o.schema === sch))
      .map((o) => o.name);
  });

  constructor() {
    effect(() => {
      const db = this.database();
      if (db) {
        void this.schemaStore.loadObjects(db);
      }
    });

    effect(() => {
      if (this.isPostgres() && !this.initializedForPg) {
        this.initializedForPg = true;
        this.columns.update((cols) =>
          cols.map((c) => {
            if (c.name === 'id' && c.type === 'BIGINT UNSIGNED') {
              return { ...c, type: 'bigint' };
            }
            if (c.name === 'created_at' && c.type === 'TIMESTAMP') {
              return { ...c, type: 'timestamp with time zone' };
            }
            return c;
          })
        );
      } else if (this.isSqlite() && !this.initializedForSqlite) {
        this.initializedForSqlite = true;
        this.columns.update((cols) =>
          cols.map((c) => {
            if (c.name === 'id' && c.type === 'BIGINT UNSIGNED') {
              return { ...c, type: 'INTEGER' };
            }
            if (c.name === 'created_at' && c.type === 'TIMESTAMP') {
              return { ...c, type: 'TEXT' };
            }
            return c;
          })
        );
      }
    });
  }

  private initializedForSqlite = false;

  addColumn(): void {
    this.columns.update((list) => [
      ...list,
      {
        name: '',
        type: this.isPostgres() ? 'varchar(255)' : this.isSqlite() ? 'TEXT' : 'VARCHAR(255)',
        nullable: true,
        primaryKey: false,
        autoIncrement: false,
        defaultValue: '',
        defaultExpr: false,
        comment: '',
      },
    ]);
  }

  removeColumn(index: number): void {
    this.columns.update((list) => list.filter((_, i) => i !== index));
  }

  addIndex(): void {
    this.indexes.update((list) => [
      ...list,
      { name: '', columnsCsv: '', unique: false, type: 'BTREE' },
    ]);
  }

  removeIndex(index: number): void {
    this.indexes.update((list) => list.filter((_, i) => i !== index));
  }

  addFK(): void {
    this.foreignKeys.update((list) => [
      ...list,
      {
        name: '',
        column: '',
        referencedTable: '',
        referencedColumn: 'id',
        onDelete: 'CASCADE',
        onUpdate: '',
      },
    ]);
  }

  removeFK(index: number): void {
    this.foreignKeys.update((list) => list.filter((_, i) => i !== index));
  }

  private buildRequest(preview: boolean): CreateTableRequest {
    const cols: ColumnSpec[] = this.columns().map((c) => ({
      name: c.name.trim(),
      type: c.type.trim(),
      nullable: c.nullable,
      primaryKey: c.primaryKey,
      autoIncrement: c.autoIncrement,
      default: c.defaultValue.trim() !== '' ? c.defaultValue : null,
      defaultExpr: c.defaultExpr,
      comment: c.comment.trim() || undefined,
    }));

    const idxs: IndexSpec[] = this.indexes()
      .filter((idx) => idx.columnsCsv.trim() !== '')
      .map((idx) => ({
        name: idx.name.trim(),
        columns: idx.columnsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        unique: idx.unique,
        type: idx.type || undefined,
      }));

    const fks: ForeignKeySpec[] = this.foreignKeys()
      .filter((fk) => fk.column.trim() && fk.referencedTable.trim() && fk.referencedColumn.trim())
      .map((fk) => ({
        name: fk.name.trim() || undefined,
        column: fk.column.trim(),
        referencedTable: fk.referencedTable.trim(),
        referencedColumn: fk.referencedColumn.trim(),
        onDelete: fk.onDelete || undefined,
        onUpdate: fk.onUpdate || undefined,
      }));

    return {
      schema: this.schemaName() || undefined,
      name: this.tableName.trim(),
      engine: this.isPostgres() || this.isSqlite() ? undefined : this.engine,
      charset: this.isPostgres() || this.isSqlite() ? undefined : this.charset,
      comment: this.comment.trim() || undefined,
      columns: cols,
      indexes: idxs,
      foreignKeys: fks,
      preview,
    };
  }

  async previewSQL(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const res = await this.api.createTable(this.database(), this.buildRequest(true));
      this.sqlPreview.set(res.sql);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Invalid table definition'));
    } finally {
      this.busy.set(false);
    }
  }

  async create(): Promise<void> {
    if (!this.tableName.trim()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const req = this.buildRequest(false);
      await this.api.createTable(this.database(), req);
      await this.schemaStore.refreshDatabase(this.database());
      const createdName = req.name;
      const db = this.database();
      const sch = this.schemaName() || undefined;
      this.workspace.closeTab(this.tabId());
      this.workspace.openTableTab(db, createdName, 'data', sch);
    } catch (err: unknown) {
      this.error.set(extractApiError(err, 'Failed to create table'));
    } finally {
      this.busy.set(false);
    }
  }
}
