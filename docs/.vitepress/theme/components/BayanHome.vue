<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import DownloadButtons from './DownloadButtons.vue'

type PreviewTab = 'grid' | 'sql' | 'designer'

const activeTab = ref<PreviewTab>('grid')
const detectedOs = ref<string | null>(null)
const selectedRowIndex = ref(1)

const RELEASES_URL = 'https://github.com/ahmad-moussawi/bayan/releases/latest'

onMounted(() => {
  if (typeof navigator === 'undefined') return
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
  const hint = `${uaData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (hint.includes('win')) detectedOs.value = 'Windows'
  else if (hint.includes('mac') || hint.includes('darwin')) detectedOs.value = 'macOS'
  else if (hint.includes('linux')) detectedOs.value = 'Linux'
})

const schemaTables = [
  { name: 'customers', rows: '18.4k' },
  { name: 'orders', rows: '142.8k' },
  { name: 'payments', rows: '139.2k' },
  { name: 'subscriptions', rows: '6.1k' },
]

const gridRows = [
  { id: '10481', customer: 'nadia@atlas.io', status: 'paid', total: '$240.00', note: 'Annual renewal' },
  { id: '10482', customer: 'tariq@cedar.dev', status: 'processing', total: '$89.00', note: null },
  { id: '10483', customer: 'claire@nord.fr', status: 'paid', total: '$520.00', note: 'Team seats × 8' },
  { id: '10484', customer: 'samir@qalam.co', status: 'paid', total: '$149.00', note: 'Starter plan' },
  { id: '10485', customer: 'maya@field.io', status: 'refunded', total: '$45.00', note: 'Duplicate charge' },
]

const designerColumns = [
  { name: 'id', type: 'bigint', key: 'PK', nullable: 'NO', def: 'auto' },
  { name: 'customer_id', type: 'bigint', key: 'FK', nullable: 'NO', def: '—' },
  { name: 'status', type: 'text', key: '', nullable: 'NO', def: "'pending'" },
  { name: 'total_cents', type: 'integer', key: '', nullable: 'NO', def: '0' },
  { name: 'note', type: 'text', key: '', nullable: 'YES', def: 'NULL' },
]

const engines = [
  {
    name: 'MySQL 8+',
    icon: '/icons/mysql.svg',
    hierarchy: 'Database → Table',
    summary: 'Visual table editor, live active queries, user permissions, settings editor, and server health.',
  },
  {
    name: 'MariaDB 11+',
    icon: '/icons/mariadb.svg',
    hierarchy: 'Database → Table',
    summary: 'Browse and edit tables, views, triggers, stored routines, and scheduled events side by side.',
  },
  {
    name: 'PostgreSQL 17+',
    icon: '/icons/postgres.svg',
    hierarchy: 'Database → Schema → Table',
    summary: 'Multi-schema explorer, query execution plans, safe large SQL imports, and role permissions.',
  },
  {
    name: 'SQLite',
    icon: '/icons/sqlite.svg',
    hierarchy: 'Database → Table',
    summary: 'Native local file picker, safe schema edits, read-only browsing, and controlled server access.',
  },
]

const shortcuts = [
  { keys: ['⌘', '⇧', 'K'], label: 'Switch connection' },
  { keys: ['⌘', 'K'], label: 'Quick search' },
  { keys: ['⌘', '↵'], label: 'Run query' },
  { keys: ['F2'], label: 'Edit cell inline' },
  { keys: ['Alt', '0'], label: 'Set cell to NULL' },
]
</script>

<template>
  <div class="bayan-landing">
    <div class="bayan-shell">
      <!-- HERO -->
      <section class="bayan-hero">
        <div class="bayan-hero-grid" aria-hidden="true"></div>

        <div class="bayan-hero-inner">
          <div class="bayan-status-pill">
            <span class="bayan-status-dot" aria-hidden="true"></span>
            <span>MYSQL · MARIADB · POSTGRESQL · SQLITE</span>
          </div>

          <h1 class="bayan-hero-title">
            The database studio built for <em>clarity</em> and speed.
          </h1>

          <p class="bayan-hero-lead">
            Browse schemas, edit rows inline, run queries, and manage servers — as a native desktop app or self-hosted for your team.
          </p>

          <div class="bayan-hero-actions">
            <a href="#download" class="bayan-btn-primary">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
              <span>{{ detectedOs ? `Download for ${detectedOs}` : 'Download Bayan' }}</span>
            </a>

            <a :href="withBase('/guide/getting-started')" class="bayan-btn-secondary">
              Read the Guide
            </a>

            <a :href="RELEASES_URL" class="bayan-btn-ghost" rel="noopener">
              GitHub Releases ↗
            </a>
          </div>
        </div>

        <!-- INTERACTIVE WORKSPACE PREVIEW -->
        <div class="bayan-preview-wrap">
          <div class="bayan-preview" role="region" aria-label="Interactive Bayan workspace preview">
            <!-- Window Top Bar -->
            <div class="bayan-win-bar">
              <div class="bayan-win-left">
                <div class="bayan-traffic" aria-hidden="true">
                  <span></span><span></span><span></span>
                </div>
                <div class="bayan-mini-brand">
                  <img :src="withBase('/logo.png')" alt="" width="16" height="16" />
                  <span>Bayan</span>
                </div>
                <span class="bayan-win-sep" aria-hidden="true"></span>
                <div class="bayan-conn-pill">
                  <img :src="withBase('/icons/postgres.svg')" alt="" width="13" height="13" />
                  <span>prod-analytics</span>
                  <span class="bayan-conn-ver">PG 17</span>
                </div>
                <span class="bayan-ro-tag">READ-ONLY</span>
              </div>

              <div class="bayan-win-tabs" role="tablist" aria-label="Workspace view">
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'grid'"
                  class="bayan-win-tab"
                  :class="{ 'is-active': activeTab === 'grid' }"
                  @click="activeTab = 'grid'"
                >
                  Data Grid
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'sql'"
                  class="bayan-win-tab"
                  :class="{ 'is-active': activeTab === 'sql' }"
                  @click="activeTab = 'sql'"
                >
                  SQL Editor
                </button>
                <button
                  type="button"
                  role="tab"
                  :aria-selected="activeTab === 'designer'"
                  class="bayan-win-tab"
                  :class="{ 'is-active': activeTab === 'designer' }"
                  @click="activeTab = 'designer'"
                >
                  Table Designer
                </button>
              </div>

              <div class="bayan-win-right" aria-hidden="true">
                <span class="bayan-kbd-hint">⌘K</span>
              </div>
            </div>

            <!-- Window Body -->
            <div class="bayan-win-body">
              <!-- Sidebar Schema Tree -->
              <aside class="bayan-win-tree" aria-label="Sample schema explorer">
                <div class="bayan-tree-head">ANALYTICS / PUBLIC</div>
                <div class="bayan-tree-folder">▾ tables</div>
                <div
                  v-for="table in schemaTables"
                  :key="table.name"
                  class="bayan-tree-item"
                  :class="{ 'is-active': table.name === 'orders' }"
                >
                  <span class="bayan-tree-name">{{ table.name }}</span>
                  <span class="bayan-tree-count">{{ table.rows }}</span>
                </div>
                <div class="bayan-tree-folder is-muted">▸ views</div>
                <div class="bayan-tree-folder is-muted">▸ functions</div>
                <div class="bayan-tree-folder is-muted">▸ triggers</div>
              </aside>

              <!-- TAB: DATA GRID -->
              <div v-if="activeTab === 'grid'" class="bayan-win-main bayan-grid-layout">
                <div class="bayan-grid-pane">
                  <div class="bayan-pane-bar">
                    <span class="bayan-pane-crumb">public / <strong>orders</strong></span>
                    <span class="bayan-pane-meta">status = 'processing' · 142,800 rows</span>
                  </div>
                  <div class="bayan-table-scroll">
                    <table class="bayan-data-table">
                      <thead>
                        <tr>
                          <th>id<span>bigint</span></th>
                          <th>customer_email<span>text</span></th>
                          <th>status<span>text</span></th>
                          <th class="is-num">total<span>numeric</span></th>
                          <th>note<span>text</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="(row, idx) in gridRows"
                          :key="row.id"
                          :class="{ 'is-selected': selectedRowIndex === idx }"
                          @click="selectedRowIndex = idx"
                        >
                          <td class="is-mono is-dim">{{ row.id }}</td>
                          <td class="is-mono">{{ row.customer }}</td>
                          <td>
                            <span
                              class="bayan-status-chip"
                              :class="`is-${row.status}`"
                            >
                              {{ row.status }}
                            </span>
                          </td>
                          <td class="is-mono is-num" :class="{ 'is-editing': idx === 1 && selectedRowIndex === 1 }">
                            {{ row.total }}
                          </td>
                          <td>
                            <span v-if="row.note">{{ row.note }}</span>
                            <span v-else class="bayan-null-chip">NULL</span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- Right Row Inspector -->
                <div class="bayan-inspector">
                  <div class="bayan-inspector-head">
                    <span>ROW INSPECTOR</span>
                    <span class="is-mono">#{{ gridRows[selectedRowIndex].id }}</span>
                  </div>
                  <dl class="bayan-inspector-list">
                    <div>
                      <dt>id</dt>
                      <dd class="is-mono">{{ gridRows[selectedRowIndex].id }}</dd>
                    </div>
                    <div>
                      <dt>customer_email</dt>
                      <dd class="is-mono">{{ gridRows[selectedRowIndex].customer }}</dd>
                    </div>
                    <div>
                      <dt>status</dt>
                      <dd>{{ gridRows[selectedRowIndex].status }}</dd>
                    </div>
                    <div>
                      <dt>total</dt>
                      <dd class="is-mono">{{ gridRows[selectedRowIndex].total }}</dd>
                    </div>
                    <div>
                      <dt>note</dt>
                      <dd>
                        <span v-if="gridRows[selectedRowIndex].note">{{ gridRows[selectedRowIndex].note }}</span>
                        <span v-else class="bayan-null-chip">NULL</span>
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <!-- TAB: SQL EDITOR -->
              <div v-else-if="activeTab === 'sql'" class="bayan-win-main bayan-sql-layout">
                <div class="bayan-pane-bar">
                  <span class="bayan-pane-crumb">query_04.sql</span>
                  <span class="bayan-pane-meta">⌘↵ Run · Cancel available</span>
                </div>
                <div class="bayan-sql-editor">
                  <div class="bayan-sql-code">
                    <div class="bayan-code-line"><span>1</span><code><span class="syn-kw">SELECT</span> o.id, c.email, o.total_cents / <span class="syn-num">100.0</span> <span class="syn-kw">AS</span> total</code></div>
                    <div class="bayan-code-line"><span>2</span><code><span class="syn-kw">FROM</span> public.orders o</code></div>
                    <div class="bayan-code-line"><span>3</span><code><span class="syn-kw">JOIN</span> public.customers c <span class="syn-kw">ON</span> c.id = o.customer_id</code></div>
                    <div class="bayan-code-line"><span>4</span><code><span class="syn-kw">WHERE</span> o.status = <span class="syn-str">'paid'</span> <span class="syn-kw">AND</span> o.<span class="bayan-caret-word">st</span><span class="bayan-caret"></span></code></div>
                    <div class="bayan-code-line"><span>5</span><code><span class="syn-kw">ORDER BY</span> o.created_at <span class="syn-kw">DESC LIMIT</span> <span class="syn-num">25</span>;</code></div>
                  </div>
                  <div class="bayan-autocomplete" aria-label="Schema autocomplete preview">
                    <div class="bayan-ac-row is-active">
                      <span class="bayan-ac-col">o.status</span>
                      <span class="bayan-ac-type">text</span>
                    </div>
                    <div class="bayan-ac-row">
                      <span class="bayan-ac-col">o.total_cents</span>
                      <span class="bayan-ac-type">integer</span>
                    </div>
                    <div class="bayan-ac-row">
                      <span class="bayan-ac-col">o.created_at</span>
                      <span class="bayan-ac-type">timestamptz</span>
                    </div>
                  </div>
                </div>
                <div class="bayan-sql-result-bar">
                  <span class="bayan-res-ok">● Completed</span>
                  <span>4 rows returned · 3.2 ms</span>
                  <span class="bayan-res-plan">EXPLAIN Plan Ready</span>
                </div>
              </div>

              <!-- TAB: TABLE DESIGNER -->
              <div v-else class="bayan-win-main bayan-designer-layout">
                <div class="bayan-pane-bar">
                  <span class="bayan-pane-crumb">Alter table / <strong>public.orders</strong></span>
                  <span class="bayan-pane-meta">Live preview before saving</span>
                </div>
                <div class="bayan-table-scroll">
                  <table class="bayan-data-table">
                    <thead>
                      <tr>
                        <th>Column</th>
                        <th>Type</th>
                        <th>Key</th>
                        <th>Nullable</th>
                        <th>Default</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="col in designerColumns" :key="col.name">
                        <td class="is-mono">{{ col.name }}</td>
                        <td class="is-mono is-dim">{{ col.type }}</td>
                        <td>
                          <span v-if="col.key" class="bayan-key-chip">{{ col.key }}</span>
                        </td>
                        <td class="is-mono is-dim">{{ col.nullable }}</td>
                        <td class="is-mono is-dim">{{ col.def }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div class="bayan-ddl-preview">
                  <span class="bayan-ddl-label">PREVIEW</span>
                  <code><span class="syn-kw">ALTER TABLE</span> public.orders <span class="syn-kw">ADD COLUMN</span> note text <span class="syn-kw">DEFAULT</span> <span class="syn-num">NULL</span>;</code>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 01: FEATURE MATRIX -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head">
          <span class="bayan-kicker">01 // WORKSPACE</span>
          <h2 class="bayan-section-title">Everything a database session needs. Nothing it doesn’t.</h2>
        </div>

        <div class="bayan-bento">
          <!-- Row 1: 2 asymmetric cells -->
          <div class="bayan-bento-row is-top">
            <article class="bayan-bento-cell">
              <div class="bayan-cell-copy">
                <h3>Spreadsheet-fast data editing</h3>
                <p>
                  Sort, filter, and scroll smoothly through large tables. Click any row to inspect all columns side by side, edit cells directly in place, and undo before saving.
                </p>
              </div>
              <div class="bayan-mini-visual bayan-mini-keys" aria-hidden="true">
                <div class="bayan-mini-cell-sample">
                  <span class="bayan-mini-val">$89.00</span>
                  <span class="bayan-mini-tag">editing</span>
                </div>
                <div class="bayan-keycap-row">
                  <kbd>F2</kbd>
                  <kbd>Enter</kbd>
                  <kbd>Tab</kbd>
                  <kbd>Esc</kbd>
                  <kbd>NULL</kbd>
                </div>
              </div>
            </article>

            <article class="bayan-bento-cell">
              <div class="bayan-cell-copy">
                <h3>Schema-aware SQL editor</h3>
                <p>
                  Write queries faster with live table and column autocomplete. Run multiple statements, cancel runaway queries, inspect query plans, and reuse saved snippets.
                </p>
              </div>
              <div class="bayan-mini-visual bayan-mini-sql" aria-hidden="true">
                <div class="bayan-mini-sql-line">
                  <span class="syn-kw">EXPLAIN</span> <span>SELECT * FROM orders</span>
                </div>
                <div class="bayan-mini-timing">
                  <span class="bayan-res-ok">● Index Scan</span>
                  <span>3.2 ms</span>
                </div>
              </div>
            </article>
          </div>

          <!-- Row 2: 3 equal cells -->
          <div class="bayan-bento-row is-bottom">
            <article class="bayan-bento-cell">
              <div class="bayan-cell-copy">
                <h3>Imports &amp; exports that don’t stall</h3>
                <p>
                  Export full databases or selected tables to SQL, CSV, or JSON with optional compression. Track large imports live, with pause and resume built in.
                </p>
              </div>
              <div class="bayan-mini-visual bayan-mini-progress" aria-hidden="true">
                <div class="bayan-prog-meta">
                  <span>orders_dump.sql.gz</span>
                  <span>68%</span>
                </div>
                <div class="bayan-prog-track">
                  <div class="bayan-prog-fill"></div>
                </div>
                <div class="bayan-prog-sub">142,800 rows · Pause / Resume</div>
              </div>
            </article>

            <article class="bayan-bento-cell">
              <div class="bayan-cell-copy">
                <h3>Built-in SSH tunneling</h3>
                <p>
                  Reach private production databases through an SSH jump host with nothing extra to install. Verify host identity with optional fingerprint pinning.
                </p>
              </div>
              <div class="bayan-mini-visual bayan-mini-tunnel" aria-hidden="true">
                <span class="bayan-node">Bayan</span>
                <span class="bayan-rail"></span>
                <span class="bayan-node is-mid">SSH Bastion</span>
                <span class="bayan-rail"></span>
                <span class="bayan-node is-db">Private DB</span>
              </div>
            </article>

            <article class="bayan-bento-cell">
              <div class="bayan-cell-copy">
                <h3>Ready for production &amp; teams</h3>
                <p>
                  Lock sensitive connections to read-only, approve which database hosts users can reach, inspect active queries, and manage user access from one screen.
                </p>
              </div>
              <div class="bayan-mini-visual bayan-mini-badges" aria-hidden="true">
                <span>Read-Only Mode</span>
                <span>Host Allowlist</span>
                <span>Direct HTTPS</span>
              </div>
            </article>
          </div>
        </div>
      </section>

      <!-- SECTION 02: ENGINES LEDGER -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head is-split">
          <div>
            <span class="bayan-kicker">02 // ENGINES</span>
            <h2 class="bayan-section-title">One workspace for every SQL engine.</h2>
          </div>
          <a :href="withBase('/guide/engines')" class="bayan-section-link">
            Compare engine support →
          </a>
        </div>

        <div class="bayan-engines-grid">
          <div v-for="engine in engines" :key="engine.name" class="bayan-engine-cell">
            <div class="bayan-engine-top">
              <img :src="withBase(engine.icon)" :alt="engine.name" width="24" height="24" class="bayan-engine-icon" />
              <span class="bayan-engine-hier">{{ engine.hierarchy }}</span>
            </div>
            <h3>{{ engine.name }}</h3>
            <p>{{ engine.summary }}</p>
          </div>
        </div>
      </section>

      <!-- SECTION 03: TWO WAYS TO RUN -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head is-split">
          <div>
            <span class="bayan-kicker">03 // DEPLOYMENT</span>
            <h2 class="bayan-section-title">Desktop simplicity. Team-ready hosting.</h2>
          </div>
          <a :href="withBase('/guide/deployment')" class="bayan-section-link">
            Deployment &amp; security →
          </a>
        </div>

        <div class="bayan-deploy-grid">
          <div class="bayan-deploy-cell">
            <span class="bayan-deploy-label">LOCAL &amp; DESKTOP</span>
            <h3>Native Desktop App</h3>
            <p>
              Install on macOS, Windows, or Linux with built-in file pickers and system password manager integration for your day-to-day database work.
            </p>
            <ul>
              <li>Runs strictly on your computer by default</li>
              <li>Open local SQLite files directly from disk</li>
              <li>Saves connections safely without plaintext passwords</li>
            </ul>
          </div>

          <div class="bayan-deploy-cell">
            <span class="bayan-deploy-label">SELF-HOSTED WEB</span>
            <h3>Shared Team Server</h3>
            <p>
              Run one lightweight file or container so your team can manage approved databases right from their browser — no client installs required.
            </p>
            <ul>
              <li>Direct HTTPS, reverse proxy, Linux &amp; Windows services</li>
              <li>Restrict allowed database hosts and SQLite folders</li>
              <li>Enforce read-only mode globally or per database preset</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- SECTION 04: DOWNLOAD -->
      <section id="download" class="bayan-section bayan-download-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head">
          <span class="bayan-kicker">04 // DOWNLOAD</span>
          <h2 class="bayan-section-title">Download Bayan</h2>
          <p class="bayan-section-sub">
            Grab the latest release for your operating system directly from GitHub Releases.
          </p>
        </div>

        <div class="bayan-download-pad">
          <DownloadButtons />
        </div>
      </section>

      <!-- KEYBOARD SHORTCUTS RIBBON -->
      <section class="bayan-shortcuts-ribbon" aria-label="Keyboard shortcuts">
        <div class="bayan-shortcuts-list">
          <div v-for="item in shortcuts" :key="item.label" class="bayan-shortcut-item">
            <span class="bayan-shortcut-keys">
              <kbd v-for="k in item.keys" :key="k">{{ k }}</kbd>
            </span>
            <span class="bayan-shortcut-label">{{ item.label }}</span>
          </div>
        </div>
        <a :href="withBase('/guide/features#keyboard-shortcuts')" class="bayan-shortcuts-more">
          All shortcuts →
        </a>
      </section>
    </div>
  </div>
</template>

<style scoped>
.bayan-landing {
  background-color: var(--bayan-bg);
  color: var(--bayan-ink);
  font-family: var(--vp-font-family-base);
}

.bayan-shell {
  max-width: 1120px;
  margin: 0 auto;
  border-left: 1px solid var(--bayan-line);
  border-right: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
}

/* HERO */
.bayan-hero {
  position: relative;
  overflow: hidden;
  padding: 5.5rem 2.5rem 3.5rem;
}

.bayan-hero-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, var(--bayan-grid-dot) 1px, transparent 1px),
    linear-gradient(to bottom, var(--bayan-grid-dot) 1px, transparent 1px);
  background-size: 40px 40px;
  mask-image: radial-gradient(ellipse 75% 65% at 50% 25%, #000 35%, transparent 100%);
  pointer-events: none;
}

.bayan-hero-inner {
  position: relative;
  max-width: 760px;
  margin: 0 auto;
  text-align: center;
}

.bayan-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.32rem 0.72rem;
  border: 1px solid var(--bayan-line-strong);
  border-radius: 4px;
  background-color: var(--bayan-bg-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.68rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  color: var(--bayan-ink-muted);
  margin-bottom: 1.75rem;
}

.bayan-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background-color: var(--bayan-accent);
  box-shadow: 0 0 0 3px var(--bayan-accent-soft);
}

.bayan-hero-title {
  margin: 0;
  font-family: var(--bayan-font-serif);
  font-size: clamp(2.5rem, 5.4vw, 4.35rem);
  font-weight: 500;
  line-height: 1.04;
  letter-spacing: -0.025em;
  color: var(--bayan-ink);
}

.bayan-hero-title em {
  font-style: italic;
  color: var(--bayan-accent);
  font-weight: 400;
}

.bayan-hero-lead {
  margin: 1.35rem auto 0;
  max-width: 580px;
  font-size: 1.06rem;
  line-height: 1.62;
  color: var(--bayan-ink-muted);
}

.bayan-hero-actions {
  margin-top: 2rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
}

.bayan-btn-primary {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.62rem 1.2rem;
  border-radius: 4px;
  background-color: var(--bayan-accent);
  border: 1px solid var(--bayan-accent);
  color: #ffffff;
  font-size: 0.88rem;
  font-weight: 500;
  text-decoration: none;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.bayan-btn-primary:hover {
  background-color: var(--bayan-accent-hover);
  border-color: var(--bayan-accent-hover);
}

.bayan-btn-secondary {
  display: inline-flex;
  align-items: center;
  padding: 0.62rem 1.15rem;
  border-radius: 4px;
  background-color: var(--bayan-bg-elevated);
  border: 1px solid var(--bayan-line-strong);
  color: var(--bayan-ink);
  font-size: 0.88rem;
  font-weight: 500;
  text-decoration: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.bayan-btn-secondary:hover {
  border-color: var(--bayan-ink-muted);
  background-color: var(--bayan-bg-subtle);
}

.bayan-btn-ghost {
  padding: 0.5rem 0.65rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  color: var(--bayan-ink-faint);
  text-decoration: none;
  transition: color 0.15s ease;
}

.bayan-btn-ghost:hover {
  color: var(--bayan-ink);
}

.bayan-btn-primary:focus-visible,
.bayan-btn-secondary:focus-visible,
.bayan-btn-ghost:focus-visible,
.bayan-win-tab:focus-visible,
.bayan-section-link:focus-visible,
.bayan-shortcuts-more:focus-visible {
  outline: 2px solid var(--bayan-accent);
  outline-offset: 2px;
}

/* INTERACTIVE WORKSPACE PREVIEW */
.bayan-preview-wrap {
  position: relative;
  margin: 3.25rem auto 0;
  max-width: 980px;
}

.bayan-preview {
  border: 1px solid var(--bayan-line-strong);
  border-radius: 6px;
  background-color: var(--bayan-bg-elevated);
  overflow: hidden;
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.06) inset,
    0 24px 64px -20px rgba(15, 23, 42, 0.14);
}

.dark .bayan-preview {
  box-shadow:
    0 1px 0 rgba(255, 255, 255, 0.04) inset,
    0 28px 72px -18px rgba(0, 0, 0, 0.6);
}

.bayan-win-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.55rem 0.85rem;
  border-bottom: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg-subtle);
  flex-wrap: wrap;
}

.bayan-win-left {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-width: 0;
}

.bayan-traffic {
  display: flex;
  gap: 5px;
}

.bayan-traffic span {
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background-color: var(--bayan-line-strong);
}

.bayan-mini-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--bayan-ink);
}

.bayan-mini-brand img {
  border-radius: 3px;
}

.bayan-win-sep {
  width: 1px;
  height: 14px;
  background-color: var(--bayan-line-strong);
}

.bayan-conn-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.18rem 0.48rem;
  border: 1px solid var(--bayan-line);
  border-radius: 4px;
  background-color: var(--bayan-bg-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  color: var(--bayan-ink);
}

.bayan-conn-ver {
  color: var(--bayan-ink-faint);
}

.bayan-ro-tag {
  padding: 0.14rem 0.4rem;
  border-radius: 3px;
  border: 1px solid rgba(217, 119, 6, 0.35);
  background-color: var(--bayan-warn-soft);
  color: var(--bayan-warn);
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  font-weight: 500;
  letter-spacing: 0.05em;
}

.bayan-win-tabs {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--bayan-line);
  border-radius: 4px;
  background-color: var(--bayan-bg);
  overflow: hidden;
}

.bayan-win-tab {
  padding: 0.28rem 0.7rem;
  border: 0;
  border-right: 1px solid var(--bayan-line);
  background: transparent;
  color: var(--bayan-ink-muted);
  font-family: var(--vp-font-family-base);
  font-size: 0.74rem;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.bayan-win-tab:last-child {
  border-right: 0;
}

.bayan-win-tab:hover {
  color: var(--bayan-ink);
}

.bayan-win-tab.is-active {
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
}

.bayan-win-right {
  display: flex;
  align-items: center;
}

.bayan-kbd-hint {
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  color: var(--bayan-ink-faint);
  border: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg-elevated);
  border-radius: 3px;
  padding: 0.12rem 0.42rem;
}

.bayan-win-body {
  display: grid;
  grid-template-columns: 185px minmax(0, 1fr);
  min-height: 295px;
}

.bayan-win-tree {
  border-right: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
  padding: 0.75rem 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
}

.bayan-tree-head {
  padding: 0 0.85rem 0.55rem;
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  color: var(--bayan-ink-faint);
}

.bayan-tree-folder {
  padding: 0.25rem 0.85rem;
  color: var(--bayan-ink-muted);
}

.bayan-tree-folder.is-muted {
  color: var(--bayan-ink-faint);
  padding-top: 0.35rem;
}

.bayan-tree-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.3rem 0.85rem 0.3rem 1.45rem;
  color: var(--bayan-ink-muted);
}

.bayan-tree-item.is-active {
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
  border-right: 2px solid var(--bayan-accent);
  font-weight: 500;
}

.bayan-tree-count {
  font-size: 0.64rem;
  color: var(--bayan-ink-faint);
}

.bayan-win-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.bayan-grid-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 210px;
}

.bayan-grid-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.bayan-pane-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 0.9rem;
  border-bottom: 1px solid var(--bayan-line);
  font-size: 0.74rem;
  color: var(--bayan-ink-muted);
}

.bayan-pane-crumb strong {
  color: var(--bayan-ink);
  font-weight: 600;
}

.bayan-pane-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 0.68rem;
  color: var(--bayan-ink-faint);
}

.bayan-table-scroll {
  overflow-x: auto;
  flex: 1;
}

.bayan-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.76rem;
}

.bayan-data-table th {
  text-align: left;
  padding: 0.5rem 0.85rem;
  border-bottom: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
  font-weight: 600;
  color: var(--bayan-ink);
  white-space: nowrap;
}

.bayan-data-table th span {
  display: block;
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  font-weight: 400;
  color: var(--bayan-ink-faint);
}

.bayan-data-table td {
  padding: 0.58rem 0.85rem;
  border-bottom: 1px solid var(--bayan-line);
  color: var(--bayan-ink);
  white-space: nowrap;
}

.bayan-data-table tbody tr {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.bayan-data-table tbody tr:hover {
  background-color: var(--bayan-bg-subtle);
}

.bayan-data-table tbody tr.is-selected {
  background-color: var(--bayan-accent-soft);
}

.bayan-data-table .is-num {
  text-align: right;
}

.bayan-data-table .is-mono {
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
}

.bayan-data-table .is-dim {
  color: var(--bayan-ink-faint);
}

.bayan-data-table td.is-editing {
  box-shadow: inset 0 0 0 1.5px var(--bayan-accent);
  background-color: var(--bayan-bg-elevated);
}

.bayan-status-chip {
  display: inline-block;
  padding: 0.12rem 0.42rem;
  border-radius: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  border: 1px solid var(--bayan-line);
}

.bayan-status-chip.is-paid {
  color: var(--bayan-ok);
  background-color: var(--bayan-ok-soft);
  border-color: transparent;
}

.bayan-status-chip.is-processing {
  color: var(--bayan-accent);
  background-color: var(--bayan-accent-soft);
  border-color: transparent;
}

.bayan-status-chip.is-refunded {
  color: var(--bayan-ink-muted);
  background-color: var(--bayan-bg-subtle);
}

.bayan-null-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
  color: var(--bayan-ink-faint);
  border: 1px dashed var(--bayan-line-strong);
  border-radius: 3px;
  padding: 0.08rem 0.3rem;
}

.bayan-key-chip {
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  font-weight: 500;
  color: var(--bayan-accent);
  background-color: var(--bayan-accent-soft);
  border-radius: 3px;
  padding: 0.1rem 0.34rem;
}

/* Row Inspector */
.bayan-inspector {
  border-left: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
  display: flex;
  flex-direction: column;
}

.bayan-inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.52rem 0.85rem;
  border-bottom: 1px solid var(--bayan-line);
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  letter-spacing: 0.07em;
  color: var(--bayan-ink-faint);
}

.bayan-inspector-list {
  margin: 0;
  padding: 0.45rem 0;
}

.bayan-inspector-list > div {
  padding: 0.38rem 0.85rem;
  border-bottom: 1px solid var(--bayan-line);
}

.bayan-inspector-list > div:last-child {
  border-bottom: 0;
}

.bayan-inspector-list dt {
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  color: var(--bayan-ink-faint);
}

.bayan-inspector-list dd {
  margin: 0.12rem 0 0;
  font-size: 0.74rem;
  color: var(--bayan-ink);
  word-break: break-word;
}

/* SQL Editor Tab */
.bayan-sql-editor {
  position: relative;
  flex: 1;
  padding: 1.1rem 1rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.8rem;
  line-height: 1.85;
}

.bayan-code-line {
  display: flex;
  gap: 1.1rem;
}

.bayan-code-line > span {
  width: 14px;
  text-align: right;
  color: var(--bayan-ink-faint);
  user-select: none;
  opacity: 0.65;
}

.bayan-code-line code {
  font-family: inherit;
  color: var(--bayan-ink);
  background: transparent;
  padding: 0;
}

.syn-kw { color: var(--bayan-syn-kw); font-weight: 500; }
.syn-str { color: var(--bayan-syn-str); }
.syn-num { color: var(--bayan-syn-num); }

.bayan-caret {
  display: inline-block;
  width: 1.5px;
  height: 1.05em;
  vertical-align: -0.18em;
  background-color: var(--bayan-accent);
  margin-left: 1px;
}

.bayan-autocomplete {
  margin-top: 0.35rem;
  margin-left: 15.5rem;
  max-width: 245px;
  border: 1px solid var(--bayan-line-strong);
  border-radius: 4px;
  background-color: var(--bayan-bg-elevated);
  overflow: hidden;
  box-shadow: 0 10px 28px -10px rgba(15, 23, 42, 0.25);
}

.bayan-ac-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.28rem 0.65rem;
  font-size: 0.72rem;
}

.bayan-ac-row.is-active {
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
}

.bayan-ac-type {
  font-size: 0.64rem;
  color: var(--bayan-ink-faint);
}

.bayan-sql-result-bar {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.55rem 0.9rem;
  border-top: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  color: var(--bayan-ink-muted);
}

.bayan-res-ok {
  color: var(--bayan-ok);
  font-weight: 500;
}

.bayan-res-plan {
  margin-left: auto;
  color: var(--bayan-accent);
}

/* Designer Tab */
.bayan-ddl-preview {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.7rem 0.9rem;
  border-top: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 0.73rem;
  overflow-x: auto;
}

.bayan-ddl-label {
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  color: var(--bayan-ink-faint);
  border: 1px solid var(--bayan-line-strong);
  border-radius: 3px;
  padding: 0.1rem 0.35rem;
  flex-shrink: 0;
}

/* ARCHITECTURAL SECTIONS */
.bayan-section {
  position: relative;
  border-top: 1px solid var(--bayan-line);
}

.bayan-crosshair {
  position: absolute;
  top: -10px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.9rem;
  line-height: 1;
  color: var(--bayan-line-strong);
  user-select: none;
  pointer-events: none;
}

.bayan-crosshair.is-tl { left: -5px; }
.bayan-crosshair.is-tr { right: -5px; }

.bayan-section-head {
  padding: 3rem 2.5rem 2.25rem;
}

.bayan-section-head.is-split {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1.5rem;
  flex-wrap: wrap;
}

.bayan-kicker {
  display: block;
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  font-weight: 500;
  letter-spacing: 0.09em;
  color: var(--bayan-accent);
  margin-bottom: 0.65rem;
}

.bayan-section-title {
  margin: 0;
  font-family: var(--bayan-font-serif);
  font-size: clamp(1.75rem, 3.2vw, 2.5rem);
  font-weight: 500;
  line-height: 1.12;
  letter-spacing: -0.02em;
  color: var(--bayan-ink);
  max-width: 680px;
}

.bayan-section-sub {
  margin: 0.75rem 0 0;
  font-size: 0.96rem;
  color: var(--bayan-ink-muted);
}

.bayan-section-link {
  font-family: var(--vp-font-family-mono);
  font-size: 0.78rem;
  color: var(--bayan-ink-muted);
  text-decoration: none;
  transition: color 0.15s ease;
  padding-bottom: 0.25rem;
}

.bayan-section-link:hover {
  color: var(--bayan-accent);
}

/* FEATURE MATRIX (HAIRLINE BENTO) */
.bayan-bento {
  border-top: 1px solid var(--bayan-line);
}

.bayan-bento-row {
  display: grid;
}

.bayan-bento-row.is-top {
  grid-template-columns: 1.28fr 1fr;
  border-bottom: 1px solid var(--bayan-line);
}

.bayan-bento-row.is-bottom {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.bayan-bento-cell {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 1.75rem;
  padding: 2rem 2.25rem;
  border-right: 1px solid var(--bayan-line);
  transition: background-color 0.15s ease;
}

.bayan-bento-cell:last-child {
  border-right: 0;
}

.bayan-bento-cell:hover {
  background-color: var(--bayan-bg-subtle);
}

.bayan-cell-copy h3 {
  margin: 0 0 0.5rem;
  font-size: 1.05rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--bayan-ink);
}

.bayan-cell-copy p {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.6;
  color: var(--bayan-ink-muted);
}

.bayan-mini-visual {
  padding: 0.9rem 1rem;
  border: 1px solid var(--bayan-line);
  border-radius: 4px;
  background-color: var(--bayan-bg-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
}

.bayan-mini-keys {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.bayan-mini-cell-sample {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0.55rem;
  border: 1.5px solid var(--bayan-accent);
  border-radius: 3px;
  background-color: var(--bayan-accent-soft);
}

.bayan-mini-val {
  color: var(--bayan-ink);
  font-weight: 500;
}

.bayan-mini-tag {
  font-size: 0.62rem;
  color: var(--bayan-accent);
}

.bayan-keycap-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.bayan-keycap-row kbd,
.bayan-shortcut-keys kbd {
  display: inline-flex;
  align-items: center;
  padding: 0.14rem 0.42rem;
  border: 1px solid var(--bayan-line-strong);
  border-bottom-width: 2px;
  border-radius: 3px;
  background-color: var(--bayan-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  color: var(--bayan-ink-muted);
}

.bayan-mini-sql {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.bayan-mini-sql-line {
  color: var(--bayan-ink);
}

.bayan-mini-timing {
  display: flex;
  justify-content: space-between;
  color: var(--bayan-ink-faint);
  font-size: 0.68rem;
  border-top: 1px solid var(--bayan-line);
  padding-top: 0.45rem;
}

.bayan-mini-progress {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.bayan-prog-meta {
  display: flex;
  justify-content: space-between;
  color: var(--bayan-ink);
  font-size: 0.68rem;
}

.bayan-prog-track {
  height: 4px;
  border-radius: 2px;
  background-color: var(--bayan-line);
  overflow: hidden;
}

.bayan-prog-fill {
  width: 68%;
  height: 100%;
  background-color: var(--bayan-accent);
}

.bayan-prog-sub {
  font-size: 0.65rem;
  color: var(--bayan-ink-faint);
}

.bayan-mini-tunnel {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.bayan-node {
  padding: 0.22rem 0.45rem;
  border: 1px solid var(--bayan-line-strong);
  border-radius: 3px;
  font-size: 0.64rem;
  color: var(--bayan-ink);
  white-space: nowrap;
}

.bayan-node.is-mid {
  border-color: var(--bayan-accent);
  color: var(--bayan-accent);
  background-color: var(--bayan-accent-soft);
}

.bayan-rail {
  flex: 1;
  height: 1px;
  border-top: 1px dashed var(--bayan-line-strong);
}

.bayan-mini-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.bayan-mini-badges span {
  padding: 0.2rem 0.48rem;
  border: 1px solid var(--bayan-line);
  border-radius: 3px;
  font-size: 0.66rem;
  color: var(--bayan-ink-muted);
  background-color: var(--bayan-bg);
}

/* ENGINES LEDGER */
.bayan-engines-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--bayan-line);
}

.bayan-engine-cell {
  padding: 1.85rem 1.75rem;
  border-right: 1px solid var(--bayan-line);
  transition: background-color 0.15s ease;
}

.bayan-engine-cell:last-child {
  border-right: 0;
}

.bayan-engine-cell:hover {
  background-color: var(--bayan-bg-subtle);
}

.bayan-engine-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 1.1rem;
}

.bayan-engine-icon {
  display: block;
}

.bayan-engine-hier {
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  color: var(--bayan-ink-faint);
}

.bayan-engine-cell h3 {
  margin: 0 0 0.45rem;
  font-size: 1rem;
  font-weight: 600;
  color: var(--bayan-ink);
}

.bayan-engine-cell p {
  margin: 0;
  font-size: 0.86rem;
  line-height: 1.55;
  color: var(--bayan-ink-muted);
}

/* DEPLOYMENT SPLIT */
.bayan-deploy-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--bayan-line);
}

.bayan-deploy-cell {
  padding: 2.25rem 2.5rem;
  border-right: 1px solid var(--bayan-line);
}

.bayan-deploy-cell:last-child {
  border-right: 0;
}

.bayan-deploy-label {
  display: block;
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  letter-spacing: 0.08em;
  color: var(--bayan-ink-faint);
  margin-bottom: 0.6rem;
}

.bayan-deploy-cell h3 {
  margin: 0 0 0.6rem;
  font-size: 1.25rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--bayan-ink);
}

.bayan-deploy-cell p {
  margin: 0 0 1.2rem;
  font-size: 0.92rem;
  line-height: 1.6;
  color: var(--bayan-ink-muted);
}

.bayan-deploy-cell ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.48rem;
}

.bayan-deploy-cell li {
  position: relative;
  padding-left: 1.15rem;
  font-size: 0.86rem;
  color: var(--bayan-ink-muted);
}

.bayan-deploy-cell li::before {
  content: '—';
  position: absolute;
  left: 0;
  color: var(--bayan-accent);
  font-family: var(--vp-font-family-mono);
}

/* DOWNLOAD SECTION */
.bayan-download-pad {
  padding: 0 2.5rem 3.25rem;
}

/* SHORTCUTS RIBBON */
.bayan-shortcuts-ribbon {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.25rem;
  flex-wrap: wrap;
  padding: 1.15rem 2.5rem;
  border-top: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg-subtle);
}

.bayan-shortcuts-list {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem 1.5rem;
}

.bayan-shortcut-item {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.bayan-shortcut-keys {
  display: inline-flex;
  gap: 0.2rem;
}

.bayan-shortcut-label {
  font-size: 0.78rem;
  color: var(--bayan-ink-muted);
}

.bayan-shortcuts-more {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  color: var(--bayan-accent);
  text-decoration: none;
}

.bayan-shortcuts-more:hover {
  text-decoration: underline;
}

/* RESPONSIVE */
@media (max-width: 960px) {
  .bayan-win-body {
    grid-template-columns: 1fr;
  }

  .bayan-win-tree {
    display: none;
  }

  .bayan-grid-layout {
    grid-template-columns: 1fr;
  }

  .bayan-inspector {
    display: none;
  }

  .bayan-engines-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .bayan-engine-cell:nth-child(2) {
    border-right: 0;
  }

  .bayan-engine-cell:nth-child(1),
  .bayan-engine-cell:nth-child(2) {
    border-bottom: 1px solid var(--bayan-line);
  }
}

@media (max-width: 760px) {
  .bayan-hero {
    padding: 3.75rem 1.25rem 2.5rem;
  }

  .bayan-section-head {
    padding: 2.25rem 1.25rem 1.75rem;
  }

  .bayan-bento-row.is-top,
  .bayan-bento-row.is-bottom,
  .bayan-deploy-grid,
  .bayan-engines-grid {
    grid-template-columns: 1fr;
  }

  .bayan-bento-cell,
  .bayan-engine-cell,
  .bayan-deploy-cell {
    border-right: 0;
    border-bottom: 1px solid var(--bayan-line);
    padding: 1.5rem 1.25rem;
  }

  .bayan-bento-row.is-bottom .bayan-bento-cell:last-child,
  .bayan-engine-cell:last-child,
  .bayan-deploy-cell:last-child {
    border-bottom: 0;
  }

  .bayan-download-pad {
    padding: 0 1.25rem 2.5rem;
  }

  .bayan-shortcuts-ribbon {
    padding: 1.1rem 1.25rem;
  }

  .bayan-autocomplete {
    margin-left: 1rem;
  }
}
</style>
