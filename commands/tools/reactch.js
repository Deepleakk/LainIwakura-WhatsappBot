import axios from 'axios'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const API = 'https://api-cloud.my.id/tools/reactch-v4'
const API_KEY = 'cloud_d85dde500ab6a6933d7f4386c2e9fb82'

async function run(msg, helper) {
    const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
    const idxUrl = args.findIndex((a) => /^https?:\/\//i.test(a))
    if (idxUrl === -1) {
        await msg.react('❓').catch(() => {})
        return msg.reply(helper.help.join('\n'))
    }
    const url = args[idxUrl]
    const sisa = args.filter((_, i) => i !== idxUrl)
    const reaction = sisa.join(' ').trim() || '😀'

    await msg.react('⏳').catch(() => {})
    try {
        const { data } = await axios.get(API, {
            params: { url, reaction, apikey: API_KEY },
            timeout: 120000,
            validateStatus: () => true
        })
        if (data?.status === false || data?.error) {
            throw new Error(String(data?.error || data?.message || 'gagal kirim reaction'))
        }
        const r = data?.result ?? data ?? {}
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `✅ Reaction ${r.reaction || reaction} berhasil dikirim\n` +
            `🎯 Target: ${r.target || url}\n` +
            (r.responseTime ? `⏱️ ${r.responseTime}` : '')
        )
    } catch (err) {
        if (debugAktif()) logError('reactch', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'reactch', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['reactch'],
        Alias: ['rch', 'reactchannel'],
        Category: ['tools'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕣𝕖𝕒𝕔𝕥𝕔𝕙',
            '',
            '❓ Gunakan <prefix>reactch <link pesan channel> <emoji>',
            '📌 Contoh: <prefix>reactch https://whatsapp.com/channel/xxxx/123 😂'
        ],
        proses: ['⏳ Sedang Mengirim Reaction, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
