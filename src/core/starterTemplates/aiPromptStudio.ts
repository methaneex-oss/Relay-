import { PROMPT_STUDIO_SEED_EVALS, PROMPT_STUDIO_SEED_PROMPTS } from './seeds';

export function buildAiPromptStudioTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');
  const promptSeeds = JSON.stringify(PROMPT_STUDIO_SEED_PROMPTS);
  const evalSeeds = JSON.stringify(PROMPT_STUDIO_SEED_EVALS);

  const serverJs = `import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.resolve(ROOT_DIR, 'app.db');
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');

const db = new DatabaseSync(DB_PATH);
db.exec(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS prompts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Product',
    model_hint TEXT NOT NULL DEFAULT 'Gemini 2.5 Flash',
    system_prompt TEXT NOT NULL DEFAULT '',
    user_template TEXT NOT NULL,
    sample_vars_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS eval_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt_id INTEGER NOT NULL,
    prompt_title TEXT NOT NULL,
    variables_summary TEXT NOT NULL DEFAULT '',
    output_preview TEXT NOT NULL,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
\`);

const pCnt = db.prepare('SELECT COUNT(*) AS cnt FROM prompts').get();
if (!pCnt || Number(pCnt.cnt) === 0) {
  const ins = db.prepare('INSERT INTO prompts (title, category, model_hint, system_prompt, user_template, sample_vars_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const pr of ${promptSeeds}) {
    ins.run(pr.title, pr.category, pr.model_hint, pr.system_prompt, pr.user_template, pr.sample_vars_json, pr.updated_at);
  }
}

const eCnt = db.prepare('SELECT COUNT(*) AS cnt FROM eval_runs').get();
if (!eCnt || Number(eCnt.cnt) === 0) {
  const insEval = db.prepare('INSERT INTO eval_runs (prompt_id, prompt_title, variables_summary, output_preview, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const ev of ${evalSeeds}) {
    insEval.run(ev.prompt_id, ev.prompt_title, ev.variables_summary, ev.output_preview, ev.latency_ms, ev.created_at);
  }
}

export function renderPromptTemplate(template, vars) {
  return String(template || '').replace(/\\{\\{\\s*([a-zA-Z0-9_]+)\\s*\\}\\}/g, (_, key) => {
    return Object.prototype.hasOwnProperty.call(vars || {}, key) ? String(vars[key]) : '{{' + key + '}}';
  });
}

export function listPrompts() {
  return db.prepare('SELECT * FROM prompts ORDER BY id ASC').all();
}

export function savePrompt(payload) {
  const title = String(payload?.title || '').trim();
  const userTemplate = String(payload?.user_template || '').trim();
  if (!title || !userTemplate) throw new Error('Title and prompt template are required.');
  const now = new Date().toISOString();
  const info = db.prepare('INSERT INTO prompts (title, category, model_hint, system_prompt, user_template, sample_vars_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    title,
    String(payload?.category || 'Product'),
    String(payload?.model_hint || 'Gemini 2.5 Flash'),
    String(payload?.system_prompt || ''),
    userTemplate,
    JSON.stringify(payload?.sample_vars || {}),
    now
  );
  return db.prepare('SELECT * FROM prompts WHERE id = ?').get(info.lastInsertRowid);
}

export function runPromptEval(promptId, vars) {
  const prompt = db.prepare('SELECT * FROM prompts WHERE id = ?').get(Number(promptId));
  if (!prompt) throw new Error('Prompt template not found.');
  const compiled = renderPromptTemplate(prompt.user_template, vars);
  const summary = Object.entries(vars || {}).map(([k, v]) => k + '=' + String(v).slice(0, 28)).join(' · ') || 'default';
  const outputPreview = '[' + prompt.model_hint + '] Compiled ' + compiled.length + ' chars:\\n' + compiled;
  const now = new Date().toISOString();
  const info = db.prepare('INSERT INTO eval_runs (prompt_id, prompt_title, variables_summary, output_preview, latency_ms, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    prompt.id,
    prompt.title,
    summary,
    outputPreview,
    185,
    now
  );
  return db.prepare('SELECT * FROM eval_runs WHERE id = ?').get(info.lastInsertRowid);
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

export const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', \`http://\${req.headers.host || '127.0.0.1'}\`);
  const p = urlObj.pathname;

  if (p === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, prompts: listPrompts().length });
    return;
  }
  if (p === '/api/prompts' && req.method === 'GET') {
    const evals = db.prepare('SELECT * FROM eval_runs ORDER BY id DESC LIMIT 12').all();
    sendJson(res, 200, { prompts: listPrompts(), evals });
    return;
  }
  if (p === '/api/prompts' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const saved = savePrompt(body);
      sendJson(res, 201, { prompt: saved });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed to save prompt' });
    }
    return;
  }
  if (p === '/api/evals' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const run = runPromptEval(body.promptId, body.vars || {});
      sendJson(res, 201, { evalRun: run });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Eval failed' });
    }
    return;
  }

  const rel = p === '/' ? 'index.html' : p.replace(/^\\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    const ext = path.extname(full).toLowerCase();
    const ct = ext === '.json' ? 'application/json' : ext === '.svg' ? 'image/svg+xml' : 'text/html; charset=utf-8';
    res.writeHead(200, { 'Content-Type': ct });
    fs.createReadStream(full).pipe(res);
    return;
  }
  const fallback = path.join(PUBLIC_DIR, 'index.html');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(fallback).pipe(res);
});

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  server.listen(PORT, HOST, () => console.log(\`PromptBench listening on http://\${HOST}:\${PORT}\`));
}
`;

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedName}</title>
  <link rel="manifest" href="manifest.json" />
  <meta name="theme-color" content="#0F172A" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700&family=DM+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F1F5F9;
      --rail: #0F172A;
      --surface: #FFFFFF;
      --border: #E2E8F0;
      --ink: #0F172A;
      --muted: #475569;
      --accent: #2563EB;
      --font-display: 'Plus Jakarta Sans', -apple-system, sans-serif;
      --font-sans: 'DM Sans', -apple-system, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-sans); background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    button, input, textarea { font-family: inherit; }

    .studio-shell { min-height: 100vh; display: grid; grid-template-columns: 1fr; }
    @media (min-width: 780px) { .studio-shell { grid-template-columns: 256px minmax(0, 1fr); } }

    .rail {
      background: var(--rail); color: #F8FAFC; padding: 18px 16px;
      display: flex; flex-direction: column; gap: 16px;
    }
    .rail-brand { font-family: var(--font-display); font-size: 16px; font-weight: 700; letter-spacing: -0.02em; }
    .rail-sub { font-size: 12px; color: #94A3B8; margin-top: 2px; line-height: 1.4; }
    .prompt-list { display: flex; flex-direction: column; gap: 6px; }
    .prompt-item {
      text-align: left; width: 100%; padding: 10px 12px; border-radius: 10px;
      border: 1px solid transparent; background: rgba(255,255,255,0.04); color: #CBD5E1;
      cursor: pointer; display: flex; flex-direction: column; gap: 2px;
    }
    .prompt-item:hover { background: rgba(255,255,255,0.08); color: #fff; }
    .prompt-item.active { background: #1E293B; border-color: #334155; color: #fff; }
    .prompt-item-title { font-size: 13px; font-weight: 600; }
    .prompt-item-meta { font-family: var(--font-mono); font-size: 11px; color: #94A3B8; }

    .workspace { padding: 20px; display: flex; flex-direction: column; gap: 16px; max-width: 960px; }
    .ws-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .ws-title { margin: 0; font-family: var(--font-display); font-size: 20px; font-weight: 700; }
    .run-btn {
      min-height: 40px; padding: 0 16px; border: 0; border-radius: 9px;
      background: var(--accent); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .run-btn:hover { background: #1D4ED8; }

    .split-panes { display: grid; grid-template-columns: 1fr; gap: 14px; }
    @media (min-width: 720px) { .split-panes { grid-template-columns: 1.15fr 0.85fr; } }
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .panel-lbl { font-size: 12px; font-weight: 600; color: var(--muted); }
    .code-box {
      width: 100%; min-height: 112px; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--border); background: #F8FAFC; font-family: var(--font-mono);
      font-size: 12.5px; color: var(--ink); line-height: 1.5; resize: vertical;
    }
    .var-field label { display: block; font-family: var(--font-mono); font-size: 11.5px; color: var(--accent); margin-bottom: 4px; }
    .var-field input {
      width: 100%; min-height: 36px; padding: 0 10px; border: 1px solid var(--border);
      border-radius: 8px; background: #F8FAFC; font-size: 13px;
    }
    .output-box {
      background: #0F172A; color: #E2E8F0; border-radius: 12px; padding: 14px;
      font-family: var(--font-mono); font-size: 12px; line-height: 1.55; white-space: pre-wrap;
    }
    .eval-row { padding: 10px 12px; border-top: 1px solid var(--border); display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; }
  </style>
</head>
<body>
  <div class="studio-shell">
    <aside class="rail">
      <div>
        <div class="rail-brand">${escapedName}</div>
        <div class="rail-sub">${escapedGoal}</div>
      </div>
      <div id="prompt-list" class="prompt-list"></div>
    </aside>

    <main class="workspace">
      <div class="ws-head">
        <div>
          <h1 id="active-title" class="ws-title">Select a prompt</h1>
          <div id="active-meta" style="font-size:12px;color:var(--muted);margin-top:2px;">Prompt workbench</div>
        </div>
        <button type="button" id="run-eval-btn" class="run-btn">Compile &amp; Run Eval</button>
      </div>

      <div class="split-panes">
        <section class="panel" aria-label="Prompt template">
          <div class="panel-lbl">System Instruction</div>
          <textarea id="sys-input" class="code-box" style="min-height:76px;"></textarea>
          <div class="panel-lbl">User Prompt Template</div>
          <textarea id="tpl-input" class="code-box"></textarea>
        </section>

        <section class="panel" aria-label="Variables and output">
          <div class="panel-lbl">Template Variables</div>
          <div id="vars-list" style="display:flex;flex-direction:column;gap:8px;"></div>
          <div class="panel-lbl">Compiled Output Preview</div>
          <div id="compiled-output" class="output-box">Select a template and click Run Eval.</div>
        </section>
      </div>

      <section class="panel" style="padding:0;overflow:hidden;" aria-label="Evaluation history">
        <div style="padding:12px 16px;font-size:13px;font-weight:600;">Recent Evaluation Runs</div>
        <div id="eval-history"></div>
      </section>
    </main>
  </div>

  <script>
    let allPrompts = [];
    let allEvals = [];
    let selectedPrompt = null;
    let currentVars = {};

    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      return /\\/preview\\/[^/]+$/.test(p) ? p + '/' + clean : clean;
    }

    function selectPrompt(p) {
      selectedPrompt = p;
      try { currentVars = JSON.parse(p.sample_vars_json || '{}'); } catch { currentVars = {}; }
      document.getElementById('active-title').textContent = p.title;
      document.getElementById('active-meta').textContent = p.category + ' · ' + p.model_hint;
      document.getElementById('sys-input').value = p.system_prompt || '';
      document.getElementById('tpl-input').value = p.user_template || '';
      renderPromptList();
      renderVars();
      updatePreview();
    }

    function updatePreview() {
      const tpl = document.getElementById('tpl-input').value || '';
      const rendered = tpl.replace(/\\{\\{\\s*([a-zA-Z0-9_]+)\\s*\\}\\}/g, (_, k) => (k in currentVars ? currentVars[k] : '{{' + k + '}}'));
      document.getElementById('compiled-output').textContent = rendered;
    }

    function renderVars() {
      const wrap = document.getElementById('vars-list');
      wrap.replaceChildren();
      const entries = Object.entries(currentVars);
      for (const [key, val] of entries) {
        const box = document.createElement('div');
        box.className = 'var-field';
        const lbl = document.createElement('label');
        lbl.textContent = '{{' + key + '}}';
        const inp = document.createElement('input');
        inp.value = String(val || '');
        inp.oninput = (e) => {
          currentVars[key] = e.target.value;
          updatePreview();
        };
        box.appendChild(lbl);
        box.appendChild(inp);
        wrap.appendChild(box);
      }
    }

    function renderPromptList() {
      const list = document.getElementById('prompt-list');
      list.replaceChildren();
      for (const p of allPrompts) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'prompt-item' + (selectedPrompt && selectedPrompt.id === p.id ? ' active' : '');
        btn.innerHTML = '<span class="prompt-item-title">' + p.title + '</span><span class="prompt-item-meta">' + p.model_hint + '</span>';
        btn.onclick = () => selectPrompt(p);
        list.appendChild(btn);
      }
    }

    function renderEvals() {
      const wrap = document.getElementById('eval-history');
      wrap.replaceChildren();
      for (const ev of allEvals) {
        const row = document.createElement('div');
        row.className = 'eval-row';
        row.innerHTML = '<div><strong>' + ev.prompt_title + '</strong> <span style="color:var(--muted);">· ' + ev.variables_summary + '</span></div><span style="font-family:var(--font-mono);color:var(--muted);">' + ev.latency_ms + 'ms</span>';
        wrap.appendChild(row);
      }
    }

    async function loadStudio() {
      const res = await fetch(resolveApiUrl('api/prompts'), { headers: { Accept: 'application/json' } });
      const data = await res.json();
      allPrompts = data.prompts || [];
      allEvals = data.evals || [];
      if (allPrompts.length > 0 && !selectedPrompt) selectPrompt(allPrompts[0]);
      else renderPromptList();
      renderEvals();
    }

    document.getElementById('tpl-input').addEventListener('input', updatePreview);
    document.getElementById('run-eval-btn').onclick = async () => {
      if (!selectedPrompt) return;
      const res = await fetch(resolveApiUrl('api/evals'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ promptId: selectedPrompt.id, vars: currentVars }),
      });
      const out = await res.json();
      if (out.evalRun) {
        document.getElementById('compiled-output').textContent = out.evalRun.output_preview;
        await loadStudio();
      }
    };

    loadStudio();
  </script>
</body>
</html>
`;

  const serverTestJs = `import test from 'node:test';
import assert from 'node:assert/strict';
import { listPrompts, renderPromptTemplate, runPromptEval } from './server.js';

test('prompt workbench interpolates variables and records eval runs in SQLite', () => {
  const prompts = listPrompts();
  assert.equal(prompts.length >= 2, true);
  assert.equal(renderPromptTemplate('Hello {{name}}', { name: 'Ada' }), 'Hello Ada');
  const run = runPromptEval(prompts[0].id, { audience: 'Admins', tone: 'Direct', changes: 'Filter fix' });
  assert.equal(run.prompt_id, prompts[0].id);
});
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'prompt-studio',
          version: '1.0.0',
          type: 'module',
          scripts: { start: 'node server.js', test: 'node --test server.test.js' },
        },
        null,
        2
      ),
    },
    { path: 'server.js', content: serverJs },
    { path: 'server.test.js', content: serverTestJs },
    { path: 'public/index.html', content: indexHtml },
    { path: 'public/manifest.json', content: manifestJson },
    { path: 'public/icon.svg', content: appIconSvg },
    { path: 'README.md', content: `# ${cleanName}\n\n${cleanGoal}\n\nPrompt library, template variables, and evaluation history persisted in SQLite.\n` },
  ];
}
