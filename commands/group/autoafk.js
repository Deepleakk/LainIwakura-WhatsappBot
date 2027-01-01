import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { parseDurasiMs } from '../../lib/handler/sider.js'
import { formatDurasiAfk } from '../../lib/handler/afk.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let g = getGroup(msg.from)
        if (!g) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch {}
            g = getGroup(msg.from)
        }
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Grup belum terdata.')
        }

        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        const cur = g.autoafk ?? { on: false, intervalMs: 12 * 3600 * 1000 }
        let intervalMs = cur.intervalMs || 12 * 3600 * 1000
        let mode = null

        for (const a of args) {
            const m = /^-(?:interval|i)[:=](.+)$/i.exec(a)
            if (m) {
                const ms = parseDurasiMs(m[1])
                if (!ms) {
                    await msg.react('❌').catch(() => {})
                    return msg.reply(`Format interval tidak valid: \`${m[1]}\`. Contoh: \`-interval:12h\` atau \`-i:30m\``)
                }
                intervalMs = ms
                continue
            }
            const low = a.toLowerCase()
            if (['on', 'true', '1', 'aktif', 'enable'].includes(low)) mode = true
            else if (['off', 'false', '0', 'disable', 'nonaktif'].includes(low)) mode = false
        }

        if (!args.length) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `⏱️ autoafk: *${cur.on ? 'ON' : 'OFF'}* — Interval: *${formatDurasiAfk(cur.intervalMs || 12 * 3600 * 1000)}*\n` +
                `Pakai: \`${msg.prefix}autoafk on -interval:12h\` atau \`${msg.prefix}autoafk off\``
            )
        }

        const nextOn = mode === null ? cur.on : mode
        updateGroup(msg.from, { autoafk: { on: nextOn, intervalMs } })
        await msg.react('✅').catch(() => {})
        return msg.reply(`⏱️ autoafk: *${nextOn ? 'ON' : 'OFF'}* — Interval: *${formatDurasiAfk(intervalMs)}*`)
    } catch (err) {
        if (debugAktif()) logError('autoafk', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'autoafk', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autoafk'],
        Alias: ['setautoafk'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕒𝕦𝕥𝕠𝕒𝕗𝕜', '', '❓ Mengaktifkan AFK Otomatis Untuk Anggota Yang Tidak Aktif.'],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
