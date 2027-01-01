/**
 * Name: imagegen
 * Creator: Azén
 * Description: Helper bersama generate/ubah gambar — text2img & img2img.
 *              Provider utama: ezmaker.ai (api.ezmaker.ai, app /create/ &
 *              demo playground). Fallback: pollinations.ai supaya command
 *              tetap hidup kalau kredensial ezmaker belum diisi.
 *              Balikin BUFFER siap kirim, bukan cuma URL, biar command
 *              tinggal upload ke WA CDN.
 * Date: 2026-12-08
 * Tools/Library: Nodejs/fetch (global) + node:crypto (RSA/AES/md5 anti-bot)
 *
 * ── EZMAKER (endpoint hasil baca bundle resmi, 2026-12-08) ───────────────
 * Base   : https://api.ezmaker.ai/api/v1
 * Create : POST /aikit/create        (JSON)
 * Poll   : POST /aikit/check-status   (JSON, status 0=queue 1=run 2=sukses)
 * Upload : POST /aikit/upload-img-cdn (multipart `file` + `fn_name`)
 * fn     : text2img  = "demo-ez-text2image"   (input: prompt, aspect_ratio, style)
 *          img2img  = "demo-image-to-image"   (input: mode, source_images, prompt, aspect_ratio)
 * Header : fp, fp1, x-guide (anti-bot), brand-key, theme-version, X-code,
 *          nonce (khusus /aikit/create = fn_name), Authorization: Bearer <token>.
 *
 * BUKTI UJI 2026-12-08 (curl/fetch, tanpa browser):
 * - POST /aikit/create anonim (fp valid) → 403
 *   {"detail":"Feature updated. Please refresh the page to apply changes."}
 *   → akses generasi butuh login (Bearer) / token Cloudflare Turnstile `cf_token`.
 * - Isi `input.cf_token` sembarang → 400 "Oops! Verification didn’t go through."
 *   → server memang memverifikasi Turnstile (sitekey 0x4AAAAAAEut90OkT48pQ9ZJ).
 * - POST /aikit/upload-img-cdn anonim → 200 {"code":200,"data":{"url":
 *   "ai-demo/upload-res/2026-12-8/<hash>.png"}} — upload gambar sumber JALAN
 *   tanpa login, jadi img2img tidak perlu catbox lagi saat ezmaker aktif.
 * - Token login disimpan frontend di localStorage `auth.access_token`
 *   (bukan cookie; lihat konfigurasi yAuth: mode "storage"). Header yang
 *   dikirim: `Authorization: Bearer <nilai access_token>`.
 *   KREDENSIAL DIISI LANGSUNG DI FILE INI, di konstanta `EZMAKER_CREDS`
 *   (lihat bloknya di bawah): `token` (wajib), `cfToken` (opsional, Turnstile
 *   segar; sekali pakai + kedaluwarsa ~5 menit), `cookie` (opsional, mentah
 *   `a=b; c=d`). Bot ini tidak punya .env dan kredensial tidak ditaruh di
 *   config.json. Env EZMAKER_TOKEN dkk tetap dihormati kalau kebetulan di-set.
 *   Tanpa kredensial, provider otomatis pollinations.
 *
 * Anti-bot ezmaker: fp = 32 hex; fp1 = AES-128-CBC("pixnova:"+fp, key=iv=
 * 16 char acak); x-guide = RSA(PKCS1v1.5) dari 16 char acak itu, pakai
 * public key yang sama dengan bundle (yD). brand-key = md5("ezmaker.ai")
 * heksadesimal[8:24] = eb2720d2be87a1f0 (dihitung runtime, bukan hardcode;
 * nilai f44e009f615abe2e di config yAuth adalah brandKey auth, bukan API).
 *
 * ── POLLINATIONS (fallback, tanpa key/login) ─────────────────────────────
 * text2img : GET https://image.pollinations.ai/prompt/<prompt>?width=&height=&seed=&nologo=true
 * img2img  : URL di atas + `image=<URL publik>` (buffer sumber di-host dulu
 *            lewat uploadImage() → catbox.moe, anonim tanpa key).
 *
 * Catatan limit Pollinations: gratis tetap kena rate limit per IP (429 /
 * Retry-After, atau JSON {"error":{"code":"FREE_LIMIT"}}). Model gratis cuma
 * "sana"; jangan paksa model lain (mis. kontext → 403). Logo kecil selalu ada.
 */

import crypto from 'node:crypto'
import axios from 'axios'

const IMAGE_API = 'https://image.pollinations.ai/prompt'
const CATBOX_API = 'https://catbox.moe/user/api.php'

const EZMAKER_API = 'https://api.ezmaker.ai'
const EZMAKER_CDN = 'https://temp.ezmaker.ai'
const EZMAKER_FN_TEXT = 'demo-ez-text2image'
const EZMAKER_FN_IMAGE = 'demo-image-to-image'
const EZMAKER_CALL_TYPE = 3
const EZMAKER_BRAND_ID = 37
const EZMAKER_BRAND_NAME = 'ezmaker.ai'
const EZMAKER_APP_ID = 'pixnova'
const EZMAKER_THEME = '83EmcUoQTUv50LhNx0VrdcK8rcGexcP35FcZDcpgWsAXEyO4xqL5shCY6sFIWB2Q'
const EZMAKER_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCwlO+boC6cwRo3UfXVBadaYwcX
0zKS2fuVNY2qZ0dgwb1NJ+/Q9FeAosL4ONiosD71on3PVYqRUlL5045mvH2K9i8b
AFVMEip7E6RMK6tKAAif7xzZrXnP1GZ5Rijtqdgwh+YmzTo39cuBCsZqK9oEoeQ3
r/myG9S+9cR5huTuFQIDAQAB
-----END PUBLIC KEY-----`

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export const PROVIDER = 'ezmaker'
export const FALLBACK_PROVIDER = 'pollinations'
export const MIN_SIZE = 128
export const MAX_SIZE = 2048
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024
export const DEFAULT_TIMEOUT = 180000
export const EZMAKER_CDN_BASE = EZMAKER_CDN
export const EZMAKER_BRAND_KEY = md5hexHex(EZMAKER_BRAND_NAME).slice(8, 24)

/**
 * KREDENSIAL EZMAKER — ISI LANGSUNG DI FILE INI.
 * Bot ini tidak memakai .env, dan kredensial sengaja TIDAK ditaruh di config.json.
 *
 * token   : localStorage `auth.access_token` dari ezmaker.ai (login dulu → DevTools →
 *           Application → Local Storage). Otomatis dipasang jadi `Authorization: Bearer`.
 * cfToken : opsional. Token Cloudflare Turnstile yang SEGAR dari browser (sekali pakai,
 *           umur ~5 menit) — hanya dibutuhkan kalau server minta verifikasi ulang.
 * cookie  : opsional. Cookie mentah (`a=b; c=d`) kalau ternyata server membaca cookie.
 *
 * Selama `token` kosong, provider otomatis fallback ke pollinations.ai.
 */
export const EZMAKER_CREDS = {
    token: '',
    cfToken: '',
    cookie: ''
}

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Angka ukuran di-clamp ke rentang wajar (128..2048). */
export function safeSize(value, fallback) {
  const num = Number.parseInt(value, 10)
  if (!Number.isFinite(num)) return fallback
  return Math.min(Math.max(num, MIN_SIZE), MAX_SIZE)
}

export function isHttpUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim())
    return /^https?:$/.test(url.protocol)
  } catch {
    return false
  }
}

/** Tebak mime dari magic bytes (tanpa sharp, biar ringan). */
export function detectImageMime(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? [])
  if (!b.length) return ''
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1'))) return 'image/gif'
  return ''
}

/**
 * Susun URL Pollinations dari prompt + opsi. Murni (tanpa jaringan) supaya
 * gampang dites. Dipakai jalur fallback saja.
 * @param {string} prompt
 * @param {object} [opts] { width, height, seed, nologo, model, imageUrl }
 * @returns {string}
 */
export function buildImageUrl(prompt, opts = {}) {
  const width = safeSize(opts.width, 1024)
  const height = safeSize(opts.height, 1024)
  const seed = Number.isFinite(Number.parseInt(opts.seed, 10))
    ? Number.parseInt(opts.seed, 10)
    : Math.floor(Math.random() * 1000000)

  const params = new URLSearchParams({
    width: String(width),
    height: String(height),
    seed: String(seed),
    nologo: 'true',
  })
  if (typeof opts.model === 'string' && opts.model.trim()) params.set('model', opts.model.trim())
  if (opts.imageUrl) params.set('image', String(opts.imageUrl).trim())

  return `${IMAGE_API}/${encodeURIComponent(String(prompt).trim())}?${params.toString()}`
}

// ─── Provider selection ──────────────────────────────────────────────────
// ezmaker butuh login (Bearer token). Kredensial diisi di `EZMAKER_CREDS`
// (paling atas file ini). Selama kosong, pakai pollinations biar command
// tidak mati.

/**
 * Baca kredensial. Kalau `env` dioper (dipakai tes), sumbernya HANYA objek itu.
 * Kalau tidak: `EZMAKER_CREDS` di file ini, ditimpa process.env kalau kebetulan di-set.
 */
export function getEnv(env) {
  const dariFile = {
    EZMAKER_TOKEN: EZMAKER_CREDS.token,
    EZMAKER_CF_TOKEN: EZMAKER_CREDS.cfToken,
    EZMAKER_COOKIE: EZMAKER_CREDS.cookie
  }
  const source = env && typeof env === 'object' ? env : { ...dariFile, ...process.env }
  const token = String(source?.EZMAKER_TOKEN ?? '').trim()
  const cookie = String(source?.EZMAKER_COOKIE ?? '').trim()
  return {
    token,
    cookie,
    cfToken: String(source?.EZMAKER_CF_TOKEN ?? '').trim(),
    enabled: Boolean(token || cookie || String(source?.EZMAKER_CF_TOKEN ?? '').trim()),
  }
}

/** Provider aktif: 'ezmaker' kalau kredensial ada, 'pollinations' kalau kosong. */
export function getProvider(env) {
  return getEnv(env).enabled ? PROVIDER : FALLBACK_PROVIDER
}

// ─── Ezmaker: header anti-bot (fp/fp1/x-guide) ───────────────────────────

function md5hexHex(text) {
  return crypto.createHash('md5').update(String(text), 'utf8').digest('hex')
}

const RANDOM_ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

function randomAlnum(length) {
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) out += RANDOM_ALNUM[bytes[i] % RANDOM_ALNUM.length]
  return out
}

function aes128CbcBase64(plain, secret) {
  const key = Buffer.from(String(secret), 'utf8')
  const cipher = crypto.createCipheriv('aes-128-cbc', key, key)
  return Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]).toString('base64')
}

function rsaEncryptBase64(plain) {
  return crypto
    .publicEncrypt({ key: EZMAKER_PUBLIC_KEY, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(String(plain), 'utf8'))
    .toString('base64')
}

/** Header request biasa (create/check-status): fp, fp1, x-guide. */
export function buildEzmakerFpHeaders(extra = {}) {
  const secret = randomAlnum(16)
  const fp = crypto.randomBytes(16).toString('hex')
  return {
    fp,
    fp1: aes128CbcBase64(`${EZMAKER_APP_ID}:${fp}`, secret),
    'x-guide': rsaEncryptBase64(secret),
    'brand-key': EZMAKER_BRAND_KEY,
    'theme-version': EZMAKER_THEME,
    'X-code': String(Date.now()),
    'User-Agent': UA,
    Origin: 'https://ezmaker.ai',
    Referer: 'https://ezmaker.ai/',
    ...extra,
  }
}

/** Header upload: x-guide + x-sign (tanpa fp), persis interceptor frontend. */
export function buildEzmakerUploadHeaders(extra = {}) {
  const secret = randomAlnum(16)
  const xGuide = rsaEncryptBase64(secret)
  const nonce = crypto.randomUUID()
  return {
    'x-guide': xGuide,
    'x-sign': aes128CbcBase64(`${EZMAKER_APP_ID}:${nonce}:${xGuide}`, secret),
    'brand-key': EZMAKER_BRAND_KEY,
    'theme-version': EZMAKER_THEME,
    'X-code': String(Date.now()),
    'User-Agent': UA,
    Origin: 'https://ezmaker.ai',
    Referer: 'https://ezmaker.ai/',
    ...extra,
  }
}

// ─── Ezmaker: transport + pesan error ────────────────────────────────────

const mapTransport = (err, label = 'Pollinations') => {
  const code = String(err?.code || err?.name || '')
  if (['AbortError', 'TimeoutError', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(code)) {
    return { status: 504, response: `Timeout menunggu gambar dari ${label}` }
  }
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH'].includes(code)) {
    return { status: 502, response: `Koneksi ke ${label} gagal (${code})` }
  }
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: `DNS ${label} tidak ketemu` }
  return null
}

const bacaBodyTeks = async (res) => {
  try {
    if (typeof res?.text !== 'function') return ''
    return String(await res.text())
  } catch {
    return ''
  }
}

const EZMAKER_HINT =
  'Isi `EZMAKER_CREDS.token` di lib/scraper/imagegen.js dengan nilai localStorage `auth.access_token` ' +
  'dari ezmaker.ai (login dulu), Bearer otomatis dipasang. Kalau server masih minta verifikasi, ' +
  'isi `EZMAKER_CREDS.cfToken` (token Cloudflare Turnstile segar dari browser).'

/** Ambil pesan server ezmaker dari JSON/teks + terjemahkan ke bahasa manusia. */
export function ezmakerErrorMessage(status, json, teks = '') {
  const detail = json?.detail
  let kode
  let pesan
  if (detail && typeof detail === 'object') {
    kode = Number(detail.code)
    pesan = detail.message || detail.msg
  } else if (typeof detail === 'string') {
    pesan = detail
  }
  if (!pesan && json && typeof json === 'object') pesan = json.message || json.msg || ''
  if (kode === undefined && json && typeof json === 'object' && Number(json.code)) kode = Number(json.code)
  if (!pesan && teks) pesan = teks

  if (status === 401 || /authentication required|token expired|invalid token/i.test(String(pesan))) {
    return { status: 401, response: `ezmaker: login ditolak/token kedaluwarsa — ${EZMAKER_HINT}` }
  }
  if (kode === 635 || kode === 636 || /miss fp params|error fp params/i.test(String(pesan))) {
    return { status: 400, response: 'ezmaker: header anti-bot (fp) ditolak, coba lagi' }
  }
  if (/verification didn.t go through|security verification/i.test(String(pesan))) {
    return {
      status: 400,
      response: 'ezmaker: verifikasi Cloudflare Turnstile gagal/kedaluwarsa — ambil `cf_token` baru dari browser, lalu isi env EZMAKER_CF_TOKEN.',
    }
  }
  if (status === 403) {
    return {
      status: 403,
      response:
        'ezmaker menolak request anonim/verifikasi (403). Generasi butuh login Bearer dan/atau token Turnstile. ' +
        EZMAKER_HINT,
    }
  }
  if (kode === 637) {
    return {
      status: 429,
      response: 'ezmaker: kuota demo habis — login (EZMAKER_TOKEN) atau tunggu reset.',
    }
  }
  if (kode === 638) {
    return { status: 402, response: 'ezmaker: kredit tidak cukup untuk model/ukuran ini.' }
  }
  if (kode === 400 && /invalid fn_name/i.test(String(pesan))) {
    return {
      status: 400,
      response: 'ezmaker: fn_name ditolak (endpoint/provider berubah) — cek ulang lib/scraper/imagegen.js.',
    }
  }
  if (status === 429) {
    return { status: 429, response: 'ezmaker: terlalu banyak request (rate limit), coba lagi beberapa saat.' }
  }
  const bersih = String(pesan || '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200)
  return {
    status: status === 200 ? 502 : status || 502,
    response: `ezmaker HTTP ${status || '?'} (${HTTP_STATUS[status] || 'gagal'})${bersih ? `: ${bersih}` : ''}`,
  }
}

const parseJson = (teks) => {
  try {
    return JSON.parse(teks)
  } catch {
    return null
  }
}

/** POST JSON ke api.ezmaker.ai → { status, json, teks }. */
async function ezmakerPostJson(path, body, opts = {}) {
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    return { status: 500, teks: '', json: null, transport: { status: 500, response: 'fetch tidak tersedia di runtime ini' } }
  }
  const env = getEnv(opts.env)
  const token = opts.token ?? env.token
  const cookie = opts.cookie ?? env.cookie
  const headers = buildEzmakerFpHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    ...(token ? { Authorization: /^Bearer\s/i.test(token) ? token : `Bearer ${token}` } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  })
  if (path === '/api/v1/aikit/create') {
    const fn = typeof body?.fn_name === 'string' ? body.fn_name : ''
    if (fn) headers.nonce = fn
  }

  let res
  try {
    res = await fetchImpl(`${EZMAKER_API}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(Math.max(5000, Number(opts.timeout) || 60000)),
    })
  } catch (err) {
    const mapped = mapTransport(err, 'ezmaker')
    return { status: mapped?.status || 502, teks: '', json: null, transport: mapped || { status: 502, response: `Gagal hubungi ezmaker: ${err?.message || 'network error'}` } }
  }

  const teks = await bacaBodyTeks(res)
  const json = parseJson(teks)
  return { status: Number(res?.status) || 0, teks, json }
}

/** Susun rasio aspek yang dikenal ezmaker dari width/height. */
export function ezmakerAspectRatio(width, height) {
  const w = Number.parseInt(width, 10)
  const h = Number.parseInt(height, 10)
  if (!w || !h) return '1:1'
  const target = w / h
  const pilihan = ['1:1', '3:4', '4:3', '16:9', '9:16', '3:2', '2:3']
  let terbaik = '1:1'
  let selisih = Infinity
  for (const rasio of pilihan) {
    const [a, b] = rasio.split(':').map(Number)
    const beda = Math.abs(Math.log(target / (a / b)))
    if (beda < selisih) {
      selisih = beda
      terbaik = rasio
    }
  }
  return terbaik
}

/** Resolve URL hasil/relative dari CDN ezmaker jadi URL absolut. */
export function resolveEzmakerUrl(value) {
  const url = String(value ?? '').trim()
  if (!url) return ''
  if (isHttpUrl(url)) return url
  return `${EZMAKER_CDN}/${url.replace(/^\/+/, '')}`
}

// ─── Ezmaker: create → poll → download ───────────────────────────────────

async function ezmakerCreate(fnName, input, opts = {}) {
  const env = getEnv(opts.env)
  const body = {
    fn_name: fnName,
    call_type: EZMAKER_CALL_TYPE,
    request_from: EZMAKER_BRAND_ID,
    origin_from: EZMAKER_BRAND_KEY,
    input: { ...input, request_from: EZMAKER_BRAND_ID },
  }
  const cfToken = opts.cfToken ?? env.cfToken
  if (cfToken) body.input.cf_token = String(cfToken)

  const hasil = await ezmakerPostJson('/api/v1/aikit/create', body, opts)
  if (hasil.transport) throw Object.assign(new Error(hasil.transport.response), { status: hasil.transport.status })
  const kode = Number(hasil.json?.code)
  const taskId = hasil.json?.data?.task_id
  if (hasil.status !== 200 || kode !== 200 || !taskId) {
    const mapped = ezmakerErrorMessage(hasil.status, hasil.json, hasil.teks)
    throw Object.assign(new Error(mapped.response), { status: mapped.status })
  }
  const data = hasil.json.data ?? {}
  return {
    taskId,
    consumeType: Number(data.consume_type ?? data.points_type ?? data.point_type ?? 0) || 0,
    queueLen: Number(data.queue_len) || 0,
    fnName,
  }
}

async function ezmakerPoll(task, opts = {}) {
  const intervalMentah = opts.pollMs ?? opts.env?.EZMAKER_POLL_MS ?? process.env.EZMAKER_POLL_MS
  const interval = Math.max(0, Number.isFinite(Number(intervalMentah)) && Number(intervalMentah) >= 0 ? Number(intervalMentah) : 3000)
  const batas = Math.max(1000, Number(opts.pollTimeout) || Number(opts.timeout) || DEFAULT_TIMEOUT)
  const mulai = Date.now()
  let percobaan = 0

  while (Date.now() - mulai < batas) {
    if (interval) await sleep(interval)
    percobaan++
    const hasil = await ezmakerPostJson(
      '/api/v1/aikit/check-status',
      { task_id: task.taskId, fn_name: task.fnName, call_type: EZMAKER_CALL_TYPE, consume_type: task.consumeType },
      opts
    )
    if (hasil.transport) throw Object.assign(new Error(hasil.transport.response), { status: hasil.transport.status })
    if (hasil.status !== 200 || Number(hasil.json?.code) !== 200 || !hasil.json?.data) {
      const mapped = ezmakerErrorMessage(hasil.status, hasil.json, hasil.teks)
      throw Object.assign(new Error(mapped.response), { status: mapped.status })
    }
    const data = hasil.json.data
    const status = Number(data.status)
    if (status === 2) {
      const mentah = Array.isArray(data.result_image) ? data.result_image[0] : data.result_image
      const url = resolveEzmakerUrl(mentah)
      if (!url) throw Object.assign(new Error('ezmaker: task selesai tanpa URL hasil'), { status: 502 })
      return url
    }
    if (status !== 0 && status !== 1) {
      const alasan = data.error || data.msg || 'generasi gagal'
      throw Object.assign(new Error(`ezmaker: ${alasan} (status ${status}, percobaan ${percobaan})`), { status: 502 })
    }
  }
  throw Object.assign(new Error('ezmaker: timeout menunggu hasil generasi'), { status: 504 })
}

/**
 * Inti text2img/img2img ezmaker: submit task, polling, download hasil.
 * @returns {Promise<{buffer:Buffer,mimetype:string,url:string,taskId:string}>}
 */
export async function ezmakerGenerate(fnName, input, opts = {}) {
  const task = await ezmakerCreate(fnName, input, opts)
  const resultUrl = await ezmakerPoll(task, opts)
  const gambar = await requestImage(resultUrl, { ...opts, providerLabel: 'ezmaker' })
  if (gambar.error) throw Object.assign(new Error(gambar.error.response), { status: gambar.error.status })
  return { buffer: gambar.buffer, mimetype: gambar.mimetype, url: resultUrl, taskId: task.taskId, fnName }
}

/**
 * Upload buffer gambar sumber ke CDN ezmaker (anonim, tanpa key) → URL publik.
 * @param {Buffer} buffer
 * @param {object} [opts] { fetchImpl, timeout, fnName }
 * @returns {Promise<string>} URL absolut di temp.ezmaker.ai
 */
export async function uploadImageEzmaker(buffer, opts = {}) {
  if (!buffer?.length) throw new Error('buffer gambar kosong')
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error(`gambar ${(buffer.length / 1024 / 1024).toFixed(1)}MB kegedean buat di-host`)
  }
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('fetch tidak tersedia di runtime ini')

  const mime = detectImageMime(buffer) || 'image/jpeg'
  const ext = EXT_BY_MIME[mime] || 'jpg'
  const fd = new FormData()
  fd.append('file', new Blob([buffer], { type: mime }), `gambar.${ext}`)
  fd.append('fn_name', String(opts.fnName || EZMAKER_FN_IMAGE))
  fd.append('request_from', String(EZMAKER_BRAND_ID))
  fd.append('origin_from', EZMAKER_BRAND_KEY)

  let res
  try {
    res = await fetchImpl(`${EZMAKER_API}/api/v1/aikit/upload-img-cdn`, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(Math.max(5000, Number(opts.timeout) || 60000)),
      headers: buildEzmakerUploadHeaders(),
    })
  } catch (err) {
    const mapped = mapTransport(err, 'ezmaker')
    throw new Error(`Upload gambar ke ezmaker gagal: ${mapped?.response || err?.message || 'network error'}`)
  }

  const teks = await bacaBodyTeks(res)
  const json = parseJson(teks)
  const url = json?.data?.url || json?.data?.path
  if (Number(res?.status) !== 200 || Number(json?.code) !== 200 || !url) {
    const mapped = ezmakerErrorMessage(Number(res?.status) || 502, json, teks)
    throw new Error(`Upload gambar ke ezmaker ditolak: ${mapped.response}`)
  }
  return resolveEzmakerUrl(url)
}

// ─── Pollinations (fallback) ─────────────────────────────────────────────

/** Baca satu respons gambar → Buffer + mimetype. */
async function requestImage(url, opts = {}) {
  const label = opts.providerLabel || 'Pollinations'
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') return { error: { status: 500, response: 'fetch tidak tersedia di runtime ini' } }

  const timeout = Math.max(5000, Number(opts.timeout) || DEFAULT_TIMEOUT)
  const signal = AbortSignal.timeout(timeout)

  // jeda acak kecil biar sopan (bisa dimatikan di tes)
  if (opts.jeda !== false) await sleep(300 + Math.random() * 700)

  let res
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      signal,
      headers: { 'User-Agent': opts.ua || UA, Accept: 'image/*,*/*;q=0.8' },
    })
  } catch (err) {
    const mapped = mapTransport(err, label)
    return {
      error: mapped || { status: 502, response: `Gagal minta gambar: ${err?.message || 'network error'}` },
    }
  }

  const contentType = String(res?.headers?.get?.('content-type') || '').toLowerCase()
  const status = Number(res?.status) || 0

  if (status !== 200 || !contentType.startsWith('image/')) {
    // Pollinations bisa balas 402/429 dengan BODY GAMBAR (bukan JSON) — jangan
    // dibaca sebagai teks mentah, nanti pesan errornya jadi byte JPEG.
    if (contentType.startsWith('image/')) {
      return {
        error: {
          status,
          response: `${label} HTTP ${status} (${HTTP_STATUS[status] || 'gagal'}) — kuota/limit IP anonim habis, coba lagi beberapa saat`,
        },
      }
    }
    const teks = await bacaBodyTeks(res)
    let pesan = HTTP_STATUS[status] || `HTTP ${status || '?'}`
    let hasilStatus = status === 200 ? 502 : status
    try {
      const parsed = JSON.parse(teks)
      const detail = parsed?.error?.message || parsed?.error || parsed?.message || parsed?.msg
      if (detail) pesan = typeof detail === 'string' ? detail : JSON.stringify(detail)
      if (parsed?.error?.code === 'FREE_LIMIT' || status === 429) {
        hasilStatus = 429
        pesan = 'Kuota gratis Pollinations habis (rate limit) — coba lagi beberapa saat'
      }
    } catch {
      const bersih = teks.replace(/[\u0000-\u001f]+/g, ' ').trim()
      if (bersih) pesan = bersih.slice(0, 200)
    }
    if (status === 402) pesan = 'Pollinations minta pembayaran (402) — kuota anonim/limit IP habis, coba lagi nanti'
    return { error: { status: hasilStatus, response: pesan } }
  }

  const panjangHeader = Number(res?.headers?.get?.('content-length') || 0)
  if (panjangHeader > MAX_IMAGE_BYTES) {
    return { error: { status: 413, response: `Gambar kegedean (${(panjangHeader / 1024 / 1024).toFixed(1)}MB)` } }
  }

  let buffer
  try {
    buffer = Buffer.from(await res.arrayBuffer())
  } catch (err) {
    return { error: { status: 502, response: `Gagal baca body gambar: ${err?.message || 'rusak'}` } }
  }
  if (!buffer.length) return { error: { status: 502, response: 'Buffer gambar kosong' } }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { error: { status: 413, response: `Gambar kegedean (${(buffer.length / 1024 / 1024).toFixed(1)}MB)` } }
  }

  const mimetype = contentType.split(';')[0].trim() || detectImageMime(buffer) || 'image/jpeg'
  return { buffer, mimetype }
}

/** Inti text2img/img2img Pollinations: fetch byte gambar jadi { buffer, mimetype }. */
async function generatePollinations(prompt, opts = {}) {
  const url = buildImageUrl(prompt, opts)
  const hasil = await requestImage(url, opts)
  if (hasil.error) return [{ creator: 'Azén', ...hasil.error }, { data: null }]
  return [
    { creator: 'Azén', status: 200, response: HTTP_STATUS[200] },
    {
      data: {
        buffer: hasil.buffer,
        mimetype: hasil.mimetype,
        url,
        prompt: String(prompt).trim(),
        width: safeSize(opts.width, 1024),
        height: safeSize(opts.height, 1024),
        provider: FALLBACK_PROVIDER,
      },
    },
  ]
}

/**
 * Host buffer gambar ke URL publik (catbox.moe anonim, tanpa key) — syarat
 * img2img Pollinations yang cuma nerima URL publik. Balikin URL string.
 * @param {Buffer} buffer
 * @param {object} [opts] { fetchImpl, timeout }
 * @returns {Promise<string>}
 */
export async function uploadImage(buffer, opts = {}) {
  if (!buffer?.length) throw new Error('buffer gambar kosong')
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error(`gambar ${(buffer.length / 1024 / 1024).toFixed(1)}MB kegedean buat di-host`)
  }
  const fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('fetch tidak tersedia di runtime ini')

  const mime = detectImageMime(buffer) || 'image/jpeg'
  const ext = EXT_BY_MIME[mime] || 'jpg'
  const fd = new FormData()
  fd.append('reqtype', 'fileupload')
  fd.append('fileToUpload', new Blob([buffer], { type: mime }), `gambar.${ext}`)

  const timeout = Math.max(5000, Number(opts.timeout) || 60000)
  let res
  try {
    res = await fetchImpl(CATBOX_API, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(timeout),
      headers: { 'User-Agent': opts.ua || UA },
    })
  } catch (err) {
    const mapped = mapTransport(err)
    throw new Error(`Upload gambar sumber gagal: ${mapped?.response || err?.message || 'network error'}`)
  }

  const teks = (await bacaBodyTeks(res)).trim()
  if (Number(res?.status) !== 200 || !isHttpUrl(teks)) {
    throw new Error(`Upload gambar sumber ditolak (HTTP ${res?.status ?? '?'}): ${teks.slice(0, 160) || 'balasan kosong'}`)
  }
  return teks
}

// ─── Publik: textToImage / imageToImage ──────────────────────────────────

/**
 * Text → gambar.
 * @param {string} prompt
 * @param {object} [opts] { width, height, seed, model, timeout, fetchImpl, jeda,
 *                          env, token, cookie, cfToken, pollMs, pollTimeout, provider }
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function textToImage(prompt, opts = {}) {
    // API BARU (owner 2026-12-16): api-cloud.my.id/ai/myimg
    // (bisa dimatikan buat tes: env API_BARU_MATI=1)
    try {
        if (process.env.API_BARU_MATI) throw new Error('API baru dimatikan (env)')
        const h = await myimg({ prompt });
        return h.buffer;
    } catch (err) {
        // jatuh ke provider lama
    }
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return [{ creator: 'Azén', status: 400, response: 'Prompt kosong' }, { data: null }]
  }
  const provider = opts.provider || getProvider(opts.env)
  if (provider !== PROVIDER) return generatePollinations(prompt, opts)

  const width = safeSize(opts.width, 1024)
  const height = safeSize(opts.height, 1024)
  const rasio = opts.aspectRatio || ezmakerAspectRatio(width, height)
  try {
    const hasil = await ezmakerGenerate(
      EZMAKER_FN_TEXT,
      {
        prompt: String(prompt).trim(),
        aspect_ratio: rasio,
        style: opts.style || 'none',
      },
      opts
    )
    return [
      { creator: 'Azén', status: 200, response: HTTP_STATUS[200] },
      {
        data: {
          buffer: hasil.buffer,
          mimetype: hasil.mimetype,
          url: hasil.url,
          prompt: String(prompt).trim(),
          width,
          height,
          aspectRatio: rasio,
          provider: PROVIDER,
          taskId: hasil.taskId,
        },
      },
    ]
  } catch (err) {
    return [{ creator: 'Azén', status: Number(err?.status) || 502, response: String(err?.message || 'ezmaker gagal') }, { data: null }]
  }
}

/**
 * Gambar + prompt → gambar baru (image-to-image).
 * @param {string} prompt
 * @param {string} imageUrl URL publik gambar sumber (http/https)
 * @param {object} [opts] { width, height, timeout, fetchImpl, jeda, env, token,
 *                          cookie, cfToken, pollMs, pollTimeout, provider, mode }
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function imageToImage(prompt, imageUrl, opts = {}) {
    // API BARU: myimg action=edit (img2img)
    try {
        if (process.env.API_BARU_MATI) throw new Error('API baru dimatikan (env)')
        const h = await myimg({ prompt, action: 'edit', image: imageUrl });
        return h.buffer;
    } catch (err) {
        // jatuh ke provider lama
    }
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return [{ creator: 'Azén', status: 400, response: 'Prompt kosong' }, { data: null }]
  }
  if (!isHttpUrl(imageUrl)) {
    return [{ creator: 'Azén', status: 400, response: 'URL gambar sumber tidak valid (harus http/https publik)' }, { data: null }]
  }
  const provider = opts.provider || getProvider(opts.env)
  if (provider !== PROVIDER) return generatePollinations(prompt, { ...opts, imageUrl })

  const width = safeSize(opts.width, 1024)
  const height = safeSize(opts.height, 1024)
  const rasio = opts.aspectRatio || ezmakerAspectRatio(width, height)
  try {
    const hasil = await ezmakerGenerate(
      EZMAKER_FN_IMAGE,
      {
        mode: opts.mode || 'Single Edit',
        prompt: String(prompt).trim(),
        aspect_ratio: rasio,
        source_images: [String(imageUrl).trim()],
      },
      opts
    )
    return [
      { creator: 'Azén', status: 200, response: HTTP_STATUS[200] },
      {
        data: {
          buffer: hasil.buffer,
          mimetype: hasil.mimetype,
          url: hasil.url,
          prompt: String(prompt).trim(),
          width,
          height,
          aspectRatio: rasio,
          provider: PROVIDER,
          taskId: hasil.taskId,
        },
      },
    ]
  } catch (err) {
    return [{ creator: 'Azén', status: Number(err?.status) || 502, response: String(err?.message || 'ezmaker gagal') }, { data: null }]
  }
}

export default { textToImage, imageToImage, uploadImage, uploadImageEzmaker }

/**
 * API BARU (owner 2026-12-16): `https://api-cloud.my.id/ai/myimg`
 *   • default (tanpa action) = **text-to-image**
 *   • `action=generate`  = text2img · `action=edit` = img2img
 *   • balikin JSON `{ result: { mode, prompt, width, height, url } }` → ambil url-nya
 *     terus diunduh jadi Buffer (biar sama kayak provider lama).
 */
export async function myimg({ prompt, style = '', action = '', image = '' } = {}) {
    const params = { prompt: String(prompt ?? '').trim() };
    if (style) params.style = style;
    if (action) params.action = action;
    if (image) params.image = image;

    const r = await axios.get('https://api-cloud.my.id/ai/myimg', {
        params, timeout: 120000, validateStatus: () => true
    });
    if (r.status !== 200 || !r.data?.status) {
        throw new Error(String(r.data?.error ?? `myimg balas HTTP ${r.status}`).slice(0, 140));
    }
    const url = r.data?.result?.url;
    if (!url) throw new Error('myimg nggak ngasih url gambar');

    const img = await axios.get(url, { responseType: 'arraybuffer', timeout: 90000 });
    const buf = Buffer.from(img.data);
    if (!buf.length) throw new Error('gambar dari myimg kosong');
    return { buffer: buf, url, mode: r.data?.result?.mode ?? '' };
}
