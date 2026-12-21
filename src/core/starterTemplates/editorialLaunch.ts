import { LAUNCH_SEED_SIGNUPS } from './seeds';

export function buildEditorialLaunchTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');
  const seedRows = JSON.stringify(LAUNCH_SEED_SIGNUPS);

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
  CREATE TABLE IF NOT EXISTS waitlist_signups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    team_size TEXT NOT NULL DEFAULT '2–10 builders',
    use_case TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
\`);

const cnt = db.prepare('SELECT COUNT(*) AS cnt FROM waitlist_signups').get();
if (!cnt || Number(cnt.cnt) === 0) {
  const ins = db.prepare('INSERT INTO waitlist_signups (name, email, team_size, use_case, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const row of ${seedRows}) {
    ins.run(row.name, row.email, row.team_size, row.use_case, row.created_at);
  }
}

export function listSignups() {
  return db.prepare('SELECT id, name, email, team_size, use_case, created_at FROM waitlist_signups ORDER BY id DESC LIMIT 25').all();
}

export function registerSignup(payload) {
  const name = String(payload?.name || '').trim();
  const email = String(payload?.email || '').trim().toLowerCase();
  const teamSize = String(payload?.teamSize || '2–10 builders').trim() || '2–10 builders';
  const useCase = String(payload?.useCase || '').trim();
  if (!name || !email.includes('@')) {
    throw new Error('Name and a valid work email are required.');
  }
  const existing = db.prepare('SELECT id FROM waitlist_signups WHERE email = ?').get(email);
  if (existing) {
    throw new Error('This email is already on the early-access list.');
  }
  const info = db.prepare('INSERT INTO waitlist_signups (name, email, team_size, use_case, created_at) VALUES (?, ?, ?, ?, ?)').run(
    name,
    email,
    teamSize,
    useCase,
    new Date().toISOString()
  );
  return db.prepare('SELECT id, name, email, team_size, use_case, created_at FROM waitlist_signups WHERE id = ?').get(info.lastInsertRowid);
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
    sendJson(res, 200, { ok: true, count: listSignups().length });
    return;
  }
  if (p === '/api/waitlist' && req.method === 'GET') {
    sendJson(res, 200, { signups: listSignups() });
    return;
  }
  if (p === '/api/waitlist' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const signup = registerSignup(body);
      sendJson(res, 201, { signup });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Unable to join waitlist' });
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
  server.listen(PORT, HOST, () => console.log(\`Launch site listening on http://\${HOST}:\${PORT}\`));
}
`;

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedName}</title>
  <link rel="manifest" href="manifest.json" />
  <meta name="theme-color" content="#0A0A0C" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Outfit:wght@500;600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #0A0A0C;
      --surface: #131317;
      --surface-alt: #1A1A20;
      --border: #272730;
      --ink: #F5F4EF;
      --muted: #A1A1AA;
      --accent: #EAB308;
      --accent-ink: #0A0A0C;
      --font-display: 'Outfit', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-sans: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-sans); background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    button, input, select { font-family: inherit; }

    .topbar {
      position: sticky; top: 0; z-index: 30;
      background: rgba(10, 10, 12, 0.9);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 1120px; margin: 0 auto; padding: 12px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand { font-family: var(--font-display); font-size: 18px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; }
    .top-nav { display: none; align-items: center; gap: 22px; }
    @media (min-width: 720px) { .top-nav { display: flex; } }
    .top-nav a { color: var(--muted); text-decoration: none; font-size: 13.5px; font-weight: 500; white-space: nowrap; }
    .top-nav a:hover { color: var(--ink); }
    .btn-cta {
      min-height: 38px; padding: 0 16px; border: 0; border-radius: 9px;
      background: var(--accent); color: var(--accent-ink); font-size: 13px; font-weight: 700;
      cursor: pointer; white-space: nowrap;
    }
    .btn-cta:hover { background: #FACC15; }

    .shell { max-width: 1120px; margin: 0 auto; padding: 28px 20px 56px; display: flex; flex-direction: column; gap: 28px; }
    .hero { display: grid; grid-template-columns: 1fr; gap: 20px; align-items: stretch; }
    @media (min-width: 840px) { .hero { grid-template-columns: 1.2fr 0.8fr; } }
    .hero-copy { display: flex; flex-direction: column; justify-content: center; gap: 14px; }
    .kicker { font-size: 12px; font-weight: 600; color: var(--accent); letter-spacing: 0.04em; text-transform: uppercase; }
    .headline { margin: 0; font-family: var(--font-display); font-size: clamp(28px, 4.2vw, 48px); font-weight: 700; line-height: 1.06; letter-spacing: -0.03em; text-wrap: balance; }
    .subcopy { margin: 0; font-size: 14.5px; color: var(--muted); line-height: 1.55; max-width: 54ch; }

    .proof-strip {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;
      border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); padding: 14px 0;
    }
    .proof-val { font-family: var(--font-display); font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .proof-lbl { font-size: 11.5px; color: var(--muted); margin-top: 2px; }

    .waitlist-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 20px;
      display: flex; flex-direction: column; justify-content: space-between; gap: 14px;
    }
    .field { margin-bottom: 10px; }
    .field label { display: block; font-size: 11.5px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
    .field input, .field select {
      width: 100%; min-height: 40px; padding: 0 12px; border: 1px solid var(--border);
      border-radius: 9px; background: var(--bg); color: var(--ink); font-size: 13.5px;
    }
    .bento { display: grid; grid-template-columns: 1fr; gap: 12px; }
    @media (min-width: 720px) { .bento { grid-template-columns: 1.4fr 1fr 1fr; } }
    .bento-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 18px;
      display: flex; flex-direction: column; justify-content: space-between; gap: 10px;
    }
    .bento-index { font-family: var(--font-mono); font-size: 11.5px; color: var(--accent); }
    .bento-title { margin: 0; font-family: var(--font-display); font-size: 17px; font-weight: 600; }
    .bento-text { margin: 0; font-size: 13px; color: var(--muted); line-height: 1.5; }

    .signups-list { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; }
    .signup-row { padding: 12px 16px; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; font-size: 13px; }
    .signup-row:last-child { border-bottom: 0; }
    .msg-ok { padding: 10px 12px; border-radius: 9px; background: rgba(22, 163, 74, 0.14); border: 1px solid rgba(34, 197, 94, 0.4); color: #86EFAC; font-size: 12.5px; }
    .msg-err { padding: 10px 12px; border-radius: 9px; background: rgba(220, 38, 38, 0.14); border: 1px solid rgba(248, 113, 113, 0.4); color: #FCA5A5; font-size: 12.5px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">${escapedName}</div>
      <nav class="top-nav" aria-label="Primary">
        <a href="#capabilities">Capabilities</a>
        <a href="#benchmarks">Benchmarks</a>
        <a href="#early-access">Early Access</a>
      </nav>
      <button type="button" id="scroll-waitlist" class="btn-cta">Request Access</button>
    </div>
  </header>

  <main class="shell">
    <section class="hero">
      <div class="hero-copy">
        <div class="kicker">Public Beta · Cohort 04</div>
        <h1 class="headline">Ship production web apps with design precision.</h1>
        <p class="subcopy">${escapedGoal}</p>
        <div id="benchmarks" class="proof-strip">
          <div><div class="proof-val">3.2×</div><div class="proof-lbl">Faster release cycles</div></div>
          <div><div class="proof-val">99.98%</div><div class="proof-lbl">Edge uptime SLA</div></div>
          <div><div id="waitlist-count" class="proof-val">0</div><div class="proof-lbl">Teams queued</div></div>
        </div>
      </div>

      <section id="early-access" class="waitlist-card" aria-label="Join waitlist">
        <div>
          <h2 style="margin:0;font-family:var(--font-display);font-size:19px;">Reserve Your Workspace</h2>
          <p style="margin:4px 0 0;font-size:12.5px;color:var(--muted);">Stored directly in SQLite with instant confirmation.</p>
        </div>
        <form id="waitlist-form">
          <div class="field">
            <label for="wl-name">Full name</label>
            <input id="wl-name" type="text" placeholder="Jordan Lee" required />
          </div>
          <div class="field">
            <label for="wl-email">Work email</label>
            <input id="wl-email" type="email" placeholder="jordan@company.com" required />
          </div>
          <div class="field">
            <label for="wl-size">Team size</label>
            <select id="wl-size">
              <option value="Solo founder">Solo founder</option>
              <option value="2–10 builders" selected>2–10 builders</option>
              <option value="10–50 engineers">10–50 engineers</option>
            </select>
          </div>
          <div id="wl-msg" style="margin-bottom:10px;"></div>
          <button type="submit" class="btn-cta" style="width:100%;min-height:42px;">Join Early Access</button>
        </form>
      </section>
    </section>

    <section id="capabilities" class="bento" aria-label="Core capabilities">
      <article class="bento-card">
        <span class="bento-index">01. Multi-Surface Layout</span>
        <h3 class="bento-title">Unified desktop and thumb-zone mobile ergonomics</h3>
        <p class="bento-text">Every route ships responsive typography, keyboard accessibility, and balanced grid rhythm without external UI clutter.</p>
      </article>
      <article class="bento-card">
        <span class="bento-index">02. Real Persistence</span>
        <h3 class="bento-title">Zero-config SQLite ledger</h3>
        <p class="bento-text">Signups, preferences, and audit events commit atomically to local SQLite from the very first request.</p>
      </article>
      <article class="bento-card">
        <span class="bento-index">03. Verified Delivery</span>
        <h3 class="bento-title">Built-in API &amp; test suite</h3>
        <p class="bento-text">Ships with Node test assertions covering validation, duplicate prevention, and HTTP health endpoints.</p>
      </article>
    </section>

    <section aria-label="Recent waitlist requests">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <h2 style="margin:0;font-family:var(--font-display);font-size:17px;">Recent Cohort Requests</h2>
        <span style="font-size:12px;color:var(--muted);">Live database feed</span>
      </div>
      <div id="signups-list" class="signups-list"></div>
    </section>
  </main>

  <script>
    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      return /\\/preview\\/[^/]+$/.test(p) ? p + '/' + clean : clean;
    }

    async function loadWaitlist() {
      const res = await fetch(resolveApiUrl('api/waitlist'), { headers: { Accept: 'application/json' } });
      const data = await res.json();
      const rows = data.signups || [];
      document.getElementById('waitlist-count').textContent = String(rows.length);

      const list = document.getElementById('signups-list');
      list.replaceChildren();
      for (const r of rows) {
        const row = document.createElement('div');
        row.className = 'signup-row';
        row.innerHTML = '<div><strong>' + r.name + '</strong> <span style="color:var(--muted);">· ' + r.email + '</span></div><div style="color:var(--muted);font-size:12px;">' + r.team_size + '</div>';
        list.appendChild(row);
      }
    }

    document.getElementById('scroll-waitlist').onclick = () => document.getElementById('wl-name').focus();
    document.getElementById('waitlist-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const box = document.getElementById('wl-msg');
      box.innerHTML = '';
      try {
        const res = await fetch(resolveApiUrl('api/waitlist'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            name: document.getElementById('wl-name').value,
            email: document.getElementById('wl-email').value,
            teamSize: document.getElementById('wl-size').value,
          }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Request failed');
        document.getElementById('wl-name').value = '';
        document.getElementById('wl-email').value = '';
        box.innerHTML = '<div class="msg-ok">Added ' + out.signup.email + ' to Cohort 04.</div>';
        await loadWaitlist();
      } catch (err) {
        box.innerHTML = '<div class="msg-err">' + (err.message || 'Unable to submit') + '</div>';
      }
    };

    loadWaitlist();
  </script>
</body>
</html>
`;

  const serverTestJs = `import test from 'node:test';
import assert from 'node:assert/strict';
import { listSignups, registerSignup } from './server.js';

test('waitlist registers unique signups and blocks duplicate emails', () => {
  const before = listSignups().length;
  const created = registerSignup({ name: 'Test User', email: 'unique-test@vesper.dev', teamSize: '2–10 builders' });
  assert.equal(created.email, 'unique-test@vesper.dev');
  assert.equal(listSignups().length, before + 1);
  assert.throws(() => registerSignup({ name: 'Test User', email: 'unique-test@vesper.dev' }));
});
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'launch-studio',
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
    { path: 'README.md', content: `# ${cleanName}\n\n${cleanGoal}\n\nDark-obsidian product launch site with bento capabilities, benchmarks, and SQLite waitlist.\n` },
  ];
}
