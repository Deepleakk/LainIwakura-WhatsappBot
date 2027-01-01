import crypto from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFile, readFile, unlink } from 'node:fs/promises'
import { ffmpeg } from '../../lib/function/ffmpeg-setup.js'
import { getAll } from '../../lib/handler/lid-cache.js'
import { getConfig } from '../../lib/handler/session-config.js'
import {
    parseSwArgs, probeVideo, trimVideo, splitVideo, extractFrames, dedupeFrames,
    delayMs, sleep, STATUS_LIMIT_SECONDS
} from '../../lib/handler/sw-split.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { pisahTeksWarna } from '../../lib/handler/sw-color.js'
import { jalankanMedia } from '../../lib/function/media-jalan.js'
import { normalisasiVideo } from '../../lib/function/convert-media.js'

const VO_MIME = 'audio/ogg; codecs=opus'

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

function allRecipients() {
    const seen = new Set(), out = []
    for (const e of getAll()) {
        const lid = String(e?.lid ?? '').replace(/[^0-9]/g, '')
        if (!lid) continue
        const jid = `${lid}@lid`
        if (!seen.has(jid)) { seen.add(jid); out.push(jid) }
    }
    return out
}

function swSettings() {
    const S = getConfig()?.ConfigBot?.Settings ?? {}
    const num = (v, def) => (Number(v) > 0 ? Number(v) : def)
    return {
        maxSeconds: num(S.SwbotMaxSeconds, STATUS_LIMIT_SECONDS),
        frameFps: num(S.SwbotFrameFps, 1),
        frameMax: num(S.SwbotFrameMax, 600),
        frameDedupe: S.SwbotFrameDedupe === true,
        delayMin: Number.isFinite(Number(S.SwbotDelayMin)) ? Number(S.SwbotDelayMin) : 1000,
        delayMax: Number.isFinite(Number(S.SwbotDelayMax)) ? Number(S.SwbotDelayMax) : 2000
    }
}

const jedaUpload = (st) => delayMs(st.delayMin, st.delayMax)

const convertToOpusOgg = async (inputBuffer) => {
    const id = crypto.randomBytes(6).toString('hex')
    const inPath = join(tmpdir(), `swbot-in-${id}`)
    const outPath = join(tmpdir(), `swbot-out-${id}.ogg`)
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
    const p = join(tmpdir(), `swbot-dur-${id}`)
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

function normalisasiJidTag(token) {
    const v = String(token ?? '').trim().replace(/^@/, '')
    if (!v) return ''
    if (/@/.test(v)) return /@(lid|g\.us|s\.whatsapp\.net)$/i.test(v) ? v : `${v.split('@')[0]}@s.whatsapp.net`
    if (/^\d{6,}$/.test(v)) return v.length >= 14 ? `${v}@lid` : `${v}@s.whatsapp.net`
    return ''
}

function parseSwFlags(mentah) {
    const s = String(mentah ?? '')
    const reBlok = /(?:^|\s)(-[a-z]+(?:\([^)]*\))?(?::[a-z]+(?:\([^)]*\))?)*)\s*$/i
    const m = reBlok.exec(s)
    let caption = s
    const out = {
        normalize: false,
        mode: 'none',
        seconds: 0,
        fps: 0,
        dedupe: false,
        color: null,
        tags: []
    }
    if (m) {
        caption = s.slice(0, m.index).trim()
        const rantai = m[1].replace(/^-+/, '')
        const bagian = rantai.split(/:(?=[a-z])/i)
        for (const b of bagian) {
            const pm = /^([a-z]+)(?:\(([^)]*)\))?$/i.exec(b.trim())
            if (!pm) continue
            const k = pm[1].toLowerCase()
            const arg = String(pm[2] ?? '').trim()
            if (k === 'normalize' || k === 'n') {
                out.normalize = true
            } else if (k === 'split' || k === 's') {
                out.mode = 'split'
                const sm = /^(\d+)/.exec(arg)
                if (sm) out.seconds = Math.max(5, Number(sm[1]))
            } else if (k === 'splitframe' || k === 'sf') {
                out.mode = 'frame'
                const fm = /(\d+)\s*fps/i.exec(arg) || /^(\d+)$/.exec(arg)
                if (fm) out.fps = Math.max(1, Number(fm[1]))
                if (/dedupe/i.test(arg)) out.dedupe = true
            } else if (k === 'background' || k === 'bg') {
                if (arg) out.color = arg.startsWith('#') ? arg : `#${arg}`
            } else if (k === 'tag') {
                for (const item of arg.split(/[,\s]+/)) {
                    const j = normalisasiJidTag(item)
                    if (j) out.tags.push(j)
                }
            }
        }
    }
    return { ...out, caption }
}

async function kirimNotifTagStatus(client, sent, tags) {
    if (!sent?.key?.id || !tags?.length) return
    const keyStatus = {
        remoteJid: 'status@broadcast',
        fromMe: true,
        id: sent.key.id
    }
    for (const jid of [...new Set(tags)]) {
        try {
            const protoTag = jid.endsWith('@g.us')
                ? { groupStatusMentionMessage: { message: { protocolMessage: { key: keyStatus, type: 25 } } } }
                : { statusMentionMessage: { message: { protocolMessage: { key: keyStatus, type: 25 } } } }
            await client.message.send(jid, protoTag, {}).catch(() => {})
        } catch {}
    }
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const recipients = allRecipients()
        if (!recipients.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('❌ lid-cache kosong — tidak ada target untuk status.')
        }

        const ambilMention = (t) => {
            const daftar = []
            const m = String(t ?? '').match(/\|\s*mention\s+([^|]+)/i)
            let teks = String(t ?? '')
            if (m) {
                for (const bagian of m[1].split(/[,\s]+/)) {
                    const j = normalisasiJidTag(bagian)
                    if (j) daftar.push(j)
                }
                teks = teks.replace(/\|\s*mention\s+[^|]+/i, '').replace(/[ \t]{2,}/g, ' ').trim()
            }
            const unik = [...new Set(daftar)]
            const grup = unik.filter(j => /@g\.us$/i.test(j)).map(j => ({ groupJid: j, groupSubject: '' }))
            const users = unik.filter(j => !/@g\.us$/i.test(j))
            return { teks, mentions: users, groupMentions: grup }
        }

        const mentahAwal = String(msg.text ?? '').trim() || (msg.args ?? []).join(' ')
        const pra = ambilMention(mentahAwal)
        const swFlag = parseSwFlags(pra.teks)
        const argsBersih = swFlag.caption.split('\n')[0].trim().split(/\s+/).filter(Boolean)
        const splitLama = parseSwArgs(argsBersih)

        const modeSplit = swFlag.mode !== 'none' ? swFlag.mode : splitLama.mode
        const splitDetik = swFlag.seconds || splitLama.seconds || 0
        const splitFps = swFlag.fps || splitLama.fps || 0
        const splitDedupe = swFlag.dedupe || splitLama.dedupe
        const mauNormalize = swFlag.normalize
        const caption = swFlag.mode !== 'none' || swFlag.normalize || swFlag.color || swFlag.tags.length
            ? swFlag.caption
            : splitLama.caption

        const tagUsers = swFlag.tags.filter(j => !/@g\.us$/i.test(j))
        const tagGroups = swFlag.tags.filter(j => /@g\.us$/i.test(j)).map(j => ({ groupJid: j, groupSubject: '' }))
        const mentionAwal = [...new Set([...pra.mentions, ...tagUsers])]
        const grupMentionAwal = [...pra.groupMentions, ...tagGroups]

        const target = msg.quoted || msg
        const { raw, mime, kind } = resolveTargetMedia(target)

        if (modeSplit !== 'none' && kind !== 'video') {
            await msg.react('❓').catch(() => {})
            const kedetek = kind === 'image' ? 'FOTO'
                : kind === 'audio' ? 'AUDIO / VOICE NOTE'
                : 'GA ADA MEDIA (hanya teks)'
            return msg.reply(
                `❓ *\`-split\` butuh VIDEO* — media yang terdeteksi: *${kedetek}*\n\n` +
                `Contoh:\n` +
                `Reply ke *VIDEO* → \`${msg.prefix}swbot <caption> -split(30s):normalize\``
            )
        }

        const semuaTag = [...mentionAwal, ...grupMentionAwal.map(g => g.groupJid)]
        const buatCtxMedia = () => {
            if (!semuaTag.length) return undefined
            return {
                ...(mentionAwal.length ? { mentionedJid: mentionAwal } : {}),
                ...(grupMentionAwal.length ? { groupMentions: grupMentionAwal } : {}),
                statusMentions: semuaTag,
                statusMentionSources: semuaTag
            }
        }

        if (kind) {
            const buffer = await withRetry(() => target.download(), {
                delayMs: 1500,
                label: 'swbot download media'
            })
            if (!buffer?.length || buffer.length < 10) throw new Error('Buffer media kosong atau gagal di-download.')
            const finalCaption = caption || raw.caption || ''
            let content, typeName

            if (kind === 'audio') {
                typeName = 'Voice Status'
                const voice = (/^audio\/ogg/i.test(mime) && /opus/i.test(mime))
                    ? buffer
                    : await convertToOpusOgg(buffer)
                const seconds = await getDurationSeconds(voice)
                const ctxM = buatCtxMedia()
                content = {
                    type: 'audio', media: voice, mimetype: VO_MIME, ptt: true,
                    seconds, waveform: generateWaveform(),
                    ...(ctxM ? { contextInfo: ctxM } : {})
                }
            } else if (kind === 'video') {
                typeName = 'Video'
                const st = swSettings()
                let sumberVideo = buffer
                if (mauNormalize) {
                    const norm = await normalisasiVideo(buffer)
                    if (norm?.buffer?.length) sumberVideo = norm.buffer
                }
                const durasi = await probeVideo(sumberVideo)
                const cap = finalCaption

                if (modeSplit === 'frame') {
                    const fps = splitFps || st.frameFps
                    const pakaiDedupe = splitDedupe === true || st.frameDedupe === true
                    const { frames, total, dipotong } = await withRetry(
                        () => extractFrames(sumberVideo, { fps, max: st.frameMax }),
                        { delayMs: 1200, label: 'swbot extract frame' }
                    )
                    const unik = pakaiDedupe ? await dedupeFrames(frames) : frames
                    if (!unik.length) throw new Error('Tidak ada frame yang bisa diambil dari video ini.')
                    let gagal = 0
                    let errTerakhir = ''
                    for (let i = 0; i < unik.length; i++) {
                        const isi = { type: 'image', media: unik[i].buffer, mimetype: 'image/jpeg', caption: i === 0 ? cap : '' }
                        try {
                            const s = await withRetry(() => msg.client.status.send({ content: isi, recipients }), { delayMs: 1500, label: 'swbot frame send' })
                            if (i === 0 && semuaTag.length) await kirimNotifTagStatus(msg.client, s, semuaTag)
                        } catch (err) { gagal++; errTerakhir = err?.message ?? String(err); logError('swbot-frame', err) }
                        if (i < unik.length - 1) await sleep(jedaUpload(st))
                    }
                    await msg.react(gagal ? '⚠️' : '✅').catch(() => {})
                    return msg.reply(
                        `✅ *Status frame selesai*\n🎞️ *Terkirim:* ${unik.length - gagal}/${unik.length}` +
                        (gagal ? ` _(gagal ${gagal}: ${errTerakhir.slice(0, 80)})_` : '') +
                        `\n👥 *Target:* ${recipients.length} kontak`
                    )
                }

                const perBagian = splitDetik || st.maxSeconds
                let bagian
                let multi = false
                if (modeSplit === 'split' && durasi > perBagian + 1) {
                    bagian = await withRetry(
                        () => splitVideo(sumberVideo, perBagian, durasi),
                        { delayMs: 1200, label: 'swbot split video' }
                    )
                    multi = bagian.length > 1
                } else {
                    const potong = durasi > st.maxSeconds + 1
                        ? await withRetry(() => trimVideo(sumberVideo, st.maxSeconds), { delayMs: 1200, label: 'swbot trim video' })
                        : sumberVideo
                    bagian = [potong]
                }

                let gagal = 0
                let errTerakhir = ''
                const ctxM = buatCtxMedia()
                for (let i = 0; i < bagian.length; i++) {
                    const capt = multi ? `${cap ? cap + ' ' : ''}(${i + 1}/${bagian.length})`.trim() : cap
                    const isi = {
                        type: 'video', media: bagian[i], mimetype: mime || 'video/mp4', caption: capt,
                        ...(ctxM ? { contextInfo: ctxM } : {})
                    }
                    try {
                        const s = await withRetry(() => msg.client.status.send({ content: isi, recipients }), { delayMs: 1500, label: 'swbot video send' })
                        if (i === 0 && semuaTag.length) await kirimNotifTagStatus(msg.client, s, semuaTag)
                    } catch (err) { gagal++; errTerakhir = err?.message ?? String(err); logError('swbot-split', err) }
                    if (i < bagian.length - 1) await sleep(jedaUpload(st))
                }
                await msg.react(gagal ? '⚠️' : '✅').catch(() => {})
                return msg.reply(
                    `✅ *Status video ${multi ? `${bagian.length} bagian ` : ''}selesai*\n` +
                    `🎬 *Terkirim:* ${bagian.length - gagal}/${bagian.length}` +
                    (gagal ? ` _(gagal ${gagal}: ${errTerakhir.slice(0, 80)})_` : '') +
                    `\n📝 *Caption:* ${cap || '_(kosong)_'}\n👥 *Target:* ${recipients.length} kontak`
                )
            } else {
                typeName = 'Gambar'
                const ctxM = buatCtxMedia()
                content = {
                    type: 'image', media: buffer, mimetype: mime || 'image/jpeg', caption: finalCaption,
                    ...(ctxM ? { contextInfo: ctxM } : {})
                }
            }

            const sent = await withRetry(() => msg.client.status.send({ content, recipients }), {
                delayMs: 1500,
                label: 'swbot status send'
            })
            if (semuaTag.length) await kirimNotifTagStatus(msg.client, sent, semuaTag)

            await msg.react('✅').catch(() => {})
            return msg.reply(
                `✅ *Status berhasil diposting!*\n🎙️ *Tipe:* ${typeName}\n` +
                (kind !== 'audio' ? `📝 *Caption:* ${finalCaption || '_(kosong)_'}\n` : '') +
                `👥 *Target:* ${recipients.length} kontak`
            )
        }

        const quotedRaw = msg.quoted?.message?.[msg.quoted?.type]
        const teksMentah = String(caption || quotedRaw?.conversation || quotedRaw?.extendedTextMessage?.text || '').trim()
        const { teks: mentah, mentions: mentionSisa } = ambilMention(teksMentah)

        const { teks: teksStatus, color: colorDariTeks, warnaSalah } = pisahTeksWarna(mentah)
        const color = swFlag.color ?? splitLama.color ?? colorDariTeks
        if (warnaSalah) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`❌ ${warnaSalah}\nContoh: \`${msg.prefix}swbot halo semua -bg(#ff0000)\``)
        }

        if (teksStatus) {
            const BG_DEFAULT = process.env.SWBOT_DEFAULT_BG || '#1e6fd9'
            const mentions = [...new Set([...mentionAwal, ...mentionSisa])]
            const groupMentions = grupMentionAwal
            const penanda = mentions.map(j => '@' + String(j).split('@')[0]).join(' ')
            const teksNative = penanda ? `${teksStatus}\n\n${penanda}` : teksStatus
            const gabungTag = [...mentions, ...groupMentions.map(g => g.groupJid)]
            const ctxInfo = {
                ...(mentions.length ? { mentionedJid: mentions } : {}),
                ...(groupMentions.length ? { groupMentions } : {}),
                ...(gabungTag.length ? { statusMentions: gabungTag, statusMentionSources: gabungTag } : {})
            }
            const adaCtx = Object.keys(ctxInfo).length > 0

            if (groupMentions.length) {
                try {
                    const { getGroup } = await import('../../lib/handler/groupfetch.js')
                    for (const gm of groupMentions) {
                        const g = getGroup(gm.groupJid)
                        gm.groupSubject = String(g?.Subject ?? g?.GroupName ?? '').trim()
                    }
                } catch {}
                if (groupMentions.some(gm => !gm.groupSubject)) {
                    try {
                        for (const gm of groupMentions) {
                            if (gm.groupSubject) continue
                            const meta = await msg.client.group.queryGroupMetadata(gm.groupJid)
                            gm.groupSubject = String(meta?.subject ?? '').trim() || gm.groupJid.split('@')[0]
                        }
                    } catch {}
                }
            }

            const warnaPakai = color || BG_DEFAULT
            const keArgb = (hex) => {
                const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim())
                const rgb = m ? parseInt(m[1], 16) : 0x1e6fd9
                return ((0xff << 24) | rgb) >>> 0
            }
            const { teksKontras } = await import('../../lib/handler/sw-color.js')
            const fg = keArgb(teksKontras(warnaPakai))

            const sent = await withRetry(() => msg.client.status.send({
                content: { extendedTextMessage: {
                    text: teksNative,
                    backgroundArgb: keArgb(warnaPakai),
                    textArgb: fg,
                    font: 1,
                    ...(adaCtx ? { contextInfo: ctxInfo } : {})
                } },
                recipients
            }), { delayMs: 1500, label: 'swbot status teks native' })
            if (gabungTag.length) await kirimNotifTagStatus(msg.client, sent, gabungTag)

            await msg.react('✅').catch(() => {})
            return msg.reply(
                `✅ *Status teks diposting (native WA)!*\n` +
                `📝 "${teksStatus}"\n` +
                `🎨 background: ${warnaPakai}\n` +
                `👥 *Target:* ${recipients.length} kontak` +
                (gabungTag.length ? `\n🔔 tag: ${gabungTag.join(', ')}` : '')
            )
        }

        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    } catch (err) {
        if (debugAktif()) logError('swbot', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'swbot', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['swbot'],
        Alias: [],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕤𝕨𝕓𝕠𝕥',
            '',
            '❓ Reply Media Foto, Video, Atau Audio Lalu Kirim Kembali Command <prefix>swbot',
            '',
            '📦 Subcommand',
            '  -normalize/n (Normalisasi Video)',
            '  -split/s (Memotong Panjang Video)',
            '  -splitframe/sf (Mengubah Setiap Frame Menjadi Foto)',
            '  -background/bg (Background Caption)',
            '  -tag (Menyebut Grub Atau Nomor)',
            '',
            '❓ Cara Pakai',
            '  <prefix>swbot <caption> -split(30s):normalize:tag(jidgc, nomor)'
        ],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
