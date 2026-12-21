import { MOBILE_PWA_SEED_ENTRIES } from './seeds';

export function buildMobilePwaTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  serviceWorkerJs: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, serviceWorkerJs, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');
  const seedRowsInOrder = [...MOBILE_PWA_SEED_ENTRIES].sort((a, b) => a.id - b.id);
  const seedPayload = JSON.stringify(
    seedRowsInOrder.map((e) => ({
      title: e.title,
      notes: e.notes,
      category: e.category,
      priority: e.priority,
      completed: e.completed,
      created_at: e.created_at,
    }))
  );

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
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Ops',
    priority TEXT NOT NULL DEFAULT 'Normal',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
\`);

const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM entries').get();
if (!countRow || Number(countRow.cnt) === 0) {
  const initialSeeds = ${seedPayload};
  const ins = db.prepare('INSERT INTO entries (title, notes, category, priority, completed, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const row of initialSeeds) {
    ins.run(row.title, row.notes, row.category, row.priority, row.completed, row.created_at);
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 1024 * 1024) {
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
};

export function listEntries() {
  return db.prepare('SELECT id, title, notes, category, priority, completed, created_at FROM entries ORDER BY id DESC').all();
}

export function createEntry(title, notes = '', category = 'Ops', priority = 'Normal') {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Title is required.');
  const cleanCategory = ['Ops', 'Product', 'Setup', 'Personal'].includes(String(category)) ? String(category) : 'Ops';
  const cleanPriority = ['High', 'Normal', 'Low'].includes(String(priority)) ? String(priority) : 'Normal';
  const info = db.prepare('INSERT INTO entries (title, notes, category, priority, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
    cleanTitle,
    String(notes || '').trim(),
    cleanCategory,
    cleanPriority,
    new Date().toISOString()
  );
  return db.prepare('SELECT id, title, notes, category, priority, completed, created_at FROM entries WHERE id = ?').get(info.lastInsertRowid);
}

export function toggleEntry(id) {
  const info = db.prepare('UPDATE entries SET completed = CASE WHEN completed = 1 THEN 0 ELSE 1 END WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

export function deleteEntry(id) {
  const info = db.prepare('DELETE FROM entries WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

export const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', \`http://\${req.headers.host || '127.0.0.1'}\`);
  const p = urlObj.pathname;

  if (p === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, count: listEntries().length });
    return;
  }

  if (p === '/api/entries' && req.method === 'GET') {
    sendJson(res, 200, { entries: listEntries() });
    return;
  }
  if (p === '/api/entries' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const item = createEntry(body.title, body.notes, body.category, body.priority);
      sendJson(res, 201, { entry: item });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Failed' });
    }
    return;
  }
  if (p.startsWith('/api/entries/') && req.method === 'PATCH') {
    const id = Number(p.split('/').pop());
    if (!Number.isSafeInteger(id) || id <= 0) { sendJson(res, 400, { error: 'Invalid ID' }); return; }
    if (!toggleEntry(id)) { sendJson(res, 404, { error: 'Entry not found' }); return; }
    sendJson(res, 200, { ok: true });
    return;
  }
  if (p.startsWith('/api/entries/') && req.method === 'DELETE') {
    const id = Number(p.split('/').pop());
    if (!Number.isSafeInteger(id) || id <= 0) { sendJson(res, 400, { error: 'Invalid ID' }); return; }
    if (!deleteEntry(id)) { sendJson(res, 404, { error: 'Entry not found' }); return; }
    sendJson(res, 200, { ok: true });
    return;
  }

  const rel = p === '/' ? 'index.html' : p.replace(/^\\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
    return;
  }
  const fallback = path.join(PUBLIC_DIR, 'index.html');
  if (!fs.existsSync(fallback)) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(fallback).pipe(res);
});

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  server.listen(PORT, HOST, () => console.log(\`PWA listening on http://\${HOST}:\${PORT}\`));
}
`;

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${escapedName}</title>
  <link rel="manifest" href="manifest.json" />
  <meta name="theme-color" content="#0F766E" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F6F5F0;
      --surface: #FFFFFF;
      --surface-muted: #EFECE4;
      --border: #E2DFD5;
      --text: #161614;
      --muted: #5C5A53;
      --subtle: #807D74;
      --accent: #0F766E;
      --accent-hover: #0D5E57;
      --accent-soft: #E6F4F1;
      --danger: #B91C1C;
      --danger-border: #FECACA;
      --danger-bg: #FEF2F2;
      --radius-lg: 18px;
      --radius-md: 12px;
      --font-display: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: var(--font-body); -webkit-font-smoothing: antialiased; }
    button, input, select, textarea { font-family: inherit; }
    .tabular { font-variant-numeric: tabular-nums; }

    /* Mobile-first Top Header (<= 56px) */
    .mobile-topbar {
      position: sticky;
      top: 0;
      z-index: 30;
      height: 54px;
      padding: 0 16px;
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .brand-lockup { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .brand-mark {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      background: var(--accent);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .brand-name {
      margin: 0;
      font-family: var(--font-display);
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .header-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .progress-chip {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 500;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 40px;
      padding: 0 16px;
      border: 0;
      border-radius: 10px;
      background: var(--text);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background 150ms ease, transform 120ms ease;
    }
    .btn-primary:hover { background: #2D2D2A; }
    .btn-primary:active { transform: scale(0.98); }
    .btn-accent { background: var(--accent); color: #fff; }
    .btn-accent:hover { background: var(--accent-hover); }
    .btn-ghost {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 40px;
      padding: 0 14px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface);
      color: var(--text);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn-ghost:hover { background: var(--surface-muted); }

    /* Responsive App Shell: Mobile stack -> Desktop 2-column sidebar layout */
    .app-shell {
      max-width: 1120px;
      margin: 0 auto;
      padding: 12px 14px 76px;
      display: grid;
      grid-template-columns: 1fr;
      gap: 14px;
    }
    .desktop-rail { display: none; }
    @media (min-width: 860px) {
      .mobile-topbar { display: none; }
      .bottom-nav { display: none !important; }
      .app-shell {
        padding: 28px 28px 40px;
        grid-template-columns: 248px minmax(0, 1fr);
        gap: 28px;
        align-items: start;
      }
      .desktop-rail {
        display: flex;
        flex-direction: column;
        gap: 20px;
        position: sticky;
        top: 24px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: var(--radius-lg);
        padding: 18px;
      }
    }

    .rail-nav { display: flex; flex-direction: column; gap: 4px; }
    .rail-btn {
      width: 100%;
      min-height: 42px;
      padding: 0 12px;
      border: 0;
      border-radius: 10px;
      background: transparent;
      color: var(--muted);
      font-size: 13.5px;
      font-weight: 500;
      display: flex;
      align-items: center;
      justify-content: space-between;
      cursor: pointer;
      transition: background 150ms ease, color 150ms ease;
    }
    .rail-btn-left { display: inline-flex; align-items: center; gap: 10px; }
    .rail-btn:hover { background: var(--bg); color: var(--text); }
    .rail-btn[aria-current="page"] { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
    .rail-count { font-family: var(--font-mono); font-size: 11.5px; font-variant-numeric: tabular-nums; }
    .rail-divider { height: 1px; background: var(--border); margin: 2px 0; }
    .rail-caption { font-size: 11.5px; font-weight: 600; color: var(--subtle); padding: 0 12px; margin-bottom: 4px; }

    /* Main Content Stage */
    .main-stage { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .page-header { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 8px; }
    .page-title {
      margin: 0;
      font-family: var(--font-display);
      font-size: clamp(18px, 2.5vw, 24px);
      font-weight: 700;
      letter-spacing: -0.025em;
      text-wrap: balance;
    }
    .page-sub { margin: 2px 0 0; font-size: 12.5px; color: var(--muted); max-width: 58ch; line-height: 1.4; }

    /* KPI / Progress Strip */
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
    @media (min-width: 640px) {
      .summary-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    }
    .stat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 10px 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .stat-card.span-wide { display: none; }
    @media (min-width: 640px) { .stat-card.span-wide { display: flex; } }
    .stat-label { font-size: 11.5px; color: var(--muted); font-weight: 500; }
    .stat-value {
      margin-top: 2px;
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
      line-height: 1.1;
    }
    .stat-sub { margin-top: 2px; font-size: 11px; color: var(--subtle); font-variant-numeric: tabular-nums; }

    .ring-wrap { position: relative; width: 42px; height: 42px; flex-shrink: 0; display: grid; place-items: center; }
    .ring-wrap svg { transform: rotate(-90deg); width: 42px; height: 42px; }
    .ring-pct { position: absolute; font-family: var(--font-mono); font-size: 10px; font-weight: 600; color: var(--accent); font-variant-numeric: tabular-nums; }

    /* Search & Filter Toolbar */
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .search-box {
      position: relative;
      flex: 1 1 220px;
      min-width: 0;
    }
    .search-icon {
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--subtle);
      pointer-events: none;
    }
    .search-input {
      width: 100%;
      min-height: 44px;
      padding: 0 12px 0 36px;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface);
      color: var(--text);
      font-size: 14px;
    }
    .search-input:focus { outline: 2px solid rgba(15, 118, 110, 0.2); border-color: var(--accent); }
    .seg-bar {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      background: var(--surface-muted);
      border-radius: var(--radius-md);
      overflow-x: auto;
      max-width: 100%;
    }
    .seg-btn {
      min-height: 36px;
      padding: 0 12px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: var(--muted);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 140ms ease, color 140ms ease;
    }
    .seg-btn[aria-pressed="true"] {
      background: var(--surface);
      color: var(--text);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
    }

    /* Task List Card */
    .list-surface {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      overflow: hidden;
    }
    .entry-row {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      padding: 14px 16px;
      border-bottom: 1px solid var(--border);
      transition: background 140ms ease;
    }
    .entry-row:last-child { border-bottom: 0; }
    .entry-row:hover { background: #FAF9F6; }
    .check-btn {
      width: 44px;
      height: 44px;
      margin: -6px 0 -6px -8px;
      border: 0;
      background: transparent;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      color: var(--subtle);
    }
    .check-circle {
      width: 22px;
      height: 22px;
      border-radius: 999px;
      border: 1.75px solid #B8B4A9;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: all 150ms ease;
    }
    .check-btn[aria-checked="true"] .check-circle {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .entry-body { flex: 1; min-width: 0; }
    .entry-title {
      font-size: 14.5px;
      font-weight: 600;
      color: var(--text);
      line-height: 1.35;
      word-break: break-word;
    }
    .entry-row.is-done .entry-title { text-decoration: line-through; color: var(--subtle); }
    .entry-notes { margin: 4px 0 0; font-size: 13px; color: var(--muted); line-height: 1.45; }
    .entry-meta {
      margin-top: 6px;
      font-size: 12px;
      color: var(--subtle);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .priority-high { color: #B45309; font-weight: 600; }
    .delete-btn {
      width: 44px;
      height: 44px;
      margin: -6px -8px -6px 0;
      border: 0;
      border-radius: 10px;
      background: transparent;
      color: var(--subtle);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: color 140ms ease, background 140ms ease;
    }
    .delete-btn:hover { color: var(--danger); background: var(--danger-bg); }

    /* Insights View */
    .insights-grid { display: grid; grid-template-columns: 1fr; gap: 12px; }
    @media (min-width: 640px) { .insights-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .insight-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 16px;
    }
    .insight-title { margin: 0 0 12px; font-size: 14px; font-weight: 600; }
    .bar-row { margin-bottom: 10px; }
    .bar-row:last-child { margin-bottom: 0; }
    .bar-head { display: flex; justify-content: space-between; font-size: 12.5px; color: var(--muted); margin-bottom: 5px; font-variant-numeric: tabular-nums; }
    .bar-track { height: 7px; border-radius: 999px; background: var(--surface-muted); overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; background: var(--accent); transition: width 240ms ease; }

    /* Error & Empty States */
    .err-banner {
      padding: 12px 14px;
      border-radius: var(--radius-md);
      background: var(--danger-bg);
      border: 1px solid var(--danger-border);
      color: var(--danger);
      font-size: 13px;
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .empty-state {
      padding: 36px 20px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .empty-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: var(--bg);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    /* Mobile Fixed Bottom Navigation (<= 60px, 4 Icon+Caption Tabs) */
    .bottom-nav {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      z-index: 40;
      height: 60px;
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(12px);
      border-top: 1px solid var(--border);
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      align-items: center;
    }
    .tab-item {
      height: 100%;
      min-height: 44px;
      border: 0;
      background: transparent;
      color: var(--subtle);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      padding: 0 4px;
    }
    .tab-item[aria-current="page"] { color: var(--accent); font-weight: 600; }
    .tab-item.tab-cta { color: var(--text); font-weight: 600; }

    /* Slide-Up Bottom Sheet / Modal Composer */
    .sheet-backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      background: rgba(22, 22, 20, 0.48);
      backdrop-filter: blur(2px);
      display: none;
      align-items: flex-end;
      justify-content: center;
    }
    .sheet-backdrop.open { display: flex; }
    @media (min-width: 640px) {
      .sheet-backdrop { align-items: center; padding: 16px; }
    }
    .sheet-panel {
      width: 100%;
      max-width: 460px;
      background: var(--surface);
      border-radius: 22px 22px 0 0;
      padding: 12px 20px 24px;
      box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.14);
    }
    @media (min-width: 640px) {
      .sheet-panel { border-radius: 20px; padding: 20px 22px; box-shadow: 0 20px 44px rgba(0, 0, 0, 0.18); }
    }
    .sheet-handle { width: 40px; height: 4px; border-radius: 999px; background: var(--border); margin: 0 auto 12px; }
    @media (min-width: 640px) { .sheet-handle { display: none; } }
    .field { margin-bottom: 12px; }
    .field label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 5px; }
    .field input, .field select, .field textarea {
      width: 100%;
      min-height: 44px;
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
    }
    .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .sheet-actions { display: flex; gap: 10px; margin-top: 16px; }
    .sheet-actions button { flex: 1; min-height: 44px; }
  </style>
</head>
<body>
  <header class="mobile-topbar">
    <div class="brand-lockup">
      <span class="brand-mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
      </span>
      <h1 class="brand-name">${escapedName}</h1>
    </div>
    <div class="header-actions">
      <span id="mobile-progress" class="progress-chip">0/0</span>
      <button type="button" id="mobile-add-btn" class="btn-primary btn-accent" style="min-height:36px;padding:0 12px;font-size:12.5px;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        <span>Add</span>
      </button>
    </div>
  </header>

  <div class="app-shell">
    <aside class="desktop-rail" aria-label="Workspace navigation">
      <div class="brand-lockup">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        </span>
        <span class="brand-name">${escapedName}</span>
      </div>

      <button type="button" id="desktop-add-btn" class="btn-primary btn-accent" style="width:100%;min-height:44px;">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
        <span>New Entry</span>
      </button>

      <div class="rail-nav" role="navigation" aria-label="Views">
        <div class="rail-caption">Views</div>
        <button type="button" class="rail-btn" data-view="today" aria-current="page">
          <span class="rail-btn-left">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            <span>Today</span>
          </span>
          <span class="rail-count" id="rail-count-today">0</span>
        </button>
        <button type="button" class="rail-btn" data-view="done">
          <span class="rail-btn-left">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/></svg>
            <span>Completed</span>
          </span>
          <span class="rail-count" id="rail-count-done">0</span>
        </button>
        <button type="button" class="rail-btn" data-view="insights">
          <span class="rail-btn-left">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>
            <span>Insights</span>
          </span>
          <span class="rail-count" id="rail-pct">0%</span>
        </button>
      </div>

      <div class="rail-divider"></div>

      <div class="rail-nav" id="desktop-cat-nav" aria-label="Category filters">
        <div class="rail-caption">Categories</div>
      </div>
    </aside>

    <main class="main-stage">
      <div class="page-header">
        <div>
          <h2 id="view-heading" class="page-title">Today&apos;s Check-Ins</h2>
          <p class="page-sub">${escapedGoal}</p>
        </div>
        <span id="status-summary" class="progress-chip">Loading...</span>
      </div>

      <section class="summary-grid" aria-label="Daily progress summary">
        <div class="stat-card">
          <div>
            <div class="stat-label">Completion</div>
            <div id="kpi-done" class="stat-value">0 / 0</div>
            <div class="stat-sub">Synced locally</div>
          </div>
          <div class="ring-wrap" aria-hidden="true">
            <svg width="48" height="48" viewBox="0 0 48 48">
              <circle cx="24" cy="24" r="19" fill="none" stroke="#E2DFD5" stroke-width="4.5" />
              <circle id="ring-stroke" cx="24" cy="24" r="19" fill="none" stroke="#0F766E" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="119.38" stroke-dashoffset="119.38" />
            </svg>
            <span id="ring-pct" class="ring-pct">0%</span>
          </div>
        </div>
        <div class="stat-card">
          <div>
            <div class="stat-label">Open Items</div>
            <div id="kpi-open" class="stat-value">0</div>
            <div id="kpi-high" class="stat-sub">0 high priority</div>
          </div>
        </div>
        <div class="stat-card span-wide">
          <div>
            <div class="stat-label">Categories Active</div>
            <div id="kpi-cats" class="stat-value">0</div>
            <div class="stat-sub">Offline-ready storage</div>
          </div>
        </div>
      </section>

      <div id="err" class="err-banner" role="alert">
        <span id="err-text"></span>
        <button type="button" id="retry-btn" class="btn-ghost" style="min-height:32px;padding:0 10px;font-size:12px;">Retry</button>
      </div>

      <div id="tasks-controls" class="toolbar">
        <div class="search-box">
          <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/></svg>
          <input id="search-input" class="search-input" type="search" placeholder="Search tasks or notes..." aria-label="Search tasks or notes" />
        </div>
        <div id="filter-bar" class="seg-bar" role="group" aria-label="Filter entries">
          <button type="button" class="seg-btn" data-cat="All" aria-pressed="true">All</button>
          <button type="button" class="seg-btn" data-cat="Ops" aria-pressed="false">Ops</button>
          <button type="button" class="seg-btn" data-cat="Product" aria-pressed="false">Product</button>
          <button type="button" class="seg-btn" data-cat="Setup" aria-pressed="false">Setup</button>
          <button type="button" class="seg-btn" data-cat="Personal" aria-pressed="false">Personal</button>
        </div>
      </div>

      <section id="list" class="list-surface" aria-label="Entries list"></section>
      <section id="insights-view" class="insights-grid" style="display:none;" aria-label="Completion insights"></section>
    </main>
  </div>

  <nav class="bottom-nav" aria-label="Mobile bottom navigation">
    <button type="button" class="tab-item" data-view="today" aria-current="page">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
      <span>Today</span>
    </button>
    <button type="button" class="tab-item" data-view="done">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 12l2 2 4-4"/></svg>
      <span>Done</span>
    </button>
    <button type="button" class="tab-item" data-view="insights">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>
      <span>Insights</span>
    </button>
    <button type="button" id="nav-new-btn" class="tab-item tab-cta">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>
      <span>New</span>
    </button>
  </nav>

  <div id="compose-sheet" class="sheet-backdrop" role="dialog" aria-modal="true" aria-labelledby="sheet-heading">
    <div class="sheet-panel">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <h3 id="sheet-heading" style="margin:0;font-family:var(--font-display);font-size:17px;font-weight:700;">New Entry</h3>
        <button type="button" id="close-sheet-btn" class="btn-ghost" style="min-height:36px;padding:0 10px;" aria-label="Close">Close</button>
      </div>
      <form id="new-form">
        <div class="field">
          <label for="entry-title">Title</label>
          <input id="entry-title" placeholder="e.g. Confirm field delivery receipt" required />
        </div>
        <div class="field">
          <label for="entry-notes">Notes (optional)</label>
          <input id="entry-notes" placeholder="Add context or next steps..." />
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="entry-category">Category</label>
            <select id="entry-category">
              <option value="Ops">Ops</option>
              <option value="Product">Product</option>
              <option value="Setup">Setup</option>
              <option value="Personal">Personal</option>
            </select>
          </div>
          <div class="field">
            <label for="entry-priority">Priority</label>
            <select id="entry-priority">
              <option value="Normal">Normal</option>
              <option value="High">High</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>
        <div class="sheet-actions">
          <button type="button" id="cancel-sheet-btn" class="btn-ghost">Cancel</button>
          <button type="submit" class="btn-primary btn-accent">Save Entry</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    let allEntries = [];
    let currentView = 'today';
    let activeCategory = 'All';
    let searchQuery = '';

    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      if (/\\/preview\\/[^/]+$/.test(p)) return p + '/' + clean;
      return clean;
    }

    function showError(msg) {
      const box = document.getElementById('err');
      const txt = document.getElementById('err-text');
      if (!msg) { box.style.display = 'none'; txt.textContent = ''; return; }
      txt.textContent = msg;
      box.style.display = 'flex';
    }

    async function reqJson(url, opts = {}) {
      const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
      const res = await fetch(resolveApiUrl(url), Object.assign({ credentials: 'same-origin' }, opts, { headers }));
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('Server returned unexpected content (' + (ct || 'HTTP ' + res.status) + ').');
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
      return data;
    }

    function openSheet() {
      document.getElementById('compose-sheet').classList.add('open');
      setTimeout(() => document.getElementById('entry-title').focus(), 40);
    }

    function closeSheet() {
      document.getElementById('compose-sheet').classList.remove('open');
    }

    function formatShortTime(iso) {
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return 'Today';
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      } catch {
        return 'Today';
      }
    }

    function updateNavigationState() {
      document.querySelectorAll('[data-view]').forEach((btn) => {
        btn.setAttribute('aria-current', btn.dataset.view === currentView ? 'page' : 'false');
      });
      const heading = document.getElementById('view-heading');
      if (currentView === 'done') heading.textContent = 'Completed Entries';
      else if (currentView === 'insights') heading.textContent = 'Workspace Insights';
      else heading.textContent = "Today's Check-Ins";

      const isInsights = currentView === 'insights';
      document.getElementById('tasks-controls').style.display = isInsights ? 'none' : 'flex';
      document.getElementById('list').style.display = isInsights ? 'none' : 'block';
      document.getElementById('insights-view').style.display = isInsights ? 'grid' : 'none';
    }

    function renderDesktopCategories() {
      const wrap = document.getElementById('desktop-cat-nav');
      if (!wrap) return;
      wrap.replaceChildren();
      const cap = document.createElement('div');
      cap.className = 'rail-caption';
      cap.textContent = 'Categories';
      wrap.appendChild(cap);

      const cats = ['All', 'Ops', 'Product', 'Setup', 'Personal'];
      for (const cat of cats) {
        const count = cat === 'All' ? allEntries.length : allEntries.filter((e) => (e.category || 'Ops') === cat).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rail-btn';
        if (activeCategory === cat) btn.setAttribute('aria-current', 'page');
        const left = document.createElement('span');
        left.textContent = cat;
        const cnt = document.createElement('span');
        cnt.className = 'rail-count';
        cnt.textContent = String(count);
        btn.appendChild(left);
        btn.appendChild(cnt);
        btn.onclick = () => {
          activeCategory = cat;
          if (currentView === 'insights') currentView = 'today';
          render();
        };
        wrap.appendChild(btn);
      }
    }

    function renderInsights() {
      const container = document.getElementById('insights-view');
      container.replaceChildren();
      const cats = ['Ops', 'Product', 'Setup', 'Personal'];
      const total = allEntries.length || 1;

      const catCard = document.createElement('div');
      catCard.className = 'insight-card';
      const ch = document.createElement('h3');
      ch.className = 'insight-title';
      ch.textContent = 'Completion by Category';
      catCard.appendChild(ch);

      for (const cat of cats) {
        const items = allEntries.filter((e) => (e.category || 'Ops') === cat);
        const done = items.filter((e) => Boolean(e.completed)).length;
        const pct = items.length ? Math.round((done / items.length) * 100) : 0;
        const row = document.createElement('div');
        row.className = 'bar-row';
        const head = document.createElement('div');
        head.className = 'bar-head';
        head.innerHTML = '<span>' + cat + '</span><span>' + done + ' / ' + items.length + ' (' + pct + '%)</span>';
        const track = document.createElement('div');
        track.className = 'bar-track';
        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = pct + '%';
        track.appendChild(fill);
        row.appendChild(head);
        row.appendChild(track);
        catCard.appendChild(row);
      }

      const prioCard = document.createElement('div');
      prioCard.className = 'insight-card';
      const ph = document.createElement('h3');
      ph.className = 'insight-title';
      ph.textContent = 'Priority Distribution';
      prioCard.appendChild(ph);

      for (const prio of ['High', 'Normal', 'Low']) {
        const count = allEntries.filter((e) => (e.priority || 'Normal') === prio).length;
        const pct = Math.round((count / total) * 100);
        const row = document.createElement('div');
        row.className = 'bar-row';
        const head = document.createElement('div');
        head.className = 'bar-head';
        head.innerHTML = '<span>' + prio + ' priority</span><span>' + count + ' items</span>';
        const track = document.createElement('div');
        track.className = 'bar-track';
        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = pct + '%';
        if (prio === 'High') fill.style.background = '#B45309';
        track.appendChild(fill);
        row.appendChild(head);
        row.appendChild(track);
        prioCard.appendChild(row);
      }

      container.appendChild(catCard);
      container.appendChild(prioCard);
    }

    function render() {
      updateNavigationState();
      renderDesktopCategories();

      const total = allEntries.length;
      const doneCount = allEntries.filter((e) => Boolean(e.completed)).length;
      const openEntries = allEntries.filter((e) => !e.completed);
      const highOpenCount = openEntries.filter((e) => e.priority === 'High').length;
      const pct = total ? Math.round((doneCount / total) * 100) : 0;
      const catSet = new Set(allEntries.map((e) => e.category || 'Ops'));

      document.getElementById('status-summary').textContent = doneCount + ' of ' + total + ' done';
      document.getElementById('mobile-progress').textContent = doneCount + '/' + total;
      document.getElementById('kpi-done').textContent = doneCount + ' / ' + total;
      document.getElementById('kpi-open').textContent = String(openEntries.length);
      document.getElementById('kpi-high').textContent = highOpenCount + ' high priority';
      document.getElementById('kpi-cats').textContent = String(catSet.size);
      document.getElementById('ring-pct').textContent = pct + '%';
      document.getElementById('rail-pct').textContent = pct + '%';
      document.getElementById('rail-count-today').textContent = String(total);
      document.getElementById('rail-count-done').textContent = String(doneCount);

      const circumference = 119.38;
      document.getElementById('ring-stroke').style.strokeDashoffset = String(circumference - (circumference * pct) / 100);

      document.querySelectorAll('#filter-bar .seg-btn').forEach((btn) => {
        btn.setAttribute('aria-pressed', btn.dataset.cat === activeCategory ? 'true' : 'false');
      });

      if (currentView === 'insights') {
        renderInsights();
        return;
      }

      const q = searchQuery.trim().toLowerCase();
      const filtered = allEntries.filter((item) => {
        if (currentView === 'done' && !item.completed) return false;
        if (activeCategory !== 'All' && (item.category || 'Ops') !== activeCategory) return false;
        if (q) {
          const hay = ((item.title || '') + ' ' + (item.notes || '') + ' ' + (item.category || '')).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const list = document.getElementById('list');
      list.replaceChildren();

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        const icon = document.createElement('div');
        icon.className = 'empty-icon';
        icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>';
        const msg = document.createElement('div');
        msg.style.fontWeight = '600';
        msg.style.fontSize = '14px';
        msg.textContent = total === 0 ? 'No check-ins recorded yet' : 'No matching entries';
        const sub = document.createElement('div');
        sub.style.fontSize = '12.5px';
        sub.style.color = 'var(--muted)';
        sub.textContent = total === 0 ? 'Add your first mobile task or field note.' : 'Try clearing your search or category filter.';
        const cta = document.createElement('button');
        cta.type = 'button';
        cta.className = 'btn-primary btn-accent';
        cta.textContent = total === 0 ? 'Add First Entry' : 'Clear Filters';
        cta.onclick = () => {
          if (total === 0) openSheet();
          else {
            activeCategory = 'All';
            searchQuery = '';
            document.getElementById('search-input').value = '';
            render();
          }
        };
        empty.appendChild(icon);
        empty.appendChild(msg);
        empty.appendChild(sub);
        empty.appendChild(cta);
        list.appendChild(empty);
        return;
      }

      for (const item of filtered) {
        const row = document.createElement('div');
        row.className = 'entry-row' + (item.completed ? ' is-done' : '');

        const checkBtn = document.createElement('button');
        checkBtn.type = 'button';
        checkBtn.className = 'check-btn';
        checkBtn.setAttribute('role', 'checkbox');
        checkBtn.setAttribute('aria-checked', item.completed ? 'true' : 'false');
        checkBtn.setAttribute('aria-label', (item.completed ? 'Reopen ' : 'Complete ') + item.title);
        const circle = document.createElement('span');
        circle.className = 'check-circle';
        if (item.completed) {
          circle.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
        }
        checkBtn.appendChild(circle);
        checkBtn.onclick = async () => {
          try {
            await reqJson('api/entries/' + item.id, { method: 'PATCH' });
            await loadEntries();
          } catch (err) { showError(err.message); }
        };

        const body = document.createElement('div');
        body.className = 'entry-body';
        const title = document.createElement('div');
        title.className = 'entry-title';
        title.textContent = item.title;
        body.appendChild(title);

        if (item.notes) {
          const p = document.createElement('p');
          p.className = 'entry-notes';
          p.textContent = item.notes;
          body.appendChild(p);
        }

        const meta = document.createElement('div');
        meta.className = 'entry-meta';
        const catSpan = document.createElement('span');
        catSpan.textContent = item.category || 'Ops';
        const sep1 = document.createElement('span');
        sep1.textContent = '·';
        const prioSpan = document.createElement('span');
        prioSpan.textContent = (item.priority || 'Normal') + ' priority';
        if (item.priority === 'High' && !item.completed) prioSpan.className = 'priority-high';
        const sep2 = document.createElement('span');
        sep2.textContent = '·';
        const dateSpan = document.createElement('span');
        dateSpan.textContent = formatShortTime(item.created_at);
        meta.appendChild(catSpan);
        meta.appendChild(sep1);
        meta.appendChild(prioSpan);
        meta.appendChild(sep2);
        meta.appendChild(dateSpan);
        body.appendChild(meta);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'delete-btn';
        delBtn.setAttribute('aria-label', 'Delete ' + item.title);
        delBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
        delBtn.onclick = async () => {
          try {
            await reqJson('api/entries/' + item.id, { method: 'DELETE' });
            await loadEntries();
          } catch (err) { showError(err.message); }
        };

        row.appendChild(checkBtn);
        row.appendChild(body);
        row.appendChild(delBtn);
        list.appendChild(row);
      }
    }

    async function loadEntries() {
      showError('');
      try {
        const data = await reqJson('api/entries');
        allEntries = data.entries || [];
        render();
      } catch (err) {
        showError(err.message || 'Unable to load entries.');
      }
    }

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentView = btn.dataset.view || 'today';
        render();
      });
    });

    document.querySelectorAll('#filter-bar .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCategory = btn.dataset.cat || 'All';
        render();
      });
    });

    document.getElementById('search-input').addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      render();
    });

    document.getElementById('mobile-add-btn').addEventListener('click', openSheet);
    document.getElementById('desktop-add-btn').addEventListener('click', openSheet);
    document.getElementById('nav-new-btn').addEventListener('click', openSheet);
    document.getElementById('close-sheet-btn').addEventListener('click', closeSheet);
    document.getElementById('cancel-sheet-btn').addEventListener('click', closeSheet);
    document.getElementById('retry-btn').addEventListener('click', () => loadEntries());
    document.getElementById('compose-sheet').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeSheet();
    });

    document.getElementById('new-form').onsubmit = async (ev) => {
      ev.preventDefault();
      showError('');
      const t = document.getElementById('entry-title');
      const n = document.getElementById('entry-notes');
      const c = document.getElementById('entry-category');
      const p = document.getElementById('entry-priority');
      try {
        await reqJson('api/entries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: t.value, notes: n.value, category: c.value, priority: p.value }),
        });
        t.value = '';
        n.value = '';
        closeSheet();
        if (currentView === 'insights') currentView = 'today';
        await loadEntries();
      } catch (err) {
        showError(err.message || 'Unable to save entry.');
      }
    };

    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => undefined);
    loadEntries();
  </script>
</body>
</html>
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'mobile-pwa',
          version: '1.0.0',
          type: 'module',
          scripts: { start: 'node server.js', test: 'node --test server.test.js' },
        },
        null,
        2
      ),
    },
    { path: 'server.js', content: serverJs },
    {
      path: 'server.test.js',
      content: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { createEntry, deleteEntry, listEntries, toggleEntry } from './server.js';\n\ntest('mobile entries CRUD updates SQLite rows', () => {\n  const initial = listEntries();\n  assert.ok(Array.isArray(initial) && initial.length >= 1);\n  const created = createEntry('Verify offline sync', 'QA check', 'Ops', 'High');\n  assert.equal(created.title, 'Verify offline sync');\n  assert.equal(created.category, 'Ops');\n  assert.equal(toggleEntry(created.id), true);\n  assert.equal(deleteEntry(created.id), true);\n});\n`,
    },
    { path: 'public/index.html', content: indexHtml },
    { path: 'public/manifest.json', content: manifestJson },
    { path: 'public/sw.js', content: serviceWorkerJs },
    { path: 'public/icon.svg', content: appIconSvg },
    { path: 'README.md', content: `# ${cleanName}\n\n${cleanGoal}\n\nIncludes responsive desktop/mobile layout, 4-tab bottom navigation, slide-up composer, SVG progress tracking, offline service worker, and Node 22 \`node:sqlite\` persistence.\n` },
  ];
}
