import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { downloadMediaBuffer } from '../../lib/handler/mediafetch.js'
import { getConfig, getConfigPath } from '../../lib/handler/session-config.js'

const KUNCI_BUNGKUS = new Set([
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'ephemeralMessage',
    'documentWithCaptionMessage',
    'deviceSentMessage',
    'editedMessage',
    'associatedChildMessage'
])

export function bukaBungkus(node) {
    let kini = node
    for (let i = 0; i < 10; i++) {
        if (!kini || typeof kini !== 'object') return null
        const kunci = Object.keys(kini).find((k) => KUNCI_BUNGKUS.has(k))
        if (!kunci) return kini
        kini = kini[kunci]?.message ?? kini[kunci]
    }
    return null
}

const ambilDariIsi = (isi) => {
    if (!isi || typeof isi !== 'object') return { kind: null, rawMedia: null, mime: '', caption: '', fileName: '' }
    const gambar = isi.imageMessage
    if (gambar) {
        return { kind: 'image', rawMedia: gambar, mime: gambar.mimetype || 'image/jpeg', caption: gambar.caption || '', fileName: '' }
    }
    const video = isi.videoMessage
    if (video) {
        return { kind: 'video', rawMedia: video, mime: video.mimetype || 'video/mp4', caption: video.caption || '', fileName: '' }
    }
    const audio = isi.audioMessage
    if (audio) {
        return { kind: 'audio', rawMedia: audio, mime: audio.mimetype || 'audio/ogg', caption: '', fileName: '' }
    }
    const dok = isi.documentMessage
    if (dok) {
        return {
            kind: 'document',
            rawMedia: dok,
            mime: dok.mimetype || 'application/octet-stream',
            caption: dok.caption || '',
            fileName: dok.fileName || 'Dokumen'
        }
    }
    return { kind: null, rawMedia: null, mime: '', caption: '', fileName: '' }
}

export function extractViewOnceMedia(target) {
    if (!target) return { kind: null, rawMedia: null, mime: '', caption: '', fileName: '', isi: null }
    const mentah = target.rawMessage ?? target.message ?? target
    const isi = bukaBungkus(mentah) ?? (target.message && bukaBungkus(target.message)) ?? null
    return { ...ambilDariIsi(isi), isi }
}

function ambilDariStore(id) {
    if (!id) return null
    let db = null
    try {
        const cfgPath = getConfigPath() || ''
        const sid = getConfig()?.ConfigBot?.Bot?.sessionId
        const p = (cfgPath.includes('/jadibot/') && sid && existsSync(join(process.cwd(), `jadibot/${sid}/state.sqlite`)))
            ? join(process.cwd(), `jadibot/${sid}/state.sqlite`)
            : join(process.cwd(), '.auth/state.sqlite')
        if (!existsSync(p)) return null
        db = new Database(p, { readonly: true })
        const row = db.prepare('SELECT message_bytes FROM mailbox_messages WHERE message_id = ? LIMIT 1').get(id)
        return row?.message_bytes ?? null
    } catch {
        return null
    } finally {
        try { db?.close() } catch {}
    }
}

async function unduh(target, isi, msg) {
    if (typeof target?.download === 'function') {
        try {
            const buf = await target.download()
            if (buf?.length) return Buffer.from(buf)
        } catch {}
    }
    if (msg?.client && isi) {
        try {
            const buf = await downloadMediaBuffer(msg.client, isi, msg.event)
            if (buf?.length) return Buffer.from(buf)
        } catch {}
    }
    const qId = msg?.quoted?.id ?? msg?.quoted?.key?.id
    if (msg?.client && qId) {
        const bytes = ambilDariStore(qId)
        if (bytes?.length) {
            try {
                const buf = await downloadMediaBuffer(msg.client, bytes, msg.event)
                if (buf?.length) return Buffer.from(buf)
            } catch {}
        }
    }
    const { downloadMediaMessage } = await import('zapo-js')
    const aliran = await downloadMediaMessage(isi)
    const potongan = []
    for await (const bagian of aliran) potongan.push(Buffer.from(bagian))
    return Buffer.concat(potongan)
}

function buatKonten(kind, buffer, mime, caption, fileName, rawMedia) {
    if (kind === 'image' || kind === 'video') {
        const responseCaption = caption
            ? `View Once Unlocked Successfully\n${caption}`
            : 'View Once Unlocked Successfully'
        return { type: kind, media: buffer, mimetype: mime, caption: responseCaption }
    }
    if (kind === 'audio') {
        return {
            type: 'audio',
            media: buffer,
            mimetype: mime,
            ptt: /ogg|opus/i.test(mime) || !!rawMedia?.ptt
        }
    }
    return {
        type: 'document',
        media: buffer,
        mimetype: mime,
        fileName,
        caption: caption || 'View Once Unlocked Successfully'
    }
}

async function run(msg, helper) {
    const target = msg.quoted || msg
    const { kind, rawMedia, mime, caption, fileName, isi } = extractViewOnceMedia(target)

    if (!kind) return msg.reply(helper.help.join('\n'))

    await msg.react('⏳').catch(() => {})
    try {
        const buffer = await withRetry(() => unduh(target, isi, msg), {
            delayMs: 1500,
            label: 'viewonce download media'
        })
        if (!buffer?.length || buffer.length < 10) {
            throw new Error('Buffer media kosong, kemungkinan media 1x lihat sudah kedaluwarsa atau dihapus server.')
        }

        const content = buatKonten(kind, buffer, mime, caption, fileName, rawMedia)
        await withRetry(() => msg.client.message.send(msg.from, content, msg.opsiReply()), {
            delayMs: 1500,
            label: 'viewonce send media'
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('viewonce', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'viewonce', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['viewonce'],
        Alias: ['vo', 'vv', 'rvo'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕧𝕚𝕖𝕨𝕠𝕟𝕔𝕖', '', '❓ Membuka Media Sekali Lihat Menjadi Media Permanen.', '❓ Reply Foto, Video, Voice Note, Atau Dokumen Sekali Lihat.'],
        proses: ['⏳ Sedang Mengunduh Media Sekali Lihat, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
