/**
 * Name: deepseek-chat
 * Creator: Azén
 * Description: Chat ke DeepSeek (chat.deepseek.com) tanpa browser — pakai token login
 *              + proof-of-work DeepSeekHashV1 yang dihitung lewat wasm resmi mereka
 * Date: 2026-10-28
 * Tools/Library: Nodejs/axios + WebAssembly (lib/scraper/bin/deepseek-sha3.wasm)
 *
 * Catatan penting:
 * - Token login web (64 char) + cookie WAF + device id di-HARDCODE di file ini
 *   (DEFAULT_TOKEN / DEFAULT_COOKIE / DEFAULT_DEVICE_ID) — sengaja TIDAK dari file config,
 *   biar file ini bisa langsung disebar. Kalau expired (401): login ulang di browser,
 *   ganti ketiga nilai di bawah. Override tetap bisa lewat opts/ env:
 *   opts.token / opts.cookie / env DEEPSEEK_TOKEN / env DEEPSEEK_COOKIE.
 * - Alur request:
 *   1) POST /api/v0/chat/create_pow_challenge { target_path:"/api/v0/chat/completion" }
 *      → { challenge:{ algorithm:"DeepSeekHashV1", challenge, salt, difficulty,
 *                      signature, expire_at, expire_after, target_path } }
 *   2) solve: prefix = `${salt}_${expire_at}_`, lalu wasm_solve(challenge, prefix, difficulty)
 *      → answer (number). Ini rumus PERSIS dari worker chunk web mereka
 *      (37627.ebf6d8f55d.js): answer 65515 utk challenge contoh cocok 100%.
 *      Header `x-ds-pow-response` = base64(JSON {algorithm, challenge, salt, answer,
 *      signature, target_path}).
 *   3) POST /api/v0/chat_session/create {} → chat_session.id (kalau ngga pakai sessionId lama)
 *   4) POST /api/v0/chat/completion → SSE "JSON patch" ala fast-json-patch:
 *      - event: ready          → { request_message_id, response_message_id, model_type }
 *      - data: {"v":{...}}     → snapshot awal (response.fragments[])
 *      - data: {"p","o","v"}   → patch: o = APPEND | SET | BATCH
 *      - event: title          → judul sesi
 *      - event: close          → selesai
 *      Konten akhir di response.fragments: type THINK (reasoning) & RESPONSE (jawaban).
 * - model_type: "default" (deepseek-chat) | "reasoner" (deepseek-reasoner / thinking).
 *   thinking_enabled ikut true kalau model reasoner.
 * - GAMBAR (vision): opts.image / opts.images (Buffer). Upload dulu ke
 *   POST /api/v0/file/upload_file (multipart field "file") — WAJIB pakai PoW
 *   dgn target_path "/api/v0/file/upload_file" (kalau ga: code 40300 MISSING_HEADER).
 *   Hasilnya { id:'file-…', model_kind:'VISION' } → masuk `ref_file_ids` completion.
 *   Server balas event SSE `update_file` (status SUCCESS) pas file diproses.
 * - Token expired → response code 40003 / "Missing Token": login ulang di browser lalu
 *   ambil ulang localStorage.userToken + document.cookie + localStorage['deepseek-device-id:chat'],
 *   ganti DEFAULT_TOKEN / DEFAULT_COOKIE / DEFAULT_DEVICE_ID (lihat agent-helper/worklog.md Log 138).
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
/** base URL default. Bisa di-override `opts.baseUrl` / env `DEEPSEEK_BASE_URL`
 *  (dipakai tes offline pakai mock server lokal, dan buat mirror kalau perlu). */
const DEFAULT_BASE_URL = 'https://chat.deepseek.com';
const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';

// Kredensial DeepSeek (akun pemilik bot) — di-hardcode, sengaja TIDAK dari file config.
// Kalau expired: login ulang di browser, ambil localStorage.userToken + document.cookie
// + localStorage['deepseek-device-id:chat'], lalu ganti nilai di bawah.
//
// TETAP 1 FILE: kalau ga mau ngedit kode, `saveCredentials()` (atau taruh JSON
// manual) di `~/.config/yawazen/deepseek.json` — urutan override:
//   opts.token/cookie/deviceId → env → file → hardcode di bawah.
const DEFAULT_TOKEN = 'cDiPvWGbFbe16Ep1qaEjGdngg3X/sLlLboLImBNjtSH59UvuxZB/o7q9ANbngY6t';
const DEFAULT_COOKIE =
  'smidV2=20261028070143ef331e40b98f3b1701b4f459b602ef71005ffb97963ac5940; .thumbcache_6b2e5483f9d858d7c661c5e276b6a6ae=dnb/8rMlB83mPK86ssWdbheb2T7Tz3xT56S40AgChohHT8ek/EKs9JidQgRtv/jhngOU8Yf2Gq273Efaa+HZtA%3D%3D';
const DEFAULT_DEVICE_ID = '9a962d48-3248-4d21-b9f9-736eacf54b12';

/** lokasi file kredensial opsional (di LUAR repo, biar file ini tetap bisa disebar). */
const CRED_FILE =
  process.env.DEEPSEEK_CRED_FILE || join(homedir(), '.config', 'yawazen', 'deepseek.json');

const __dirname = dirname(fileURLToPath(import.meta.url));
const WASM_PATH = join(__dirname, 'bin', 'deepseek-sha3.wasm');

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

const mapTransport = (err) => {
  if (err?.code === 'TIMEOUT') return { status: 504, response: HTTP_STATUS[504] };
  const code = err?.code || '';
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(code)) return { status: 504, response: HTTP_STATUS[504] };
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) return { status: 502, response: HTTP_STATUS[502] };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: HTTP_STATUS[503] };
  return null;
};

/* ------------------------------ config ------------------------------ */

/** token web DeepSeek bentuknya 64 char base64-ish (bukan JWT) — cek kasar biar
 *  kredensial yang kepotong/kosong bisa dilaporin lebih awal daripada nunggu 401. */
export const tokenKelihatanValid = (token) =>
  typeof token === 'string' && /^[A-Za-z0-9+/=_-]{40,200}$/.test(token.trim());

const bacaFileKredensial = () => {
  try {
    if (!existsSync(CRED_FILE)) return { ada: false };
    const json = JSON.parse(readFileSync(CRED_FILE, 'utf8'));
    return { ada: true, json: json && typeof json === 'object' ? json : {} };
  } catch (err) {
    return { ada: true, rusak: err.message };
  }
};

/**
 * Kredensial + base URL efektif. Urutan: opts → env → file → hardcode.
 * @returns {{token:string, cookies:string, deviceId:string, ua:string, baseUrl:string,
 *            sumber:{token:string, cookie:string, deviceId:string}, file:string}}
 */
export const loadCredentials = (opts = {}) => {
  const file = bacaFileKredensial();
  const j = file.json || {};
  const pick = (a, b, c, d) => a || b || c || d;
  const token = pick(opts.token, process.env.DEEPSEEK_TOKEN, j.token || j.userToken, DEFAULT_TOKEN);
  const cookies = pick(
    opts.cookie,
    process.env.DEEPSEEK_COOKIE,
    j.cookie || j.cookies || j.cookiesHeader,
    DEFAULT_COOKIE
  );
  const deviceId = pick(
    opts.deviceId,
    process.env.DEEPSEEK_DEVICE_ID,
    j.deviceId || j.device_id,
    DEFAULT_DEVICE_ID
  );
  return {
    token: String(token || '').trim(),
    cookies: String(cookies || '').trim(),
    deviceId: String(deviceId || '').trim(),
    ua: opts.ua || UA,
    baseUrl: resolveBaseUrl(opts),
    file: CRED_FILE,
    sumber: {
      token: opts.token ? 'opts' : process.env.DEEPSEEK_TOKEN ? 'env' : j.token || j.userToken ? 'file' : 'hardcode',
      cookie: opts.cookie ? 'opts' : process.env.DEEPSEEK_COOKIE ? 'env' : j.cookie || j.cookies ? 'file' : 'hardcode',
      deviceId: opts.deviceId ? 'opts' : process.env.DEEPSEEK_DEVICE_ID ? 'env' : j.deviceId || j.device_id ? 'file' : 'hardcode',
    },
  };
};

/** Simpan kredensial baru ke file opsional (ga nyentuh file ini). */
export const saveCredentials = ({ token, cookie, cookies, deviceId } = {}) => {
  const lama = bacaFileKredensial().json || {};
  const isi = {
    ...lama,
    ...(token != null ? { token: String(token).trim() } : {}),
    ...(cookie != null || cookies != null ? { cookie: String(cookie ?? cookies).trim() } : {}),
    ...(deviceId != null ? { deviceId: String(deviceId).trim() } : {}),
    updatedAt: new Date().toISOString(),
  };
  mkdirSync(dirname(CRED_FILE), { recursive: true });
  writeFileSync(CRED_FILE, JSON.stringify(isi, null, 2), { encoding: 'utf8', mode: 0o600 });
  return CRED_FILE;
};

/** base URL efektif: opts.baseUrl → env DEEPSEEK_BASE_URL → default (tanpa trailing slash). */
export const resolveBaseUrl = (opts = {}) =>
  String(opts?.baseUrl || process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');

/* ------------------------ mapping error API ------------------------ */

const WAF_HTML = /(__cf_chl|cf-challenge|just a moment|turnstile|Attention Required)/i;

/**
 * Terjemahkan respons gagal (HTTP non-200 ATAU `{code!=0}`) jadi pesan yang
 * NYAMBUNG ke penyebabnya. Server DeepSeek kadang balas HTML WAF, kadang teks
 * polos ("Missing Token"), kadang JSON `{code,msg}` — semuanya harus kebaca.
 * @param {number} httpStatus
 * @param {string|object} body
 * @returns {{status:number, response:string, code:number|null, waf:boolean}}
 */
export const mapApiError = (httpStatus, body) => {
  const status = Number(httpStatus) || 0;
  let text = '';
  let json = null;
  if (typeof body === 'string') {
    text = body.trim();
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  } else if (body && typeof body === 'object') {
    json = body;
    text = JSON.stringify(body);
  }

  const kode = json && typeof json.code === 'number' ? json.code : null;
  const msgServer = json && (typeof json.msg === 'string' ? json.msg : typeof json.message === 'string' ? json.message : '');

  // 1) halaman WAF/Cloudflare → cookie `aws-waf-token` sudah basi
  if (WAF_HTML.test(text) && /<html|<!doctype|^</i.test(text)) {
    return {
      status: 403,
      response:
        'Ditolak WAF Cloudflare DeepSeek (cookie aws-waf-token/Cloudflare kedaluwarsa) — ' +
        'login ulang di browser lalu perbarui cookie',
      code: kode,
      waf: true,
    };
  }

  // 2) kode bisnis DeepSeek
  const dariKode = {
    40001: { status: 400, response: msgServer || 'Parameter/permintaan ditolak DeepSeek (40001)' },
    40002: { status: 401, response: msgServer || 'Token/kredensial DeepSeek ditolak (40002)' },
    40003: { status: 401, response: 'Token DeepSeek kedaluwarsa/invalid — login ulang di browser terus perbarui token+cookie (sumber kredensial sekarang: lihat data.sumber)' },
    40004: { status: 429, response: msgServer || 'Kuota/batas pemakaian DeepSeek habis (40004)' },
    40301: { status: 403, response: msgServer || 'PoW DeepSeek ditolak (INVALID_POW_RESPONSE 40301)' },
    40300: { status: 403, response: msgServer || 'PoW tidak dikirim / header wajib kurang (MISSING_HEADER 40300)' },
  };
  if (kode != null && dariKode[kode]) return { ...dariKode[kode], code: kode, waf: false };

  // 3) teks polos khas DeepSeek
  if (/missing token|authorization failed|invalid token|unauthor/i.test(text) && !json) {
    return {
      status: 401,
      response: `Token DeepSeek ditolak: ${text.slice(0, 160)} — login ulang di browser lalu perbarui kredensial`,
      code: kode,
      waf: false,
    };
  }

  // 4) fallback: kode apa adanya + status default
  const pesan = msgServer || (text && !json ? text.slice(0, 160) : '') || HTTP_STATUS[status] || 'DeepSeek gagal (tanpa keterangan)';
  return { status: status || 502, response: pesan, code: kode, waf: false };
};

/* --------------------------- proof of work --------------------------- */

let wasmExports = null;

const loadWasm = () => {
  if (wasmExports) return wasmExports;
  const bytes = readFileSync(WASM_PATH);
  const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
  wasmExports = instance.exports;
  return wasmExports;
};

const passString = (ex, str) => {
  const buf = Buffer.from(str, 'utf8');
  const ptr = ex.__wbindgen_export_0(buf.length || 1, 1) >>> 0;
  if (buf.length) new Uint8Array(ex.memory.buffer).set(buf, ptr);
  return [ptr, buf.length];
};

// wasm_solve(retptr, challengePtr, challengeLen, prefixPtr, prefixLen, difficulty) → {ok, answer}
const solveChallenge = (challenge, prefix, difficulty) => {
  const ex = loadWasm();
  const retptr = ex.__wbindgen_add_to_stack_pointer(-16) >>> 0;
  try {
    const [cp, cl] = passString(ex, challenge);
    const [pp, pl] = passString(ex, prefix);
    ex.wasm_solve(retptr, cp, cl, pp, pl, difficulty);
    const view = new DataView(ex.memory.buffer);
    const ok = view.getInt32(retptr, true);
    const answer = view.getFloat64(retptr + 8, true);
    return ok === 0 ? null : answer;
  } finally {
    ex.__wbindgen_add_to_stack_pointer(16);
  }
};

const buildPowHeader = (challenge) => {
  const prefix = `${challenge.salt}_${challenge.expire_at}_`;
  const answer = solveChallenge(challenge.challenge, prefix, challenge.difficulty);
  if (answer === null) throw new Error('POW_NO_SOLUTION');
  const payload = {
    algorithm: challenge.algorithm,
    challenge: challenge.challenge,
    salt: challenge.salt,
    answer,
    signature: challenge.signature,
    target_path: challenge.target_path,
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64');
};

/* ------------------------------ helpers ------------------------------ */

const makeHeaders = (cfg, extra = {}) => ({
  authorization: `Bearer ${cfg.token}`,
  'content-type': 'application/json',
  accept: '*/*',
  'user-agent': cfg.ua,
  cookie: cfg.cookies,
  origin: cfg.baseUrl || DEFAULT_BASE_URL,
  referer: `${cfg.baseUrl || DEFAULT_BASE_URL}/`,
  'x-client-bundle-id': 'com.deepseek.chat',
  'x-client-version': '2.7.0',
  'x-client-platform': 'web',
  'x-client-locale': 'en_US',
  'x-client-timezone-offset': '0',
  ...(cfg.deviceId ? { 'x-device-id': cfg.deviceId } : {}),
  ...extra,
});

const postJson = async (cfg, path, body, extraHeaders = {}, timeout = 60000) => {
  const base = cfg.baseUrl || DEFAULT_BASE_URL;
  const res = await axios.post(`${base}${path}`, body, {
    // http:// (mock server lokal) ga butuh httpsAgent
    ...(base.startsWith('https:') ? { httpsAgent: AGENT } : {}),
    timeout,
    validateStatus: () => true,
    responseType: 'text',
    transformResponse: [(d) => d],
    headers: makeHeaders(cfg, extraHeaders),
  });
  return res;
};

/** Ambil `biz_data` dari respons sukses; kalau `code != 0` balikin {error, msg}. */
const parseBiz = (res) => {
  let json;
  try {
    json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  } catch {
    return null;
  }
  if (!json || typeof json !== 'object') return null;
  if (json.code !== 0) return { error: json.code, msg: json.msg || json.message || 'API_ERROR', raw: json };
  return { data: json.data?.biz_data ?? json.data ?? {} };
};

/* ------------------------------ upload gambar ------------------------------ */

/** tebak mime + ekstensi dari magic bytes (Sharp ga dipakai di sini biar ringan) */
const sniffImage = (buf) => {
  if (!buf?.length) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (['GIF87a', 'GIF89a'].includes(buf.subarray(0, 6).toString('latin1'))) return { mime: 'image/gif', ext: 'gif' };
  return { mime: 'image/jpeg', ext: 'jpg' };
};

/**
 * Upload gambar ke DeepSeek → file id (buat `ref_file_ids` di completion).
 * Endpoint `/api/v0/file/upload_file` WAJIB pakai PoW dgn target_path upload_file
 * sendiri — kalau ga, server balas {"code":40300,"msg":"MISSING_HEADER"}.
 * Multipart field namanya `file`. Respons: biz_data { id: 'file-…', model_kind:'VISION' }.
 * @returns {Promise<{id:string}|{error:{status:number,msg:string}}>}
 */
const uploadImage = async (cfg, buffer, timeout = 60000) => {
  const { mime, ext } = sniffImage(buffer);
  const base = cfg.baseUrl || DEFAULT_BASE_URL;
  try {
    // 1) challenge khusus upload_file (target_path BEDA dari completion)
    const chRes = await postJson(cfg, '/api/v0/chat/create_pow_challenge', { target_path: '/api/v0/file/upload_file' }, {}, 45000);
    if (chRes.status !== 200) {
      const e = mapApiError(chRes.status, chRes.data);
      return { error: { status: e.status, msg: e.response } };
    }
    const chParsed = parseBiz(chRes);
    if (!chParsed || chParsed.error != null) {
      const e = mapApiError(502, chParsed?.raw || { code: chParsed?.error, msg: chParsed?.msg });
      return { error: { status: e.status, msg: `Challenge upload: ${e.response}` } };
    }
    const pow = buildPowHeader(chParsed.data?.challenge);
    // 2) multipart: content-type JANGAN di-set manual (fetch yg isi boundary)
    const headers = makeHeaders(cfg, { 'x-ds-pow-response': pow });
    delete headers['content-type'];
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: mime }), `image.${ext}`);
    const res = await fetch(`${base}/api/v0/file/upload_file`, {
      method: 'POST',
      headers,
      body: fd,
      // fetch global ga punya timeout default → kasih abort biar ga gantung
      signal: AbortSignal.timeout(Math.max(5000, Number(timeout) || 60000)),
    });
    const teks = await res.text();
    let json = null;
    try { json = JSON.parse(teks); } catch { json = null; }
    if (res.status !== 200 || json?.code !== 0) {
      const e = mapApiError(res.status || 502, json || teks);
      return { error: { status: e.status, msg: `Upload gambar ditolak: ${e.response}` } };
    }
    const id = json?.data?.biz_data?.id;
    if (!id) return { error: { status: 502, msg: 'Upload gambar ga dapet file id' } };
    return { id };
  } catch (err) {
    const mapped = mapTransport(err);
    return { error: mapped ? { status: mapped.status, msg: mapped.response } : { status: 502, msg: err?.message || 'Upload gambar gagal' } };
  }
};


/* --------------------------- SSE json-patch --------------------------- */

const splitPath = (p) => String(p || '').split('/').filter((s) => s !== '');

const resolveParent = (root, parts) => {
  let cur = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (cur == null) return null;
    if (key === '-' || key === '-1') cur = Array.isArray(cur) ? cur[cur.length - 1] : null;
    else cur = cur[key];
  }
  const last = parts[parts.length - 1];
  const index = last === '-' || last === '-1'
    ? (Array.isArray(cur) ? cur.length - 1 : null)
    : (/^\d+$/.test(last) ? Number(last) : last);
  return { parent: cur, key: index };
};

const applyPatch = (root, patch, baseParts = []) => {
  if (!patch || typeof patch !== 'object') return;
  const op = String(patch.o || 'SET').toUpperCase();
  if (op === 'BATCH') {
    const batchBase = baseParts.concat(splitPath(patch.p));
    for (const item of patch.v || []) applyPatch(root, item, batchBase);
    return;
  }
  const parts = baseParts.concat(splitPath(patch.p));
  if (!parts.length) {
    if (op === 'APPEND' && typeof root === 'string') return;
    return;
  }
  const target = resolveParent(root, parts);
  if (!target || target.parent == null) return;
  const { parent, key } = target;
  if (op === 'APPEND') {
    if (Array.isArray(parent[key])) {
      if (Array.isArray(patch.v)) parent[key].push(...patch.v);
      else parent[key].push(patch.v);
    } else if (typeof parent[key] === 'string') parent[key] += String(patch.v ?? '');
    else parent[key] = String(patch.v ?? '');
    return;
  }
  if (op === 'DELETE') {
    if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];
    return;
  }
  parent[key] = patch.v;
};

// potongan lanjutan datang sebagai {"v":"ah"} = APPEND ke response/fragments/-1/content
const appendToLastFragment = (root, chunk) => {
  const frags = root?.response?.fragments;
  if (!Array.isArray(frags) || !frags.length) return;
  const last = frags[frags.length - 1];
  if (!last) return;
  last.content = (last.content || '') + chunk;
};

// diekspor biar bisa dites offline (snapshot/patch/append) tanpa server asli
export const parseSse = (raw) => {
  const state = {};
  let title = '';
  let modelType = '';
  let messageId = null;
  let requestId = null;
  let status = '';

  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    let json;
    try {
      json = JSON.parse(payload);
    } catch {
      continue;
    }
    if (json && typeof json === 'object') {
      if (json.v && typeof json.v === 'object' && json.v.response) {
        Object.assign(state, json.v);
      } else if (json.p) {
        applyPatch(state, json);
      } else if (typeof json.v === 'string') {
        appendToLastFragment(state, json.v);
      }
      if (json.response_message_id != null) messageId = json.response_message_id;
      if (json.request_message_id != null) requestId = json.request_message_id;
      if (json.model_type) modelType = json.model_type;
      if (typeof json.content === 'string' && !json.p) title = json.content;
      if (json.click_behavior && !title) title = '';
    }
  }

  const response = state.response || {};
  status = response.status || status;
  const fragments = Array.isArray(response.fragments) ? response.fragments : [];
  let content = '';
  let reasoning = '';
  for (const frag of fragments) {
    if (!frag) continue;
    if (frag.type === 'THINK') reasoning += frag.content || '';
    else if (frag.type === 'RESPONSE') content += frag.content || '';
  }
  return {
    content,
    reasoning,
    status,
    title,
    modelType: modelType || response.conversation_mode || '',
    model: response.model || '',
    messageId: response.message_id ?? messageId,
    requestId,
    tokenUsage: response.accumulated_token_usage ?? 0,
    thinkingEnabled: !!response.thinking_enabled,
    searchEnabled: !!response.search_enabled,
  };
};

/* ------------------------------ endpoint ------------------------------ */

const MODEL_MAP = {
  'deepseek-chat': 'default',
  chat: 'default',
  default: 'default',
  'deepseek-reasoner': 'reasoner',
  reasoner: 'reasoner',
  thinking: 'reasoner',
};

const chat = async (prompt, opts = {}) => {
  try {
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Prompt kosong' }, { data: null }];
    }

    const cfg = loadCredentials(opts);
    if (!cfg.token) {
      return [{ creator: 'Azén', status: 401, response: 'Token DeepSeek kosong — isi opts.token / env DEEPSEEK_TOKEN / ~/.config/yawazen/deepseek.json' }, { data: null }];
    }

    const modelType = MODEL_MAP[String(opts.model || 'deepseek-chat').toLowerCase()] || 'default';
    const thinking = opts.thinking != null ? !!opts.thinking : modelType === 'reasoner';
    const search = !!opts.search;
    const timeout = opts.timeout || 120000;

    await sleep(rand(200, 600));

    // 1) challenge
    const chRes = await postJson(cfg, '/api/v0/chat/create_pow_challenge', { target_path: '/api/v0/chat/completion' }, {}, 45000);
    if (chRes.status !== 200) {
      const e = mapApiError(chRes.status, chRes.data);
      return [{ creator: 'Azén', status: e.status, response: `Challenge PoW ditolak: ${e.response}` }, { data: null }];
    }
    const chParsed = parseBiz(chRes);
    if (!chParsed || chParsed.error != null) {
      const code = chParsed?.error;
      const status = code === 40003 ? 401 : code === 40301 ? 403 : 502;
      return [{ creator: 'Azén', status, response: chParsed?.msg || 'Challenge invalid' }, { data: null }];
    }
    const challenge = chParsed.data?.challenge;
    if (!challenge?.challenge) {
      return [{ creator: 'Azén', status: 502, response: 'Challenge kosong' }, { data: null }];
    }

    // 2) pow
    let powHeader;
    try {
      powHeader = buildPowHeader(challenge);
    } catch (err) {
      return [{ creator: 'Azén', status: 500, response: err.message === 'POW_NO_SOLUTION' ? 'Gagal menyelesaikan PoW' : 'PoW error' }, { data: null }];
    }

    // 3) session
    let sessionId = opts.sessionId || null;
    let sessionTitle = '';
    if (!sessionId) {
      const sesRes = await postJson(cfg, '/api/v0/chat_session/create', {}, {}, 45000);
      if (sesRes.status !== 200) {
        const e = mapApiError(sesRes.status, sesRes.data);
        return [{ creator: 'Azén', status: e.status, response: `Buat sesi ditolak: ${e.response}` }, { data: null }];
      }
      const sesParsed = parseBiz(sesRes);
      if (!sesParsed || sesParsed.error != null) {
        return [{ creator: 'Azén', status: 502, response: sesParsed?.msg || 'Sesi invalid' }, { data: null }];
      }
      sessionId = sesParsed.data?.chat_session?.id || null;
      sessionTitle = sesParsed.data?.chat_session?.title || '';
      if (!sessionId) {
        return [{ creator: 'Azén', status: 502, response: 'Session id kosong' }, { data: null }];
      }
    }

    // 3b) gambar (vision): upload dulu → file id masuk ref_file_ids
    const daftarGambar = [
      ...(opts.image != null ? [opts.image] : []),
      ...(Array.isArray(opts.images) ? opts.images : [])
    ].filter((b) => b?.length);
    const refFileIds = [...(Array.isArray(opts.refFileIds) ? opts.refFileIds : [])];
    for (const gambar of daftarGambar) {
      const up = await uploadImage(cfg, gambar);
      if (up.error) {
        return [{ creator: 'Azén', status: up.error.status, response: `Upload gambar gagal: ${up.error.msg}` }, { data: null }];
      }
      refFileIds.push(up.id);
    }

    // 4) completion (SSE)
    const body = {
      chat_session_id: sessionId,
      parent_message_id: opts.parentMessageId ?? null,
      model_type: modelType,
      prompt,
      ref_file_ids: refFileIds,
      thinking_enabled: thinking,
      search_enabled: search,
      action: null,
      preempt: false,
    };
    const res = await postJson(cfg, '/api/v0/chat/completion', body, { 'x-ds-pow-response': powHeader }, timeout);
    const raw = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

    // sesi sekali pakai: hapus biar sidebar web nggak numpuk. Multi-turn (sessionId
    // dari pemanggil) dibiarkan. Gagal hapus tidak membatalkan jawaban.
    if (!opts.sessionId && sessionId) {
      postJson(cfg, '/api/v0/chat_session/delete', { chat_session_id: sessionId }, {}, 20000).catch(() => {});
    }

    if (res.status !== 200) {
      const e = mapApiError(res.status, res.data);
      return [{ creator: 'Azén', status: e.status, response: `Completion ditolak: ${e.response}` }, { data: null }];
    }

    // error API bisa balik 200 dengan body JSON (bukan SSE)
    if (raw.trim().startsWith('{')) {
      const parsed = parseBiz({ data: raw });
      if (!parsed || parsed.error != null) {
        const code = parsed?.error;
        const msg = parsed?.msg || 'Completion ditolak';
        const status = code === 40003 ? 401 : code === 40301 ? 403 : 502;
        return [{ creator: 'Azén', status, response: msg }, { data: null }];
      }
    }

    const parsed = parseSse(raw);
    if (!parsed.content && !parsed.reasoning) {
      return [{ creator: 'Azén', status: 502, response: 'Jawaban kosong (format SSE berubah?)' }, { data: parsed }];
    }

    return [
      { creator: 'Azén', status: 200, response: HTTP_STATUS[200] },
      {
        data: {
          content: parsed.content,
          reasoning: parsed.reasoning,
          model: parsed.model || modelType,
          modelType,
          sessionId,
          messageId: parsed.messageId,
          requestId: parsed.requestId,
          title: parsed.title || sessionTitle,
          status: parsed.status,
          thinkingEnabled: thinking,
          searchEnabled: search,
          tokenUsage: parsed.tokenUsage,
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    if (mapped) return [{ creator: 'Azén', ...mapped }, { data: null }];
    const status = err?.response?.status || 500;
    return [{ creator: 'Azén', status, response: HTTP_STATUS[status] || err?.message || 'Internal Error' }, { data: null }];
  }
};

export default chat;
export { chat };
