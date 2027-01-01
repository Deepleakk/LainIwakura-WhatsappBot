/**
 * cnn-cloud.js — CNN Indonesia via https://api-cloud.my.id/berita/cnn
 *
 * Parameter: action (home/latest/headline/popular/channel/indeks/search/tag/
 * foto/video/infografis/kolom/tv/livety/fokus/detail/rss/sitemap/channels),
 * q, channel, url, page, limit, apikey.
 */
import axios from 'axios'

export const API_URL = 'https://api-cloud.my.id/berita/cnn'
export const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'
export const TIMEOUT_MS = 45000

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

/**
 * Request mentah ke API CNN.
 * @param {{action?:string, q?:string, channel?:string, url?:string, page?:number, limit?:number}} o
 * @returns {Promise<{ok:true, result:any, raw:any} | {ok:false, error:string}>}
 */
export async function cnnApi(o = {}) {
    const params = { action: String(o.action ?? 'home').trim().toLowerCase() || 'home', apikey: API_KEY }
    if (o.q) params.q = String(o.q).trim()
    if (o.channel) params.channel = String(o.channel).trim().toLowerCase()
    if (o.url) params.url = String(o.url).trim()
    if (o.page) params.page = Math.max(1, Number(o.page) || 1)
    if (o.limit) params.limit = Math.max(1, Math.min(50, Number(o.limit) || 10))

    let res
    try {
        res = await axios.get(API_URL, {
            params,
            timeout: TIMEOUT_MS,
            headers: { 'User-Agent': UA, Accept: 'application/json' },
            validateStatus: () => true
        })
    } catch (err) {
        return { ok: false, error: `gagal konek ke api-cloud: ${err?.message ?? err}` }
    }
    const body = res?.data
    if (res?.status !== 200 || body?.status === false) {
        return { ok: false, error: String(body?.error || body?.message || `server balas HTTP ${res?.status ?? '?'}`) }
    }
    return { ok: true, result: body?.result ?? body?.data ?? body, raw: body }
}

/** normalisasi 1 item berita dari API jadi bentuk seragam */
export function normalisasiItem(it = {}) {
    if (!it || typeof it !== 'object') return null
    const url = it.url || it.link || it.href || ''
    const title = it.title || it.judul || it.name || it.subtitle || ''
    if (!title && !url) return null
    return {
        title: String(title || 'Tanpa Judul'),
        url: String(url || ''),
        kategori: String(it.channelName || it.channel || it.kategori || it.section || it.subchannel || 'CNN Indonesia'),
        tanggal: it.publishedAt || it.date || it.tanggal || it.published_at || it.createdAt || null,
        ringkasan: String(it.summary || it.ringkasan || it.description || it.subtitle || '').trim(),
        image: String(it.image || it.thumbnail || it.imageUrl || it.cover || '')
    }
}

/** daftar item dari result (array biasa / {items} / {data} / home {headline,latest,...}) */
export function daftarItem(result) {
    let arr = []
    if (Array.isArray(result)) arr = result
    else if (Array.isArray(result?.items)) arr = result.items
    else if (Array.isArray(result?.data)) arr = result.data
    else if (Array.isArray(result?.articles)) arr = result.articles
    else if (result && typeof result === 'object') {
        // action home: gabung headline → latest → popular → sisanya
        const urutan = ['headline', 'latest', 'popular', 'foto', 'video', 'terbaru']
        const terlihat = new Set(Object.keys(result).filter((k) => urutan.includes(k)))
        for (const k of urutan) {
            if (Array.isArray(result[k])) arr.push(...result[k])
        }
        for (const k of Object.keys(result)) {
            if (terlihat.has(k)) continue
            if (Array.isArray(result[k]) && result[k].some((x) => x && typeof x === 'object' && (x.title || x.url))) {
                arr.push(...result[k])
            }
        }
    }
    const out = []
    const seen = new Set()
    for (const it of arr) {
        const n = normalisasiItem(it)
        if (!n) continue
        const key = n.url || n.title
        if (seen.has(key)) continue
        seen.add(key)
        out.push(n)
    }
    return out
}

/** metadata halaman/total dari result */
export function metaHalaman(result, page = 1, limit = 10) {
    const total = Number(result?.total ?? result?.count ?? result?.totalItems ?? 0) || 0
    const cur = Number(result?.page ?? result?.currentPage ?? page) || page
    const totalPages = Number(result?.totalPages ?? result?.total_pages ?? 0) || (total ? Math.max(1, Math.ceil(total / limit)) : 1)
    return { page: cur, total, totalPages }
}

/** ambil artikel detail jadi bentuk terstruktur */
export function normalisasiDetail(result = {}) {
    const item = normalisasiItem(result) || {}
    const paragraphs = []
    if (Array.isArray(result.paragraphs)) {
        for (const p of result.paragraphs) {
            if (typeof p === 'string') paragraphs.push(p)
            else if (p && typeof p === 'object') paragraphs.push(String(p.text || p.content || p.paragraph || ''))
        }
    }
    if (!paragraphs.length && result.text) {
        paragraphs.push(...String(result.text).split(/\n{2,}|\r?\n/))
    }
    return {
        ...item,
        title: item.title || String(result.title || 'Tanpa Judul'),
        url: item.url || String(result.url || ''),
        author: String(result.author || result.byline || ''),
        image: item.image || String(result.image || ''),
        tags: Array.isArray(result.tags) ? result.tags.map(String) : [],
        paragraphs: paragraphs.map((x) => String(x || '').trim()).filter(Boolean)
    }
}

export default { cnnApi, daftarItem, normalisasiItem, metaHalaman, normalisasiDetail, API_URL, API_KEY }
