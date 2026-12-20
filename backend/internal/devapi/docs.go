package devapi

// docsHTML is a zero-dependency, offline Postman-like REST Playground served at GET /docs.
const docsHTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bayan Dev REST Playground</title>
  <style>
    :root {
      --bg: #f8fafc;
      --panel: #ffffff;
      --elev: #f1f5f9;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #0284c7;
      --accent-fg: #ffffff;
      --accent-tint: rgba(2,132,199,0.10);
      --accent-border: rgba(2,132,199,0.30);
      --folder-open: #f8fafc;
      --req: #dc2626;
      --ok: #15803d;
      --err: #dc2626;
      --get-bg: #dcfce7;
      --get-fg: #166534;
      --post-bg: #dbeafe;
      --post-fg: #1d4ed8;
      --patch-bg: #fef3c7;
      --patch-fg: #b45309;
      --put-bg: #ffedd5;
      --put-fg: #c2410c;
      --delete-bg: #fee2e2;
      --delete-fg: #b91c1c;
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
      --accent: #38bdf8;
      --accent-fg: #082f49;
      --accent-tint: rgba(56,189,248,0.14);
      --accent-border: rgba(56,189,248,0.35);
      --folder-open: rgba(15,23,42,0.55);
      --req: #fca5a5;
      --ok: #22c55e;
      --err: #ef4444;
      --get-bg: #22c55e;
      --get-fg: #020617;
      --post-bg: #3b82f6;
      --post-fg: #eff6ff;
      --patch-bg: #f59e0b;
      --patch-fg: #020617;
      --put-bg: #f97316;
      --put-fg: #020617;
      --delete-bg: #ef4444;
      --delete-fg: #fef2f2;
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
    .btn:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -1px; }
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
    .op-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
    .badge { display: inline-block; min-width: 44px; text-align: center; padding: 1px 4px; border-radius: 3px; font-family: var(--mono); font-size: 9px; font-weight: 700; text-transform: uppercase; flex-shrink: 0; }
    .m-get { background: var(--get-bg); color: var(--get-fg); }
    .m-post { background: var(--post-bg); color: var(--post-fg); }
    .m-patch { background: var(--patch-bg); color: var(--patch-fg); }
    .m-put { background: var(--put-bg); color: var(--put-fg); }
    .m-delete { background: var(--delete-bg); color: var(--delete-fg); }

    main.workbench { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--bg); }
    .request-bar { display: flex; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--border); background: var(--panel); align-items: center; flex-shrink: 0; }
    .method-select { background: var(--elev); border: 1px solid var(--border); color: var(--text); border-radius: 5px; padding: 6px 8px; font-family: var(--mono); font-size: 12px; font-weight: 700; cursor: pointer; }
    .url-input { flex: 1; min-width: 0; background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 5px; padding: 6px 10px; font-family: var(--mono); font-size: 12px; }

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
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 6px; }
    .kv-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 5px; margin-bottom: 5px; align-items: center; }
    .filter-row { display: grid; grid-template-columns: 1fr 100px 1fr auto; gap: 5px; align-items: center; }
    .kv-row input, .filter-row input, .filter-row select, label.field input { background: var(--panel); border: 1px solid var(--border); color: var(--text); border-radius: 4px; padding: 5px 7px; font-family: var(--mono); font-size: 11.5px; min-width: 0; width: 100%; }
    label.field { display: flex; flex-direction: column; gap: 3px; font-size: 10.5px; color: var(--muted); }

    .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 10px; border-bottom: 1px solid var(--border); background: var(--bg); flex-shrink: 0; }
    textarea { flex: 1; width: 100%; background: var(--bg); color: var(--text); border: none; padding: 10px 12px; font-family: var(--mono); font-size: 12px; line-height: 1.5; resize: none; outline: none; min-height: 80px; }
    pre { flex: 1; margin: 0; padding: 10px 12px; overflow: auto; font-family: var(--mono); font-size: 12px; line-height: 1.5; background: var(--bg); }

    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--border); font-family: var(--mono); vertical-align: top; }
    th { color: var(--muted); font-size: 10px; font-family: var(--sans); text-transform: uppercase; letter-spacing: .04em; }

    .field-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%; background: transparent; border: none; color: var(--text); padding: 4px 6px; border-radius: 4px; cursor: pointer; font-family: var(--mono); font-size: 11px; text-align: left; }
    .field-row:hover { background: var(--elev); }
    .field-type { color: var(--muted); font-size: 10.5px; white-space: nowrap; }
    .pill-req { color: var(--req); font-size: 9.5px; margin-left: 4px; }
    .pill-null { color: var(--muted); font-size: 9.5px; margin-left: 4px; }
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
      #req-section { flex: 0 0 240px; }
      #res-section { min-height: 240px; }
      #v-splitter { display: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="h-left">
      <button id="toggle-sidebar" class="btn btn-icon" type="button" title="Toggle collections sidebar" aria-label="Toggle sidebar" aria-expanded="true">&#9776;</button>
      <span class="proto-pill">REST</span>
      <h1 id="api-title">Bayan Dev REST Playground</h1>
      <span class="status-pill" id="api-desc">Loading...</span>
    </div>
    <div class="h-right">
      <input id="api-key" class="key-input" type="password" placeholder="API Key (optional)" autocomplete="off" />
      <button id="load-spec" class="btn" type="button">Reload</button>
      <a class="btn" href="./openapi.json" target="_blank" rel="noopener">openapi.json</a>
      <button id="copy-curl" class="btn" type="button">Copy curl</button>
      <button id="toggle-theme" class="btn" type="button" aria-label="Toggle color theme">Dark</button>
      <button id="toggle-schema" class="btn" type="button" aria-expanded="false">Fields <span id="fields-count" class="count-badge">0</span></button>
    </div>
  </header>

  <div class="shell" id="shell">
    <aside class="left-pane" aria-label="Endpoints">
      <div class="pane-top">
        <input id="endpoint-filter" class="search-input" type="search" placeholder="Filter tables or routes..." aria-label="Filter endpoints" />
      </div>
      <div class="pane-scroll" id="sidebar">
        <div class="hint">Loading endpoints...</div>
      </div>
    </aside>

    <main class="workbench">
      <div class="request-bar">
        <select id="method-select" class="method-select" aria-label="HTTP method">
          <option value="GET">GET</option>
          <option value="POST">POST</option>
          <option value="PATCH">PATCH</option>
          <option value="PUT">PUT</option>
          <option value="DELETE">DELETE</option>
        </select>
        <input id="url-input" class="url-input" type="text" value="/rest" spellcheck="false" aria-label="Request path" placeholder="/rest/table?limit=10" />
        <button id="send-btn" class="btn btn-primary" type="button">Send</button>
      </div>

      <div class="split-wrap" id="split-wrap">
        <section id="req-section">
          <div class="tabs" role="tablist">
            <button class="tab-btn active" type="button" role="tab" aria-selected="true" data-req-tab="params">Params</button>
            <button class="tab-btn" type="button" role="tab" aria-selected="false" data-req-tab="headers">Headers</button>
            <button class="tab-btn" type="button" role="tab" aria-selected="false" data-req-tab="body">Body</button>
          </div>

          <div id="tab-params" class="tab-panel active">
            <div id="path-params-wrap"></div>
            <div class="sec-label">
              <span>Query Params</span>
              <button id="add-param-btn" class="btn btn-sm" type="button">+ Add param</button>
            </div>
            <div id="query-params-list"></div>
            <div class="sec-label"><span>Quick Filter</span></div>
            <div class="filter-row">
              <select id="qf-col" aria-label="Filter column"></select>
              <select id="qf-op" aria-label="Filter operator"></select>
              <input id="qf-val" type="text" placeholder="value" aria-label="Filter value" />
              <button id="qf-add-btn" class="btn btn-sm" type="button">+ Filter</button>
            </div>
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

          <div id="tab-body" class="tab-panel flush">
            <div class="toolbar">
              <span id="body-hint" class="status-meta">JSON body (sent on POST, PATCH, PUT)</span>
              <div style="display:flex;gap:6px;">
                <button id="sample-body-btn" class="btn btn-sm" type="button">Sample</button>
                <button id="format-body-btn" class="btn btn-sm" type="button">Format</button>
              </div>
            </div>
            <textarea id="body-input" spellcheck="false" aria-label="JSON request body">{}</textarea>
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
            <pre id="response-out">Select an endpoint or enter a path like /rest and press Send (Ctrl/Cmd+Enter).</pre>
          </div>
          <div id="res-tab-headers" class="tab-panel">
            <div id="resp-headers-out"><div class="hint">Send a request to inspect response headers.</div></div>
          </div>
        </section>
      </div>
    </main>

    <aside class="right-pane" id="schema-pane" aria-label="Table Fields">
      <div class="pane-top">
        <span class="pane-top-title">Table Fields</span>
        <button id="close-schema" class="btn btn-sm" type="button" aria-label="Close fields pane">&times;</button>
      </div>
      <div class="pane-top">
        <input id="schema-filter" class="search-input" type="search" placeholder="Filter tables or fields..." aria-label="Filter fields" />
      </div>
      <div class="pane-scroll" id="schema-list">
        <div class="hint">Load schema to inspect table fields.</div>
      </div>
    </aside>
  </div>

  <script>
    (function () {
      const FILTER_OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'nlike', 'contains', 'ncontains', 'in', 'is'];
      const MAX_HISTORY = 10;

      const elShell = document.getElementById('shell');
      const elToggleSidebar = document.getElementById('toggle-sidebar');
      const elToggleTheme = document.getElementById('toggle-theme');
      const elToggleSchema = document.getElementById('toggle-schema');
      const elCloseSchema = document.getElementById('close-schema');
      const elFieldsCount = document.getElementById('fields-count');
      const elTitle = document.getElementById('api-title');
      const elDesc = document.getElementById('api-desc');
      const elKey = document.getElementById('api-key');
      const elLoad = document.getElementById('load-spec');
      const elCopyCurl = document.getElementById('copy-curl');
      const elFilter = document.getElementById('endpoint-filter');
      const elSidebar = document.getElementById('sidebar');
      const elMethod = document.getElementById('method-select');
      const elUrl = document.getElementById('url-input');
      const elSend = document.getElementById('send-btn');
      const elPathParams = document.getElementById('path-params-wrap');
      const elQueryParams = document.getElementById('query-params-list');
      const elAddParam = document.getElementById('add-param-btn');
      const elQfCol = document.getElementById('qf-col');
      const elQfOp = document.getElementById('qf-op');
      const elQfVal = document.getElementById('qf-val');
      const elQfAdd = document.getElementById('qf-add-btn');
      const elAutoHeaders = document.getElementById('auto-headers');
      const elCustomHeaders = document.getElementById('custom-headers');
      const elAddHeader = document.getElementById('add-header-btn');
      const elBodyHint = document.getElementById('body-hint');
      const elBody = document.getElementById('body-input');
      const elSampleBody = document.getElementById('sample-body-btn');
      const elFormatBody = document.getElementById('format-body-btn');
      const elRespStatus = document.getElementById('resp-status');
      const elRespMeta = document.getElementById('resp-meta');
      const elRespOut = document.getElementById('response-out');
      const elRespHeadersOut = document.getElementById('resp-headers-out');
      const elCopyResp = document.getElementById('copy-resp-btn');
      const elSchemaFilter = document.getElementById('schema-filter');
      const elSchemaList = document.getElementById('schema-list');
      const elSplitWrap = document.getElementById('split-wrap');
      const elReqSection = document.getElementById('req-section');
      const elSplitter = document.getElementById('v-splitter');

      let spec = null;
      let operations = [];
      let activeOp = null;
      let activeTag = '';
      let openFolders = new Set();
      let pathParamValues = {};
      let queryRows = [];
      let customHeaders = [];
      let history = [];
      let rawResponseText = '';

      FILTER_OPS.forEach((op) => {
        const o = document.createElement('option');
        o.value = op;
        o.textContent = op;
        elQfOp.appendChild(o);
      });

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

      function methodHasBody(m) {
        const up = String(m || '').toUpperCase();
        return up === 'POST' || up === 'PATCH' || up === 'PUT';
      }

      function normalizeRelUrl(raw) {
        let s = String(raw || '').trim();
        if (!s) s = '/rest';
        // Keep requests strictly scoped to the active Dev API endpoint by clamping '..' at '/'.
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) || s.startsWith('//')) {
          try {
            const parsed = new URL(s.startsWith('//') ? window.location.protocol + s : s);
            s = parsed.pathname + parsed.search;
          } catch (_) {
            s = '/rest';
          }
        }
        s = s.replace(/^\.\//, '');
        if (!s.startsWith('/')) s = '/' + s;
        try {
          const clamped = new URL(s, 'http://devapi.invalid');
          return '.' + clamped.pathname + clamped.search;
        } catch (_) {
          return './rest';
        }
      }

      function splitPathAndQuery(raw) {
        const clean = normalizeRelUrl(raw).slice(1);
        const qIdx = clean.indexOf('?');
        if (qIdx === -1) return { path: clean, qs: new URLSearchParams() };
        return { path: clean.slice(0, qIdx), qs: new URLSearchParams(clean.slice(qIdx + 1)) };
      }

      function resourceSchemaNames() {
        if (!spec || !spec.components || !spec.components.schemas) return [];
        const tags = new Set(operations.map((o) => o.tag).filter((t) => t && t !== 'System'));
        return Array.from(tags).filter((t) => spec.components.schemas[t] && spec.components.schemas[t].properties).sort();
      }

      function resourceColumns(tag) {
        if (!spec || !spec.components || !spec.components.schemas) return [];
        const sc = spec.components.schemas[tag];
        if (!sc || !sc.properties) return [];
        return Object.keys(sc.properties);
      }

      function updateFieldsCount() {
        const cols = resourceColumns(activeTag);
        elFieldsCount.textContent = String(cols.length || resourceSchemaNames().length || 0);
      }

      function populateQuickFilterCols() {
        const cols = resourceColumns(activeTag);
        elQfCol.innerHTML = '';
        if (!cols.length) {
          const o = document.createElement('option');
          o.value = '';
          o.textContent = 'Select table...';
          elQfCol.appendChild(o);
          return;
        }
        cols.forEach((c) => {
          const o = document.createElement('option');
          o.value = c;
          o.textContent = c;
          elQfCol.appendChild(o);
        });
      }

      function buildSampleBody(tag, method) {
        const sample = {};
        if (!spec || !spec.components || !spec.components.schemas) return JSON.stringify(sample, null, 2);
        const isPost = String(method || '').toUpperCase() === 'POST';
        const sc = spec.components.schemas[isPost ? tag + '_input' : tag + '_patch'] || spec.components.schemas[tag + '_input'];
        if (!sc || !sc.properties) return JSON.stringify(sample, null, 2);
        const reqSet = new Set(sc.required || []);
        for (const [k, prop] of Object.entries(sc.properties)) {
          if (isPost && reqSet.size > 0 && !reqSet.has(k)) continue;
          const t = Array.isArray(prop.type) ? prop.type.find((x) => x !== 'null') : prop.type;
          if (t === 'integer' || t === 'number') sample[k] = 0;
          else if (t === 'boolean') sample[k] = false;
          else if (t === 'array') sample[k] = [];
          else if (t === 'object') sample[k] = {};
          else sample[k] = '';
        }
        return JSON.stringify(sample, null, 2);
      }

      function buildHeaders(includeContentType) {
        const h = {};
        if (includeContentType) h['Content-Type'] = 'application/json';
        const k = elKey.value.trim();
        if (k) h['Authorization'] = 'Bearer ' + k;
        for (const row of customHeaders) {
          const name = row.name.trim();
          if (name) h[name] = row.value;
        }
        return h;
      }

      function renderAutoHeaders() {
        const items = [];
        if (elKey.value.trim()) items.push('Authorization: Bearer ***');
        if (methodHasBody(elMethod.value)) items.push('Content-Type: application/json');
        elAutoHeaders.textContent = items.length ? items.join(' · ') : 'None';
      }

      function updateBodyState() {
        const hasBody = methodHasBody(elMethod.value);
        elBody.disabled = !hasBody;
        elSampleBody.disabled = !hasBody;
        elFormatBody.disabled = !hasBody;
        elBodyHint.textContent = hasBody
          ? 'JSON body (' + elMethod.value.toUpperCase() + ')'
          : elMethod.value.toUpperCase() + ' sends no body';
        renderAutoHeaders();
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

      function syncUrlFromParams() {
        let basePath = activeOp ? activeOp.path : splitPathAndQuery(elUrl.value).path;
        for (const [k, v] of Object.entries(pathParamValues)) {
          if (v !== '') basePath = basePath.replace('{' + k + '}', encodeURIComponent(v));
        }
        const qs = new URLSearchParams();
        for (const row of queryRows) {
          const k = row.key.trim();
          if (k) qs.append(k, row.val);
        }
        const q = qs.toString();
        elUrl.value = basePath + (q ? '?' + q : '');
      }

      function renderPathParams(op) {
        const params = (op && op.parameters || []).filter((p) => p.in === 'path');
        if (!params.length) {
          elPathParams.innerHTML = '';
          return;
        }
        let html = '<div class="sec-label"><span>Path Parameters</span></div><div class="grid-2">';
        for (const p of params) {
          html += '<label class="field">' + esc(p.name) + ' (required)<input data-pp="' + esc(p.name) + '" type="text" value="' + esc(pathParamValues[p.name] || '') + '" placeholder="' + esc(p.name) + '" /></label>';
        }
        html += '</div>';
        elPathParams.innerHTML = html;
        elPathParams.querySelectorAll('input[data-pp]').forEach((inp) => {
          inp.oninput = () => {
            pathParamValues[inp.getAttribute('data-pp')] = inp.value.trim();
            syncUrlFromParams();
          };
        });
      }

      function renderQueryRows() {
        elQueryParams.innerHTML = '';
        if (!queryRows.length) {
          elQueryParams.innerHTML = '<div class="hint">No query params. Add one or use Quick Filter below.</div>';
          return;
        }
        queryRows.forEach((row, idx) => {
          const div = document.createElement('div');
          div.className = 'kv-row';
          div.innerHTML =
            '<input type="text" placeholder="key" value="' + esc(row.key) + '" />' +
            '<input type="text" placeholder="value" value="' + esc(row.val) + '" />' +
            '<button class="btn btn-sm" type="button" aria-label="Remove param">&times;</button>';
          const [kEl, vEl] = div.querySelectorAll('input');
          kEl.oninput = () => { row.key = kEl.value; syncUrlFromParams(); };
          vEl.oninput = () => { row.val = vEl.value; syncUrlFromParams(); };
          div.querySelector('button').onclick = () => {
            queryRows.splice(idx, 1);
            renderQueryRows();
            syncUrlFromParams();
          };
          elQueryParams.appendChild(div);
        });
      }

      function syncParamsFromUrlInput() {
        const parsed = splitPathAndQuery(elUrl.value);
        if (activeOp) {
          let expectedPath = activeOp.path;
          for (const [k, v] of Object.entries(pathParamValues)) {
            if (v !== '') expectedPath = expectedPath.replace('{' + k + '}', encodeURIComponent(v));
          }
          if (parsed.path !== expectedPath) {
            activeOp = null;
            renderPathParams(null);
            renderSidebar();
          }
        }
        queryRows = [];
        parsed.qs.forEach((val, key) => {
          queryRows.push({ key, val });
        });
        renderQueryRows();
      }

      function renderSchemaPane(expandActive) {
        const q = elSchemaFilter.value.trim().toLowerCase();
        const names = resourceSchemaNames();
        if (!names.length) {
          elSchemaList.innerHTML = '<div class="hint">No table schemas available.</div>';
          return;
        }
        let html = '';
        for (const name of names) {
          const sc = spec.components.schemas[name];
          const inputSc = spec.components.schemas[name + '_input'];
          const reqSet = new Set((inputSc && inputSc.required) || []);
          const allProps = Object.entries(sc.properties || {});
          const matchedProps = q
            ? allProps.filter(([col]) => name.toLowerCase().includes(q) || col.toLowerCase().includes(q))
            : allProps;
          if (q && !matchedProps.length) continue;
          const shouldOpen = Boolean(q) || (expandActive && name === activeTag);
          html += '<details class="field-group"' + (shouldOpen ? ' open' : '') + ' data-sg="' + esc(name) + '">' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">' + esc(name) + '</span><span class="count-badge">' + allProps.length + '</span></summary>' +
            '<div class="folder-body">';
          for (const [col, prop] of matchedProps) {
            const isNull = Array.isArray(prop.type) && prop.type.includes('null');
            const t = Array.isArray(prop.type) ? (prop.type.filter((x) => x !== 'null').join('|') || 'any') : (prop.type || 'any');
            const tag = reqSet.has(col) ? '<span class="pill-req">req</span>' : (isNull ? '<span class="pill-null">null</span>' : '');
            html += '<button class="field-row" type="button" data-copy-field="' + esc(col) + '" title="Click to copy field name">' +
              '<span>' + esc(col) + tag + '</span>' +
              '<span class="field-type">' + esc(t) + '</span></button>';
          }
          html += '</div></details>';
        }
        elSchemaList.innerHTML = html || '<div class="hint">No matching fields.</div>';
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
        document.getElementById('tab-params').classList.toggle('active', name === 'params');
        document.getElementById('tab-headers').classList.toggle('active', name === 'headers');
        document.getElementById('tab-body').classList.toggle('active', name === 'body');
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

      function selectOperation(op, preserveOpen) {
        activeOp = op;
        activeTag = op.tag;
        if (!preserveOpen) openFolders.add(op.tag);
        elMethod.value = op.method.toUpperCase();
        pathParamValues = {};
        const isCollectionGet = op.method.toLowerCase() === 'get' && (op.parameters || []).some((p) => p.name === 'limit');
        queryRows = isCollectionGet ? [{ key: 'limit', val: '10' }] : [];
        renderPathParams(op);
        renderQueryRows();
        populateQuickFilterCols();
        updateFieldsCount();
        syncUrlFromParams();
        if (methodHasBody(op.method)) {
          elBody.value = buildSampleBody(op.tag, op.method);
          selectReqTab('body');
        } else {
          elBody.value = '{}';
          selectReqTab('params');
        }
        updateBodyState();
        renderSidebar();
        if (elShell.classList.contains('schema-open')) renderSchemaPane(true);
      }

      function renderSidebar() {
        const q = elFilter.value.trim().toLowerCase();
        const groups = new Map();
        for (const op of operations) {
          if (q && !op.tag.toLowerCase().includes(q) && !op.path.toLowerCase().includes(q) && !op.method.toLowerCase().includes(q)) {
            continue;
          }
          if (!groups.has(op.tag)) groups.set(op.tag, []);
          groups.get(op.tag).push(op);
        }
        const tagNames = Array.from(groups.keys()).sort((a, b) => {
          if (a === 'System') return 1;
          if (b === 'System') return -1;
          return a.localeCompare(b);
        });

        let html = '';
        for (const tag of tagNames) {
          const ops = groups.get(tag);
          const isOpen = Boolean(q) || openFolders.has(tag);
          html += '<details class="folder"' + (isOpen ? ' open' : '') + ' data-folder="' + esc(tag) + '">' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">' + esc(tag) + '</span><span class="count-badge">' + ops.length + '</span></summary>' +
            '<div class="folder-body">';
          for (const op of ops) {
            const isActive = activeOp && activeOp.method === op.method && activeOp.path === op.path;
            html += '<button class="op-btn' + (isActive ? ' active' : '') + '" type="button" data-op-idx="' + op.idx + '">' +
              '<span class="badge m-' + esc(op.method) + '">' + esc(op.method) + '</span>' +
              '<span class="op-path">' + esc(op.path) + '</span></button>';
          }
          html += '</div></details>';
        }
        if (!tagNames.length && operations.length) {
          html += '<div class="hint">No matching endpoints.</div>';
        }
        if (history.length) {
          const histOpen = openFolders.has('__history__');
          html += '<div class="hist-sep"><details class="folder"' + (histOpen ? ' open' : '') + ' data-folder="__history__">' +
            '<summary><span class="chev">&#9654;</span><span class="folder-name">History</span><span class="count-badge">' + history.length + '</span></summary>' +
            '<div class="folder-body">';
          history.forEach((h, i) => {
            html += '<button class="op-btn" type="button" data-hist-idx="' + i + '">' +
              '<span class="badge m-' + esc(h.method.toLowerCase()) + '">' + esc(h.method) + '</span>' +
              '<span class="op-path">' + esc(h.url) + '</span></button>';
          });
          html += '</div></details></div>';
        }
        elSidebar.innerHTML = html || '<div class="hint">No endpoints loaded.</div>';

        elSidebar.querySelectorAll('details[data-folder]').forEach((det) => {
          det.addEventListener('toggle', () => {
            if (elFilter.value.trim()) return;
            const key = det.getAttribute('data-folder');
            if (det.open) openFolders.add(key);
            else openFolders.delete(key);
          });
        });
        elSidebar.querySelectorAll('button[data-op-idx]').forEach((btn) => {
          btn.onclick = () => {
            const op = operations[Number(btn.getAttribute('data-op-idx'))];
            if (op) selectOperation(op);
          };
        });
        elSidebar.querySelectorAll('button[data-hist-idx]').forEach((btn) => {
          btn.onclick = () => {
            const item = history[Number(btn.getAttribute('data-hist-idx'))];
            if (!item) return;
            activeOp = null;
            elMethod.value = item.method;
            elUrl.value = item.url;
            elBody.value = item.body || '{}';
            syncParamsFromUrlInput();
            updateBodyState();
            renderSidebar();
          };
        });
      }

      async function sendRequest() {
        const method = elMethod.value.toUpperCase();
        const relUrl = normalizeRelUrl(elUrl.value);
        const hasBody = methodHasBody(method);
        const bodyStr = hasBody ? elBody.value : undefined;
        const init = { method, headers: buildHeaders(hasBody) };
        if (hasBody) init.body = bodyStr;

        elRespStatus.className = 'status-meta';
        elRespStatus.textContent = 'Sending...';
        elRespMeta.textContent = '';
        const t0 = performance.now();
        try {
          const res = await fetch(relUrl, init);
          const ms = Math.round(performance.now() - t0);
          const text = await res.text();
          rawResponseText = text;
          const bytes = new Blob([text]).size;

          elRespStatus.className = res.ok ? 'status-ok' : 'status-err';
          elRespStatus.textContent = res.status + ' ' + res.statusText;
          elRespMeta.textContent = ms + ' ms · ' + formatBytes(bytes);

          renderResponseBody(elRespOut, text);

          let hRows = '';
          res.headers.forEach((v, k) => {
            hRows += '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>';
          });
          elRespHeadersOut.innerHTML = hRows
            ? '<table><thead><tr><th>Header</th><th>Value</th></tr></thead><tbody>' + hRows + '</tbody></table>'
            : '<div class="hint">No headers returned.</div>';

          history = [{ method, url: relUrl.slice(1), body: hasBody ? bodyStr : '' }, ...history.filter((h) => !(h.method === method && h.url === relUrl.slice(1)))].slice(0, MAX_HISTORY);
          renderSidebar();
        } catch (err) {
          elRespStatus.className = 'status-err';
          elRespStatus.textContent = 'Network error';
          elRespMeta.textContent = '';
          rawResponseText = String(err);
          elRespOut.textContent = rawResponseText;
        }
      }

      function buildCurl() {
        const method = elMethod.value.toUpperCase();
        const relUrl = normalizeRelUrl(elUrl.value);
        const abs = new URL(relUrl, window.location.href).href;
        const hasBody = methodHasBody(method);
        const hdrs = buildHeaders(hasBody);
        const parts = ['curl -sS -X', method, shQuote(abs)];
        for (const [k, v] of Object.entries(hdrs)) {
          parts.push('-H', shQuote(k + ': ' + v));
        }
        if (hasBody && elBody.value.trim()) {
          parts.push('-d', shQuote(elBody.value));
        }
        return parts.join(' ');
      }

      async function loadSpec() {
        elDesc.textContent = 'Loading...';
        operations = [];
        openFolders.clear();
        renderSidebar();
        try {
          const res = await fetch('./openapi.json', { headers: buildHeaders(false) });
          if (res.status === 401) {
            elDesc.textContent = 'API key required';
            elSidebar.innerHTML = '<div class="hint">Enter API key above and click Reload.</div>';
            return;
          }
          if (!res.ok) {
            elDesc.textContent = 'HTTP ' + res.status;
            elSidebar.innerHTML = '<div class="hint">Failed to load openapi.json.</div>';
            return;
          }
          const data = await res.json();
          spec = data;
          elTitle.textContent = (data.info && data.info.title) || 'Bayan Dev REST Playground';
          let idx = 0;
          const resourceTags = new Set();
          for (const [path, methods] of Object.entries(data.paths || {})) {
            for (const [method, op] of Object.entries(methods)) {
              const tag = (op.tags && op.tags[0]) || 'System';
              if (tag !== 'System') resourceTags.add(tag);
              operations.push({
                idx: idx++,
                tag,
                method: method.toLowerCase(),
                path,
                summary: op.summary || '',
                parameters: op.parameters || [],
                requestBody: op.requestBody || null,
              });
            }
          }
          const hasWrites = operations.some((o) => methodHasBody(o.method));
          elDesc.textContent = resourceTags.size + ' tables · ' + (hasWrites ? 'Read/Write' : 'Read-Only');
          if (activeOp) {
            const matched = operations.find((o) => o.method === activeOp.method && o.path === activeOp.path);
            if (matched) {
              activeOp = matched;
              activeTag = matched.tag;
              populateQuickFilterCols();
              updateFieldsCount();
              renderSidebar();
            } else {
              activeOp = null;
              activeTag = '';
            }
          }
          if (!activeOp && operations.length) {
            const first = operations.find((o) => o.tag !== 'System' && o.method === 'get') || operations[0];
            selectOperation(first, true);
          } else if (!operations.length) {
            updateFieldsCount();
            renderSidebar();
          }
          if (elShell.classList.contains('schema-open')) renderSchemaPane(true);
        } catch (err) {
          elDesc.textContent = 'Load error';
          elSidebar.innerHTML = '<div class="hint">' + esc(err.message) + '</div>';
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
      elLoad.onclick = loadSpec;
      elKey.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadSpec(); });
      elKey.addEventListener('input', renderAutoHeaders);
      elFilter.addEventListener('input', renderSidebar);
      elMethod.addEventListener('change', updateBodyState);
      elSend.onclick = sendRequest;
      elUrl.addEventListener('input', syncParamsFromUrlInput);
      elUrl.addEventListener('change', syncParamsFromUrlInput);
      elUrl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
          e.preventDefault();
          sendRequest();
        }
      });
      elBody.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); sendRequest(); }
      });
      elAddParam.onclick = () => { queryRows.push({ key: '', val: '' }); renderQueryRows(); };
      elQfAdd.onclick = () => {
        const col = elQfCol.value;
        const op = elQfOp.value;
        const val = elQfVal.value.trim();
        if (!col || !val) return;
        queryRows.push({ key: 'filter[' + col + '][' + op + ']', val });
        elQfVal.value = '';
        renderQueryRows();
        syncUrlFromParams();
      };
      elAddHeader.onclick = () => { customHeaders.push({ name: '', value: '' }); renderCustomHeaders(); };
      elSampleBody.onclick = () => { if (activeTag) elBody.value = buildSampleBody(activeTag, elMethod.value); };
      elFormatBody.onclick = () => {
        try { elBody.value = JSON.stringify(JSON.parse(elBody.value), null, 2); }
        catch (err) {
          elRespStatus.className = 'status-err';
          elRespStatus.textContent = 'Invalid JSON';
          elRespOut.textContent = err.message;
        }
      };
      elCopyCurl.onclick = async () => {
        try {
          await navigator.clipboard.writeText(buildCurl());
          const prev = elCopyCurl.textContent;
          elCopyCurl.textContent = 'Copied!';
          setTimeout(() => { elCopyCurl.textContent = prev; }, 1200);
        } catch (_) {}
      };
      elCopyResp.onclick = async () => {
        try {
          await navigator.clipboard.writeText(rawResponseText || elRespOut.textContent);
          const prev = elCopyResp.textContent;
          elCopyResp.textContent = 'Copied!';
          setTimeout(() => { elCopyResp.textContent = prev; }, 1200);
        } catch (_) {}
      };

      updateBodyState();
      populateQuickFilterCols();
      renderQueryRows();
      renderCustomHeaders();
      loadSpec();
    })();
  </script>
</body>
</html>
`
