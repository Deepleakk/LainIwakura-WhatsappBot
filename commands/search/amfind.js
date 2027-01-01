import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'

const API = 'https://api-cloud.my.id/tools'

const isTiktok = (u) => /^https?:\/\/([\w-]+\.)*(tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)\//i.test(String(u ?? ''))

function labelTipe(tipe) {
    const t = String(tipe ?? '').toLowerCase()
    if (t.includes('xml')) return 'XML'
    if (t.includes('5mb')) return '5MB'
    if (t.includes('preset')) return 'Preset'
    return t ? t.toUpperCase() : 'Preset'
}

function rapikanPreset(p, i) {
    const baris = [`${i + 1}. ${labelTipe(p?.type)}: ${p?.title || 'Tanpa Judul'}`]
    if (p?.size) baris.push(`   Ukuran: ${p.size}`)
    if (p?.source) baris.push(`   Sumber: ${p.source}${p?.detail ? ` (${p.detail})` : ''}`)
    if (p?.url) baris.push(`   🔗 ${p.url}`)
    return baris.join('\n')
}

async function panggil(endpoint, param) {
    const r = await axios.get(`${API}/${endpoint}`, {
        params: param,
        timeout: 60000,
        validateStatus: () => true
    })
    return r?.data ?? null
}

async function cariPreset(url, teksCadangan) {
    const sumber = []

    const d2 = await panggil('amfind2', { url }).catch(() => null)
    if (d2?.status && d2?.result) sumber.push({ api: 'amfind2', data: d2.result })

    if (!sumber.length) {
        const d1 = await panggil('amfind', { url }).catch(() => null)
        if (d1?.status && d1?.result) sumber.push({ api: 'amfind', data: d1.result })
    }

    if (!sumber.length && teksCadangan) {
        const d3 = await panggil('am-preset', { q: teksCadangan }).catch(() => null)
        if (d3?.status && d3?.result) sumber.push({ api: 'am-preset', data: d3.result })
    }

    return sumber[0] ?? null
}

async function run(msg, helper) {
    const url = (msg.args ?? []).join(' ').trim()
    if (!isTiktok(url)) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.react('⏳').catch(() => {})
    try {
        const hasil = await withRetry(() => cariPreset(url, url), { delayMs: 1200, label: 'amfind' })
        if (!hasil) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.kosong.join('\n'))
        }

        const data = hasil.data ?? {}
        const presets = Array.isArray(data.presets) ? data.presets : (Array.isArray(data) ? data : [])
        if (!presets.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.kosong.join('\n'))
        }

        const judul = data?.video?.description || data?.title || 'Video TikTok'
        const penulis = data?.author?.uniqueId ? `@${data.author.uniqueId}` : (data?.author?.nickname ?? '-')
        const isi = presets.slice(0, 5).map(rapikanPreset).join('\n\n')

        await msg.react('✅').catch(() => {})
        return msg.reply(
            `🎬 *AM Find*\n` +
            `📜 ${String(judul).slice(0, 120)}\n` +
            `👤 ${penulis}\n` +
            `🔎 Sumber: ${hasil.api}\n\n${isi}`
        )
    } catch (err) {
        if (debugAktif()) logError('amfind', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'amfind', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['amfind'],
        Alias: ['caripreset', 'ampreset'],
        Category: ['search'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕒𝕞𝕗𝕚𝕟𝕕',
            '',
            '❓ Gunakan ;;amfind <link tiktok> Untuk Mencari Link Preset AM 5MB Atau XML',
            '🔗 Sumber Preset Biasanya Dari Komentar Video'
        ],
        kosong: ['⚠️ Preset Tidak Ditemukan Untuk Video Itu.'],
        proses: ['⏳ Sedang Mencari Preset, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}