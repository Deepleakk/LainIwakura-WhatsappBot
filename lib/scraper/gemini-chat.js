/**
 * Name: gemini-chat
 * Creator: Azén
 * Description: Chat dengan Gemini (tier tamu/guest, model Flash-Lite) lewat endpoint web resmi — tanpa API key, tanpa login
 * Date: 2026-10-18
 * Tools/Library: Nodejs (https native, tanpa axios)
 *
 * Catatan penting:
 * - Endpoint: POST https://geminiweb-pa.clients6.google.com/v1/conversations:processSession
 *   (Content-Type: application/json+protobuf, Accept: text/event-stream).
 *   Ini jalur "ENABLE_SSE_STREAMING" milik Gemini web: body berupa JSON array biasa,
 *   BUKAN batch base64-protobuf yang dipakai UI default. Batch itu butuh blob
 *   "identifiers" (attestation) yang diganti tiap page load dan tidak bisa
 *   diproduksi dari Node — jalur JSON ini bisa tanpa blob (field-nya opsional).
 * - Token diambil dari HTML https://gemini.google.com/app:
 *     PI9WOb → X-Server-Token (dikirim sebagai URL param $httpHeaders)
 *     d2zJAe → API key       (header X-Goog-Api-Key)
 * - Header x-goog-ext-525001261-bin WAJIB ada (tanpa ini server balas
 *   "The caller does not have permission"). Isinya protobuf-base64 berisi
 *   device id + machine id + build label + timestamp; kita generate runtime
 *   dari nilai acak + build label hasil regex HTML → tahan rotasi build Google.
 * - PENTING — HEADER SIZE: header respons halaman Gemini tembus ~29KB, jauh
 *   di atas default Node (16KB) → HPE_HEADER_OVERFLOW kalau pakai axios/http
 *   biasa. Makanya file ini pakai https native dengan maxHeaderSize 1MB per
 *   request → bot TIDAK perlu flag --max-http-header-size lagi.
 * - SINGLE-TURN ONLY: percakapan lanjutan dari Node (kirim conversation_id +
 *   context_token kembali) selalu dianggap percakapan BARU oleh server
 *   (kemungkinan karena blob attestation di atas). Jadi tiap chat() = pertanyaan
 *   lepas. conversation_id/context_token tetap dikembalikan buat keperluan lain.
 * - Tier tamu = Flash-Lite. Endpoint tidak terdokumentasi dan bisa berubah
 *   sewaktu-waktu oleh Google.
 * - GAMBAR (vision) DIDUKUNG lewat opts.image / opts.images:
 *   (1) upload resumable 2 langkah ke https://push.clients6.google.com/upload/
 *       — init: header X-Goog-Upload-Protocol: resumable + X-Goog-Upload-Command:
 *         start + X-Goog-Upload-Header-Content-Length, body "File name: <nama>"
 *       — finalize: POST ke URL hasil header x-goog-upload-url dengan X-Goog-Upload-
 *         Command: "upload, finalize" + X-Goog-Upload-Offset: 0, body = byte mentah
 *       — hasil finalize = token "/contrib_service/ttl_1d/<id>" (TTL 1 hari)
 *   (2) header WAJIB: X-Tenant-Id: bard-storage, X-Client-Pctx (HTML key "Ylro7b"),
 *       Push-ID (HTML key "qKIAYe", format "feeds/..."). Tanpa ini server balas
 *       404 "Invalid identifier".
 *   (3) lampiran ditempel di turn[0] posisi-4 sebagai daftar UserQueryAttachment:
 *       [[token, 1, null, mime], namaFile, null*7, [0]] — server validasi
 *       attachments[0].blob (Blob msg) + attachments[0].name (string).
 *   Token gambar di-upload SEKALI di luar loop retry (tahan 1 hari).
 * - Respons bisa datang 2 format: SSE (frame "data: ...") atau JSON array utuh
 *   (event digabung jadi satu) — parser menangani dua-duanya. Teks jawaban
 *   bersifat kumulatif antar frame → ambil yang terpanjang.
 * - HARDENING STREAM (2026-10-23): postStream sekarang balikin {status, buf,
 *   complete, aborted, sizeCapped}. Kalau koneksi putus di tengah (aborted)
 *   → status 504 + data null (transien, otomatis di-retry loop 3x) supaya teks
 *   separuh tidak dikirim seolah sukses. Kalau stream "selesai" tapi tanpa frame
 *   "close" / kena batas buffer 200KB → teks tetap dibalikin dengan
 *   data.truncated = true (response "OK (jawaban terpotong)").
 * - GANGGUAN TRANSEN: retry internal 3x (dengan jeda naik) kalau timeout/reset/DNS
 *   atau server balas 5xx / stream kosong. 400/403/429 dianggap pasti → langsung
 *   balik tanpa diulang. Error jaringan dipetakan: ETIMEDOUT→504, ECONNRESET/
 *   ECONNREFUSED→502, ENOTFOUND/EAI_AGAIN→503 — biar 500 ga pernah anonim
 *   (pesan error nyebut kode error aslinya).
 **/

import https, { Agent as HttpsAgent } from 'node:https';
import { randomUUID, randomBytes } from 'node:crypto';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const PAGE_URL = 'https://gemini.google.com/app';
const API_URL = 'https://geminiweb-pa.clients6.google.com/v1/conversations:processSession';
const UPLOAD_URL = 'https://push.clients6.google.com/upload/';
// header respons Gemini ~29KB >> default Node 16KB → naikkan per request
const MAX_HEADER_SIZE = 1048576;
// batas gambar (input user); token upload tahan 1 hari tapi file tetap dibatasi
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 3;
const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------- encoder protobuf mini (cukup buat header ext wajib) ---------- */
const vint = (n) => {
  const bytes = [];
  let x = n;
  do {
    let c = x & 127;
    x = Math.floor(x / 128);
    if (x) c |= 128;
    bytes.push(c);
  } while (x);
  return Buffer.from(bytes);
};
const pVar = (field, value) => Buffer.concat([vint(field << 3), vint(value)]);
const pStr = (field, str) => {
  const buf = Buffer.from(String(str), 'utf8');
  return Buffer.concat([vint((field << 3) | 2), vint(buf.length), buf]);
};
const pMsg = (field, inner) => Buffer.concat([vint((field << 3) | 2), vint(inner.length), inner]);

function buildExtHeader(buildLabel) {
  const deviceId = randomBytes(8).toString('hex');
  const machineId = randomUUID().toUpperCase();
  const flags = Buffer.from([0x04, 0x06, 0x10, 0x13, 0x14]);
  const now = Math.floor(Date.now() / 1000);

  return Buffer.concat([
    pVar(1, 1),
    pStr(5, deviceId),
    pVar(8, 0),
    pMsg(9, flags),
    pVar(12, 1),
    pVar(15, 6),
    pStr(17, machineId),
    pMsg(18, pStr(1, buildLabel)),
    pMsg(
      20,
      Buffer.concat([
        pMsg(1, Buffer.concat([pVar(1, 28), pVar(2, 11599999)])),
        pMsg(2, Buffer.concat([pVar(1, now), pVar(2, 931000000)])),
      ])
    ),
  ]).toString('base64');
}

/* ---------- helper https native (dengan maxHeaderSize besar) ---------- */
function netError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function fetchPage(url, headers, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { headers, agent: AGENT, timeout: 60000, maxHeaderSize: MAX_HEADER_SIZE },
      (res) => {
        if (
          [301, 302, 303, 307, 308].includes(res.statusCode) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          resolve(fetchPage(new URL(res.headers.location, url).href, headers, redirectsLeft - 1));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body }));
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(netError('ETIMEDOUT', 'timeout of 60000ms exceeded')));
    req.on('error', reject);
  });
}

function postStream(url, payload, headers) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    const req = https.request(
      url,
      {
        method: 'POST',
        agent: AGENT,
        timeout: 90000,
        maxHeaderSize: MAX_HEADER_SIZE,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(payload) },
      },
      (res) => {
        let buf = '';
        let aborted = false;
        let sizeCapped = false;
        let complete = false;

        // selesai: balikin buf + info kondisi stream biar pemanggil bisa nilai
        // apakah jawabannya utuh (complete) atau terpotong (aborted/sizeCapped).
        const done = (extra = {}) =>
          finish({ status: res.statusCode, buf, complete, aborted, sizeCapped, ...extra });

        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buf += chunk;
          // BUG 2026-12-14 (laporan owner: "gemini output kepotong kalau panjang"):
          // dulu stream di-DESTROY begitu ketemu `"close"` di buffer. Padahal
          // string itu bisa muncul di frame metadata SEBELUM jawaban selesai
          // (dan di komentar parsePayload di bawah malah udah ditulis "JANGAN
          // pakai frame close sebagai penanda"). Akibatnya jawaban panjang
          // kepotong di tengah.
          // Sekarang: cuma size-cap yang bisa motong; selain itu tunggu 'end'.
          if (buf.length > 200000) {
            sizeCapped = true;
            done();
            res.destroy();
          }
        });
        res.on('end', () => {
          complete = true;
          done();
        });
        // koneksi putus di tengah (server/FB reset, dsb) — bukan selesai normal
        res.on('aborted', () => {
          aborted = true;
          done();
        });
        res.on('error', (err) => {
          aborted = true;
          done({ error: err });
        });
      }
    );
    req.on('timeout', () => req.destroy(netError('ETIMEDOUT', 'timeout of 90000ms exceeded')));
    req.on('error', reject);
    req.end(payload);
  });
}

/* ---------- ambil token dari halaman Gemini ---------- */
async function fetchConfig() {
  const { status, body: html } = await fetchPage(PAGE_URL, {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  });

  if (status !== 200) {
    const err = netError('EGEMINIHTTP', `halaman Gemini balas HTTP ${status}`);
    err.httpStatus = status;
    throw err;
  }

  const srvToken = html.match(/"PI9WOb":"([^"]+)"/)?.[1];
  const apiKey = html.match(/"d2zJAe":"([^"]+)"/)?.[1];
  const buildLabel = html.match(/boq[_-]gemini-web-uiserver_[0-9.]+_p[0-9]+/)?.[0];
  // opsional — hanya dibutuhkan path gambar (upload)
  const pctx = html.match(/"Ylro7b":"([^"]+)"/)?.[1] || null;
  const pushId = html.match(/"qKIAYe":"(feeds\/[a-z0-9]+)"/)?.[1] || null;

  if (!srvToken || !apiKey || !buildLabel) throw new Error('GEMINI_CONFIG');
  return { srvToken, apiKey, buildLabel, pctx, pushId };
}

/* ---------- helper upload gambar (resumable 2 langkah) ---------- */
function postBinary(url, headers, bodyBuf) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        agent: AGENT,
        timeout: 60000,
        maxHeaderSize: MAX_HEADER_SIZE,
        headers: { ...headers, 'Content-Length': bodyBuf.length },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(chunks) })
        );
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(netError('ETIMEDOUT', 'timeout of 60000ms exceeded')));
    req.on('error', reject);
    req.end(bodyBuf);
  });
}

function downloadImage(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const r = https.get(
      url,
      { agent: AGENT, timeout: 60000, maxHeaderSize: MAX_HEADER_SIZE, headers: { 'User-Agent': UA } },
      (res) => {
        if (
          [301, 302, 303, 307, 308].includes(res.statusCode) &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          res.resume();
          resolve(downloadImage(new URL(res.headers.location, url).href, redirectsLeft - 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          const err = netError('EGEMINIHTTP', `unduh gambar balas HTTP ${res.statusCode}`);
          err.httpStatus = res.statusCode;
          reject(err);
          return;
        }
        const chunks = [];
        let size = 0;
        let stopped = false;
        res.on('data', (chunk) => {
          if (stopped) return;
          size += chunk.length;
          if (size > MAX_IMAGE_BYTES) {
            stopped = true;
            res.destroy();
            reject(netError('EGEMINIIMAGE', `gambar terlalu besar (maks ${MAX_IMAGE_BYTES / 1048576}MB)`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => !stopped && resolve(Buffer.concat(chunks)));
        res.on('error', () => !stopped && reject(netError('EGEMINIIMAGE', 'gagal membaca stream gambar')));
      }
    );
    r.on('timeout', () => r.destroy(netError('ETIMEDOUT', 'timeout of 60000ms')));
    r.on('error', reject);
  });
}

// deteksi mime dari magic bytes (dilarang tebak dari ekstensi)
function sniffMime(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.length >= 6 && ['GIF87a', 'GIF89a'].includes(buf.subarray(0, 6).toString('latin1'))) return 'image/gif';
  return null;
}

// seragamkan input jadi { buffer, mime, name }
async function normalizeImageInput(input) {
  const fromBuffer = (buffer, mimeHint, nameHint) => {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (!buf.length) throw new Error('GEMINI_IMAGE_INPUT');
    if (buf.length > MAX_IMAGE_BYTES) throw new Error('GEMINI_IMAGE_TOO_BIG');
    const mime = (typeof mimeHint === 'string' && /^image\//.test(mimeHint) && mimeHint) || sniffMime(buf);
    if (!mime) throw new Error('GEMINI_IMAGE_TYPE');
    const clean =
      typeof nameHint === 'string' && nameHint.trim()
        ? nameHint.replace(/[/\\]+/g, '_').slice(0, 80)
        : '';
    const fallback = `img_${randomBytes(3).toString('hex')}.${EXT_BY_MIME[mime] || 'bin'}`;
    return { buffer: buf, mime, name: clean || fallback };
  };

  if (Buffer.isBuffer(input) || input instanceof Uint8Array) return fromBuffer(input);
  if (typeof input === 'string' && /^https?:\/\//.test(input)) {
    const buf = await downloadImage(input);
    let base = 'img';
    try {
      base = decodeURIComponent(new URL(input).pathname.split('/').pop() || 'img')
        .replace(/[^\w.-]+/g, '_')
        .slice(0, 60);
    } catch { /* nama default */ }
    const mime = sniffMime(buf);
    if (!/\.(png|jpe?g|webp|gif)$/i.test(base)) base += `.${EXT_BY_MIME[mime] || 'bin'}`;
    return fromBuffer(buf, mime, base);
  }
  if (input && typeof input === 'object' && (input.buffer ?? input.data) != null) {
    return fromBuffer(input.buffer ?? input.data, input.mime, input.name);
  }
  throw new Error('GEMINI_IMAGE_INPUT');
}

async function uploadImage(buffer, name, { pctx, pushId }) {
  const upHdr = {
    'User-Agent': UA,
    'Referer': 'https://gemini.google.com/',
    'X-Client-Pctx': pctx,
    'X-Tenant-Id': 'bard-storage',
    'Push-ID': pushId,
  };

  const initBody = Buffer.from(`File name: ${name}`, 'utf8');
  const init = await postBinary(
    UPLOAD_URL,
    {
      ...upHdr,
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buffer.length),
    },
    initBody
  );
  if (init.status !== 200) {
    const err = netError('EGEMINIHTTP', `upload init balas HTTP ${init.status}`);
    err.httpStatus = init.status;
    throw err;
  }
  const upUrl = init.headers['x-goog-upload-url'];
  if (!upUrl) throw new Error('GEMINI_UPLOAD_URL');

  const fin = await postBinary(
    upUrl,
    {
      ...upHdr,
      'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      'X-Goog-Upload-Command': 'upload, finalize',
      'X-Goog-Upload-Offset': '0',
    },
    buffer
  );
  if (fin.status !== 200) {
    const err = netError('EGEMINIHTTP', `upload finalize balas HTTP ${fin.status}`);
    err.httpStatus = fin.status;
    throw err;
  }
  const token = fin.buf.toString('utf8').trim();
  if (!token.startsWith('/contrib_service/')) throw new Error('GEMINI_UPLOAD_TOKEN');
  return token;
}

// upload semua gambar → daftar lampiran utk diselipkan di turn
async function prepareAttachments(images, cfg) {
  const out = [];
  for (const img of images) {
    await sleep(300 + Math.random() * 700); // jeda sopan antar upload
    const token = await uploadImage(img.buffer, img.name, cfg);
    out.push({ token, name: img.name, mime: img.mime });
  }
  return out;
}

/* ---------- susun body (JSON-protobuf ala app) ---------- */
function buildBody(prompt, lang, uuid, attachments) {
  const turn = new Array(99).fill(null);
  if (attachments?.length) {
    // posisi-4 = daftar UserQueryAttachment: [[blob, nama, null*7, [0]], ...]
    // blob positional = [uri, 1, null, mime]
    turn[0] = [
      prompt,
      0,
      null,
      attachments.map((a) => [[a.token, 1, null, a.mime], a.name, null, null, null, null, null, null, [0]]),
      null,
      null,
      0,
    ];
  } else {
    turn[0] = [prompt, 0, null, null, null, null, 0]; // teks + penanda
  }
  turn[1] = [lang]; // locale
  turn[17] = [[0]]; // turn_level (0 = pesan pertama)
  turn[59] = uuid; // client uuid

  return [
    [
      [
        [1, null, lang, uuid],
        0,
        null,
        null,
        null,
        null,
        null,
        [null, null, null, null, [turn, null, null, 1]],
      ],
    ],
    [null, [1, null, null, null, null, null, null, null, [prompt]]],
  ];
}

/* ---------- bedah respons (SSE atau JSON utuh) ---------- */
function parsePayload(buf) {
  const dataLines = buf.split('\n').filter((line) => line.startsWith('data:'));
  const frames = dataLines.length ? dataLines.map((line) => line.slice(5).trim()) : [buf];

  let reply = '';
  let model = null;
  let conversationId = null;
  let contextToken = null;

  for (const frame of frames) {
    for (const m of frame.matchAll(/\["rc_[^"]+",\[((?:"(?:[^"\\]|\\.)*"(?:,)?)*)/g)) {
      try {
        const text = JSON.parse('[' + m[1] + ']').join('');
        if (text.length > reply.length) reply = text; // frame kumulatif → ambil terpanjang
      } catch {
        /* abaikan frame yang tidak utuh */
      }
    }
    if (!model) model = (frame.match(/"(\d+\.\d+ [A-Za-z][^"]*)"/) || [])[1] || null;
    if (!conversationId) conversationId = (frame.match(/"(c_[0-9a-f]{10,})"/) || [])[1] || null;
    if (!contextToken) contextToken = (frame.match(/"(AwAAA[A-Za-z0-9_=-]{10,})"/) || [])[1] || null;
  }

  // jawaban bergambar menyisipkan marker "[cite: N]" → bersihkan
  reply = reply.replace(/\[cite: \d+\]/g, '');

  return { reply, model, conversation_id: conversationId, context_token: contextToken };
}

/* ---------- mapping error jaringan (biar 500 ga pernah anonim) ---------- */
const NET_TIMEOUT = new Set(['ETIMEDOUT', 'ESOCKETTIMEDOUT']);
const NET_CONN = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH']);
const NET_DNS = new Set(['ENOTFOUND', 'EAI_AGAIN']);

function mapNetworkError(err) {
  const code = String(err?.code || '');
  if (code === 'EGEMINIHTTP') {
    const status = err.httpStatus ?? 502;
    return { status, text: HTTP_STATUS[status] ?? `Gemini HTTP ${status}` };
  }
  if (NET_TIMEOUT.has(code)) {
    return { status: 504, text: `Gateway Timeout (${code})` };
  }
  if (NET_CONN.has(code)) {
    return { status: 502, text: `Bad Gateway (${code})` };
  }
  if (NET_DNS.has(code)) {
    return { status: 503, text: `Service Unavailable (gagal resolve host: ${code})` };
  }
  const detail = err?.message ? ` (${String(err.message).slice(0, 120)})` : '';
  return { status: 500, text: `Internal Server Error${detail}` };
}

/* ---------- satu kali percobaan (dipanggil loop retry di bawah) ---------- */
async function onceChat(text, lang, attachments = null) {
  const { srvToken, apiKey, buildLabel } = await fetchConfig();
  const uuid = randomUUID().toUpperCase();
  const body = buildBody(text, lang, uuid, attachments);
  const url = `${API_URL}?%24httpHeaders=${encodeURIComponent('X-Server-Token:' + srvToken)}`;

  const { status, buf, complete, aborted, sizeCapped } = await postStream(url, JSON.stringify(body), {
    'User-Agent': UA,
    'Content-Type': 'application/json+protobuf',
    'Accept': 'text/event-stream',
    'X-WebChannel-Content-Type': 'application/json+protobuf',
    'X-Goog-Api-Key': apiKey,
    'Referer': 'https://gemini.google.com/',
    'Origin': 'https://gemini.google.com',
    'x-goog-ext-525001261-bin': buildExtHeader(buildLabel),
  });

  if (status !== 200) {
    const message = (buf.match(/\[3,"([^"]{0,200})/) || [])[1] || HTTP_STATUS[status] || 'Unknown';
    return [{ creator: 'Azén', status, response: String(message) }, { data: null }];
  }

  // koneksi putus di tengah stream → jangan balikin teks separuh seolah sukses.
  // 504 = transien, jadi loop retry di chat() otomatis coba lagi.
  if (aborted) {
    return [
      { creator: 'Azén', status: 504, response: 'Gateway Timeout (stream Gemini terputus di tengah)' },
      { data: null },
    ];
  }

  // 200 tapi berisi frame error (mis. "The caller does not have permission")
  if (!/\["rc_/.test(buf)) {
    const denied = (buf.match(/\[\d+,"([^"]{0,200})/) || [])[1];
    if (denied) {
      const errStatus = /permission/i.test(denied) ? 403 : 400;
      return [{ creator: 'Azén', status: errStatus, response: String(denied) }, { data: null }];
    }
    return [{ creator: 'Azén', status: 502, response: 'Empty stream' }, { data: null }];
  }

  const data = parsePayload(buf);
  if (!data.reply) {
    return [{ creator: 'Azén', status: 502, response: 'Empty reply' }, { data: null }];
  }

  // Jawaban bisa ke-cut kalau buffer kena batas 200KB atau body HTTP tidak
  // pernah selesai ('end' tidak pernah jalan). JANGAN pakai ada/tidaknya frame
  // "close" sebagai penanda: di Gemini 3.5 Flash-Lite stream berakhir tanpa
  // frame itu padahal jawabannya utuh (terbukti false positive saat tes).
  // Tetap balikin teksnya, tapi ditandai truncated biar pemanggil tahu.
  const truncated = sizeCapped || !complete;

  return [
    { creator: 'Azén', status: 200, response: truncated ? 'OK (jawaban terpotong)' : 'OK' },
    {
      data: {
        reply: data.reply,
        model: data.model,
        conversation_id: data.conversation_id,
        context_token: data.context_token,
        truncated,
      },
    },
  ];
}

/* ---------- ekspor utama ---------- */
export async function chat(prompt, opts = {}) {
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return [
      { creator: 'Azén', status: 400, response: 'Bad Request' },
      { data: null },
    ];
  }

  const lang =
    typeof opts.lang === 'string' && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})$/.test(opts.lang)
      ? opts.lang
      : 'en-US';
  const text = prompt.trim();

  // ---- kumpulkan input gambar (opsional): Buffer | URL | {buffer,data,mime,name} | array
  const rawInputs = [
    ...(opts.image != null ? [opts.image] : []),
    ...(Array.isArray(opts.images) ? opts.images : opts.images != null ? [opts.images] : []),
  ];
  if (rawInputs.length > MAX_IMAGES) {
    return [
      { creator: 'Azén', status: 400, response: `Bad Request (maksimal ${MAX_IMAGES} gambar)` },
      { data: null },
    ];
  }

  let images = [];
  if (rawInputs.length) {
    try {
      for (const input of rawInputs) images.push(await normalizeImageInput(input));
    } catch (err) {
      const msg = {
        GEMINI_IMAGE_INPUT: 'Input gambar tidak valid (pakai Buffer, URL, atau {buffer,mime,name})',
        GEMINI_IMAGE_TYPE: 'Format gambar tidak didukung (hanya PNG/JPEG/WebP/GIF — deteksi dari magic bytes)',
        GEMINI_IMAGE_TOO_BIG: `Gambar terlalu besar (maks ${MAX_IMAGE_BYTES / 1048576}MB)`,
      }[err?.message];
      if (msg) return [{ creator: 'Azén', status: 400, response: msg }, { data: null }];
      const mapped = mapNetworkError(err); // mis. gagal unduh URL gambar
      return [{ creator: 'Azén', status: mapped.status, response: mapped.text }, { data: null }];
    }
  }

  // upload gambar SEKALI di luar loop retry (token tahan 1 hari)
  let attachments = null;
  if (images.length) {
    try {
      const cfg = await fetchConfig();
      if (!cfg.pctx || !cfg.pushId) throw new Error('GEMINI_CONFIG_UPLOAD');
      attachments = await prepareAttachments(images, cfg);
    } catch (err) {
      if (err?.message === 'GEMINI_CONFIG_UPLOAD') {
        return [
          {
            creator: 'Azén',
            status: 403,
            response: 'Config upload (pctx/push-id) tidak ditemukan di halaman Gemini (struktur HTML berubah?)',
          },
          { data: null },
        ];
      }
      if (err?.message === 'GEMINI_UPLOAD_URL' || err?.message === 'GEMINI_UPLOAD_TOKEN') {
        return [
          { creator: 'Azén', status: 502, response: 'Upload gambar gagal (respons upload tidak sesuai harapan)' },
          { data: null },
        ];
      }
      const mapped = mapNetworkError(err);
      return [{ creator: 'Azén', status: mapped.status, response: mapped.text }, { data: null }];
    }
  }

  // percobaan beruntun utk gangguan transient (timeout/reset/5xx).
  // 400/403/429 = pasti, langsung balik tanpa ulang.
  const MAX_ATTEMPT = 3;
  let lastTuple = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPT; attempt++) {
    // jeda acak biar sopan
    await sleep(300 + Math.random() * 700 + (attempt - 1) * 1500);

    let tuple;
    try {
      tuple = await onceChat(text, lang, attachments);
    } catch (err) {
      if (err?.message === 'GEMINI_CONFIG') {
        return [
          {
            creator: 'Azén',
            status: 403,
            response: 'Config token tidak ditemukan di halaman Gemini (struktur HTML berubah?)',
          },
          { data: null },
        ];
      }
      const mapped = mapNetworkError(err);
      tuple = [{ creator: 'Azén', status: mapped.status, response: mapped.text }, { data: null }];
    }

    const status = tuple[0]?.status;
    const transient = status === 500 || status === 502 || status === 503 || status === 504;
    if (!transient || attempt === MAX_ATTEMPT) return tuple;
    lastTuple = tuple; // coba lagi di iterasi berikutnya
  }

  return lastTuple;
}
