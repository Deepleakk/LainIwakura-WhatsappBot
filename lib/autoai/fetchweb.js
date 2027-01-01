/**
 * fetchweb.js — FETCH WEB buat autoai (tool `<fetchweb>`), TANPA dependency.
 *
 * Pakai `fetch` BAWAAN Node (global fetch, Node 18+) — bukan axios/undici
 * manual, jadi ga nambah paket.
 *
 * Fokus: STABIL di semua web. Yang ditangani:
 *   • UA + header browser-like (banyak situs nolak UA node)
 *   • timeout per-attempt (AbortSignal.timeout) + budget total
 *   • retry otomatis (network error / 408 / 425 / 429 / 5xx) + hormati Retry-After
 *   • redirect manual, dibatasi (biar ga redirect-loop), `finalUrl` dilaporin
 *   • batas ukuran body (default 2 MB) — dibaca streaming, berhenti di batas
 *   • charset: dari header `content-type` → `<meta charset>` → UTF-8/BOM
 *     (termasuk windows-1252/latin1 yg masih banyak dipakai situs lama)
 *   • HTML → teks bersih (buang script/style/komentar, decode entity, rapihin
 *     baris) + ambil title/description/canonical + daftar link (opsional)
 *   • JSON/teks biasa/PDF/gambar: dilaporin sesuai tipe (binary ga di-decode)
 *   • blokir URL non-http(s) + SSRF guard (localhost/IP private) by default
 *
 * Hasil SELALU object (ga throw), biar gampang dipakai loop agent:
 *   { ok, url, finalUrl, status, contentType, charset, title, description,
 *     text, links?, bytes, truncated, attempts, redirects, tookMs }
 *   gagal → { ok: false, error, code, url, attempts, tookMs }
 *
 * Contoh:
 *   const r = await fetchWeb('https://example.com')
 *   if (r.ok) console.log(r.title, r.text.slice(0, 500))
 */

// ── default ────────────────────────────────────────────────────────────────
const UA_DEFAULT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

export const DEFAULTS = {
    timeoutMs: 15000,      // per attempt
    totalBudgetMs: 40000,  // total semua attempt + redirect
    maxBytes: 2 * 1024 * 1024,
    maxRedirects: 5,
    retries: 2,            // total attempt = retries + 1
    retryDelayMs: 600,
    maxTextChars: 60000,   // teks yg dikembalikan (sisanya dipotong)
    allowPrivate: false,   // SSRF guard: localhost / IP private ditolak
    extractLinks: true,    // daftar link di HTML (buat navigasi agent)
    maxLinks: 40,
    headers: {}
}

// ── util kecil ─────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const kode = (err) => String(err?.code ?? err?.name ?? '')

/** URL valid & http(s) saja */
export function validasiUrl(input) {
    let u
    try {
        u = new URL(String(input ?? '').trim())
    } catch {
        return { ok: false, error: 'URL ga valid', code: 'EURL' }
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { ok: false, error: `protokol ${u.protocol} ga didukung (cuma http/https)`, code: 'EPROTO' }
    }
    return { ok: true, url: u }
}

/** IP private / localhost / hostname internal → diblokir (SSRF guard) */
export function hostTerlarang(hostname) {
    const h = String(hostname ?? '').toLowerCase().replace(/^\[|\]$/g, '')
    if (!h) return true
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true
    if (h === '0.0.0.0' || h === '::' || h === '::1') return true
    // IPv4 private / loopback / link-local / CGNAT
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
    if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])]
        if (a === 10 || a === 127 || a === 0) return true
        if (a === 169 && b === 254) return true
        if (a === 172 && b >= 16 && b <= 31) return true
        if (a === 192 && b === 168) return true
        if (a === 100 && b >= 64 && b <= 127) return true
        return false
    }
    // IPv6 loopback/link-local/ULA
    if (h.startsWith('fe80') || h.startsWith('fc') || h.startsWith('fd')) return true
    return false
}

// ── charset ────────────────────────────────────────────────────────────────
/** charset dari header content-type */
export function charsetDariHeader(contentType = '') {
    const m = String(contentType).match(/charset\s*=\s*"?([\w.:-]+)"?/i)
    return m ? m[1].toLowerCase() : ''
}

/** charset dari <meta charset> / <meta http-equiv> di 4 KB pertama */
export function charsetDariHtml(buf) {
    try {
        const head = Buffer.from(buf.subarray(0, 4096)).toString('latin1')
        const a = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i)
        if (a) return a[1].toLowerCase()
        const b = head.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([\w.:-]+)/i)
        if (b) return b[1].toLowerCase()
    } catch { /* ignore */ }
    return ''
}

const ALIAS_CHARSET = {
    'utf8': 'utf-8',
    'utf-8': 'utf-8',
    'latin1': 'windows-1252',   // di web "latin1" praktis selalu windows-1252
    'iso-8859-1': 'windows-1252',
    'ascii': 'utf-8',
    'us-ascii': 'utf-8'
}

/**
 * Decode buffer → string pakai charset (fallback berlapis).
 * @returns {{ text: string, charset: string }}
 */
export function decodeBody(buf, contentType = '') {
    const asli = charsetDariHeader(contentType) || charsetDariHtml(buf) || 'utf-8'
    const coba = [ALIAS_CHARSET[asli] ?? asli, 'utf-8', 'windows-1252']
    for (const cs of [...new Set(coba)]) {
        try {
            const text = new TextDecoder(cs, { fatal: false }).decode(buf)
            // BOM UTF-8 kebaca sebagai karakter → buang
            return { text: text.replace(/^\uFEFF/, ''), charset: cs }
        } catch { /* charset ga dikenal → coba berikutnya */ }
    }
    return { text: Buffer.from(buf).toString('utf8'), charset: 'utf-8' }
}

// ── HTML → teks ────────────────────────────────────────────────────────────
const ENTITY = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–',
    lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
    deg: '°', euro: '€', pound: '£', yen: '¥', times: '×', divide: '÷',
    laquo: '«', raquo: '»', para: '¶', sect: '§', plusmn: '±', frac12: '½'
}

/** decode entity HTML (&amp; &#39; &#x27; dll) */
export function decodeEntities(str = '') {
    return String(str)
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
            const n = parseInt(h, 16)
            return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
        })
        .replace(/&#(\d+);/g, (_, d) => {
            const n = parseInt(d, 10)
            return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
        })
        .replace(/&([a-z][a-z0-9]{1,10});/gi, (m, nama) => ENTITY[nama.toLowerCase()] ?? m)
}

const RE_BLOCK = /<\/?(?:p|div|br|hr|li|ul|ol|dl|dt|dd|h[1-6]|tr|td|th|table|thead|tbody|section|article|header|footer|nav|aside|main|figure|figcaption|blockquote|pre|form|fieldset|address|details|summary)[^>]*>/gi

/** HTML → teks bersih (buang script/style, decode entity, rapihin baris) */
export function htmlToText(html = '') {
    let s = String(html)
    // buang komentar + elemen non-konten
    s = s.replace(/<!--[\s\S]*?-->/g, ' ')
    s = s.replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    s = s.replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed)\b[^>]*\/?>/gi, ' ')
    // tag block → newline, tag inline → spasi
    s = s.replace(RE_BLOCK, '\n')
    s = s.replace(/<[^>]+>/g, ' ')
    // entity + whitespace
    s = decodeEntities(s)
    s = s.replace(/\r\n?/g, '\n')
    s = s.replace(/[ \t\f\v\u00a0]+/g, ' ')
    s = s.replace(/ *\n */g, '\n')
    s = s.replace(/\n{3,}/g, '\n\n')
    return s.trim()
}

/** ambil title / description / canonical dari HTML mentah */
export function metaHtml(html = '') {
    const s = String(html)
    const ambil = (re) => {
        const m = s.match(re)
        return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : ''
    }
    const title =
        ambil(/<meta[^>]+property\s*=\s*["']og:title["'][^>]+content\s*=\s*["']([^"']*)["']/i) ||
        ambil(/<meta[^>]+content\s*=\s*["']([^"']*)["'][^>]+property\s*=\s*["']og:title["']/i) ||
        ambil(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const description =
        ambil(/<meta[^>]+name\s*=\s*["']description["'][^>]+content\s*=\s*["']([^"']*)["']/i) ||
        ambil(/<meta[^>]+content\s*=\s*["']([^"']*)["'][^>]+name\s*=\s*["']description["']/i) ||
        ambil(/<meta[^>]+property\s*=\s*["']og:description["'][^>]+content\s*=\s*["']([^"']*)["']/i) ||
        ambil(/<meta[^>]+content\s*=\s*["']([^"']*)["'][^>]+property\s*=\s*["']og:description["']/i)
    const canonical = ambil(/<link[^>]+rel\s*=\s*["']canonical["'][^>]+href\s*=\s*["']([^"']*)["']/i)
    return { title: title.slice(0, 300), description: description.slice(0, 600), canonical }
}

/** daftar link absolut dari HTML (buat agent navigasi) */
export function linkHtml(html = '', baseUrl = '') {
    const out = []
    const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
    let m
    while ((m = re.exec(String(html)))) {
        const href = decodeEntities(m[1]).trim()
        if (!href || /^(?:javascript:|mailto:|tel:|data:|#)/i.test(href)) continue
        let abs
        try {
            abs = new URL(href, baseUrl).toString()
        } catch {
            continue
        }
        if (!/^https?:/i.test(abs)) continue
        const teks = htmlToText(m[2]).slice(0, 120)
        out.push({ url: abs, text: teks })
        if (out.length >= 400) break
    }
    return out
}

// ── deteksi tipe konten ────────────────────────────────────────────────────
export function klasifikasiTipe(contentType = '', buf) {
    const ct = String(contentType).toLowerCase()
    if (ct.includes('json') || ct.includes('+json')) return 'json'
    if (ct.includes('html') || ct.includes('xhtml')) return 'html'
    if (ct.startsWith('text/') || ct.includes('xml') || ct.includes('javascript')) return 'text'
    if (ct.includes('pdf')) return 'pdf'
    if (ct.startsWith('image/')) return 'image'
    if (ct.startsWith('audio/') || ct.startsWith('video/')) return 'media'
    // content-type kosong/aneh → sniff 512 byte pertama
    const head = buf ? Buffer.from(buf.subarray(0, 512)).toString('latin1').trim().toLowerCase() : ''
    if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('<head')) return 'html'
    if (head.startsWith('{') || head.startsWith('[')) return 'json'
    if (head.startsWith('%pdf')) return 'pdf'
    return 'binary'
}

// ── inti: ambil body dengan batas ukuran ───────────────────────────────────
async function bacaBody(res, maxBytes, signal) {
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len && len > maxBytes) {
        // udah kebaca dari header — tetep baca dikit biar bisa sniff, lalu stop
    }
    if (!res.body || typeof res.body.getReader !== 'function') {
        const buf = Buffer.from(await res.arrayBuffer())
        return { buf: buf.subarray(0, maxBytes), bytes: buf.length, truncated: buf.length > maxBytes }
    }
    const reader = res.body.getReader()
    const chunks = []
    let total = 0
    let truncated = false
    try {
        for (;;) {
            if (signal?.aborted) throw new Error('aborted')
            const { done, value } = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > maxBytes) {
                const sisa = maxBytes - (total - value.byteLength)
                if (sisa > 0) chunks.push(Buffer.from(value.subarray(0, sisa)))
                truncated = true
                break
            }
            chunks.push(Buffer.from(value))
        }
    } finally {
        try { await reader.cancel() } catch { /* ignore */ }
    }
    return { buf: Buffer.concat(chunks), bytes: total, truncated }
}

const BOLEH_RETRY = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524])
const KODE_RETRY = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET', 'AbortError', 'TimeoutError'])

function headerDefault(extra = {}) {
    return {
        'user-agent': UA_DEFAULT,
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,text/plain;q=0.7,*/*;q=0.5',
        'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
        'accept-encoding': 'gzip, deflate, br',
        'cache-control': 'no-cache',
        'pragma': 'no-cache',
        'upgrade-insecure-requests': '1',
        // header ala Chrome — bantu lolos WAF/CDN yg cek client hints
        'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        'sec-fetch-user': '?1',
        ...extra
    }
}

/**
 * Fetch 1 URL dengan retry + redirect manual + batas ukuran.
 * @param {string} input
 * @param {object} [opts] lihat DEFAULTS
 * @returns {Promise<object>} selalu object (ok true/false)
 */
export async function fetchWeb(input, opts = {}) {
    const o = { ...DEFAULTS, ...opts, headers: { ...DEFAULTS.headers, ...(opts.headers ?? {}) } }
    const mulai = Date.now()
    const v = validasiUrl(input)
    if (!v.ok) return { ok: false, url: String(input ?? ''), error: v.error, code: v.code, attempts: 0, tookMs: 0 }
    if (!o.allowPrivate && hostTerlarang(v.url.hostname)) {
        return { ok: false, url: v.url.toString(), error: 'host internal/private diblokir (SSRF guard)', code: 'EBLOCKED', attempts: 0, tookMs: 0 }
    }

    const batasTotal = mulai + o.totalBudgetMs
    let attempts = 0
    let redirects = 0
    let lastErr = null
    let urlSekarang = v.url

    while (attempts <= o.retries) {
        attempts++
        const sisaTotal = batasTotal - Date.now()
        if (sisaTotal <= 500) {
            return { ok: false, url: v.url.toString(), error: 'budget waktu habis', code: 'ETIMEOUT', attempts, tookMs: Date.now() - mulai }
        }
        const timeoutMs = Math.max(1000, Math.min(o.timeoutMs, sisaTotal))
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), timeoutMs)
        try {
            // ── redirect manual (dibatasi) ──
            let res = null
            let cur = urlSekarang
            redirects = 0
            for (;;) {
                res = await fetch(cur.toString(), {
                    method: o.method ?? 'GET',
                    headers: headerDefault(o.headers),
                    redirect: 'manual',
                    signal: ctrl.signal
                })
                const status = res.status
                const loc = res.headers.get('location')
                if ([301, 302, 303, 307, 308].includes(status) && loc) {
                    if (redirects >= o.maxRedirects) {
                        return { ok: false, url: v.url.toString(), finalUrl: cur.toString(), status, error: `redirect lebih dari ${o.maxRedirects}`, code: 'EREDIRECT', attempts, redirects, tookMs: Date.now() - mulai }
                    }
                    let next
                    try {
                        next = new URL(loc, cur)
                    } catch {
                        return { ok: false, url: v.url.toString(), finalUrl: cur.toString(), status, error: 'header Location ga valid', code: 'EREDIRECT', attempts, redirects, tookMs: Date.now() - mulai }
                    }
                    if (next.protocol !== 'http:' && next.protocol !== 'https:') {
                        return { ok: false, url: v.url.toString(), finalUrl: cur.toString(), status, error: 'redirect ke protokol ga didukung', code: 'EPROTO', attempts, redirects, tookMs: Date.now() - mulai }
                    }
                    if (!o.allowPrivate && hostTerlarang(next.hostname)) {
                        return { ok: false, url: v.url.toString(), finalUrl: cur.toString(), status, error: 'redirect ke host private diblokir', code: 'EBLOCKED', attempts, redirects, tookMs: Date.now() - mulai }
                    }
                    redirects++
                    cur = next
                    continue
                }
                break
            }

            const status = res.status
            const contentType = res.headers.get('content-type') ?? ''
            urlSekarang = cur

            // ── status gagal: retry kalau transient ──
            if (status >= 400) {
                const ra = Number(res.headers.get('retry-after') ?? 0)
                try { await res.body?.cancel() } catch { /* ignore */ }
                if (BOLEH_RETRY.has(status) && attempts <= o.retries) {
                    lastErr = { error: `HTTP ${status}`, code: `EHTTP${status}` }
                    const tunggu = ra > 0 ? Math.min(ra * 1000, 5000) : o.retryDelayMs * attempts
                    await sleep(Math.min(tunggu, Math.max(0, batasTotal - Date.now() - 500)))
                    continue
                }
                return {
                    ok: false, url: v.url.toString(), finalUrl: cur.toString(), status,
                    contentType, error: `HTTP ${status}`, code: `EHTTP${status}`,
                    attempts, redirects, tookMs: Date.now() - mulai
                }
            }

            // ── baca body (dibatasi) ──
            const { buf, bytes, truncated } = await bacaBody(res, o.maxBytes, ctrl.signal)
            const tipe = klasifikasiTipe(contentType, buf)
            const hasil = {
                ok: true,
                url: v.url.toString(),
                finalUrl: cur.toString(),
                status,
                contentType,
                bytes,
                truncated,
                tipe,
                attempts,
                redirects,
                tookMs: Date.now() - mulai
            }

            if (tipe === 'binary' || tipe === 'image' || tipe === 'media' || tipe === 'pdf') {
                return {
                    ...hasil,
                    charset: '',
                    title: '',
                    description: '',
                    text: '',
                    note: `konten ${tipe} (${contentType || 'tanpa content-type'}) — ga di-decode jadi teks`
                }
            }

            const { text: mentah, charset } = decodeBody(buf, contentType)
            if (tipe === 'json') {
                let pretty = mentah
                try {
                    pretty = JSON.stringify(JSON.parse(mentah), null, 2)
                } catch { /* biarin teks asli */ }
                return { ...hasil, charset, title: '', description: '', text: potong(pretty, o.maxTextChars) }
            }
            if (tipe === 'html') {
                const meta = metaHtml(mentah)
                const teks = htmlToText(mentah)
                const links = o.extractLinks ? linkHtml(mentah, cur.toString()).slice(0, o.maxLinks) : []
                return {
                    ...hasil, charset,
                    title: meta.title,
                    description: meta.description,
                    canonical: meta.canonical,
                    text: potong(teks, o.maxTextChars),
                    ...(links.length ? { links } : {})
                }
            }
            // text/plain, xml, csv, dll
            return { ...hasil, charset, title: '', description: '', text: potong(mentah.trim(), o.maxTextChars) }
        } catch (err) {
            clearTimeout(timer)
            const code = kode(err)
            lastErr = { error: String(err?.message ?? err).slice(0, 200), code: code || 'EFETCH' }
            const transient = KODE_RETRY.has(code) || /abort|timeout|fetch failed|network/i.test(String(err?.message ?? ''))
            if (transient && attempts <= o.retries) {
                await sleep(Math.min(o.retryDelayMs * attempts, Math.max(0, batasTotal - Date.now() - 500)))
                continue
            }
            return { ok: false, url: v.url.toString(), error: lastErr.error, code: lastErr.code, attempts, redirects, tookMs: Date.now() - mulai }
        } finally {
            clearTimeout(timer)
        }
    }

    return {
        ok: false, url: v.url.toString(),
        error: lastErr?.error ?? 'gagal fetch', code: lastErr?.code ?? 'EFETCH',
        attempts, redirects, tookMs: Date.now() - mulai
    }
}

function potong(teks, maks) {
    const s = String(teks ?? '')
    if (s.length <= maks) return s
    return `${s.slice(0, maks)}\n\n[... dipotong, total ${s.length} karakter]`
}

/** versi ringkas: cuma teks (buat prompt agent), gagal → '' */
export async function fetchText(input, opts = {}) {
    const r = await fetchWeb(input, opts)
    return r.ok ? r.text : ''
}

export default fetchWeb
