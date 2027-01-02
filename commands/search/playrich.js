import { readFile } from 'node:fs/promises'
import { cariLagu as cariLaguYt, cariVideo as cariVideoYt, unduhAudio } from '../../lib/function/ytsource.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { pathAset } from '../../lib/function/asset.js'

const fmtDur = (s) => {
    const n = Math.floor(Number(s) || 0)
    const m = Math.floor(n / 60)
    const detik = n % 60
    return `${m}:${String(detik).padStart(2, '0')}`
}

async function cariLagu(query) {
    const hasil = await cariLaguYt(query, { limit: 1 })
    const v = hasil[0]
    if (!v?.videoId) throw new Error(`tidak ada hasil buat "${query}"`)
    return { title: v.title || query, id: v.videoId, duration: v.seconds || 0, channel: v.author || '', viewCount: '' }
}

async function unduhLagu(id) {
    const hasil = await unduhAudio(id)
    if (!hasil?.buffer?.length) throw new Error('buffer audio kosong')
    return hasil.buffer
}

async function modeLagu(msg, arg, helper) {
    let pakaiFallback = false
    if (/(^|\s)(audio|fallback)(\s|$)/i.test(arg) && !arg.includes('|')) {
        pakaiFallback = true
        arg = arg.replace(/(^|\s)(audio|fallback)(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim()
    }

    const [bagianKueri, ...sisa] = arg.split('|')
    const query = (bagianKueri ?? '').trim()
    const judulKartu = sisa.join('|').trim()
    if (!query) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }

    await msg.reply(helper.proses[0].replace('<query>', query))
    const lagu = await cariLagu(query)
    const audio = await unduhLagu(lagu.id)

    const { RichForward } = await import('../../lib/function/richforward.js')
    const cover = await readFile(pathAset('landscape1'))

    const rich = new RichForward(msg.client, { title: 'Lain Iwakura' })
    rich.addImage(cover, { alt: 'Cover' })
    rich.addAudio(audio, { alt: lagu.title, gaya: 'v2', mimetype: 'audio/mpeg' })
    rich.addText(
        `🎵 *${judulKartu || lagu.title}*` +
        (lagu.channel ? `\n👤 ${lagu.channel}` : '') +
        (lagu.duration ? `\n⏱ ${fmtDur(lagu.duration)}` : '') +
        `\n🔗 https://youtu.be/${lagu.id}`
    )
    await rich.send(msg.from, msg.opsiReply())

    if (pakaiFallback) {
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: audio,
            mimetype: 'audio/mpeg',
            seconds: Math.max(1, Math.floor(Number(lagu.duration) || 1)),
            ptt: false
        }, msg.opsiReply()).catch((err) => logError('playrich fallback audio', err))
    }

    await msg.react('✅').catch(() => {})
}

async function modeReplyAudio(msg, sumber, audioReply, arg, helper) {
    let buf
    try {
        buf = await sumber.download()
    } catch {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.gagalUnduh.join('\n'))
    }
    if (!buf?.length) {
        await msg.react('❌').catch(() => {})
        return msg.reply(helper.audioKosong.join('\n'))
    }

    let argSisa = arg
    let pakaiFallback = false
    if (/(^|\s)(audio|fallback)(\s|$)/i.test(argSisa) && !argSisa.includes('|')) {
        pakaiFallback = true
        argSisa = argSisa.replace(/(^|\s)(audio|fallback)(\s|$)/gi, ' ').replace(/\s+/g, ' ').trim()
    }

    const [judulArg, ...sisa] = argSisa.split('|')
    const judul = (judulArg ?? '').trim() || 'Audio'
    const deskripsi = sisa.join('|').trim() || ''
    const modeDokumen = /(^|\s)(dokumen|document|doc)(\s|$)/i.test(argSisa) && !argSisa.includes('|')

    const { kirimMuse, kirimRichDokumen } = await import('../../lib/function/richforward.js')

    if (modeDokumen) {
        let cover = null
        try {
            const thumb = msg.quoted?.message?.documentMessage?.jpegThumbnail
            if (thumb?.length) cover = Buffer.from(thumb)
        } catch {}
        await kirimRichDokumen(msg.client, msg.from, {
            audio: buf,
            cover,
            mimetype: audioReply.mimetype || 'audio/ogg; codecs=opus',
            judul: judul === 'Audio' ? 'Audio' : judul,
            subjudul: deskripsi,
            quoted: msg.key
        })
        await msg.react('✅').catch(() => {})
        return
    }

    await kirimMuse(msg.client, msg.from, {
        audio: buf,
        mimetype: audioReply.mimetype || 'audio/mpeg',
        judul,
        deskripsi,
        quoted: msg.key
    })

    if (pakaiFallback) {
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: buf,
            mimetype: audioReply.mimetype || 'audio/mpeg',
            ptt: audioReply.ptt === true,
            seconds: audioReply.seconds
        }, msg.opsiReply()).catch((err) => logError('playrich fallback audio', err))
    }

    await msg.react('✅').catch(() => {})
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const sumber = msg.quoted ?? msg
        const media = sumber?.message ?? sumber?.rawMessage ?? {}
        const audioReply = media.audioMessage
        const arg = (msg.args ?? []).join(' ').trim()

        if (!audioReply) {
            if (!arg) {
                await msg.react('❌').catch(() => {})
                return msg.reply(helper.help.join('\n'))
            }
            return await modeLagu(msg, arg, helper)
        }

        return await modeReplyAudio(msg, sumber, audioReply, arg, helper)
    } catch (err) {
        if (debugAktif()) logError('playrich', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'playrich', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['playrich'],
        Alias: ['prich', 'musecard', 'richaudio'],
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
            '⌘ 𝕡𝕝𝕒𝕪𝕣𝕚𝕔𝕙',
            '',
            '❓ Mengubah Lagu Menjadi Kartu Dengan Foto Dan Pemutar.',
            '❓ Sub Command: Audio. Fallback. Dokumen',
            '❓ Format Judul Kartu: Query | Judul Kartu'
        ],
        gagalUnduh: ['⚠️ Audio Gagal Diunduh!', 'Silakan Coba Lagi.'],
        audioKosong: ['⚠️ Audio Kosong.'],
        proses: ['⏳ Sedang Mengunduh "<query>", Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}