import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { keOpusOgg } from '../../lib/function/tts-umamusume.js'

const API = 'https://api-cloud.my.id/tts/zeta'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function run(msg, helper) {
    const teks = (msg.args ?? []).join(' ').trim()
        || String(msg.quoted?.text || msg.quoted?.caption || '').trim()
    if (!teks) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    await msg.react('🎙️').catch(() => {})
    try {
        const res = await axios.get(API, {
            params: { text: teks.slice(0, 500), apikey: API_KEY },
            responseType: 'arraybuffer',
            timeout: 60000,
            validateStatus: () => true
        })
        const ct = String(res.headers?.['content-type'] ?? '').toLowerCase()
        const buf = Buffer.from(res.data ?? [])
        if (res.status !== 200 || !buf.length) {
            let pesan = `HTTP ${res.status}`
            try { const j = JSON.parse(buf.toString('utf8')); pesan = j.error || j.message || pesan } catch { /* raw */ }
            throw new Error(pesan)
        }
        if (ct.includes('json') || ct.includes('text')) {
            let pesan = 'respons bukan audio'
            try { const j = JSON.parse(buf.toString('utf8')); pesan = j.error || j.message || pesan } catch { /* raw */ }
            throw new Error(pesan)
        }

        let audio = buf
        let mimetype = ct.startsWith('audio/') ? ct.split(';')[0] : 'audio/mpeg'
        let ptt = false
        let seconds = 1
        try {
            const ogg = await keOpusOgg(buf)
            audio = ogg.ogg
            mimetype = 'audio/ogg; codecs=opus'
            ptt = true
            seconds = ogg.detik || 1
        } catch { /* kirim mp3 apa adanya */ }

        await msg.client.message.send(msg.from, {
            type: 'audio',
            media: audio,
            mimetype,
            ptt,
            seconds
        }, msg.opsiReply ? msg.opsiReply() : {})
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ttszeta', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ttszeta', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ttszeta'],
        Alias: ['zeta', 'ttsz'],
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
            '⌘ 𝕥𝕥𝕤𝕫𝕖𝕥𝕒',
            '',
            '❓ Gunakan <prefix>ttszeta <teks> Untuk Membuat Voice Note TTS Zeta',
            '💬 Bisa Juga Reply Teks Lalu Kirim <prefix>ttszeta'
        ],
        proses: ['⏳ Sedang Membuat Voice Note, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
