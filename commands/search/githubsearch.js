import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const UA = 'LainIwakuraBot/1.0 (+https://github.com)'
const TIMEOUT_MS = 15000
const LIMIT = 8
const ENDPOINT = 'https://api.github.com/search/repositories'

export function rapikan(t, maks = 150) {
    const s = String(t ?? '').replace(/\s+/g, ' ').trim()
    if (!s) return ''
    return s.length > maks ? s.slice(0, maks - 1).trimEnd() + '…' : s
}

export function ringkasAngka(n) {
    const v = Number(n) || 0
    if (v < 1000) return String(v)
    if (v < 1e6) return (v / 1000).toFixed(1).replace('.', ',') + 'rb'
    if (v < 1e9) return (v / 1e6).toFixed(1).replace('.', ',') + 'jt'
    return (v / 1e9).toFixed(1).replace('.', ',') + 'M'
}

export function parseGithub(json, limit = LIMIT) {
    const items = Array.isArray(json?.items) ? json.items : []
    const batas = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : LIMIT
    return items.slice(0, batas).map((it) => {
        const pemilik = it?.owner?.login || ''
        const namaRepo = it?.name || ''
        const nama = it?.full_name || [pemilik, namaRepo].filter(Boolean).join('/') || '(Tanpa Nama)'
        return {
            nama,
            bintang: Number(it?.stargazers_count) || 0,
            bahasa: rapikan(it?.language, 20),
            deskripsi: rapikan(it?.description, 140),
            url: it?.html_url || `https://github.com/${nama}`,
            fork: Boolean(it?.fork),
            avatar: it?.owner?.avatar_url || ''
        }
    })
}

export function formatGithub(query, items) {
    const q = rapikan(query, 80)
    const list = Array.isArray(items) ? items : []
    if (!list.length) return `🔍 *GitHub* — "${q}"\n\n❌ Tidak Ada Repository Yang Cocok.`

    const baris = list.map((r, i) => {
        const meta = [r.bahasa, `⭐ ${ringkasAngka(r.bintang)}${r.fork ? ' — Fork' : ''}`]
            .filter(Boolean)
            .join(' — ')
        return `${i + 1}. *${r.nama}*\n${meta}${r.deskripsi ? `\n${r.deskripsi}` : ''}\n${r.url}`
    })

    return `🔍 *GitHub* — "${q}"\n_${list.length} Repo Teratas, Urut Bintang_\n\n${baris.join('\n\n')}`
}

function bikinError(pesan, kode, tambahan = {}) {
    const err = new Error(pesan)
    err.kode = kode
    Object.assign(err, tambahan)
    return err
}

export async function fetchGithub(query, { limit = LIMIT, timeout = TIMEOUT_MS } = {}) {
    const q = String(query ?? '').trim()
    if (!q) throw bikinError('Query kosong.', 'query')
    const batas = Number(limit) > 0 ? Number(limit) : LIMIT
    const url = `${ENDPOINT}?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${batas}`

    let res
    try {
        res = await axios.get(url, {
            headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': UA
            },
            timeout,
            validateStatus: () => true
        })
    } catch (err) {
        const kode = err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT'
            ? 'timeout'
            : 'jaringan'
        throw bikinError(
            kode === 'timeout'
                ? `GitHub Tidak Merespons Dalam ${Math.round(timeout / 1000)} Detik.`
                : `Gagal Menghubungi GitHub: ${err?.message || err}`,
            kode,
            { sebab: err }
        )
    }

    const sisaLimit = res?.headers?.['x-ratelimit-remaining']
    if (res?.status === 403 || res?.status === 429 || Number(sisaLimit) === 0) {
        const reset = Number(res?.headers?.['x-ratelimit-reset']) || 0
        const sisaMenit = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60000)) : null
        throw bikinError(
            sisaMenit
                ? `Rate Limit GitHub Habis. Coba Lagi Sekitar ${sisaMenit} Menit Lagi.`
                : 'Rate Limit GitHub Habis. Coba Lagi Beberapa Menit Lagi.',
            'ratelimit'
        )
    }

    if (res?.status !== 200) {
        throw bikinError(
            `GitHub Membalas HTTP ${res?.status ?? '?'}: ${rapikan(res?.data?.message, 160) || 'Tanpa Pesan'}`,
            'http',
            { status: res?.status }
        )
    }

    return {
        total: Number(res?.data?.total_count) || 0,
        items: parseGithub(res?.data, limit)
    }
}

async function kirimHasil(msg, teks, title, produk = null) {
    if (!msg?.client) return msg.reply(teks)

    const daftar = Array.isArray(produk) ? produk : (produk ? [produk] : [])
    if (daftar.some((x) => x?.avatar)) {
        try {
            const { RichForward } = await import('../../lib/function/richforward.js')
            const rich = new RichForward(msg.client, { title })
            rich.addProduct(daftar.slice(0, 10).map((x) => ({
                title: x.nama,
                brand: x.bahasa || 'GitHub',
                price: `⭐ ${x.bintang}`,
                sale_price: x.fork ? 'Fork' : 'Repo',
                url: x.url,
                ...(x.avatar ? { image: x.avatar } : {})
            })))
            rich.addText(teks)
            return await rich.send(msg.from, msg.opsiReply ? msg.opsiReply() : {})
        } catch (err) {
            if (debugAktif()) logError('githubsearch richforward', err)
        }
    }

    try {
        const { kirimAIRich } = await import('../ai/gemini.js')
        if (typeof kirimAIRich === 'function') {
            return await kirimAIRich(msg.client, msg.from, teks, { quoted: msg.key, title })
        }
    } catch (err) {
        if (debugAktif()) logError('githubsearch airich', err)
    }
    return msg.reply(teks)
}

async function run(msg, helper) {
    const query = (msg.args ?? []).join(' ').trim()

    if (!query) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    try {
        const { total, items } = await fetchGithub(query)
        if (!items.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${rapikan(query, 80)}"`)
        }

        const teks = formatGithub(query, items) + (total > items.length ? `\n\n_${ringkasAngka(total)} Repo Ditemukan_` : '')
        await kirimHasil(msg, teks, 'GitHub Search', items)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('githubsearch', err)
        await msg.react('❌').catch(() => {})
        if (err?.kode === 'ratelimit' || err?.kode === 'timeout' || err?.kode === 'jaringan' || err?.kode === 'http') {
            return msg.reply(err.message).catch(() => {})
        }
        await msg.reply(balasError(msg, 'githubsearch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['githubsearch'],
        Alias: ['ghsearch', 'ghs'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕘𝕚𝕥𝕙𝕦𝕓𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Repository GitHub Berdasarkan Kata Kunci.'],
        kosong: ['⚠️ Tidak Ada Repo Yang Cocok Untuk'],
        proses: ['⏳ Sedang Mencari Repository GitHub, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}