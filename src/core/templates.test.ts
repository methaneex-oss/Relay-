import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  PROJECT_STARTER_TEMPLATES,
  buildStarterTemplateFiles,
  extractTemplateSqliteTables,
  extractTemplateTestInfo,
  getStarterTemplateMeta,
  isNonBlankTemplateId,
  validateGeneratedTemplateFiles,
} from './templates';
import { buildTemplatePreviewSrcDoc, detectCustomGetArrayMode, extractCustomTemplateSeedCollections } from './templatePreviewRuntime';
import {
  ECOMMERCE_SEED_PRODUCTS,
  FULLSTACK_SEED_RECORDS,
  MOBILE_PWA_SEED_ENTRIES,
  PROMPT_STUDIO_SEED_PROMPTS,
  SAAS_SEED_ORDERS,
} from './starterTemplates/seeds';

test('starter templates include blank plus 6 distinct domain-authentic product starters', () => {
  const ids = PROJECT_STARTER_TEMPLATES.map((t) => t.id);
  assert.deepEqual(ids, [
    'blank',
    'ecommerce_store_app',
    'editorial_launch_app',
    'ai_prompt_studio_app',
    'fullstack_auth_app',
    'mobile_pwa_app',
    'saas_integrations_app',
  ]);
  assert.equal(getStarterTemplateMeta('unknown').id, 'blank');
  assert.equal(isNonBlankTemplateId('blank'), false);
  assert.equal(isNonBlankTemplateId('ecommerce_store_app'), true);
  assert.equal(isNonBlankTemplateId('fullstack_auth_app'), true);
});

test('fullstack_auth_app generates zero-dep server, scrypt auth, PWA manifest, tests, and safe RELAY_PREVIEW_MODE isolation', () => {
  const files = buildStarterTemplateFiles('fullstack_auth_app', 'OrderFlow', 'Track orders and team roles');
  const byPath = new Map(files.map((f) => [f.path, f.content]));

  assert.ok(byPath.has('package.json'));
  assert.ok(byPath.has('server.js'));
  assert.ok(byPath.has('server.test.js'));
  assert.ok(byPath.has('public/index.html'));
  assert.ok(byPath.has('public/manifest.json'));
  assert.ok(byPath.has('public/sw.js'));

  const serverCode = byPath.get('server.js')!;
  assert.ok(serverCode.includes('node:sqlite'));
  assert.ok(serverCode.includes('scryptSync'));
  assert.ok(serverCode.includes("process.env.RELAY_PREVIEW_MODE === '1' && process.env.NODE_ENV !== 'production'"));
  assert.ok(!serverCode.includes('localStorage'));

  const html = byPath.get('public/index.html')!;
  assert.ok(html.includes('OrderFlow'));
  assert.ok(html.includes('manifest.json'));
  assert.ok(!html.includes('localStorage'));
});

test('extractTemplateSqliteTables and extractTemplateTestInfo derive real schema and tests across all 6 product templates', () => {
  const ecomTables = extractTemplateSqliteTables(buildStarterTemplateFiles('ecommerce_store_app', 'Kanso', 'Store'));
  assert.deepEqual(ecomTables.map((t) => t.tableName), ['products', 'store_orders']);

  const launchTables = extractTemplateSqliteTables(buildStarterTemplateFiles('editorial_launch_app', 'Vesper', 'Launch'));
  assert.deepEqual(launchTables.map((t) => t.tableName), ['waitlist_signups']);

  const promptTables = extractTemplateSqliteTables(buildStarterTemplateFiles('ai_prompt_studio_app', 'PromptBench', 'Studio'));
  assert.deepEqual(promptTables.map((t) => t.tableName), ['prompts', 'eval_runs']);

  const authFiles = buildStarterTemplateFiles('fullstack_auth_app', 'AuthApp', 'Auth starter');
  const authTables = extractTemplateSqliteTables(authFiles);
  assert.deepEqual(
    authTables.map((t) => t.tableName),
    ['users', 'records']
  );
  assert.ok(authTables[0].columns.some((c) => c.startsWith('password_hash')));
  const authTests = extractTemplateTestInfo(authFiles);
  assert.equal(authTests.testFilePath, 'server.test.js');
  assert.equal(authTests.testCommand, 'node --test server.test.js');
  assert.equal(authTests.testNames.length, 1);

  const mobileFiles = buildStarterTemplateFiles('mobile_pwa_app', 'MobileApp', 'Mobile starter');
  const mobileTables = extractTemplateSqliteTables(mobileFiles);
  assert.deepEqual(mobileTables.map((t) => t.tableName), ['entries']);
  assert.equal(extractTemplateTestInfo(mobileFiles).testNames.length, 1);

  const saasFiles = buildStarterTemplateFiles('saas_integrations_app', 'SaasApp', 'SaaS starter');
  const saasTables = extractTemplateSqliteTables(saasFiles);
  assert.deepEqual(saasTables.map((t) => t.tableName), ['plans', 'orders']);
  assert.equal(extractTemplateTestInfo(saasFiles).testNames.length, 2);

  const blankFiles = buildStarterTemplateFiles('blank', 'BlankApp', 'Blank starter');
  assert.deepEqual(extractTemplateSqliteTables(blankFiles), []);
  assert.equal(extractTemplateTestInfo(blankFiles).testFilePath, null);
});

test('buildTemplatePreviewSrcDoc embeds exact generated HTML and seeded database state for all 6 starters and custom files', () => {
  const blankDoc = buildTemplatePreviewSrcDoc('blank', 'BlankApp', 'Blank');
  assert.equal(blankDoc, null);

  const ecomDoc = buildTemplatePreviewSrcDoc('ecommerce_store_app', 'Kanso Atelier Store', 'Storefront')!;
  assert.ok(ecomDoc.includes(ECOMMERCE_SEED_PRODUCTS[0].name));
  assert.ok(ecomDoc.includes('Bag'));

  const launchDoc = buildTemplatePreviewSrcDoc('editorial_launch_app', 'Vesper Launch Studio', 'Launch site')!;
  assert.ok(launchDoc.includes('Early Access') || launchDoc.includes('Vesper'));

  const promptDoc = buildTemplatePreviewSrcDoc('ai_prompt_studio_app', 'PromptBench Studio', 'Prompt lab')!;
  assert.ok(promptDoc.includes(PROMPT_STUDIO_SEED_PROMPTS[0].title));

  const authDoc = buildTemplatePreviewSrcDoc('fullstack_auth_app', 'AuthDemo', 'Role test')!;
  assert.ok(authDoc.includes('Customer Onboarding Checklist'));
  assert.ok(authDoc.includes('Q4 Revenue Reconciliation'));
  assert.ok(!authDoc.includes('rel="manifest"'));
  assert.ok(authDoc.includes('Workspace Records'));
  assert.ok(authDoc.includes(FULLSTACK_SEED_RECORDS[0].title));

  const mobileDoc = buildTemplatePreviewSrcDoc('mobile_pwa_app', 'FieldNotes', 'Offline mobile notes')!;
  assert.ok(mobileDoc.includes('Install app on mobile home screen'));
  assert.ok(mobileDoc.includes('Save Entry'));
  assert.ok(mobileDoc.includes('Insights'));
  assert.ok(!mobileDoc.includes('localStorage'));

  const saasDoc = buildTemplatePreviewSrcDoc('saas_integrations_app', 'BillingHub', 'Stripe starter', { stripeConfigured: true })!;
  assert.ok(saasDoc.includes('Orders Ledger'));
  assert.ok(saasDoc.includes('Starter Plan'));
  assert.ok(saasDoc.includes(SAAS_SEED_ORDERS[0].customer_email));

  const customDoc = buildTemplatePreviewSrcDoc('tpl_custom_1', 'Custom App', 'Generated app', {
    customFiles: [{ path: 'public/index.html', content: '<!doctype html><html><body><main>Custom Hello</main></body></html>' }],
  })!;
  assert.ok(customDoc.includes('Custom Hello'));

  for (const doc of [ecomDoc, launchDoc, promptDoc, authDoc, mobileDoc, saasDoc]) {
    assert.ok(!doc.includes('serviceWorker'), 'serviceWorker registration must be cleanly stripped in preview srcDoc');
    const scripts = [...doc.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length >= 2);
    for (const match of scripts) {
      assert.doesNotThrow(() => new Function(match[1]));
    }
  }
});

test('generated non-blank templates execute their own node --test suites cleanly inside isolated temp directories', () => {
  for (const tplId of [
    'ecommerce_store_app',
    'editorial_launch_app',
    'ai_prompt_studio_app',
    'fullstack_auth_app',
    'mobile_pwa_app',
    'saas_integrations_app',
  ] as const) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `relay-tpl-${tplId}-`));
    try {
      const files = buildStarterTemplateFiles(tplId, `Test-${tplId}`, 'Automated check');
      for (const f of files) {
        const dest = path.join(tmpDir, f.path);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, f.content, 'utf8');
      }
      const run = spawnSync(process.execPath, ['--test', 'server.test.js'], {
        cwd: tmpDir,
        encoding: 'utf8',
        env: { ...process.env, DB_PATH: path.join(tmpDir, 'test.db') },
      });
      assert.equal(run.status, 0, `${tplId} server.test.js failed:\n${run.stdout}\n${run.stderr}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('mobile_pwa_app and saas_integrations_app HTTP servers handle CRUD, health, and signed webhooks cleanly', async () => {
  // 1. Mobile PWA HTTP server CRUD check
  const mobileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-http-mobile-'));
  let mobileServer: { close: (cb?: () => void) => void } | null = null;
  try {
    for (const f of buildStarterTemplateFiles('mobile_pwa_app', 'MobileLive', 'Live CRUD check')) {
      const dest = path.join(mobileDir, f.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content, 'utf8');
    }
    process.env.DB_PATH = path.join(mobileDir, 'mobile.db');
    const mod = await import(`${pathToFileURL(path.join(mobileDir, 'server.js')).href}?v=${Date.now()}`);
    mobileServer = mod.server;
    await new Promise<void>((resolve) => mod.server.listen(0, '127.0.0.1', resolve));
    const addr = mod.server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const health = await fetch(`${base}/api/health`).then((r) => r.json() as Promise<{ ok: boolean; count: number }>);
    assert.equal(health.ok, true);
    assert.equal(health.count, MOBILE_PWA_SEED_ENTRIES.length);

    const createdRes = await fetch(`${base}/api/entries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Field audit item', notes: 'From test', category: 'Product', priority: 'High' }),
    });
    assert.equal(createdRes.status, 201);
    const createdJson = (await createdRes.json()) as { entry: { id: number; title: string; category: string; priority: string } };
    assert.equal(createdJson.entry.title, 'Field audit item');
    assert.equal(createdJson.entry.category, 'Product');
    assert.equal(createdJson.entry.priority, 'High');

    const patchRes = await fetch(`${base}/api/entries/${createdJson.entry.id}`, { method: 'PATCH' });
    assert.equal(patchRes.status, 200);

    const delRes = await fetch(`${base}/api/entries/${createdJson.entry.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);

    const afterEntries = await fetch(`${base}/api/entries`).then((r) => r.json() as Promise<{ entries: unknown[] }>);
    assert.equal(afterEntries.entries.length, MOBILE_PWA_SEED_ENTRIES.length);
  } finally {
    delete process.env.DB_PATH;
    if (mobileServer) await new Promise<void>((resolve) => mobileServer!.close(() => resolve()));
    fs.rmSync(mobileDir, { recursive: true, force: true });
  }

  // 2. SaaS + Stripe HMAC webhook verification check
  const saasDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-http-saas-'));
  let saasServer: { close: (cb?: () => void) => void } | null = null;
  try {
    for (const f of buildStarterTemplateFiles('saas_integrations_app', 'SaasLive', 'Live Stripe webhook check')) {
      const dest = path.join(saasDir, f.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content, 'utf8');
    }
    const dbFile = path.join(saasDir, 'saas.db');
    process.env.DB_PATH = dbFile;
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_unit_test_key';
    const mod = await import(`${pathToFileURL(path.join(saasDir, 'server.js')).href}?v=${Date.now()}`);
    saasServer = mod.server;
    await new Promise<void>((resolve) => mod.server.listen(0, '127.0.0.1', resolve));
    const addr = mod.server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const cfg = await fetch(`${base}/api/config-status`).then((r) => r.json() as Promise<{ webhookConfigured: boolean; plans: unknown[] }>);
    assert.equal(cfg.webhookConfigured, true);
    assert.equal(cfg.plans.length, 2);

    const payload = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_live_1' } } });
    const badWebhook = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=123,v1=deadbeef' },
      body: payload,
    });
    assert.equal(badWebhook.status, 400);

    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', 'whsec_unit_test_key').update(`${ts}.${payload}`).digest('hex');
    const okWebhook = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${ts},v1=${sig}` },
      body: payload,
    });
    assert.equal(okWebhook.status, 200);
    const okBody = (await okWebhook.json()) as { received: boolean; handled: boolean };
    assert.equal(okBody.received, true);
    assert.equal(okBody.handled, true);
  } finally {
    delete process.env.DB_PATH;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    if (saasServer) await new Promise<void>((resolve) => saasServer!.close(() => resolve()));
    fs.rmSync(saasDir, { recursive: true, force: true });
  }
});

test('extractTemplateSqliteTables parses single-line, double-quoted, and non-semicolon CREATE TABLE definitions', () => {
  const aiFiles = [
    {
      path: 'server.js',
      content: `
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync('./church.db');
        db.exec("CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, event_date TEXT, location TEXT)");
        db.exec('CREATE TABLE sermons (id INTEGER PRIMARY KEY, title TEXT, speaker TEXT, series TEXT);');
        db.exec(\`INSERT INTO events (title, event_date, location) VALUES ('Sunday Morning Worship', '2026-04-12 09:30 AM', 'Main Sanctuary'), ('Community Potluck', '2026-04-15 06:00 PM', 'Fellowship Hall');\`);
      `,
    },
    {
      path: 'public/styles.css',
      content: 'body { font-family: Georgia, serif; background: #faf7f2; color: #1f2937; }',
    },
    {
      path: 'public/index.html',
      content: `<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><main><h1>GracePoint Church</h1><section id="events"></section><p>Join us this Sunday for worship, community groups, and upcoming church gatherings.</p><div class="grid"><article>Service Times</article><article>Ministry Teams</article></div><div class="card">Sunday 9:30 AM & 11:15 AM · 420 Oak Avenue</div><footer>Welcome to GracePoint Church Portal — Open Demo</footer></main></body></html>` + ' '.repeat(600),
    },
  ];

  const tables = extractTemplateSqliteTables(aiFiles);
  assert.deepEqual(
    tables.map((t) => t.tableName),
    ['events', 'sermons']
  );
  assert.equal(tables[0].columns.length, 4);

  const valid = validateGeneratedTemplateFiles(aiFiles);
  assert.equal(valid.ok, true);
  assert.equal(valid.tableCount, 2);

  const customPreview = buildTemplatePreviewSrcDoc('tpl_church_1', 'GracePoint Church', 'Church portal', {
    customFiles: aiFiles,
  })!;
  assert.ok(customPreview.includes('Sunday Morning Worship'));
  assert.ok(customPreview.includes('Community Potluck'));
  assert.ok(customPreview.includes('font-family: Georgia, serif'));
  assert.ok(customPreview.includes('customCollections'));
});

test('validateGeneratedTemplateFiles rejects stub HTML or missing SQLite schema/seed records', () => {
  const broken = validateGeneratedTemplateFiles([
    { path: 'public/index.html', content: '<html><body><h1>Church</h1></body></html>' },
    { path: 'server.js', content: 'console.log("hi");' },
  ]);
  assert.equal(broken.ok, false);
  assert.ok(broken.reasons.length >= 3);
});

test('detectCustomGetArrayMode & buildTemplatePreviewSrcDoc support array-returning custom GET routes without TypeError', () => {
  const gracePointFiles = [
    {
      path: 'server.js',
      content:
        'const http = require("node:http"); const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE events (id INTEGER PRIMARY KEY, title TEXT, date TEXT)"); const server = http.createServer((req, res) => { if (req.url === "/api/events" && req.method === "GET") { const stmt = db.prepare("SELECT * FROM events"); res.writeHead(200, {"Content-Type":"application/json"}); return res.end(JSON.stringify(stmt.all())); } });',
    },
    {
      path: 'public/index.html',
      content:
        "<!DOCTYPE html><html><body><div id='events-list'>Loading events...</div><script>fetch('/api/events').then(r=>r.json()).then(data=>{document.getElementById('events-list').innerHTML=data.map(e=>`<div>${e.title}</div>`).join('');})</script></body></html>",
    },
  ];

  const tables = extractTemplateSqliteTables(gracePointFiles);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].tableName, 'events');

  assert.equal(detectCustomGetArrayMode(gracePointFiles), true);

  const collections = extractCustomTemplateSeedCollections(gracePointFiles);
  assert.equal(collections.events.length, 3);
  assert.equal(collections.events[0].title, 'Event #1');

  const srcDoc = buildTemplatePreviewSrcDoc('tpl_acdb852261714c3d', 'GracePoint Church Portal', 'Community hub', {
    customFiles: gracePointFiles,
  })!;
  assert.ok(srcDoc.includes('var preferCustomArrayResponse = true;'));
  assert.ok(srcDoc.includes('Event #1'));

  const objectFiles = [
    {
      path: 'server.js',
      content:
        'db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)"); res.end(JSON.stringify({ items: db.prepare("SELECT * FROM notes").all() }));',
    },
    {
      path: 'public/index.html',
      content:
        "<!DOCTYPE html><html><body><script>fetch('/api/notes').then(r=>r.json()).then(data=>{console.log(data.items.map(n=>n.title));})</script></body></html>",
    },
  ];
  assert.equal(detectCustomGetArrayMode(objectFiles), false);
});


