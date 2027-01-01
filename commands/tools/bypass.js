import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const ENDPOINT = {
    v2: 'https://api-cloud.my.id/bypass/v2',
    skiplink: 'https://api-cloud.my.id/bypass/skiplink'
}

const ambilLink = (d) => {
    const r = d?.result
    if (!r) return ''
    if (typeof r === 'string') return r
    return String(r.url ?? r.result ?? r.final ?? r.finalUrl ?? r.destination ?? r.link ?? '')
}

async function tembus(url, mode) {
    const r = await axios.get(ENDPOINT[mode], {
        params: { url },
        timeout: 60000,
        validateStatus: () => true
    })
    const d = r.data
    const link = ambilLink(d)
    if (r.status === 200 && d?.status !== false && link) return { ok: true, link, mode }
    return { ok: false, alasan: String(d?.error ?? `HTTP ${r.status}`).slice(0, 160), mode }
}

async function run(msg, helper) {
    const arg = (msg.args ?? []).map((a) => String(a))
    const modeDiminta = arg[0]?.toLowerCase()
    const paksa = ['v2', 'skiplink'].includes(modeDiminta) ? modeDiminta : ''
    const url = (paksa ? arg.slice(1) : arg).join(' ').trim()

    if (!/^https?:\/\//i.test(url)) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('🔓').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const urutan = paksa ? [paksa] : ['v2', 'skiplink']
        let hasil = null
        const gagal = []
        for (const m of urutan) {
            hasil = await tembus(url, m)
            if (hasil.ok) break
            gagal.push(`${m}: ${hasil.alasan}`)
            hasil = null
        }
        if (!hasil) {
            await msg.react('❌').catch(() => {})
            return msg.reply([helper.gagal[0], ...gagal].join('\n'))
        }
        await msg.react('✅').catch(() => {})
        return msg.reply(`${helper.selesai[0]} (${hasil.mode}):\n${hasil.link}`)
    } catch (err) {
        if (debugAktif()) logError('bypass', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'bypass', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['bypass'],
        Alias: ['skiplink', 'bypasslink'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕓𝕪𝕡𝕒𝕤𝕤', '', '❓ Melewati Shortlink Atau Safelink Menjadi Tautan Asli.', '❓ Contoh: ⌘ Bypass Tautan', '❓ Paksa Mode: v2 Atau skiplink'],
        gagal: ['⚠️ Gagal Melewati Tautan!'],
        proses: ['⏳ Sedang Memproses Tautan, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Tautan Asli Ditemukan'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}