// Markedsdag AI-parser – Cloudflare Worker (gratis plan).
// Hemmelighed: GEMINI_API_KEY (Google AI Studio, gratis). Valgfri variabel: MODEL.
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
