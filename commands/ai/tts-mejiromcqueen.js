import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { ttsUmamusume } from '../../lib/function/tts-umamusume.js'

async function run(msg, helper) {
    const teks = (msg.args ?? []).join(' ').trim()
    if (!teks) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    await msg.react('🎙️').catch(() => {})
    try {
        const h = await ttsUmamusume({ teks, character: 13 })
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: h.audio,
            mimetype: h.mimetype,
            ptt: h.ptt !== false,
            seconds: h.detik || 1
        }, msg.opsiReply ? msg.opsiReply() : {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('tts-mejiromcqueen', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tts-mejiromcqueen', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ttsmejiromcqueen'],
        Alias: [],
        Category: ['ai'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕥𝕥𝕤𝕞𝕖𝕛𝕚𝕣𝕠𝕞𝕔𝕢𝕦𝕖𝕖𝕟',
            '',
            '❓ Gunakan ;;ttsmejiromcqueen <teks> Untuk Membuat Voice Note Karakter 目白麦昆 Mejiro Mcqueen',
            '🎙️ Hasil Berupa Voice Note OGG Opus'
        ],
        proses: ['⏳ Sedang Membuat Voice Note, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
