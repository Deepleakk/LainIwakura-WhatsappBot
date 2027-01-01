import { resolveTargets } from '../../lib/handler/gctarget.js'
import { getGroup, isGroupAdmin } from '../../lib/handler/groupfetch.js'
import { cleanId, findByLid, findByNumber } from '../../lib/handler/lid-cache.js'
import { getOwnerNumbers } from '../../lib/handler/owner-store.js'
import { isBotItself } from '../../lib/handler/botself.js'
import { adminProtected } from '../../lib/handler/warnstore.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const targets = await resolveTargets(msg)
        if (!targets?.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Pakai: ${msg.prefix}kick <reply | tag | nomor>`)
        }

        const owners = new Set(getOwnerNumbers().map((n) => cleanId(n)))
        const lolos = []
        const ditolak = []

        for (const t of targets) {
            const lid = cleanId(t)
            if (!lid) continue
            if (isBotItself(msg.client, lid, t)) { ditolak.push(`❓ Bot Tidak Bisa Di Kick Diri Sendiri. Gunakan Command ${msg.prefix}leave Untuk Mengeluarkan Bot`); continue }
            const rec = findByLid(lid) || findByNumber(lid.replace(/[^0-9]/g, ''))
            const num = cleanId(rec?.id ?? rec?.phoneNumber ?? '')
            if (owners.has(lid) || (num && owners.has(num)) || rec?.owner === true) {
                ditolak.push(`@${lid} — owner, dilindungi`)
                continue
            }
            let isAdm = false
            try { isAdm = await isGroupAdmin(msg.client, msg.from, lid, '') } catch { }
            if (adminProtected(getGroup(msg.from) ?? {}, isAdm)) {
                ditolak.push(`@${lid} — admin grup (Admingetwarned: false)`)
                continue
            }
            lolos.push(lid)
        }

        if (!lolos.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Tidak Ada target yang bisa di-kick:\n${ditolak.map((d) => `  — ${d}`).join('\n')}`)
        }

        const results = await msg.client.group.removeParticipants(msg.from, lolos)
        const lines = (results ?? []).map((r) => `  — @${cleanId(r.jid ?? '')}: ${r.status ?? r.code ?? '?'}`)
        await msg.react('✅').catch(() => {})
        await msg.reply(
            `👢 kick ${lolos.length} target\n${lines.join('\n') || lolos.map((l) => `  — @${l}`).join('\n')}` +
            (ditolak.length ? `\n\ndilewatin:\n${ditolak.map((d) => `  — ${d}`).join('\n')}` : '')
        )
    } catch (err) {
        if (debugAktif()) logError('kick', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'kick', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['kick'],
        Alias: ['tendang'],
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
            '\u2318 kick',
            '',
            '\u2753 Gunakan ;;kick <nomor|reply> Untuk Mengeluarkan Member Dari Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
