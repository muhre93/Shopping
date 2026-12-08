// Find dagligvarebutikker omkring telefonen via OpenStreetMap (Overpass) og afgør nærmeste butik.
// Fase 2 (Android-app): samme butiksliste bruges til baggrunds-geofencing.
import { chainFromOsm } from './catalog.js';

const CACHE_KEY = 'md_stores_cache';
const SEARCH_RADIUS = 15000;   // m – område der hentes butikker for
const REFRESH_DIST = 8000;     // m – hent nyt område når man er flyttet så langt
const MAX_STORES = 90;         // Android tillader 100 geofences pr. app

export function distance(a, b) {
  const R = 6371000, toR = x => (x * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function getPosition(timeout = 12000) {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Ingen GPS'));
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      e => rej(e), { enableHighAccuracy: true, timeout, maximumAge: 30000 });
  });
}

async function fetchStores(pos) {
  const q = `[out:json][timeout:25];(nwr["shop"~"^(supermarket|convenience|discount|grocery|general)$"](around:${SEARCH_RADIUS},${pos.lat},${pos.lon}););out center tags;`;
  const endpoints = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  let lastErr;
  for (const ep of endpoints) {
    try {
      const r = await fetch(ep, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('Overpass ' + r.status);
      const j = await r.json();
      const stores = j.elements.map(e => {
        const chain = chainFromOsm(e.tags);
        const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
        if (!chain || lat == null) return null;
        return { id: e.type[0] + e.id, chain, name: e.tags.name || '', lat, lon, street: e.tags['addr:street'] || '', city: e.tags['addr:city'] || '' };
      }).filter(Boolean);
      stores.sort((a, b) => distance(pos, a) - distance(pos, b));
      return stores.slice(0, MAX_STORES);
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export async function storesAround(pos, force = false) {
  let c = null;
  try { c = JSON.parse(localStorage.getItem(CACHE_KEY)); } catch {}
  const fresh = c && Date.now() - c.at < 14 * 864e5 && distance(pos, c.center) < REFRESH_DIST;
  if (fresh && !force) return c.stores;
  const stores = await fetchStores(pos);
  localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), center: { lat: pos.lat, lon: pos.lon }, stores }));
  return stores;
}

// Returnerer { store, dist } hvis telefonen er inden for radius af en kendt butik
export async function detectCurrentStore(radius = 150) {
  const pos = await getPosition();
  const stores = await storesAround(pos);
  if (!stores.length) return { pos, store: null, count: 0 };
  const best = stores.map(s => ({ s, d: distance(pos, s) })).sort((a, b) => a.d - b.d)[0];
  const slack = Math.min(pos.acc || 0, 60); // lidt luft for GPS-unøjagtighed
  return { pos, count: stores.length, nearest: best, store: best.d <= radius + slack ? best.s : null };
}
