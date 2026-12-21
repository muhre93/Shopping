// Forstår danske sætninger som "Tilføj 2 liter sødmælk og rugbrød til Netto, og køb kylling og bleer i Rema 1000"
import { STORES, STORE, CATEGORIES, guessCategory } from './catalog.js';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALIASES = STORES.flatMap(s => s.aliases.map(a => [a, s.key])).sort((a, b) => b[0].length - a[0].length);
const STORE_ALT = ALIASES.map(([a]) => esc(a)).join('|');
const aliasToKey = a => (ALIASES.find(([x]) => x === a.toLowerCase().replace(/\s+/g, ' ')) || [])[1];

// "til Netto", "i Rema 1000", "hos Føtex", "fra Lidl", "Netto:" ...
const STORE_RE = new RegExp(`(?:^|[\\s,.;:!?])(?:(til|i|hos|fra|ved|på|i en|til en)\\s+)?(${STORE_ALT})(?=$|[\\s,.;:!?])(\\s*:)?`, 'gi');

// Hele ord (\b virker ikke med æøå: "pålæg" ville blive til "læg")
const VERB_RE = /^(?:\s|,|;|\.|(?:og|så|også|samt|husk|at|lige|vi|jeg|du|skal|have|mangler|tilføje?|købe?|skriv|sæt|put|hente?|noter?|tag|med|på|listen|indkøbslisten|til)(?![a-zæøåé0-9]))+/i;
const FILLER_RE = /^(?:noget|nogle|lidt|en smule|også)\s+/i;
const TAIL_RE = /\s+(?:også|med|tak|please|på listen|til listen)$/i;

const NUM_WORDS = { en: 1, et: 1, ei: 1, én: 1, ét: 1, to: 2, tre: 3, fire: 4, fem: 5, seks: 6, syv: 7, otte: 8, ni: 9, ti: 10, elleve: 11, tolv: 12, 'et par': 2, par: 2, halv: 0.5, halvt: 0.5, 'en halv': 0.5, 'et halvt': 0.5 };
const UNITS = {
  l: 'l', liter: 'l', dl: 'dl', cl: 'cl', ml: 'ml', kg: 'kg', kilo: 'kg', g: 'g', gram: 'g',
  stk: 'stk', 'stk.': 'stk', styk: 'stk', pk: 'pk', 'pk.': 'pk', pakke: 'pk', pakker: 'pk',
  pose: 'pose', poser: 'pose', bakke: 'bakke', bakker: 'bakke', dåse: 'dåse', dåser: 'dåse',
  flaske: 'fl', flasker: 'fl', fl: 'fl', bundt: 'bundt', bundter: 'bundt', rulle: 'rl', ruller: 'rl', rl: 'rl',
  glas: 'glas', net: 'net', kasse: 'ks', kasser: 'ks', ks: 'ks', karton: 'karton', kartoner: 'karton', bæger: 'bæger', bægre: 'bæger',
};
const NUM_ALT = Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).map(esc).join('|');
const UNIT_ALT = Object.keys(UNITS).sort((a, b) => b.length - a.length).map(esc).join('|');
const QTY_RE = new RegExp(`^(?:(\\d+(?:[.,]\\d+)?)\\s*|(${NUM_ALT})\\s+)(?:(${UNIT_ALT})(?![a-zæøå])\\s*)?(?:af\\s+)?(.+)$`, 'i');

export function parseQuantity(piece) {
  let s = piece.trim().replace(FILLER_RE, '').replace(TAIL_RE, '').trim();
  let qty = null, unit = null;
  const m = s.match(QTY_RE);
  if (m && m[4] && m[4].trim().length > 1) {
    const n = (m[1] || m[2]).toLowerCase();
    qty = NUM_WORDS[n] ?? parseFloat(n.replace(',', '.'));
    unit = m[3] ? UNITS[m[3].toLowerCase()] : null;
    s = m[4].trim();
  }
  // "mælk x2" / "mælk 2 stk"
  const t = s.match(new RegExp(`^(.+?)\\s+(?:x\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_ALT})?$`, 'i'));
  if (!qty && t) { s = t[1]; qty = parseFloat(t[2].replace(',', '.')); unit = t[3] ? UNITS[t[3].toLowerCase()] : null; }
  if (qty === 1 && !unit) qty = null; // "en agurk" → bare "Agurk"
  s = s.replace(FILLER_RE, '').replace(/[.!?]+$/, '').trim();
  return { name: s ? s[0].toUpperCase() + s.slice(1) : '', qty, unit };
}

function splitItems(segment) {
  return segment
    .split(/(?<!\d),|,(?!\d)|;|\n|\s+og\s+|\s+samt\s+|\s+plus\s+|\s*&\s*|\s*\+\s*/i)
    .map(p => p.replace(VERB_RE, '').trim())
    .filter(p => p && p.length > 1 && !/^(?:det|den|dem|alt|ting|varer)$/i.test(p));
}

function findStoreMentions(text) {
  const out = [];
  STORE_RE.lastIndex = 0;
  let m;
  while ((m = STORE_RE.exec(text))) {
    const key = aliasToKey(m[2]);
    if (!key) continue;
    // "365" alene uden forholdsord tæller ikke (kan være et tal)
    if (key === 'coop365' && /^365$/.test(m[2]) && !m[1]) continue;
    const start = m.index + (m[0].match(/^[\s,.;:!?]/) ? 1 : 0);
    out.push({ key, start, end: m.index + m[0].length, prep: !!m[1], colon: !!m[3] });
  }
  return out;
}

const BUY_ALL_RE = /\b(?:alt|det hele|alle varer(?:ne)?|hele listen)\b.*\b(?:er\s+)?(?:købt|handlet|taget)\b|\b(?:købt|handlet)\s+(?:alt|det hele|ind)\b/i;
const REMOVE_RE = /^\s*(?:fjern|slet|stryg)\s+(.+)$/i;

// Returnerer { actions: [ {type:'add', name, qty, unit, store, category} | {type:'buyAll', store} | {type:'remove', name, store} ] }
export function localParse(text, defaultStore = 'any') {
  const actions = [];
  const raw = (text || '').trim();
  if (!raw) return { actions };

  if (BUY_ALL_RE.test(raw)) {
    const st = findStoreMentions(raw)[0];
    actions.push({ type: 'buyAll', store: st ? st.key : defaultStore });
    return { actions };
  }
  const rm = raw.match(REMOVE_RE);
  if (rm) {
    const ms = findStoreMentions(rm[1]);
    let rest = rm[1];
    let store = null;
    if (ms.length) { store = ms[0].key; rest = rest.slice(0, ms[0].start).trim(); }
    for (const p of splitItems(rest)) actions.push({ type: 'remove', name: parseQuantity(p).name, store });
    return { actions };
  }

  const mentions = findStoreMentions(raw);
  const segments = [];
  if (!mentions.length) {
    segments.push({ text: raw, store: defaultStore });
  } else {
    let cursor = 0;
    mentions.forEach((mn, i) => {
      const before = raw.slice(cursor, mn.start);
      const leading = mn.colon || before.replace(VERB_RE, '').trim() === '';
      if (leading) {
        // "Netto: mælk, brød" eller "Til Netto mælk og brød" → teksten EFTER hører til butikken
        const nextStart = mentions[i + 1] ? mentions[i + 1].start : raw.length;
        let after = raw.slice(mn.end, nextStart);
        // hvis næste omtale er en efterstillet ("... i Rema"), så stop ved sidste komma/og-køb
        if (mentions[i + 1] && !mentions[i + 1].colon) {
          const cut = after.search(/,\s*(?:og\s+)?(?:køb|tilføj|husk|skriv|hent|så)\b|\.\s/i);
          if (cut > 0) { segments.push({ text: after.slice(0, cut), store: mn.key }); cursor = mn.end + cut; return; }
        }
        segments.push({ text: after, store: mn.key });
        cursor = nextStart;
      } else {
        segments.push({ text: before, store: mn.key });
        cursor = mn.end;
      }
    });
    if (cursor < raw.length) {
      const rest = raw.slice(cursor);
      if (rest.replace(VERB_RE, '').trim()) segments.push({ text: rest, store: defaultStore });
    }
  }

  for (const seg of segments) {
    for (const piece of splitItems(seg.text)) {
      const q = parseQuantity(piece);
      if (!q.name || q.name.length < 2) continue;
      actions.push({ type: 'add', ...q, store: seg.store, category: guessCategory(q.name) });
    }
  }
  return { actions };
}

// AI-parser via Cloudflare Worker (Gemini). Falder tilbage til lokal parser ved fejl.
export async function smartParse(text, { defaultStore = 'any', workerUrl = '', useAi = true } = {}) {
  const local = localParse(text, defaultStore);
  if (!useAi || !workerUrl) return { ...local, source: 'lokal' };
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    const res = await fetch(workerUrl.replace(/\/$/, '') + '/parse', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, defaultStore,
        stores: STORES.map(s => ({ key: s.key, name: s.name })),
        categories: CATEGORIES.map(c => ({ key: c.key, name: c.name })),
      }),
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('worker ' + res.status);
    const data = await res.json();
    const actions = (data.actions || []).map(a => {
      const store = STORE[a.store] ? a.store : (a.type === 'remove' ? null : defaultStore);
      if (a.type === 'add') {
        const name = String(a.name || '').trim();
        if (!name) return null;
        return {
          type: 'add', name: name[0].toUpperCase() + name.slice(1),
          qty: typeof a.qty === 'number' && a.qty > 0 && !(a.qty === 1 && !a.unit) ? a.qty : null,
          unit: a.unit || null, store,
          category: CATEGORIES.some(c => c.key === a.category) ? a.category : guessCategory(name),
        };
      }
      if (a.type === 'buyAll') return { type: 'buyAll', store: store || defaultStore };
      if (a.type === 'remove') return { type: 'remove', name: String(a.name || ''), store };
      return null;
    }).filter(Boolean);
    if (!actions.length) return { ...local, source: 'lokal' };
    return { actions, source: 'ai' };
  } catch (e) {
    return { ...local, source: 'lokal' };
  }
}
