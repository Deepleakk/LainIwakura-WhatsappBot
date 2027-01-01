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
        const h = await ttsUmamusume({ teks, character: 58 })
        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: h.audio,
            mimetype: h.mimetype,
            ptt: h.ptt !== false,
            seconds: h.detik || 1
        }, msg.opsiReply ? msg.opsiReply() : {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('tts-matikanetannhauser', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'tts-matikanetannhauser', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ttsmatikanetannhauser'],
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
            '⌘ 𝕥𝕥𝕤𝕞𝕒𝕥𝕚𝕜𝕒𝕟𝕖𝕥𝕒𝕟𝕟𝕙𝕒𝕦𝕤𝕖𝕣',
            '',
            '❓ Gunakan ;;ttsmatikanetannhauser <teks> Untuk Membuat Voice Note Karakter 待兼诗歌剧 Matikane Tannhauser',
            '🎙️ Hasil Berupa Voice Note OGG Opus'
        ],
        proses: ['⏳ Sedang Membuat Voice Note, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
