/**
 * spotify.js — helper search + download Spotify (api-cloud.my.id).
 *
 * SEARCH   : GET https://api-cloud.my.id/search/spotify?query=
 *            → { status, keyword, total, result: [{title,artist,album,duration,cover,preview,url}] }
 * DOWNLOAD : GET https://api-cloud.my.id/downloader/spotify?query=
 *            → { result: {title,artist,album,duration,format,thumbnail,spotify_url,download_url} }
 *            CATATAN: endpoint `downloader/spotify2` (yang lama) sekarang **403**,
 *            jadi pakai yang ini. `download_url`-nya RELATIF (`/downloader/play?...`)
 *            → harus di-prefix host.
 */
import axios from 'axios'

const HOST = 'https://api-cloud.my.id'

export async function cariSpotify(query, { limit = 10, timeout = 40000 } = {}) {
    const r = await axios.get(`${HOST}/search/spotify`, { params: { query }, timeout })
    const hasil = r.data?.result ?? []
    return Array.isArray(hasil) ? hasil.slice(0, limit) : []
}

export async function unduhSpotify(query, { timeout = 90000 } = {}) {
    const r = await axios.get(`${HOST}/downloader/spotify`, {
        params: { query }, timeout, validateStatus: () => true
    })
    if (r.status !== 200) throw new Error(`API download balas HTTP ${r.status}`)
    const d = r.data?.result
    if (!d?.download_url) throw new Error('link download nggak ada di response')

    const url = String(d.download_url).startsWith('http') ? d.download_url : `${HOST}${d.download_url}`
    const audio = await axios.get(url, {
        responseType: 'arraybuffer', timeout: 120000, maxContentLength: 30 * 1024 * 1024
    })
    const buf = Buffer.from(audio.data)
    if (!buf.length) throw new Error('audio kosong dari server')

    return {
        audio: buf,
        mimetype: d.format || audio.headers?.['content-type'] || 'audio/mpeg',
        judul: d.title ?? query,
        artist: d.artist ?? '',
        album: d.album ?? '',
        durasi: d.duration ?? '',
        thumb: d.thumbnail ?? '',
        spotify: d.spotify_url ?? ''
    }
}

/** Ambil query dari teks pesan hasil `spotifysearch` (buat reply + angka). */
export function queryDariTeks(teks) {
    const m = /🎧\s*\*(.+?)\*\s*·/.exec(String(teks ?? ''))
    return m ? m[1].trim() : ''
}

export default { cariSpotify, unduhSpotify, queryDariTeks }

// ── SIMPAN HASIL SEARCH (biar reply + angka tetap kebaca) ───────────────────
// Kenapa: hasil `spotifysearch` dikirim sebagai RICH (isi teksnya ada di
// `unifiedResponse.data` base64), jadi pas user reply pesan itu, `msg.quoted.text`
// KOSONG → bot nggak tau query maupun daftar hasilnya. Solusi: simpan per
// message-id selama beberapa menit.
const SIMPANAN = new Map()
const TTL_MS = 30 * 60 * 1000
const MAKS_ENTRI = 300

export function simpanHasil(idPesan, data) {
    const id = String(idPesan ?? '')
    if (!id) return false
    SIMPANAN.set(id, { ...data, pada: Date.now() })
    // buang yang kedaluwarsa / kebanyakan
    if (SIMPANAN.size > MAKS_ENTRI) {
        const sekarang = Date.now()
        for (const [k, v] of SIMPANAN) {
            if (sekarang - v.pada > TTL_MS) SIMPANAN.delete(k)
        }
        while (SIMPANAN.size > MAKS_ENTRI) SIMPANAN.delete(SIMPANAN.keys().next().value)
    }
    return true
}

export function ambilHasil(idPesan) {
    const id = String(idPesan ?? '')
    if (!id) return null
    const v = SIMPANAN.get(id)
    if (!v) return null
    if (Date.now() - v.pada > TTL_MS) { SIMPANAN.delete(id); return null }
    return v
}
