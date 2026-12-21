import { ECOMMERCE_SEED_ORDERS, ECOMMERCE_SEED_PRODUCTS } from './seeds';

export function buildEcommerceStoreTemplate(params: {
  cleanName: string;
  cleanGoal: string;
  manifestJson: string;
  appIconSvg: string;
}): Array<{ path: string; content: string }> {
  const { cleanName, cleanGoal, manifestJson, appIconSvg } = params;
  const escapedName = cleanName.replace(/</g, '&lt;');
  const escapedGoal = cleanGoal.replace(/</g, '&lt;');

  const productSeeds = JSON.stringify(ECOMMERCE_SEED_PRODUCTS);
  const orderSeeds = JSON.stringify(ECOMMERCE_SEED_ORDERS);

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
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    badge TEXT NOT NULL DEFAULT 'In Stock',
    material TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    accent TEXT NOT NULL DEFAULT '#9A6B32',
    stock INTEGER NOT NULL DEFAULT 10
  );
  CREATE TABLE IF NOT EXISTS store_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    total_cents INTEGER NOT NULL,
    item_count INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmed',
    created_at TEXT NOT NULL
  );
\`);

const prodCnt = db.prepare('SELECT COUNT(*) AS cnt FROM products').get();
if (!prodCnt || Number(prodCnt.cnt) === 0) {
  const ins = db.prepare('INSERT INTO products (slug, name, category, price_cents, badge, material, description, accent, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const p of ${productSeeds}) {
    ins.run(p.slug, p.name, p.category, p.price_cents, p.badge, p.material, p.description, p.accent, p.stock);
  }
}

const ordCnt = db.prepare('SELECT COUNT(*) AS cnt FROM store_orders').get();
if (!ordCnt || Number(ordCnt.cnt) === 0) {
  const insOrd = db.prepare('INSERT INTO store_orders (id, customer_name, customer_email, total_cents, item_count, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const o of ${orderSeeds}) {
    insOrd.run(o.id, o.customer_name, o.customer_email, o.total_cents, o.item_count, o.status, o.created_at);
  }
}

export function listProducts(category = 'All') {
  if (!category || category === 'All') {
    return db.prepare('SELECT * FROM products ORDER BY id ASC').all();
  }
  return db.prepare('SELECT * FROM products WHERE category = ? ORDER BY id ASC').all(category);
}

export function createStoreOrder(payload) {
  const customerName = String(payload?.customerName || '').trim();
  const customerEmail = String(payload?.customerEmail || '').trim().toLowerCase();
  const items = Array.isArray(payload?.items) ? payload.items : [];
  if (!customerName || !customerEmail.includes('@') || items.length === 0) {
    throw new Error('Customer name, valid email, and at least one item are required.');
  }
  let totalCents = 0;
  let itemCount = 0;
  for (const line of items) {
    const prod = db.prepare('SELECT id, price_cents, stock FROM products WHERE id = ?').get(Number(line.productId));
    const qty = Math.max(1, Math.min(20, Math.floor(Number(line.qty || 1))));
    if (!prod) throw new Error('Selected product does not exist.');
    totalCents += Number(prod.price_cents) * qty;
    itemCount += qty;
  }
  const now = new Date().toISOString();
  const info = db.prepare('INSERT INTO store_orders (customer_name, customer_email, total_cents, item_count, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    customerName,
    customerEmail,
    totalCents,
    itemCount,
    'confirmed',
    now
  );
  return db.prepare('SELECT * FROM store_orders WHERE id = ?').get(info.lastInsertRowid);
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
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

export const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', \`http://\${req.headers.host || '127.0.0.1'}\`);
  const p = urlObj.pathname;

  if (p === '/api/health' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, products: listProducts().length });
    return;
  }
  if (p === '/api/products' && req.method === 'GET') {
    const category = urlObj.searchParams.get('category') || 'All';
    const orders = db.prepare('SELECT * FROM store_orders ORDER BY id DESC LIMIT 10').all();
    sendJson(res, 200, { products: listProducts(category), orders });
    return;
  }
  if (p === '/api/orders' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const order = createStoreOrder(body);
      sendJson(res, 201, { order });
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : 'Unable to place order' });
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
  server.listen(PORT, HOST, () => console.log(\`Storefront listening on http://\${HOST}:\${PORT}\`));
}
`;

  const indexHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapedName}</title>
  <link rel="manifest" href="manifest.json" />
  <meta name="theme-color" content="#171513" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Playfair+Display:wght@500;600;700&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #F7F4EE;
      --surface: #FFFFFF;
      --surface-warm: #EFEAE0;
      --border: #E2DDD2;
      --ink: #171513;
      --muted: #5E5950;
      --subtle: #878075;
      --accent: #8C5E2A;
      --accent-dark: #6E491E;
      --font-display: 'Playfair Display', Georgia, serif;
      --font-sans: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: var(--font-sans); background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    button, input { font-family: inherit; }

    .topbar {
      position: sticky; top: 0; z-index: 30;
      background: rgba(247, 244, 238, 0.94);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 1140px; margin: 0 auto; padding: 12px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .brand { font-family: var(--font-display); font-size: 20px; font-weight: 600; letter-spacing: -0.02em; white-space: nowrap; }
    .top-nav { display: none; align-items: center; gap: 20px; }
    @media (min-width: 720px) { .top-nav { display: flex; } }
    .nav-btn {
      border: 0; background: transparent; color: var(--muted); font-size: 13.5px; font-weight: 500;
      padding: 4px 0; cursor: pointer; border-bottom: 1.5px solid transparent; white-space: nowrap;
    }
    .nav-btn.active { color: var(--ink); border-bottom-color: var(--ink); font-weight: 600; }
    .bag-btn {
      min-height: 40px; padding: 0 16px; border: 0; border-radius: 10px;
      background: var(--ink); color: #FAF8F3; font-size: 13px; font-weight: 600;
      cursor: pointer; display: inline-flex; align-items: center; gap: 8px; white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .bag-btn:hover { background: #2D2A26; }

    .shell { max-width: 1140px; margin: 0 auto; padding: 20px 20px 48px; display: flex; flex-direction: column; gap: 26px; }
    .hero-split {
      background: var(--surface); border: 1px solid var(--border); border-radius: 20px;
      overflow: hidden; display: grid; grid-template-columns: 1fr;
    }
    @media (min-width: 820px) { .hero-split { grid-template-columns: 1.15fr 0.85fr; align-items: stretch; } }
    .hero-copy { padding: 24px; display: flex; flex-direction: column; justify-content: space-between; gap: 16px; }
    @media (min-width: 820px) { .hero-copy { padding: 34px; } }
    .hero-kicker { font-size: 11.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
    .hero-title { margin: 6px 0 0; font-family: var(--font-display); font-size: clamp(26px, 3.6vw, 40px); font-weight: 600; line-height: 1.1; letter-spacing: -0.02em; text-wrap: balance; }
    .hero-desc { margin: 10px 0 0; font-size: 14px; color: var(--muted); line-height: 1.55; max-width: 48ch; }
    .hero-cta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
    .btn-accent {
      min-height: 42px; padding: 0 18px; border: 0; border-radius: 10px;
      background: var(--accent); color: #fff; font-size: 13.5px; font-weight: 600; cursor: pointer;
    }
    .btn-accent:hover { background: var(--accent-dark); }
    .hero-art {
      background: linear-gradient(145deg, #EAE3D5 0%, #DFD5C3 100%);
      min-height: 180px; display: flex; align-items: center; justify-content: center; padding: 20px;
    }

    .catalog-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .section-title { margin: 0; font-family: var(--font-display); font-size: 22px; font-weight: 600; letter-spacing: -0.015em; }
    .seg-bar { display: inline-flex; flex-wrap: wrap; gap: 4px; padding: 4px; background: var(--surface-warm); border-radius: 10px; }
    .seg-btn {
      min-height: 36px; padding: 0 13px; border: 0; border-radius: 8px;
      background: transparent; color: var(--muted); font-size: 12.5px; font-weight: 500; cursor: pointer;
    }
    .seg-btn[aria-pressed="true"] { background: var(--surface); color: var(--ink); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.06); }

    .products-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 16px; }
    .product-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
      overflow: hidden; display: flex; flex-direction: column; justify-content: space-between;
      transition: transform 160ms ease, border-color 160ms ease;
    }
    .product-card:hover { transform: translateY(-2px); border-color: #C9C1B2; }
    .product-visual {
      height: 158px; display: flex; align-items: center; justify-content: center;
      background: #F4EFE6; border-bottom: 1px solid var(--border); padding: 16px;
    }
    .product-body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 8px; flex: 1; justify-content: space-between; }
    .product-meta { font-size: 11px; color: var(--subtle); display: flex; justify-content: space-between; gap: 8px; }
    .product-name { margin: 0; font-size: 15.5px; font-weight: 600; color: var(--ink); }
    .product-mat { font-size: 12px; color: var(--muted); line-height: 1.4; }
    .product-foot { display: flex; align-items: center; justify-content: space-between; padding-top: 8px; border-top: 1px solid #F1ECE2; margin-top: 4px; }
    .price { font-family: var(--font-mono); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .add-btn {
      min-height: 36px; padding: 0 13px; border: 1px solid var(--border); border-radius: 9px;
      background: var(--bg); color: var(--ink); font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .add-btn:hover { background: var(--ink); color: #fff; border-color: var(--ink); }

    .drawer-backdrop {
      position: fixed; inset: 0; z-index: 50; background: rgba(23, 21, 19, 0.45);
      display: none; justify-content: flex-end;
    }
    .drawer-backdrop.open { display: flex; }
    .drawer {
      width: 100%; max-width: 400px; height: 100%; background: var(--surface);
      padding: 20px; display: flex; flex-direction: column; justify-content: space-between; gap: 16px;
      overflow-y: auto;
    }
    .bag-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
    .qty-ctrl { display: inline-flex; align-items: center; gap: 6px; }
    .qty-ctrl button { width: 28px; height: 28px; border-radius: 7px; border: 1px solid var(--border); background: var(--bg); cursor: pointer; }
    .field { margin-bottom: 10px; }
    .field label { display: block; font-size: 11.5px; font-weight: 600; color: var(--muted); margin-bottom: 4px; }
    .field input { width: 100%; min-height: 40px; padding: 0 12px; border: 1px solid var(--border); border-radius: 9px; background: var(--bg); font-size: 13.5px; }
    .status-note { padding: 10px 12px; border-radius: 10px; background: #ECFDF5; border: 1px solid #A7F3D0; color: #065F46; font-size: 12.5px; }
    .err-note { padding: 10px 12px; border-radius: 10px; background: #FEF2F2; border: 1px solid #FECACA; color: #991B1B; font-size: 12.5px; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">${escapedName}</div>
      <nav class="top-nav" aria-label="Collections">
        <button type="button" class="nav-btn active" data-cat-btn="All">All Objects</button>
        <button type="button" class="nav-btn" data-cat-btn="Lighting">Lighting</button>
        <button type="button" class="nav-btn" data-cat-btn="Ceramics">Ceramics</button>
        <button type="button" class="nav-btn" data-cat-btn="Desk">Desk</button>
      </nav>
      <button type="button" id="open-bag-btn" class="bag-btn">
        <span>Bag</span>
        <span id="bag-count">(0)</span>
      </button>
    </div>
  </header>

  <main class="shell">
    <section class="hero-split">
      <div class="hero-copy">
        <div>
          <div class="hero-kicker">Autumn Studio Release · Numbered Batch</div>
          <h1 class="hero-title">Architectural Objects for Quiet Workspaces.</h1>
          <p class="hero-desc">${escapedGoal}</p>
        </div>
        <div class="hero-cta-row">
          <button type="button" id="explore-btn" class="btn-accent">Shop Collection</button>
          <span id="orders-summary" style="font-size:12.5px;color:var(--muted);font-variant-numeric:tabular-nums;">Loading catalog...</span>
        </div>
      </div>
      <div class="hero-art" aria-hidden="true">
        <svg width="210" height="170" viewBox="0 0 210 170" fill="none">
          <ellipse cx="105" cy="144" rx="76" ry="12" fill="#CFC4B0"/>
          <rect x="64" y="54" width="24" height="84" rx="12" fill="#8C5E2A"/>
          <path d="M48 56C48 40 60 30 76 30C92 30 104 40 104 56H48Z" fill="#171513"/>
          <path d="M118 68C118 58 128 52 140 52C152 52 162 58 162 68L157 136C157 140 151 143 140 143C129 143 123 140 123 136L118 68Z" fill="#EFEAE0" stroke="#9D9281" stroke-width="2"/>
          <ellipse cx="140" cy="68" rx="22" ry="6" fill="#D9D0C1"/>
        </svg>
      </div>
    </section>

    <section id="catalog" aria-label="Featured collection">
      <div class="catalog-head">
        <h2 class="section-title">Featured Collection</h2>
        <div id="cat-filters" class="seg-bar" role="group" aria-label="Filter collection">
          <button type="button" class="seg-btn" data-cat-btn="All" aria-pressed="true">All</button>
          <button type="button" class="seg-btn" data-cat-btn="Lighting" aria-pressed="false">Lighting</button>
          <button type="button" class="seg-btn" data-cat-btn="Ceramics" aria-pressed="false">Ceramics</button>
          <button type="button" class="seg-btn" data-cat-btn="Desk" aria-pressed="false">Desk</button>
        </div>
      </div>
      <div id="products-grid" class="products-grid" style="margin-top:16px;"></div>
    </section>
  </main>

  <div id="bag-drawer" class="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Shopping bag">
    <div class="drawer">
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid var(--border);">
          <strong style="font-family:var(--font-display);font-size:20px;">Your Bag</strong>
          <button type="button" id="close-bag-btn" class="add-btn">Close</button>
        </div>
        <div id="bag-items" style="margin-top:8px;"></div>
      </div>

      <form id="checkout-form" style="border-top:1px solid var(--border);padding-top:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font-size:14px;">
          <span style="color:var(--muted);">Subtotal</span>
          <strong id="bag-subtotal" class="price">$0.00</strong>
        </div>
        <div class="field">
          <label for="cust-name">Full name</label>
          <input id="cust-name" type="text" placeholder="Elena Rostova" required />
        </div>
        <div class="field">
          <label for="cust-email">Receipt email</label>
          <input id="cust-email" type="email" placeholder="elena@studio.co" required />
        </div>
        <div id="bag-feedback" style="margin-bottom:10px;"></div>
        <button type="submit" class="btn-accent" style="width:100%;">Complete Order</button>
      </form>
    </div>
  </div>

  <script>
    let allProducts = [];
    let recentOrders = [];
    let activeCategory = 'All';
    const bag = new Map();

    function resolveApiUrl(rel) {
      const clean = String(rel || '').replace(/^\\/+/, '');
      const p = window.location.pathname || '/';
      return /\\/preview\\/[^/]+$/.test(p) ? p + '/' + clean : clean;
    }

    function artworkSvg(slug, accent) {
      if (slug.includes('lamp')) {
        return '<svg width="92" height="92" viewBox="0 0 92 92" fill="none"><rect x="40" y="34" width="12" height="44" rx="6" fill="' + accent + '"/><path d="M24 36C24 22 34 14 46 14C58 14 68 22 68 36H24Z" fill="#171513"/><rect x="30" y="76" width="32" height="5" rx="2.5" fill="#171513"/></svg>';
      }
      if (slug.includes('carafe')) {
        return '<svg width="92" height="92" viewBox="0 0 92 92" fill="none"><path d="M30 28C30 22 36 18 46 18C56 18 62 22 62 28L58 74C58 78 53 80 46 80C39 80 34 78 34 74L30 28Z" fill="#FFFFFF" stroke="' + accent + '" stroke-width="2.5"/><ellipse cx="46" cy="28" rx="16" ry="4" fill="#E6DFD3"/></svg>';
      }
      return '<svg width="92" height="92" viewBox="0 0 92 92" fill="none"><rect x="16" y="30" width="60" height="36" rx="8" fill="' + accent + '"/><rect x="23" y="37" width="46" height="22" rx="4" fill="#F7F4EE" fill-opacity="0.22"/></svg>';
    }

    function renderCatalog() {
      const grid = document.getElementById('products-grid');
      const filtered = activeCategory === 'All' ? allProducts : allProducts.filter((p) => p.category === activeCategory);
      grid.replaceChildren();

      for (const prod of filtered) {
        const card = document.createElement('article');
        card.className = 'product-card';

        const vis = document.createElement('div');
        vis.className = 'product-visual';
        vis.innerHTML = artworkSvg(prod.slug || '', prod.accent || '#8C5E2A');

        const body = document.createElement('div');
        body.className = 'product-body';

        const top = document.createElement('div');
        const meta = document.createElement('div');
        meta.className = 'product-meta';
        meta.innerHTML = '<span>' + prod.category + '</span><span>' + prod.badge + '</span>';
        const title = document.createElement('h3');
        title.className = 'product-name';
        title.textContent = prod.name;
        const mat = document.createElement('div');
        mat.className = 'product-mat';
        mat.textContent = prod.material;
        top.appendChild(meta);
        top.appendChild(title);
        top.appendChild(mat);

        const foot = document.createElement('div');
        foot.className = 'product-foot';
        const price = document.createElement('span');
        price.className = 'price';
        price.textContent = '$' + (prod.price_cents / 100).toFixed(0);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'add-btn';
        btn.textContent = 'Add to bag';
        btn.onclick = () => {
          bag.set(prod.id, (bag.get(prod.id) || 0) + 1);
          renderBag();
          document.getElementById('bag-drawer').classList.add('open');
        };
        foot.appendChild(price);
        foot.appendChild(btn);

        body.appendChild(top);
        body.appendChild(foot);
        card.appendChild(vis);
        card.appendChild(body);
        grid.appendChild(card);
      }

      document.querySelectorAll('[data-cat-btn]').forEach((el) => {
        const cat = el.dataset.catBtn;
        if (el.classList.contains('seg-btn')) el.setAttribute('aria-pressed', cat === activeCategory ? 'true' : 'false');
        else el.classList.toggle('active', cat === activeCategory);
      });
    }

    function renderBag() {
      let totalCount = 0;
      let subtotal = 0;
      const list = document.getElementById('bag-items');
      list.replaceChildren();

      for (const [id, qty] of bag.entries()) {
        const prod = allProducts.find((p) => p.id === id);
        if (!prod) continue;
        totalCount += qty;
        subtotal += prod.price_cents * qty;

        const row = document.createElement('div');
        row.className = 'bag-item';
        const info = document.createElement('div');
        info.innerHTML = '<div style="font-weight:600;">' + prod.name + '</div><div style="font-size:11.5px;color:var(--muted);">$' + (prod.price_cents / 100).toFixed(2) + ' each</div>';

        const ctrl = document.createElement('div');
        ctrl.className = 'qty-ctrl';
        const minus = document.createElement('button');
        minus.type = 'button';
        minus.textContent = '-';
        minus.onclick = () => {
          if (qty <= 1) bag.delete(id);
          else bag.set(id, qty - 1);
          renderBag();
        };
        const num = document.createElement('span');
        num.textContent = String(qty);
        const plus = document.createElement('button');
        plus.type = 'button';
        plus.textContent = '+';
        plus.onclick = () => {
          bag.set(id, qty + 1);
          renderBag();
        };
        ctrl.appendChild(minus);
        ctrl.appendChild(num);
        ctrl.appendChild(plus);
        row.appendChild(info);
        row.appendChild(ctrl);
        list.appendChild(row);
      }

      if (totalCount === 0) {
        const empty = document.createElement('div');
        empty.style.padding = '24px 0';
        empty.style.fontSize = '13px';
        empty.style.color = 'var(--muted)';
        empty.textContent = 'Your bag is empty. Add an item from the collection.';
        list.appendChild(empty);
      }
      document.getElementById('bag-count').textContent = '(' + totalCount + ')';
      document.getElementById('bag-subtotal').textContent = '$' + (subtotal / 100).toFixed(2);
    }

    async function initStore() {
      const res = await fetch(resolveApiUrl('api/products'), { headers: { Accept: 'application/json' } });
      const data = await res.json();
      allProducts = data.products || [];
      recentOrders = data.orders || [];
      document.getElementById('orders-summary').textContent = allProducts.length + ' objects · ' + recentOrders.length + ' verified order(s)';
      renderCatalog();
      renderBag();
    }

    document.querySelectorAll('[data-cat-btn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCategory = btn.dataset.catBtn || 'All';
        renderCatalog();
      });
    });
    document.getElementById('explore-btn').onclick = () => document.getElementById('catalog').scrollIntoView({ behavior: 'smooth' });
    document.getElementById('open-bag-btn').onclick = () => document.getElementById('bag-drawer').classList.add('open');
    document.getElementById('close-bag-btn').onclick = () => document.getElementById('bag-drawer').classList.remove('open');
    document.getElementById('bag-drawer').onclick = (e) => {
      if (e.target === e.currentTarget) document.getElementById('bag-drawer').classList.remove('open');
    };
    document.getElementById('checkout-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const fb = document.getElementById('bag-feedback');
      fb.innerHTML = '';
      const items = Array.from(bag.entries()).map(([productId, qty]) => ({ productId, qty }));
      try {
        const res = await fetch(resolveApiUrl('api/orders'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            customerName: document.getElementById('cust-name').value,
            customerEmail: document.getElementById('cust-email').value,
            items,
          }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error || 'Checkout failed');
        bag.clear();
        renderBag();
        await initStore();
        fb.innerHTML = '<div class="status-note">Order #' + out.order.id + ' confirmed for ' + out.order.customer_email + '.</div>';
      } catch (err) {
        fb.innerHTML = '<div class="err-note">' + (err.message || 'Unable to place order') + '</div>';
      }
    };

    initStore();
  </script>
</body>
</html>
`;

  const serverTestJs = `import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreOrder, listProducts } from './server.js';

test('storefront catalog seeds products and records verified SQLite orders', () => {
  const products = listProducts();
  assert.equal(products.length >= 4, true);
  const order = createStoreOrder({
    customerName: 'Nadia Chen',
    customerEmail: 'nadia@atelier.co',
    items: [{ productId: products[0].id, qty: 2 }],
  });
  assert.equal(order.item_count, 2);
  assert.equal(order.total_cents, products[0].price_cents * 2);
});
`;

  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: cleanName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'atelier-store',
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
    { path: 'README.md', content: `# ${cleanName}\n\n${cleanGoal}\n\nEditorial direct-to-consumer catalog and checkout storefront backed by Node 22 and SQLite.\n` },
  ];
}
