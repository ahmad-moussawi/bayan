package devapi

// docsHTML is a zero-dependency, offline interactive REST API explorer served at GET /docs.
const docsHTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bayan Dev REST API Docs</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #111827;
      --elev: #1e293b;
      --border: #334155;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --get: #22c55e;
      --post: #3b82f6;
      --patch: #f59e0b;
      --delete: #ef4444;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--sans); background: var(--bg); color: var(--text); font-size: 13px; }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--border); background: var(--panel); position: sticky; top: 0; z-index: 10; }
    header h1 { margin: 0; font-size: 15px; font-weight: 600; }
    header .sub { color: var(--muted); font-size: 12px; }
    .header-actions { display: flex; align-items: center; gap: 8px; }
    .key-input { background: var(--bg); border: 1px solid var(--border); color: var(--text); padding: 6px 10px; border-radius: 6px; font-family: var(--mono); font-size: 12px; width: 220px; }
    .btn { background: var(--elev); border: 1px solid var(--border); color: var(--text); padding: 6px 10px; border-radius: 6px; font-size: 12px; cursor: pointer; text-decoration: none; }
    .btn:hover { border-color: var(--accent); }
    .btn-primary { background: var(--accent); color: #082f49; border-color: var(--accent); font-weight: 600; }
    .layout { display: grid; grid-template-columns: 240px 1fr; min-height: calc(100vh - 57px); }
    aside { border-right: 1px solid var(--border); background: var(--panel); padding: 14px; overflow-y: auto; }
    aside h2 { margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    .nav-item { display: block; width: 100%; text-align: left; background: transparent; border: none; color: var(--text); padding: 6px 8px; border-radius: 6px; cursor: pointer; font-family: var(--mono); font-size: 12px; }
    .nav-item:hover, .nav-item.active { background: var(--elev); color: var(--accent); }
    main { padding: 20px; max-width: 1060px; width: 100%; }
    .card { border: 1px solid var(--border); background: var(--panel); border-radius: 10px; margin-bottom: 14px; overflow: hidden; }
    .op-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: var(--elev); cursor: pointer; width: 100%; border: none; color: var(--text); text-align: left; font: inherit; }
    .op-head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .badge { display: inline-block; min-width: 58px; text-align: center; padding: 2px 8px; border-radius: 4px; font-family: var(--mono); font-size: 11px; font-weight: 700; text-transform: uppercase; color: #020617; }
    .m-get { background: var(--get); }
    .m-post { background: var(--post); color: #eff6ff; }
    .m-patch { background: var(--patch); }
    .m-delete { background: var(--delete); color: #fef2f2; }
    .path { font-family: var(--mono); font-size: 13px; font-weight: 600; }
    .summary { color: var(--muted); font-size: 12px; margin-left: auto; }
    .op-body { padding: 14px; display: none; border-top: 1px solid var(--border); }
    .card.open .op-body { display: block; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; margin-bottom: 12px; }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--muted); }
    label input, textarea { background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 6px; padding: 6px 8px; font-family: var(--mono); font-size: 12px; }
    textarea { width: 100%; min-height: 110px; resize: vertical; }
    .actions { display: flex; gap: 8px; margin-top: 10px; }
    pre { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 10px; overflow-x: auto; font-family: var(--mono); font-size: 12px; line-height: 1.45; margin: 10px 0 0; max-height: 360px; }
    .status-line { font-family: var(--mono); font-size: 12px; margin-top: 10px; color: var(--accent); }
    .schema-box { margin-bottom: 16px; }
    .schema-box table { width: 100%; border-collapse: collapse; font-size: 12px; }
    .schema-box th, .schema-box td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--border); font-family: var(--mono); }
    .schema-box th { color: var(--muted); font-size: 11px; font-family: var(--sans); }
    @media (max-width: 780px) { .layout { grid-template-columns: 1fr; } aside { border-right: none; border-bottom: 1px solid var(--border); } }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 id="api-title">Bayan Dev REST API</h1>
      <div class="sub" id="api-desc">Loading OpenAPI schema...</div>
    </div>
    <div class="header-actions">
      <input id="api-key" class="key-input" type="password" placeholder="API Key (optional)" autocomplete="off" />
      <button id="load-spec" class="btn" type="button">Load</button>
      <a class="btn" href="./openapi.json" target="_blank" rel="noopener">openapi.json</a>
    </div>
  </header>
  <div class="layout">
    <aside>
      <h2>Resources</h2>
      <div id="nav"></div>
    </aside>
    <main id="main"></main>
  </div>
  <script>
    (function () {
      let spec = null;
      let activeTag = '';
      const byTag = new Map();

      const elTitle = document.getElementById('api-title');
      const elDesc = document.getElementById('api-desc');
      const elNav = document.getElementById('nav');
      const elMain = document.getElementById('main');
      const elKey = document.getElementById('api-key');
      const elLoad = document.getElementById('load-spec');

      function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      }

      function shQuote(s) {
        return "'" + String(s).replace(/'/g, "'\\''") + "'";
      }

      function authHeaders(hasBody) {
        const h = {};
        if (hasBody) h['Content-Type'] = 'application/json';
        const k = elKey.value.trim();
        if (k) h['Authorization'] = 'Bearer ' + k;
        return h;
      }

      function buildUrl(path, params) {
        let p = path;
        const qs = new URLSearchParams();
        for (const [k, v, loc] of params) {
          if (!v) continue;
          if (loc === 'path') {
            p = p.replace('{' + k + '}', encodeURIComponent(v));
          } else {
            qs.set(k, v);
          }
        }
        const q = qs.toString();
        return '.' + p + (q ? '?' + q : '');
      }

      function buildCurl(method, relUrl, body) {
        const abs = new URL(relUrl, window.location.href).href;
        let parts = ['curl', '-X', method.toUpperCase(), shQuote(abs)];
        const k = elKey.value.trim();
        if (k) parts.push('-H', shQuote('Authorization: Bearer ' + k));
        if (body) {
          parts.push('-H', shQuote('Content-Type: application/json'), '-d', shQuote(body));
        }
        return parts.join(' ');
      }

      function renderNav() {
        elNav.innerHTML = '';
        for (const tag of byTag.keys()) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'nav-item' + (tag === activeTag ? ' active' : '');
          btn.textContent = tag;
          btn.onclick = () => { activeTag = tag; renderNav(); renderTag(tag); };
          elNav.appendChild(btn);
        }
      }

      function renderSchema(tag) {
        const schema = spec.components && spec.components.schemas && spec.components.schemas[tag];
        if (!schema || !schema.properties) return null;
        const box = document.createElement('div');
        box.className = 'card schema-box';
        let rows = '';
        for (const [name, prop] of Object.entries(schema.properties)) {
          const t = Array.isArray(prop.type) ? prop.type.join(' | ') : (prop.type || 'any');
          const fmt = prop.format ? ' (' + prop.format + ')' : '';
          rows += '<tr><td>' + esc(name) + '</td><td>' + esc(t + fmt) + '</td></tr>';
        }
        box.innerHTML = '<div class="op-head"><strong>' + esc(tag) + ' schema</strong></div>' +
          '<table><thead><tr><th>Column</th><th>JSON Type</th></tr></thead><tbody>' + rows + '</tbody></table>';
        return box;
      }

      function renderTag(tag) {
        elMain.innerHTML = '';
        const schemaCard = renderSchema(tag);
        if (schemaCard) elMain.appendChild(schemaCard);

        const ops = byTag.get(tag) || [];
        ops.forEach((op, idx) => {
          const card = document.createElement('div');
          card.className = 'card' + (idx === 0 ? ' open' : '');

          const head = document.createElement('button');
          head.type = 'button';
          head.className = 'op-head';
          head.setAttribute('aria-expanded', idx === 0 ? 'true' : 'false');
          head.innerHTML = '<span class="badge m-' + esc(op.method) + '">' + esc(op.method) + '</span>' +
            '<span class="path">' + esc(op.path) + '</span>' +
            '<span class="summary">' + esc(op.summary || '') + '</span>';
          head.onclick = () => {
            const isOpen = card.classList.toggle('open');
            head.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          };
          card.appendChild(head);

          const body = document.createElement('div');
          body.className = 'op-body';

          const inputs = [];
          const params = op.parameters || [];
          if (params.length > 0) {
            const grid = document.createElement('div');
            grid.className = 'grid';
            params.forEach((p) => {
              const lbl = document.createElement('label');
              lbl.textContent = p.name + ' (' + p.in + (p.required ? ', required' : '') + ')';
              const inp = document.createElement('input');
              inp.placeholder = p.description || '';
              if (p.name === 'limit') inp.placeholder = '50';
              lbl.appendChild(inp);
              grid.appendChild(lbl);
              inputs.push({ name: p.name, loc: p.in, el: inp });
            });
            body.appendChild(grid);
          }

          let jsonArea = null;
          if (op.requestBody) {
            const lbl = document.createElement('label');
            lbl.textContent = 'JSON Body';
            jsonArea = document.createElement('textarea');
            const sample = {};
            if (op.method.toLowerCase() === 'post') {
              const inputSchema = spec.components && spec.components.schemas && spec.components.schemas[tag + '_input'];
              const reqSet = new Set((inputSchema && inputSchema.required) || []);
              if (inputSchema && inputSchema.properties) {
                for (const k of Object.keys(inputSchema.properties)) {
                  if (reqSet.has(k)) sample[k] = null;
                }
              }
            }
            jsonArea.value = JSON.stringify(sample, null, 2);
            lbl.appendChild(jsonArea);
            body.appendChild(lbl);
          }

          const actions = document.createElement('div');
          actions.className = 'actions';
          const runBtn = document.createElement('button');
          runBtn.type = 'button';
          runBtn.className = 'btn btn-primary';
          runBtn.textContent = 'Try it';
          const curlBtn = document.createElement('button');
          curlBtn.type = 'button';
          curlBtn.className = 'btn';
          curlBtn.textContent = 'Copy curl';
          actions.appendChild(runBtn);
          actions.appendChild(curlBtn);
          body.appendChild(actions);

          const statusEl = document.createElement('div');
          statusEl.className = 'status-line';
          const outEl = document.createElement('pre');
          outEl.style.display = 'none';
          body.appendChild(statusEl);
          body.appendChild(outEl);

          const collectParams = () => inputs.map((i) => [i.name, i.el.value.trim(), i.loc]);

          curlBtn.onclick = async () => {
            const relUrl = buildUrl(op.path, collectParams());
            const cmd = buildCurl(op.method, relUrl, jsonArea ? jsonArea.value : '');
            try { await navigator.clipboard.writeText(cmd); curlBtn.textContent = 'Copied!'; } catch { curlBtn.textContent = 'Copy failed'; }
            setTimeout(() => { curlBtn.textContent = 'Copy curl'; }, 1200);
          };

          runBtn.onclick = async () => {
            const relUrl = buildUrl(op.path, collectParams());
            const init = { method: op.method.toUpperCase(), headers: authHeaders(!!jsonArea) };
            if (jsonArea) init.body = jsonArea.value;
            statusEl.textContent = 'Sending...';
            outEl.style.display = 'block';
            try {
              const res = await fetch(relUrl, init);
              const txt = await res.text();
              statusEl.textContent = res.status + ' ' + res.statusText + '  ' + relUrl;
              try { outEl.textContent = JSON.stringify(JSON.parse(txt), null, 2); }
              catch { outEl.textContent = txt; }
            } catch (err) {
              statusEl.textContent = 'Network error';
              outEl.textContent = String(err);
            }
          };

          card.appendChild(body);
          elMain.appendChild(card);
        });
      }

      function loadSpec() {
        elDesc.textContent = 'Loading OpenAPI schema...';
        byTag.clear();
        elNav.innerHTML = '';
        elMain.innerHTML = '';
        fetch('./openapi.json', { headers: authHeaders(false) })
          .then(async (r) => {
            if (!r.ok) {
              if (r.status === 401) {
                throw new Error('API key required — enter it above and click Load.');
              }
              throw new Error('HTTP ' + r.status + ' ' + r.statusText);
            }
            return r.json();
          })
          .then((data) => {
            spec = data;
            elTitle.textContent = (data.info && data.info.title) || 'Bayan Dev REST API';
            elDesc.textContent = (data.info && data.info.description) || '';
            for (const [path, methods] of Object.entries(data.paths || {})) {
              for (const [method, op] of Object.entries(methods)) {
                const tag = (op.tags && op.tags[0]) || 'System';
                if (!byTag.has(tag)) byTag.set(tag, []);
                byTag.get(tag).push({ method, path, summary: op.summary, parameters: op.parameters, requestBody: op.requestBody });
              }
            }
            const keys = Array.from(byTag.keys());
            activeTag = keys.find((k) => k !== 'System') || keys[0] || '';
            renderNav();
            if (activeTag) renderTag(activeTag);
          })
          .catch((err) => {
            elDesc.textContent = 'Failed to load openapi.json: ' + err.message;
          });
      }

      elLoad.onclick = loadSpec;
      elKey.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') loadSpec();
      });
      loadSpec();
    })();
  </script>
</body>
</html>
`
