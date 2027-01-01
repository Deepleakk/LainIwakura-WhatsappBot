import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { blokir, bukaBlokir, daftarBlokir, kePnJid } from '../../lib/handler/blokir.js'
import { isAntibugOn } from '../../lib/handler/antibug.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const set = (v) => {
            const cfg = getConfig()
            cfg.ConfigBot = cfg.ConfigBot ?? {}
            cfg.ConfigBot.Settings = cfg.ConfigBot.Settings ?? {}
            cfg.ConfigBot.Settings.BlockOnBug = v
            saveConfig(cfg)
        }
        const aktif = () => (getConfig()?.ConfigBot?.Settings?.BlockOnBug ?? false) === true

        const arg = String(msg.args?.[0] ?? '').toLowerCase()

        if (arg === 'on' || arg === 'off') {
            const on = arg === 'on'
            set(on)
            await msg.react(on ? '⛔' : '✅').catch(() => {})
            return msg.reply(
                `⛔ *BLOCK ON BUG ${on ? 'ON' : 'OFF'}*\n` +
                (on
                    ? 'Pengirim pesan bug bakal DI-BLOKIR (IQ blocklist WA) + pesannya dihapus.\nOwner & bot sendiri ga pernah diblokir.'
                    : 'Pesannya tetep dihapus, tapi pengirimnya GA diblokir.')
            )
        }

        if (arg === 'list') {
            let list = []
            try {
                list = await daftarBlokir(msg.client)
            } catch (err) {
                await msg.react('❌').catch(() => {})
                return msg.reply(balasError(msg, 'blockonbug', err))
            }
            await msg.react('📋').catch(() => {})
            return msg.reply(
                `📋 *DAFTAR BLOKIR* (${list.length})\n` +
                (list.length ? list.map((j, i) => `${i + 1}. ${j}`).join('\n') : '_kosong_')
            )
        }

        if (arg === 'unblock' || arg === 'buka') {
            const target = msg.args?.[1] ?? msg.quoted?.sender ?? msg.mentionedJid?.[0]
            if (!target) return msg.reply(`Pakai: \`${msg.prefix}blockonbug unblock <nomor|tag|jid>\``)
            const jid = kePnJid(String(target).split('@')[0])
            if (!jid) return msg.reply('Nomor Atau JID Tidak Terbaca')
            try {
                await bukaBlokir(msg.client, jid)
            } catch (err) {
                await msg.react('❌').catch(() => {})
                return msg.reply(balasError(msg, 'blockonbug', err))
            }
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ *${jid}* udah DIBUKA blokirnya.`)
        }

        let jml = '-'
        try { jml = (await daftarBlokir(msg.client)).length } catch { jml = '(gagal ambil)' }
        await msg.reply(
            `⛔ *BLOCK ON BUG*: *${aktif() ? 'ON' : 'OFF'}*\n` +
            `antibug: *${isAntibugOn() ? 'ON' : 'OFF'}* (ConfigBot.Settings.Antibug)\n` +
            `nomor kegblokir: *${jml}*\n\n` +
            `Kalau ON → pengirim pesan bug (versi antibug/AnchorGuard) langsung di-BLOKIR,\n` +
            `selain pesannya dihapus (hapus-untuk-saya/revoke). Owner & bot ga pernah diblokir.\n\n` +
            `\`${msg.prefix}blockonbug on|off\`\n` +
            `\`${msg.prefix}blockonbug list\` · \`${msg.prefix}blockonbug unblock <nomor|tag>\``
        )
    } catch (err) {
        if (debugAktif()) logError('blockonbug', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'blockonbug', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['blockonbug'],
        Alias: ['bob', 'blockbug'],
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
            '\u2318 blockonbug',
            '',
            '❓ Memblokir Pengirim Bug',
            '📌 Contoh: <prefix>blockonbug on|off'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
