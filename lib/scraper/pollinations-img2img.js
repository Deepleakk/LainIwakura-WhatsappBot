/**
 * Name: pollinations-img2img
 * Creator: Azén
 * Description: Ubah/gambar ulang sebuah gambar pakai prompt (image-to-image) via
 *              Pollinations Classic API — tanpa API key, tanpa browser
 * Date: 2026-10-22
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint (Classic API, keyless):
 *   GET https://image.pollinations.ai/prompt/<prompt>?image=<url-gambar>&width=&height=&seed=
 *   → server Pollinations mengunduh `image`, lalu generate gambar baru yang dipandu
 *     prompt. Balasannya BYTE JPEG (image/jpeg).
 * - Model: Classic API cuma punya model "sana" (GET /models → ["sana"]). JANGAN kirim
 *   model=kontext — itu model baru yang butuh pollen key (balas 403 FORBIDDEN,
 *   "kontext isn't part of the Classic API"). Tanpa param model, img2img TETAP jalan.
 * - `image` wajib URL publik yang bisa diakses server Pollinations (bukan base64/data URI).
 * - Scraper ini balikin URL gambar hasil + validasi bahwa URL-nya benar-benar
 *   menghasilkan gambar (status 200 & content-type image/*), biar status ga bohong.
 * - Limit gratis per IP tetap berlaku: kalau kena batas, balasan JSON error
 *   (code FREE_LIMIT) → dipetakan ke 429 (+ saran Retry-After).
 * - Logo kecil Pollinations selalu ada di Classic API (nologo tidak berpengaruh
 *   tanpa pollen key) — itu perilaku server, bukan bug scraper.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const API_BASE = 'https://image.pollinations.ai/prompt';
const DEFAULT_MODEL = 'sana';
const MIN_SIZE = 128;
const MAX_SIZE = 2048;

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeSize(value, fallback) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, MIN_SIZE), MAX_SIZE);
}

const isHttpUrl = (s) => {
  try {
    const u = new URL(String(s).trim());
    return /^https?:$/.test(u.protocol);
  } catch {
    return false;
  }
};

/**
 * @param {string} prompt    instruksi perubahan (mis. "jadikan gaya cyberpunk")
 * @param {string} imageUrl  URL publik gambar sumber (http/https)
 * @param {object} [opts]
 * @param {number} [opts.width=1024]
 * @param {number} [opts.height=1024]
 * @param {number} [opts.seed]
 * @param {string} [opts.model='sana']
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function img2img(prompt, imageUrl, opts = {}) {
  try {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Prompt kosong' }, { data: null }];
    }
    if (!imageUrl || typeof imageUrl !== 'string' || !isHttpUrl(imageUrl)) {
      return [{ creator: 'Azén', status: 400, response: 'URL gambar sumber tidak valid (harus http/https publik)' }, { data: null }];
    }

    const width = safeSize(opts?.width, 1024);
    const height = safeSize(opts?.height, 1024);
    const seed = Number.isFinite(Number.parseInt(opts?.seed, 10))
      ? Number.parseInt(opts.seed, 10)
      : Math.floor(Math.random() * 1000000);
    const model =
      typeof opts?.model === 'string' && opts.model.trim() ? opts.model.trim() : DEFAULT_MODEL;

    const params = new URLSearchParams({
      image: String(imageUrl).trim(),
      width: String(width),
      height: String(height),
      seed: String(seed),
      model,
    });
    if (opts?.nologo !== false) params.set('nologo', 'true');
    const url = `${API_BASE}/${encodeURIComponent(prompt.trim())}?${params.toString()}`;

    await sleep(300 + Math.random() * 700); // jeda acak biar sopan

    const res = await axios.get(url, {
      httpsAgent: AGENT,
      timeout: 180000,
      responseType: 'arraybuffer',
      maxContentLength: 16 * 1024 * 1024,
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
      validateStatus: () => true,
    });

    const contentType = String(res.headers['content-type'] || '');
    if (res.status !== 200 || !contentType.startsWith('image/')) {
      let message = HTTP_STATUS[res.status] ?? 'Unknown';
      let status = res.status === 200 ? 502 : res.status;
      try {
        const parsed = JSON.parse(Buffer.from(res.data).toString('utf8'));
        if (parsed?.error?.message) message = String(parsed.error.message);
        if (parsed?.error?.code === 'FREE_LIMIT') {
          const retryAfter = res.headers?.['retry-after'];
          const hint = retryAfter ? ` (retry in ${retryAfter}s)` : '';
          return [{ creator: 'Azén', status: 429, response: `Too Many Requests${hint}` }, { data: null }];
        }
      } catch { /* bukan JSON → pakai status default */ }
      return [{ creator: 'Azén', status, response: message }, { data: null }];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          url,
          source: String(imageUrl).trim(),
          prompt: prompt.trim(),
          width,
          height,
          seed,
          model,
          sizeBytes: Buffer.byteLength(Buffer.from(res.data)),
        },
      },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [{ creator: 'Azén', status, response: HTTP_STATUS[status] ?? 'Unknown' }, { data: null }];
  }
}
