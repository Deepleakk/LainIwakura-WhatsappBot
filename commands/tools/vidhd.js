import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { uploadCatbox } from '../../lib/function/catbox.js'
import { fetchBin } from '../../lib/function/fetchbin.js'
import { ambilMedia, unduhMedia } from '../../lib/function/convert-media.js'

const API = 'https://api-cloud.my.id/ai/winkhd'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

function ambilUrlHasil(body) {
    const r = body?.result ?? body?.data ?? body
    const kandidat = [
        r?.url, r?.video, r?.videoUrl, r?.video_url, r?.download, r?.downloadUrl,
        r?.download_url, r?.result?.url, r?.result?.video, body?.url, body?.video
    ]
    for (const k of kandidat) {
        if (typeof k === 'string' && /^https?:\/\//i.test(k.trim())) return k.trim()
    }
    return ''
}

async function prosesWink(buf, level) {
    const link = await uploadCatbox(buf, { filename: 'video.mp4', mime: 'video/mp4' })
    const res = await axios.get(API, {
        params: { url: link, level, apikey: API_KEY },
        responseType: 'arraybuffer',
        timeout: 180000,
        maxContentLength: 200 * 1024 * 1024,
        validateStatus: () => true
    })
    const ct = String(res.headers?.['content-type'] ?? '').toLowerCase()
    const raw = Buffer.from(res.data ?? [])
    if (res.status === 200 && (ct.startsWith('video/') || ct.startsWith('application/octet-stream'))) {
        if (raw.length) return raw
    }
    let body = null
    try { body = JSON.parse(raw.toString('utf8')) } catch { /* bukan JSON */ }
    if (res.status !== 200 || body?.status === false) {
        throw new Error(String(body?.error || body?.message || `server balas HTTP ${res.status}`))
    }
    const url = ambilUrlHasil(body)
    if (!url) throw new Error('API winkhd ga ngasih link video hasil')
    const out = await fetchBin(url)
    if (!out?.length) throw new Error('video hasil kosong')
    return out
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const media = ambilMedia(msg)
        if (!media || !['video', 'gif', 'ptv'].includes(media.jenis)) {
            throw new Error('reply atau lampirkan video terlebih dahulu')
        }
        const input = await unduhMedia(msg, media.sumber)
        if (!input?.length) throw new Error('video kosong')

        const argLevel = Number(msg.args?.[0])
        const level = Number.isFinite(argLevel) && argLevel >= 1 && argLevel <= 4 ? Math.trunc(argLevel) : 4

        const buf = await withRetry(() => prosesWink(input, level), { delayMs: 1500, label: 'vidhd' })
        if (!buf?.length) throw new Error('hasil kosong, video gagal diproses')

        await msg.client.message.send(msg.from, {
            type: 'video',
            media: buf,
            mimetype: 'video/mp4',
            caption: `${helper.selesai[0]}\n✨ Level: ${level}`
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('vidhd', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'vidhd', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['vidhd'],
        Alias: ['vidupscale', 'upscalevideo', 'vupscale', 'videohd', 'winkhd'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕧𝕚𝕕𝕙𝕕', '', '❓ Memperbesar Resolusi Video Yang Di-Reply.', '❓ Reply Video Lalu Kirim Command Ini.', '❓ Opsional: <prefix>vidhd <1-4> (default 4)'],
        proses: ['⏳ Sedang Memproses Video, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Video Berhasil Diperbesar.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
