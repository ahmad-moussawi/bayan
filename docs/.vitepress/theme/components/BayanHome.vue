<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { withBase } from 'vitepress'
import DownloadButtons from './DownloadButtons.vue'

type WorkspaceTabKey = 'table' | 'sql'
type TableSubView = 'data' | 'structure' | 'operations'
type DataViewMode = 'grid' | 'json'

const activeTab = ref<WorkspaceTabKey>('table')
const subView = ref<TableSubView>('data')
const dataViewMode = ref<DataViewMode>('grid')
const leftPanelOpen = ref(true)
const rightPanelOpen = ref(true)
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
  { name: 'customers' },
  { name: 'orders' },
  { name: 'payments' },
  { name: 'subscriptions' },
]

const gridRows = [
  { id: '10481', customer: 'nadia@atlas.io', status: 'paid', total: '$240.00', note: 'Annual renewal' },
  { id: '10482', customer: 'tariq@cedar.dev', status: 'processing', total: '$89.00', note: null },
  { id: '10483', customer: 'claire@nord.fr', status: 'paid', total: '$520.00', note: 'Team seats × 8' },
  { id: '10484', customer: 'samir@qalam.co', status: 'paid', total: '$149.00', note: 'Starter plan' },
  { id: '10485', customer: 'maya@field.io', status: 'refunded', total: '$45.00', note: 'Duplicate charge' },
]

const designerColumns = [
  { name: 'id', type: 'bigint', key: 'PRI', nullable: 'NO', def: 'nextval(...)' },
  { name: 'customer_id', type: 'bigint', key: 'FK', nullable: 'NO', def: '—' },
  { name: 'status', type: 'text', key: '', nullable: 'NO', def: "'pending'" },
  { name: 'total_cents', type: 'integer', key: '', nullable: 'NO', def: '0' },
  { name: 'note', type: 'text', key: '', nullable: 'YES', def: 'NULL' },
]

const tableIndexes = [
  { name: 'orders_pkey', columns: 'id', unique: 'YES', type: 'btree' },
  { name: 'idx_orders_status', columns: 'status, created_at', unique: 'NO', type: 'btree' },
]

const sqlResultRows = [
  { id: '10483', email: 'claire@nord.fr', total: '$520.00' },
  { id: '10481', email: 'nadia@atlas.io', total: '$240.00' },
  { id: '10484', email: 'samir@qalam.co', total: '$149.00' },
  { id: '10482', email: 'tariq@cedar.dev', total: '$89.00' },
]

const selectedRow = computed(() => gridRows[selectedRowIndex.value] ?? gridRows[0])

// Dedicated showcase state
const devApiOrdersMode = ref<'rw' | 'ro'>('rw')
const expandedGroupKey = ref<string>('2026-12::paid')
const fkDisplayCol = ref<'email' | 'full_name'>('email')
const selectedSavedFilterId = ref<string>('monthly-paid')

const devApiLogs = [
  { method: 'GET', path: '/api/orders?status=paid', status: '200', ms: '4 ms' },
  { method: 'POST', path: '/graphql', status: '200', ms: '7 ms' },
  { method: 'GET', path: '/api/customers/1042', status: '200', ms: '2 ms' },
]

const groupedShowcaseRows = [
  {
    key: '2026-12::paid',
    label: '2026-12',
    status: 'paid',
    count: '412',
    sum: '$84,290',
    sample: [
      { id: '10483', customer: 'claire@nord.fr', total: '$520.00' },
      { id: '10481', customer: 'nadia@atlas.io', total: '$240.00' },
    ],
  },
  {
    key: '2026-12::processing',
    label: '2026-12',
    status: 'processing',
    count: '38',
    sum: '$6,140',
    sample: [
      { id: '10482', customer: 'tariq@cedar.dev', total: '$89.00' },
    ],
  },
  {
    key: '2026-11::paid',
    label: '2026-11',
    status: 'paid',
    count: '395',
    sum: '$79,820',
    sample: [
      { id: '10319', customer: 'samir@qalam.co', total: '$149.00' },
    ],
  },
]

const fkOptions = [
  { id: '#1042', email: 'nadia@atlas.io', full_name: 'Nadia Haddad', count: '18', checked: true },
  { id: '#1088', email: 'tariq@cedar.dev', full_name: 'Tariq Mansour', count: '12', checked: true },
  { id: '#1104', email: 'claire@nord.fr', full_name: 'Claire Laurent', count: '9', checked: false },
]

const datePresets = ['Today', 'Last 7d', 'This month', 'This year', 'Custom range']

const savedFilterItems = [
  {
    id: 'monthly-paid',
    name: 'Monthly Paid Revenue',
    summary: '1 filter · group: created_at (month) · SUM(total)',
    restores: ['status = paid', 'Group: month', 'SUM(total)', 'Grid view'],
  },
  {
    id: 'vip-customers',
    name: 'VIP Customer Orders',
    summary: '2 filters · FK labels · sort: total desc',
    restores: ['2 filters', 'FK: email', 'Sort: total desc', 'Grid view'],
  },
  {
    id: 'api-payload',
    name: 'API Payload Inspection',
    summary: 'SELECT · JSON · FK labels',
    restores: ['Custom SELECT', 'JSON view', 'FK: full_name'],
  },
]

const activeSavedFilter = computed(
  () => savedFilterItems.find((item) => item.id === selectedSavedFilterId.value) ?? savedFilterItems[0]
)

function toggleGroup(key: string): void {
  expandedGroupKey.value = expandedGroupKey.value === key ? '' : key
}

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

        <!-- INTERACTIVE WORKSPACE PREVIEW (mirrors real Bayan layout) -->
        <div class="bayan-preview-wrap">
          <div class="bayan-preview" role="region" aria-label="Interactive Bayan workspace preview">
            <!-- Unified 3-Column Top Bar (mirrors shell.component.ts) -->
            <header class="bs-topbar">
              <!-- Left: Brand Badge + Connection Switcher -->
              <div class="bs-top-left">
                <span class="bs-brand-badge" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <ellipse cx="11.5" cy="5.2" rx="5.5" ry="2.2" />
                    <path d="M6 5.2v13.6" />
                    <path d="M17 5.2v3.3c0 1.6-1.2 2.8-2.8 3.2" />
                    <path d="M6 11.2c2.5 1.1 5.8 1.2 8.5.5" />
                    <path d="M14.2 11.7c2.4.5 3.8 2 3.8 3.9 0 2.3-2.5 3.9-6.5 3.9-2.2 0-4.2-.3-5.5-.7" />
                  </svg>
                </span>
                <div class="bs-conn-btn">
                  <span class="bs-conn-dot" aria-hidden="true"></span>
                  <img :src="withBase('/icons/postgres.svg')" alt="" width="13" height="13" />
                  <span class="bs-conn-name">prod-analytics</span>
                  <span class="bs-conn-db">/ analytics</span>
                  <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </div>
              </div>

              <!-- Center: True-centered Quick Search -->
              <div class="bs-top-center">
                <div class="bs-search-btn" aria-hidden="true">
                  <span class="bs-search-left">
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                    <span>Search tables, commands...</span>
                  </span>
                  <kbd class="bs-kbd">⌘K</kbd>
                </div>
              </div>

              <!-- Right: Utility Controls + Menu -->
              <div class="bs-top-right">
                <span class="bs-icon-btn is-static" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                  </svg>
                </span>
                <span class="bs-top-sep" aria-hidden="true"></span>
                <button
                  type="button"
                  class="bs-icon-btn"
                  :class="{ 'is-active': leftPanelOpen }"
                  :aria-pressed="leftPanelOpen"
                  title="Toggle left sidebar (Schema)"
                  @click="leftPanelOpen = !leftPanelOpen"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect width="18" height="18" x="3" y="3" rx="2" />
                    <path d="M9 3v18" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="bs-icon-btn"
                  :class="{ 'is-active': rightPanelOpen }"
                  :aria-pressed="rightPanelOpen"
                  title="Toggle right panel (Row Inspector)"
                  @click="rightPanelOpen = !rightPanelOpen"
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <rect width="18" height="18" x="3" y="3" rx="2" />
                    <path d="M15 3v18" />
                  </svg>
                </button>
                <span class="bs-top-sep" aria-hidden="true"></span>
                <span class="bs-icon-btn is-static" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </span>
              </div>
            </header>

            <!-- Studio Body: Full-height Left Sidebar + Center Tabbed Workspace -->
            <div class="bs-body" :class="{ 'is-left-closed': !leftPanelOpen }">
              <!-- Left Sidebar: Databases Schema Explorer -->
              <aside v-if="leftPanelOpen" class="bs-sidebar" aria-label="Sample schema explorer">
                <div class="bs-side-head">
                  <div class="bs-side-title-row">
                    <div class="bs-side-title">
                      <span>DATABASES</span>
                      <span class="bs-side-count">2</span>
                    </div>
                    <div class="bs-side-btns" aria-hidden="true">
                      <span class="bs-mini-btn">Open</span>
                      <span class="bs-mini-btn is-sq">↻</span>
                    </div>
                  </div>
                  <div class="bs-side-filter" aria-hidden="true">Filter opened objects...</div>
                </div>

                <div class="bs-tree">
                  <div class="bs-tree-db">
                    <span class="bs-chev">▾</span>
                    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" class="bs-ic-db" aria-hidden="true">
                      <ellipse cx="12" cy="5" rx="8" ry="3" />
                      <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
                    </svg>
                    <span>analytics</span>
                  </div>
                  <div class="bs-tree-schema">
                    <span class="bs-chev">▾</span>
                    <span>public</span>
                  </div>
                  <div class="bs-tree-group">
                    <span class="bs-chev">▾</span>
                    <span>Tables</span>
                    <span class="bs-tree-badge">4</span>
                  </div>
                  <button
                    v-for="table in schemaTables"
                    :key="table.name"
                    type="button"
                    class="bs-tree-item"
                    :class="{ 'is-active': table.name === 'orders' && activeTab === 'table' }"
                    @click="activeTab = 'table'"
                  >
                    <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" class="bs-ic-tbl" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="2" />
                      <path d="M3 9h18M9 9v12" />
                    </svg>
                    <span>{{ table.name }}</span>
                  </button>
                  <div class="bs-tree-group is-dim">
                    <span class="bs-chev">▸</span>
                    <span>Views</span>
                    <span class="bs-tree-badge">2</span>
                  </div>
                  <div class="bs-tree-group is-dim">
                    <span class="bs-chev">▸</span>
                    <span>Functions</span>
                    <span class="bs-tree-badge">5</span>
                  </div>
                </div>
              </aside>

              <!-- Main Center Workspace -->
              <div class="bs-main">
                <!-- Chrome-Style Workspace Tab Bar -->
                <div class="bs-tabbar">
                  <div class="bs-tabs" role="tablist" aria-label="Workspace tabs">
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="activeTab === 'table'"
                      class="bs-tab"
                      :class="{ 'is-active': activeTab === 'table' }"
                      @click="activeTab = 'table'"
                    >
                      <span class="bs-tab-badge is-tbl">T</span>
                      <span class="bs-tab-label">orders</span>
                      <span class="bs-tab-x" aria-hidden="true">×</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="activeTab === 'sql'"
                      class="bs-tab"
                      :class="{ 'is-active': activeTab === 'sql' }"
                      @click="activeTab = 'sql'"
                    >
                      <span class="bs-tab-badge is-sql">SQL</span>
                      <span class="bs-tab-label">Query 1</span>
                      <span class="bs-tab-x" aria-hidden="true">×</span>
                    </button>
                  </div>

                  <div class="bs-tabbar-right">
                    <span class="bs-overflow-btn" aria-hidden="true">2 ▾</span>
                    <button
                      type="button"
                      class="bs-new-sql-btn"
                      @click="activeTab = 'sql'"
                    >
                      + New SQL
                    </button>
                  </div>
                </div>

                <!-- TAB: TABLE BROWSER -->
                <div v-if="activeTab === 'table'" class="bs-workspace">
                  <!-- Breadcrumb & Actions Bar -->
                  <div class="bs-breadcrumb">
                    <div class="bs-crumb-left">
                      <span class="bs-crumb-item">prod-analytics</span>
                      <span class="bs-crumb-sep">/</span>
                      <span class="bs-crumb-item is-mono">analytics</span>
                      <span class="bs-crumb-sep">/</span>
                      <span class="bs-crumb-item is-mono">public</span>
                      <span class="bs-crumb-sep">/</span>
                      <strong class="bs-crumb-current is-mono">orders</strong>
                    </div>

                    <div v-if="subView === 'data'" class="bs-crumb-actions">
                      <div class="bs-seg-toggle" role="group" aria-label="Data view mode">
                        <button
                          type="button"
                          class="bs-seg-btn"
                          :class="{ 'is-active': dataViewMode === 'grid' }"
                          @click="dataViewMode = 'grid'"
                        >
                          Grid
                        </button>
                        <button
                          type="button"
                          class="bs-seg-btn"
                          :class="{ 'is-active': dataViewMode === 'json' }"
                          @click="dataViewMode = 'json'"
                        >
                          JSON
                        </button>
                      </div>
                      <span class="bs-act-pill is-active">
                        Filter <span class="bs-act-count">1</span>
                      </span>
                      <span class="bs-act-pill">Group</span>
                      <span class="bs-act-pill is-mono">SELECT</span>
                      <span class="bs-act-pill is-mono">WHERE</span>
                      <span class="bs-act-pill">Saved <span class="bs-act-dim">2</span></span>
                    </div>
                  </div>

                  <!-- Active Filter Chip Bar (Data view) -->
                  <div v-if="subView === 'data'" class="bs-filter-strip">
                    <span class="bs-filter-chip">
                      <strong>status</strong>
                      <span class="bs-chip-op">=</span>
                      <span>processing</span>
                    </span>
                    <span class="bs-filter-add" aria-hidden="true">+ Add filter</span>
                  </div>

                  <!-- Middle Split: Content + Right Row Inspector -->
                  <div class="bs-content-split">
                    <div class="bs-content-pane">
                      <!-- DATA -> GRID -->
                      <div v-if="subView === 'data' && dataViewMode === 'grid'" class="bs-table-scroll">
                        <table class="bs-grid">
                          <thead>
                            <tr>
                              <th class="bs-col-check"><input type="checkbox" disabled aria-label="Select all" /></th>
                              <th>
                                <span class="bs-th-inner">id <span class="bs-sort">↑</span></span>
                              </th>
                              <th>
                                <span class="bs-th-inner">customer_email</span>
                              </th>
                              <th>
                                <span class="bs-th-inner">status <span class="bs-col-flt"></span></span>
                              </th>
                              <th class="is-num">
                                <span class="bs-th-inner is-end">total</span>
                              </th>
                              <th>
                                <span class="bs-th-inner">note</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr
                              v-for="(row, idx) in gridRows"
                              :key="row.id"
                              :class="{ 'is-selected': selectedRowIndex === idx }"
                              @click="selectedRowIndex = idx"
                            >
                              <td class="bs-col-check" @click.stop><input type="checkbox" disabled aria-label="Select row" /></td>
                              <td class="is-mono is-dim">{{ row.id }}</td>
                              <td class="is-mono">{{ row.customer }}</td>
                              <td>
                                <span class="bs-status-chip" :class="`is-${row.status}`">
                                  {{ row.status }}
                                </span>
                              </td>
                              <td class="is-mono is-num" :class="{ 'is-editing': idx === 1 && selectedRowIndex === 1 }">
                                {{ row.total }}
                              </td>
                              <td>
                                <span v-if="row.note">{{ row.note }}</span>
                                <span v-else class="bs-null-chip">NULL</span>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      <!-- DATA -> JSON -->
                      <div v-else-if="subView === 'data' && dataViewMode === 'json'" class="bs-json-view">
                        <pre class="bs-json-pre"><code>[
<span v-for="(row, idx) in gridRows.slice(0, 3)" :key="row.id" class="bs-json-obj" :class="{ 'is-selected': selectedRowIndex === idx }" @click="selectedRowIndex = idx">  {
    <span class="syn-kw">"id"</span>: <span class="syn-num">{{ row.id }}</span>,
    <span class="syn-kw">"customer_email"</span>: <span class="syn-str">"{{ row.customer }}"</span>,
    <span class="syn-kw">"status"</span>: <span class="syn-str">"{{ row.status }}"</span>,
    <span class="syn-kw">"total"</span>: <span class="syn-str">"{{ row.total }}"</span>,
    <span class="syn-kw">"note"</span>: <span :class="row.note ? 'syn-str' : 'syn-num'">{{ row.note ? `"${row.note}"` : 'null' }}</span>
  }{{ idx < 2 ? ',' : '' }}
</span>]</code></pre>
                      </div>

                      <!-- STRUCTURE -->
                      <div v-else-if="subView === 'structure'" class="bs-structure-view">
                        <div class="bs-struct-meta">
                          <span>Schema: <strong>public</strong></span>
                          <span>Engine: <strong>PostgreSQL</strong></span>
                        </div>
                        <div class="bs-struct-label">COLUMNS (5)</div>
                        <div class="bs-struct-box">
                          <table class="bs-grid">
                            <thead>
                              <tr>
                                <th>Name</th>
                                <th>Type</th>
                                <th>Null</th>
                                <th>Key</th>
                                <th>Default</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr v-for="col in designerColumns" :key="col.name">
                                <td class="is-mono is-strong">{{ col.name }}</td>
                                <td class="is-mono is-dim">{{ col.type }}</td>
                                <td class="is-mono is-dim">{{ col.nullable }}</td>
                                <td><span v-if="col.key" class="bs-key-chip">{{ col.key }}</span></td>
                                <td class="is-mono is-dim">{{ col.def }}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                        <div class="bs-struct-label">INDEXES (2)</div>
                        <div class="bs-struct-box">
                          <table class="bs-grid">
                            <thead>
                              <tr>
                                <th>Name</th>
                                <th>Columns</th>
                                <th>Unique</th>
                                <th>Type</th>
                              </tr>
                            </thead>
                            <tbody>
                              <tr v-for="idx in tableIndexes" :key="idx.name">
                                <td class="is-mono is-strong">{{ idx.name }}</td>
                                <td class="is-mono">{{ idx.columns }}</td>
                                <td class="is-mono is-dim">{{ idx.unique }}</td>
                                <td class="is-mono is-dim">{{ idx.type }}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <!-- OPERATIONS -->
                      <div v-else class="bs-ops-view">
                        <div class="bs-ops-card">
                          <strong>Table Maintenance</strong>
                          <p>Optimize storage, refresh planner statistics, or export this table to SQL, CSV, or JSON.</p>
                          <div class="bs-ops-btns" aria-hidden="true">
                            <span>Analyze</span>
                            <span>Vacuum</span>
                            <span>Reindex</span>
                            <span class="is-primary">Export Table</span>
                          </div>
                        </div>
                        <div class="bs-ops-card is-danger">
                          <strong>Danger Zone</strong>
                          <p>Empty all rows or permanently remove <code>public.orders</code>.</p>
                          <div class="bs-ops-btns" aria-hidden="true">
                            <span>Truncate Table</span>
                            <span>Drop Table</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <!-- Right Row Inspector Panel (matches app-row-inspector) -->
                    <aside v-if="rightPanelOpen" class="bs-inspector" aria-label="Row inspector preview">
                      <div class="bs-insp-head">
                        <span>Row Inspector</span>
                        <div class="bs-insp-meta">
                          <span class="is-mono">{{ selectedRowIndex + 1 }} / {{ gridRows.length }}</span>
                          <button type="button" class="bs-insp-close" aria-label="Close row inspector" @click="rightPanelOpen = false">×</button>
                        </div>
                      </div>
                      <dl class="bs-insp-fields">
                        <div>
                          <dt>id</dt>
                          <dd class="is-mono">{{ selectedRow.id }}</dd>
                        </div>
                        <div>
                          <dt>customer_email</dt>
                          <dd class="is-mono">{{ selectedRow.customer }}</dd>
                        </div>
                        <div>
                          <dt>status</dt>
                          <dd>{{ selectedRow.status }}</dd>
                        </div>
                        <div>
                          <dt>total</dt>
                          <dd class="is-mono">{{ selectedRow.total }}</dd>
                        </div>
                        <div>
                          <dt>note</dt>
                          <dd>
                            <span v-if="selectedRow.note">{{ selectedRow.note }}</span>
                            <span v-else class="bs-null-chip">NULL</span>
                          </dd>
                        </div>
                      </dl>
                    </aside>
                  </div>

                  <!-- Unified Bottom Toolbar & Status Bar (matches table-browser.component.ts) -->
                  <div class="bs-statusbar">
                    <div class="bs-status-left">
                      <div class="bs-subview-toggle" role="tablist" aria-label="Table view">
                        <button
                          type="button"
                          role="tab"
                          :aria-selected="subView === 'data'"
                          class="bs-subview-btn"
                          :class="{ 'is-active': subView === 'data' }"
                          @click="subView = 'data'"
                        >
                          Data
                        </button>
                        <button
                          type="button"
                          role="tab"
                          :aria-selected="subView === 'structure'"
                          class="bs-subview-btn"
                          :class="{ 'is-active': subView === 'structure' }"
                          @click="subView = 'structure'"
                        >
                          Structure
                        </button>
                        <button
                          type="button"
                          role="tab"
                          :aria-selected="subView === 'operations'"
                          class="bs-subview-btn"
                          :class="{ 'is-active': subView === 'operations' }"
                          @click="subView = 'operations'"
                        >
                          Operations
                        </button>
                      </div>
                      <span class="bs-status-sep" aria-hidden="true"></span>
                      <span class="bs-status-btn" aria-hidden="true">↻ Refresh</span>
                      <span v-if="subView === 'data'" class="bs-status-btn is-accent" aria-hidden="true">+ Insert Row</span>
                    </div>

                    <div class="bs-status-right">
                      <span class="is-mono">1–50 of 142,800</span>
                      <span class="bs-pager" aria-hidden="true">‹ 1 / 2856 ›</span>
                    </div>
                  </div>
                </div>

                <!-- TAB: SQL EDITOR (mirrors sql-tab.component.ts) -->
                <div v-else class="bs-sql-workspace">
                  <div class="bs-sql-toolbar">
                    <div class="bs-sql-tb-left">
                      <span class="bs-select">analytics ▾</span>
                      <span class="bs-select is-mono">public ▾</span>
                      <span class="bs-run-btn" aria-hidden="true">▶ Run Query</span>
                      <span class="bs-tb-btn" aria-hidden="true">Explain</span>
                      <span class="bs-tb-hint">Cmd/Ctrl+Enter</span>
                    </div>
                    <div class="bs-sql-tb-right">
                      <span class="is-mono bs-tb-hint">3.2 ms</span>
                      <span class="bs-tb-btn" aria-hidden="true">History</span>
                    </div>
                  </div>

                  <div class="bs-sql-editor-box">
                    <div class="bayan-sql-code">
                      <div class="bayan-code-line"><span>1</span><code><span class="syn-kw">SELECT</span> o.id, c.email, o.total_cents / <span class="syn-num">100.0</span> <span class="syn-kw">AS</span> total</code></div>
                      <div class="bayan-code-line"><span>2</span><code><span class="syn-kw">FROM</span> public.orders o</code></div>
                      <div class="bayan-code-line"><span>3</span><code><span class="syn-kw">JOIN</span> public.customers c <span class="syn-kw">ON</span> c.id = o.customer_id</code></div>
                      <div class="bayan-code-line"><span>4</span><code><span class="syn-kw">WHERE</span> o.status = <span class="syn-str">'paid'</span> <span class="syn-kw">AND</span> o.<span>st</span><span class="bayan-caret"></span></code></div>
                    </div>
                    <div class="bayan-autocomplete" aria-label="Schema autocomplete preview">
                      <div class="bayan-ac-row is-active">
                        <span>o.status</span>
                        <span class="bayan-ac-type">text</span>
                      </div>
                      <div class="bayan-ac-row">
                        <span>o.total_cents</span>
                        <span class="bayan-ac-type">integer</span>
                      </div>
                    </div>
                  </div>

                  <div class="bs-sql-results">
                    <div class="bs-sql-res-bar">
                      <span class="bs-res-pill">Result 1</span>
                      <span class="bs-res-ok">● 4 rows · 3.2 ms</span>
                      <span class="bs-seg-toggle is-sm" aria-hidden="true">
                        <span class="bs-seg-btn is-active">Grid</span>
                        <span class="bs-seg-btn">JSON</span>
                      </span>
                    </div>
                    <table class="bs-grid">
                      <thead>
                        <tr>
                          <th>id</th>
                          <th>email</th>
                          <th class="is-num">total</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="r in sqlResultRows" :key="r.id">
                          <td class="is-mono is-dim">{{ r.id }}</td>
                          <td class="is-mono">{{ r.email }}</td>
                          <td class="is-mono is-num">{{ r.total }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 01: API DEV SERVER -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-showcase">
          <div class="bayan-showcase-copy">
            <span class="bayan-kicker">01 // API DEV SERVER</span>
            <h2 class="bayan-showcase-title">Instant local REST &amp; GraphQL API from your tables.</h2>
            <p class="bayan-showcase-desc">
              Spin up a live local API straight from any database or set of tables in one click — complete with interactive OpenAPI docs, per-table access toggles, optional API key and CORS controls, and a real-time request log.
            </p>
            <ul class="bayan-showcase-list">
              <li>Prototype web and mobile apps with zero backend boilerplate</li>
              <li>Expose only the tables you choose as Read / Write or Read-Only</li>
              <li>Inspect every incoming request, status code, and latency live</li>
            </ul>
          </div>

          <div class="bayan-showcase-visual">
            <div class="bs-panel">
              <div class="bs-panel-head">
                <div class="bs-panel-status">
                  <span class="bs-live-dot" aria-hidden="true"></span>
                  <strong>Running</strong>
                  <span class="bs-mono-dim">localhost:4040</span>
                </div>
                <div class="bs-proto-pills">
                  <span class="bs-pill is-accent">REST</span>
                  <span class="bs-pill is-accent">GraphQL</span>
                  <span class="bs-pill">OpenAPI Docs</span>
                </div>
              </div>

              <div class="bs-panel-block">
                <div class="bs-block-label">EXPOSED TABLES</div>
                <div class="bs-api-rows">
                  <div class="bs-api-row">
                    <span class="bs-api-tbl">orders</span>
                    <button
                      type="button"
                      class="bs-mode-btn"
                      :class="{ 'is-rw': devApiOrdersMode === 'rw' }"
                      @click="devApiOrdersMode = devApiOrdersMode === 'rw' ? 'ro' : 'rw'"
                    >
                      {{ devApiOrdersMode === 'rw' ? 'Read / Write' : 'Read-Only' }}
                    </button>
                  </div>
                  <div class="bs-api-row">
                    <span class="bs-api-tbl">customers</span>
                    <span class="bs-mode-tag">Read-Only</span>
                  </div>
                  <div class="bs-api-row is-off">
                    <span class="bs-api-tbl">payments</span>
                    <span class="bs-mode-tag is-off">Off</span>
                  </div>
                </div>
              </div>

              <div class="bs-panel-block is-last">
                <div class="bs-block-label">LIVE REQUEST LOG</div>
                <div class="bs-log-list">
                  <div v-for="log in devApiLogs" :key="log.path" class="bs-log-row">
                    <span class="bs-method" :class="log.method === 'POST' ? 'is-post' : 'is-get'">{{ log.method }}</span>
                    <span class="bs-log-path">{{ log.path }}</span>
                    <span class="bs-log-status">{{ log.status }}</span>
                    <span class="bs-log-ms">{{ log.ms }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 02: GROUPING & AGGREGATIONS -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-showcase is-reverse">
          <div class="bayan-showcase-visual">
            <div class="bs-panel">
              <div class="bs-panel-head is-wrap">
                <div class="bs-chip-row">
                  <span class="bs-block-label is-inline">GROUP BY</span>
                  <span class="bs-pill is-accent">created_at (Month)</span>
                  <span class="bs-pill">status</span>
                </div>
                <div class="bs-chip-row">
                  <span class="bs-agg-chip">SUM(total)</span>
                  <span class="bs-agg-chip">COUNT(*)</span>
                </div>
              </div>

              <div class="bs-group-list">
                <div
                  v-for="grp in groupedShowcaseRows"
                  :key="grp.key"
                  class="bs-group-item"
                  :class="{ 'is-open': expandedGroupKey === grp.key }"
                >
                  <button
                    type="button"
                    class="bs-group-trigger"
                    :aria-expanded="expandedGroupKey === grp.key"
                    @click="toggleGroup(grp.key)"
                  >
                    <span class="bs-group-left">
                      <span class="bs-chev">{{ expandedGroupKey === grp.key ? '▾' : '▸' }}</span>
                      <span class="bs-group-date">{{ grp.label }}</span>
                      <span class="bs-status-chip" :class="`is-${grp.status}`">{{ grp.status }}</span>
                    </span>
                    <span class="bs-group-metrics">
                      <span>{{ grp.count }} rows</span>
                      <strong>SUM {{ grp.sum }}</strong>
                    </span>
                  </button>

                  <div v-if="expandedGroupKey === grp.key" class="bs-group-body">
                    <div v-for="row in grp.sample" :key="row.id" class="bs-group-sample-row">
                      <span class="bs-mono-dim">#{{ row.id }}</span>
                      <span class="bs-sample-email">{{ row.customer }}</span>
                      <span class="bs-sample-total">{{ row.total }}</span>
                    </div>
                    <div class="bs-group-foot">
                      <span>Expand any group inline to inspect records</span>
                      <span class="bs-drill-link">Open filtered view ↗</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="bayan-showcase-copy">
            <span class="bayan-kicker">02 // GROUPING &amp; AGGREGATIONS</span>
            <h2 class="bayan-showcase-title">Group rows, bucket dates, and drill down inline.</h2>
            <p class="bayan-showcase-desc">
              Turn raw tables into instant summaries without writing a single aggregate query. Group by one or multiple columns, bucket timestamps by Day, Month, or Year, and see totals directly in the grid.
            </p>
            <ul class="bayan-showcase-list">
              <li>Compute live SUM, AVG, MIN, MAX, and COUNT summaries</li>
              <li>Click any group to expand and inspect its matching rows inline</li>
              <li>Jump straight into a filtered view of any group in one click</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- SECTION 03: FILTERING & FOREIGN KEYS -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-showcase">
          <div class="bayan-showcase-copy">
            <span class="bayan-kicker">03 // FILTERING &amp; FOREIGN KEYS</span>
            <h2 class="bayan-showcase-title">Filter by human-readable labels, not raw IDs.</h2>
            <p class="bayan-showcase-desc">
              Combine multi-value column filters, quick date presets, and custom SQL clauses. On foreign key columns like <code>customer_id</code>, Bayan automatically resolves the linked table so you filter by readable names or emails instead of numeric IDs.
            </p>
            <ul class="bayan-showcase-list">
              <li>Pick which display column to show from any related table</li>
              <li>Multi-select distinct values with counts and explicit NULL support</li>
              <li>Filter timestamps fast with Today, Last 7d, This month, or custom ranges</li>
            </ul>
          </div>

          <div class="bayan-showcase-visual">
            <div class="bs-panel">
              <div class="bs-panel-head">
                <div class="bs-panel-status">
                  <strong class="is-mono">customer_id</strong>
                  <span class="bs-mono-dim">bigint</span>
                </div>
                <span class="bs-pill is-accent">FK Resolved</span>
              </div>

              <div class="bs-fk-bar">
                <span class="bs-fk-target">→ customers</span>
                <div class="bs-seg-toggle" role="group" aria-label="Foreign key display column">
                  <button
                    type="button"
                    class="bs-seg-btn"
                    :class="{ 'is-active': fkDisplayCol === 'email' }"
                    @click="fkDisplayCol = 'email'"
                  >
                    email
                  </button>
                  <button
                    type="button"
                    class="bs-seg-btn"
                    :class="{ 'is-active': fkDisplayCol === 'full_name' }"
                    @click="fkDisplayCol = 'full_name'"
                  >
                    full_name
                  </button>
                </div>
              </div>

              <div class="bs-fk-options">
                <div
                  v-for="opt in fkOptions"
                  :key="opt.id"
                  class="bs-fk-option"
                  :class="{ 'is-checked': opt.checked }"
                >
                  <span class="bs-fk-check" aria-hidden="true">{{ opt.checked ? '✓' : '' }}</span>
                  <span class="bs-fk-label">{{ fkDisplayCol === 'email' ? opt.email : opt.full_name }}</span>
                  <span class="bs-fk-raw">({{ opt.id }})</span>
                  <span class="bs-fk-count">{{ opt.count }}</span>
                </div>
              </div>

              <div class="bs-date-bar">
                <span class="bs-block-label is-inline">DATE PRESETS</span>
                <div class="bs-date-pills">
                  <span
                    v-for="preset in datePresets"
                    :key="preset"
                    class="bs-pill"
                    :class="{ 'is-accent': preset === 'This month' }"
                  >
                    {{ preset }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- SECTION 04: SAVED FILTERS -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-showcase is-reverse">
          <div class="bayan-showcase-visual">
            <div class="bs-panel">
              <div class="bs-panel-head">
                <div class="bs-panel-status">
                  <strong>Saved Views</strong>
                  <span class="bs-mono-dim">public.orders</span>
                </div>
                <span class="bs-pill is-accent">+ Save view</span>
              </div>

              <div class="bs-saved-list">
                <button
                  v-for="item in savedFilterItems"
                  :key="item.id"
                  type="button"
                  class="bs-saved-item"
                  :class="{ 'is-active': selectedSavedFilterId === item.id }"
                  @click="selectedSavedFilterId = item.id"
                >
                  <div class="bs-saved-top">
                    <strong>{{ item.name }}</strong>
                    <span v-if="selectedSavedFilterId === item.id" class="bs-active-dot" aria-hidden="true">Active</span>
                  </div>
                  <span class="bs-saved-meta">{{ item.summary }}</span>
                </button>
              </div>

              <div class="bs-saved-foot">
                <span class="bs-block-label is-inline">RESTORES</span>
                <div class="bs-date-pills">
                  <span v-for="cap in activeSavedFilter.restores" :key="cap" class="bs-pill">
                    {{ cap }}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="bayan-showcase-copy">
            <span class="bayan-kicker">04 // SAVED FILTERS</span>
            <h2 class="bayan-showcase-title">Capture any table view and return in one click.</h2>
            <p class="bayan-showcase-desc">
              Bookmark your exact working setup — filters, grouping, summaries, custom SQL clauses, sort order, Grid or JSON view, and chosen foreign-key display columns — for any table.
            </p>
            <ul class="bayan-showcase-list">
              <li>Switch between recurring investigations instantly</li>
              <li>Update saved views in place as your questions evolve</li>
              <li>Keeps your preferred Grid/JSON layout and FK label choices</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- SECTION 05: FEATURE MATRIX -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head">
          <span class="bayan-kicker">05 // WORKSPACE</span>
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

      <!-- SECTION 06: ENGINES LEDGER -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head is-split">
          <div>
            <span class="bayan-kicker">06 // ENGINES</span>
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

      <!-- SECTION 07: TWO WAYS TO RUN -->
      <section class="bayan-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head is-split">
          <div>
            <span class="bayan-kicker">07 // DEPLOYMENT</span>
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

      <!-- SECTION 08: DOWNLOAD -->
      <section id="download" class="bayan-section bayan-download-section">
        <span class="bayan-crosshair is-tl" aria-hidden="true">+</span>
        <span class="bayan-crosshair is-tr" aria-hidden="true">+</span>

        <div class="bayan-section-head">
          <span class="bayan-kicker">08 // DOWNLOAD</span>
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

/* INTERACTIVE WORKSPACE PREVIEW (Real Bayan Studio tokens & layout) */
.bayan-preview-wrap {
  position: relative;
  margin: 3.25rem auto 0;
  max-width: 1040px;
}

.bayan-preview {
  --st-app: #f3f6fc;
  --st-panel: #ffffff;
  --st-subtle: #f8faff;
  --st-elevated: #e8efff;
  --st-row-alt: #f5f8ff;
  --st-border: #d4dff2;
  --st-border-strong: #97add6;
  --st-text: #0f172a;
  --st-muted: #475569;
  --st-accent: #4f46e5;
  --st-accent-text: #ffffff;
  --st-strip: #e1e9fa;
  --st-tab-inactive: #edf2fd;

  border: 1px solid var(--st-border-strong);
  border-radius: 8px;
  background-color: var(--st-app);
  color: var(--st-text);
  overflow: hidden;
  text-align: left;
  line-height: 1.35;
  box-shadow: 0 24px 64px -20px rgba(15, 23, 42, 0.16);
}

.dark .bayan-preview {
  --st-app: #090e1c;
  --st-panel: #11182d;
  --st-subtle: #16213d;
  --st-elevated: #202f54;
  --st-row-alt: #141e36;
  --st-border: #2b3f6b;
  --st-border-strong: #456099;
  --st-text: #f8fafc;
  --st-muted: #9eb2d4;
  --st-accent: #38bdf8;
  --st-accent-text: #0f172a;
  --st-strip: #0b1224;
  --st-tab-inactive: #131d36;

  box-shadow: 0 28px 72px -18px rgba(0, 0, 0, 0.65);
}

/* Unified 3-column Top Bar */
.bs-topbar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.5rem;
  height: 40px;
  padding: 0 0.65rem;
  background-color: var(--st-panel);
  border-bottom: 1px solid var(--st-border);
}

.bs-top-left {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  justify-self: start;
}

.bs-brand-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  flex-shrink: 0;
  background: linear-gradient(135deg, #6366f1 0%, #3b82f6 52%, #06b6d4 100%);
  color: #ffffff;
}

.bs-conn-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 26px;
  padding: 0 0.5rem;
  border-radius: 6px;
  background-color: color-mix(in srgb, var(--st-elevated) 55%, transparent);
  font-size: 0.72rem;
  color: var(--st-text);
  min-width: 0;
}

.bs-conn-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background-color: #10b981;
  flex-shrink: 0;
}

.bs-conn-name {
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
  font-weight: 500;
  white-space: nowrap;
}

.bs-conn-db {
  font-family: var(--vp-font-family-mono);
  font-size: 0.68rem;
  color: var(--st-muted);
  white-space: nowrap;
}

.bs-top-center {
  justify-self: center;
}

.bs-search-btn {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  width: 260px;
  height: 27px;
  padding: 0 0.5rem 0 0.6rem;
  border-radius: 7px;
  border: 1px solid var(--st-border);
  background-color: var(--st-app);
  font-size: 0.71rem;
  line-height: 1;
  color: var(--st-muted);
}

.bs-search-left {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  white-space: nowrap;
  overflow: hidden;
  line-height: 1;
}

.bs-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 18px;
  line-height: 1;
  flex-shrink: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  padding: 0 0.35rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  color: var(--st-muted);
}

.bs-top-right {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  justify-self: end;
}

.bs-top-sep {
  width: 1px;
  height: 14px;
  margin: 0 0.15rem;
  background-color: var(--st-border);
}

.bs-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 0;
  background: transparent;
  color: var(--st-muted);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.bs-icon-btn.is-static {
  cursor: default;
}

.bs-icon-btn:not(.is-static):hover {
  background-color: var(--st-elevated);
  color: var(--st-text);
}

.bs-icon-btn.is-active {
  background-color: color-mix(in srgb, var(--st-accent) 14%, transparent);
  color: var(--st-accent);
}

.bs-icon-btn:focus-visible,
.bs-tab:focus-visible,
.bs-tree-item:focus-visible,
.bs-seg-btn:focus-visible,
.bs-subview-btn:focus-visible,
.bs-new-sql-btn:focus-visible,
.bs-insp-close:focus-visible {
  outline: 2px solid var(--st-accent);
  outline-offset: -1px;
}

/* Body: Full-height Sidebar + Center Workspace */
.bs-body {
  display: grid;
  grid-template-columns: 205px minmax(0, 1fr);
  min-height: 360px;
}

.bs-body.is-left-closed {
  grid-template-columns: minmax(0, 1fr);
}

/* Left Schema Explorer Sidebar */
.bs-sidebar {
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--st-border);
  background-color: var(--st-panel);
  min-width: 0;
}

.bs-side-head {
  padding: 0.55rem 0.6rem;
  border-bottom: 1px solid var(--st-border);
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.bs-side-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem;
}

.bs-side-title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.64rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--st-muted);
}

.bs-side-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  line-height: 1;
  font-family: var(--vp-font-family-mono);
  font-size: 0.6rem;
  padding: 0 0.32rem;
  border-radius: 4px;
  background-color: var(--st-elevated);
  color: var(--st-muted);
}

.bs-side-btns {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.bs-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 0.4rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
  font-size: 0.64rem;
  font-weight: 500;
  color: var(--st-text);
}

.bs-mini-btn.is-sq {
  width: 20px;
  padding: 0;
  color: var(--st-accent);
}

.bs-side-filter {
  padding: 0.26rem 0.5rem;
  border-radius: 5px;
  border: 1px solid var(--st-border);
  background-color: var(--st-app);
  font-size: 0.67rem;
  color: var(--st-muted);
}

.bs-tree {
  padding: 0.45rem 0.35rem;
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: 0.72rem;
}

.bs-tree-db,
.bs-tree-schema,
.bs-tree-group {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.24rem 0.35rem;
  border-radius: 4px;
  color: var(--st-text);
}

.bs-tree-db {
  font-family: var(--vp-font-family-mono);
  font-weight: 600;
  font-size: 0.71rem;
}

.bs-tree-schema {
  padding-left: 0.95rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
  color: var(--st-muted);
}

.bs-tree-group {
  padding-left: 1.45rem;
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--st-muted);
}

.bs-tree-group.is-dim {
  opacity: 0.75;
}

.bs-tree-badge {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.6rem;
  color: var(--st-muted);
}

.bs-chev {
  font-size: 0.65rem;
  color: var(--st-muted);
}

.bs-ic-db {
  color: #0891b2;
  flex-shrink: 0;
}

.dark .bs-ic-db {
  color: #22d3ee;
}

.bs-ic-tbl {
  color: #059669;
  flex-shrink: 0;
}

.dark .bs-ic-tbl {
  color: #34d399;
}

.bs-tree-item {
  display: flex;
  align-items: center;
  gap: 0.38rem;
  width: 100%;
  padding: 0.25rem 0.45rem 0.25rem 2.25rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--st-text);
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
  text-align: left;
  cursor: pointer;
}

.bs-tree-item:hover {
  background-color: var(--st-elevated);
}

.bs-tree-item.is-active {
  background-color: color-mix(in srgb, var(--st-accent) 13%, transparent);
  color: var(--st-accent);
  font-weight: 600;
}

/* Main Workspace Column */
.bs-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* Chrome-style Tab Strip */
.bs-tabbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.35rem 0.55rem 0;
  background-color: var(--st-strip);
  border-bottom: 1px solid var(--st-border);
}

.bs-tabs {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  min-width: 0;
}

.bs-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.38rem;
  height: 30px;
  padding: 0 0.65rem;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 6px 6px 0 0;
  background-color: var(--st-tab-inactive);
  color: var(--st-muted);
  font-size: 0.72rem;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.bs-tab:hover {
  color: var(--st-text);
}

.bs-tab.is-active {
  background-color: var(--st-panel);
  border-color: var(--st-border);
  color: var(--st-text);
  margin-bottom: -1px;
  padding-bottom: 1px;
  z-index: 1;
}

.bs-tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 15px;
  line-height: 1;
  border-radius: 3px;
  padding: 0 0.28rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.58rem;
  font-weight: 700;
}

.bs-tab-badge.is-tbl {
  background-color: rgba(16, 185, 129, 0.16);
  color: #047857;
}

.dark .bs-tab-badge.is-tbl {
  color: #6ee7b7;
}

.bs-tab-badge.is-sql {
  background-color: rgba(59, 130, 246, 0.16);
  color: #1d4ed8;
}

.dark .bs-tab-badge.is-sql {
  color: #7dd3fc;
}

.bs-tab-x {
  color: var(--st-muted);
  font-size: 0.85rem;
  line-height: 1;
  margin-left: 0.15rem;
  opacity: 0.7;
}

.bs-tabbar-right {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding-bottom: 0.32rem;
}

.bs-overflow-btn {
  display: inline-flex;
  align-items: center;
  height: 23px;
  padding: 0 0.45rem;
  border-radius: 5px;
  border: 1px solid var(--st-border);
  background-color: color-mix(in srgb, var(--st-elevated) 70%, transparent);
  font-family: var(--vp-font-family-mono);
  font-size: 0.65rem;
  color: var(--st-muted);
}

.bs-new-sql-btn {
  display: inline-flex;
  align-items: center;
  height: 23px;
  padding: 0 0.55rem;
  border-radius: 5px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
  font-size: 0.69rem;
  font-weight: 500;
  color: var(--st-text);
  cursor: pointer;
}

.bs-new-sql-btn:hover {
  border-color: var(--st-border-strong);
}

/* Table Browser Workspace */
.bs-workspace {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.bs-breadcrumb {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-height: 32px;
  padding: 0.25rem 0.65rem;
  background-color: var(--st-panel);
  border-bottom: 1px solid var(--st-border);
  flex-wrap: wrap;
}

.bs-crumb-left {
  display: inline-flex;
  align-items: center;
  gap: 0.32rem;
  font-size: 0.69rem;
  color: var(--st-muted);
}

.bs-crumb-sep {
  opacity: 0.55;
}

.bs-crumb-current {
  color: var(--st-text);
  font-weight: 600;
}

.bs-crumb-actions {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  flex-wrap: wrap;
}

.bs-seg-toggle {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 5px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
}

.bs-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 18px;
  line-height: 1;
  padding: 0 0.42rem;
  border: 0;
  border-radius: 3px;
  background: transparent;
  font-size: 0.64rem;
  font-weight: 500;
  color: var(--st-muted);
  cursor: pointer;
}

.bs-seg-btn.is-active {
  background-color: var(--st-panel);
  color: var(--st-text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.bs-act-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.28rem;
  height: 22px;
  line-height: 1;
  white-space: nowrap;
  padding: 0 0.45rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-app);
  font-size: 0.64rem;
  font-weight: 500;
  color: var(--st-muted);
}

.bs-act-pill.is-active {
  border-color: var(--st-accent);
  background-color: color-mix(in srgb, var(--st-accent) 11%, transparent);
  color: var(--st-text);
}

.bs-act-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 14px;
  min-width: 14px;
  line-height: 1;
  padding: 0 0.28rem;
  border-radius: 3px;
  background-color: var(--st-accent);
  color: var(--st-accent-text);
  font-family: var(--vp-font-family-mono);
  font-size: 0.58rem;
  font-weight: 700;
}

.bs-act-dim {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 14px;
  line-height: 1;
  padding: 0 0.24rem;
  border-radius: 3px;
  background-color: var(--st-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.6rem;
  opacity: 0.9;
}

.bs-filter-strip {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.3rem 0.65rem;
  background-color: var(--st-subtle);
  border-bottom: 1px solid var(--st-border);
  font-size: 0.66rem;
}

.bs-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  height: 20px;
  line-height: 1;
  padding: 0 0.45rem;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--st-accent) 35%, transparent);
  background-color: color-mix(in srgb, var(--st-accent) 10%, transparent);
  font-family: var(--vp-font-family-mono);
  color: var(--st-text);
}

.bs-chip-op {
  color: var(--st-accent);
}

.bs-filter-add {
  color: var(--st-muted);
}

/* Middle Content + Right Row Inspector */
.bs-content-split {
  display: flex;
  flex: 1;
  min-height: 220px;
  min-width: 0;
}

.bs-content-pane {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background-color: var(--st-app);
}

.bs-table-scroll {
  flex: 1;
  overflow-x: auto;
}

.bs-grid {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.72rem;
}

.bs-grid thead {
  background-color: var(--st-subtle);
}

.bs-grid th {
  padding: 0.42rem 0.65rem;
  border-right: 1px solid var(--st-border);
  border-bottom: 1px solid var(--st-border-strong);
  font-weight: 600;
  font-size: 0.69rem;
  color: var(--st-text);
  text-align: left;
  white-space: nowrap;
}

.bs-grid th:last-child,
.bs-grid td:last-child {
  border-right: 0;
}

.bs-th-inner {
  display: flex;
  align-items: center;
  gap: 0.3rem;
}

.bs-th-inner.is-end {
  justify-content: flex-end;
}

.bs-sort {
  color: var(--st-accent);
  font-size: 0.68rem;
}

.bs-col-flt {
  margin-left: auto;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background-color: var(--st-accent);
}

.bs-col-check {
  width: 30px;
  text-align: center !important;
  padding: 0.35rem !important;
}

.bs-grid tbody tr {
  background-color: var(--st-panel);
  cursor: pointer;
  transition: background-color 0.1s ease;
}

.bs-grid tbody tr:nth-child(even) {
  background-color: var(--st-row-alt);
}

.bs-grid tbody tr:hover {
  background-color: var(--st-elevated);
}

.bs-grid tbody tr.is-selected {
  background-color: color-mix(in srgb, var(--st-accent) 11%, transparent);
}

.bs-grid td {
  padding: 0.4rem 0.65rem;
  border-right: 1px solid var(--st-border);
  border-bottom: 1px solid var(--st-border);
  color: var(--st-text);
  white-space: nowrap;
}

.bs-grid td.is-editing {
  box-shadow: inset 0 0 0 1.5px var(--st-accent);
  background-color: var(--st-panel);
}

.bs-grid .is-num {
  text-align: right;
}

.bs-grid .is-strong {
  font-weight: 600;
}

.is-mono {
  font-family: var(--vp-font-family-mono);
}

.is-dim {
  color: var(--st-muted) !important;
}

.bs-status-chip {
  display: inline-flex;
  align-items: center;
  height: 18px;
  line-height: 1;
  padding: 0 0.38rem;
  border-radius: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
}

.bs-status-chip.is-paid {
  background-color: rgba(16, 185, 129, 0.14);
  color: #047857;
}

.dark .bs-status-chip.is-paid {
  color: #6ee7b7;
}

.bs-status-chip.is-processing {
  background-color: color-mix(in srgb, var(--st-accent) 15%, transparent);
  color: var(--st-accent);
}

.bs-status-chip.is-refunded {
  background-color: var(--st-elevated);
  color: var(--st-muted);
}

.bs-null-chip {
  display: inline-flex;
  align-items: center;
  height: 16px;
  line-height: 1;
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  color: var(--st-muted);
  border: 1px dashed var(--st-border-strong);
  border-radius: 3px;
  padding: 0 0.28rem;
}

.bs-key-chip {
  display: inline-flex;
  align-items: center;
  height: 16px;
  line-height: 1;
  font-family: var(--vp-font-family-mono);
  font-size: 0.6rem;
  font-weight: 600;
  padding: 0 0.34rem;
  border-radius: 3px;
  background-color: rgba(59, 130, 246, 0.16);
  color: #1d4ed8;
}

.dark .bs-key-chip {
  color: #7dd3fc;
}

/* JSON View */
.bs-json-view {
  flex: 1;
  overflow: auto;
  padding: 0.65rem 0.85rem;
  background-color: var(--st-panel);
}

.bs-json-pre {
  margin: 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  line-height: 1.55;
  color: var(--st-text);
}

.bs-json-obj {
  display: block;
  border-radius: 4px;
  cursor: pointer;
}

.bs-json-obj.is-selected {
  background-color: color-mix(in srgb, var(--st-accent) 10%, transparent);
}

/* Structure & Operations Views */
.bs-structure-view,
.bs-ops-view {
  flex: 1;
  overflow: auto;
  padding: 0.75rem 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  background-color: var(--st-app);
}

.bs-struct-meta {
  display: flex;
  gap: 1.25rem;
  padding: 0.45rem 0.7rem;
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  font-size: 0.7rem;
  color: var(--st-muted);
}

.bs-struct-meta strong {
  color: var(--st-text);
  font-family: var(--vp-font-family-mono);
}

.bs-struct-label {
  font-size: 0.62rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--st-muted);
}

.bs-struct-box {
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  overflow: hidden;
}

.bs-ops-card {
  padding: 0.8rem 0.9rem;
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  font-size: 0.73rem;
}

.bs-ops-card.is-danger {
  border-color: rgba(239, 68, 68, 0.35);
}

.bs-ops-card p {
  margin: 0.25rem 0 0.6rem;
  color: var(--st-muted);
  font-size: 0.69rem;
}

.bs-ops-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.bs-ops-btns span {
  padding: 0.22rem 0.55rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
  font-size: 0.67rem;
  font-weight: 500;
  color: var(--st-text);
}

.bs-ops-btns span.is-primary {
  background-color: var(--st-accent);
  border-color: var(--st-accent);
  color: var(--st-accent-text);
}

/* Right Row Inspector */
.bs-inspector {
  width: 215px;
  flex-shrink: 0;
  border-left: 1px solid var(--st-border);
  background-color: var(--st-panel);
  display: flex;
  flex-direction: column;
}

.bs-insp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.42rem 0.65rem;
  border-bottom: 1px solid var(--st-border);
  font-size: 0.71rem;
  font-weight: 600;
  color: var(--st-text);
}

.bs-insp-meta {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.64rem;
  font-weight: 400;
  color: var(--st-muted);
}

.bs-insp-close {
  border: 0;
  background: transparent;
  color: var(--st-muted);
  font-size: 0.9rem;
  line-height: 1;
  padding: 0 0.2rem;
  border-radius: 3px;
  cursor: pointer;
}

.bs-insp-close:hover {
  background-color: var(--st-elevated);
  color: var(--st-text);
}

.bs-insp-fields {
  margin: 0;
  padding: 0.25rem 0;
}

.bs-insp-fields > div {
  padding: 0.35rem 0.65rem;
  border-bottom: 1px solid var(--st-border);
}

.bs-insp-fields > div:last-child {
  border-bottom: 0;
}

.bs-insp-fields dt {
  font-family: var(--vp-font-family-mono);
  font-size: 0.6rem;
  color: var(--st-muted);
}

.bs-insp-fields dd {
  margin: 0.1rem 0 0;
  font-size: 0.7rem;
  color: var(--st-text);
  word-break: break-word;
}

/* Unified Bottom Toolbar & Status Bar */
.bs-statusbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.38rem 0.65rem;
  background-color: var(--st-panel);
  border-top: 1px solid var(--st-border);
  font-size: 0.69rem;
  color: var(--st-muted);
  flex-wrap: wrap;
}

.bs-status-left,
.bs-status-right {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  flex-wrap: wrap;
}

.bs-subview-toggle {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
}

.bs-subview-btn {
  display: inline-flex;
  align-items: center;
  height: 20px;
  line-height: 1;
  padding: 0 0.55rem;
  border: 0;
  border-radius: 4px;
  background: transparent;
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--st-muted);
  cursor: pointer;
}

.bs-subview-btn.is-active {
  background-color: var(--st-panel);
  color: var(--st-text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.bs-status-sep {
  width: 1px;
  height: 14px;
  background-color: var(--st-border);
}

.bs-status-btn {
  display: inline-flex;
  align-items: center;
  height: 22px;
  line-height: 1;
  padding: 0 0.48rem;
  border-radius: 5px;
  border: 1px solid var(--st-border);
  background-color: var(--st-elevated);
  font-size: 0.66rem;
  font-weight: 500;
  color: var(--st-text);
}

.bs-status-btn.is-accent {
  background-color: var(--st-accent);
  border-color: var(--st-accent);
  color: var(--st-accent-text);
  font-weight: 600;
}

.bs-pager {
  display: inline-flex;
  align-items: center;
  height: 20px;
  line-height: 1;
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  padding: 0 0.42rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-app);
  color: var(--st-text);
}

/* SQL Tab Workspace */
.bs-sql-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  padding: 0.65rem;
  background-color: var(--st-app);
}

.bs-sql-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.4rem 0.6rem;
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  flex-wrap: wrap;
}

.bs-sql-tb-left,
.bs-sql-tb-right {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.bs-select,
.bs-tb-btn {
  display: inline-flex;
  align-items: center;
  height: 22px;
  line-height: 1;
  padding: 0 0.5rem;
  border-radius: 4px;
  border: 1px solid var(--st-border);
  background-color: var(--st-app);
  font-size: 0.67rem;
  color: var(--st-text);
}

.bs-tb-btn {
  background-color: var(--st-elevated);
  font-weight: 500;
}

.bs-run-btn {
  display: inline-flex;
  align-items: center;
  height: 22px;
  line-height: 1;
  padding: 0 0.6rem;
  border-radius: 4px;
  background-color: var(--st-accent);
  color: var(--st-accent-text);
  font-size: 0.68rem;
  font-weight: 600;
}

.bs-tb-hint {
  font-size: 0.64rem;
  color: var(--st-muted);
}

.bs-sql-editor-box {
  padding: 0.7rem 0.85rem;
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  line-height: 1.7;
}

.bayan-code-line {
  display: flex;
  gap: 1rem;
}

.bayan-code-line > span {
  width: 14px;
  text-align: right;
  color: var(--st-muted);
  user-select: none;
  opacity: 0.65;
}

.bayan-code-line code {
  font-family: inherit;
  color: var(--st-text);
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
  background-color: var(--st-accent);
  margin-left: 1px;
}

.bayan-autocomplete {
  margin-top: 0.25rem;
  margin-left: 13rem;
  max-width: 225px;
  border: 1px solid var(--st-border-strong);
  border-radius: 4px;
  background-color: var(--st-panel);
  overflow: hidden;
  box-shadow: 0 10px 28px -10px rgba(15, 23, 42, 0.25);
}

.bayan-ac-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.22rem 0.55rem;
  font-size: 0.68rem;
}

.bayan-ac-row.is-active {
  background-color: color-mix(in srgb, var(--st-accent) 14%, transparent);
  color: var(--st-accent);
}

.bayan-ac-type {
  font-size: 0.6rem;
  color: var(--st-muted);
}

.bs-sql-results {
  border-radius: 6px;
  border: 1px solid var(--st-border);
  background-color: var(--st-panel);
  overflow: hidden;
}

.bs-sql-res-bar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.35rem 0.6rem;
  border-bottom: 1px solid var(--st-border);
  background-color: var(--st-subtle);
  font-size: 0.66rem;
  color: var(--st-muted);
}

.bs-res-pill {
  font-weight: 600;
  color: var(--st-text);
}

.bs-res-ok {
  color: var(--bayan-ok);
  font-weight: 500;
}

.bs-sql-res-bar .bs-seg-toggle.is-sm {
  margin-left: auto;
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
  justify-content: center;
  height: 20px;
  line-height: 1;
  padding: 0 0.42rem;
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

/* DEDICATED FEATURE SHOWCASE SECTIONS */
.bayan-showcase {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  align-items: center;
}

.bayan-showcase.is-reverse {
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
}

.bayan-showcase-copy {
  padding: 3.25rem 2.5rem;
}

.bayan-showcase-title {
  margin: 0;
  font-family: var(--bayan-font-serif);
  font-size: clamp(1.65rem, 2.9vw, 2.25rem);
  font-weight: 500;
  line-height: 1.14;
  letter-spacing: -0.02em;
  color: var(--bayan-ink);
}

.bayan-showcase-desc {
  margin: 1rem 0 1.25rem;
  font-size: 0.94rem;
  line-height: 1.65;
  color: var(--bayan-ink-muted);
}

.bayan-showcase-desc code {
  font-family: var(--vp-font-family-mono);
  font-size: 0.84em;
  padding: 0.08rem 0.34rem;
  border-radius: 3px;
  border: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg-subtle);
  color: var(--bayan-ink);
}

.bayan-showcase-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.bayan-showcase-list li {
  position: relative;
  padding-left: 1.15rem;
  font-size: 0.86rem;
  line-height: 1.5;
  color: var(--bayan-ink-muted);
}

.bayan-showcase-list li::before {
  content: '—';
  position: absolute;
  left: 0;
  color: var(--bayan-accent);
  font-family: var(--vp-font-family-mono);
}

.bayan-showcase-visual {
  padding: 2.5rem;
  border-left: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg-subtle);
  align-self: stretch;
  display: flex;
  align-items: center;
}

.bayan-showcase.is-reverse .bayan-showcase-visual {
  border-left: 0;
  border-right: 1px solid var(--bayan-line);
}

.bs-panel {
  --st-app: #f3f6fc;
  --st-panel: #ffffff;
  --st-subtle: #f8faff;
  --st-elevated: #e8efff;
  --st-border: #d4dff2;
  --st-border-strong: #97add6;
  --st-text: #0f172a;
  --st-muted: #475569;
  --st-accent: #4f46e5;
  --st-accent-text: #ffffff;

  width: 100%;
  border: 1px solid var(--bayan-line-strong);
  border-radius: 6px;
  background-color: var(--bayan-bg-elevated);
  overflow: hidden;
  line-height: 1.35;
}

.dark .bs-panel {
  --st-app: #090e1c;
  --st-panel: #11182d;
  --st-subtle: #16213d;
  --st-elevated: #202f54;
  --st-border: #2b3f6b;
  --st-border-strong: #456099;
  --st-text: #f8fafc;
  --st-muted: #9eb2d4;
  --st-accent: #38bdf8;
  --st-accent-text: #0f172a;
}

.bs-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
  padding: 0.65rem 0.9rem;
  border-bottom: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
}

.bs-panel-head.is-wrap {
  flex-wrap: wrap;
}

.bs-panel-status {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.78rem;
  line-height: 1;
  color: var(--bayan-ink);
}

.bs-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background-color: var(--bayan-ok);
  box-shadow: 0 0 0 3px var(--bayan-ok-soft);
  flex-shrink: 0;
}

.bs-mono-dim {
  font-family: var(--vp-font-family-mono);
  font-size: 0.7rem;
  line-height: 1;
  color: var(--bayan-ink-faint);
}

.bs-proto-pills,
.bs-chip-row,
.bs-date-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.bs-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  line-height: 1;
  padding: 0 0.48rem;
  border-radius: 4px;
  border: 1px solid var(--bayan-line-strong);
  background-color: var(--bayan-bg-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
  font-weight: 500;
  color: var(--bayan-ink-muted);
  white-space: nowrap;
}

.bs-pill.is-accent {
  border-color: var(--bayan-accent);
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
}

.bs-agg-chip {
  display: inline-flex;
  align-items: center;
  height: 20px;
  line-height: 1;
  padding: 0 0.48rem;
  border-radius: 4px;
  background-color: var(--bayan-ok-soft);
  color: var(--bayan-ok);
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
  font-weight: 500;
  white-space: nowrap;
}

.bs-panel-block {
  padding: 0.75rem 0.9rem;
  border-bottom: 1px solid var(--bayan-line);
}

.bs-panel-block.is-last {
  border-bottom: 0;
}

.bs-block-label {
  font-family: var(--vp-font-family-mono);
  font-size: 0.62rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  line-height: 1;
  color: var(--bayan-ink-faint);
  margin-bottom: 0.55rem;
}

.bs-block-label.is-inline {
  margin-bottom: 0;
}

/* API Dev Server Panel */
.bs-api-rows {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.bs-api-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.42rem 0.65rem;
  border: 1px solid var(--bayan-line);
  border-radius: 4px;
  background-color: var(--bayan-bg);
}

.bs-api-row.is-off {
  opacity: 0.6;
}

.bs-api-tbl {
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--bayan-ink);
}

.bs-mode-btn,
.bs-mode-tag {
  display: inline-flex;
  align-items: center;
  height: 22px;
  line-height: 1;
  padding: 0 0.52rem;
  border-radius: 4px;
  border: 1px solid var(--bayan-line-strong);
  background-color: var(--bayan-bg-elevated);
  font-family: var(--vp-font-family-mono);
  font-size: 0.64rem;
  font-weight: 500;
  color: var(--bayan-ink-muted);
}

.bs-mode-btn {
  cursor: pointer;
}

.bs-mode-btn:focus-visible,
.bs-group-trigger:focus-visible,
.bs-saved-item:focus-visible {
  outline: 2px solid var(--bayan-accent);
  outline-offset: -2px;
}

.bs-mode-btn.is-rw {
  border-color: var(--bayan-accent);
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
}

.bs-mode-tag.is-off {
  background-color: transparent;
}

.bs-log-list {
  display: flex;
  flex-direction: column;
  gap: 0.32rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
}

.bs-log-row {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 0.55rem;
  padding: 0.25rem 0.45rem;
  border-radius: 3px;
  background-color: var(--bayan-bg);
}

.bs-method {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 16px;
  line-height: 1;
  border-radius: 3px;
  font-size: 0.58rem;
  font-weight: 600;
}

.bs-method.is-get {
  background-color: var(--bayan-accent-soft);
  color: var(--bayan-accent);
}

.bs-method.is-post {
  background-color: var(--bayan-ok-soft);
  color: var(--bayan-ok);
}

.bs-log-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--bayan-ink);
}

.bs-log-status {
  color: var(--bayan-ok);
  font-weight: 500;
}

.bs-log-ms {
  color: var(--bayan-ink-faint);
}

/* Grouping Panel */
.bs-group-list {
  display: flex;
  flex-direction: column;
}

.bs-group-item {
  border-bottom: 1px solid var(--bayan-line);
}

.bs-group-item:last-child {
  border-bottom: 0;
}

.bs-group-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 0.9rem;
  border: 0;
  background: transparent;
  color: var(--bayan-ink);
  font-size: 0.76rem;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease;
}

.bs-group-trigger:hover {
  background-color: var(--bayan-bg);
}

.bs-group-item.is-open .bs-group-trigger {
  background-color: var(--bayan-accent-soft);
}

.bs-group-left {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.bs-group-date {
  font-family: var(--vp-font-family-mono);
  font-weight: 500;
}

.bs-group-metrics {
  display: inline-flex;
  align-items: center;
  gap: 0.75rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
  color: var(--bayan-ink-muted);
}

.bs-group-metrics strong {
  color: var(--bayan-ink);
}

.bs-group-body {
  padding: 0.45rem 0.9rem 0.7rem 1.75rem;
  border-top: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
}

.bs-group-sample-row {
  display: grid;
  grid-template-columns: 58px minmax(0, 1fr) auto;
  gap: 0.5rem;
  padding: 0.28rem 0;
  font-family: var(--vp-font-family-mono);
  font-size: 0.69rem;
  border-bottom: 1px solid var(--bayan-line);
}

.bs-sample-email {
  color: var(--bayan-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bs-sample-total {
  color: var(--bayan-ink);
  font-weight: 500;
}

.bs-group-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.5rem;
  font-size: 0.66rem;
  color: var(--bayan-ink-faint);
}

.bs-drill-link {
  font-family: var(--vp-font-family-mono);
  color: var(--bayan-accent);
  white-space: nowrap;
}

/* FK Filter Panel */
.bs-fk-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.55rem 0.9rem;
  border-bottom: 1px solid var(--bayan-line);
  background-color: var(--bayan-accent-soft);
}

.bs-fk-target {
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  font-weight: 500;
  color: var(--bayan-accent);
}

.bs-fk-options {
  padding: 0.55rem 0.6rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.bs-fk-option {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.42rem 0.55rem;
  border-radius: 4px;
  font-size: 0.75rem;
  color: var(--bayan-ink-muted);
}

.bs-fk-option.is-checked {
  background-color: var(--bayan-bg);
  color: var(--bayan-ink);
}

.bs-fk-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  line-height: 1;
  border-radius: 3px;
  border: 1px solid var(--bayan-line-strong);
  font-size: 0.62rem;
  font-weight: 700;
  flex-shrink: 0;
}

.bs-fk-option.is-checked .bs-fk-check {
  border-color: var(--bayan-accent);
  background-color: var(--bayan-accent);
  color: #ffffff;
}

.bs-fk-label {
  font-family: var(--vp-font-family-mono);
  font-size: 0.72rem;
  color: var(--bayan-ink);
}

.bs-fk-raw {
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  color: var(--bayan-ink-faint);
}

.bs-fk-count {
  margin-left: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 0.65rem;
  color: var(--bayan-ink-faint);
}

.bs-date-bar,
.bs-saved-foot {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.7rem 0.9rem;
  border-top: 1px solid var(--bayan-line);
  background-color: var(--bayan-bg);
}

/* Saved Filters Panel */
.bs-saved-list {
  display: flex;
  flex-direction: column;
}

.bs-saved-item {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  width: 100%;
  padding: 0.72rem 0.9rem;
  border: 0;
  border-bottom: 1px solid var(--bayan-line);
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.bs-saved-item:last-child {
  border-bottom: 0;
}

.bs-saved-item:hover {
  background-color: var(--bayan-bg);
}

.bs-saved-item.is-active {
  background-color: var(--bayan-accent-soft);
}

.bs-saved-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.8rem;
  color: var(--bayan-ink);
}

.bs-active-dot {
  display: inline-flex;
  align-items: center;
  height: 16px;
  line-height: 1;
  padding: 0 0.4rem;
  border-radius: 3px;
  background-color: var(--bayan-accent);
  color: #ffffff;
  font-family: var(--vp-font-family-mono);
  font-size: 0.58rem;
  font-weight: 600;
}

.bs-saved-meta {
  font-family: var(--vp-font-family-mono);
  font-size: 0.67rem;
  color: var(--bayan-ink-muted);
}

/* RESPONSIVE */
@media (max-width: 960px) {
  .bayan-showcase,
  .bayan-showcase.is-reverse {
    grid-template-columns: 1fr;
  }

  .bayan-showcase-visual,
  .bayan-showcase.is-reverse .bayan-showcase-visual {
    border-left: 0;
    border-right: 0;
    border-top: 1px solid var(--bayan-line);
    padding: 1.75rem 1.25rem;
  }

  .bayan-showcase.is-reverse .bayan-showcase-copy {
    order: -1;
  }

  .bayan-showcase-copy {
    padding: 2.25rem 1.25rem;
  }

  .bs-search-btn {
    width: 190px;
  }

  .bs-conn-db {
    display: none;
  }

  .bs-body {
    grid-template-columns: 1fr;
  }

  .bs-sidebar {
    display: none;
  }

  .bs-inspector {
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
  .bs-topbar {
    grid-template-columns: 1fr auto;
  }

  .bs-top-center {
    display: none;
  }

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
