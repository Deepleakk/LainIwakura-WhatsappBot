/**
 * Name: pollinations-image
 * Creator: Azén
 * Description: Generate image from text prompt via Pollinations (no API key)
 * Date: 2026-10-18
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint gambar itu URL langsung: GET
 *   https://image.pollinations.ai/prompt/<prompt>?width=&height=&seed=&nologo=true
 *   Hasilnya byte JPEG (image/jpeg) — gratis, TANPA key/login.
 * - Scraper ini balikin URL-nya (plus validasi URL gambar beneran jadi)
 *   biar command tinggal download/send.
 * - Model gratis yang ada: sana (daftar: https://image.pollinations.ai/models)
 * - Limit gratis per IP berlaku juga di sini; kalau kena balas 429 (+ Retry-After).
 * - ATURAN PENTING: di Classic API semua gambar PASTI ada logo kecil Pollinations
 *   di pojok. Param nologo di sini ga ngaruh (opsi itu cuma jalan kalau pakai
 *   API key sendiri di enter.pollinations.ai). Kalau user komplain soal logo,
 *   jelasin ini — bukan bug scraper.
 **/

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

// Angka aman: di-clamp ke rentang wajar biar ga minta ukuran aneh
function safeSize(value, fallback) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(Math.max(num, MIN_SIZE), MAX_SIZE);
}

export async function image(prompt, opts = {}) {
  try {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    const width = safeSize(opts?.width, 1024);
    const height = safeSize(opts?.height, 1024);
    const seed = Number.isFinite(Number.parseInt(opts?.seed, 10))
      ? Number.parseInt(opts.seed, 10)
      : Math.floor(Math.random() * 1000000);
    const model = typeof opts?.model === 'string' && opts.model.trim() ? opts.model.trim() : DEFAULT_MODEL;
    const nologo = opts?.nologo === false ? false : true;

    const params = new URLSearchParams({
      width: String(width),
      height: String(height),
      seed: String(seed),
      model,
      nologo: String(nologo),
    });
    const url = `${API_BASE}/${encodeURIComponent(prompt.trim())}?${params.toString()}`;

    // Jeda acak biar sopan
    await sleep(300 + Math.random() * 700);

    // Validasi: URL-nya beneran ngasih gambar (biar status ga bohong)
    const res = await axios.get(url, {
      httpsAgent: AGENT,
      timeout: 120000,
      responseType: 'arraybuffer',
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
      validateStatus: () => true,
    });

    const contentType = String(res.headers['content-type'] || '');
    if (res.status !== 200 || !contentType.startsWith('image/')) {
      let message = HTTP_STATUS[res.status] ?? 'Unknown';
      try {
        const parsed = JSON.parse(Buffer.from(res.data).toString('utf8'));
        if (parsed?.error?.message) message = String(parsed.error.message);
        if (parsed?.error?.code === 'FREE_LIMIT') {
          const retryAfter = res.headers?.['retry-after'];
          const hint = retryAfter ? ` (retry in ${retryAfter}s)` : '';
          return [
            { creator: 'Azén', status: 429, response: `Too Many Requests${hint}` },
            { data: null },
          ];
        }
      } catch {}
      return [
        { creator: 'Azén', status: res.status === 200 ? 502 : res.status, response: message },
        { data: null },
      ];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          url,
          prompt: prompt.trim(),
          width,
          height,
          seed,
        },
      },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
      },
      { data: null },
    ];
  }
}
