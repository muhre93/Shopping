// Markedsdag AI-parser – Cloudflare Worker (gratis plan).
// Hemmelighed: GEMINI_API_KEY (Google AI Studio, gratis). Valgfri variabel: MODEL.
import { localParse } from './parser.js';
import { STORE } from './catalog.js';

const PROJECT = 'shopping-3da7c';
const ALLOWED = [/^https:\/\/muhre93\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^https?:\/\/localhost$/, /^capacitor:\/\/localhost$/];

const cors = origin => ({
  'Access-Control-Allow-Origin': ALLOWED.some(r => r.test(origin || '')) ? origin : 'https://muhre93.github.io',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Vary': 'Origin',
});
const json = (data, status, origin) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors(origin) } });

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    const url = new URL(req.url);
    if (url.pathname === '/' ) return json({ ok: true, ai: !!env.GEMINI_API_KEY }, 200, origin);
    if (url.pathname === '/watch/add' && req.method === 'POST') return watchRoute(req, origin, env, watchAdd);
    if (url.pathname === '/watch/list' && req.method === 'POST') return watchRoute(req, origin, env, watchList);
    if (url.pathname === '/watch/toggle' && req.method === 'POST') return watchRoute(req, origin, env, watchToggle);
    if (url.pathname === '/watch/buyall' && req.method === 'POST') return watchRoute(req, origin, env, watchBuyAll);
    if (url.pathname === '/watch/delete' && req.method === 'POST') return watchRoute(req, origin, env, watchDelete);
    if (url.pathname !== '/parse' || req.method !== 'POST') return json({ error: 'not found' }, 404, origin);
    if (!ALLOWED.some(r => r.test(origin || ''))) return json({ error: 'origin' }, 403, origin);
    if (!env.GEMINI_API_KEY) return json({ error: 'no key' }, 503, origin);

    let body;
    try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400, origin); }
    const text = String(body.text || '').slice(0, 600);
    if (!text.trim()) return json({ actions: [] }, 200, origin);
    const stores = (body.stores || []).map(s => `${s.key} = ${s.name}`).join('\n');
    const cats = (body.categories || []).map(c => `${c.key} = ${c.name}`).join('\n');

    const prompt = `Du er parseren i en dansk indkøbsliste-app. Lav brugerens sætning om til handlinger.
Butikker (brug nøglen):\n${stores}\nVaregrupper (brug nøglen):\n${cats}
Regler:
- "add": én vare pr. handling. name = varens navn på dansk uden mængde (fx "Sødmælk"). qty = tal eller null. unit = l, dl, kg, g, stk, pk, pose, dåse, fl, rl eller null.
- store: butikken varen skal købes i. Hvis ingen butik er nævnt for varen, brug "${body.defaultStore || 'any'}". "Hvilken som helst butik"/"hvor som helst" = any.
- category: bedste varegruppe.
- Hvis brugeren siger at alt er købt/handlet i en butik: {"type":"buyAll","store":...}.
- Hvis brugeren vil fjerne/slette en vare: {"type":"remove","name":...,"store":... eller null}.
- Ret åbenlyse stavefejl fra talegenkendelse (fx "rema tusind" = rema).
Sætning: """${text}"""`;

    const model = env.MODEL || 'gemini-flash-latest';
    const schema = {
      type: 'OBJECT',
      properties: { actions: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
        type: { type: 'STRING', enum: ['add', 'buyAll', 'remove'] },
        name: { type: 'STRING', nullable: true }, qty: { type: 'NUMBER', nullable: true }, unit: { type: 'STRING', nullable: true },
        store: { type: 'STRING', nullable: true }, category: { type: 'STRING', nullable: true },
      }, required: ['type'] } } },
      required: ['actions'],
    };
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema },
      }),
    });
    if (!r.ok) return json({ error: 'gemini ' + r.status }, 502, origin);
    const data = await r.json();
    try {
      const out = JSON.parse(data.candidates[0].content.parts[0].text);
      return json({ actions: Array.isArray(out.actions) ? out.actions : [] }, 200, origin);
    } catch { return json({ error: 'parse' }, 502, origin); }
  },
};

// Uret: tekst → lokal dansk parser → varer på husstandens liste (samme regler som telefonen:
// dubletter lægges sammen, "fjern …" og "alt er købt i …" virker). Alt skrives i ét hug.
const norm = s => String(s || '').toLowerCase().replace(/[^a-zæøå0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const label = k => STORE[k]?.short || STORE[k]?.name || k;
async function watchAdd(env, hid, b) {
  const { actions } = localParse(String(b.text || '').slice(0, 2000), 'any');
  const buy = actions.find(a => a.type === 'buyAll');
  if (buy) {
    const r = await watchBuyAll(env, hid, { ...b, store: buy.store });
    return { added: [], message: r.count ? `✓ Alt købt i ${label(buy.store)}` : `Intet på listen til ${label(buy.store)}` };
  }
  const base = `${DOC_PATH}/households/${hid}`;
  const open = (await openItems(env, hid)).filter(i => !i.checked);
  const writes = [], added = [], removed = [], merged = new Map(), fresh = [];
  // Samme forsøg sendt to gange (dårligt net) må ikke tilføje varerne to gange
  const rid = /^[A-Za-z0-9-]{8,60}$/.test(b.rid || '') ? b.rid : crypto.randomUUID();
  writes.push({ update: { name: `${base}/watchreq/${rid}`, fields: { at: toFs(Date.now()) } }, currentDocument: { exists: false } });
  for (const a of actions.slice(0, 80)) {
    const n = norm(a.name);
    if (!n) continue;
    if (a.type === 'remove') {
      const pool = open.filter(i => !a.store || i.store === a.store);
      let hit = pool.filter(i => norm(i.name) === n);
      if (!hit.length) hit = pool.filter(i => ` ${norm(i.name)} `.includes(` ${n} `));
      hit.forEach(i => { if (!removed.includes(i)) { removed.push(i); writes.push({ delete: `${base}/items/${i.id}` }); } });
      continue;
    }
    const same = i => i.store === a.store && norm(i.name) === n && (i.unit || null) === (a.unit || null);
    const again = fresh.find(same), ex = open.find(same);
    if (again) again.qty = (again.qty || 1) + (a.qty || 1);
    else if (ex) merged.set(ex.id, (merged.get(ex.id) ?? (ex.qty || 1)) + (a.qty || 1));
    else fresh.push({ name: a.name, qty: a.qty ?? null, unit: a.unit ?? null, store: a.store, category: a.category });
    added.push({ name: a.name, store: a.store, storeName: label(a.store) });
  }
  for (const [id, qty] of merged) writes.push({ update: { name: `${base}/items/${id}`, fields: { qty: toFs(qty) } }, updateMask: { fieldPaths: ['qty'] }, currentDocument: { exists: true } });
  fresh.forEach((f, k) => writes.push({ update: { name: `${base}/items/${newId()}`, fields: Object.fromEntries(Object.entries({
    ...f, checked: false, addedBy: 'watch', addedByName: String(b.name || 'Ur').slice(0, 30) + ' (ur)', addedAt: Date.now() + k, viaWatch: true }).map(([x, v]) => [x, toFs(v)])) } }));
  if (added.length || removed.length) {
    try { await fs(env, `${DOCS}:commit`, { method: 'POST', body: JSON.stringify({ writes }) }); }
    catch (e) { if (e.status !== 409) throw e; } // allerede gemt i første forsøg
  }
  return { added, ...(removed.length && !added.length ? { message: `✓ Fjernet: ${removed.map(i => i.name).join(', ')}` } : {}) };
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Fuld adgang for uret (kræver hemmeligheden FIREBASE_SA = servicekonto-JSON) ----------
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const DOC_PATH = `projects/${PROJECT}/databases/(default)/documents`;
let saToken = null, saExp = 0;
const b64url = u8 => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
async function saAccess(env) {
  if (!env.FIREBASE_SA) return null;
  if (saToken && Date.now() < saExp - 60000) return saToken;
  const sa = JSON.parse(env.FIREBASE_SA);
  const now = Math.floor(Date.now() / 1000);
  const enc = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=' + unsigned + '.' + b64url(sig) });
  const j = await r.json();
  if (!j.access_token) throw new Error('servicekonto: ' + (j.error_description || j.error || r.status));
  saToken = j.access_token; saExp = Date.now() + (j.expires_in || 3600) * 1000;
  return saToken;
}
function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
}
function fromFs(x) {
  if (!x) return null;
  if ('stringValue' in x) return x.stringValue;
  if ('integerValue' in x) return Number(x.integerValue);
  if ('doubleValue' in x) return x.doubleValue;
  if ('booleanValue' in x) return x.booleanValue;
  if ('nullValue' in x) return null;
  if ('arrayValue' in x) return (x.arrayValue.values || []).map(fromFs);
  if ('mapValue' in x) return Object.fromEntries(Object.entries(x.mapValue.fields || {}).map(([k, v]) => [k, fromFs(v)]));
  return null;
}
async function fs(env, path, opts = {}) {
  const t = await saAccess(env);
  const r = await fetch(path.startsWith('http') ? path : DOCS + path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t, ...(opts.headers || {}) } });
  if (!r.ok) throw Object.assign(new Error('firestore ' + r.status), { status: r.status });
  return r.json();
}
async function watchRoute(req, origin, env, fn) {
  if (!env.FIREBASE_SA) return json({ error: 'setup' }, 503, origin);
  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400, origin); }
  const hid = String(b.hid || ''), token = String(b.token || '');
  if (!/^[A-Za-z0-9]{10,40}$/.test(hid) || token.length < 20) return json({ error: 'not paired' }, 403, origin);
  try {
    const hh = await fs(env, `/households/${hid}`);
    if (fromFs(hh.fields?.watchToken) !== token) return json({ error: 'not paired' }, 403, origin);
    return json(await fn(env, hid, b), 200, origin);
  } catch (e) { return json({ error: String(e.message || e) }, 502, origin); }
}
async function openItems(env, hid) {
  const out = []; let page = '';
  do {
    const r = await fs(env, `/households/${hid}/items?pageSize=300${page ? '&pageToken=' + page : ''}`);
    for (const d of r.documents || []) {
      const f = Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fromFs(v)]));
      if (f.bought) continue;
      out.push({ id: d.name.split('/').pop(), name: f.name, qty: f.qty ?? null, unit: f.unit ?? null, store: f.store || 'any', category: f.category || 'andet', checked: !!f.checked, addedAt: f.addedAt || 0 });
    }
    page = r.nextPageToken || '';
  } while (page);
  return out;
}
const CAT_ORDER = ['frugt', 'brod', 'mejeri', 'kod', 'frost', 'kolonial', 'drikke', 'snacks', 'baby', 'hus', 'pleje', 'dyr', 'andet'];
async function watchList(env, hid) {
  const items = await openItems(env, hid);
  items.sort((a, b) => (a.checked - b.checked) || (CAT_ORDER.indexOf(a.category) - CAT_ORDER.indexOf(b.category)) || (a.addedAt - b.addedAt));
  const counts = {};
  items.forEach(i => { if (!i.checked) counts[i.store] = (counts[i.store] || 0) + 1; });
  const stores = Object.keys(STORE).filter(k => items.some(i => i.store === k))
    .map(k => ({ key: k, name: STORE[k].short || STORE[k].name, count: counts[k] || 0 }))
    .sort((a, b) => (a.key === 'any') - (b.key === 'any') || b.count - a.count);
  return { stores, items: items.map(i => ({ id: i.id, name: i.name, qty: i.qty, unit: i.unit, store: i.store, checked: i.checked })) };
}
async function watchToggle(env, hid, b) {
  const id = String(b.id || ''); if (!/^[A-Za-z0-9_-]{4,60}$/.test(id)) throw new Error('bad id');
  const checked = !!b.checked;
  const fields = { checked, checkedBy: checked ? 'watch' : null, checkedByName: checked ? String(b.name || 'Ur').slice(0, 30) : null, checkedAt: checked ? Date.now() : null };
  const mask = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&');
  await fs(env, `/households/${hid}/items/${id}?${mask}&currentDocument.exists=true`, { method: 'PATCH', body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, toFs(v)])) }) });
  return { ok: true };
}
async function watchBuyAll(env, hid, b) {
  const store = String(b.store || '');
  if (!STORE[store]) throw new Error('bad store');
  // Afkrydsede "hvor som helst"-varer er taget på samme tur
  const its = (await openItems(env, hid)).filter(i => i.store === store || (i.store === 'any' && i.checked));
  if (!its.length) return { ok: true, count: 0 };
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const trip = { id, store, date: Date.now(), by: 'watch', byName: String(b.name || 'Ur').slice(0, 30),
    items: its.map(i => ({ name: i.name, qty: i.qty, unit: i.unit, category: i.category, from: i.store })) };
  const writes = [{ update: { name: `${DOC_PATH}/households/${hid}/trips/${id}`, fields: Object.fromEntries(Object.entries(trip).map(([k, v]) => [k, toFs(v)])) } },
    ...its.map(i => ({ delete: `${DOC_PATH}/households/${hid}/items/${i.id}` }))];
  await fs(env, `${DOCS}:commit`, { method: 'POST', body: JSON.stringify({ writes }) });
  return { ok: true, count: its.length };
}

async function watchDelete(env, hid, b) {
  const id = String(b.id || ''); if (!/^[A-Za-z0-9_-]{4,60}$/.test(id)) throw new Error('bad id');
  await fs(env, `/households/${hid}/items/${id}`, { method: 'DELETE' });
  return { ok: true };
}
