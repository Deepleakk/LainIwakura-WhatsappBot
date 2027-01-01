import { balasError, debugAktif, logError, logWarn } from '../../lib/handler/log.js'
import { parseStickerArgs, resolveStickerMeta, getStickerDefaults, cariStickerMessage, bukaPembungkusMedia, kirimStickerSimpanAudio } from '../../lib/function/sticker.js'
import { cariStickerPack } from '../../lib/function/sticker-pack.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let raw = (msg.args?.join(' ') ?? '').trim()

        const opts = parseStickerArgs(raw)
        const pakaiAudio = opts.aud === true
        const defaults = getStickerDefaults()
        const meta = resolveStickerMeta(opts, {
            defaults,
            fallbackAuthor: msg.senderName || msg.pushName || 'User'
        })
        const packname = meta.packname
        const author = meta.author

        let mediaMsg = msg
        if (msg.quoted) {
            mediaMsg = msg.quoted
        }

        const m = mediaMsg.message || mediaMsg.rawMessage
        if (!m) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`media nggak ketemu\n\n` + helper.help.join('\n'))
        }

        const protoMedia = bukaPembungkusMedia(m)
        const stikerSumberProto = cariStickerMessage(m)
            ?? cariStickerMessage(msg.quoted?.rawMessage)
            ?? cariStickerMessage(msg.message?.extendedTextMessage?.contextInfo?.quotedMessage)
            ?? null
        const hasImage = !!(protoMedia.imageMessage)
        const hasVideo = !!(protoMedia.videoMessage)
        const hasSticker = !!(protoMedia.stickerMessage || stikerSumberProto)
        const pack = cariStickerPack(m)
            ?? cariStickerPack(msg.quoted?.rawMessage)
            ?? protoMedia.stickerPackMessage
            ?? m.stickerPackMessage
            ?? null

        if (opts.packprem) {
            const { tandaiPremium, ringkasPack } = await import('../../lib/function/sticker-pack.js')
            if (!pack) {
                await msg.react('❌').catch(() => {})
                return msg.reply(
                    `\`-packprem\` butuh reply sticker pack · contoh: reply pack lalu \`${msg.prefix}s -packprem\``
                )
            }
            const { bersihkanPack } = await import('../../lib/function/sticker-pack.js')
            const dasar = bersihkanPack(pack) ?? pack
            try {
                const { rewrapPack } = await import('../../lib/function/sticker-pack.js')
                const baru = await rewrapPack(msg.client, pack, {})
                await msg.client.message.send(msg.from, baru)
                await msg.react('⭐').catch(() => {})
                return msg.reply(`⭐ pack dibungkus ulang · ${baru.name} · ${baru.stickers.length} stiker`)
            } catch (err) {
                logWarn(`[sticker rewrap] gagal: ${err?.message ?? err} — fallback cara lama`)
            }

            const premium = {
                ...(tandaiPremium({
                    ...dasar,
                    name: String(dasar.name ?? ''),
                    publisher: String(dasar.publisher ?? '')
                }) ?? dasar)
            }
            const hasil = await msg.client.message.send(msg.from, { stickerPackMessage: premium })
            logError('[sticker packprem]', JSON.stringify({
                jid: msg.from,
                nama: premium.name,
                author: premium.publisher,
                stiker: premium.stickers.length,
                premium: premium.stickers.filter((x) => x?.premium).length,
                id: hasil?.key?.id ?? hasil?.id ?? null
            }))
            await msg.react('⭐').catch(() => {})
            const r = ringkasPack(premium)
            return msg.reply(
                `⭐ pack jadi premium · ${r.nama || 'tanpa nama'} · ${r.premium}/${r.jumlah} stiker`
            )
        }

        if (opts.premium && !hasSticker) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `\`-premium\` butuh reply stiker · contoh: reply stiker lalu \`${msg.prefix}s -premium\``
            )
        }

        if (!hasImage && !hasVideo && !hasSticker) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `❌ Yang di-reply bukan foto/video/stiker/pack.\n\n` + helper.help.join('\n')
            )
        }

        let buffer
        try {
            const { downloadMediaBuffer } = await import('../../lib/handler/mediafetch.js')
            buffer = await downloadMediaBuffer(msg.client, mediaMsg, msg.event)
        } catch (errHelper) {
            try {
                buffer = await mediaMsg.download()
            } catch (err) {
                await msg.react('❌').catch(() => {})
                logError('sticker download media', err)
                return msg.reply(balasError(msg, 'sticker', err))
            }
        }

        if (!buffer || !buffer.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('media kosong / gagal diunduh')
        }

        const stickerType = opts.type === 'crop'
            ? 'crop'
            : (opts.type === 'circle' ? 'circle' : 'full')

        const bentukVideo = {
            mode: stickerType,
            dim: opts.cropDim ? { w: opts.cropDim.w, h: opts.cropDim.h } : null
        }
        if (opts.cropDim && !hasVideo) {
            const sharp = (await import('sharp')).default
            buffer = await sharp(buffer)
                .resize(opts.cropDim.w, opts.cropDim.h, { fit: 'cover' })
                .toBuffer()
        }

        if (pakaiAudio) {
            if (!hasVideo) {
                await msg.react('❌').catch(() => {})
                return msg.reply(
                    `\`aud\` butuh reply video yang ada audionya · contoh: \`${msg.prefix}s aud\``
                )
            }
            if (!m.videoMessage?.seconds) {
            }
        }

        const { encodeVideoToWebp, TARGET_BYTES } = await import('../../lib/function/sticker-encode.js')
        const bikinWebpVideo = async (vidBuf) => {
            const hasil = await encodeVideoToWebp(vidBuf, {
                bentuk: bentukVideo,
                onLog: (i) => {
                    if (i.percobaan > 1 || i.detik < 30) {
                        logWarn('sticker', `webp video q${i.quality} ${i.sisi}px ${i.detik}d ${i.percobaan}x encode → ${(i.est / 1024).toFixed(0)} KB (target ${(i.targetBytes / 1024).toFixed(0)} KB)`)
                    }
                }
            })
            const { tulisWatermarkSticker } = await import('../../lib/function/sticker-exif.js')
            return await tulisWatermarkSticker(hasil.buffer, { packname, author })
        }

        const { Sticker, StickerTypes } = await import('wa-sticker-formatter')
        const typeMap = {
            crop: StickerTypes.CROPPED,
            circle: StickerTypes.CIRCLE,
            full: StickerTypes.FULL
        }
        const buatStiker = async (srcBuf) => {
            if (stickerType !== 'circle') {
                const { jalankanSharp } = await import('../../lib/media/sharp-pool.js')
                const { kompresWebpSticker, TARGET_BYTES: TARGET_WEBP } = await import('../../lib/function/sticker-encode.js')
                const hasilKompres = await kompresWebpSticker(srcBuf, (o) =>
                    jalankanSharp('sharp.webpSticker', { buffer: o.buffer, size: o.size, fit: o.fit, quality: o.quality }),
                    { fit: stickerType === 'crop' ? 'cover' : 'contain', targetBytes: TARGET_WEBP }
                )
                const { tulisWatermarkSticker } = await import('../../lib/function/sticker-exif.js')
                return await tulisWatermarkSticker(hasilKompres.buffer, { packname, author })
            }
            const sticker = new Sticker(srcBuf, {
                pack: packname,
                author,
                type: StickerTypes.CIRCLE,
                quality: 80
            })
            return sticker.toBuffer()
        }

        if (!pakaiAudio && hasSticker) {
            const { jalankanSharp } = await import('../../lib/media/sharp-pool.js')
            const { kompresWebpSticker, TARGET_BYTES: TARGET_WEBP } = await import('../../lib/function/sticker-encode.js')
            const hasilKompres = await kompresWebpSticker(buffer, (o) =>
                jalankanSharp('sharp.webpSticker', { buffer: o.buffer, size: o.size, fit: o.fit, quality: o.quality }),
                { fit: stickerType === 'crop' ? 'cover' : 'contain', targetBytes: TARGET_WEBP }
            )
            const hasilResize = hasilKompres.buffer
            const { tulisWatermarkSticker } = await import('../../lib/function/sticker-exif.js')
            const stickerBuf = await tulisWatermarkSticker(hasilResize, { packname, author })
            const stikerSumber = stikerSumberProto
                ?? cariStickerMessage(mediaMsg.message)
                ?? cariStickerMessage(mediaMsg.rawMessage)
            const hasilKirim = await kirimStickerSimpanAudio(
                msg.client, msg.from, stickerBuf, stikerSumber, msg.opsiReply(),
                opts.premium ? { premium: 1 } : null
            )
            if (opts.premium) logWarn('sticker', 'stiker dikirim sebagai PREMIUM (premium: 1)')
            if (hasilKirim.audio) {
                logWarn('sticker', `stiker bersuara: audio dilampirkan${hasilKirim.segar ? ' (upload ulang)' : ' (field sumber)'}`)
            }
            await msg.react('✅').catch(() => {})
        } else if (!pakaiAudio) {
            const stickerBuf = hasVideo ? await bikinWebpVideo(buffer) : await buatStiker(buffer)
            await msg.client.message.send(msg.from, { type: 'sticker', media: stickerBuf }, msg.opsiReply())
            await msg.react('✅').catch(() => {})
        } else {
            const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises')
            const { tmpdir } = await import('node:os')
            const { join } = await import('node:path')
            const { ffmpeg, ffmpegPath } = await import('../../lib/function/ffmpeg-setup.js')
            const { uploadMedia, fieldMedia } = await import('../../lib/function/proto-media.js')
            const ffbinAda = ffmpegPath || 'ffmpeg (PATH)'

            const dir = await mkdtemp(join(tmpdir(), 's-aud-'))
            try {
                const vidPath = join(dir, 'in.mp4')
                const audPath = join(dir, 'out.ogg')
                await writeFile(vidPath, buffer)

                const MAKS_DETIK = 30
                let detik = Math.round(Number(m?.videoMessage?.seconds) || 0)
                if (!detik || detik < 1) {
                    try {
                        const info = await new Promise((res, rej) =>
                            ffmpeg.ffprobe(vidPath, (e, d) => e ? rej(e) : res(d)))
                        detik = Math.round(Number(info?.format?.duration) || 0)
                    } catch { }
                }
                if (!detik || detik < 1) detik = 1
                if (detik > MAKS_DETIK) detik = MAKS_DETIK

                const hasilWebp = await encodeVideoToWebp(buffer, { bentuk: bentukVideo })
                let stickerBuf = hasilWebp.buffer
                if (!stickerBuf.length) throw new Error('ffmpeg gagal bikin webp stiker')

                {
                    const { tulisWatermarkSticker } = await import('../../lib/function/sticker-exif.js')
                    stickerBuf = await tulisWatermarkSticker(stickerBuf, { packname, author })
                }

                await new Promise((res, rej) => {
                    ffmpeg(vidPath)
                        .noVideo()
                        .audioCodec('libopus')
                        .audioChannels(1)
                        .audioFrequency(48000)
                        .audioBitrate('48k')
                        .toFormat('ogg')
                        .duration(30)          // batas atas: 30 detik
                        .on('error', rej)
                        .on('end', res)
                        .save(audPath)
                })
                const audioBuf = await readFile(audPath)
                if (!audioBuf?.length) throw new Error('audio hasil ekstrak kosong (video tanpa audio?)')

                const upSticker = await uploadMedia(msg.client, stickerBuf, { type: 'sticker', mimetype: 'image/webp' })
                const upAudio = await uploadMedia(msg.client, audioBuf, { type: 'audio', mimetype: 'audio/ogg; codecs=opus' })

                let w, h
                try {
                    const { jalankanSharp } = await import('../../lib/media/sharp-pool.js')
                    const md = await jalankanSharp('sharp.metadata', { buffer: stickerBuf })
                    w = md.width; h = md.height
                } catch { }

                const stickerMessage = {
                    ...fieldMedia(upSticker, {
                        mimetype: 'image/webp',
                        isAnimated: true,
                        width: w,
                        height: h,
                        stickerSentTs: Date.now()
                    }),
                    audioMessage: fieldMedia(upAudio, {
                        mimetype: 'audio/ogg; codecs=opus',
                        ptt: true,
                        seconds: detik
                    }),
                    audio: 'audioMessage'
                }

                await msg.client.message.send(msg.from, { stickerMessage }, msg.opsiReply())
                await msg.react('✅').catch(() => {})
            } finally {
                await rm(dir, { recursive: true, force: true }).catch(() => {})
                void ffbinAda
            }
        }
} catch (err) {
    if (debugAktif()) logError('sticker', err)
    await msg.react('❌').catch(() => {})
    await msg.reply(balasError(msg, 'sticker', err)).catch(() => {})
}
}

async function runAuto(msg, helper) {
    return run(msg, helper)
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['sticker'],
        Alias: ['stc', 's'],
        Category: ['canvas'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 \ud835\uddff\ud835\udd57\ud835\udd62\ud835\udd54\ud835\udd5c\ud835\udd56\ud835\udd63',
            '',
            '\u2753 Reply Media Lalu Gunakan ;;sticker Untuk Membuat Stiker',
            '\ud83d\udcd0 Sub Command: crop, packname, premium, aud, packprem',
            '\u2702\ufe0f Gabungkan Sub Command Dengan Titik Dua, Contoh ;;sticker crop:premium'
        ],
        subCommand: ['-crop', '-crop720x720', '-packname[Nama|Author]', '-premium', '-aud', '-packprem', '-crop:premium'],
        proses: ['\u23f3 Sedang Membuat Stiker, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}
