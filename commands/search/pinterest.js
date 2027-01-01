import axios from 'axios'
import { search as pinSearch } from '../../lib/scraper/pinterest-search.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { parseQueryTotal } from '../../lib/function/query-total.js'

const shuffle = (arr) => {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}

const fetchBin = async (url) => {
    const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000 })
    return Buffer.from(data)
}

const mimetypeOf = (url) => (/\.png(\?|$)/i.test(url) ? 'image/png' : (/\.webp(\?|$)/i.test(url) ? 'image/webp' : 'image/jpeg'))

async function ambilGambar(picks) {
    const hasil = await Promise.all(picks.map(async (pin) => {
        try {
            if (!pin.image) return null
            const buf = await fetchBin(pin.image)
            if (!buf.length) return null
            return { buffer: buf, mimetype: mimetypeOf(pin.image), id: pin.id }
        } catch {
            return null
        }
    }))
    return hasil.filter(Boolean)
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const raw = (msg.args?.join(' ') ?? '').trim()
        if (!raw) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const { query, total, salah } = parseQueryTotal(raw)
        if (salah === 'query') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }
        if (salah === 'total') {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.totalSalah.join('\n'))
        }

        await msg.reply(helper.proses.join('\n')).catch(() => {})
        const [, payload] = await pinSearch(query, 1)
        const hasil = payload?.data ?? []
        if (!hasil.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${query}"`)
        }

        const gambar = await ambilGambar(shuffle(hasil).slice(0, total))
        if (!gambar.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.gagalAmbil[0]} "${query}"`)
        }

        const { kirimKumpulanGambar } = await import('../../lib/function/kirim-gambar.js')
        await kirimKumpulanGambar(msg, gambar, {
            caption: `🖼️ Pinterest "${query}" — ${gambar.length} Gambar`
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pinterest', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pinterest', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'pinterest run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pinterest'],
        Alias: ['pin', 'pins'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕡𝕚𝕟𝕥𝕖𝕣𝕖𝕤𝕥', '', '❓ Mencari Dan Mengirim Gambar Pinterest.', '❓ Contoh: ⌘ Pinterest Query|3. Total Maksimal 10'],
        totalSalah: ['⚠️ Total Harus Berupa Angka!', 'Nilai Maksimal 10.'],
        kosong: ['⚠️ Tidak Ada Hasil Untuk'],
        gagalAmbil: ['⚠️ Semua Gambar Gagal Diambil Untuk'],
        proses: ['⏳ Sedang Mengunduh Gambar Pinterest, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}