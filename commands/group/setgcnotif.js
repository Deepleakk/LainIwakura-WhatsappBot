import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { JENIS_NOTIF, ALIAS_NOTIF, labelList, simpanNotif, bacaNotif } from '../../lib/handler/gcnotif.js'

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const args = (msg.args ?? []).map(a => String(a).trim().toLowerCase()).filter(Boolean)
        const sub = args[0] ?? ''

        if (!sub || sub === 'list' || sub === 'status') {
            await msg.react('✅').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const kunci = ALIAS_NOTIF[sub]
        if (!kunci) {
            await msg.react('❌').catch(() => {})
            return msg.reply([`⚠️ Jenis "${sub}" Tidak Dikenal.`, ...helper.help].join('\n'))
        }

        const aksi = args[1]
        if (!aksi || !['on', 'off', 'nyala', 'mati', '1', '0', 'true', 'false'].includes(aksi)) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`pakai: ${msg.prefix}setgcnotif ${sub} on|off`)
        }
        const nyala = ['on', 'nyala', '1', 'true'].includes(aksi)

        if (kunci === 'all') {
            const hasil = simpanNotif(msg.from, {
                admin: nyala, add: nyala, remove: nyala, leave: nyala, link: nyala, all: false
            })
            await msg.react('✅').catch(() => {})
            return msg.reply(
                `${nyala ? '🔔' : '🔕'} *Semua notifikasi ${nyala ? 'DINYALAKAN' : 'DIMATIKAN'}*\n\n` +
                `admin ${hasil.admin ? '✅' : '⛔'} · add ${hasil.add ? '✅' : '⛔'} · ` +
                `remove ${hasil.remove ? '✅' : '⛔'} · leave ${hasil.leave ? '✅' : '⛔'} · link ${hasil.link ? '✅' : '⛔'}`
            )
        }

        const hasil = simpanNotif(msg.from, { [kunci]: nyala })
        await msg.react('✅').catch(() => {})
        return msg.reply(
            `${nyala ? '🔔' : '🔕'} Notifikasi *${kunci}* ${nyala ? 'dinyalakan' : 'dimatikan'}.\n` +
            `_${JENIS_NOTIF[kunci] ?? ''}_\n\n` +
            `Status: admin ${hasil.admin ? '✅' : '⛔'} · add ${hasil.add ? '✅' : '⛔'} · ` +
            `remove ${hasil.remove ? '✅' : '⛔'} · leave ${hasil.leave ? '✅' : '⛔'} · link ${hasil.link ? '✅' : '⛔'}`
        )
    } catch (err) {
        if (debugAktif()) logError('setgcnotif', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setgcnotif', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgcnotif'],
        Alias: ['gcnotif', 'notifgc'],
        Category: ['group'],
        Owner: false, Admin: true, Premium: false,
        Active: true, onlyGroup: true, onlyPrivate: false,
        BotAdmin: true,
    }

    const helper = {
        help: [
            '\u2318 setgcnotif',
            '',
            '\u2753 Gunakan ;;setgcnotif <jenis> Untuk Mengatur Notifikasi Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
