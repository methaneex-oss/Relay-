import { FULLSTACK_SEED_RECORDS } from './seeds';

export function buildFullstackAuthTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  serviceWorkerJs: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, serviceWorkerJs, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');
  const seedRowsInOrder = [...FULLSTACK_SEED_RECORDS].sort((a, b) => a.id - b.id);
  const seedPayload = JSON.stringify(
    seedRowsInOrder.map((r) => ({
      title: r.title,
      category: r.category,
      status: r.status,
      owner_email: r.owner_email,
      created_at: r.created_at,
    }))
  );

  const serverJs = `import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.resolve(ROOT_DIR, 'app.db');
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');
const TOKEN_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const db = new DatabaseSync(DB_PATH);
db.exec(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    status TEXT NOT NULL DEFAULT 'active',
    owner_email TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
\`);

const existingCount = db.prepare('SELECT COUNT(*) AS cnt FROM records').get();
if (!existingCount || Number(existingCount.cnt) === 0) {
  const seeds = ${seedPayload};
  const ins = db.prepare('INSERT INTO records (title, category, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)');
  for (const r of seeds) {
    ins.run(r.title, r.category, r.status, r.owner_email, r.created_at);
  }
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function signSession(user) {
  const payload = Buffer.from(JSON.stringify({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Date.now() + 86400_000,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return \`\${payload}.\${sig}\`;
}

function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function resolveRequestActor(req, urlObj) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const session = verifySession(auth.slice(7).trim());
    if (session) return { ...session, isPreviewImpersonation: false };
  }
  // Role preview works strictly inside Relay Preview Mode, never in production/hosted builds.
  if (process.env.RELAY_PREVIEW_MODE === '1' && process.env.NODE_ENV !== 'production') {
    const previewRole = (urlObj.searchParams.get('previewRole') || req.headers['x-relay-preview-role'] || '').toString().toLowerCase();
    if (previewRole === 'admin' || previewRole === 'user') {
      return {
        sub: \`preview_\${previewRole}\`,
        email: \`\${previewRole}@preview.local\`,
        name: previewRole === 'admin' ? 'Preview Admin' : 'Preview User',
        role: previewRole,
        isPreviewImpersonation: true,
      };
    }
  }
  return null;
}

function readJsonBody(req) {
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
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', \`http://\${req.headers.host || '127.0.0.1'}\`);
  const pathname = urlObj.pathname;

  if (pathname === '/api/health') {
    sendJson(res, 200, { ok: true, previewMode: process.env.RELAY_PREVIEW_MODE === '1' });
    return;
  }

  if (pathname === '/api/auth/status' && req.method === 'GET') {
    const userCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM users').get()?.cnt || 0);
    const actor = resolveRequestActor(req, urlObj);
    sendJson(res, 200, {
      hasUsers: userCount > 0,
      actor: actor ? { email: actor.email, name: actor.name, role: actor.role, isPreviewImpersonation: Boolean(actor.isPreviewImpersonation) } : null,
      previewMode: process.env.RELAY_PREVIEW_MODE === '1' && process.env.NODE_ENV !== 'production',
    });
    return;
  }

  if (pathname === '/api/auth/register' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim() || email.split('@')[0];
      const password = String(body.password || '');
      if (!email.includes('@') || password.length < 8) {
        sendJson(res, 400, { error: 'Valid email and password (8+ chars) required.' });
        return;
      }
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        sendJson(res, 409, { error: 'Account already exists for this email.' });
        return;
      }
      const userCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM users').get()?.cnt || 0);
      const role = userCount === 0 ? 'admin' : 'user';
      const id = \`usr_\${crypto.randomBytes(8).toString('hex')}\`;
      const { salt, hash } = hashPassword(password);
      db.prepare('INSERT INTO users (id, email, name, role, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id,
        email,
        name,
        role,
        hash,
        salt,
        new Date().toISOString()
      );
      const user = { id, email, name, role };
      sendJson(res, 201, { token: signSession(user), user });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Signup failed' });
    }
    return;
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!row || !verifyPassword(password, String(row.password_salt), String(row.password_hash))) {
        sendJson(res, 401, { error: 'Invalid email or password.' });
        return;
      }
      const user = { id: String(row.id), email: String(row.email), name: String(row.name), role: String(row.role) };
      sendJson(res, 200, { token: signSession(user), user });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Login failed' });
    }
    return;
  }

  if (pathname === '/api/records' && req.method === 'GET') {
    const actor = resolveRequestActor(req, urlObj);
    const rows = db.prepare('SELECT id, title, category, status, owner_email, created_at FROM records ORDER BY id DESC').all();
    sendJson(res, 200, { records: rows, authenticated: Boolean(actor) });
    return;
  }

  if (pathname === '/api/records' && req.method === 'POST') {
    const actor = resolveRequestActor(req, urlObj);
    if (!actor) {
      sendJson(res, 401, { error: 'Sign in or select a Preview Role to create records.' });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      const category = String(body.category || 'Operations').trim() || 'Operations';
      if (!title) {
        sendJson(res, 400, { error: 'Title is required.' });
        return;
      }
      const resInsert = db.prepare('INSERT INTO records (title, category, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)').run(
        title,
        category,
        'active',
        actor.email,
        new Date().toISOString()
      );
      const created = db.prepare('SELECT id, title, category, status, owner_email, created_at FROM records WHERE id = ?').get(resInsert.lastInsertRowid);
      sendJson(res, 201, { record: created });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Unable to create record' });
    }
    return;
  }

  if (pathname.startsWith('/api/records/') && req.method === 'PATCH') {
    const actor = resolveRequestActor(req, urlObj);
    if (!actor) {
      sendJson(res, 401, { error: 'Sign in to update record status.' });
      return;
    }
    const id = Number(pathname.split('/').pop());
    if (!Number.isSafeInteger(id) || id <= 0) {
      sendJson(res, 400, { error: 'Invalid record id.' });
      return;
    }
    const existing = db.prepare('SELECT status FROM records WHERE id = ?').get(id);
    if (!existing) {
      sendJson(res, 404, { error: 'Record not found.' });
      return;
    }
    const nextStatus = existing.status === 'active' ? 'pending' : existing.status === 'pending' ? 'archived' : 'active';
    db.prepare('UPDATE records SET status = ? WHERE id = ?').run(nextStatus, id);
    sendJson(res, 200, { ok: true, status: nextStatus });
    return;
  }

  if (pathname.startsWith('/api/records/') && req.method === 'DELETE') {
    const actor = resolveRequestActor(req, urlObj);
    if (!actor || actor.role !== 'admin') {
      sendJson(res, 403, { error: 'Admin role required to delete records.' });
      return;
    }
    const id = Number(pathname.split('/').pop());
    if (!Number.isSafeInteger(id) || id <= 0) {
      sendJson(res, 400, { error: 'Invalid record id.' });
      return;
    }
    db.prepare('DELETE FROM records WHERE id = ?').run(id);
    sendJson(res, 200, { ok: true });
    return;
  }

  const relFile = pathname === '/' ? 'index.html' : pathname.replace(/^\\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relFile);
  if (resolved.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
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
  server.listen(PORT, HOST, () => {
    console.log(\`Server listening on http://\${HOST}:\${PORT}\`);
  });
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
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F8FAFC;
      --surface: #FFFFFF;
      --surface-alt: #F1F5F9;
      --border: #E2E8F0;
      --text: #0F172A;
      --muted: #475569;
      --subtle: #64748B;
      --accent: #1D4ED8;
      --accent-hover: #1E40AF;
      --accent-soft: #EFF6FF;
      --ok: #15803D;
      --warn: #B45309;
      --danger: #B91C1C;
      --font-display: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-body); background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased; }
    button, input, select { font-family: inherit; }

    /* Top Bar Contract: Brand — Nav — Primary Action */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 30;
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 1120px;
      margin: 0 auto;
      padding: 12px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .brand-icon {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      background: var(--text);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .brand-title {
      font-family: var(--font-display);
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .top-nav { display: none; align-items: center; gap: 18px; }
    @media (min-width: 760px) { .top-nav { display: flex; } }
    .nav-link {
      border: 0;
      background: transparent;
      color: var(--muted);
      font-size: 13.5px;
      font-weight: 500;
      padding: 4px 0;
      cursor: pointer;
      white-space: nowrap;
      border-bottom: 2px solid transparent;
    }
    .nav-link.active { color: var(--text); font-weight: 600; border-bottom-color: var(--accent); }
    .top-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .actor-text { font-size: 12.5px; color: var(--muted); white-space: nowrap; display: none; }
    @media (min-width: 560px) { .actor-text { display: inline; } }

    .btn-primary {
      min-height: 40px;
      padding: 0 15px;
      border: 0;
      border-radius: 9px;
      background: var(--text);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .btn-primary:hover { background: #1E293B; }
    .btn-accent { background: var(--accent); }
    .btn-accent:hover { background: var(--accent-hover); }
    .btn-secondary {
      min-height: 40px;
      padding: 0 13px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: var(--surface);
      color: var(--text);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      white-space: nowrap;
    }
    .btn-secondary:hover { background: var(--surface-alt); }

    .shell { max-width: 1120px; margin: 0 auto; padding: 16px 16px 40px; display: flex; flex-direction: column; gap: 14px; }
    .hero-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 10px; }
    .hero-title { margin: 0; font-family: var(--font-display); font-size: clamp(19px, 2.4vw, 24px); font-weight: 700; letter-spacing: -0.025em; }
    .hero-sub { margin: 3px 0 0; font-size: 13px; color: var(--muted); max-width: 60ch; }

    /* Compact Inline Summary Strip */
    .summary-strip {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px 20px;
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
      padding: 10px 14px; font-size: 12.5px; font-variant-numeric: tabular-nums;
    }
    .sum-item { display: inline-flex; align-items: baseline; gap: 6px; color: var(--muted); }
    .sum-val { font-family: var(--font-display); font-size: 15px; font-weight: 700; color: var(--text); }

    /* Account Status Callout */
    .auth-bar {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 14px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 12.5px;
    }

    /* Main Panel & Controls */
    .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
    .panel-head {
      padding: 12px 14px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex: 1 1 100%; min-width: 0; }
    @media (min-width: 720px) { .toolbar { flex: 1 1 auto; } }
    .search-wrap { position: relative; flex: 1 1 180px; min-width: 0; max-width: 100%; }
    @media (min-width: 600px) { .search-wrap { max-width: 280px; } }
    .search-wrap svg { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--subtle); pointer-events: none; }
    .search-wrap input {
      width: 100%;
      min-height: 38px;
      padding: 0 12px 0 34px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
    }
    .seg-bar { display: flex; flex-wrap: wrap; gap: 3px; padding: 3px; background: var(--surface-alt); border-radius: 9px; max-width: 100%; }
    .seg-btn {
      min-height: 34px;
      padding: 0 10px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }
    .seg-btn[aria-pressed="true"] { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05); }

    /* Inline Composer Drawer */
    .composer-strip {
      padding: 12px 14px;
      border-bottom: 1px solid var(--border);
      background: var(--bg);
      display: none;
    }
    .composer-strip.open { display: block; }
    .composer-form { display: flex; flex-wrap: wrap; gap: 8px; }
    .composer-form input, .composer-form select {
      min-height: 40px;
      padding: 0 12px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: var(--surface);
      color: var(--text);
      font-size: 13.5px;
    }

    /* Record Rows */
    .record-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 14px;
      border-bottom: 1px solid var(--border);
      transition: background 140ms ease;
    }
    .record-row:last-child { border-bottom: 0; }
    .record-row:hover { background: #F8FAFC; }
    .record-left { display: flex; align-items: flex-start; gap: 10px; min-width: 0; flex: 1 1 220px; }
    .record-icon {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      background: var(--surface-alt);
      color: var(--text);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
    }
    .record-title { font-size: 14px; font-weight: 600; color: var(--text); word-break: break-word; }
    .record-meta { margin-top: 2px; font-size: 12px; color: var(--subtle); display: flex; flex-wrap: wrap; gap: 6px; font-variant-numeric: tabular-nums; }
    .status-active { color: var(--ok); font-weight: 600; }
    .status-pending { color: var(--warn); font-weight: 600; }
    .record-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .icon-btn {
      min-height: 34px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface);
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .icon-btn:hover { background: var(--surface-alt); color: var(--text); }
    .icon-btn.danger:hover { border-color: #FECACA; background: #FEF2F2; color: var(--danger); }

    .err { margin: 12px 14px 0; padding: 10px 12px; border-radius: 9px; background: #FEF2F2; border: 1px solid #FECACA; color: var(--danger); font-size: 13px; display: none; }

    /* Auth Modal */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      background: rgba(15, 23, 42, 0.5);
      backdrop-filter: blur(2px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal-backdrop.open { display: flex; }
    .modal-card {
      width: 100%;
      max-width: 420px;
      background: var(--surface);
      border-radius: 18px;
      padding: 20px;
      box-shadow: 0 20px 44px rgba(15, 23, 42, 0.22);
    }
    .field { margin-bottom: 12px; }
    .field label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 5px; }
    .field input { width: 100%; min-height: 42px; padding: 0 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--bg); font-size: 14px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        </span>
        <span class="brand-title">${escapedName}</span>
      </div>
      <nav class="top-nav" aria-label="Category views">
        <button type="button" class="nav-link active" data-cat-nav="All">Workspace</button>
        <button type="button" class="nav-link" data-cat-nav="Operations">Operations</button>
        <button type="button" class="nav-link" data-cat-nav="Finance">Finance</button>
        <button type="button" class="nav-link" data-cat-nav="Security">Security</button>
      </nav>
      <div class="top-actions">
        <span id="actor-badge" class="actor-text">Guest</span>
        <button type="button" id="top-cta-btn" class="btn-primary btn-accent">Sign In</button>
      </div>
    </div>
  </header>

  <main class="shell">
    <div class="hero-head">
      <div>
        <h1 class="hero-title">Workspace Records</h1>
        <p class="hero-sub">${escapedGoal}</p>
      </div>
      <span id="records-count" style="font-size:12px;color:var(--subtle);font-variant-numeric:tabular-nums;">0 items</span>
    </div>

    <section class="summary-strip" aria-label="Workspace overview">
      <div class="sum-item"><span id="kpi-total" class="sum-val">0</span><span>records</span></div>
      <div class="sum-item"><span id="kpi-active" class="sum-val">0</span><span>active</span></div>
      <div class="sum-item"><span id="kpi-pending" class="sum-val">0</span><span>pending review</span></div>
      <div class="sum-item" style="margin-left:auto;">Role: <strong id="kpi-role" style="color:var(--text);">Guest</strong> <span id="kpi-role-note" style="display:none;"></span></div>
    </section>

    <section class="panel" aria-label="Records directory">
      <div class="panel-head">
        <div class="toolbar">
          <div class="search-wrap">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/></svg>
            <input id="rec-search" type="search" placeholder="Search records or owners..." aria-label="Search records" />
          </div>
          <div id="cat-filters" class="seg-bar" role="group" aria-label="Filter by category">
            <button type="button" class="seg-btn" data-cat="All" aria-pressed="true">All</button>
            <button type="button" class="seg-btn" data-cat="Operations" aria-pressed="false">Operations</button>
            <button type="button" class="seg-btn" data-cat="Finance" aria-pressed="false">Finance</button>
            <button type="button" class="seg-btn" data-cat="Product" aria-pressed="false">Product</button>
            <button type="button" class="seg-btn" data-cat="Security" aria-pressed="false">Security</button>
          </div>
        </div>
        <button type="button" id="toggle-add-btn" class="btn-primary" style="display:none;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span>New Record</span>
        </button>
      </div>

      <div id="add-drawer" class="composer-strip">
        <form id="add-record-form" class="composer-form">
          <input id="rec-title" type="text" placeholder="Record title (e.g. Monthly Security Audit)" required style="flex:2 1 220px;" />
          <select id="rec-cat" aria-label="Category" style="flex:1 1 130px;">
            <option value="Operations">Operations</option>
            <option value="Finance">Finance</option>
            <option value="Product">Product</option>
            <option value="Security">Security</option>
          </select>
          <button type="submit" class="btn-primary btn-accent">Create Record</button>
        </form>
      </div>

      <div id="records-error" class="err"></div>
      <div id="records-list"></div>
    </section>

    <section id="auth-card" class="auth-bar"></section>
  </main>

  <div id="auth-modal" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
    <div class="modal-card">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <h2 id="auth-modal-title" style="margin:0;font-family:var(--font-display);font-size:18px;font-weight:700;">Sign In</h2>
        <button type="button" id="close-auth-btn" class="btn-secondary" style="min-height:34px;padding:0 10px;">Close</button>
      </div>
      <form id="auth-modal-form">
        <div id="auth-name-wrap" class="field" style="display:none;">
          <label for="auth-name">Full name</label>
          <input id="auth-name" type="text" placeholder="Alex Rivera" />
        </div>
        <div class="field">
          <label for="auth-email">Work email</label>
          <input id="auth-email" type="email" placeholder="you@company.com" required />
        </div>
        <div class="field">
          <label for="auth-pass">Password</label>
          <input id="auth-pass" type="password" placeholder="Minimum 8 characters" required />
        </div>
        <div id="auth-modal-err" class="err" style="margin:0 0 12px;"></div>
        <div style="display:flex;gap:8px;">
          <button type="submit" id="auth-submit-btn" class="btn-primary btn-accent" style="flex:1;justify-content:center;">Sign In</button>
          <button type="button" id="auth-switch-btn" class="btn-secondary">Create account</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    const qs = new URLSearchParams(window.location.search);
    const previewRole = qs.get('previewRole') || '';
    let authToken = null;
    let currentActor = null;
    let hasWorkspaceUsers = false;
    let authMode = 'login';
    let allRecords = [];
    let activeCategory = 'All';
    let searchQuery = '';

    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      const base = /\\/preview\\/[^/]+$/.test(p) ? p + '/' + clean : clean;
      if (!previewRole) return base;
      const sep = base.includes('?') ? '&' : '?';
      return base + sep + 'previewRole=' + encodeURIComponent(previewRole);
    }

    async function reqJson(url, opts = {}) {
      const headers = Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' }, opts.headers || {});
      if (authToken) headers.Authorization = 'Bearer ' + authToken;
      if (previewRole) headers['x-relay-preview-role'] = previewRole;
      const res = await fetch(resolveApiUrl(url), Object.assign({ credentials: 'same-origin' }, opts, { headers }));
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('Unexpected server response (' + (ct || res.status) + ').');
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Request failed');
      return data;
    }

    function openAuthModal(modeOverride) {
      if (modeOverride) authMode = modeOverride;
      else if (!hasWorkspaceUsers) authMode = 'register';
      const title = document.getElementById('auth-modal-title');
      const nameWrap = document.getElementById('auth-name-wrap');
      const nameInput = document.getElementById('auth-name');
      const submitBtn = document.getElementById('auth-submit-btn');
      const switchBtn = document.getElementById('auth-switch-btn');
      const errBox = document.getElementById('auth-modal-err');
      errBox.style.display = 'none';

      if (authMode === 'register') {
        title.textContent = !hasWorkspaceUsers ? 'Create Initial Admin Account' : 'Create Account';
        nameWrap.style.display = 'block';
        nameInput.required = true;
        submitBtn.textContent = 'Create Account';
        switchBtn.textContent = 'Sign in instead';
        switchBtn.style.display = hasWorkspaceUsers ? 'inline-flex' : 'none';
      } else {
        title.textContent = 'Sign In';
        nameWrap.style.display = 'none';
        nameInput.required = false;
        submitBtn.textContent = 'Sign In';
        switchBtn.textContent = 'Create account';
        switchBtn.style.display = 'inline-flex';
      }
      document.getElementById('auth-modal').classList.add('open');
    }

    function renderAuth(hasUsers) {
      hasWorkspaceUsers = Boolean(hasUsers);
      const card = document.getElementById('auth-card');
      const badge = document.getElementById('actor-badge');
      const topCta = document.getElementById('top-cta-btn');
      const addToggle = document.getElementById('toggle-add-btn');
      const kpiRole = document.getElementById('kpi-role');
      const kpiRoleNote = document.getElementById('kpi-role-note');
      card.replaceChildren();

      if (currentActor) {
        badge.textContent = currentActor.name + ' · ' + currentActor.role;
        kpiRole.textContent = currentActor.role.charAt(0).toUpperCase() + currentActor.role.slice(1);
        kpiRoleNote.textContent = currentActor.role === 'admin' ? 'Create, update & delete' : 'Create & update records';
        addToggle.style.display = 'inline-flex';
        topCta.textContent = 'New Record';
        topCta.onclick = () => {
          document.getElementById('add-drawer').classList.toggle('open');
          document.getElementById('rec-title').focus();
        };

        const info = document.createElement('span');
        info.style.color = 'var(--muted)';
        info.textContent = currentActor.isPreviewImpersonation
          ? 'Preview session active as ' + currentActor.role + ' (' + currentActor.email + ')'
          : 'Authenticated as ' + currentActor.email + ' (' + currentActor.role + ' role)';
        card.appendChild(info);

        if (!currentActor.isPreviewImpersonation) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-secondary';
          btn.style.minHeight = '34px';
          btn.textContent = 'Sign out';
          btn.onclick = () => { authToken = null; loadState(); };
          card.appendChild(btn);
        }
        return;
      }

      badge.textContent = 'Guest';
      kpiRole.textContent = 'Guest';
      kpiRoleNote.textContent = 'Read-only access';
      addToggle.style.display = 'none';
      document.getElementById('add-drawer').classList.remove('open');
      topCta.textContent = !hasUsers ? 'Create Admin' : 'Sign In';
      topCta.onclick = () => openAuthModal(!hasUsers ? 'register' : 'login');

      const info = document.createElement('span');
      info.style.color = 'var(--muted)';
      info.textContent = !hasUsers
        ? 'No users registered yet. Create the initial Admin account to manage workspace records.'
        : 'Viewing read-only directory. Sign in to add or update workspace records.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary btn-accent';
      btn.style.minHeight = '34px';
      btn.textContent = !hasUsers ? 'Create Initial Admin' : 'Sign In';
      btn.onclick = () => openAuthModal(!hasUsers ? 'register' : 'login');
      card.appendChild(info);
      card.appendChild(btn);
    }

    function renderRecords() {
      const list = document.getElementById('records-list');
      const countEl = document.getElementById('records-count');

      document.getElementById('kpi-total').textContent = String(allRecords.length);
      document.getElementById('kpi-active').textContent = String(allRecords.filter((r) => r.status === 'active').length);
      document.getElementById('kpi-pending').textContent = String(allRecords.filter((r) => r.status === 'pending').length);

      document.querySelectorAll('#cat-filters .seg-btn').forEach((b) => {
        b.setAttribute('aria-pressed', b.dataset.cat === activeCategory ? 'true' : 'false');
      });
      document.querySelectorAll('[data-cat-nav]').forEach((b) => {
        b.classList.toggle('active', b.dataset.catNav === activeCategory);
      });

      const q = searchQuery.trim().toLowerCase();
      const filtered = allRecords.filter((r) => {
        if (activeCategory !== 'All' && r.category !== activeCategory) return false;
        if (q && !(r.title + ' ' + r.category + ' ' + r.owner_email).toLowerCase().includes(q)) return false;
        return true;
      });

      countEl.textContent = filtered.length + ' of ' + allRecords.length + ' items';
      list.replaceChildren();

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.style.padding = '32px 16px';
        empty.style.textAlign = 'center';
        empty.style.fontSize = '13px';
        empty.style.color = 'var(--muted)';
        empty.textContent = 'No records match this filter.';
        list.appendChild(empty);
        return;
      }

      for (const r of filtered) {
        const row = document.createElement('div');
        row.className = 'record-row';

        const left = document.createElement('div');
        left.className = 'record-left';
        const icon = document.createElement('span');
        icon.className = 'record-icon';
        icon.textContent = (r.category || 'G').slice(0, 2).toUpperCase();
        const textWrap = document.createElement('div');
        textWrap.style.minWidth = '0';
        const title = document.createElement('div');
        title.className = 'record-title';
        title.textContent = r.title;
        const meta = document.createElement('div');
        meta.className = 'record-meta';

        const catEl = document.createElement('span');
        catEl.textContent = r.category;
        const statusEl = document.createElement('span');
        statusEl.textContent = r.status;
        if (r.status === 'active') statusEl.className = 'status-active';
        else if (r.status === 'pending') statusEl.className = 'status-pending';
        const ownerEl = document.createElement('span');
        ownerEl.textContent = r.owner_email;

        meta.appendChild(catEl);
        meta.appendChild(document.createTextNode('·'));
        meta.appendChild(statusEl);
        meta.appendChild(document.createTextNode('·'));
        meta.appendChild(ownerEl);
        textWrap.appendChild(title);
        textWrap.appendChild(meta);
        left.appendChild(icon);
        left.appendChild(textWrap);
        row.appendChild(left);

        const actions = document.createElement('div');
        actions.className = 'record-actions';

        if (currentActor) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'icon-btn';
          toggle.textContent = r.status === 'active' ? 'Mark Pending' : r.status === 'pending' ? 'Archive' : 'Reactivate';
          toggle.onclick = async () => {
            const errEl = document.getElementById('records-error');
            errEl.style.display = 'none';
            try {
              await reqJson('api/records/' + r.id, { method: 'PATCH' });
              await loadState();
            } catch (err) {
              errEl.textContent = err.message || 'Unable to update status';
              errEl.style.display = 'block';
            }
          };
          actions.appendChild(toggle);
        }

        if (currentActor && currentActor.role === 'admin') {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'icon-btn danger';
          del.textContent = 'Delete';
          del.onclick = async () => {
            const errEl = document.getElementById('records-error');
            errEl.style.display = 'none';
            try {
              await reqJson('api/records/' + r.id, { method: 'DELETE' });
              await loadState();
            } catch (err) {
              errEl.textContent = err.message || 'Unable to delete record';
              errEl.style.display = 'block';
            }
          };
          actions.appendChild(del);
        }

        if (actions.childNodes.length > 0) row.appendChild(actions);
        list.appendChild(row);
      }
    }

    async function loadState() {
      const status = await reqJson('api/auth/status');
      currentActor = status.actor;
      renderAuth(status.hasUsers);

      const data = await reqJson('api/records');
      allRecords = data.records || [];
      renderRecords();
    }

    document.getElementById('toggle-add-btn').onclick = () => {
      document.getElementById('add-drawer').classList.toggle('open');
      document.getElementById('rec-title').focus();
    };
    document.getElementById('close-auth-btn').onclick = () => document.getElementById('auth-modal').classList.remove('open');
    document.getElementById('auth-switch-btn').onclick = () => openAuthModal(authMode === 'register' ? 'login' : 'register');
    document.getElementById('auth-modal').onclick = (e) => {
      if (e.target === e.currentTarget) document.getElementById('auth-modal').classList.remove('open');
    };

    document.getElementById('auth-modal-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const errBox = document.getElementById('auth-modal-err');
      errBox.style.display = 'none';
      try {
        const out = await reqJson(authMode === 'register' ? 'api/auth/register' : 'api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: document.getElementById('auth-email').value,
            password: document.getElementById('auth-pass').value,
            name: document.getElementById('auth-name').value || '',
          }),
        });
        authToken = out.token;
        document.getElementById('auth-modal').classList.remove('open');
        await loadState();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.style.display = 'block';
      }
    };

    document.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => { activeCategory = btn.dataset.cat || 'All'; renderRecords(); });
    });
    document.querySelectorAll('[data-cat-nav]').forEach((btn) => {
      btn.addEventListener('click', () => { activeCategory = btn.dataset.catNav || 'All'; renderRecords(); });
    });
    document.getElementById('rec-search').addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      renderRecords();
    });

    document.getElementById('add-record-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const errEl = document.getElementById('records-error');
      errEl.style.display = 'none';
      const titleInput = document.getElementById('rec-title');
      const catInput = document.getElementById('rec-cat');
      try {
        await reqJson('api/records', {
          method: 'POST',
          body: JSON.stringify({ title: titleInput.value, category: catInput.value }),
        });
        titleInput.value = '';
        document.getElementById('add-drawer').classList.remove('open');
        await loadState();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = 'block';
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => undefined);
    }
    loadState().catch((e) => {
      const errEl = document.getElementById('records-error');
      errEl.textContent = e.message;
      errEl.style.display = 'block';
    });
  </script>
</body>
</html>
`;

  const serverTestJs = `import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from './server.js';

test('scrypt password hashing verifies valid passwords and rejects wrong ones', () => {
  const { salt, hash } = hashPassword('correct-horse-battery');
  assert.equal(verifyPassword('correct-horse-battery', salt, hash), true);
  assert.equal(verifyPassword('wrong-password', salt, hash), false);
});
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'starter-app',
          version: '1.0.0',
          type: 'module',
          scripts: {
            start: 'node server.js',
            test: 'node --test server.test.js',
          },
        },
        null,
        2
      ),
    },
    { path: 'server.js', content: serverJs },
    { path: 'server.test.js', content: serverTestJs },
    { path: 'public/index.html', content: indexHtml },
    { path: 'public/manifest.json', content: manifestJson },
    { path: 'public/sw.js', content: serviceWorkerJs },
    { path: 'public/icon.svg', content: appIconSvg },
    {
      path: 'README.md',
      content: `# ${cleanName}\n\n${cleanGoal}\n\nIncludes Node 22 HTTP server, \`node:sqlite\` (\`app.db\`), first-run admin signup, role-based actions, and PWA manifest.\n`,
    },
  ];
}
