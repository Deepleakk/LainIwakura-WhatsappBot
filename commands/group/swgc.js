
import crypto from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile, readFile, unlink } from 'node:fs/promises'
import { ffmpeg } from '../../lib/function/ffmpeg-setup.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { pisahTeksWarna } from '../../lib/handler/sw-color.js'
import { jalankanMedia } from '../../lib/function/media-jalan.js'

const convertToOpusOgg = async (inputBuffer) => {
    const id = crypto.randomBytes(6).toString('hex')
    const inPath = join(tmpdir(), `swgc-in-${id}`)
    const outPath = join(tmpdir(), `swgc-out-${id}.ogg`)
    await writeFile(inPath, inputBuffer)
    try {
        return await new Promise((resolve, reject) => {
            ffmpeg(inPath)
                .noVideo()
                .audioChannels(1)
                .audioFrequency(16000)
                .audioCodec('libopus')
                .audioBitrate('32k')
                .outputOptions(['-avoid_negative_ts', 'make_zero'])
                .format('ogg')
                .save(outPath)
                .on('end', () => readFile(outPath).then(resolve, reject))
                .on('error', reject)
        })
    } finally {
        unlink(inPath).catch(() => {})
        unlink(outPath).catch(() => {})
    }
}

const getDurationSeconds = (buffer) => new Promise((resolve) => {
    const id = crypto.randomBytes(6).toString('hex')
    const p = join(tmpdir(), `swgc-dur-${id}`)
    writeFile(p, buffer)
        .then(() => {
            ffmpeg.ffprobe(p, (err, data) => {
                unlink(p).catch(() => {})
                const sec = Number(data?.format?.duration)
                resolve(Number.isFinite(sec) ? Math.max(1, Math.round(sec)) : 1)
            })
        })
        .catch(() => resolve(1))
})

const generateWaveform = (len = 64) => {
    const arr = new Uint8Array(len)
    for (let i = 0; i < len; i++) arr[i] = Math.floor(20 + Math.random() * 60)
    return arr
}

function resolveTargetMedia(target) {
    if (!target) return { raw: {}, mime: '', kind: null }
    const m = target.message || {}
    const doc = m.documentMessage || m.documentWithCaptionMessage?.message?.documentMessage
    const img = m.imageMessage
    const vid = m.videoMessage
    const aud = m.audioMessage

    const raw = img || vid || aud || doc || m[target.type] || {}
    let mime = raw.mimetype || raw.mimeType || ''

    let kind = null
    if (img) kind = 'image'
    else if (vid) kind = 'video'
    else if (aud) kind = 'audio'
    else if (doc) {
        if (mime.startsWith('image/')) kind = 'image'
        else if (mime.startsWith('video/')) kind = 'video'
        else if (mime.startsWith('audio/')) kind = 'audio'
    } else if (mime.startsWith('image/')) kind = 'image'
    else if (mime.startsWith('video/')) kind = 'video'
    else if (mime.startsWith('audio/')) kind = 'audio'

    if (!kind && raw.fileName) {
        const ext = String(raw.fileName).split('.').pop()?.toLowerCase()
        if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext)) {
            kind = 'video'
            if (!mime) mime = 'video/mp4'
        } else if (['jpg', 'jpeg', 'png'].includes(ext)) {
            kind = 'image'
            if (!mime) mime = 'image/jpeg'
        } else if (['mp3', 'wav', 'ogg', 'm4a', 'opus'].includes(ext)) {
            kind = 'audio'
            if (!mime) mime = 'audio/ogg'
        }
    }

    return { raw, mime, kind }
}

const spreadMedia = (media, extra = {}) => ({
    url: media.url,
    directPath: media.directPath,
    mediaKey: media.mediaKey,
    fileSha256: media.fileSha256,
    fileEncSha256: media.fileEncSha256,
    fileLength: media.fileLength,
    mediaKeyTimestamp: media.mediaKeyTimestamp,
    mimetype: media.mimetype,
    ...extra
})

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const caption = msg.args.join(' ').trim()
        const target = msg.quoted || msg
        const { raw, mime, kind } = resolveTargetMedia(target)

        let inner

        if (kind) {
            let buffer = await withRetry(() => target.download(), {
                delayMs: 1500,
                label: 'swgcv2 download media'
            })
            if (!buffer?.length || buffer.length < 10) throw new Error('Buffer media kosong')

            const finalCaption = caption || raw.caption || ''
            const uploadType = kind === 'video' ? 'video' : (kind === 'audio' ? 'audio' : 'image')
            let uploadMime = mime || (uploadType === 'video' ? 'video/mp4' : (uploadType === 'audio' ? 'audio/ogg' : 'image/jpeg'))

            let seconds = 0
            let waveform = null
            if (kind === 'audio') {
                buffer = await convertToOpusOgg(buffer)
                seconds = await getDurationSeconds(buffer)
                waveform = generateWaveform()
                uploadMime = 'audio/ogg; codecs=opus'
            }

            const media = await withRetry(() => msg.client.message.upload(buffer, {
                type: uploadType,
                mimetype: uploadMime
            }), {
                delayMs: 1500,
                label: 'swgcv2 media upload'
            })

            if (kind === 'video') {
                inner = { videoMessage: spreadMedia(media, { caption: finalCaption }) }
            } else if (kind === 'audio') {
                inner = {
                    audioMessage: spreadMedia(media, {
                        mimetype: 'audio/ogg; codecs=opus',
                        ptt: true,
                        seconds,
                        waveform
                    })
                }
            } else {
                inner = { imageMessage: spreadMedia(media, { caption: finalCaption }) }
            }
        } else {
            const quotedRaw = msg.quoted?.message?.[msg.quoted?.type]
            const mentah = String(msg.text ?? '').trim()
                || caption
                || quotedRaw?.conversation
                || quotedRaw?.extendedTextMessage?.text
                || ''

            const { teks, color, warnaSalah } = pisahTeksWarna(mentah)
            if (warnaSalah) {
                await msg.react('❌').catch(() => {})
                return msg.reply(
                    `❌ ${warnaSalah}\n\n` +
                    `Contoh: \`${msg.prefix}swgc halo semua | #ff0000\`\n` +
                    `_Kalau cuma mau teks biasa (tanpa warna), jangan pakai \`|\`._`
                )
            }

            if (!teks) {
                await msg.react('❓').catch(() => {})
                return msg.reply(
                    `swgc — status ke grup\n` +
                    `media: kirim/reply foto/video/voice + \`${msg.prefix}swgc [caption]\`\n` +
                    `teks: \`${msg.prefix}swgc teks\` · warna: \`${msg.prefix}swgc teks | #ff0000\``
                )
            }

            if (color) {
                const png = await withRetry(
                    () => jalankanMedia('lib/handler/sw-color.js', 'renderStatusTeks', [teks, color], { timeoutMs: 60000 }),
                    { delayMs: 1200, label: 'swgc render status warna' }
                )
                const media = await withRetry(() => msg.client.message.upload(png, {
                    type: 'image',
                    mimetype: 'image/png'
                }), { delayMs: 1500, label: 'swgc upload status warna' })
                inner = { imageMessage: spreadMedia(media, { caption: teks }) }
            } else {
                inner = { extendedTextMessage: { text: teks } }
            }
        }

        await withRetry(() => msg.client.message.send(msg.from, {
            groupStatusMessageV2: { message: inner }
        }), {
            delayMs: 1500,
            label: 'swgcv2 send message'
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('swgcv2', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'swgcv2', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['swgc'],
        Alias: ['swgcv2', 'statustogroup', 'swgrup', 'swgroup'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 swgc',
            '',
            '\u2753 Gunakan ;;swgc Untuk Mengambil Status Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
