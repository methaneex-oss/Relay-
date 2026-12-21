import { SAAS_SEED_ORDERS, SAAS_SEED_PLANS } from './seeds';

export function buildSaasBillingTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');
  const plansSeedPayload = JSON.stringify(
    SAAS_SEED_PLANS.map((p) => ({
      id: p.id,
      name: p.name,
      price_cents: p.price_cents,
      interval: p.interval,
      tagline: p.tagline,
      features_json: JSON.stringify(p.features),
    }))
  );
  const ordersSeedPayload = JSON.stringify(
    [...SAAS_SEED_ORDERS]
      .sort((a, b) => a.id - b.id)
      .map((o) => ({
        customer_email: o.customer_email,
        plan_id: o.plan_id,
        amount_cents: o.amount_cents,
        status: o.status,
        stripe_session_id: o.stripe_session_id,
        created_at: o.created_at,
      }))
  );

  const saasServerJs = `import crypto from 'node:crypto';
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

const db = new DatabaseSync(DB_PATH);
db.exec(\`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    interval TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    features_json TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_email TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL,
    stripe_session_id TEXT,
    created_at TEXT NOT NULL
  );
\`);

const planCount = db.prepare('SELECT COUNT(*) AS cnt FROM plans').get();
if (!planCount || Number(planCount.cnt) === 0) {
  const seedPlans = ${plansSeedPayload};
  const insPlan = db.prepare('INSERT INTO plans (id, name, price_cents, interval, tagline, features_json) VALUES (?, ?, ?, ?, ?, ?)');
  for (const pl of seedPlans) {
    insPlan.run(pl.id, pl.name, pl.price_cents, pl.interval, pl.tagline, pl.features_json);
  }
}

const orderCount = db.prepare('SELECT COUNT(*) AS cnt FROM orders').get();
if (!orderCount || Number(orderCount.cnt) === 0) {
  const seedOrders = ${ordersSeedPayload};
  const insOrd = db.prepare('INSERT INTO orders (customer_email, plan_id, amount_cents, status, stripe_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  for (const ord of seedOrders) {
    insOrd.run(ord.customer_email, ord.plan_id, ord.amount_cents, ord.status, ord.stripe_session_id, ord.created_at);
  }
}

export function listPlans() {
  return db.prepare('SELECT * FROM plans ORDER BY price_cents ASC').all().map((row) => ({
    ...row,
    features: (() => {
      try { return JSON.parse(String(row.features_json || '[]')); }
      catch { return []; }
    })(),
  }));
}

export function listOrders() {
  return db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 20').all();
}

export function verifyStripeSignature(rawBody, signatureHeader, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !signatureHeader) return false;
  const parts = String(signatureHeader).split(',').map((s) => s.trim());
  const timestampStr = parts.find((p) => p.startsWith('t='))?.slice(2);
  const v1Sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || v1Sigs.length === 0) return false;
  if (Math.abs(nowSec - timestamp) > 300) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(\`\${timestampStr}.\${rawBody}\`).digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  return v1Sigs.some((sigHex) => {
    try {
      const actualBuf = Buffer.from(sigHex, 'hex');
      return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
    } catch {
      return false;
    }
  });
}

export function applyStripeWebhookEvent(event) {
  const eventType = String(event?.type || '');
  const sessionId = event?.data?.object?.id ? String(event.data.object.id) : null;
  if (!sessionId) {
    return { handled: false, updated: 0, sessionId: null };
  }
  if (eventType === 'checkout.session.completed') {
    const info = db.prepare("UPDATE orders SET status = 'paid' WHERE stripe_session_id = ?").run(sessionId);
    return { handled: true, updated: Number(info.changes), sessionId };
  }
  if (eventType === 'checkout.session.expired') {
    const info = db.prepare("UPDATE orders SET status = 'expired' WHERE stripe_session_id = ?").run(sessionId);
    return { handled: true, updated: Number(info.changes), sessionId };
  }
  return { handled: false, updated: 0, sessionId };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readRawBody(req) {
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
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readBody(req) {
  const raw = await readRawBody(req);
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error('Invalid JSON');
  }
}

export const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', \`http://\${req.headers.host || '127.0.0.1'}\`);
  const p = urlObj.pathname;

  if (p === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      webhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
    });
    return;
  }

  if (p === '/api/config-status' && req.method === 'GET') {
    sendJson(res, 200, {
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      webhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
      plans: listPlans(),
      orders: listOrders(),
    });
    return;
  }

  if (p === '/api/checkout' && req.method === 'POST') {
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    if (!stripeKey) {
      sendJson(res, 503, { error: 'Add STRIPE_SECRET_KEY in App Runtime Secrets before processing live payments.' });
      return;
    }
    try {
      const body = await readBody(req);
      const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(String(body.planId || 'starter'));
      const email = String(body.email || '').trim().toLowerCase();
      if (!plan || !email.includes('@')) {
        sendJson(res, 400, { error: 'Valid planId and customer email required.' });
        return;
      }
      const params = new URLSearchParams({
        mode: 'payment',
        customer_email: email,
        success_url: String(body.returnUrl || 'http://127.0.0.1:3000/?paid=1'),
        cancel_url: String(body.returnUrl || 'http://127.0.0.1:3000/?canceled=1'),
        'line_items[0][price_data][currency]': 'usd',
        'line_items[0][price_data][product_data][name]': String(plan.name),
        'line_items[0][price_data][unit_amount]': String(plan.price_cents),
        'line_items[0][quantity]': '1',
      });
      const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: \`Bearer \${stripeKey}\`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      const session = await stripeRes.json();
      if (!stripeRes.ok) {
        sendJson(res, stripeRes.status, { error: session?.error?.message || 'Stripe checkout failed.' });
        return;
      }
      db.prepare('INSERT INTO orders (customer_email, plan_id, amount_cents, status, stripe_session_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        email,
        String(plan.id),
        Number(plan.price_cents),
        'pending',
        String(session.id || ''),
        new Date().toISOString()
      );
      sendJson(res, 201, { checkoutUrl: session.url, sessionId: session.id });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Checkout error' });
    }
    return;
  }

  if (p === '/api/webhook' && req.method === 'POST') {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) {
      sendJson(res, 503, { error: 'Add STRIPE_WEBHOOK_SECRET in App Runtime Secrets before accepting webhooks.' });
      return;
    }
    try {
      const rawBody = await readRawBody(req);
      const sigHeader = req.headers['stripe-signature'];
      if (!verifyStripeSignature(rawBody, sigHeader, webhookSecret)) {
        sendJson(res, 400, { error: 'Invalid Stripe webhook signature.' });
        return;
      }
      const event = JSON.parse(rawBody || '{}');
      const result = applyStripeWebhookEvent(event);
      sendJson(res, 200, { received: true, ...result });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid webhook payload' });
    }
    return;
  }

  const rel = p === '/' ? 'index.html' : p.replace(/^\\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (full.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    res.writeHead(200, { 'Content-Type': full.endsWith('.json') ? 'application/json' : full.endsWith('.svg') ? 'image/svg+xml' : 'text/html; charset=utf-8' });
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
  server.listen(PORT, HOST, () => console.log(\`SaaS app listening on http://\${HOST}:\${PORT}\`));
}
`;

  const saasHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedName}</title>
  <link rel="manifest" href="manifest.json" />
  <meta name="theme-color" content="#111827" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #FAFAFA;
      --surface: #FFFFFF;
      --surface-alt: #F4F4F5;
      --border: #E4E4E7;
      --text: #111827;
      --muted: #52525B;
      --subtle: #71717A;
      --accent: #047857;
      --accent-hover: #065F46;
      --warn: #B45309;
      --danger: #B91C1C;
      --font-display: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-body); background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased; }
    button, input { font-family: inherit; }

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
    .brand-title { font-family: var(--font-display); font-size: 16px; font-weight: 700; letter-spacing: -0.02em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .status-line { font-size: 12.5px; font-weight: 500; color: var(--muted); white-space: nowrap; }

    .shell { max-width: 1120px; margin: 0 auto; padding: 14px 18px 40px; display: flex; flex-direction: column; gap: 12px; }
    .hero-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; }
    .hero-title { margin: 0; font-family: var(--font-display); font-size: clamp(19px, 2.4vw, 24px); font-weight: 700; letter-spacing: -0.025em; }
    .hero-sub { margin: 2px 0 0; font-size: 12.5px; color: var(--muted); max-width: 62ch; }

    .summary-bar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px;
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 10px 14px;
      font-size: 12.5px; font-variant-numeric: tabular-nums;
    }
    .sum-group { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
    .sum-item { color: var(--muted); }
    .sum-item strong { color: var(--text); font-family: var(--font-display); font-size: 14px; }
    .notice-bar { font-size: 12px; color: var(--muted); }

    .checkout-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .email-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .email-wrap { flex: 1 1 240px; max-width: 380px; }
    .email-wrap label { display: block; font-size: 11.5px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
    .email-wrap input {
      width: 100%;
      min-height: 38px;
      padding: 0 12px;
      border: 1px solid var(--border);
      border-radius: 9px;
      background: var(--bg);
      color: var(--text);
      font-size: 13.5px;
    }

    .plans-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 560px) { .plans-grid { grid-template-columns: 1fr; } }
    .plan-card {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
    }
    .plan-card.recommended { background: var(--surface); border-color: var(--text); box-shadow: 0 6px 20px rgba(17, 24, 39, 0.06); }
    .plan-kicker { font-size: 11px; font-weight: 600; color: var(--accent); margin-bottom: 2px; }
    .plan-name { margin: 0; font-family: var(--font-display); font-size: 16px; font-weight: 700; }
    .plan-desc { margin: 3px 0 0; font-size: 12.5px; color: var(--muted); line-height: 1.35; }
    .plan-price { margin-top: 8px; font-family: var(--font-display); font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .plan-price span { font-size: 12.5px; font-weight: 500; color: var(--subtle); }
    .feature-list { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-direction: column; gap: 6px; }
    .feature-list li { display: flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--text); }
    .feature-list svg { color: var(--accent); flex-shrink: 0; }
    .btn-checkout {
      width: 100%;
      min-height: 40px;
      border: 0;
      border-radius: 10px;
      background: var(--text);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 140ms ease;
    }
    .plan-card.recommended .btn-checkout { background: var(--accent); }
    .plan-card.recommended .btn-checkout:hover { background: var(--accent-hover); }
    .btn-checkout:hover { background: #27272A; }

    /* Ledger Section */
    .ledger-panel { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; overflow: hidden; }
    .ledger-head {
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .seg-bar { display: inline-flex; flex-wrap: wrap; gap: 3px; padding: 3px; background: var(--surface-alt); border-radius: 9px; }
    .seg-btn {
      min-height: 32px;
      padding: 0 11px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--muted);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    .seg-btn[aria-pressed="true"] { background: var(--surface); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05); }

    .order-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    .order-row:last-child { border-bottom: 0; }
    .order-id { font-family: var(--font-mono); font-size: 12px; color: var(--subtle); }
    .order-status-paid { color: var(--accent); font-weight: 600; }
    .order-status-pending { color: var(--warn); font-weight: 600; }
    .order-status-expired { color: var(--danger); font-weight: 600; }

    .err { padding: 11px 14px; border-radius: 10px; background: #FEF2F2; border: 1px solid #FECACA; color: var(--danger); font-size: 13px; display: none; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>
        </span>
        <span class="brand-title">${escapedName}</span>
      </div>
      <div id="top-stripe-state" class="status-line">Checking billing...</div>
    </div>
  </header>

  <main class="shell">
    <div class="hero-head">
      <div>
        <h1 class="hero-title">Subscriptions &amp; Billing</h1>
        <p class="hero-sub">${escapedGoal}</p>
      </div>
      <span id="orders-count" style="font-size:12px;color:var(--subtle);font-variant-numeric:tabular-nums;">0 orders</span>
    </div>

    <section class="summary-bar" aria-label="Billing overview">
      <div class="sum-group">
        <span class="sum-item">Settled <strong id="kpi-revenue">$0.00</strong></span>
        <span class="sum-item">Plans <strong id="kpi-plans">0</strong></span>
        <span class="sum-item">Orders <strong id="kpi-orders">0</strong></span>
      </div>
      <div id="notice" class="notice-bar">Checking Stripe configuration...</div>
    </section>

    <div id="err" class="err" role="alert"></div>

    <section class="checkout-panel" aria-label="Subscription plans">
      <div id="plans" class="plans-grid"></div>
      <div class="email-bar">
        <div class="email-wrap">
          <label for="cust-email">Customer billing email</label>
          <input id="cust-email" type="email" value="alex@company.com" placeholder="customer@company.com" />
        </div>
        <div style="font-size:12px;color:var(--subtle);">Monthly billing · USD · Instant webhook sync</div>
      </div>
    </section>

    <section class="ledger-panel" aria-label="Orders Ledger">
      <div class="ledger-head">
        <strong style="font-size:15px;font-family:var(--font-display);">Orders Ledger</strong>
        <div id="order-filters" class="seg-bar" role="group" aria-label="Filter orders by status">
          <button type="button" class="seg-btn" data-status="all" aria-pressed="true">All</button>
          <button type="button" class="seg-btn" data-status="paid" aria-pressed="false">Paid</button>
          <button type="button" class="seg-btn" data-status="pending" aria-pressed="false">Pending</button>
          <button type="button" class="seg-btn" data-status="expired" aria-pressed="false">Expired</button>
        </div>
      </div>
      <div id="orders-list"></div>
    </section>
  </main>

  <script>
    let allOrders = [];
    let statusFilter = 'all';

    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      return /\\/preview\\/[^/]+$/.test(p) ? p + '/' + clean : clean;
    }

    function showError(msg) {
      const box = document.getElementById('err');
      if (!msg) { box.style.display = 'none'; box.textContent = ''; return; }
      box.textContent = msg;
      box.style.display = 'block';
    }

    function renderOrders() {
      const countEl = document.getElementById('orders-count');
      const list = document.getElementById('orders-list');
      const filtered = statusFilter === 'all' ? allOrders : allOrders.filter((o) => o.status === statusFilter);
      countEl.textContent = allOrders.length + (allOrders.length === 1 ? ' order' : ' orders');
      list.replaceChildren();

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.style.padding = '28px 16px';
        empty.style.textAlign = 'center';
        empty.style.fontSize = '13px';
        empty.style.color = 'var(--muted)';
        empty.textContent = allOrders.length === 0 ? 'No orders recorded yet.' : 'No orders match this status filter.';
        list.appendChild(empty);
        return;
      }

      for (const ord of filtered) {
        const row = document.createElement('div');
        row.className = 'order-row';
        const left = document.createElement('div');
        left.style.display = 'flex';
        left.style.flexWrap = 'wrap';
        left.style.alignItems = 'center';
        left.style.gap = '8px';

        const idSpan = document.createElement('span');
        idSpan.className = 'order-id';
        idSpan.textContent = '#' + ord.id;
        const emailSpan = document.createElement('span');
        emailSpan.style.fontWeight = '600';
        emailSpan.textContent = ord.customer_email;
        const planSpan = document.createElement('span');
        planSpan.style.color = 'var(--muted)';
        planSpan.textContent = ord.plan_id === 'pro' ? 'Growth Plan' : 'Starter Plan';

        left.appendChild(idSpan);
        left.appendChild(emailSpan);
        left.appendChild(document.createTextNode('·'));
        left.appendChild(planSpan);

        const right = document.createElement('div');
        right.style.display = 'flex';
        right.style.alignItems = 'center';
        right.style.gap = '10px';
        const amt = document.createElement('strong');
        amt.textContent = '$' + (Number(ord.amount_cents || 0) / 100).toFixed(2);
        const st = document.createElement('span');
        st.textContent = ord.status.charAt(0).toUpperCase() + ord.status.slice(1);
        st.className = ord.status === 'paid' ? 'order-status-paid' : ord.status === 'expired' ? 'order-status-expired' : 'order-status-pending';

        right.appendChild(amt);
        right.appendChild(document.createTextNode('·'));
        right.appendChild(st);

        row.appendChild(left);
        row.appendChild(right);
        list.appendChild(row);
      }
    }

    async function init() {
      showError('');
      try {
        const res = await fetch(resolveApiUrl('api/config-status'), {
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
        });
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) {
          throw new Error('Unexpected response while loading billing status.');
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unable to load billing configuration');

        const plans = data.plans || [];
        allOrders = data.orders || [];
        const paidTotalCents = allOrders
          .filter((o) => o.status === 'paid')
          .reduce((sum, o) => sum + Number(o.amount_cents || 0), 0);

        document.getElementById('kpi-revenue').textContent = '$' + (paidTotalCents / 100).toFixed(2);
        document.getElementById('kpi-plans').textContent = String(plans.length);
        document.getElementById('kpi-orders').textContent = String(allOrders.length);

        const topState = document.getElementById('top-stripe-state');
        topState.textContent = data.stripeConfigured ? 'Stripe Checkout active' : 'Setup required';

        const notice = document.getElementById('notice');
        notice.textContent = data.stripeConfigured
          ? 'Stripe Checkout active · Webhook ' + (data.webhookConfigured ? 'verified ready' : 'secret missing')
          : 'Add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET in Runtime Secrets to enable live billing.';

        renderOrders();

        const plansEl = document.getElementById('plans');
        plansEl.replaceChildren();
        for (const pl of plans) {
          const isPro = pl.id === 'pro';
          const card = document.createElement('div');
          card.className = 'plan-card' + (isPro ? ' recommended' : '');

          const top = document.createElement('div');
          if (isPro) {
            const kicker = document.createElement('div');
            kicker.className = 'plan-kicker';
            kicker.textContent = 'Most Popular';
            top.appendChild(kicker);
          }
          const h = document.createElement('h2');
          h.className = 'plan-name';
          h.textContent = pl.name;
          const desc = document.createElement('p');
          desc.className = 'plan-desc';
          desc.textContent = pl.tagline || (isPro ? 'For scaling teams running live customer billing.' : 'For solo builders and early launches.');
          const price = document.createElement('div');
          price.className = 'plan-price';
          price.innerHTML = '$' + (pl.price_cents / 100).toFixed(0) + '<span> / ' + pl.interval + '</span>';

          const feats = Array.isArray(pl.features) && pl.features.length
            ? pl.features
            : isPro
            ? ['Unlimited seats', '250,000 API calls / mo', 'Signed webhook automation']
            : ['Up to 3 seats', '10,000 API calls / mo', 'SQLite order ledger'];

          const ul = document.createElement('ul');
          ul.className = 'feature-list';
          for (const f of feats) {
            const li = document.createElement('li');
            li.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
            const txt = document.createElement('span');
            txt.textContent = f;
            li.appendChild(txt);
            ul.appendChild(li);
          }

          top.appendChild(h);
          top.appendChild(desc);
          top.appendChild(price);
          top.appendChild(ul);

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn-checkout';
          btn.textContent = 'Subscribe to ' + pl.name;
          btn.onclick = async () => {
            showError('');
            const email = document.getElementById('cust-email').value;
            try {
              const outRes = await fetch(resolveApiUrl('api/checkout'), {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ planId: pl.id, email, returnUrl: window.location.href }),
              });
              const outCt = outRes.headers.get('content-type') || '';
              if (!outCt.includes('application/json')) throw new Error('Unexpected checkout response.');
              const out = await outRes.json();
              if (!outRes.ok) throw new Error(out.error || 'Unable to start checkout');
              if (out.checkoutUrl) window.location.href = out.checkoutUrl;
              else await init();
            } catch (err) {
              showError(err.message || 'Unable to start checkout');
            }
          };

          card.appendChild(top);
          card.appendChild(btn);
          plansEl.appendChild(card);
        }
      } catch (err) {
        showError(err.message || 'Unable to load billing workspace');
      }
    }

    document.querySelectorAll('#order-filters .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        statusFilter = btn.dataset.status || 'all';
        document.querySelectorAll('#order-filters .seg-btn').forEach((b) => {
          b.setAttribute('aria-pressed', b.dataset.status === statusFilter ? 'true' : 'false');
        });
        renderOrders();
      });
    });

    init();
  </script>
</body>
</html>
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'saas-app',
          version: '1.0.0',
          type: 'module',
          scripts: { start: 'node server.js', test: 'node --test server.test.js' },
        },
        null,
        2
      ),
    },
    { path: '.env.example', content: 'STRIPE_SECRET_KEY=\nSTRIPE_WEBHOOK_SECRET=\n' },
    { path: 'server.js', content: saasServerJs },
    {
      path: 'server.test.js',
      content: `import crypto from 'node:crypto';\nimport test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { listPlans, verifyStripeSignature } from './server.js';\n\ntest('listPlans returns configured pricing tiers', () => {\n  assert.equal(listPlans().length >= 2, true);\n});\n\ntest('verifyStripeSignature validates HMAC signatures and rejects tampering', () => {\n  const secret = 'whsec_test_secret';\n  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_test_1' } } });\n  const ts = 1700000000;\n  const sig = crypto.createHmac('sha256', secret).update(\`\${ts}.\${body}\`).digest('hex');\n  assert.equal(verifyStripeSignature(body, \`t=\${ts},v1=\${sig}\`, secret, ts + 10), true);\n  assert.equal(verifyStripeSignature(body + 'tamper', \`t=\${ts},v1=\${sig}\`, secret, ts + 10), false);\n});\n`,
    },
    { path: 'public/index.html', content: saasHtml },
    { path: 'public/manifest.json', content: manifestJson },
    { path: 'public/icon.svg', content: appIconSvg },
    { path: 'README.md', content: `# ${cleanName}\n\n${cleanGoal}\n\nConfigure \`STRIPE_SECRET_KEY\` and \`STRIPE_WEBHOOK_SECRET\` in Runtime Secrets before running live checkouts and webhooks.\n` },
  ];
}
