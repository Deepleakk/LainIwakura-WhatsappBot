import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { uploadCatbox } from '../../lib/function/catbox.js'

const API = 'https://api-cloud.my.id/premium/deepnudes'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

const bukaEnvelope = (m) =>
    m?.documentWithCaptionMessage?.message ??
    m?.viewOnceMessage?.message ??
    m?.viewOnceMessageV2?.message ??
    m?.viewOnceMessageV2Extension?.message ??
    m?.ephemeralMessage?.message ??
    m

function pickImage(target) {
    const m = bukaEnvelope(target?.message || target?.rawMessage)
    if (!m) return false
    const raw = m.imageMessage || m.documentMessage
    if (!raw) return false
    const mime = raw.mimetype || raw.mimeType || ''
    const ext = String(raw.fileName || '').split('.').pop()?.toLowerCase()
    return mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(ext)
}

async function unduhTarget(target) {
    if (typeof target?.download === 'function') {
        const buf = await target.download()
        if (buf?.length) return Buffer.from(buf)
    }
    throw new Error('gambar tidak bisa diunduh')
}

function cariHasil(body) {
    const r = body?.result ?? body?.data ?? body
    if (typeof r === 'string') {
        if (/^https?:\/\//i.test(r)) return { url: r }
        if (r.length > 200 && /^[A-Za-z0-9+/=\n\r]+$/.test(r)) return { b64: r }
    }
    if (!r || typeof r !== 'object') return {}
    const url = [r.url, r.image, r.imageUrl, r.image_url, r.result, r.output, r.download]
        .find((x) => typeof x === 'string' && /^https?:\/\//i.test(x))
    if (url) return { url }
    const b64 = [r.base64, r.b64, r.image_base64, r.result].find((x) => typeof x === 'string' && x.length > 200)
    return b64 ? { b64 } : {}
}

async function run(msg, helper) {
    const target = (pickImage(msg.quoted) && msg.quoted) || (pickImage(msg) && msg) || null
    if (!target) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    await msg.react('⏳').catch(() => {})
    await msg.reply(helper.proses.join('\n')).catch(() => {})
    try {
        const input = await unduhTarget(target)
        const link = await uploadCatbox(input, { filename: 'gambar.jpg', mime: 'image/jpeg' })

        const res = await axios.get(API, {
            params: { image: link, apikey: API_KEY },
            responseType: 'arraybuffer',
            timeout: 180000,
            maxContentLength: 50 * 1024 * 1024,
            validateStatus: () => true
        })
        const ct = String(res.headers?.['content-type'] ?? '').toLowerCase()
        const raw = Buffer.from(res.data ?? [])
        let out = null
        if (res.status === 200 && ct.startsWith('image/')) {
            out = raw
        } else {
            let body = null
            try { body = JSON.parse(raw.toString('utf8')) } catch { /* bukan json */ }
            if (res.status !== 200 || body?.status === false || body?.error) {
                throw new Error(String(body?.error || body?.message || `server balas HTTP ${res.status}`))
            }
            const hasil = cariHasil(body)
            if (hasil.url) {
                const dl = await axios.get(hasil.url, { responseType: 'arraybuffer', timeout: 120000 })
                out = Buffer.from(dl.data ?? [])
            } else if (hasil.b64) {
                out = Buffer.from(hasil.b64.replace(/^data:image\/\w+;base64,/, ''), 'base64')
            }
        }
        if (!out?.length) throw new Error('hasil gambar kosong')

        await msg.client.message.send(msg.from, {
            type: 'image',
            media: out,
            mimetype: 'image/jpeg',
            caption: helper.selesai[0]
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('deepnude', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'deepnude', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 2,
        Name: ['deepnude', 'deepnudes'],
        Alias: ['nudify'],
        Category: ['nsfw'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕕𝕖𝕖𝕡𝕟𝕦𝕕𝕖',
            '',
            '❓ Reply Gambar Lalu Kirim <prefix>deepnude'
        ],
        proses: ['⏳ Sedang Memproses Gambar, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Gambar Berhasil Diproses.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
