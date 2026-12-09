// Markedsdag AI-parser – Cloudflare Worker (gratis plan).
// Hemmelighed: GEMINI_API_KEY (Google AI Studio, gratis). Valgfri variabel: MODEL.
import { localParse } from './parser.js';
import { STORE } from './catalog.js';

const PROJECT = 'shopping-3da7c';
const FB_KEY = 'AIzaSyAp4jhfwS8IGq3Y0CEEuY1UIMujD8uqJog'; // offentlig web-nøgle; adgang styres af firestore.rules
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
    if (url.pathname === '/watch/add' && req.method === 'POST') return watchAdd(req, origin);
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

// Uret: tekst → lokal dansk parser → varer skrives direkte i husstandens Firestore.
// Firestore-reglerne tillader kun oprettelse, når watchToken matcher husstandens nøgle.
async function watchAdd(req, origin) {
  let b;
  try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400, origin); }
  const hid = String(b.hid || ''), token = String(b.token || ''), text = String(b.text || '').slice(0, 400);
  if (!/^[A-Za-z0-9]{10,40}$/.test(hid) || token.length < 20) return json({ error: 'not paired' }, 403, origin);
  const { actions } = localParse(text, 'any');
  const adds = actions.filter(a => a.type === 'add').slice(0, 20);
  const added = [];
  for (const a of adds) {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const f = {
      name: { stringValue: a.name }, store: { stringValue: a.store }, category: { stringValue: a.category },
      qty: a.qty == null ? { nullValue: null } : { doubleValue: a.qty },
      unit: a.unit == null ? { nullValue: null } : { stringValue: a.unit },
      checked: { booleanValue: false }, addedBy: { stringValue: 'watch' },
      addedByName: { stringValue: String(b.name || 'Ur').slice(0, 30) + ' (ur)' },
      addedAt: { integerValue: String(Date.now()) }, viaWatch: { booleanValue: true }, watchToken: { stringValue: token },
    };
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/households/${hid}/items?documentId=${id}&key=${FB_KEY}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: f }) });
    if (r.status === 403 || r.status === 401) return json({ error: 'not paired' }, 403, origin);
    if (!r.ok) return json({ error: 'firestore ' + r.status, added }, 502, origin);
    added.push({ name: a.name, store: a.store, storeName: STORE[a.store]?.short || STORE[a.store]?.name || a.store });
  }
  return json({ added }, 200, origin);
}
