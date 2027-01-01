import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { parseDurasiMs, MIN_SIDER_MS } from '../../lib/handler/sider.js'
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
        const cur = g.antisider ?? { on: false, maxMs: MIN_SIDER_MS }
        let maxMs = cur.maxMs || MIN_SIDER_MS
        let mode = null

        for (const a of args) {
            const m = /^-(?:maxtime|mt)[:=](.+)$/i.exec(a)
            if (m) {
                const ms = parseDurasiMs(m[1])
                if (!ms || ms < MIN_SIDER_MS) {
                    await msg.react('❌').catch(() => {})
                    return msg.reply(`Minimal maxtime adalah 12 jam (12h). Contoh: \`-maxtime:18h\` atau \`-mt:3d\``)
                }
                maxMs = ms
                continue
            }
            const low = a.toLowerCase()
            if (['on', 'true', '1', 'aktif', 'enable'].includes(low)) mode = true
            else if (['off', 'false', '0', 'disable', 'nonaktif'].includes(low)) mode = false
        }

        if (!args.length) {
            await msg.react('ℹ️').catch(() => {})
            return msg.reply(
                `👻 antisider: *${cur.on ? 'ON' : 'OFF'}* — Batas: *${formatDurasiAfk(cur.maxMs || MIN_SIDER_MS)}*\n` +
                `Pakai: \`${msg.prefix}antisider on -maxtime:24h\` atau \`${msg.prefix}antisider off\``
            )
        }

        const nextOn = mode === null ? cur.on : mode
        updateGroup(msg.from, { antisider: { on: nextOn, maxMs } })
        await msg.react('✅').catch(() => {})
        return msg.reply(`👻 antisider: *${nextOn ? 'ON' : 'OFF'}* — Batas: *${formatDurasiAfk(maxMs)}*`)
    } catch (err) {
        if (debugAktif()) logError('antisider', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antisider', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antisider'],
        Alias: ['autokicksider'],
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
        help: ['⌘ 𝕒𝕟𝕥𝕚𝕤𝕚𝕕𝕖𝕣', '', '❓ Mengeluarkan Sider Secara Otomatis Melewati Batas Waktu.'],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
