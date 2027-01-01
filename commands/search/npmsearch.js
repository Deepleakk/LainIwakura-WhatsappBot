import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { rapikan, ringkasAngka } from './githubsearch.js'

const TIMEOUT_MS = 15000
const LIMIT = 8
const ENDPOINT = 'https://registry.npmjs.org/-/v1/search'
const UA = 'LainIwakuraBot/1.0'

export function parseNpm(json, limit = LIMIT) {
    const objects = Array.isArray(json?.objects) ? json.objects : []
    const batas = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : LIMIT
    return objects.slice(0, batas).map((obj) => {
        const p = obj?.package || {}
        const nama = p.name || '(Tanpa Nama)'
        const dl = obj?.downloads || {}
        const unduhan = Number(dl.weekly) || Number(dl.monthly) || 0
        return {
            nama,
            versi: p.version || '?',
            deskripsi: rapikan(p.description, 140),
            unduhan,
            skor: Number(obj?.searchScore) || 0,
            url: p.links?.npm || `https://www.npmjs.com/package/${nama}`,
            rumah: p.links?.homepage || '',
            avatar: (() => {
                const repo = String(p.links?.repository ?? '')
                const m = /github\.com\/([^/?#]+)/i.exec(repo)
                return m ? `https://github.com/${m[1]}.png` : ''
            })()
        }
    })
}

export function formatNpm(query, items) {
    const q = rapikan(query, 80)
    const list = Array.isArray(items) ? items : []
    if (!list.length) return `📦 *npm* — "${q}"\n\n❌ Tidak ada paket yang cocok.`

    const baris = list.map((p, i) => {
        const meta = [
            `v${p.versi}`,
            p.unduhan ? `⬇️ ${ringkasAngka(p.unduhan)}/minggu` : ''
        ].filter(Boolean).join(' — ')
        return `${i + 1}. *${p.nama}*\n${meta}${p.deskripsi ? `\n${p.deskripsi}` : ''}\n${p.url}`
    })

    return `📦 *npm* — "${q}"\n_${list.length} Paket Teratas_\n\n${baris.join('\n\n')}`
}

function bikinError(pesan, kode, tambahan = {}) {
    const err = new Error(pesan)
    err.kode = kode
    Object.assign(err, tambahan)
    return err
}

export async function fetchNpm(query, { limit = LIMIT, timeout = TIMEOUT_MS } = {}) {
    const q = String(query ?? '').trim()
    if (!q) throw bikinError('Query kosong.', 'query')
    const batas = Number(limit) > 0 ? Number(limit) : LIMIT
    const url = `${ENDPOINT}?text=${encodeURIComponent(q)}&size=${batas}`

    let res
    try {
        res = await axios.get(url, {
            headers: {
                Accept: 'application/json',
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
                ? `Registry npm tidak merespons dalam ${Math.round(timeout / 1000)} detik.`
                : `Gagal menghubungi registry npm: ${err?.message || err}`,
            kode,
            { sebab: err }
        )
    }

    if (res?.status === 429) {
        throw bikinError('Registry npm sedang membatasi permintaan (rate limit). Coba lagi nanti.', 'ratelimit')
    }

    if (res?.status !== 200) {
        throw bikinError(
            `Registry npm membalas HTTP ${res?.status ?? '?'}: ${rapikan(res?.data?.error || res?.data?.message, 160) || 'tanpa pesan'}`,
            'http',
            { status: res?.status }
        )
    }

    return {
        total: Number(res?.data?.total) || 0,
        items: parseNpm(res?.data, limit)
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
                brand: x.versi ? `v${x.versi}` : 'npm',
                price: x.deskripsi ? String(x.deskripsi).slice(0, 40) : 'npm package',
                url: x.url,
                ...(x.avatar ? { image: x.avatar } : {})
            })))
            rich.addText(teks)
            return await rich.send(msg.from, msg.opsiReply ? msg.opsiReply() : {})
        } catch (err) {
            if (debugAktif()) logError('npmsearch richforward', err)
        }
    }

    try {
        const { kirimAIRich } = await import('../ai/gemini.js')
        if (typeof kirimAIRich === 'function') {
            return await kirimAIRich(msg.client, msg.from, teks, { quoted: msg.key, title })
        }
    } catch (err) {
        if (debugAktif()) logError('npmsearch airich', err)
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
        const { total, items } = await fetchNpm(query)
        if (!items.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${rapikan(query, 80)}"`)
        }

        const teks = formatNpm(query, items) + (total > items.length ? `\n\n_${ringkasAngka(total)} Paket Ditemukan_` : '')
        await kirimHasil(msg, teks, 'npm Search', items)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('npmsearch', err)
        await msg.react('❌').catch(() => {})
        if (err?.kode === 'ratelimit' || err?.kode === 'timeout' || err?.kode === 'jaringan' || err?.kode === 'http') {
            return msg.reply(err.message).catch(() => {})
        }
        await msg.reply(balasError(msg, 'npmsearch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['npmsearch'],
        Alias: ['npms'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕟𝕡𝕞𝕤𝕖𝕒𝕣𝕔𝕙', '', '❓ Mencari Paket Di Registry npm.'],
        kosong: ['⚠️ Tidak Ada Paket Yang Cocok Untuk'],
        proses: ['⏳ Sedang Mencari Paket npm, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}