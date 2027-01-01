/**
 * Name: microlink-shot
 * Creator: Azén
 * Description: Screenshot halaman web via API microlink.io (keyless, gratis 25 req/hari
 *              per IP) — balik Buffer gambar murni biar universal (WA image, file, dst)
 * Date: 2026-10-22
 * Tools/Library: Nodejs/axios
 *
 * Pemakaian:
 *   import { shot } from './lib/scraper/microlink-shot.js';
 *   const buf = await shot('https://example.com');            // desktop
 *   const buf = await shot('https://example.com', 'mobile');  // mobile
 *   const buf = await shot('https://example.com', 'desktop', { fullPage: true, apiKey: '...' });
 *
 * Catatan penting:
 * - Endpoint: GET https://api.microlink.io/ dengan
 *   ?url=<target>&screenshot=true&meta=false&embed=screenshot.url[&device=...]
 *   `embed=screenshot.url` = balikin file gambar langsung (bukan JSON).
 * - device yang didukung server: desktop | tablet | mobile (preset viewport).
 *   Nilai lain dianggap desktop. Bisa dioverride presisi via opts.viewport
 *   = { width, height } (diteruskan sebagai viewport.width / viewport.height).
 * - Keyless dibatasi ~25 request/hari per IP (header x-rate-limit-*); kalau lewat
 *   server balas 429 → dilempar Error dengan pesan jelas. Punya API key? kirim
 *   opts.apiKey (atau env MICROLINK_API_KEY) supaya kuota bukan 25/hari.
 * - Return = Buffer gambar (image/png). Gagal → THROW Error (bukan balik objek),
 *   karena bentuk yang diminta: "response-nya buffer aja biar universal".
 *   Error mapping: URL tidak valid (EINVALURL) · 429 rate limit · 4xx/5xx lain.
 * - Halaman error/target mati tetap dibalas gambar oleh microlink (bukan error
 *   HTTP) — kalau target benar-benar tak terjangkau, gambarnya berisi keterangan.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const API = 'https://api.microlink.io/';
const DEVICES = new Set(['desktop', 'tablet', 'mobile']);

/**
 * @param {string} url                halaman yang mau di-screenshot (http/https)
 * @param {'desktop'|'tablet'|'mobile'|string} [device='desktop']
 * @param {object} [opts]
 * @param {boolean} [opts.fullPage]   true = screenshot sepanjang halaman
 * @param {{width:number,height:number}} [opts.viewport]  override viewport presisi
 * @param {string} [opts.apiKey]      API key microlink (default env MICROLINK_API_KEY)
 * @param {number} [opts.timeout=60000] ms
 * @returns {Promise<Buffer>} buffer gambar (png)
 */
export async function shot(url, device = 'desktop', opts = {}) {
    // API BARU dulu (owner 2026-12-16); mikrolink lama jadi cadangan
    // (bisa dimatikan buat tes: env API_BARU_MATI=1)
    try {
        if (process.env.API_BARU_MATI) throw new Error('API baru dimatikan (env)')
        return await shotApi(url, { timeout: opts?.timeout ?? 60000 });
    } catch (err) {
        // lanjut ke jalur lama
    }
  if (typeof url !== 'string' || !url.trim()) throw new Error('URL kosong');
  let target;
  try {
    target = new URL(url.trim());
  } catch {
    throw new Error(`URL tidak valid: ${url}`);
  }
  if (!/^https?:$/.test(target.protocol)) throw new Error('URL harus http/https');

  const dev = String(device || 'desktop').toLowerCase();
  const params = new URLSearchParams({
    url: target.href,
    screenshot: 'true',
    meta: 'false',
    embed: 'screenshot.url',
  });
  // 'desktop' = JANGAN kirim param device (preset desktop alami: 2560x1600);
  // tablet/mobile baru dikirim (preset viewport microlink).
  if (DEVICES.has(dev) && dev !== 'desktop') params.set('device', dev);
  if (opts.fullPage) params.set('fullPage', 'true');
  if (opts.viewport && Number(opts.viewport.width) > 0 && Number(opts.viewport.height) > 0) {
    params.set('viewport.width', String(Math.round(Number(opts.viewport.width))));
    params.set('viewport.height', String(Math.round(Number(opts.viewport.height))));
  }
  const apiKey = typeof opts.apiKey === 'string' && opts.apiKey.trim() ? opts.apiKey.trim() : (process.env.MICROLINK_API_KEY || '');
  if (apiKey) params.set('apiKey', apiKey);

  let res;
  try {
    res = await axios.get(`${API}?${params.toString()}`, {
      httpsAgent: AGENT,
      timeout: Number.isFinite(opts.timeout) ? Number(opts.timeout) : 60000,
      responseType: 'arraybuffer',
      maxRedirects: 5,
      maxContentLength: 32 * 1024 * 1024,
      headers: { 'User-Agent': UA, Accept: 'image/png,image/*;q=0.9,*/*;q=0.8' },
      validateStatus: () => true,
    });
  } catch (err) {
    const code = err?.code || '';
    if (['ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(code)) throw new Error('Screenshot timeout (504)');
    if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) throw new Error('Koneksi ke microlink gagal (502)');
    if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) throw new Error('microlink.io tidak terjangkau (503)');
    throw new Error(`Gagal request microlink: ${String(err?.message || err).slice(0, 200)}`);
  }

  const ct = String(res.headers['content-type'] || '');
  const body = Buffer.from(res.data);

  if (res.status === 200 && /^image\//i.test(ct)) return body;

  // balasan error dari microlink (JSON)
  let msg = '';
  try {
    const j = JSON.parse(body.toString('utf8'));
    msg = j?.data?.url || j?.message || j?.code || '';
    if (j?.code === 'EINVALURL') throw new Error(`URL target tidak valid/dijangkau: ${msg || target.href}`);
  } catch (e) {
    if (!msg && e instanceof Error && /URL target tidak valid/.test(e.message)) throw e;
  }
  if (res.status === 429) throw new Error('Rate limit microlink habis (±25/hari per IP) — coba lagi nanti atau pakai opts.apiKey');
  throw new Error(`microlink error ${res.status}${msg ? `: ${String(msg).slice(0, 160)}` : ''}`);
}

/**
 * API BARU (owner 2026-12-16): `https://api-cloud.my.id/tools/ssweb?url=`
 * balikin **PNG langsung** (bukan JSON). Dipakai `shot()` sebagai jalur utama;
 * mikrolink lama tetap jadi cadangan.
 */
export async function shotApi(url, { timeout = 60000 } = {}) {
    const r = await axios.get('https://api-cloud.my.id/tools/ssweb', {
        params: { url }, timeout, responseType: 'arraybuffer', validateAgainstSchema: undefined,
        validateStatus: () => true
    });
    if (r.status !== 200) throw new Error(`ssweb API balas HTTP ${r.status}`);
    const buf = Buffer.from(r.data);
    if (!buf.length) throw new Error('screenshot kosong dari API');
    return buf;
}
