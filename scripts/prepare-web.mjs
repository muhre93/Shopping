// Kopierer web-appen til www/ og henter Firebase, ikoner og skrifttyper ned lokalt,
// så Android-appen også starter uden net.
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const www = path.join(root, 'www');
const FB_VER = '11.0.2';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

async function get(url, binary = false) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return binary ? Buffer.from(await r.arrayBuffer()) : r.text();
}
async function write(p, data) { await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, data); }

await fs.rm(www, { recursive: true, force: true });
for (const f of ['index.html', 'manifest.webmanifest']) await fs.cp(path.join(root, f), path.join(www, f));
for (const d of ['css', 'js', 'icons']) await fs.cp(path.join(root, d), path.join(www, d), { recursive: true });

// Firebase JS SDK (modulerne peger på hinanden med fulde adresser – gøres relative)
for (const f of ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js']) {
  let s = await get(`https://www.gstatic.com/firebasejs/${FB_VER}/${f}`);
  s = s.split(`https://www.gstatic.com/firebasejs/${FB_VER}/`).join('./');
  await write(path.join(www, 'vendor/firebase', f), s);
}

let html = await fs.readFile(path.join(www, 'index.html'), 'utf8');

// Tabler-ikoner
const TABLER = 'https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.19.0/dist/';
const tcss = await get(TABLER + 'tabler-icons.min.css');
const fontUrls = [...new Set([...tcss.matchAll(/url\(["']?(\.\/fonts\/[^"')?#]+)/g)].map(m => m[1]))];
for (const u of fontUrls) await write(path.join(www, 'vendor/tabler', u), await get(TABLER + u.replace('./', ''), true));
await write(path.join(www, 'vendor/tabler/tabler-icons.min.css'), tcss);
html = html.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/@tabler\/icons-webfont@[^"]+\.css/, 'vendor/tabler/tabler-icons.min.css');

// Google Fonts (Caveat + Nunito)
const gf = html.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"]+/);
if (gf) {
  let gcss = await get(gf[0].replace(/&amp;/g, '&'));
  let i = 0;
  for (const m of [...gcss.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)]) {
    const name = `f${i++}.woff2`;
    await write(path.join(www, 'vendor/fonts', name), await get(m[1], true));
    gcss = gcss.replace(m[1], name);
  }
  await write(path.join(www, 'vendor/fonts/fonts.css'), gcss);
  html = html.replace(gf[0], 'vendor/fonts/fonts.css');
}
html = html.replace(/<link rel="preconnect"[^>]*>\n?/g, '');
await fs.writeFile(path.join(www, 'index.html'), html);
console.log('www klar:', fontUrls.length, 'ikonfiler');
