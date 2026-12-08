// Billeder komprimeres på telefonen; filer deles i stykker, så de kan ligge gratis i Firestore.
import { CHUNK_SIZE } from './data.js';

const MAX_PDF = 10 * 1024 * 1024;

function readAsDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
}
async function loadImage(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
  }
  const url = await readAsDataURL(file);
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}
function draw(img, maxSide, quality) {
  const w = img.width, h = img.height, k = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

// -> { dataUrl, thumb, type, name, size }
export async function prepareFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > MAX_PDF) throw new Error('PDF-filen er over 10 MB. Prøv at tage et billede i stedet.');
    const dataUrl = await readAsDataURL(file);
    return { dataUrl, thumb: null, type: 'pdf', name: file.name, size: dataUrl.length };
  }
  if (!file.type.startsWith('image/')) throw new Error('Vælg et billede eller en PDF.');
  const img = await loadImage(file);
  let dataUrl = draw(img, 1600, 0.72);
  if (dataUrl.length > 900_000) dataUrl = draw(img, 1300, 0.62);
  const thumb = draw(img, 220, 0.6);
  return { dataUrl, thumb, type: 'image', name: file.name || 'kvittering.jpg', size: dataUrl.length };
}

export const toChunks = s => { const out = []; for (let i = 0; i < s.length; i += CHUNK_SIZE) out.push(s.slice(i, i + CHUNK_SIZE)); return out; };

export function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = head.match(/data:(.*?);/)?.[1] || 'application/octet-stream';
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
