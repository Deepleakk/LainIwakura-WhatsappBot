import { getGroup, updateGroup } from '../../lib/handler/groupfetch.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import { daftarSiderGrup, parseDurasiMs, MIN_SIDER_MS } from '../../lib/handler/sider.js'
import { formatDurasiAfk } from '../../lib/handler/afk.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let maxMs = MIN_SIDER_MS
        for (const a of (msg.args ?? [])) {
            const m = /^-(?:maxtime|mt)[:=](.+)$/i.exec(String(a).trim())
            if (m) {
                const ms = parseDurasiMs(m[1])
                if (!ms || ms < MIN_SIDER_MS) {
                    await msg.react('❌').catch(() => {})
                    return msg.reply(`Minimal maxtime adalah 12 jam (12h). Contoh: \`${msg.prefix}kicksider -maxtime:24h\``)
                }
                maxMs = ms
            }
        }

        const siders = daftarSiderGrup(msg.from, maxMs)
        if (!siders.length) {
            await msg.react('✅').catch(() => {})
            return msg.reply(`✨ Tidak ada sider di atas *${formatDurasiAfk(maxMs)}*.`)
        }

        const targets = siders.map((s) => `${s.lid}@lid`)
        await msg.client.group.removeParticipants(msg.from, targets)

        const g = getGroup(msg.from)
        if (g?.afk) {
            const kicked = new Set(siders.map(s => s.lid))
            updateGroup(msg.from, { afk: g.afk.filter(e => !kicked.has(cleanId(e.lid))) })
        }

        await msg.react('✅').catch(() => {})
        return msg.reply(`👢 Berhasil mengeluarkan *${targets.length}* sider (> ${formatDurasiAfk(maxMs)}).`)
    } catch (err) {
        if (debugAktif()) logError('kicksider', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'kicksider', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['kicksider'],
        Alias: ['tendangsider'],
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
        help: ['⌘ 𝕜𝕚𝕔𝕜𝕤𝕚𝕕𝕖𝕣', '', '❓ Mengeluarkan Semua Sider Di Atas Batas Waktu (Minimal 12 Jam).'],
        proses: ['⏳ Sedang Memproses Sider, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
