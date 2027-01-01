/**
 * Name: deepai-text2img
 * Creator: Azén
 * Description: Generate image from text prompt via DeepAI text2img API
 *   Catatan: kuota anonim terbatas — HTTP 401 "Please try this model on
 *   deepai.org" = kuota anonim habis (site sendiri nge-treat 401 sebagai
 *   "anonymous try it exceeded"). Set DEEPAI_API_KEY kalau punya key sendiri.
 * Date: 2026-10-18
 * Tools/Library: Nodejs/axios
 **/

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const API_URL = 'https://api.deepai.org/api/text2img';
const SALT = 'hackers_become_a_little_stinkier_every_time_they_hack';

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

if (typeof globalThis.unescape !== 'function') {
  globalThis.unescape = (s) =>
    s.replace(/%u([0-9a-fA-F]{4})|%([0-9a-fA-F]{2})/g, (_, u, x) =>
      String.fromCharCode(parseInt(u || x, 16))
    );
}

// Exact port of DeepAI's client-side island hash (MD5 variant + reversed output)
function islandHash(input) {
  const a = [];
  for (let b = 0; 64 > b;) a[b] = 0 | 4294967296 * Math.sin(++b % Math.PI);
  let d, e, f, g = [d = 1732584193, e = 4023233417, ~d, ~e], h = [], l = unescape(encodeURI(input)) + "\u0080", k = l.length;
  let c = --k / 4 + 2 | 15;
  for (h[--c] = 8 * k; ~k;) h[k >> 2] |= l.charCodeAt(k) << 8 * k--;
  for (let b = 0, l = 0; b < c; b += 16) {
    for (k = g; 64 > l; k = [f = k[3], d + ((f = k[0] + [d & e | ~d & f, f & d | ~f & e, d ^ e ^ f, e ^ (d | ~f)][k = l >> 4] + a[l] + ~~h[b | [l, 5 * l + 1, 3 * l + 5, 7 * l][k] & 15]) << (k = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21][4 * k + l++ % 4]) | f >>> -k), d, e])
      d = k[1] | 0, e = k[2];
    for (l = 4; l;) g[--l] += k[l];
  }
  let result = "";
  for (let l = 0; 32 > l;) result += (g[l >> 3] >> 4 * (1 ^ l++) & 15).toString(16);
  return result.split("").reverse().join("");
}

function generateKey() {
  // Kalau punya API key asli DeepAI, pake itu (anonim "tryit" dibatasi server)
  if (process.env.DEEPAI_API_KEY) return process.env.DEEPAI_API_KEY;

  const rnd = Math.round(Math.random() * 100000000000) + '';
  return 'tryit-' + rnd + '-' + islandHash(UA + islandHash(UA + islandHash(UA + rnd + SALT)));
}

export async function text2img(prompt) {
  try {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    const fd = new FormData();
    fd.append('text', prompt.trim());

    const res = await axios.post(API_URL, fd, {
      httpsAgent: AGENT,
      timeout: 120000,
      headers: {
        'User-Agent': UA,
        'api-key': generateKey(),
      },
      responseType: 'text',
      transformResponse: [(d) => d],
      validateStatus: () => true,
    });

    if (res.status !== 200) {
      const payload = typeof res.data === 'string' ? JSON.parse(res.data || '{}') : res.data;
      let message = HTTP_STATUS[res.status] ?? 'Unknown';
      if (payload?.status) message = String(payload.status);
      else if (payload?.err) message = String(payload.err);
      return [
        { creator: 'Azén', status: res.status, response: message },
        { data: null },
      ];
    }

    if (!res.data?.output_url) {
      return [
        { creator: 'Azén', status: 502, response: 'Empty output' },
        { data: null },
      ];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          id: res.data.id || null,
          output: res.data.output_url,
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
