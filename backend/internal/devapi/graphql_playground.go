package devapi

// graphqlPlaygroundHTML is a zero-dependency, offline Postman-like GraphQL Playground served at GET /graphql.
const graphqlPlaygroundHTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bayan Dev GraphQL Playground</title>
  <style>
    :root {
      --bg: #f8fafc;
      --panel: #ffffff;
      --elev: #f1f5f9;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #c026d3;
      --accent-fg: #ffffff;
      --accent-tint: rgba(192,38,211,0.10);
      --accent-border: rgba(192,38,211,0.30);
      --folder-open: #f8fafc;
      --q-bg: #e0f2fe;
      --q-fg: #0369a1;
      --m-bg: #fef3c7;
      --m-fg: #b45309;
      --ok: #15803d;
      --err: #dc2626;
      --j-key: #0369a1;
      --j-str: #15803d;
      --j-num: #b45309;
      --j-bool: #7e22ce;
      --j-null: #64748b;
      --j-punc: #64748b;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    :root[data-theme="dark"] {
      --bg: #0b1120;
      --panel: #111827;
      --elev: #1e293b;
      --border: #283548;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #e879f9;
      --accent-fg: #2e1065;
      --accent-tint: rgba(232,121,249,0.16);
      --accent-border: rgba(232,121,249,0.35);
      --folder-open: rgba(15,23,42,0.55);
      --q-bg: #38bdf8;
      --q-fg: #020617;
      --m-bg: #f59e0b;
      --m-fg: #020617;
      --ok: #22c55e;
      --err: #ef4444;
      --j-key: #7dd3fc;
      --j-str: #86efac;
      --j-num: #fdba74;
      --j-bool: #d8b4fe;
      --j-null: #94a3b8;
      --j-punc: #94a3b8;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--sans); background: var(--bg); color: var(--text); font-size: 12.5px; height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
    header { height: 46px; flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 12px; border-bottom: 1px solid var(--border); background: var(--panel); }
    .h-left, .h-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .proto-pill { font-family: var(--mono); font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; background: var(--accent-tint); color: var(--accent); border: 1px solid var(--accent-border); letter-spacing: .04em; }
    header h1 { margin: 0; font-size: 13.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .status-pill { font-size: 11px; color: var(--muted); background: var(--bg); border: 1px solid var(--border); padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
    .key-input { background: var(--bg); border: 1px solid var(--border); color: var(--text); padding: 5px 8px; border-radius: 5px; font-family: var(--mono); font-size: 11.5px; width: 150px; }
    .btn { background: var(--elev); border: 1px solid var(--border); color: var(--text); padding: 5px 9px; border-radius: 5px; font-size: 11.5px; cursor: pointer; text-decoration: none; font-family: var(--sans); white-space: nowrap; display: inline-flex; align-items: center; gap: 5px; }
    .btn:hover { border-color: var(--accent); }
    .btn.active { border-color: var(--accent); color: var(--accent); background: var(--accent-tint); }
    .btn:focus-visible, input:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -1px; }
    .btn-primary { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); font-weight: 600; padding: 6px 14px; }
    .btn-primary:hover { filter: brightness(1.08); }
    .btn-sm { padding: 3px 7px; font-size: 11px; }
    .btn-icon { padding: 5px 7px; font-family: var(--mono); font-size: 12px; }
    .count-badge { font-family: var(--mono); font-size: 10px; padding: 1px 5px; border-radius: 999px; background: var(--bg); color: var(--muted); }

    .shell { flex: 1; display: flex; min-height: 0; overflow: hidden; }
    aside.left-pane { width: 240px; flex-shrink: 0; border-right: 1px solid var(--border); background: var(--panel); display: flex; flex-direction: column; min-height: 0; }
    .shell.sidebar-hidden aside.left-pane { display: none; }
    aside.right-pane { width: 270px; flex-shrink: 0; border-left: 1px solid var(--border); background: var(--panel); display: none; flex-direction: column; min-height: 0; }
    .shell.schema-open aside.right-pane { display: flex; }

    .pane-top { padding: 8px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 6px; }
    .pane-top-title { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); flex: 1; }
    .search-input { width: 100%; background: var(--bg); border: 1px solid var(--border); color: var(--text); padding: 5px 8px; border-radius: 5px; font-size: 11.5px; }
    .pane-scroll { flex: 1; overflow-y: auto; padding: 6px; }

    details.folder, details.field-group { margin-bottom: 4px; border: 1px solid transparent; border-radius: 6px; }
    details.folder[open], details.field-group[open] { background: var(--folder-open); border-color: var(--border); }
    details.folder > summary, details.field-group > summary { list-style: none; cursor: pointer; display: flex; align-items: center; gap: 6px; padding: 5px 7px; border-radius: 5px; font-family: var(--mono); font-size: 11.5px; color: var(--text); user-select: none; }
    details.folder > summary::-webkit-details-marker, details.field-group > summary::-webkit-details-marker { display: none; }
    details.folder > summary:hover, details.field-group > summary:hover { background: var(--elev); }
    .chev { display: inline-block; font-size: 9px; color: var(--muted); transition: transform .12s ease; width: 10px; text-align: center; }
    details[open] > summary .chev { transform: rotate(90deg); }
    .folder-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .folder-body { padding: 2px 4px 4px; }

    .op-btn { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; background: transparent; border: 1px solid transparent; color: var(--text); padding: 4px 6px; border-radius: 4px; cursor: pointer; font-family: var(--mono); font-size: 11px; margin-bottom: 1px; }
    .op-btn:hover { background: var(--elev); }
    .op-btn.active { background: var(--elev); border-color: var(--accent-border); color: var(--accent); }
    .op-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
    .badge { display: inline-block; min-width: 24px; text-align: center; padding: 1px 4px; border-radius: 3px; font-family: var(--mono); font-size: 9px; font-weight: 700; text-transform: uppercase; flex-shrink: 0; }
    .b-q { background: var(--q-bg); color: var(--q-fg); }
    .b-m { background: var(--m-bg); color: var(--m-fg); }

    main.workbench { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
    .request-bar { display: flex; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--border); background: var(--panel); align-items: center; flex-shrink: 0; }
    .post-badge { background: var(--accent-tint); color: var(--accent); border: 1px solid var(--accent-border); border-radius: 5px; padding: 5px 8px; font-family: var(--mono); font-size: 11px; font-weight: 700; }
    .endpoint-display { font-family: var(--mono); font-size: 12px; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 5px; padding: 6px 10px; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .op-name-input { width: 190px; background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 5px; padding: 6px 9px; font-family: var(--mono); font-size: 11.5px; }

    .split-wrap { flex: 1; display: flex; flex-direction: column; min-height: 0; }
    #req-section { flex: 0 0 46%; min-height: 110px; display: flex; flex-direction: column; min-width: 0; }
    #v-splitter { height: 6px; flex-shrink: 0; background: var(--panel); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); cursor: row-resize; display: flex; align-items: center; justify-content: center; }
    #v-splitter::after { content: ""; width: 34px; height: 2px; border-radius: 2px; background: var(--border); }
    #v-splitter:hover::after { background: var(--accent); }
    #res-section { flex: 1; min-height: 110px; display: flex; flex-direction: column; min-width: 0; }

    .tabs { display: flex; align-items: center; gap: 2px; padding: 0 10px; border-bottom: 1px solid var(--border); background: var(--panel); flex-shrink: 0; height: 34px; }
    .tab-btn { background: transparent; border: none; border-bottom: 2px solid transparent; color: var(--muted); padding: 0 10px; height: 100%; font-size: 11px; font-weight: 600; cursor: pointer; text-transform: uppercase; letter-spacing: .04em; }
    .tab-btn:hover { color: var(--text); }
    .tab-btn.active { color: var(--accent); border-bottom-color: var(--accent); }
    .tabs-right { margin-left: auto; display: flex; align-items: center; gap: 8px; }

    .tab-panel { display: none; flex: 1; flex-direction: column; min-height: 0; overflow: auto; padding: 10px; }
    .tab-panel.active { display: flex; }
    .tab-panel.flush { padding: 0; }

    .sec-label { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 10px 0 5px; display: flex; align-items: center; justify-content: space-between; }
    .sec-label:first-child { margin-top: 0; }
    .kv-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; margin-bottom: 5px; align-items: center; }
    .kv-row input { background: var(--panel); border: 1px solid var(--border); color: var(--text); border-radius: 4px; padding: 5px 7px; font-family: var(--mono); font-size: 11.5px; min-width: 0; width: 100%; }

    textarea { flex: 1; width: 100%; background: var(--bg); color: var(--text); border: none; padding: 10px 12px; font-family: var(--mono); font-size: 12px; line-height: 1.5; resize: none; outline: none; min-height: 80px; }
    pre { flex: 1; margin: 0; padding: 10px 12px; overflow: auto; font-family: var(--mono); font-size: 12px; line-height: 1.5; background: var(--bg); }

    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--border); font-family: var(--mono); vertical-align: top; }
    th { color: var(--muted); font-size: 10px; font-family: var(--sans); text-transform: uppercase; letter-spacing: .04em; }

    .field-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; background: transparent; border: none; color: var(--text); padding: 4px 6px; border-radius: 4px; cursor: pointer; font-family: var(--mono); font-size: 11px; text-align: left; }
    .field-row:hover { background: var(--elev); }
    .field-type { color: var(--muted); font-size: 10.5px; white-space: nowrap; }
    .group-sub { font-size: 9.5px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
    .j-key { color: var(--j-key); font-weight: 600; }
    .j-str { color: var(--j-str); }
    .j-num { color: var(--j-num); }
    .j-bool { color: var(--j-bool); font-weight: 600; }
    .j-null { color: var(--j-null); font-style: italic; }
    .j-punc { color: var(--j-punc); }

    .status-ok { color: var(--ok); font-family: var(--mono); font-size: 11px; font-weight: 600; }
    .status-err { color: var(--err); font-family: var(--mono); font-size: 11px; font-weight: 600; }
    .status-meta { color: var(--muted); font-family: var(--mono); font-size: 11px; }
    .hint { color: var(--muted); font-size: 11px; padding: 4px 2px; }
    .hist-sep { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border); }

    @media (max-width: 900px) {
      body { height: auto; min-height: 100vh; overflow: auto; }
      .shell { flex-direction: column; overflow: visible; }
      aside.left-pane, aside.right-pane { width: 100%; max-height: 240px; border-right: none; border-left: none; border-bottom: 1px solid var(--border); }
      .op-name-input { width: 120px; }
      #req-section { flex: 0 0 240px; }
      #res-section { min-height: 240px; }
      #v-splitter { display: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="h-left">
      <button id="toggle-sidebar" class="btn btn-icon" type="button" title="Toggle operations sidebar" aria-label="Toggle sidebar" aria-expanded="true">&#9776;</button>
      <span class="proto-pill">GraphQL</span>
      <h1>Bayan Dev GraphQL Playground</h1>
      <span class="status-pill" id="schema-status">Loading...</span>
    </div>
    <div class="h-right">
      <input id="api-key" class="key-input" type="password" placeholder="API Key (optional)" autocomplete="off" />
      <button id="load-schema" class="btn" type="button">Reload</button>
      <a class="btn" href="./graphql/schema.sdl" target="_blank" rel="noopener">schema.sdl</a>
      <button id="copy-curl" class="btn" type="button">Copy curl</button>
      <button id="toggle-theme" class="btn" type="button" aria-label="Toggle color theme">Dark</button>
      <button id="toggle-schema" class="btn" type="button" aria-expanded="false">Fields <span id="fields-count" class="count-badge">0</span></button>
    </div>
  </header>

  <div class="shell" id="shell">
    <aside class="left-pane" aria-label="GraphQL Operations">
      <div class="pane-top">
        <input id="explorer-filter" class="search-input" type="search" placeholder="Filter tables or operations..." aria-label="Filter operations" />
      </div>
      <div class="pane-scroll" id="explorer">
        <div class="hint">Introspecting schema...</div>
      </div>
    </aside>

    <main class="workbench">
      <div class="request-bar">
        <span class="post-badge">POST</span>
        <div class="endpoint-display" id="endpoint-display">./graphql</div>
        <input id="op-name-input" class="op-name-input" type="text" placeholder="Operation name (optional)" aria-label="Operation name" />
        <button id="run-btn" class="btn btn-primary" type="button">Send</button>
      </div>

      <div class="split-wrap" id="split-wrap">
        <section id="req-section">
          <div class="tabs" role="tablist">
            <button class="tab-btn active" type="button" role="tab" aria-selected="true" data-req-tab="query">Query</button>
            <button class="tab-btn" type="button" role="tab" aria-selected="false" data-req-tab="variables">Variables</button>
            <button class="tab-btn" type="button" role="tab" aria-selected="false" data-req-tab="headers">Headers</button>
          </div>

          <div id="tab-query" class="tab-panel flush active">
            <textarea id="query-input" spellcheck="false" aria-label="GraphQL query" placeholder="query { ... }"></textarea>
          </div>

          <div id="tab-variables" class="tab-panel flush">
            <textarea id="vars-input" spellcheck="false" aria-label="GraphQL variables">{}</textarea>
          </div>

          <div id="tab-headers" class="tab-panel">
            <div class="sec-label"><span>Automatic</span></div>
            <div id="auto-headers" class="hint"></div>
            <div class="sec-label">
              <span>Custom Headers</span>
              <button id="add-header-btn" class="btn btn-sm" type="button">+ Add header</button>
            </div>
            <div id="custom-headers"></div>
          </div>
        </section>

        <div id="v-splitter" role="separator" aria-orientation="horizontal" aria-label="Resize request and response panes"></div>

        <section id="res-section">
          <div class="tabs" role="tablist">
            <button class="tab-btn active" type="button" role="tab" aria-selected="true" data-res-tab="body">Body</button>
            <button class="tab-btn" type="button" role="tab" aria-selected="false" data-res-tab="headers">Headers</button>
            <div class="tabs-right">
              <span id="resp-status"></span>
              <span id="resp-meta" class="status-meta"></span>
              <button id="copy-resp-btn" class="btn btn-sm" type="button">Copy</button>
            </div>
          </div>
          <div id="res-tab-body" class="tab-panel flush active">
            <pre id="response-out">Select an operation or write a query and press Send (Ctrl/Cmd+Enter).</pre>
          </div>
          <div id="res-tab-headers" class="tab-panel">
            <div id="resp-headers-out"><div class="hint">Run a query to inspect response headers.</div></div>
          </div>
        </section>
      </div>
    </main>

    <aside class="right-pane" id="schema-pane" aria-label="Schema Fields">
      <div class="pane-top">
        <span class="pane-top-title">Schema Fields</span>
        <button id="close-schema" class="btn btn-sm" type="button" aria-label="Close fields pane">&times;</button>
      </div>
      <div class="pane-top">
        <input id="schema-filter" class="search-input" type="search" placeholder="Filter types or fields..." aria-label="Filter schema fields" />
      </div>
      <div class="pane-scroll" id="schema-list">
        <div class="hint">Load schema to inspect types and fields.</div>
      </div>
    </aside>
  </div>

  <script>
    (function () {
      const MAX_HISTORY = 10;

      const elShell = document.getElementById('shell');
      const elToggleSidebar = document.getElementById('toggle-sidebar');
      const elToggleTheme = document.getElementById('toggle-theme');
      const elToggleSchema = document.getElementById('toggle-schema');
      const elCloseSchema = document.getElementById('close-schema');
      const elFieldsCount = document.getElementById('fields-count');
      const elExplorer = document.getElementById('explorer');
      const elExplorerFilter = document.getElementById('explorer-filter');
      const elStatus = document.getElementById('schema-status');
      const elKey = document.getElementById('api-key');
      const elLoad = document.getElementById('load-schema');
      const elEndpointDisplay = document.getElementById('endpoint-display');
      const elOpName = document.getElementById('op-name-input');
      const elQuery = document.getElementById('query-input');
      const elVars = document.getElementById('vars-input');
      const elAutoHeaders = document.getElementById('auto-headers');
      const elCustomHeaders = document.getElementById('custom-headers');
      const elAddHeader = document.getElementById('add-header-btn');
      const elRun = document.getElementById('run-btn');
      const elCopyCurl = document.getElementById('copy-curl');
      const elResp = document.getElementById('response-out');
      const elRespStatus = document.getElementById('resp-status');
      const elRespMeta = document.getElementById('resp-meta');
      const elRespHeadersOut = document.getElementById('resp-headers-out');
      const elCopyResp = document.getElementById('copy-resp-btn');
      const elSchemaFilter = document.getElementById('schema-filter');
      const elSchemaList = document.getElementById('schema-list');
      const elSplitWrap = document.getElementById('split-wrap');
      const elReqSection = document.getElementById('req-section');
      const elSplitter = document.getElementById('v-splitter');

      let typeMap = new Map();
      let ops = [];
      let activeOpKey = '';
      let activeTypeName = '';
      let openFolders = new Set();
      let customHeaders = [];
      let history = [];
      let rawResponseText = '';

      elEndpointDisplay.textContent = new URL('./graphql', window.location.href).pathname;

      function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      }

      const JSON_MAX_HIGHLIGHT = 524288;
      const JSON_TOKEN_RE = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false)\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\]:,]/g;

      function highlightJSON(pretty) {
        let out = '';
        let last = 0;
        JSON_TOKEN_RE.lastIndex = 0;
        let m;
        while ((m = JSON_TOKEN_RE.exec(pretty)) !== null) {
          if (m.index > last) out += esc(pretty.slice(last, m.index));
          if (m[1] !== undefined) {
            if (m[2] !== undefined) {
              out += '<span class="j-key">' + esc(m[1]) + '</span>' + esc(m[2]);
            } else {
              out += '<span class="j-str">' + esc(m[1]) + '</span>';
            }
          } else if (m[3] !== undefined) {
            out += '<span class="j-bool">' + esc(m[3]) + '</span>';
          } else if (m[0] === 'null') {
            out += '<span class="j-null">null</span>';
          } else if (/^[\{\}\[\]:,]$/.test(m[0])) {
            out += '<span class="j-punc">' + esc(m[0]) + '</span>';
          } else {
            out += '<span class="j-num">' + esc(m[0]) + '</span>';
          }
          last = m.index + m[0].length;
        }
        if (last < pretty.length) out += esc(pretty.slice(last));
        return out;
      }

      function renderResponseBody(el, text) {
        try {
          const pretty = JSON.stringify(JSON.parse(text), null, 2);
          if (pretty.length <= JSON_MAX_HIGHLIGHT) {
            el.innerHTML = highlightJSON(pretty);
          } else {
            el.textContent = pretty;
          }
        } catch (_) {
          el.textContent = text;
        }
      }

      const THEME_KEY = 'bayan-playground-theme';
      function applyTheme(theme) {
        const isDark = theme === 'dark';
        if (isDark) {
          document.documentElement.setAttribute('data-theme', 'dark');
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
        elToggleTheme.textContent = isDark ? 'Light' : 'Dark';
        try { localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light'); } catch (_) {}
      }
      try {
        applyTheme(localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light');
      } catch (_) {
        applyTheme('light');
      }

      function shQuote(s) {
        return "'" + String(s).replace(/'/g, "'\\''") + "'";
      }

      function formatBytes(n) {
        if (n < 1024) return n + ' B';
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
        return (n / (1024 * 1024)).toFixed(2) + ' MB';
      }

      function headers() {
        const h = { 'Content-Type': 'application/json' };
        const k = elKey.value.trim();
        if (k) h['Authorization'] = 'Bearer ' + k;
        for (const row of customHeaders) {
          const name = row.name.trim();
          if (name) h[name] = row.value;
        }
        return h;
      }

      function renderAutoHeaders() {
        const items = ['Content-Type: application/json'];
        if (elKey.value.trim()) items.push('Authorization: Bearer ***');
        elAutoHeaders.textContent = items.join(' · ');
      }

      function renderCustomHeaders() {
        elCustomHeaders.innerHTML = '';
        if (!customHeaders.length) {
          elCustomHeaders.innerHTML = '<div class="hint">No custom headers.</div>';
          return;
        }
        customHeaders.forEach((row, idx) => {
          const div = document.createElement('div');
          div.className = 'kv-row';
          div.innerHTML =
            '<input type="text" placeholder="Header" value="' + esc(row.name) + '" />' +
            '<input type="text" placeholder="Value" value="' + esc(row.value) + '" />' +
            '<button class="btn btn-sm" type="button" aria-label="Remove header">&times;</button>';
          const [nEl, vEl] = div.querySelectorAll('input');
          nEl.oninput = () => { row.name = nEl.value; };
          vEl.oninput = () => { row.value = vEl.value; };
          div.querySelector('button').onclick = () => { customHeaders.splice(idx, 1); renderCustomHeaders(); };
          elCustomHeaders.appendChild(div);
        });
      }

      function unwrapType(t) {
        let cur = t;
        while (cur && !cur.name && cur.ofType) cur = cur.ofType;
        return cur ? cur.name : '';
      }

      function formatType(t) {
        if (!t) return '';
        if (t.kind === 'NON_NULL') return formatType(t.ofType) + '!';
        if (t.kind === 'LIST') return '[' + formatType(t.ofType) + ']';
        return t.name || '';
      }

      function resolveGroupName(opKind, field, entityNames) {
        const target = unwrapType(field.type);
        if (entityNames.has(target)) return target;
        const lower = field.name.toLowerCase();
        const lowerNoUnder = lower.replace(/_/g, '');
        for (const name of entityNames) {
          const nl = name.toLowerCase().replace(/_/g, '');
          if (opKind === 'query' && lowerNoUnder.endsWith('count')) {
            const stem = lowerNoUnder.slice(0, -5);
            if (stem === nl || stem + 's' === nl || stem === nl + 's') return name;
          }
          if (opKind === 'mutation' && (lowerNoUnder === 'delete' + nl || lowerNoUnder === 'insert' + nl || lowerNoUnder === 'update' + nl)) {
            return name;
          }
        }
        return 'Other';
      }

      function starterQuery(opKind, field) {
        const targetName = unwrapType(field.type);
        const target = typeMap.get(targetName);
        const scalarCols = [];
        if (target && target.fields) {
          for (const f of target.fields) {
            if (!f || !f.name) continue;
            const ft = typeMap.get(unwrapType(f.type));
            if (ft && (ft.kind === 'SCALAR' || ft.kind === 'ENUM')) {
              scalarCols.push(f.name);
            }
          }
        }
        const args = (field.args || []).filter((a) => a && a.name);
        const skipArgs = new Set(['limit', 'page', 'where', 'orderBy', 'input']);
        const argParts = [];
        if (opKind === 'query' && args.some((a) => a.name === 'limit')) {
          argParts.push('limit: 10');
        }
        for (const a of args) {
          if (!skipArgs.has(a.name)) {
            argParts.push(a.name + ': "1"');
          }
        }
        if (args.some((a) => a.name === 'input')) {
          argParts.push('input: {}');
        }
        const argStr = argParts.length ? '(' + argParts.join(', ') + ')' : '';
        if (opKind === 'mutation' && field.name.startsWith('delete')) {
          return 'mutation {\n  ' + field.name + argStr + ' {\n    deleted\n    rowsAffected\n  }\n}\n';
        }
        const sel = scalarCols.length ? ' {\n    ' + scalarCols.slice(0, 8).join('\n    ') + '\n  }' : '';
        return (opKind === 'mutation' ? 'mutation' : 'query') + ' {\n  ' + field.name + argStr + sel + '\n}\n';
      }

      function entityTypes() {
        return Array.from(typeMap.values())
          .filter((t) => t && t.name && t.kind === 'OBJECT' && !t.name.startsWith('__') && t.name !== 'Query' && t.name !== 'Mutation' && t.name !== 'DeleteResult')
          .sort((a, b) => a.name.localeCompare(b.name));
      }

      function inputTypes() {
        return Array.from(typeMap.values())
          .filter((t) => t && t.name && t.kind === 'INPUT_OBJECT' && !t.name.startsWith('__') && t.name !== 'ColumnFilterInput')
          .sort((a, b) => a.name.localeCompare(b.name));
      }

      function updateFieldsCount() {
        const active = typeMap.get(activeTypeName);
        if (active && active.fields) {
          elFieldsCount.textContent = String(active.fields.length);
          return;
        }
        elFieldsCount.textContent = String(entityTypes().length);
      }

      function renderSchemaPane(expandActive) {
        const q = elSchemaFilter.value.trim().toLowerCase();
        const entities = entityTypes();
        const inputs = inputTypes();
        let html = '';

        const renderGroup = (t, isInput) => {
          if (!t || !t.name) return '';
          const allFields = (isInput ? (t.inputFields || []) : (t.fields || [])).filter((f) => f && f.name);
          const matched = q
            ? allFields.filter((f) => t.name.toLowerCase().includes(q) || f.name.toLowerCase().includes(q))
            : allFields;
          if (q && !matched.length) return '';
          const shouldOpen = Boolean(q) || (!isInput && expandActive && t.name === activeTypeName);
          let out = '<details class="field-group"' + (shouldOpen ? ' open' : '') + '>' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">' + esc(t.name) + '</span>' +
            (isInput ? '<span class="group-sub">in</span>' : '') +
            '<span class="count-badge">' + allFields.length + '</span></summary>' +
            '<div class="folder-body">';
          for (const f of matched) {
            out += '<button class="field-row" type="button" data-copy-field="' + esc(f.name) + '" title="Click to copy field name">' +
              '<span>' + esc(f.name) + '</span>' +
              '<span class="field-type">' + esc(formatType(f.type)) + '</span></button>';
          }
          return out + '</div></details>';
        };

        for (const t of entities) html += renderGroup(t, false);
        if (inputs.length) {
          let inHtml = '';
          for (const t of inputs) inHtml += renderGroup(t, true);
          if (inHtml) html += '<div class="hist-sep"><div class="hint" style="text-transform:uppercase;font-size:10px;letter-spacing:.05em;">Input Types</div>' + inHtml + '</div>';
        }
        elSchemaList.innerHTML = html || '<div class="hint">No matching types or fields.</div>';
        elSchemaList.querySelectorAll('button[data-copy-field]').forEach((btn) => {
          btn.onclick = async () => {
            const name = btn.getAttribute('data-copy-field');
            try { await navigator.clipboard.writeText(name); } catch (_) {}
            const tEl = btn.querySelector('.field-type');
            if (tEl) {
              const prev = tEl.textContent;
              tEl.textContent = 'copied';
              setTimeout(() => { tEl.textContent = prev; }, 900);
            }
          };
        });
      }

      function setSchemaOpen(open) {
        elShell.classList.toggle('schema-open', open);
        elToggleSchema.classList.toggle('active', open);
        elToggleSchema.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) renderSchemaPane(true);
      }

      function selectReqTab(name) {
        document.querySelectorAll('[data-req-tab]').forEach((b) => {
          const isAct = b.getAttribute('data-req-tab') === name;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        document.getElementById('tab-query').classList.toggle('active', name === 'query');
        document.getElementById('tab-variables').classList.toggle('active', name === 'variables');
        document.getElementById('tab-headers').classList.toggle('active', name === 'headers');
      }

      function selectResTab(name) {
        document.querySelectorAll('[data-res-tab]').forEach((b) => {
          const isAct = b.getAttribute('data-res-tab') === name;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        document.getElementById('res-tab-body').classList.toggle('active', name === 'body');
        document.getElementById('res-tab-headers').classList.toggle('active', name === 'headers');
      }

      function renderExplorer() {
        const q = elExplorerFilter.value.trim().toLowerCase();
        const groups = new Map();
        for (const op of ops) {
          if (q && !op.group.toLowerCase().includes(q) && !op.field.name.toLowerCase().includes(q) && !op.kind.includes(q)) {
            continue;
          }
          if (!groups.has(op.group)) groups.set(op.group, []);
          groups.get(op.group).push(op);
        }
        const names = Array.from(groups.keys()).sort((a, b) => {
          if (a === 'Other') return 1;
          if (b === 'Other') return -1;
          return a.localeCompare(b);
        });

        let html = '';
        for (const g of names) {
          const list = groups.get(g);
          const isOpen = Boolean(q) || openFolders.has(g);
          html += '<details class="folder"' + (isOpen ? ' open' : '') + ' data-folder="' + esc(g) + '">' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">' + esc(g) + '</span><span class="count-badge">' + list.length + '</span></summary>' +
            '<div class="folder-body">';
          for (const op of list) {
            const key = op.kind + ':' + op.field.name;
            const badge = op.kind === 'mutation' ? '<span class="badge b-m">M</span>' : '<span class="badge b-q">Q</span>';
            html += '<button class="op-btn' + (activeOpKey === key ? ' active' : '') + '" type="button" data-op-key="' + esc(key) + '">' +
              badge + '<span class="op-name">' + esc(op.field.name) + '</span></button>';
          }
          html += '</div></details>';
        }
        if (!names.length && ops.length) {
          html += '<div class="hint">No matching operations.</div>';
        }
        if (history.length) {
          const histOpen = openFolders.has('__history__');
          html += '<div class="hist-sep"><details class="folder"' + (histOpen ? ' open' : '') + ' data-folder="__history__">' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">History</span><span class="count-badge">' + history.length + '</span></summary>' +
            '<div class="folder-body">';
          history.forEach((h, i) => {
            const label = h.opName || h.query.replace(/\s+/g, ' ').trim().slice(0, 28);
            const badge = h.query.trimStart().startsWith('mutation') ? '<span class="badge b-m">M</span>' : '<span class="badge b-q">Q</span>';
            html += '<button class="op-btn" type="button" data-hist-idx="' + i + '">' + badge + '<span class="op-name">' + esc(label) + '</span></button>';
          });
          html += '</div></details></div>';
        }
        elExplorer.innerHTML = html || '<div class="hint">No operations discovered.</div>';

        elExplorer.querySelectorAll('details[data-folder]').forEach((det) => {
          det.addEventListener('toggle', () => {
            if (elExplorerFilter.value.trim()) return;
            const key = det.getAttribute('data-folder');
            if (det.open) openFolders.add(key);
            else openFolders.delete(key);
          });
        });
        elExplorer.querySelectorAll('button[data-op-key]').forEach((btn) => {
          btn.onclick = () => {
            const key = btn.getAttribute('data-op-key');
            const op = ops.find((o) => (o.kind + ':' + o.field.name) === key);
            if (!op) return;
            activeOpKey = key;
            activeTypeName = op.group !== 'Other' ? op.group : '';
            openFolders.add(op.group);
            elQuery.value = starterQuery(op.kind, op.field);
            elOpName.value = '';
            selectReqTab('query');
            updateFieldsCount();
            renderExplorer();
            if (elShell.classList.contains('schema-open')) renderSchemaPane(true);
          };
        });
        elExplorer.querySelectorAll('button[data-hist-idx]').forEach((btn) => {
          btn.onclick = () => {
            const item = history[Number(btn.getAttribute('data-hist-idx'))];
            if (!item) return;
            elQuery.value = item.query;
            elVars.value = item.variablesRaw || '{}';
            elOpName.value = item.opName || '';
            selectReqTab('query');
          };
        });
      }

      async function loadSchema() {
        elStatus.textContent = 'Introspecting...';
        ops = [];
        openFolders.clear();
        const typeRefFrag = 'type { name kind ofType { name kind ofType { name kind ofType { name kind } } } }';
        const intro = 'query { __schema { queryType { name } mutationType { name } types { kind name fields { name args { name } ' + typeRefFrag + ' } inputFields { name ' + typeRefFrag + ' } } } }';
        try {
          const res = await fetch('./graphql', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify({ query: intro }),
          });
          if (res.status === 401) {
            elStatus.textContent = 'API key required';
            elExplorer.innerHTML = '<div class="hint">Enter API key above and click Reload.</div>';
            return;
          }
          if (!res.ok) {
            elStatus.textContent = 'HTTP ' + res.status;
            elExplorer.innerHTML = '<div class="hint">Could not load schema.</div>';
            return;
          }
          const body = await res.json();
          const schema = body && body.data && body.data.__schema;
          if (!schema) {
            const firstErr = body && Array.isArray(body.errors) && body.errors.length ? body.errors[0].message : '';
            elStatus.textContent = firstErr ? 'Schema error' : 'Schema error';
            elExplorer.innerHTML = '<div class="hint">' + esc(firstErr || 'Could not load schema.') + '</div>';
            return;
          }
          typeMap = new Map();
          for (const t of (schema.types || [])) {
            if (t && t.name) typeMap.set(t.name, t);
          }
          const entities = entityTypes();
          const entityNames = new Set(entities.map((e) => e.name));

          const qt = schema.queryType && schema.queryType.name ? typeMap.get(schema.queryType.name) : null;
          const mt = schema.mutationType && schema.mutationType.name ? typeMap.get(schema.mutationType.name) : null;
          if (qt && qt.fields) {
            for (const f of qt.fields.filter((x) => x && x.name)) ops.push({ kind: 'query', field: f, group: resolveGroupName('query', f, entityNames) });
          }
          if (mt && mt.fields) {
            for (const f of mt.fields.filter((x) => x && x.name)) ops.push({ kind: 'mutation', field: f, group: resolveGroupName('mutation', f, entityNames) });
          }

          if (!elQuery.value.trim() && ops.length) {
            const first = ops.find((o) => o.kind === 'query') || ops[0];
            activeOpKey = first.kind + ':' + first.field.name;
            activeTypeName = first.group !== 'Other' ? first.group : '';
            elQuery.value = starterQuery(first.kind, first.field);
          }
          elStatus.textContent = entities.length + ' types · ' + (mt ? 'Read/Write' : 'Read-Only');
          updateFieldsCount();
          renderExplorer();
          if (elShell.classList.contains('schema-open')) renderSchemaPane(true);
        } catch (err) {
          elStatus.textContent = 'Load error';
          elExplorer.innerHTML = '<div class="hint">' + esc(err.message) + '</div>';
        }
      }

      async function runQuery() {
        const query = elQuery.value;
        const variablesRaw = elVars.value.trim();
        let variables = {};
        if (variablesRaw) {
          try { variables = JSON.parse(variablesRaw); }
          catch (e) {
            elRespStatus.className = 'status-err';
            elRespStatus.textContent = 'Invalid variables JSON';
            elRespMeta.textContent = '';
            elResp.textContent = e.message;
            return;
          }
        }
        const payload = { query, variables };
        const opName = elOpName.value.trim();
        if (opName) payload.operationName = opName;

        elRespStatus.className = 'status-meta';
        elRespStatus.textContent = 'Sending...';
        elRespMeta.textContent = '';
        const t0 = performance.now();
        try {
          const res = await fetch('./graphql', {
            method: 'POST',
            headers: headers(),
            body: JSON.stringify(payload),
          });
          const ms = Math.round(performance.now() - t0);
          const text = await res.text();
          rawResponseText = text;
          const bytes = new Blob([text]).size;
          let hasErr = !res.ok;
          try {
            const parsed = JSON.parse(text);
            if (parsed && parsed.errors && parsed.errors.length) hasErr = true;
          } catch (_) {}
          renderResponseBody(elResp, text);
          elRespStatus.className = hasErr ? 'status-err' : 'status-ok';
          elRespStatus.textContent = res.status + ' ' + res.statusText;
          elRespMeta.textContent = ms + ' ms · ' + formatBytes(bytes);

          let hRows = '';
          res.headers.forEach((v, k) => {
            hRows += '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>';
          });
          elRespHeadersOut.innerHTML = hRows
            ? '<table><thead><tr><th>Header</th><th>Value</th></tr></thead><tbody>' + hRows + '</tbody></table>'
            : '<div class="hint">No headers returned.</div>';

          history = [{ query, variablesRaw: variablesRaw || '{}', opName }, ...history.filter((h) => !(h.query === query && h.variablesRaw === (variablesRaw || '{}') && h.opName === opName))].slice(0, MAX_HISTORY);
          renderExplorer();
        } catch (err) {
          elRespStatus.className = 'status-err';
          elRespStatus.textContent = 'Network error';
          elRespMeta.textContent = '';
          rawResponseText = String(err);
          elResp.textContent = rawResponseText;
        }
      }

      // Vertical drag splitter between Request and Response panes.
      elSplitter.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const rect = elSplitWrap.getBoundingClientRect();
        const onMove = (ev) => {
          const pct = Math.min(80, Math.max(20, ((ev.clientY - rect.top) / rect.height) * 100));
          elReqSection.style.flex = '0 0 ' + pct.toFixed(1) + '%';
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      document.querySelectorAll('[data-req-tab]').forEach((b) => { b.onclick = () => selectReqTab(b.getAttribute('data-req-tab')); });
      document.querySelectorAll('[data-res-tab]').forEach((b) => { b.onclick = () => selectResTab(b.getAttribute('data-res-tab')); });

      elToggleSidebar.onclick = () => {
        const hidden = elShell.classList.toggle('sidebar-hidden');
        elToggleSidebar.setAttribute('aria-expanded', hidden ? 'false' : 'true');
      };
      elToggleTheme.onclick = () => {
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        applyTheme(isDark ? 'light' : 'dark');
      };
      elToggleSchema.onclick = () => setSchemaOpen(!elShell.classList.contains('schema-open'));
      elCloseSchema.onclick = () => setSchemaOpen(false);
      elSchemaFilter.addEventListener('input', () => renderSchemaPane(false));
      elExplorerFilter.addEventListener('input', renderExplorer);
      elLoad.onclick = loadSchema;
      elKey.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSchema(); });
      elKey.addEventListener('input', renderAutoHeaders);
      elAddHeader.onclick = () => { customHeaders.push({ name: '', value: '' }); renderCustomHeaders(); };
      elRun.onclick = runQuery;
      elQuery.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); } });
      elVars.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runQuery(); } });
      elCopyCurl.onclick = async () => {
        const url = new URL('./graphql', window.location.href).href;
        const hdrs = headers();
        const parts = ['curl -sS -X POST', shQuote(url)];
        for (const [k, v] of Object.entries(hdrs)) {
          parts.push('-H', shQuote(k + ': ' + v));
        }
        let vars = {};
        try { const rv = elVars.value.trim(); if (rv) vars = JSON.parse(rv); } catch (_) {}
        const payload = { query: elQuery.value, variables: vars };
        if (elOpName.value.trim()) payload.operationName = elOpName.value.trim();
        parts.push('-d', shQuote(JSON.stringify(payload)));
        try {
          await navigator.clipboard.writeText(parts.join(' '));
          const prev = elCopyCurl.textContent;
          elCopyCurl.textContent = 'Copied!';
          setTimeout(() => { elCopyCurl.textContent = prev; }, 1200);
        } catch (_) {}
      };
      elCopyResp.onclick = async () => {
        try {
          await navigator.clipboard.writeText(rawResponseText || elResp.textContent);
          const prev = elCopyResp.textContent;
          elCopyResp.textContent = 'Copied!';
          setTimeout(() => { elCopyResp.textContent = prev; }, 1200);
        } catch (_) {}
      };

      renderAutoHeaders();
      renderCustomHeaders();
      loadSchema();
    })();
  </script>
</body>
</html>
`
