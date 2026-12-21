// Datalag: Firestore (når firebaseConfig er udfyldt) eller lokal demo-tilstand (IndexedDB)
import { CONFIG } from './config.js';

export const NATIVE = !!window.Capacitor?.isNativePlatform?.();
// I Android-appen ligger Firebase lokalt (vendor/), så appen også starter uden net
const FB = NATIVE ? new URL('../vendor/firebase/', import.meta.url).href : 'https://www.gstatic.com/firebasejs/11.0.2/';
export const CHUNK_SIZE = 700_000; // tegn pr. Firestore-dokument (grænsen er 1 MiB)

const listeners = {};          // col -> Set(cb)
const cache = {};              // col -> Map(id -> doc)
function emit(col) {
  const arr = [...(cache[col]?.values() || [])];
  (listeners[col] || new Set()).forEach(cb => cb(arr));
}
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Lokal (IndexedDB) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('markedsdag', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbAll(db) {
  return new Promise((res, rej) => {
    const out = [];
    const tx = db.transaction('docs').objectStore('docs').openCursor();
    tx.onsuccess = e => { const c = e.target.result; if (c) { out.push([c.key, c.value]); c.continue(); } else res(out); };
    tx.onerror = () => rej(tx.error);
  });
}
function idbPut(db, key, val) {
  return new Promise((res, rej) => {
    const tx = db.transaction('docs', 'readwrite');
    val === undefined ? tx.objectStore('docs').delete(key) : tx.objectStore('docs').put(val, key);
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
}

class LocalBackend {
  mode = 'local';
  async init() {
    this.db = await idb();
    for (const [key, val] of await idbAll(this.db)) {
      const [col, id] = key.split('/');
      if (col === 'chunk') continue;
      (cache[col] ||= new Map()).set(id, val);
    }
    this.user = { uid: 'local', name: 'Mig', email: '' };
    this.household = { id: 'local', name: 'Denne telefon', memberEmails: [] };
    return { state: 'ready' };
  }
  watch(col) { cache[col] ||= new Map(); setTimeout(() => emit(col)); return () => {}; }
  async set(col, id, data) { (cache[col] ||= new Map()).set(id, { ...data, id }); emit(col); await idbPut(this.db, `${col}/${id}`, { ...data, id }); }
  async update(col, id, patch) { const cur = cache[col]?.get(id) || {}; return this.set(col, id, { ...cur, ...patch }); }
  async remove(col, id) { cache[col]?.delete(id); emit(col); await idbPut(this.db, `${col}/${id}`, undefined); }
  async putChunks(rid, chunks) { for (let i = 0; i < chunks.length; i++) await idbPut(this.db, `chunk/${rid}_${i}`, chunks[i]); }
  async getChunks(rid, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await new Promise(r => { const q = this.db.transaction('docs').objectStore('docs').get(`chunk/${rid}_${i}`); q.onsuccess = () => r(q.result || ''); }));
    return out;
  }
  async removeChunks(rid, n) { for (let i = 0; i < n; i++) await idbPut(this.db, `chunk/${rid}_${i}`, undefined); }
  async updateHousehold() {}
}

// ---------- Firebase ----------
class FirebaseBackend {
  mode = 'firebase';
  async init() {
    const [{ initializeApp }, auth, fs] = await Promise.all([
      import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js'),
    ]);
    this.A = auth; this.F = fs;
    this.app = initializeApp(CONFIG.firebase);
    // I Android-appen anbefales initializeAuth med IndexedDB (getAuth kan hænge i en WebView)
    this.auth = NATIVE ? auth.initializeAuth(this.app, { persistence: auth.indexedDBLocalPersistence }) : auth.getAuth(this.app);
    this.db = fs.initializeFirestore(this.app, {
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
    });
    if (!NATIVE) { try { await auth.getRedirectResult(this.auth); } catch (e) { /* ignorér */ } }
    const user = await new Promise(r => { const off = auth.onAuthStateChanged(this.auth, u => { off(); r(u); }); });
    if (!user) return { state: 'login' };
    return this._afterLogin(user);
  }
  async login() {
    if (NATIVE) {
      // Native Google-login (Google tillader ikke login i en WebView)
      const FA = window.Capacitor.Plugins.FirebaseAuthentication;
      const r = await FA.signInWithGoogle();
      const idToken = r?.credential?.idToken;
      if (!idToken) throw new Error('Intet login-svar fra Google');
      const cred = this.A.GoogleAuthProvider.credential(idToken, r.credential.accessToken);
      const res = await this.A.signInWithCredential(this.auth, cred);
      return this._afterLogin(res.user);
    }
    const p = new this.A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    try { const r = await this.A.signInWithPopup(this.auth, p); return this._afterLogin(r.user); }
    catch (e) {
      if (/popup/.test(e.code || '')) { await this.A.signInWithRedirect(this.auth, p); return { state: 'login' }; }
      throw e;
    }
  }
  async logout() {
    if (NATIVE) { try { await window.Capacitor.Plugins.FirebaseAuthentication.signOut(); } catch {} }
    await this.A.signOut(this.auth); location.reload();
  }
  async _findHouseholds() {
    const F = this.F;
    const q = F.query(F.collection(this.db, 'households'), F.where('memberEmails', 'array-contains', this.user.email));
    // Telefonens egen kopi først, så appen åbner med det samme – også med dårligt signal i butikken
    try { const c = await F.getDocsFromCache(q); if (!c.empty) return c; } catch {}
    return F.getDocsFromServer(q);
  }
  async _afterLogin(u) {
    this.user = { uid: u.uid, name: u.displayName || u.email, email: (u.email || '').toLowerCase(), photo: u.photoURL };
    const F = this.F;
    const snap = await this._findHouseholds();
    const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (!list.length) return { state: 'nohousehold' };
    const pref = localStorage.getItem('md_household');
    this.household = list.find(h => h.id === pref) || list.sort((a, b) => b.memberEmails.length - a.memberEmails.length)[0];
    this.households = list;
    F.onSnapshot(F.doc(this.db, 'households', this.household.id), d => { if (d.exists()) Object.assign(this.household, d.data()); });
    return { state: 'ready' };
  }
  async createHousehold(name = 'Vores husstand') {
    const F = this.F;
    const ref = F.doc(F.collection(this.db, 'households'));
    await F.setDoc(ref, { name, owner: this.user.uid, memberEmails: [this.user.email], createdAt: Date.now() });
    localStorage.setItem('md_household', ref.id);
    return this._afterLogin(this.auth.currentUser);
  }
  // Frisk kopi fra serveren (bruges før der laves en ny ur-nøgle, så en gyldig nøgle ikke overskrives)
  async refreshHousehold() {
    const d = await this.F.getDocFromServer(this.F.doc(this.db, 'households', this.household.id));
    if (d.exists()) Object.assign(this.household, d.data());
  }
  async updateHousehold(patch) { await this.F.updateDoc(this.F.doc(this.db, 'households', this.household.id), patch); Object.assign(this.household, patch); }
  _col(col) { return this.F.collection(this.db, 'households', this.household.id, col); }
  watch(col) {
    const F = this.F;
    let q = this._col(col);
    if (col === 'trips') q = F.query(q, F.orderBy('date', 'desc'), F.limit(60));
    return F.onSnapshot(q, snap => {
      const m = new Map();
      snap.forEach(d => m.set(d.id, { ...d.data(), id: d.id }));
      cache[col] = m; emit(col);
    }, err => console.warn('watch', col, err));
  }
  // Skriv uden at vente på serveren, så appen virker offline i butikken
  set(col, id, data) { const p = this.F.setDoc(this.F.doc(this._col(col), id), clean(data)); p.catch(e => console.warn(e)); return Promise.resolve(); }
  update(col, id, patch) { const p = this.F.updateDoc(this.F.doc(this._col(col), id), clean(patch)); p.catch(e => console.warn(e)); return Promise.resolve(); }
  remove(col, id) { const p = this.F.deleteDoc(this.F.doc(this._col(col), id)); p.catch(e => console.warn(e)); return Promise.resolve(); }
  async putChunks(rid, chunks) {
    const F = this.F;
    // fyres af uden at vente, så det også virker uden net (synkroniseres senere)
    for (let i = 0; i < chunks.length; i++) F.setDoc(F.doc(this.db, 'households', this.household.id, 'receipts', rid, 'chunks', String(i)), { d: chunks[i] }).catch(e => console.warn(e));
  }
  async getChunks(rid, n) {
    const F = this.F;
    const docs = await Promise.all([...Array(n).keys()].map(i => F.getDoc(F.doc(this.db, 'households', this.household.id, 'receipts', rid, 'chunks', String(i)))));
    return docs.map(d => (d.exists() ? d.data().d : ''));
  }
  async removeChunks(rid, n) {
    const F = this.F;
    // uden at vente: ellers hænger "Gemmer…", når der ikke er net
    for (let i = 0; i < n; i++) F.deleteDoc(F.doc(this.db, 'households', this.household.id, 'receipts', rid, 'chunks', String(i))).catch(e => console.warn(e));
  }
}
const clean = o => JSON.parse(JSON.stringify(o, (k, v) => (v === undefined ? null : v)));

export const backend = CONFIG.firebase && CONFIG.firebase.apiKey ? new FirebaseBackend() : new LocalBackend();

export function subscribe(col, cb) {
  (listeners[col] ||= new Set()).add(cb);
  if (!subscribe.started?.has(col)) { (subscribe.started ||= new Set()).add(col); backend.watch(col); }
  else if (cache[col]) cb([...cache[col].values()]);
  return () => listeners[col].delete(cb);
}
export const getDoc = (col, id) => cache[col]?.get(id);
export const all = col => [...(cache[col]?.values() || [])];
