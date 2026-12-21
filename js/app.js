import { CONFIG } from './config.js';
import { STORES, STORE, storeName, CATEGORIES, CAT, DEFAULT_ORDER, guessCategory, RECEIPT_CATS_DEFAULT, receiptStyle } from './catalog.js';
import { smartParse } from './parser.js';
import { backend, subscribe, newId, getDoc, NATIVE } from './data.js';
const SN = NATIVE ? window.Capacitor.Plugins.ShoppingNative : null;           // vores egen Android-plugin
const NSR = NATIVE ? SN : null;                                                  // egen native talegenkendelse (i ShoppingNative)
const WORKER = 'https://markedsdag-ai.muhre93.workers.dev';
const APK_URL = 'https://github.com/muhre93/Shopping/releases/latest';
import { detectCurrentStore } from './geo.js';
import { prepareFile, toChunks, dataUrlToBlob } from './files.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').toLowerCase().replace(/[^a-zæøå0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const kr = n => (n == null || n === '' || isNaN(n) ? '' : new Intl.NumberFormat('da-DK', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 }).format(n) + ' kr');
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date()); // dansk dato (ikke UTC – ellers er det "i går" efter midnat)
// "8.995,50", "8995,5", "49.95" og "6.499" forstås alle rigtigt
function parseAmount(v) {
  let s = String(v || '').replace(/[^\d.,-]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^-?\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  return parseFloat(s);
}
const fmtDate = d => (d ? new Date(d).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// ---------- Tilstand ----------
const S = { view: 'list', filter: 'all', here: null, items: [], trips: [], receipts: [], settings: {}, rcFilter: 'garanti', rcSearch: '', listening: false, lastSource: '' };
const DEV_KEY = 'md_device';
const dev = Object.assign({ autoNearest: true, radius: 25, dwell: 120, useAi: true, snooze: {}, notifyWarranty: true }, JSON.parse(localStorage.getItem(DEV_KEY) || '{}'));
// Engangs-skift: cirklen sættes til 25 m på telefoner, der havde den gamle standard (150 m)
if (!dev.v2) { if (dev.radius === 150) dev.radius = 25; dev.v2 = true; localStorage.setItem(DEV_KEY, JSON.stringify(dev)); }
const saveDev = () => localStorage.setItem(DEV_KEY, JSON.stringify(dev));
const me = () => backend.user || { uid: 'local', name: 'Mig' };
const firstName = () => (me().name || '').split(/[ @]/)[0];
const catOrder = store => {
  const o = S.settings.categoryOrder?.[store];
  return o ? [...o, ...DEFAULT_ORDER.filter(k => !o.includes(k))] : DEFAULT_ORDER;
};
const receiptCats = () => S.settings.receiptCats || RECEIPT_CATS_DEFAULT;
const isSnoozed = key => dev.snooze[key] === today();

// ---------- Små UI-hjælpere ----------
let toastTimer;
function toast(msg, undo, ms = 5000) {
  $('.toast')?.remove();
  clearTimeout(toastTimer);
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Fortryd</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { t.remove(); undo(); };
  document.body.appendChild(t);
  toastTimer = setTimeout(() => t.remove(), ms);
}
function sheet(html, mount) {
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog"><div class="grab"></div>${html}</div>`;
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); };
  bg._close = close;
  const onKey = e => e.key === 'Escape' && close();
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(bg);
  mount?.(bg.querySelector('.sheet'), close);
  return close;
}
const qtyLabel = it => (it.qty ? `${String(it.qty).replace('.', ',')}${it.unit ? ' ' + it.unit : it.qty > 1 ? '×' : ''}` : (it.unit || ''));
const catVars = key => { const c = CAT[key] || CAT.andet; return `--P:${c.P};--D:${c.D}`; };

// ---------- Opstart ----------
async function start() {
  if (NATIVE) { applyInsets(); window.addEventListener('resize', applyInsets); }
  if (!NATIVE && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  let r;
  try { r = await backend.init(); }
  catch (e) { console.error(e); return renderFatal(e); }
  if (r.state !== 'ready') return renderGate(r.state);
  boot();
}
let itemsReady; const itemsLoaded = new Promise(r => { itemsReady = r; });
function boot() {
  $('#nav').classList.remove('hidden');
  subscribe('items', a => { S.items = a; itemsReady(); syncCounts(); if (S.view === 'list') renderList(); });
  subscribe('trips', a => { S.trips = a.sort((x, y) => y.date - x.date); if (S.view === 'list') renderList(); });
  subscribe('receipts', a => { S.receipts = a; updateBadges(); if (S.view === 'receipts') renderReceipts(); });
  subscribe('settings', a => { S.settings = a.find(x => x.id === 'main') || {}; render(); });
  $$('.nav-btn').forEach(b => b.onclick = () => go(b.dataset.view));
  $('#fab').onclick = onFab;
  if (location.hash === '#kvitteringer') go('receipts'); else render();
  if (NATIVE) nativeBoot();
  if (dev.autoNearest) findHere(false);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && dev.autoNearest) findHere(false); });
}
function go(view) {
  S.view = view;
  if (voice && view !== 'list') finishVoice(true); // skifter man fane, gemmes det sagte
  $$('.nav-btn').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  setFab();
  window.scrollTo(0, 0);
  render();
}
function setFab() {
  const fab = $('#fab'), rc = S.view === 'receipts';
  fab.classList.toggle('violet', rc);
  fab.classList.remove('listening');
  fab.innerHTML = rc ? '<i class="ti ti-plus"></i>' : '<i class="ti ti-microphone"></i>';
  fab.setAttribute('aria-label', rc ? 'Tilføj kvittering' : 'Indtal varer');
}
function render() {
  if (S.view === 'list') renderList();
  else if (S.view === 'receipts') renderReceipts();
  else if (S.view === 'settings') renderSettings();
}

// ---------- Login / husstand ----------
function renderGate(state) {
  const app = $('#app');
  if (state === 'login') {
    app.innerHTML = `<div class="login"><p class="hand">Indkøb</p><p>Jeres fælles indkøbsliste og kvitteringer.</p>
      <button class="big-btn violet" id="login"><i class="ti ti-brand-google"></i> Log ind med Google</button></div>`;
    $('#login').onclick = async () => { try { const r = await backend.login(); r.state === 'ready' ? boot() : renderGate(r.state); } catch (e) { toast('Login mislykkedes: ' + (e.code || e.message)); } };
  } else if (state === 'nohousehold') {
    app.innerHTML = `<div class="login"><p class="hand">Hej ${esc(firstName())}</p>
      <p>Du er ikke med i en husstand endnu.</p>
      <button class="big-btn" id="create"><i class="ti ti-home-plus"></i> Opret ny husstand</button>
      <div class="note" style="text-align:left">Skal du med i en husstand, der allerede findes? Bed den anden om at tilføje <b>${esc(me().email)}</b> under Indstillinger → Husstand, og tryk så "Prøv igen".</div>
      <button class="big-btn ghost" id="retry"><i class="ti ti-refresh"></i> Prøv igen</button>
      <button class="big-btn ghost small" id="out">Log ud</button></div>`;
    $('#create').onclick = async () => { const r = await backend.createHousehold(); r.state === 'ready' ? boot() : renderGate(r.state); };
    $('#retry').onclick = () => location.reload();
    $('#out').onclick = () => backend.logout();
  }
}
function renderFatal(e) {
  $('#app').innerHTML = `<div class="empty"><i class="ti ti-plug-connected-x"></i><p class="hand">Hov</p><p>Appen kunne ikke starte: ${esc(e.message)}</p><button class="big-btn ghost" onclick="location.reload()">Prøv igen</button></div>`;
}

// ---------- Nærmeste butik ----------
async function findHere(manual) {
  try {
    const r = await detectCurrentStore(dev.radius);
    S.storesOk = true;
    syncNativeStores();
    if (r.store && !isSnoozed(r.store.chain)) {
      const changed = S.here?.id !== r.store.id;
      S.here = r.store;
      // Er appen lige åbnet fra en butiksbesked, bliver den på den butik
      if (manual || (changed && Date.now() - (S.launchAt || 0) > 120000)) S.filter = r.store.chain;
    } else S.here = r.store && manual ? r.store : null;
    if (S.view === 'list') renderList();
    return r;
  } catch (e) {
    if (manual) throw e;
  }
}

// ---------- Android-appen (native) ----------
function syncCounts() {
  if (!SN) return;
  const counts = {}, lists = {};
  openItems().filter(i => !i.checked).forEach(i => {
    counts[i.store] = (counts[i.store] || 0) + 1;
    (lists[i.store] ||= []).push((qtyLabel(i) ? qtyLabel(i) + ' ' : '') + i.name);
  });
  // Varenavnene bruges i notifikationen på telefon og ur
  SN.updateCounts({ counts, lists }).catch(() => {});
}
let syncTimer;
function syncNativeStores() {
  if (!SN) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    let c = null;
    try { c = JSON.parse(localStorage.getItem('md_stores_cache')); } catch {}
    // Er butikkerne ikke tjekket mod den aktuelle placering, sendes kun cirkel og ventetid (ellers kunne gamle butikker overskrive de rigtige)
    if (!S.storesOk) return SN.setup({ radius: dev.radius, dwellMs: dev.dwell * 1000 }).catch(e => console.warn(e));
    if (!c?.center) return; // også med 0 butikker: område-zonen skal sættes, så nye butikker hentes når du flytter dig
    SN.setup({ stores: c.stores.map(s => ({ id: s.id, chain: s.chain, name: s.name, lat: s.lat, lon: s.lon })),
      radius: dev.radius, dwellMs: dev.dwell * 1000, centerLat: c.center.lat, centerLon: c.center.lon }).catch(e => console.warn(e));
  }, 600);
}
async function handleLaunch(d) {
  if (!d?.store) return;
  S.launchAt = Date.now();
  if (S.view !== 'list') go('list');
  S.filter = d.store; renderList();
  if (d.action === 'buyAll') {
    // Startes appen fra beskeden, skal listen først være hentet
    await Promise.race([itemsLoaded, new Promise(r => setTimeout(r, 8000))]);
    buyAll(d.store);
  }
}
async function applyInsets() {
  try {
    const r = await SN.getInsets();
    document.documentElement.style.setProperty('--sat', (r.top || 0) + 'px');
    document.documentElement.style.setProperty('--sab', (r.bottom || 0) + 'px');
  } catch {}
}
async function nativeBoot() {
  if (NSR) nativeVoiceSetup();
  setTimeout(applyInsets, 800);
  SN.addListener('launch', handleLaunch);
  SN.addListener('back', onBack);
  try { handleLaunch(await SN.getLaunch()); } catch {}
  if (backend.mode === 'firebase') ensureWatchToken().then(() => pairWatch(false)).catch(e => console.warn(e));
  // Første gang: vis opsætningen af notifikationer
  if (!localStorage.getItem('md_native_intro')) { localStorage.setItem('md_native_intro', '1'); setTimeout(nativeSetupSheet, 800); }
}
// Androids tilbage-knap: luk det øverste ark → tilbage til listen → læg appen i baggrunden
function onBack() {
  if (voice) return finishVoice(false);
  const open = $$('.sheet-bg').pop();
  if (open) return open._close();
  if (S.view !== 'list') return go('list');
  if (S.filter !== 'all') { S.filter = 'all'; return renderList(); }
  SN.minimize();
}
async function ensureWatchToken(force) {
  const hh = backend.household;
  if (hh && !hh.watchToken && !force) await backend.refreshHousehold();
  if (hh && !hh.watchToken) {
    const a = new Uint8Array(24); crypto.getRandomValues(a);
    await backend.updateHousehold({ watchToken: [...a].map(b => b.toString(16).padStart(2, '0')).join('') });
  }
}
async function pairWatch(show) {
  if (!SN || backend.mode !== 'firebase' || !backend.household?.watchToken) { if (show) toast('Log ind først'); return; }
  try {
    const r = await SN.pairWatch({ hid: backend.household.id, token: backend.household.watchToken, name: firstName(), worker: WORKER });
    if (show) toast(r.watches ? 'Uret er forbundet' : 'Fandt intet ur – er det forbundet til telefonen?');
  } catch (e) { if (show) toast(e.message || 'Uret kunne ikke nås'); }
}
async function nativeStatus() { try { return await SN.status(); } catch { return null; } }
async function nativeSetupSheet() {
  const st = await nativeStatus(); if (!st) return;
  const row = (ok, title, sub, id, btn) => `<div class="list-row"><span class="mini" style="background:${ok ? '#C9F2D6' : 'var(--bg)'};color:${ok ? '#1C6A3A' : 'var(--ink-3)'}"><i class="ti ${ok ? 'ti-check' : 'ti-circle'}"></i></span>
    <span class="grow">${title}<br><span style="font-size:12px;color:var(--ink-2);font-weight:600">${sub}</span></span>${ok ? '' : `<button class="big-btn violet small" style="width:auto;padding:0 14px;margin:0" id="${id}">${btn}</button>`}</div>`;
  const close = sheet(`<h2>Besked i butikken</h2><p style="margin:0 2px 10px;color:var(--ink-2)">Fire trin, så telefonen kan give besked, når du er i en butik med varer på listen – også når appen er lukket.</p>
    <div class="card" style="padding:4px 12px">
      ${row(st.location, '1. Placering', 'Så appen kan finde butikkerne', 'nLoc', 'Tillad')}
      ${row(st.background, '2. Placering hele tiden', 'Vælg "Tillad altid" på næste skærm', 'nBg', 'Åbn')}
      ${row(st.notifications, '3. Notifikationer', 'Så beskeden kan vises', 'nNot', 'Tillad')}
      ${row(st.battery, '4. Batteri', 'Vælg "Tillad" / "Ubegrænset"' + (/samsung/i.test(st.manufacturer) ? ' – på Samsung også: Indstillinger → Batteri → Apps, der aldrig sover' : ''), 'nBat', 'Åbn')}
    </div>
    <p style="font-size:13px;color:var(--ink-2);margin:8px 2px">${st.geofences ? `Holder øje med ${Math.max(0, st.geofences - 1)} butikker i nærheden.` : 'Butikkerne hentes, når placering er slået til.'}</p>
    <button class="big-btn ghost small" id="nDone">Færdig</button>`,
  (el, closeSheet) => {
    const again = async () => { closeSheet(); await findHere(false); setTimeout(nativeSetupSheet, 300); };
    $('#nLoc', el) && ($('#nLoc', el).onclick = async () => { await SN.requestLocation(); again(); });
    $('#nBg', el) && ($('#nBg', el).onclick = async () => { await SN.requestBackground(); again(); });
    $('#nNot', el) && ($('#nNot', el).onclick = async () => { await SN.requestNotifications(); again(); });
    $('#nBat', el) && ($('#nBat', el).onclick = async () => { await SN.openBattery(); closeSheet(); });
    $('#nDone', el).onclick = closeSheet;
  });
  return close;
}

// Fejlfinding: hvad telefonen har gjort i baggrunden, og hvilke butikker den kender
async function diagnosticsSheet() {
  let d;
  try { d = await SN.diagnostics(); } catch { return toast('Kunne ikke hente fejlfinding'); }
  const st = await nativeStatus() || {};
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dist = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2));
  const center = { lat: d.centerLat, lon: d.centerLon };
  const stores = (d.stores || []).map(x => ({ ...x, d: dist(center, x) })).sort((a, b) => a.d - b.d);
  const chains = {};
  stores.forEach(x => { chains[x.chain] = (chains[x.chain] || 0) + 1; });
  let counts = {}; try { counts = JSON.parse(d.counts || '{}'); } catch {}
  const t = ms => new Date(ms).toLocaleString('da-DK', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const lines = [
    `Placering: ${st.location ? 'ja' : 'NEJ'} · Altid: ${st.background ? 'ja' : 'NEJ'} · Notifikationer: ${st.notifications ? 'ja' : 'NEJ'} · Batteri fri: ${st.battery ? 'ja' : 'NEJ'}`,
    `Butiks-zoner: ${Math.max(0, (d.registered || 0) - 1)}${d.geoError ? ' · FEJL: ' + d.geoError : ''}`,
    `Cirkel ${Math.round(d.radius)} m · ventetid ${Math.round(d.dwellMs / 1000)} sek · konto: ${d.hasAccount ? 'ja' : 'nej'}`,
    `Varer pr. butik: ${Object.entries(counts).map(([k, n]) => storeName(k) + ' ' + n).join(', ') || 'ingen'}`,
    `Kæder i området: ${Object.entries(chains).map(([k, n]) => storeName(k) + ' ' + n).join(', ') || 'ingen'}`,
  ];
  const log = (d.log || []).map(e => `${t(e.t)}  ${e.m}`);
  const text = [...lines, '', 'Nærmeste butikker:', ...stores.slice(0, 8).map(x => `${storeName(x.chain)} – ${x.name || '?'} (${(x.d / 1000).toFixed(1)} km)`), '', 'Log:', ...log].join('\n');
  sheet(`<h2>Fejlfinding</h2>
    <div class="card" style="font-size:13px;line-height:1.5">${lines.map(esc).join('<br>')}</div>
    <div class="card" style="font-size:13px"><h3>Nærmeste butikker</h3>${stores.slice(0, 8).map(x => `<div class="list-row" style="font-size:13px"><span class="grow">${esc(storeName(x.chain))} – ${esc(x.name || '?')}</span><span style="color:var(--ink-3)">${(x.d / 1000).toFixed(1)} km</span></div>`).join('') || '<p class="sub">Ingen – tryk "Find butik nu".</p>'}</div>
    <div class="card" style="font-size:12px;line-height:1.45;max-height:40dvh;overflow:auto"><h3>Hvad telefonen har gjort</h3>${log.length ? log.map(l => `<div style="padding:3px 0;border-bottom:1px solid var(--line)">${esc(l)}</div>`).join('') : '<p class="sub">Intet endnu.</p>'}</div>
    <div class="actions"><button class="big-btn ghost small" id="dClose">Luk</button><button class="big-btn violet small" id="dCopy"><i class="ti ti-copy"></i> Kopiér</button></div>`,
  (el, close) => {
    $('#dClose', el).onclick = close;
    $('#dCopy', el).onclick = async () => { try { await navigator.clipboard.writeText(text); toast('Kopieret – send det til Claude'); } catch { toast('Kunne ikke kopiere'); } };
  });
}

// ---------- Indkøbsliste ----------
function openItems() { return S.items.filter(i => !i.bought); }
function countFor(store) { return openItems().filter(i => i.store === store && !i.checked).length; }

function renderList() {
  const items = openItems();
  const f = S.filter;
  const storesWithItems = [...new Set(items.map(i => i.store))];
  let chipStores = STORES.filter(s => s.key !== 'any' && (storesWithItems.includes(s.key) || s.key === f || s.key === S.here?.chain));
  chipStores.sort((a, b) => (b.key === S.here?.chain) - (a.key === S.here?.chain) || countFor(b.key) - countFor(a.key));
  if (storesWithItems.includes('any') || f === 'any') chipStores.push(STORE.any);
  const totalOpen = items.filter(i => !i.checked).length;
  const title = f === 'all' ? 'Indkøbsliste' : storeName(f);
  const hereSticker = S.here && f === S.here.chain
    ? `<span class="sticker" title="${esc(S.here.name)}">Du er her</span>` : '';
  const placeholder = f === 'all' || f === 'any' ? 'Fx 2 l mælk og rugbrød til Netto' : `Fx mælk og æg (lander i ${storeName(f)})`;

  let body = '';
  if (!items.length) {
    body = `<div class="empty"><i class="ti ti-basket"></i><p class="hand">Listen er tom</p><p>Skriv eller indtal, hvad I mangler. Fx "kylling og bleer i Rema 1000".</p></div>`;
  } else if (f === 'all') {
    const order = [...storesWithItems].sort((a, b) => (a === 'any') - (b === 'any') || (b === S.here?.chain) - (a === S.here?.chain) || countFor(b) - countFor(a));
    for (const st of order) {
      const its = items.filter(i => i.store === st);
      const s = STORE[st] || { color: '#999' };
      body += `<div class="store-head"><span class="dot" style="background:${s.color}"></span>${esc(storeName(st))}<span class="cnt">${countFor(st)}</span></div>`;
      body += groupsHtml(its, st, true);
    }
    const checked = items.filter(i => i.checked).length;
    if (checked) body += `<div style="display:flex;gap:8px"><button class="big-btn ghost" id="moveChecked" style="flex:2"><i class="ti ti-check"></i> Flyt ${checked} til købt</button>
      <button class="big-btn ghost" id="delChecked" style="flex:1"><i class="ti ti-trash"></i> Slet ${checked}</button></div>`;
    body += `<button class="big-btn ghost small" id="clearList"><i class="ti ti-trash"></i> Slet hele indkøbslisten</button>`;
  } else {
    const its = items.filter(i => i.store === f);
    body += its.length ? groupsHtml(its, f) : `<div class="empty" style="padding:18px"><p>Intet på listen til ${esc(storeName(f))}.</p></div>`;
    if (f !== 'any') {
      const any = items.filter(i => i.store === 'any');
      if (any.length) body += `<div class="any-box"><h3><i class="ti ti-map-pin"></i> + ${any.length} fra "Hvilken som helst butik"</h3>${any.sort(byChecked).map(itemHtml).join('')}</div>`;
    }
    const chk = items.filter(i => i.checked && (i.store === f || (f !== 'any' && i.store === 'any'))).length;
    if (chk) body += `<div style="display:flex;gap:8px"><button class="big-btn violet" id="moveCheckedStore" style="flex:2"><i class="ti ti-check"></i> Flyt ${chk} til købt</button>
      <button class="big-btn ghost" id="delChecked" style="flex:1"><i class="ti ti-trash"></i> Slet ${chk}</button></div>`;
    if (its.length) body += `<button class="big-btn" id="buyAll"><i class="ti ti-shopping-cart-check"></i> Alt købt i ${esc(storeName(f))}</button>
      <button class="big-btn ghost small" id="clearList"><i class="ti ti-trash"></i> Slet listen til ${esc(storeName(f))}</button>`;
  }

  const quick = quickItems().filter(q => !items.some(i => norm(i.name) === q.n)).slice(0, 12);
  // Listen tegnes om, hver gang den anden retter noget – bevar det, man er ved at skrive
  const old = $('#addInput');
  const draft = old ? { v: old.value, f: document.activeElement === old, a: old.selectionStart, b: old.selectionEnd, d: old.disabled, c: $('.chips')?.scrollLeft, q: $('.quick')?.scrollLeft } : null;
  $('#app').innerHTML = `
    <div class="top"><div style="display:flex;align-items:center;gap:10px;min-width:0"><h1 class="hand">${esc(title)}</h1>${hereSticker}</div>
      <div style="display:flex"><button class="icon-btn" id="hist" aria-label="Købt-historik"><i class="ti ti-history"></i></button><button class="icon-btn" id="gear" aria-label="Indstillinger"><i class="ti ti-settings"></i></button></div></div>
    ${S.here && f === S.here.chain ? `<div style="margin:-6px 4px 10px;font-size:13px;color:var(--ink-2)">${esc(S.here.name || storeName(S.here.chain))}${S.here.street ? ', ' + esc(S.here.street) : ''} · <button id="snooze" style="text-decoration:underline;color:var(--ink-2);font-size:13px">ikke nu i dag</button></div>` : ''}
    <div class="chips">
      <button class="chip ${f === 'all' ? 'on' : ''}" data-f="all">Alle <span class="n">${totalOpen}</span></button>
      ${chipStores.map(s => `<button class="chip ${f === s.key ? 'on' : ''}" data-f="${s.key}"><span class="dot" style="background:${s.color}"></span>${esc(s.short || s.name)} <span class="n">${countFor(s.key)}</span></button>`).join('')}
      <button class="chip" id="pickStore" aria-label="Vælg butik"><i class="ti ti-plus"></i></button>
    </div>
    <form class="adder" id="adder"><input id="addInput" autocomplete="off" enterkeyhint="send" placeholder="${esc(placeholder)}"><button class="go" aria-label="Tilføj"><i class="ti ti-arrow-up"></i></button></form>
    ${S.lastSource ? `<div class="parse-hint">${S.lastSource}</div>` : ''}
    ${quick.length ? `<div class="quick">${quick.map(q => `<button data-q="${esc(q.n)}">+ ${esc(q.name)}</button>`).join('')}</div>` : ''}
    ${body}`;

  $('#gear').onclick = () => go('settings');
  $('#hist').onclick = historySheet;
  if (draft) {
    const n = $('#addInput');
    n.value = draft.v; n.disabled = draft.d;
    if (draft.f) { n.focus({ preventScroll: true }); n.setSelectionRange(draft.a, draft.b); }
    $('.chips').scrollLeft = draft.c || 0;
    if ($('.quick')) $('.quick').scrollLeft = draft.q || 0;
  }
  $('#snooze') && ($('#snooze').onclick = () => { dev.snooze[S.here.chain] = today(); saveDev(); SN?.snooze({ chain: S.here.chain }); S.filter = 'all'; toast(`${storeName(S.here.chain)} er sat på pause i dag`); S.here = null; renderList(); });
  $$('.chip[data-f]').forEach(c => c.onclick = () => { S.filter = c.dataset.f; renderList(); });
  $('#pickStore').onclick = pickStoreSheet;
  $('#adder').onsubmit = e => { e.preventDefault(); const v = $('#addInput').value.trim(); if (v) addFromText(v); };
  $$('.quick button').forEach(b => b.onclick = () => addQuick(b.dataset.q));
  $$('.item').forEach(el => {
    el.onclick = e => { if (e.target.closest('.more')) return editItem(el.dataset.id); toggle(el.dataset.id); };
  });
  $('#buyAll') && ($('#buyAll').onclick = () => buyAll(f));
  $('#moveChecked') && ($('#moveChecked').onclick = moveChecked);
  $('#clearList') && ($('#clearList').onclick = () => clearList(f));
  $('#delChecked') && ($('#delChecked').onclick = () => deleteChecked(f));
  $('#moveCheckedStore') && ($('#moveCheckedStore').onclick = () => moveCheckedStore(f));
}
const byChecked = (a, b) => (a.checked - b.checked) || (a.addedAt - b.addedAt);
function groupsHtml(its, store, compact) {
  const order = catOrder(store);
  const groups = {};
  its.forEach(i => (groups[CAT[i.category] ? i.category : 'andet'] ||= []).push(i));
  return order.filter(k => groups[k]).map(k => {
    const c = CAT[k];
    return `<div class="group" style="${catVars(k)}"><h3><i class="ti ${c.icon}"></i>${esc(c.name)}</h3>${groups[k].sort(byChecked).map(itemHtml).join('')}</div>`;
  }).join('');
}
function itemHtml(i) {
  const q = qtyLabel(i);
  const who = i.checked && i.checkedByName && i.checkedBy !== me().uid ? `<span class="who">· ${esc(i.checkedByName)}</span>` : '';
  return `<div class="item ${i.checked ? 'done' : ''}" data-id="${i.id}" role="checkbox" aria-checked="${!!i.checked}" tabindex="0">
    <span class="cb">${i.checked ? '<i class="ti ti-check"></i>' : ''}</span>
    <span class="txt">${q ? `<span class="q">${esc(q)}</span>` : ''}${esc(i.name)}${who}${i.note ? `<span class="meta">${esc(i.note)}</span>` : ''}</span>
    <button class="more" aria-label="Rediger ${esc(i.name)}"><i class="ti ti-dots"></i></button></div>`;
}

function toggle(id) {
  const it = getDoc('items', id); if (!it) return;
  const checked = !it.checked;
  backend.update('items', id, { checked, checkedBy: checked ? me().uid : null, checkedByName: checked ? firstName() : null, checkedAt: checked ? Date.now() : null });
  if (navigator.vibrate) navigator.vibrate(12);
}

async function addFromText(text) {
  if ($('#addInput')) $('#addInput').disabled = true;
  const defaultStore = S.filter === 'all' ? 'any' : S.filter;
  const r = await smartParse(text, { defaultStore, workerUrl: CONFIG.workerUrl, useAi: dev.useAi });
  const inp = $('#addInput');
  if (inp) { inp.disabled = false; if (r.actions.length) inp.value = ''; }
  const adds = r.actions.filter(a => a.type === 'add');
  const created = [], merged = [];
  for (const a of r.actions) {
    if (a.type === 'buyAll') { S.lastSource = ''; return buyAll(a.store); }
    if (a.type === 'remove') {
      // Hele ord: "fjern mælk" må ikke tage Mælkesnitter med, og et tomt navn må ikke ramme alt
      const want = norm(a.name);
      const pool = want ? openItems().filter(i => !a.store || i.store === a.store) : [];
      let hit = pool.filter(i => norm(i.name) === want);
      if (!hit.length) hit = pool.filter(i => ` ${norm(i.name)} `.includes(` ${want} `));
      hit.forEach(i => backend.remove('items', i.id));
      if (hit.length) toast(`Fjernet: ${hit.map(i => i.name).join(', ')}`, () => hit.forEach(i => backend.set('items', i.id, i)));
      else toast(`Fandt ikke "${a.name}" på listen`);
    }
  }
  for (const a of adds) {
    const ex = openItems().find(i => !i.checked && i.store === a.store && norm(i.name) === norm(a.name));
    if (ex && (ex.unit || null) === (a.unit || null)) {
      const before = { qty: ex.qty ?? null };
      await backend.update('items', ex.id, { qty: (ex.qty || 1) + (a.qty || 1) });
      merged.push({ id: ex.id, before });
    } else {
      const id = newId();
      await backend.set('items', id, { name: a.name, qty: a.qty ?? null, unit: a.unit ?? null, store: a.store, category: a.category || guessCategory(a.name),
        checked: false, addedBy: me().uid, addedByName: firstName(), addedAt: Date.now() });
      created.push(id);
    }
  }
  if (adds.length) {
    const stores = [...new Set(adds.map(a => a.store))];
    S.lastSource = `${r.source === 'ai' ? '<i class="ti ti-sparkles"></i> AI' : 'Forstået'}: ${adds.map(a => `${esc(a.name)} → ${esc(storeName(a.store))}`).join(' · ')}`;
    if (S.filter !== 'all' && stores.length === 1 && stores[0] !== S.filter && S.filter !== 'any') S.filter = stores[0];
    renderList();
    toast(`${adds.length} ${adds.length === 1 ? 'vare' : 'varer'} tilføjet`, () => {
      created.forEach(id => backend.remove('items', id));
      merged.forEach(m => backend.update('items', m.id, m.before));
    });
    $('#addInput')?.focus();
  } else if (!r.actions.length) toast('Jeg fandt ingen varer i den sætning');
}

function quickItems() {
  const hidden = S.settings.hiddenQuick || [];
  const m = new Map();
  S.trips.slice(0, 40).forEach((t, ti) => (t.items || []).forEach(i => {
    const n = norm(i.name); if (!n || hidden.includes(n)) return;
    const cur = m.get(n) || { n, name: i.name, count: 0, store: t.store, category: i.category, last: ti };
    cur.count++; m.set(n, cur);
  }));
  return [...m.values()].filter(x => x.count >= 2).sort((a, b) => b.count - a.count || a.last - b.last);
}
async function addQuick(n) {
  const q = quickItems().find(x => x.n === n); if (!q) return;
  const store = S.filter === 'all' ? q.store : S.filter;
  const id = newId();
  await backend.set('items', id, { name: q.name, qty: null, unit: null, store, category: q.category || guessCategory(q.name), checked: false, addedBy: me().uid, addedByName: firstName(), addedAt: Date.now() });
  toast(`${q.name} → ${storeName(store)}`, () => backend.remove('items', id), 3000);
}

function pickStoreSheet() {
  sheet(`<h2>Vælg butik</h2><div class="seg">${STORES.map(s => `<button data-k="${s.key}"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${s.color};margin-right:6px"></span>${esc(s.name)}</button>`).join('')}</div>`,
    (el, close) => $$('button[data-k]', el).forEach(b => b.onclick = () => { S.filter = b.dataset.k; close(); renderList(); }));
}

function editItem(id) {
  const it = getDoc('items', id); if (!it) return;
  sheet(`<h2>Ret vare</h2>
    <label>Vare</label><input id="eName" value="${esc(it.name)}">
    <div class="row2"><div><label>Antal</label><input id="eQty" inputmode="decimal" value="${it.qty ?? ''}"></div>
    <div><label>Enhed</label><input id="eUnit" value="${esc(it.unit || '')}" placeholder="l, kg, pk…"></div></div>
    <label>Butik</label><select id="eStore">${STORES.map(s => `<option value="${s.key}" ${s.key === it.store ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
    <label>Varegruppe</label><select id="eCat">${CATEGORIES.map(c => `<option value="${c.key}" ${c.key === it.category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <label>Note</label><input id="eNote" value="${esc(it.note || '')}" placeholder="Fx økologisk, det store glas">
    ${it.addedByName ? `<p style="font-size:12px;color:var(--ink-3);margin:10px 2px 0">Tilføjet af ${esc(it.addedByName)} ${fmtDate(it.addedAt)}</p>` : ''}
    <div class="actions"><button class="big-btn ghost" id="eDel"><i class="ti ti-trash"></i> Slet</button><button class="big-btn violet" id="eSave">Gem</button></div>`,
  (el, close) => {
    $('#eSave', el).onclick = () => {
      const qty = parseFloat(($('#eQty', el).value || '').replace(',', '.'));
      backend.update('items', id, { name: $('#eName', el).value.trim() || it.name, qty: isNaN(qty) ? null : qty, unit: $('#eUnit', el).value.trim() || null,
        store: $('#eStore', el).value, category: $('#eCat', el).value, note: $('#eNote', el).value.trim() || null });
      close();
    };
    $('#eDel', el).onclick = () => { backend.remove('items', id); close(); toast(`${it.name} slettet`, () => backend.set('items', id, it)); };
  });
}

// "Alt købt i Meny": varer flyttes til en indkøbstur (historik) – kan fortrydes
async function buyAll(store) {
  const its = openItems().filter(i => i.store === store);
  if (!its.length) return toast(`Der er intet på listen til ${storeName(store)}`);
  const trip = await saveTrip(store, its);
  toast(`Alt købt i ${storeName(store)}`, () => undoTrip(trip, its), 6000);
  const any = store !== 'any' ? openItems().filter(i => i.store === 'any') : [];
  if (any.length) askAnyItems(store, any, trip, its);
  else askReceipt(store, trip);
}
async function saveTrip(store, its) {
  const trip = { id: newId(), store, date: Date.now(), by: me().uid, byName: firstName(),
    items: its.map(i => ({ name: i.name, qty: i.qty ?? null, unit: i.unit ?? null, category: i.category, from: i.store })) };
  await backend.set('trips', trip.id, trip);
  its.forEach(i => backend.remove('items', i.id));
  return trip;
}
function undoTrip(trip, its) {
  trip.undone = true;
  $$('.sheet-bg').forEach(b => b._close()); // spørgsmål om bon/varer hører til turen, der fortrydes
  its.forEach(i => backend.set('items', i.id, i));
  backend.remove('trips', trip.id);
}
function askAnyItems(store, any, trip, its) {
  sheet(`<h2>Tog du også dem her?</h2><p style="margin:0 2px 10px;color:var(--ink-2)">Varer fra "Hvilken som helst butik"</p>
    <div class="card" style="padding:6px 12px">${any.map(i => `<label class="switch" style="margin:0;color:var(--ink);font-size:16px"><span>${esc(qtyLabel(i) ? qtyLabel(i) + ' ' : '')}${esc(i.name)}</span><input type="checkbox" value="${i.id}" ${i.checked ? 'checked' : ''}></label>`).join('')}</div>
    <div class="actions"><button class="big-btn ghost" id="aNo">Nej</button><button class="big-btn" id="aYes">Ja, de valgte</button></div>`,
  (el, close) => {
    $('#aYes', el).onclick = async () => {
      const ids = $$('input:checked', el).map(x => x.value);
      const picked = any.filter(i => ids.includes(i.id));
      if (picked.length) {
        its.push(...picked); // så Fortryd også lægger dem tilbage
        trip.items = [...trip.items, ...picked.map(i => ({ name: i.name, qty: i.qty ?? null, unit: i.unit ?? null, category: i.category, from: 'any' }))];
        await backend.update('trips', trip.id, { items: trip.items });
        picked.forEach(i => backend.remove('items', i.id));
      }
      close(); askReceipt(store, trip);
    };
    $('#aNo', el).onclick = () => { close(); askReceipt(store, trip); };
  });
}
function askReceipt(store, trip) {
  sheet(`<h2>Tag billede af bonen?</h2><p style="margin:0 2px 12px;color:var(--ink-2)">Så ligger den under Kvitteringer, knyttet til turen i ${esc(storeName(store))}.</p>
    <div class="file-pick"><button class="big-btn violet" id="rCam"><i class="ti ti-camera"></i> Tag billede</button><button class="big-btn ghost" id="rFile"><i class="ti ti-file-upload"></i> Vælg fil</button></div>
    <button class="big-btn ghost small" id="rSkip" style="margin-top:10px">Ikke nu</button>`,
  (el, close) => {
    const pre = { title: `Indkøb ${storeName(store)}`, store: store === 'any' ? '' : storeName(store), category: 'Dagligvarer', warrantyMonths: 0, date: today(), tripId: trip.id };
    $('#rCam', el).onclick = () => { close(); pickFile('camera', f => receiptForm(pre, f)); };
    $('#rFile', el).onclick = () => { close(); pickFile('any', f => receiptForm(pre, f)); };
    $('#rSkip', el).onclick = close;
  });
}
// Købt-historik: alle indkøbsture ("Alt købt i …")
function historySheet() {
  const trips = S.trips;
  const day = d => new Date(d).toLocaleDateString('da-DK', { weekday: 'short', day: 'numeric', month: 'short' });
  const html = trips.length ? trips.map(t => {
    const st = STORE[t.store] || { color: '#999' };
    const rc = S.receipts.find(r => r.tripId === t.id);
    return `<button class="rc" data-trip="${t.id}" style="--P:var(--card);--D:var(--ink-2)">
      <span class="ic" style="background:var(--bg)"><span style="width:14px;height:14px;border-radius:50%;background:${st.color}"></span></span>
      <span class="t"><b>${esc(storeName(t.store))}</b><span>${day(t.date)} · ${(t.items || []).length} varer${t.byName ? ' · ' + esc(t.byName) : ''}</span></span>
      ${rc ? '<span class="sticker plain"><i class="ti ti-receipt"></i> Bon</span>' : ''}</button>`;
  }).join('') : '<div class="empty" style="padding:18px"><i class="ti ti-history"></i><p>Her kommer jeres indkøbsture, når I trykker "Alt købt i …" eller flytter afkrydsede varer til købt.</p></div>';
  sheet(`<h2>Købt</h2>${html}`, (el, close) => {
    $$('[data-trip]', el).forEach(b => b.onclick = () => { close(); tripSheet(b.dataset.trip); });
  });
}
function tripSheet(id) {
  const t = S.trips.find(x => x.id === id); if (!t) return;
  const rc = S.receipts.find(r => r.tripId === t.id);
  const its = t.items || [];
  sheet(`<h2>${esc(storeName(t.store))}</h2>
    <p style="margin:-4px 2px 10px;color:var(--ink-2)">${new Date(t.date).toLocaleString('da-DK', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}${t.byName ? ' · ' + esc(t.byName) : ''}</p>
    <div class="card" style="padding:4px 12px">${its.map((i, n) => `<div class="list-row"><span class="tag" style="${catVars(i.category)}"><i class="ti ${(CAT[i.category] || CAT.andet).icon}"></i></span><span class="grow">${qtyLabel(i) ? esc(qtyLabel(i)) + ' ' : ''}${esc(i.name)}</span><button class="icon-btn" data-again="${n}" aria-label="Læg ${esc(i.name)} på listen igen"><i class="ti ti-plus"></i></button></div>`).join('')}</div>
    <button class="big-btn violet small" id="tAll"><i class="ti ti-repeat"></i> Læg alle på listen igen</button>
    ${rc ? '<button class="big-btn ghost small" id="tRc"><i class="ti ti-receipt"></i> Se bonen</button>' : '<button class="big-btn ghost small" id="tAddRc"><i class="ti ti-camera"></i> Tilføj bon</button>'}
    <div class="actions"><button class="big-btn ghost small" id="tBack">Tilbage</button><button class="big-btn ghost small" id="tDel"><i class="ti ti-trash"></i> Slet tur</button></div>`,
  (el, close) => {
    const again = list => {
      list.forEach(i => backend.set('items', newId(), { name: i.name, qty: i.qty ?? null, unit: i.unit ?? null, store: i.from || t.store, category: i.category || guessCategory(i.name), checked: false, addedBy: me().uid, addedByName: firstName(), addedAt: Date.now() }));
      toast(`${list.length === 1 ? list[0].name + ' er' : list.length + ' varer er'} lagt på listen igen`);
    };
    $$('[data-again]', el).forEach(b => b.onclick = () => { again([its[+b.dataset.again]]); b.style.visibility = 'hidden'; });
    $('#tAll', el).onclick = () => { again(its); close(); };
    $('#tBack', el).onclick = () => { close(); historySheet(); };
    $('#tRc', el) && ($('#tRc', el).onclick = () => { close(); receiptDetail(rc.id); });
    $('#tAddRc', el) && ($('#tAddRc', el).onclick = () => { close(); askReceipt(t.store, t); });
    let armed = false;
    $('#tDel', el).onclick = () => {
      if (!armed) { armed = true; $('#tDel', el).textContent = 'Tryk igen for at slette'; return; }
      backend.remove('trips', t.id); close(); toast('Turen er slettet', () => backend.set('trips', t.id, t));
    };
  });
}

// Slet de afkrydsede varer (uden at gemme dem som købt). Kan fortrydes.
function deleteChecked(store) {
  const its = openItems().filter(i => i.checked && (store === 'all' || i.store === store || (store !== 'any' && i.store === 'any')));
  if (!its.length) return;
  its.forEach(i => backend.remove('items', i.id));
  toast(`${its.length} ${its.length === 1 ? 'vare' : 'varer'} slettet`, () => its.forEach(i => backend.set('items', i.id, i)), 6000);
}

// Slet en hel liste (én butik eller alt) – uden at gemme som købt. Kan fortrydes.
function clearList(store) {
  const its = openItems().filter(i => store === 'all' || i.store === store);
  if (!its.length) return;
  const what = store === 'all' ? 'hele indkøbslisten' : `listen til ${storeName(store)}`;
  sheet(`<h2>Slet ${esc(what)}?</h2><p style="margin:0 2px 12px;color:var(--ink-2)">${its.length} ${its.length === 1 ? 'vare' : 'varer'} bliver fjernet hos jer begge. Du kan fortryde lige bagefter.</p>
    <div class="actions"><button class="big-btn ghost" id="cNo">Annullér</button><button class="big-btn" id="cYes"><i class="ti ti-trash"></i> Slet</button></div>`,
  (el, close) => {
    $('#cNo', el).onclick = close;
    $('#cYes', el).onclick = () => {
      its.forEach(i => backend.remove('items', i.id));
      close();
      toast(`${its.length} ${its.length === 1 ? 'vare' : 'varer'} slettet`, () => its.forEach(i => backend.set('items', i.id, i)), 7000);
    };
  });
}
// Butiksvisning: de afkrydsede (inkl. "hvor som helst") gemmes som en tur i butikken; resten bliver på listen
async function moveCheckedStore(store) {
  const its = openItems().filter(i => i.checked && (i.store === store || (store !== 'any' && i.store === 'any')));
  if (!its.length) return;
  const trip = await saveTrip(store, its);
  const rest = openItems().filter(i => i.store === store && !i.checked).length;
  toast(`${its.length} flyttet til købt${rest ? ` · ${rest} venter til næste gang` : ''}`, () => undoTrip(trip, its), 6000);
}
async function moveChecked() {
  const checked = openItems().filter(i => i.checked);
  const byStore = {};
  checked.forEach(i => (byStore[i.store] ||= []).push(i));
  const trips = [];
  for (const [st, its] of Object.entries(byStore)) trips.push([await saveTrip(st, its), its]);
  toast(`${checked.length} varer flyttet til købt`, () => trips.forEach(([t, its]) => undoTrip(t, its)));
}

// ---------- Tale ----------
// Lytter indtil du trykker igen, eller indtil der har været stille i et stykke tid.
const SILENCE_MS = 6000;      // stilhed efter du har sagt noget → færdig
const NOTHING_MS = 10000;     // intet sagt overhovedet → giv op
let rec, voice = null;
function onFab() {
  if (S.view === 'receipts') return receiptForm({});
  if (S.view !== 'list') go('list');
  if (voice) return finishVoice(true);
  if (NSR) return startNative();
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('#addInput')?.focus(); return toast('Brug mikrofonen på tastaturet til at indtale'); }
  voice = { committed: '', session: '', timer: null, said: false };
  showVoice();
  startRec(SR);
  armTimer();
}
// Android-appen: telefonens egen talegenkendelse (WebView har ingen)
// Android: egen talegenkendelse i ShoppingNative. Den samler selv teksten og lytter videre gennem pauser.
let nsrHooked = false;
function nativeVoiceSetup() {
  if (nsrHooked) return;
  nsrHooked = true;
  SN.addListener('voice', d => {
    if (!voice?.native) return;
    if (d.type === 'ready') { setVoiceReady(); return; }
    if (d.type === 'error') {
      if (d.text === 'perm') { finishVoice(false); toast('Giv appen lov til at bruge mikrofonen'); }
      else if (d.text === 'lang') { finishVoice(false); toast('Dansk talegenkendelse mangler på telefonen – hent dansk under Google → Stemme'); }
      else if (d.text === 'network') toast('Talegenkendelsen mangler net');
      return;
    }
    if (d.type === 'end') { voice.session = d.text || voice.session; finishVoice(true, true); return; }
    if (d.text) { voice.session = d.text; voice.said = true; updateVoice(); armTimer(); checkDoneWord(); }
  });
}
async function startNative() {
  const mine = voice = { committed: '', session: '', timer: null, said: false, native: true };
  showVoice(true);
  nativeVoiceSetup();
  try {
    await SN.voiceStart(); // kan vente på, at man svarer på mikrofon-tilladelsen
    if (voice !== mine) return SN.voiceStop().catch(() => {}); // annulleret imens: lad ikke mikrofonen køre videre
    if (!mine.said) armTimer();
  }
  catch (e) { if (voice === mine) finishVoice(false); toast(/perm/.test(e?.message || '') ? 'Giv appen lov til at bruge mikrofonen' : (e?.message || 'Talegenkendelse virker ikke')); }
}
function startRec(SR) {
  rec = new SR();
  rec.lang = 'da-DK'; rec.interimResults = true; rec.continuous = true; rec.maxAlternatives = 1;
  rec.onresult = e => {
    if (!voice) return;
    // Byg sessionens tekst; Chrome på Android gentager nogle gange tidligere tekst – fjern dubletter
    const parts = [];
    for (const r of e.results) {
      const t = r[0].transcript.trim(); if (!t) continue;
      if (parts.length && t.toLowerCase().startsWith(parts[parts.length - 1].toLowerCase())) parts[parts.length - 1] = t;
      else parts.push(t);
    }
    voice.session = parts.join(' ');
    voice.said = true;
    updateVoice(); armTimer(); checkDoneWord();
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Giv appen lov til at bruge mikrofonen'); finishVoice(false); }
    else if (e.error === 'network') { toast('Talegenkendelse kræver net – brug tastaturets mikrofon'); finishVoice(false); }
  };
  rec.onend = () => {
    if (!voice) return;
    // Android stopper selv efter en kort pause – start igen, så du kan tænke dig om
    voice.committed = [voice.committed, voice.session].filter(Boolean).join(', ');
    voice.session = '';
    try { startRec(SR); } catch { finishVoice(true); }
  };
  try { rec.start(); } catch { finishVoice(false); }
}
function armTimer() {
  clearTimeout(voice.timer);
  voice.timer = setTimeout(() => finishVoice(true), voice.said ? SILENCE_MS : NOTHING_MS);
}
// Sig "færdig" (eller "slut" / "det var det") for at afslutte – ordet tilføjes ikke som vare
const DONE_RE = /(^|[\s,.]+)(færdig|slut|det var det)[\s.!]*$/i;
const voiceText = () => [voice.committed, voice.session].filter(Boolean).join(', ').replace(DONE_RE, '').trim();
function checkDoneWord() { if (voice && !voice.stopping && DONE_RE.test(voice.session || '')) finishVoice(true); }
function setVoiceReady() {
  const h = $('#vHead'); if (h) h.innerHTML = '<span class="rec-dot"></span> Lytter…';
  const t = $('#vText'); if (t && !t.classList.contains('has')) t.textContent = 'Sig fx "mælk og rugbrød til Netto"';
}
function showVoice(waiting) {
  $('#fab').classList.add('listening');
  $('#fab').innerHTML = '<i class="ti ti-check"></i>';
  const v = document.createElement('div');
  v.className = 'voice';
  v.innerHTML = `<div class="voice-head"><span id="vHead">${waiting ? '<span class="rec-dot wait"></span> Gør klar…' : '<span class="rec-dot"></span> Lytter…'}</span> <button id="vCancel">Annullér</button></div>
    <div class="voice-text" id="vText">${waiting ? 'Vent på bippet…' : 'Sig fx "mælk og rugbrød til Netto"'}</div>
    <div class="voice-tip">Sig "færdig" eller tryk på ✓, når du er klar.</div>`;
  document.body.appendChild(v);
  $('#vCancel').onclick = () => finishVoice(false);
}
function updateVoice() { const el = $('#vText'); if (el) { el.textContent = voiceText(); el.classList.add('has'); } }
function finishVoice(submit, fromNative) {
  if (!voice) return;
  if (voice.native && submit && !fromNative && !voice.stopping) {
    // Hent den endelige tekst fra Android først
    voice.stopping = true;
    clearTimeout(voice.timer);
    SN.voiceStop().catch(() => {});
    voice.timer = setTimeout(() => finishVoice(true, true), 1200);
    return;
  }
  const text = voiceText();
  clearTimeout(voice.timer);
  voice = null;
  if (NSR) { if (!fromNative) { try { SN.voiceStop(); } catch {} } }
  else { try { rec.onend = null; rec.stop(); } catch {} }
  $('.voice')?.remove();
  setFab();
  if (submit && text) { const inp = $('#addInput'); if (inp) inp.value = text; addFromText(text); }
}

// ---------- Kvitteringer ----------
function warrantyUntil(r) {
  if (!r.warrantyMonths || !r.date) return null;
  const d = new Date(r.date + 'T00:00:00'), day = d.getDate();
  d.setMonth(d.getMonth() + Number(r.warrantyMonths));
  if (d.getDate() !== day) d.setDate(0); // 31. aug. + 6 md. = 28. feb., ikke 3. marts
  return d;
}
function daysLeft(r) { const u = warrantyUntil(r); return u ? Math.round((u - new Date(today() + 'T00:00:00')) / 864e5) : null; }
function warrantyBadge(r) {
  const d = daysLeft(r);
  if (d == null) return '';
  if (d < 0) return `<span class="sticker plain">Udløbet</span>`;
  if (d <= 45) return `<span class="sticker coral">${d} ${d === 1 ? 'dag' : 'dage'} tilbage</span>`;
  const months = Math.floor(d / 30.44), y = Math.floor(months / 12), m = months % 12;
  return `<span class="sticker plain">${y ? y + ' år' : ''}${y && m ? ' ' : ''}${m ? m + ' md.' : ''}</span>`;
}
function updateBadges() {
  const n = S.receipts.filter(r => { const d = daysLeft(r); return d != null && d >= 0 && d <= 30; }).length;
  const b = $('#rcBadge'); if (!b) return;
  b.textContent = n; b.classList.toggle('hidden', !n || !dev.notifyWarranty);
}
function renderReceipts() {
  const q = norm(S.rcSearch);
  let list = S.receipts.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const f = S.rcFilter;
  if (f === 'garanti') list = list.filter(r => (daysLeft(r) ?? -1) >= 0).sort((a, b) => daysLeft(a) - daysLeft(b));
  else if (f === 'snart') list = list.filter(r => { const d = daysLeft(r); return d != null && d >= 0 && d <= 60; }).sort((a, b) => daysLeft(a) - daysLeft(b));
  else if (f !== 'alle') list = list.filter(r => r.category === f);
  if (q) list = S.receipts.filter(r => norm([r.title, r.store, r.note, r.serial, r.category].join(' ')).includes(q));

  const month = today().slice(0, 7);
  const groceries = S.receipts.filter(r => r.category === 'Dagligvarer' && (r.date || '').startsWith(month)).reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const onW = S.receipts.filter(r => (daysLeft(r) ?? -1) >= 0).length;
  const monthName = new Date().toLocaleDateString('da-DK', { month: 'long' });
  const filters = [['garanti', 'På garanti'], ['snart', 'Udløber snart'], ['alle', 'Alle'], ...receiptCats().map(c => [c, c])];

  $('#app').innerHTML = `
    <div class="top"><h1 class="hand">Kvitteringer</h1><button class="icon-btn" id="gear" aria-label="Indstillinger"><i class="ti ti-settings"></i></button></div>
    <div class="stat"><div><b>${groceries ? kr(Math.round(groceries)) : '–'}</b><span>Dagligvarer i ${monthName}</span></div><div><b>${onW}</b><span>På garanti</span></div></div>
    <input class="search" id="rcSearch" type="search" placeholder="Søg: støvsuger, Bilka, serienummer…" value="${esc(S.rcSearch)}">
    <div class="chips">${filters.map(([k, l]) => `<button class="chip ${f === k && !q ? 'on' : ''}" data-rf="${esc(k)}">${esc(l)}</button>`).join('')}</div>
    ${list.length ? list.map(rcHtml).join('') : `<div class="empty"><i class="ti ti-receipt"></i><p class="hand">${q ? 'Ingen fund' : f === 'garanti' ? 'Intet på garanti' : 'Ingen kvitteringer'}</p><p>${q ? 'Prøv et andet ord.' : 'Tryk på plusset for at tilføje en kvittering.'}</p></div>`}`;

  $('#gear').onclick = () => go('settings');
  const s = $('#rcSearch');
  s.oninput = () => { S.rcSearch = s.value; const pos = s.selectionStart; renderReceipts(); const n = $('#rcSearch'); n.focus(); n.setSelectionRange(pos, pos); };
  $$('.chip[data-rf]').forEach(c => c.onclick = () => { S.rcFilter = c.dataset.rf; S.rcSearch = ''; renderReceipts(); });
  $$('.rc').forEach(el => el.onclick = () => receiptDetail(el.dataset.id));
}
function rcHtml(r) {
  const st = receiptStyle(r.category);
  return `<button class="rc" data-id="${r.id}" style="--P:${st.P};--D:${st.D}">
    <span class="ic">${r.thumb ? `<img src="${r.thumb}" alt="">` : `<i class="ti ${r.file?.type === 'pdf' ? 'ti-file-type-pdf' : st.icon}"></i>`}</span>
    <span class="t"><b>${esc(r.title)}</b><span>${esc([r.store, fmtDate(r.date), kr(r.amount)].filter(Boolean).join(' · '))}</span></span>
    ${warrantyBadge(r)}</button>`;
}

let pickCb;
function pickFile(kind, cb) {
  pickCb = cb;
  const inp = kind === 'camera' ? $('#fileCamera') : $('#fileAny');
  inp.value = '';
  inp.onchange = () => { const f = inp.files[0]; if (f && pickCb) pickCb(f); };
  inp.click();
}

function receiptForm(r = {}, initialFile = null) {
  const isNew = !r.id;
  let prepared = null;
  const cats = receiptCats();
  const wOpts = [[0, 'Ingen'], [24, '2 år'], [36, '3 år'], [60, '5 år']];
  let wm = r.warrantyMonths ?? (r.category === 'Dagligvarer' ? 0 : 24);
  let cat = r.category || 'Andet';
  const close = sheet(`<h2>${isNew ? 'Ny kvittering' : 'Ret kvittering'}</h2>
    <div id="fileBox"></div>
    <label>Hvad *</label><input id="rTitle" value="${esc(r.title || '')}" placeholder="Fx Robotplæneklipper">
    <div class="row2"><div><label>Butik</label><input id="rStore" value="${esc(r.store || '')}" placeholder="Fx Elgiganten"></div>
    <div><label>Beløb (kr)</label><input id="rAmount" inputmode="decimal" value="${String(r.amount ?? '').replace('.', ',')}" placeholder="0"></div></div>
    <label>Dato *</label><input id="rDate" type="date" value="${esc(r.date || today())}">
    <label>Kategori</label><div class="seg" id="rCat">${cats.map(c => `<button type="button" data-c="${esc(c)}" class="${c === cat ? 'on' : ''}">${esc(c)}</button>`).join('')}</div>
    <label>Garanti / reklamationsret</label><div class="seg" id="rW">${wOpts.map(([m, l]) => `<button type="button" data-m="${m}" class="${m === wm ? 'on' : ''}">${l}</button>`).join('')}<button type="button" data-m="x" class="${!wOpts.some(o => o[0] === wm) ? 'on' : ''}">Andet</button></div>
    <div id="wCustom" class="${wOpts.some(o => o[0] === wm) ? 'hidden' : ''}"><label>Antal måneder</label><input id="rWm" inputmode="numeric" value="${wOpts.some(o => o[0] === wm) ? '' : wm}"></div>
    <label>Serienummer</label><input id="rSerial" value="${esc(r.serial || '')}" placeholder="Valgfrit">
    <label>Note</label><textarea id="rNote" rows="2" placeholder="Fx købt med 3 års Elgiganten-garanti">${esc(r.note || '')}</textarea>
    <p id="rErr" style="color:var(--danger);font-weight:700;font-size:14px;margin:10px 2px 0"></p>
    <div class="actions"><button class="big-btn ghost" id="rCancel">Annullér</button><button class="big-btn violet" id="rSave">Gem</button></div>`,
  (el, closeSheet) => {
    const fileBox = $('#fileBox', el);
    const showPick = () => {
      fileBox.innerHTML = `<div class="file-pick"><button class="big-btn violet small" id="fCam"><i class="ti ti-camera"></i> Tag billede</button><button class="big-btn ghost small" id="fAny"><i class="ti ti-file-upload"></i> Billede/PDF</button></div>${r.file ? '<p style="font-size:13px;color:var(--ink-2);margin:6px 2px 0">Vælg kun en fil, hvis du vil erstatte den gemte.</p>' : ''}`;
      $('#fCam', el).onclick = () => pickFile('camera', handle);
      $('#fAny', el).onclick = () => pickFile('any', handle);
    };
    const handle = async f => {
      fileBox.innerHTML = '<div class="file-ok"><i class="ti ti-loader-2"></i> Gør filen klar…</div>';
      try {
        prepared = await prepareFile(f);
        fileBox.innerHTML = `<div class="file-ok">${prepared.thumb ? `<img src="${prepared.thumb}" alt="">` : '<i class="ti ti-file-type-pdf" style="font-size:40px;color:var(--coral)"></i>'}<span style="flex:1">${esc(prepared.name)}<br><span style="color:var(--ink-3);font-size:12px">${Math.round(prepared.size * 0.75 / 1024)} KB</span></span><button class="icon-btn" id="fX" aria-label="Fjern fil"><i class="ti ti-x"></i></button></div>`;
        $('#fX', el).onclick = () => { prepared = null; showPick(); };
      } catch (e) { toast(e.message); showPick(); }
    };
    showPick();
    if (initialFile) handle(initialFile);
    $$('#rCat button', el).forEach(b => b.onclick = () => {
      cat = b.dataset.c; $$('#rCat button', el).forEach(x => x.classList.toggle('on', x === b));
      if (isNew && cat === 'Dagligvarer') $('#rW [data-m="0"]', el).click();
      if (isNew && cat !== 'Dagligvarer' && wm === 0) $('#rW [data-m="24"]', el).click();
    });
    $$('#rW button', el).forEach(b => b.onclick = () => {
      $$('#rW button', el).forEach(x => x.classList.toggle('on', x === b));
      const custom = b.dataset.m === 'x';
      $('#wCustom', el).classList.toggle('hidden', !custom);
      if (!custom) wm = Number(b.dataset.m); else $('#rWm', el).focus();
    });
    $('#rCancel', el).onclick = closeSheet;
    $('#rSave', el).onclick = async () => {
      const title = $('#rTitle', el).value.trim(), date = $('#rDate', el).value;
      if (!title || !date) { $('#rErr', el).textContent = 'Udfyld mindst "Hvad" og dato.'; return; }
      if ($('#wCustom', el).classList.contains('hidden') === false) wm = parseInt($('#rWm', el).value, 10) || 0;
      const amount = parseAmount($('#rAmount', el).value);
      const id = r.id || newId();
      const doc = { ...r, id, title, date, store: $('#rStore', el).value.trim(), amount: isNaN(amount) ? null : amount, category: cat,
        warrantyMonths: wm, serial: $('#rSerial', el).value.trim(), note: $('#rNote', el).value.trim(),
        createdBy: r.createdBy || me().uid, createdByName: r.createdByName || firstName(), createdAt: r.createdAt || Date.now(), updatedAt: Date.now() };
      const btn = $('#rSave', el); btn.disabled = true; btn.textContent = 'Gemmer…';
      try {
        if (prepared) {
          const chunks = toChunks(prepared.dataUrl);
          if (r.file?.chunks) await backend.removeChunks(id, r.file.chunks);
          doc.file = { type: prepared.type, name: prepared.name, chunks: chunks.length, size: prepared.size };
          doc.thumb = prepared.thumb;
          await backend.set('receipts', id, doc);
          await backend.putChunks(id, chunks);
        } else await backend.set('receipts', id, doc);
        closeSheet();
        toast(isNew ? 'Kvittering gemt' : 'Ændringer gemt');
        if (S.view !== 'receipts' && isNew && !r.tripId) go('receipts');
      } catch (e) { btn.disabled = false; btn.textContent = 'Gem'; $('#rErr', el).textContent = 'Kunne ikke gemme: ' + e.message; }
    };
  });
  return close;
}

async function receiptDetail(id) {
  const r = getDoc('receipts', id); if (!r) return;
  const until = warrantyUntil(r);
  const d = daysLeft(r);
  sheet(`<h2>${esc(r.title)}</h2>
    <div class="preview" id="pv">${r.file ? '<p style="color:var(--ink-3)">Henter bilag…</p>' : '<p style="color:var(--ink-3)">Intet billede</p>'}</div>
    <dl class="kv">
      ${r.store ? `<dt>Butik</dt><dd>${esc(r.store)}</dd>` : ''}
      <dt>Dato</dt><dd>${fmtDate(r.date)}</dd>
      ${r.amount != null ? `<dt>Beløb</dt><dd>${kr(r.amount)}</dd>` : ''}
      <dt>Kategori</dt><dd>${esc(r.category)}</dd>
      <dt>Garanti</dt><dd>${until ? `til ${fmtDate(until)}${d < 0 ? ' (udløbet)' : ''}` : 'Ingen'}</dd>
      ${r.serial ? `<dt>Serienr.</dt><dd style="word-break:break-all">${esc(r.serial)}</dd>` : ''}
      ${r.createdByName ? `<dt>Gemt af</dt><dd>${esc(r.createdByName)}</dd>` : ''}
    </dl>
    ${r.note ? `<div class="note">${esc(r.note)}</div>` : ''}
    <div class="actions"><button class="big-btn ghost small" id="dDel"><i class="ti ti-trash"></i> Slet</button><button class="big-btn ghost small" id="dShare"><i class="ti ti-share"></i> Del</button><button class="big-btn violet small" id="dEdit"><i class="ti ti-edit"></i> Ret</button></div>`,
  async (el, close) => {
    let blob = null, dataUrl = null;
    const fileName = r.file?.type === 'pdf' ? (r.file.name || 'kvittering.pdf') : `${r.title}.jpg`;
    $('#dEdit', el).onclick = () => { close(); receiptForm(r); };
    let armed = false;
    $('#dDel', el).onclick = async () => {
      if (!armed) { armed = true; $('#dDel', el).innerHTML = 'Tryk igen for at slette'; return; }
      close();
      await backend.remove('receipts', id);
      if (r.file?.chunks) backend.removeChunks(id, r.file.chunks);
      toast('Kvittering slettet');
    };
    $('#dShare', el).onclick = async () => {
      const text = `${r.title}${r.store ? ' – ' + r.store : ''}, købt ${fmtDate(r.date)}${r.amount != null ? ', ' + kr(r.amount) : ''}${r.serial ? '. Serienr. ' + r.serial : ''}`;
      try {
        // Android-appen: del selve filen via Androids egen delemenu
        if (NATIVE && dataUrl) return await SN.shareFile({ data: dataUrl, name: fileName, text });
        if (blob && navigator.canShare?.({ files: [new File([blob], r.file.name, { type: blob.type })] })) {
          await navigator.share({ title: r.title, text, files: [new File([blob], r.file.type === 'pdf' ? (r.file.name || 'kvittering.pdf') : `${r.title}.jpg`, { type: blob.type })] });
        } else if (navigator.share) await navigator.share({ title: r.title, text });
        else { await navigator.clipboard.writeText(text); toast('Kopieret'); }
      } catch {}
    };
    if (r.file) {
      try {
        const parts = await backend.getChunks(id, r.file.chunks);
        if (parts.some(p => !p)) throw new Error('mangler');
        dataUrl = parts.join('');
        if (!dataUrl) throw new Error('mangler');
        blob = dataUrlToBlob(dataUrl);
        const url = URL.createObjectURL(blob);
        $('#pv', el).innerHTML = r.file.type === 'pdf'
          ? `<a class="big-btn ghost" style="margin:16px;width:auto" href="${url}" target="_blank" rel="noopener" download="${esc(r.file.name || 'kvittering.pdf')}"><i class="ti ti-file-type-pdf"></i> Åbn PDF</a>`
          : `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="Kvittering"></a>`;
        // Android-appen kan ikke selv vise PDF'er: åbn i telefonens egen fremviser
        if (NATIVE) $('#pv a', el).onclick = async e => {
          e.preventDefault();
          try { await SN.openFile({ data: dataUrl, name: fileName }); } catch (x) { toast(x.message || 'Kunne ikke åbne filen'); }
        };
      } catch { $('#pv', el).innerHTML = '<p style="color:var(--ink-3);padding:12px;text-align:center">Bilaget er ikke hentet endnu. Prøv igen, når der er net.</p>'; }
    }
  });
}

// ---------- Indstillinger ----------
const fmtSec = s => (s === 0 ? 'Med det samme' : s < 60 ? `${s} sek` : `${Math.floor(s / 60)}${s % 60 ? `:${String(s % 60).padStart(2, '0')}` : ''} min`);
let orderStore = 'netto';
function saveSettings(patch) {
  const cur = { ...S.settings, ...patch, id: 'main' };
  S.settings = cur;
  backend.set('settings', 'main', cur);
}
function renderSettings() {
  const local = backend.mode === 'local';
  const hh = backend.household || {};
  const snoozed = Object.entries(dev.snooze).filter(([, d]) => d === today());
  const quick = quickItems().slice(0, 12);
  const order = catOrder(orderStore);
  $('#app').innerHTML = `
    <div class="top"><h1 class="hand">Indstillinger</h1><button class="icon-btn" id="back" aria-label="Tilbage"><i class="ti ti-x"></i></button></div>

    <div class="card"><h3>Konto</h3>
      ${local ? `<p class="sub">Demo-tilstand: alt gemmes kun på denne telefon.</p><div class="note">Når Firebase er sat op, logger I ind med Google og deler listen og kvitteringerne i realtid.</div>`
        : `<div class="list-row"><span class="grow">${esc(me().name)}<br><span style="font-size:13px;color:var(--ink-2)">${esc(me().email)}</span></span><button class="big-btn ghost small" style="width:auto;padding:0 14px;margin:0" id="logout"><i class="ti ti-logout"></i> Log ud</button></div>`}
    </div>

    ${local ? '' : `<div class="card"><h3>Husstand</h3><p class="sub">Alle med en e-mail her kan se og rette listen og kvitteringerne.</p>
      ${(hh.memberEmails || []).map(m => `<div class="list-row"><span class="mini"><i class="ti ti-user"></i></span><span class="grow">${esc(m)}</span>${m !== me().email ? `<button class="icon-btn" data-rm="${esc(m)}" aria-label="Fjern ${esc(m)}"><i class="ti ti-trash"></i></button>` : '<span class="tag" style="--P:var(--bg);--D:var(--ink-2)">dig</span>'}</div>`).join('')}
      <form id="addMember" style="display:flex;gap:8px;margin-top:10px"><input id="memEmail" type="email" placeholder="maria@gmail.com" autocomplete="off"><button class="big-btn violet small" style="width:auto;padding:0 16px;margin:0">Tilføj</button></form></div>`}

    <div class="card"><h3>Butiksgenkendelse</h3><p class="sub">Appen finder den nærmeste butik via GPS og viser listen til den.</p>
      <label class="switch">Find butik, når appen åbnes<input type="checkbox" id="autoN" ${dev.autoNearest ? 'checked' : ''}></label>
      <label style="font-weight:800;font-size:14px;margin-top:8px;display:block">Cirkel rundt om butikken</label>
      <div class="range-row"><input type="range" id="radius" min="25" max="250" step="25" value="${dev.radius}"><output id="radiusOut">${dev.radius} m</output></div>
      <label style="font-weight:800;font-size:14px;margin-top:8px;display:block">Ventetid før notifikation</label>
      <div class="range-row"><input type="range" id="dwell" min="0" max="300" step="15" value="${dev.dwell}"><output id="dwellOut">${fmtSec(dev.dwell)}</output></div>
      <div class="note">Beskeden kommer, når du har været i butikken så længe – så du ikke får besked, når du kører forbi eller holder for rødt. Kører telefonen (over ca. 9 km/t), kommer der ingen besked. Anbefalet: cirkel 50–75 m og 1 min. Android kan lægge lidt tid oveni for at spare strøm.</div>
      ${snoozed.length ? `<p class="sub" style="margin-top:12px">På pause i dag:</p>${snoozed.map(([k]) => `<div class="list-row"><span class="grow">${esc(storeName(k))}</span><button class="icon-btn" data-unsnooze="${k}" aria-label="Fjern pause"><i class="ti ti-x"></i></button></div>`).join('')}` : ''}
      <button class="big-btn ghost small" id="testGeo"><i class="ti ti-map-pin"></i> Find butik nu</button>
      <div id="geoOut" class="sub"></div>
    </div>

    ${NATIVE ? `<div class="card"><h3>Besked i butikken</h3><p class="sub">Notifikation når du er i en butik med varer på listen, også når appen er lukket.</p>
      <div id="nStat" class="sub">Tjekker…</div>
      <button class="big-btn violet small" id="nSetup"><i class="ti ti-bell"></i> Opsætning</button>
      <button class="big-btn ghost small" id="nTest"><i class="ti ti-bell-ringing"></i> Send test-notifikation</button>
      <button class="big-btn ghost small" id="nDiag"><i class="ti ti-stethoscope"></i> Fejlfinding</button></div>
    <div class="card"><h3>Ur</h3><p class="sub">Tal til Indkøb på dit Galaxy Watch – varerne lander direkte på listen hos jer begge.</p>
      ${local ? '<div class="note">Kræver at du er logget ind.</div>' : '<button class="big-btn ghost small" id="wPair"><i class="ti ti-device-watch"></i> Forbind ur</button><button class="big-btn ghost small" id="wNew">Lav ny ur-nøgle</button>'}</div>`
    : `<div class="card"><h3>Android-app</h3><p class="sub">Med Android-appen får du besked, når du er i en butik, og kan tale til listen fra dit ur.</p>
      <a class="big-btn violet small" href="${APK_URL}" target="_blank" rel="noopener"><i class="ti ti-download"></i> Hent Android-appen</a></div>`}

    <div class="card"><h3>Varegruppernes rækkefølge</h3><p class="sub">Sæt grupperne i den rækkefølge, du går rundt i butikken.</p>
      <select id="ordStore">${STORES.filter(s => s.key !== 'any').map(s => `<option value="${s.key}" ${s.key === orderStore ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      <div style="margin-top:8px">${order.map((k, i) => `<div class="list-row"><span class="tag" style="${catVars(k)}"><i class="ti ${CAT[k].icon}"></i></span><span class="grow">${esc(CAT[k].name)}</span>
        <button class="icon-btn" data-up="${i}" aria-label="Flyt op" ${i === 0 ? 'style="opacity:.25"' : ''}><i class="ti ti-arrow-up"></i></button><button class="icon-btn" data-down="${i}" aria-label="Flyt ned" ${i === order.length - 1 ? 'style="opacity:.25"' : ''}><i class="ti ti-arrow-down"></i></button></div>`).join('')}</div>
      ${S.settings.categoryOrder?.[orderStore] ? '<button class="big-btn ghost small" id="ordReset">Nulstil rækkefølge</button>' : ''}
    </div>

    <div class="card"><h3>Faste varer</h3><p class="sub">Laves automatisk ud fra det, I køber tit. Tryk på krydset for at skjule en.</p>
      ${quick.length ? quick.map(q => `<div class="list-row"><span class="grow">${esc(q.name)} <span style="color:var(--ink-3);font-size:13px">· ${q.count} gange</span></span><button class="icon-btn" data-hideq="${esc(q.n)}" aria-label="Skjul"><i class="ti ti-x"></i></button></div>`).join('') : '<div class="note">Dukker op, når I har handlet et par gange.</div>'}
      ${(S.settings.hiddenQuick || []).length ? '<button class="big-btn ghost small" id="showQ">Vis skjulte igen</button>' : ''}
    </div>

    <div class="card"><h3>Kvitteringskategorier</h3>
      ${receiptCats().map(c => `<div class="list-row"><span class="tag" style="--P:${receiptStyle(c).P};--D:${receiptStyle(c).D}"><i class="ti ${receiptStyle(c).icon}"></i></span><span class="grow">${esc(c)}</span>${c !== 'Andet' && c !== 'Dagligvarer' ? `<button class="icon-btn" data-rmcat="${esc(c)}" aria-label="Fjern"><i class="ti ti-trash"></i></button>` : ''}</div>`).join('')}
      <form id="addCat" style="display:flex;gap:8px;margin-top:10px"><input id="catName" placeholder="Ny kategori, fx Legetøj"><button class="big-btn violet small" style="width:auto;padding:0 16px;margin:0">Tilføj</button></form>
      <label class="switch" style="margin-top:8px">Vis tal ved garantier, der udløber inden 30 dage<input type="checkbox" id="wNotify" ${dev.notifyWarranty ? 'checked' : ''}></label>
    </div>

    <div class="card"><h3>AI-forståelse</h3>
      ${CONFIG.workerUrl ? `<label class="switch">Brug AI til at forstå tekst og tale<input type="checkbox" id="useAi" ${dev.useAi ? 'checked' : ''}></label><div class="note">Teksten sendes til Googles gratis Gemini-model. Slået fra bruges appens egen danske parser.</div>`
        : '<p class="sub">Appens egen danske parser bruges. AI kan slås til senere med en gratis Gemini-nøgle.</p>'}
    </div>
    <p style="text-align:center;color:var(--ink-3);font-size:12px">Indkøb · version 1.3 · ${local ? 'lokal' : esc(hh.name || 'husstand')}</p>`;

  $('#back').onclick = () => go('list');
  $('#logout') && ($('#logout').onclick = () => backend.logout());
  $$('[data-rm]').forEach(b => b.onclick = async () => { await backend.updateHousehold({ memberEmails: hh.memberEmails.filter(x => x !== b.dataset.rm) }); renderSettings(); });
  $('#addMember') && ($('#addMember').onsubmit = async e => {
    e.preventDefault();
    const v = $('#memEmail').value.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(v)) return toast('Skriv en gyldig e-mail');
    if (hh.memberEmails.includes(v)) return toast('Den e-mail er allerede med');
    await backend.updateHousehold({ memberEmails: [...hh.memberEmails, v] });
    toast(`${v} kan nu logge ind og se jeres liste`); renderSettings();
  });
  $('#autoN').onchange = e => { dev.autoNearest = e.target.checked; saveDev(); };
  $('#radius').oninput = e => { dev.radius = +e.target.value; $('#radiusOut').textContent = dev.radius + ' m'; saveDev(); syncNativeStores(); };
  $('#dwell').oninput = e => { dev.dwell = +e.target.value; $('#dwellOut').textContent = fmtSec(dev.dwell); saveDev(); syncNativeStores(); };
  if (NATIVE) {
    nativeStatus().then(st => {
      const el = $('#nStat'); if (!el || !st) return;
      const ok = st.location && st.background && st.notifications;
      el.innerHTML = ok ? `<b style="color:var(--ok)">Slået til</b> · holder øje med ${Math.max(0, st.geofences - 1)} butikker${st.battery ? '' : ' · <b>batteri-optimering er stadig slået til</b>'}`
        : '<b style="color:var(--danger)">Ikke slået helt til endnu</b>';
    });
    $('#nSetup').onclick = nativeSetupSheet;
    $('#nDiag').onclick = diagnosticsSheet;
    $('#nTest').onclick = async () => {
      try { const r = await SN.testNotification(); toast(`Test sendt (${storeName(r.store)}) – se telefon og ur`); }
      catch { toast('Kunne ikke sende test – slå notifikationer til under Opsætning'); }
    };
    $('#wPair') && ($('#wPair').onclick = () => pairWatch(true));
    $('#wNew') && ($('#wNew').onclick = async () => { await backend.updateHousehold({ watchToken: null }); await ensureWatchToken(true); await pairWatch(true); });
  }
  $$('[data-unsnooze]').forEach(b => b.onclick = () => { delete dev.snooze[b.dataset.unsnooze]; saveDev(); SN?.snooze({ chain: b.dataset.unsnooze, off: true }); renderSettings(); });
  $('#testGeo').onclick = async () => {
    const out = $('#geoOut'); out.textContent = 'Finder din placering…';
    try {
      const r = await findHere(true);
      if (!r) throw new Error('ingen svar');
      out.innerHTML = r.count
        ? `${r.count} butikker kendt i området.<br>Nærmeste: <b>${esc(r.nearest?.s.name || '–')}</b> (${Math.round(r.nearest?.d || 0)} m)${r.store ? ' – du er i butikken.' : ''}`
        : 'Ingen kendte danske dagligvarekæder inden for 15 km. Når du flytter dig, henter telefonen selv nye butikker.';
      setTimeout(() => S.view === 'settings' && renderSettings(), 1500);
    } catch (e) { out.textContent = e.code === 1 ? 'Appen har ikke lov til at bruge din placering.' : 'Kunne ikke finde butikker lige nu.'; }
  };
  $('#ordStore').onchange = e => { orderStore = e.target.value; renderSettings(); };
  const move = (i, dir) => {
    const o = [...order]; const j = i + dir; if (j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    saveSettings({ categoryOrder: { ...(S.settings.categoryOrder || {}), [orderStore]: o } });
    renderSettings();
  };
  $$('[data-up]').forEach(b => b.onclick = () => move(+b.dataset.up, -1));
  $$('[data-down]').forEach(b => b.onclick = () => move(+b.dataset.down, 1));
  $('#ordReset') && ($('#ordReset').onclick = () => { const co = { ...(S.settings.categoryOrder || {}) }; delete co[orderStore]; saveSettings({ categoryOrder: co }); renderSettings(); });
  $$('[data-hideq]').forEach(b => b.onclick = () => { saveSettings({ hiddenQuick: [...(S.settings.hiddenQuick || []), b.dataset.hideq] }); renderSettings(); });
  $('#showQ') && ($('#showQ').onclick = () => { saveSettings({ hiddenQuick: [] }); renderSettings(); });
  $$('[data-rmcat]').forEach(b => b.onclick = () => { saveSettings({ receiptCats: receiptCats().filter(c => c !== b.dataset.rmcat) }); renderSettings(); });
  $('#addCat').onsubmit = e => {
    e.preventDefault(); const v = $('#catName').value.trim();
    if (!v || receiptCats().includes(v)) return;
    const cats = receiptCats().filter(c => c !== 'Andet'); cats.push(v, 'Andet');
    saveSettings({ receiptCats: cats }); renderSettings();
  };
  $('#wNotify').onchange = e => { dev.notifyWarranty = e.target.checked; saveDev(); updateBadges(); };
  $('#useAi') && ($('#useAi').onchange = e => { dev.useAi = e.target.checked; saveDev(); });
}

start();
