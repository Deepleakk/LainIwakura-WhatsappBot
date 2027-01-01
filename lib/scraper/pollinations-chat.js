/**
 * Name: pollinations-chat
 * Creator: Azén
 * Description: Free AI chat via Pollinations (OpenAI-compatible endpoint, no API key)
 * Date: 2026-10-18
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint: POST https://text.pollinations.ai/openai (gratis, TANPA key/login).
 * - LIMIT GRATIS: 1 reply / 30 detik per IP → server balas 402 FREE_LIMIT,
 *   kita map ke 429 Too Many Requests. Kasih jeda >= 30s antar panggilan.
 * - Model gratis yang tersedia: openai-fast (backend gpt-oss-20b).
 * - VISION (kirim gambar) TIDAK tersedia di API gratis ini — model gratis
 *   semuanya vision:false. Kalau butuh vision, pakai platform baru mereka
 *   (butuh akun/key). Jadi scraper ini SENGAJA ga ada param image.
 **/

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const API_URL = 'https://text.pollinations.ai/openai';
const MODEL = 'openai';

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

export async function chat(prompt) {
  try {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    // Jeda acak biar sopan (limit gratis ketat: 1 reply / 30 detik)
    await sleep(300 + Math.random() * 700);

    const res = await axios.post(
      API_URL,
      {
        model: MODEL,
        messages: [{ role: 'user', content: prompt.trim() }],
      },
      {
        httpsAgent: AGENT,
        timeout: 90000,
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json',
          Referer: 'https://pollinations.ai/',
        },
        validateStatus: () => true,
      }
    );

    if (res.status !== 200) {
      // Limit gratis (error.code = FREE_LIMIT, ada info retry setelah N detik)
      const code = res.data?.error?.code;
      if (res.status === 402 || code === 'FREE_LIMIT') {
        // Server ngasih header Retry-After: detik sampai request gratis berikutnya
        const retryAfter = res.headers?.['retry-after'];
        const hint = retryAfter ? ` (retry in ${retryAfter}s)` : '';
        return [
          { creator: 'Azén', status: 429, response: `Too Many Requests${hint}` },
          { data: null },
        ];
      }

      const message = res.data?.error?.message || HTTP_STATUS[res.status] || 'Unknown';
      return [
        { creator: 'Azén', status: res.status, response: String(message) },
        { data: null },
      ];
    }

    const choice = res.data?.choices?.[0]?.message;
    const reply = (choice?.content || '').trim();

    if (!reply) {
      return [
        { creator: 'Azén', status: 502, response: 'Empty reply' },
        { data: null },
      ];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          reply,
          model: res.data?.model || MODEL,
          reasoning: choice?.reasoning || null,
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
