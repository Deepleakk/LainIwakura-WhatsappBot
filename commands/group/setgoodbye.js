
import { getGroup, updateGroup, fetchGroupInfo, parseTemplate } from '../../lib/handler/groupfetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { unescapeNewline } from '../../lib/function/sticker.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Grup belum ke-fetch.')
        }
        const field = 'GoodbyeMsg'
        const teksAsli = String(msg.text ?? '').trim()
        const text = unescapeNewline(teksAsli || (msg.args ?? []).join(' ').trim())
        const VARS = `<tag> <group> <count> <date> <time>`
        if (!text) {
            await msg.react('❓').catch(() => {})
            return msg.reply(
                `format sekarang:\n${g[field]}\n` +
                `pakai: ${msg.prefix}setgoodbye <teks> · variabel ${VARS}`
            )
        }
        const unknown = [
            ...(text.match(/<(\w+)>/g) ?? []),
            ...(text.match(/\{(\w+)\}/g) ?? []).map(v => `<${v.slice(1, -1)}>`)
        ].filter(v => !VARS.includes(v))
        if (unknown.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`❌ Variabel tidak dikenal: ${unknown.join(', ')}\nYang ada: ${VARS}`)
        }
        updateGroup(msg.from, { [field]: text })
        await msg.reply(`✅ ${field} di-set:\n${parseTemplate(text, { tag: '@Contoh', group: g.Subject, count: '10' })}`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setgoodbye', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setgoodbye', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgoodbye'],
        Alias: [],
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
            '\u2318 setgoodbye',
            '',
            '\u2753 Gunakan ;;setgoodbye <teks> Untuk Mengatur Pesan Perpisahan'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
