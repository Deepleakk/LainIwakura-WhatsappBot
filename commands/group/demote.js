
import { resolveTargets } from '../../lib/handler/gctarget.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import { isBotItself } from '../../lib/handler/botself.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const targets = await resolveTargets(msg)
        if (!targets?.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Pakai: ${msg.prefix}demote <reply | tag | nomor>`)
        }
        if (targets.some((t) => isBotItself(msg.client, t))) {
            await msg.react('⛔').catch(() => {})
            return msg.reply(`❓ Bot Tidak Bisa Di Demote Diri Sendiri. Gunakan Command ${msg.prefix}leave Untuk Mengeluarkan Bot`)
        }
        const results = await msg.client.group.demoteParticipants(msg.from, targets)
        const lines = (results ?? []).map(r => `  — ${cleanId(r.jid ?? '')}: ${r.status ?? r.code ?? '?'}`)
        await msg.reply(`✅ *DEMOTE ${targets.length} target:*
${lines.join('\n')}`)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('demote', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'demote', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['demote'],
        Alias: [],
        Category: ['group'],
        Owner: false,
        Admin: true,
        BotAdmin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 demote',
            '',
            '\u2753 Gunakan ;;demote <nomor|reply> Untuk Menurunkan Admin Menjadi Member'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
