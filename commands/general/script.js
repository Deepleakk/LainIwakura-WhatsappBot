import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'

const REPO_DEFAULT = 'Deepleakk/LainIwakura-WhatsappBot'
const DESKRIPSI_LINK = 'Script Bot WhatsApp — GitHub Repository'
const UMUR_CACHE_THUMB = 6 * 60 * 60 * 1000
/** cache thumbnail OG GitHub per link (hindari rate-limit opengraph.githubassets.com) */
const cacheThumb = new Map()

function linkRepo() {
    let repo = REPO_DEFAULT
    try {
        const r = String(getConfig()?.update?.repo || '').trim()
        if (r) repo = r.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '')
    } catch { /* config gagal dibaca → pakai repo default */ }
    if (/^https?:\/\//i.test(repo)) return repo
    return `https://github.com/${repo.replace(/^\/+/, '')}`
}

/** URL gambar OG bawaan GitHub untuk link repo (bukan aset custom bot). */
export function urlOgGithub(link) {
    const m = /^https?:\/\/github\.com\/([^/?#]+)\/([^/?#]+)/i.exec(String(link || ''))
    if (!m) return null
    const owner = m[1]
    const repo = m[2].replace(/\.git$/i, '')
    if (!owner || !repo) return null
    return `https://opengraph.githubassets.com/1/${owner}/${repo}`
}

/** Konten pesan `.script`/`.sc` (murni supaya gampang dites offline). */
export function buatKontenScript(link, thumb = null) {
    const namaRepo = String(link || '').split('/').filter(Boolean).pop() || 'GitHub'
    // teks persis permintaan owner (typo "Melakui"/"Github" sengaja dipertahankan)
    const text = `Script Bot Ini Bisa Anda Dapatkan Di Github Melakui Link Dibawah:\n${link}`
    const linkPreview = {
        matchedText: link,
        previewType: 1,
        title: namaRepo,
        description: DESKRIPSI_LINK
    }
    if (thumb?.bytes?.length) {
        const width = Number(thumb.width ?? thumb.w) || 0
        const height = Number(thumb.height ?? thumb.h) || 0
        if (width > 0 && height > 0) {
            linkPreview.thumbnail = { bytes: thumb.bytes, width, height }
        }
    }
    return { type: 'text', text, linkPreview }
}

/**
 * Ambil gambar OG GitHub (PNG) lalu crop landscape <=256 KB untuk thumbnail large.
 * `ambilThumb` bisa di-inject buat tes offline.
 * @returns {Promise<{bytes: Buffer, w: number, h: number}|null>}
 */
export async function ambilThumbnailRepo(link, { ambilThumb } = {}) {
    const url = urlOgGithub(link)
    if (!url) return null
    const kini = Date.now()
    const tersimpan = cacheThumb.get(url)
    if (tersimpan && tersimpan.exp > kini) return tersimpan.thumb

    try {
        const ambil = ambilThumb || (async (u) => {
            const { thumbDariUrl } = await import('../../lib/function/linkpreview.js')
            return thumbDariUrl(u)
        })
        const thumb = await ambil(url)
        if (!thumb?.bytes?.length) return null
        cacheThumb.set(url, { thumb, exp: kini + UMUR_CACHE_THUMB })
        return thumb
    } catch (err) {
        if (debugAktif()) logWarn('script-thumb', err)
        return null
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const link = linkRepo()
        const thumb = await ambilThumbnailRepo(link)
        await msg.client.message.send(msg.from, buatKontenScript(link, thumb), msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('script', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'script', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['script'],
        Alias: ['sc'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengambil Link Script, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Link Script Berhasil Dikirim.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
