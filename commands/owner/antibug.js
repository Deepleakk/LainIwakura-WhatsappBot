import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { isAntibugOn, ANCHOR_LIMITS, antibugConfig } from '../../lib/handler/antibug.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const MB_LBL = 1024 * 1024

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const arg = String(msg.args?.[0] ?? '').toLowerCase()

        const set = (fn) => {
            const cfg = getConfig()
            cfg.ConfigBot = cfg.ConfigBot ?? {}
            cfg.ConfigBot.Settings = cfg.ConfigBot.Settings ?? {}
            fn(cfg.ConfigBot.Settings)
            saveConfig(cfg)
        }

        if (arg === 'on' || arg === 'off') {
            const on = arg === 'on'
            set((S) => { S.Antibug = on })
            await msg.react(on ? '🛡️' : '⚠️').catch(() => {})
            return msg.reply(
                `🛡️ *ANTIBUG ${on ? 'ON' : 'OFF'}*\n` +
                (on
                    ? 'Pesan bug (AnchorGuard) dihapus-untuk-saya & GA diproses.'
                    : '⚠️ Proteksi mati — pesan bug bakal diproses kayak biasa.')
            )
        }

        if (arg === 'outgoing') {
            const on = String(msg.args?.[1] ?? '').toLowerCase() === 'on'
            set((S) => { S.AntibugOutgoing = on })
            await msg.react(on ? '📤' : '⚠️').catch(() => {})
            return msg.reply(`📤 Guard pesan KELUAR (AnchorGuard outgoing) → *${on ? 'ON' : 'OFF'}*`)
        }

        if (arg === 'block') {
            const on = String(msg.args?.[1] ?? '').toLowerCase() === 'on'
            set((S) => { S.BlockOnBug = on })
            await msg.react(on ? '⛔' : '✅').catch(() => {})
            return msg.reply(
                `⛔ blockOnBug ${on ? 'on, pengirim diblokir' : 'off, hanya pesannya dihapus'}`
            )
        }

        if (arg === 'notify') {
            const on = String(msg.args?.[1] ?? '').toLowerCase() === 'on'
            set((S) => { S.AntibugNotify = on })
            await msg.react(on ? '🔔' : '🔕').catch(() => {})
            return msg.reply(`🔔 notif owner tiap bug: ${on ? 'on' : 'off'} · cooldown 30 dtk`)
        }

        if (arg === 'delete') {
            return msg.reply(
                `🗑️ mode hapus sekarang selalu hapus-untuk-saya, tanpa revoke`
            )
        }

        const L = ANCHOR_LIMITS
        const cfg = antibugConfig()
        await msg.reply(
            `🛡️ antibug ${isAntibugOn() ? 'on' : 'off'} · aksi hapus-untuk-saya · outgoing ${cfg.outgoing ? 'on' : 'off'}\n` +
            `notif ${cfg.notify ? 'on' : 'off'} · block ${cfg.block ? 'on' : 'off'} · deteksi AnchorGuard struktural\n` +
            `teks > ${L.maxText} · caption > ${L.maxCaption} · invisible > ${L.maxInvisibleRun} · combining > ${L.maxCombiningRun}\n` +
            `mention > ${L.maxMentions} · groupMention > ${L.maxGroupMentions} · nesting > ${L.maxDepth} · node > ${L.maxNodes}\n` +
            `command: \`${msg.prefix}antibug on|off\` · \`outgoing\` · \`notify\` · \`block\``
        )
    } catch (err) {
        if (debugAktif()) logError('antibug', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antibug', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antibug'],
        Alias: ['antibugreport', 'anchorguard'],
        Category: ['owner'],
        Owner: true,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 antibug',
            '',
            '❓ Mengatur Anti Bug',
            '📌 Contoh: <prefix>antibug on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
