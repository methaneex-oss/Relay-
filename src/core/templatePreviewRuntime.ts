import {
  ECOMMERCE_SEED_ORDERS,
  ECOMMERCE_SEED_PRODUCTS,
  FULLSTACK_SEED_RECORDS,
  LAUNCH_SEED_SIGNUPS,
  MOBILE_PWA_SEED_ENTRIES,
  PROMPT_STUDIO_SEED_EVALS,
  PROMPT_STUDIO_SEED_PROMPTS,
  SAAS_SEED_ORDERS,
  SAAS_SEED_PLANS,
} from './starterTemplates/seeds';
import { buildStarterTemplateFiles, extractTemplateSqliteTables } from './templates';

export interface TemplatePreviewOptions {
  initialRole?: 'admin' | 'user' | 'guest';
  stripeConfigured?: boolean;
  compactCard?: boolean;
  customFiles?: Array<{ path: string; content: string }>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseSqlTupleValues(rawTuple: string): Array<string | number | null> {
  const values: Array<string | number | null> = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < rawTuple.length; i++) {
    const ch = rawTuple[i];
    if (quote) {
      if (ch === quote) {
        if (rawTuple[i + 1] === quote) {
          cur += quote;
          i++;
          continue;
        }
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ',') {
      const t = cur.trim();
      if (/^null$/i.test(t)) values.push(null);
      else if (/^-?\d+(\.\d+)?$/.test(t)) values.push(Number(t));
      else values.push(t);
      cur = '';
      continue;
    }
    cur += ch;
  }
  const tail = cur.trim();
  if (tail.length > 0 || rawTuple.trim().endsWith(',')) {
    if (/^null$/i.test(tail)) values.push(null);
    else if (/^-?\d+(\.\d+)?$/.test(tail)) values.push(Number(tail));
    else values.push(tail);
  }
  return values;
}

function extractValuesTuplesAfterIndex(text: string, startIdx: number): string[] {
  const tuples: string[] = [];
  let i = startIdx;
  const len = text.length;

  while (i < len) {
    while (i < len && /[\s,]/.test(text[i])) i++;
    if (i >= len || text[i] !== '(') break;

    let depth = 0;
    let quote: string | null = null;
    const innerStart = i + 1;
    let innerEnd = -1;
    for (; i < len; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === quote && text[i + 1] !== quote) quote = null;
        else if (ch === quote && text[i + 1] === quote) i++;
        continue;
      }
      if (ch === '\'' || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          innerEnd = i;
          i++;
          break;
        }
      }
    }
    if (innerEnd < 0) break;
    tuples.push(text.slice(innerStart, innerEnd));
    while (i < len && /\s/.test(text[i])) i++;
    if (text[i] === ',') {
      i++;
      continue;
    }
    break;
  }

  return tuples;
}

function singularizeWord(word: string): string {
  const lower = word.toLowerCase();
  if (lower.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (/(ses|xes|zes|ches|shes)$/i.test(lower) && word.length > 4) return word.slice(0, -2);
  if (lower.endsWith('s') && !lower.endsWith('ss') && word.length > 2) return word.slice(0, -1);
  return word;
}

function formatTableLabel(tableName: string): string {
  const words = tableName.replace(/_/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Record';
  return words
    .map((w, idx) => (idx === words.length - 1 ? singularizeWord(w) : w))
    .join(' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildSynthesizedRowsFromTable(
  tableName: string,
  colNames: string[]
): Array<Record<string, unknown>> {
  const cleanCols = colNames.filter(Boolean);
  if (cleanCols.length === 0) return [];
  const tableLabel = formatTableLabel(tableName);
  return [1, 2, 3].map((idx) => {
    const row: Record<string, unknown> = {};
    for (const col of cleanCols) {
      const lower = col.toLowerCase();
      if (lower === 'id') row[col] = idx;
      else if (lower.includes('email')) row[col] = `member${idx}@example.org`;
      else if (lower.includes('date') || lower.includes('time') || lower.endsWith('_at'))
        row[col] = `2026-04-${String(10 + idx).padStart(2, '0')} 10:00 AM`;
      else if (lower.includes('price') || lower.includes('amount') || lower.includes('cents'))
        row[col] = idx * 2500;
      else if (lower.includes('status')) row[col] = idx === 1 ? 'Active' : 'Upcoming';
      else if (lower.includes('category') || lower.includes('type')) row[col] = ['Community', 'Featured', 'Weekly'][idx - 1];
      else if (lower.includes('count') || lower.includes('qty') || lower.includes('stock')) row[col] = idx * 5;
      else if (lower.includes('location') || lower.includes('room')) row[col] = `Room ${idx}`;
      else if (lower.includes('speaker') || lower.includes('author') || lower.includes('owner') || lower.includes('leader'))
        row[col] = `Coordinator ${idx}`;
      else if (lower.includes('description') || lower.includes('summary') || lower.includes('notes'))
        row[col] = `Sample ${tableLabel.toLowerCase()} details (${idx}) ready for interactive preview.`;
      else if (lower.includes('title') || lower.includes('name'))
        row[col] = `${tableLabel} #${idx}`;
      else row[col] = `${col} ${idx}`;
    }
    return row;
  });
}

export function detectCustomGetArrayMode(
  files: Array<{ path: string; content: string }>
): boolean {
  const backendText = files
    .filter((f) => (f.path.endsWith('.js') || f.path.endsWith('.ts')) && !f.path.startsWith('public/'))
    .map((f) => f.content || '')
    .join('\n');

  const frontendText = files
    .filter((f) => f.path.endsWith('.html') || f.path.startsWith('public/') || f.path.endsWith('.jsx') || f.path.endsWith('.tsx'))
    .map((f) => f.content || '')
    .join('\n');

  // 1. Check frontend JSON unwrapping patterns: `.then(data => data.map(...))` or `const data = await res.json(); data.map(...)`
  const thenPattern = /\.json\s*\(\s*\)\s*(?:;?\s*\})?\s*\)\s*\.then\s*\(\s*(?:\(?\s*([a-zA-Z_$][\w$]*)\s*\)?\s*=>|function\s*\(\s*([a-zA-Z_$][\w$]*)\s*\))/g;
  let match: RegExpExecArray | null;
  while ((match = thenPattern.exec(frontendText)) !== null) {
    const varName = match[1] || match[2];
    if (!varName) continue;
    const windowText = frontendText.slice(match.index + match[0].length, match.index + match[0].length + 600);
    const wrappedCheck = new RegExp(`\\b${escapeRegExp(varName)}\\.(?:items|records|entries|data|results|rows)\\b`);
    const directArrayCheck = new RegExp(`(?:\\b${escapeRegExp(varName)}\\.(?:map|forEach|filter|reduce|slice)\\s*\\(|Array\\.isArray\\(\\s*${escapeRegExp(varName)}\\s*\\))`);
    if (directArrayCheck.test(windowText) && !wrappedCheck.test(windowText)) {
      return true;
    }
  }

  const awaitPattern = /(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+[^;\n]*\.json\s*\(\s*\)/g;
  while ((match = awaitPattern.exec(frontendText)) !== null) {
    const varName = match[1];
    if (!varName) continue;
    const windowText = frontendText.slice(match.index + match[0].length, match.index + match[0].length + 600);
    const wrappedCheck = new RegExp(`\\b${escapeRegExp(varName)}\\.(?:items|records|entries|data|results|rows)\\b`);
    const directArrayCheck = new RegExp(`(?:\\b${escapeRegExp(varName)}\\.(?:map|forEach|filter|reduce|slice)\\s*\\(|Array\\.isArray\\(\\s*${escapeRegExp(varName)}\\s*\\))`);
    if (directArrayCheck.test(windowText) && !wrappedCheck.test(windowText)) {
      return true;
    }
  }

  // 2. Check backend serialization of SQLite `.all()` directly without object wrapper
  if (
    /JSON\.stringify\(\s*(?:[a-zA-Z_$][\w$]*\.all\([^)]*\)|db\.prepare\([^)]*\)\.all\([^)]*\))\s*\)/.test(backendText) ||
    /\.json\(\s*(?:[a-zA-Z_$][\w$]*\.all\([^)]*\)|db\.prepare\([^)]*\)\.all\([^)]*\))\s*\)/.test(backendText)
  ) {
    return true;
  }

  return false;
}

export function extractCustomTemplateSeedCollections(
  files: Array<{ path: string; content: string }>
): Record<string, Array<Record<string, unknown>>> {
  const collections: Record<string, Array<Record<string, unknown>>> = {};
  const tables = extractTemplateSqliteTables(files);
  const tableColumnsMap = new Map<string, string[]>();

  for (const tbl of tables) {
    const cols: string[] = [];
    for (const rawCol of tbl.columns) {
      const colName = rawCol.split(/\s+/)[0]?.replace(/[`"']/g, '');
      if (!colName || /^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)$/i.test(colName)) continue;
      cols.push(colName);
    }
    tableColumnsMap.set(tbl.tableName.toLowerCase(), cols);
    collections[tbl.tableName.toLowerCase()] = [];
  }

  const insertHeadRegex =
    /INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+[`"']?([a-zA-Z_][a-zA-Z0-9_]*)[`"']?\s*\(([^)]+)\)\s*VALUES\s*/gi;

  for (const file of files) {
    if (!file.path.endsWith('.js') && !file.path.endsWith('.ts') && !file.path.endsWith('.sql')) continue;
    const text = file.content || '';
    insertHeadRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = insertHeadRegex.exec(text)) !== null) {
      const tableName = match[1].toLowerCase();
      const cols = match[2].split(',').map((c) => c.trim().replace(/[`"']/g, ''));
      const tuples = extractValuesTuplesAfterIndex(text, match.index + match[0].length);
      if (tuples.length === 0) continue;
      if (!collections[tableName]) collections[tableName] = [];

      for (const tuple of tuples) {
        const vals = parseSqlTupleValues(tuple);
        if (vals.length === 0) continue;
        const row: Record<string, unknown> = { id: collections[tableName].length + 1 };
        cols.forEach((col, i) => {
          if (i < vals.length) row[col] = vals[i];
        });
        collections[tableName].push(row);
      }
    }
  }

  // Ensure every discovered SQLite table has demo rows even if INSERT used prepared statement bindings
  for (const [tableName, cols] of tableColumnsMap.entries()) {
    if (!collections[tableName] || collections[tableName].length === 0) {
      collections[tableName] = buildSynthesizedRowsFromTable(tableName, cols);
    }
  }

  return collections;
}

function buildFetchBridgeScript(
  templateId: string,
  options: TemplatePreviewOptions
): string {
  const initialRole = options.initialRole ?? 'admin';
  const stripeConfigured = options.stripeConfigured ?? false;
  const compactCard = Boolean(options.compactCard);
  const customCollections =
    Array.isArray(options.customFiles) && options.customFiles.length > 0
      ? extractCustomTemplateSeedCollections(options.customFiles)
      : {};
  const preferCustomArrayResponse =
    Array.isArray(options.customFiles) && options.customFiles.length > 0
      ? detectCustomGetArrayMode(options.customFiles)
      : false;

  const seedStateJson = JSON.stringify({
    records: FULLSTACK_SEED_RECORDS,
    entries: MOBILE_PWA_SEED_ENTRIES,
    plans: SAAS_SEED_PLANS,
    orders: SAAS_SEED_ORDERS,
    products: ECOMMERCE_SEED_PRODUCTS,
    storeOrders: ECOMMERCE_SEED_ORDERS,
    waitlist: LAUNCH_SEED_SIGNUPS,
    prompts: PROMPT_STUDIO_SEED_PROMPTS,
    evals: PROMPT_STUDIO_SEED_EVALS,
    customCollections,
  });

  return `<script>
(function() {
  var tplId = ${JSON.stringify(templateId)};
  var initialRole = ${JSON.stringify(initialRole)};
  var stripeConfigured = ${JSON.stringify(stripeConfigured)};
  var compactCard = ${JSON.stringify(compactCard)};
  var preferCustomArrayResponse = ${JSON.stringify(preferCustomArrayResponse)};
  var initialSeeds = ${seedStateJson};

  if (compactCard) {
    var st = document.createElement('style');
    st.textContent = 'html, body { overflow: hidden; scrollbar-width: none; } body::-webkit-scrollbar { display: none; }';
    document.head.appendChild(st);
  }

  var state = {
    previewRole: initialRole === 'guest' ? '' : initialRole,
    signedInUser: null,
    users: [],
    records: initialSeeds.records.map(function(r) { return Object.assign({}, r); }),
    entries: initialSeeds.entries.map(function(e) { return Object.assign({}, e); }),
    plans: initialSeeds.plans.map(function(p) { return Object.assign({}, p, { features: (p.features || []).slice() }); }),
    orders: initialSeeds.orders.map(function(o) { return Object.assign({}, o); }),
    products: initialSeeds.products.map(function(p) { return Object.assign({}, p); }),
    storeOrders: initialSeeds.storeOrders.map(function(o) { return Object.assign({}, o); }),
    waitlist: initialSeeds.waitlist.map(function(w) { return Object.assign({}, w); }),
    prompts: initialSeeds.prompts.map(function(pr) { return Object.assign({}, pr); }),
    evals: initialSeeds.evals.map(function(ev) { return Object.assign({}, ev); }),
    customCollections: initialSeeds.customCollections || {}
  };

  function jsonRes(status, data) {
    return new Response(JSON.stringify(data), {
      status: status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  function parseUrl(input) {
    var raw = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    var qIdx = raw.indexOf('?');
    var pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    var queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
    pathPart = '/' + pathPart.replace(/^https?:\\/\\/[^/]+/, '').replace(/^\\/+/, '');
    var previewMatch = pathPart.match(/^\\/preview\\/[^/]+(\\/.*)$/);
    if (previewMatch) {
      pathPart = previewMatch[1];
    }
    var params = new URLSearchParams(queryPart);
    return { pathname: pathPart, params: params };
  }

  function resolveActor(headers) {
    var authHeader = '';
    if (headers) {
      if (typeof headers.get === 'function') authHeader = headers.get('Authorization') || headers.get('authorization') || '';
      else authHeader = headers.Authorization || headers.authorization || '';
    }
    if (authHeader.indexOf('Bearer ') === 0 && state.signedInUser) {
      return {
        email: state.signedInUser.email,
        name: state.signedInUser.name,
        role: state.signedInUser.role,
        isPreviewImpersonation: false
      };
    }
    if (state.previewRole === 'admin' || state.previewRole === 'user') {
      return {
        email: state.previewRole + '@preview.local',
        name: state.previewRole === 'admin' ? 'Preview Admin' : 'Preview User',
        role: state.previewRole,
        isPreviewImpersonation: true
      };
    }
    return null;
  }

  window.fetch = async function(input, init) {
    var parsed = parseUrl(input);
    var p = parsed.pathname;
    var method = ((init && init.method) || 'GET').toUpperCase();
    var headers = (init && init.headers) || {};
    var body = {};
    if (init && typeof init.body === 'string' && init.body) {
      try { body = JSON.parse(init.body); } catch (e) { body = {}; }
    }

    if (tplId === 'ecommerce_store_app') {
      if (p === '/api/products' && method === 'GET') {
        var catParam = parsed.params.get('category') || 'All';
        var filteredProds = catParam === 'All'
          ? state.products.slice()
          : state.products.filter(function(item) { return item.category === catParam; });
        return jsonRes(200, { products: filteredProds, orders: state.storeOrders.slice(0, 10) });
      }
      if (p === '/api/orders' && method === 'POST') {
        var cname = String(body.customerName || '').trim();
        var cemail = String(body.customerEmail || '').trim().toLowerCase();
        var lines = Array.isArray(body.items) ? body.items : [];
        if (!cname || !cemail.includes('@') || lines.length === 0) {
          return jsonRes(400, { error: 'Customer name, valid email, and at least one item are required.' });
        }
        var total = 0;
        var count = 0;
        for (var i = 0; i < lines.length; i++) {
          var prod = state.products.find(function(pr) { return pr.id === Number(lines[i].productId); });
          var qty = Math.max(1, Math.min(20, Math.floor(Number(lines[i].qty || 1))));
          if (!prod) return jsonRes(400, { error: 'Selected product does not exist.' });
          total += Number(prod.price_cents) * qty;
          count += qty;
        }
        var nextOrdId = state.storeOrders.reduce(function(m, o) { return Math.max(m, o.id); }, 1042) + 1;
        var createdOrder = {
          id: nextOrdId,
          customer_name: cname,
          customer_email: cemail,
          total_cents: total,
          item_count: count,
          status: 'confirmed',
          created_at: new Date().toISOString()
        };
        state.storeOrders.unshift(createdOrder);
        return jsonRes(201, { order: createdOrder });
      }
    }

    if (tplId === 'editorial_launch_app') {
      if (p === '/api/waitlist' && method === 'GET') {
        return jsonRes(200, { signups: state.waitlist.slice(0, 25) });
      }
      if (p === '/api/waitlist' && method === 'POST') {
        var wlName = String(body.name || '').trim();
        var wlEmail = String(body.email || '').trim().toLowerCase();
        if (!wlName || !wlEmail.includes('@')) {
          return jsonRes(400, { error: 'Name and a valid work email are required.' });
        }
        if (state.waitlist.some(function(w) { return w.email === wlEmail; })) {
          return jsonRes(400, { error: 'This email is already on the early-access list.' });
        }
        var wlId = state.waitlist.reduce(function(m, w) { return Math.max(m, w.id); }, 0) + 1;
        var createdWl = {
          id: wlId,
          name: wlName,
          email: wlEmail,
          team_size: String(body.teamSize || '2–10 builders'),
          use_case: String(body.useCase || ''),
          created_at: new Date().toISOString()
        };
        state.waitlist.unshift(createdWl);
        return jsonRes(201, { signup: createdWl });
      }
    }

    if (tplId === 'ai_prompt_studio_app') {
      if (p === '/api/prompts' && method === 'GET') {
        return jsonRes(200, { prompts: state.prompts.slice(), evals: state.evals.slice(0, 12) });
      }
      if (p === '/api/prompts' && method === 'POST') {
        var prTitle = String(body.title || '').trim();
        var prTpl = String(body.user_template || '').trim();
        if (!prTitle || !prTpl) return jsonRes(400, { error: 'Title and prompt template are required.' });
        var prId = state.prompts.reduce(function(m, pr) { return Math.max(m, pr.id); }, 0) + 1;
        var savedPr = {
          id: prId,
          title: prTitle,
          category: String(body.category || 'Product'),
          model_hint: String(body.model_hint || 'Gemini 2.5 Flash'),
          system_prompt: String(body.system_prompt || ''),
          user_template: prTpl,
          sample_vars_json: JSON.stringify(body.sample_vars || {}),
          updated_at: new Date().toISOString()
        };
        state.prompts.push(savedPr);
        return jsonRes(201, { prompt: savedPr });
      }
      if (p === '/api/evals' && method === 'POST') {
        var targetPr = state.prompts.find(function(pr) { return pr.id === Number(body.promptId); });
        if (!targetPr) return jsonRes(400, { error: 'Prompt template not found.' });
        var varsObj = body.vars || {};
        var compiled = String(targetPr.user_template || '').replace(/\\{\\{\\s*([a-zA-Z0-9_]+)\\s*\\}\\}/g, function(_, key) {
          return Object.prototype.hasOwnProperty.call(varsObj, key) ? String(varsObj[key]) : '{{' + key + '}}';
        });
        var summary = Object.entries(varsObj).map(function(pair) { return pair[0] + '=' + String(pair[1]).slice(0, 28); }).join(' · ') || 'default';
        var evId = state.evals.reduce(function(m, ev) { return Math.max(m, ev.id); }, 0) + 1;
        var evRun = {
          id: evId,
          prompt_id: targetPr.id,
          prompt_title: targetPr.title,
          variables_summary: summary,
          output_preview: '[' + targetPr.model_hint + '] Compiled ' + compiled.length + ' chars:\\n' + compiled,
          latency_ms: 185,
          created_at: new Date().toISOString()
        };
        state.evals.unshift(evRun);
        return jsonRes(201, { evalRun: evRun });
      }
    }

    if (tplId === 'fullstack_auth_app') {
      if (p === '/api/auth/status' && method === 'GET') {
        return jsonRes(200, {
          hasUsers: state.users.length > 0,
          actor: resolveActor(headers),
          previewMode: true
        });
      }
      if (p === '/api/auth/register' && method === 'POST') {
        var regEmail = String(body.email || '').trim().toLowerCase();
        var regPass = String(body.password || '');
        if (!regEmail.includes('@') || regPass.length < 8) {
          return jsonRes(400, { error: 'Valid email and password (8+ chars) required.' });
        }
        if (state.users.some(function(u) { return u.email === regEmail; })) {
          return jsonRes(409, { error: 'Account already exists for this email.' });
        }
        var role = state.users.length === 0 ? 'admin' : 'user';
        var usr = { id: 'usr_' + Date.now(), email: regEmail, name: String(body.name || '').trim() || regEmail.split('@')[0], role: role, password: regPass };
        state.users.push(usr);
        state.signedInUser = usr;
        return jsonRes(201, { token: 'preview_tok_' + usr.id, user: usr });
      }
      if (p === '/api/auth/login' && method === 'POST') {
        var loginEmail = String(body.email || '').trim().toLowerCase();
        var loginPass = String(body.password || '');
        var hit = state.users.find(function(u) { return u.email === loginEmail && u.password === loginPass; });
        if (!hit) return jsonRes(401, { error: 'Invalid email or password.' });
        state.signedInUser = hit;
        return jsonRes(200, { token: 'preview_tok_' + hit.id, user: hit });
      }
      if (p === '/api/records' && method === 'GET') {
        return jsonRes(200, { records: state.records.slice(), authenticated: Boolean(resolveActor(headers)) });
      }
      if (p === '/api/records' && method === 'POST') {
        var actor = resolveActor(headers);
        if (!actor) return jsonRes(401, { error: 'Sign in or select a Preview Role to create records.' });
        var title = String(body.title || '').trim();
        if (!title) return jsonRes(400, { error: 'Title is required.' });
        var nextId = state.records.reduce(function(m, r) { return Math.max(m, r.id); }, 0) + 1;
        var created = { id: nextId, title: title, category: String(body.category || 'Operations'), status: 'active', owner_email: actor.email, created_at: new Date().toISOString() };
        state.records.unshift(created);
        return jsonRes(201, { record: created });
      }
      if (p.indexOf('/api/records/') === 0 && method === 'PATCH') {
        var patchActor = resolveActor(headers);
        if (!patchActor) return jsonRes(401, { error: 'Sign in to update record status.' });
        var patchId = Number(p.split('/').pop());
        var updatedStatus = null;
        state.records = state.records.map(function(r) {
          if (r.id !== patchId) return r;
          updatedStatus = r.status === 'active' ? 'pending' : r.status === 'pending' ? 'archived' : 'active';
          return Object.assign({}, r, { status: updatedStatus });
        });
        if (!updatedStatus) return jsonRes(404, { error: 'Record not found.' });
        return jsonRes(200, { ok: true, status: updatedStatus });
      }
      if (p.indexOf('/api/records/') === 0 && method === 'DELETE') {
        var delActor = resolveActor(headers);
        if (!delActor || delActor.role !== 'admin') return jsonRes(403, { error: 'Admin role required to delete records.' });
        var recId = Number(p.split('/').pop());
        state.records = state.records.filter(function(r) { return r.id !== recId; });
        return jsonRes(200, { ok: true });
      }
    }

    if (tplId === 'mobile_pwa_app') {
      if (p === '/api/entries' && method === 'GET') {
        return jsonRes(200, { entries: state.entries.slice() });
      }
      if (p === '/api/entries' && method === 'POST') {
        var entryTitle = String(body.title || '').trim();
        if (!entryTitle) return jsonRes(400, { error: 'Title is required.' });
        var cat = ['Ops', 'Product', 'Setup', 'Personal'].includes(String(body.category)) ? String(body.category) : 'Ops';
        var prio = ['High', 'Normal', 'Low'].includes(String(body.priority)) ? String(body.priority) : 'Normal';
        var newId = state.entries.reduce(function(m, e) { return Math.max(m, e.id); }, 0) + 1;
        var item = {
          id: newId,
          title: entryTitle,
          notes: String(body.notes || '').trim(),
          category: cat,
          priority: prio,
          completed: 0,
          created_at: new Date().toISOString()
        };
        state.entries.unshift(item);
        return jsonRes(201, { entry: item });
      }
      if (p.indexOf('/api/entries/') === 0 && method === 'PATCH') {
        var toggleId = Number(p.split('/').pop());
        var found = false;
        state.entries = state.entries.map(function(item) {
          if (item.id === toggleId) { found = true; return Object.assign({}, item, { completed: item.completed ? 0 : 1 }); }
          return item;
        });
        return found ? jsonRes(200, { ok: true }) : jsonRes(404, { error: 'Entry not found' });
      }
      if (p.indexOf('/api/entries/') === 0 && method === 'DELETE') {
        var rmId = Number(p.split('/').pop());
        var prevLen = state.entries.length;
        state.entries = state.entries.filter(function(item) { return item.id !== rmId; });
        return state.entries.length < prevLen ? jsonRes(200, { ok: true }) : jsonRes(404, { error: 'Entry not found' });
      }
    }

    if (tplId === 'saas_integrations_app') {
      if (p === '/api/config-status' && method === 'GET') {
        return jsonRes(200, {
          stripeConfigured: stripeConfigured,
          webhookConfigured: stripeConfigured,
          plans: state.plans.slice(),
          orders: state.orders.slice(0, 20)
        });
      }
      if (p === '/api/checkout' && method === 'POST') {
        if (!stripeConfigured) {
          return jsonRes(503, { error: 'Add STRIPE_SECRET_KEY in App Runtime Secrets before processing live payments.' });
        }
        var plan = state.plans.find(function(pl) { return pl.id === String(body.planId || 'starter'); });
        var email = String(body.email || '').trim().toLowerCase();
        if (!plan || !email.includes('@')) {
          return jsonRes(400, { error: 'Valid planId and customer email required.' });
        }
        var ordId = state.orders.reduce(function(m, o) { return Math.max(m, o.id); }, 0) + 1;
        var sessionId = 'cs_preview_' + ordId;
        state.orders.unshift({
          id: ordId,
          customer_email: email,
          plan_id: plan.id,
          amount_cents: plan.price_cents,
          status: 'pending',
          stripe_session_id: sessionId,
          created_at: new Date().toISOString()
        });
        return jsonRes(201, { checkoutUrl: null, sessionId: sessionId });
      }
    }

    // Dynamic fallback for AI-generated & custom saved templates
    var segs = p.replace(/^\\/+/, '').split('/').filter(Boolean);
    var resKeyRaw = (segs[0] === 'api' && segs[1]) ? segs[1].toLowerCase().replace(/[^a-z0-9_]/g, '_') : '';
    var colKeys = Object.keys(state.customCollections);
    if (colKeys.length > 0 && segs[0] === 'api') {
      var matchedKey = colKeys.find(function(k) {
        return k === resKeyRaw || k.replace(/_/g, '') === resKeyRaw.replace(/_/g, '') || k.indexOf(resKeyRaw) === 0 || resKeyRaw.indexOf(k) === 0;
      });
      if (!matchedKey && (resKeyRaw === 'overview' || resKeyRaw === 'dashboard' || resKeyRaw === 'home' || resKeyRaw === 'bootstrap' || resKeyRaw === 'data')) {
        var aggregatePayload = { ok: true };
        for (var ak = 0; ak < colKeys.length; ak++) {
          aggregatePayload[colKeys[ak]] = state.customCollections[colKeys[ak]].slice();
        }
        aggregatePayload.items = state.customCollections[colKeys[0]].slice();
        return jsonRes(200, aggregatePayload);
      }
      if (resKeyRaw === 'health' || resKeyRaw === 'status') {
        return jsonRes(200, { ok: true, status: 'ok' });
      }
      var activeCol = matchedKey || colKeys[0];
      var rows = state.customCollections[activeCol] || [];
      if (method === 'GET') {
        if (preferCustomArrayResponse) {
          return jsonRes(200, rows.slice());
        }
        var outPayload = { ok: true, items: rows.slice(), records: rows.slice(), entries: rows.slice(), data: rows.slice() };
        if (resKeyRaw) outPayload[resKeyRaw] = rows.slice();
        outPayload[activeCol] = rows.slice();
        return jsonRes(200, outPayload);
      }
      if (method === 'POST') {
        var nextCustomId = rows.reduce(function(m, r) { return Math.max(m, Number(r.id) || 0); }, 0) + 1;
        var createdRow = Object.assign({ id: nextCustomId, created_at: new Date().toISOString() }, body);
        rows.unshift(createdRow);
        state.customCollections[activeCol] = rows;
        var postResp = { ok: true, item: createdRow, record: createdRow, entry: createdRow, data: createdRow };
        return jsonRes(201, postResp);
      }
      if (method === 'DELETE' && segs[2]) {
        var delCustomId = Number(segs[2]);
        state.customCollections[activeCol] = rows.filter(function(r) { return Number(r.id) !== delCustomId; });
        return jsonRes(200, { ok: true });
      }
    }

    return jsonRes(200, { ok: true, items: [], records: [], entries: [] });
  };

  window.addEventListener('message', function(ev) {
    var msg = ev && ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'relay-preview-set-role' && tplId === 'fullstack_auth_app') {
      state.previewRole = msg.role === 'guest' ? '' : msg.role;
      if (typeof window.loadState === 'function') window.loadState();
    } else if (msg.type === 'relay-preview-set-stripe-mode' && tplId === 'saas_integrations_app') {
      stripeConfigured = Boolean(msg.stripeConfigured);
      if (typeof window.init === 'function') window.init();
    } else if (msg.type === 'relay-preview-webhook' && tplId === 'saas_integrations_app') {
      var targetStatus = msg.eventType === 'checkout.session.expired' ? 'expired' : 'paid';
      for (var i = 0; i < state.orders.length; i++) {
        if (state.orders[i].status === 'pending') {
          state.orders[i] = Object.assign({}, state.orders[i], { status: targetStatus });
          break;
        }
      }
      if (typeof window.init === 'function') window.init();
    }
  });
})();
</script>`;
}

function inlineCustomAssets(
  html: string,
  files: Array<{ path: string; content: string }>
): string {
  const findAsset = (rawHref: string): string | null => {
    const clean = rawHref.replace(/^\.?\//, '').split('?')[0];
    const hit =
      files.find((f) => f.path === clean) ??
      files.find((f) => f.path === `public/${clean}`) ??
      files.find((f) => f.path.endsWith(`/${clean}`));
    return hit ? hit.content : null;
  };

  let out = html.replace(
    /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi,
    (full, href: string) => {
      if (/^https?:\/\//i.test(href)) return full;
      const css = findAsset(href);
      return css !== null ? `<style>\n${css}\n</style>` : full;
    }
  );

  out = out.replace(
    /<script\s+[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (full, src: string) => {
      if (/^https?:\/\//i.test(src)) return full;
      const js = findAsset(src);
      return js !== null ? `<script>\n${js}\n</script>` : full;
    }
  );

  return out;
}

/**
 * Wraps the real generated `public/index.html` (or custom saved/AI-generated HTML)
 * with an in-memory fetch bridge so miniature cards and TemplatePreviewModal render
 * and execute the real template markup cleanly without empty API stubs.
 */
export function buildTemplatePreviewSrcDoc(
  templateId: string,
  name: string,
  tagline: string,
  options: TemplatePreviewOptions = {}
): string | null {
  const files =
    Array.isArray(options.customFiles) && options.customFiles.length > 0
      ? options.customFiles
      : buildStarterTemplateFiles(templateId, name, tagline);

  const htmlFile =
    files.find((f) => f.path === 'public/index.html') ??
    files.find((f) => f.path === 'index.html') ??
    files.find((f) => f.path.endsWith('.html'));
  if (!htmlFile) return null;

  let html = inlineCustomAssets(htmlFile.content, files);
  html = html.replace(/<link\s+rel=["']manifest["'][^>]*>\s*/gi, '');
  html = html.replace(/if\s*\(\s*['"]serviceWorker['"]\s+in\s+navigator\s*\)\s*\{[^}]*\}/gi, '');
  html = html.replace(/if\s*\(\s*['"]serviceWorker['"]\s+in\s+navigator\s*\)\s*[^\n;]+;/gi, '');

  const bridge = buildFetchBridgeScript(templateId, options);
  const firstScriptMatch = html.match(new RegExp(escapeRegExp('<script>'), 'i'));
  if (firstScriptMatch && firstScriptMatch.index !== undefined) {
    const idx = firstScriptMatch.index;
    return `${html.slice(0, idx)}${bridge}\n  ${html.slice(idx)}`;
  }
  const bodyCloseIdx = html.toLowerCase().lastIndexOf('</body>');
  if (bodyCloseIdx >= 0) {
    return `${html.slice(0, bodyCloseIdx)}${bridge}\n${html.slice(bodyCloseIdx)}`;
  }
  return `${html}\n${bridge}`;
}
