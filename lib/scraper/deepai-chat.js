/**
 * Name: deepai-chat
 * Creator: Azén
 * Description: Free AI chat via DeepAI (text + optional image vision)
 *   chat(prompt, image?, model?) — image: Buffer ATAU URL string.
 *   Catatan: tier anonim sekarang di-route server ke llama-3.1-8b-instruct-turbo
 *   (TEKS doang) — kirim attachment bisa balik 400 "does not support image
 *   attachments". model default 'standard' (server yang nentuin backend-nya,
 *   jadi ga bisa dipastiin dari sisi client).
 * Date: 2026-10-18
 * Tools/Library: Nodejs/axios
 **/

import axios from 'axios';
import crypto from 'node:crypto';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const API_BASE = 'https://api.deepai.org';
const SALT = 'hackers_become_a_little_stinkier_every_time_they_hack';

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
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
  // Kalau punya API key asli DeepAI, pake itu (anonim "tryit" ada limit & ga semua model)
  if (process.env.DEEPAI_API_KEY) return process.env.DEEPAI_API_KEY;

  const rnd = Math.round(Math.random() * 100000000000) + '';
  return 'tryit-' + rnd + '-' + islandHash(UA + islandHash(UA + islandHash(UA + rnd + SALT)));
}

// Error body DeepAI bentuknya {status:"..."} / {err:"..."}, dipake apa adanya biar jelas
function parseError(status, data) {
  let message = HTTP_STATUS[status] ?? 'Unknown';
  try {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (parsed?.status) message = String(parsed.status);
    else if (parsed?.err) message = String(parsed.err);
  } catch {}

  if (/exceeded|too many/i.test(message)) return { status: 429, response: 'Too Many Requests' };
  if (/does not support image/i.test(message)) return { status, response: message };
  return { status, response: message };
}

// image: Buffer (upload langsung) atau string URL (download dulu → upload)
async function resolveImageBuffer(image) {
  if (Buffer.isBuffer(image)) {
    return { buffer: image, filename: 'image.png', contentType: 'image/png' };
  }
  if (typeof image === 'string' && /^https?:\/\//i.test(image)) {
    const res = await axios.get(image, {
      httpsAgent: AGENT,
      timeout: 30000,
      responseType: 'arraybuffer',
      headers: { 'User-Agent': UA },
    });
    const contentType = res.headers['content-type'] || 'application/octet-stream';
    const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
    return { buffer: Buffer.from(res.data), filename: `image.${ext}`, contentType };
  }
  return null;
}

async function uploadAttachment(buffer, filename, contentType) {
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: contentType }), filename);

  const res = await axios.post(`${API_BASE}/chat_attachments/upload`, fd, {
    httpsAgent: AGENT,
    timeout: 60000,
    headers: { 'User-Agent': UA, 'api-key': generateKey() },
    validateStatus: () => true,
  });

  if (res.status !== 200 || !res.data?.success) return null;
  return {
    uuid: res.data.attachment?.uuid || null,
    url: res.data.attachment?.download_url || null,
    filename: res.data.attachment?.original_filename || filename,
  };
}

export async function chat(prompt, image, model = 'standard') {
  try {
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request' },
        { data: null },
      ];
    }

    const text = prompt.trim();
    let attachment = null;

    // Optional vision: upload image first (Buffer atau URL)
    if (image) {
      const resolved = await resolveImageBuffer(image);
      if (!resolved) {
        return [
          { creator: 'Azén', status: 400, response: 'Bad Request' },
          { data: null },
        ];
      }
      attachment = await uploadAttachment(resolved.buffer, resolved.filename, resolved.contentType);
      if (!attachment?.uuid) {
        return [
          { creator: 'Azén', status: 502, response: 'Attachment upload failed' },
          { data: null },
        ];
      }
    }

    const fd = new FormData();
    fd.append('chat_style', 'chat');
    fd.append('language', 'en');
    fd.append('web_access_enabled', 'true');
    fd.append('sandbox_enabled', 'false');
    const userMessage = { role: 'user', content: text };
    if (attachment?.uuid) {
      // Attachment harus di dalam message biar model nerima gambarnya
      userMessage.attachment_uuids = [attachment.uuid];
    }
    fd.append('chatHistory', JSON.stringify([userMessage]));
    fd.append('model', model);
    fd.append('session_uuid', crypto.randomUUID());
    fd.append('sensitivity_request_id', crypto.randomUUID());
    fd.append('tool_activity_support', '1');
    fd.append('thinking_image_tool_support', '1');
    fd.append('hacker_is_stinky', 'very_stinky');
    fd.append('enabled_tools', JSON.stringify(['image_generator', 'image_editor']));
    if (attachment?.uuid) {
      fd.append('attachment_uuids', JSON.stringify([attachment.uuid]));
    }

    const res = await axios.post(`${API_BASE}/hacking_is_a_serious_crime`, fd, {
      httpsAgent: AGENT,
      timeout: 120000,
      headers: {
        'User-Agent': UA,
        'api-key': generateKey(),
        'Accept-Language': 'en-US,en;q=0.9',
      },
      responseType: 'text',
      transformResponse: [(d) => d],
      validateStatus: () => true,
    });

    // Rate limit / quota / model error balik JSON {status}
    if (res.status > 299) {
      const err = parseError(res.status, res.data);
      return [
        { creator: 'Azén', status: err.status, response: err.response },
        { data: null },
      ];
    }

    const reply = String(res.data).trim();

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          reply,
          model,
          attachment,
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
