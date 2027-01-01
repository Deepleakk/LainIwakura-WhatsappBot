import { proto } from 'zapo-js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

function parseDuration(input = '') {
    const raw = input.trim().toLowerCase()
    if (!raw || raw === 'off' || raw === '0' || raw === 'disable' || raw === 'mati') return 0
    const m = raw.match(/^(\d+)\s*(s|m|h|d|mm|mo|y|w)?$/)
    if (!m) return null
    const val = parseInt(m[1], 10)
    const unit = m[2] || 's'
    switch (unit) {
        case 's': return val
        case 'm': return val * 60
        case 'h': return val * 3600
        case 'd': return val * 86400
        case 'w': return val * 7 * 86400
        case 'mm':
        case 'mo': return val * 30 * 86400
        case 'y': return val * 365 * 86400
        default: return val
    }
}

function formatDuration(seconds) {
    if (seconds === 0) return 'OFF (Nonaktif)'
    if (seconds < 60) return `${seconds} Detik`
    if (seconds < 3600) return `${Math.floor(seconds / 60)} Menit`
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} Jam`
    if (seconds < 2592000) return `${Math.floor(seconds / 86400)} Hari`
    if (seconds < 31536000) return `${Math.floor(seconds / 2592000)} Bulan`
    return `${(seconds / 31536000).toFixed(1)} Tahun`
}

async function run(msg, helper) {
    const arg = msg.args[0]
    if (!arg) {
        return msg.reply(
            `pesan sementara · pakai: \`${msg.prefix}setgcdismsg <durasi>\`\n` +
            `durasi: \`1s\` \`1m\` \`1h\` \`1d\` \`1mm\` \`1y\` · \`off\` buat matiin\n` +
            `contoh: \`${msg.prefix}setgcdismsg 1d\``
        )
    }

    const seconds = parseDuration(arg)
    if (seconds === null) {
        return msg.reply(`❌ Format durasi tidak valid: \`${arg}\`\nGunakan: 1s, 1m, 1h, 1d, 1mm, 1y, atau off`)
    }

    await msg.react('⏳').catch(() => {})
    try {
        if (seconds === 0) {
            await msg.client.group.setSetting(msg.from, 'ephemeral', false).catch(async () => {
                await msg.client.group.setEphemeralDuration(msg.from, 0)
            })
        } else {
            await msg.client.group.setEphemeralDuration(msg.from, seconds)
        }

        await msg.client.message.send(msg.from, {
            protocolMessage: {
                type: proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                ephemeralExpiration: seconds
            }
        }).catch(() => {})

        await msg.react('✅').catch(() => {})
        await msg.reply(`✅ Pesan sementara grup berhasil diatur ke *${formatDuration(seconds)}* (${seconds} detik)`)
    } catch (err) {
        logError('setgcdismsg', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setgcdismsg', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setgcdismsg'],
        Alias: ['setgcephemeral', 'setephemeral', 'ephemeral', 'gcephemeral'],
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
            '\u2318 setgcdismsg',
            '',
            '\u2753 Gunakan ;;setgcdismsg <detik> Untuk Mengatur Pesan Sekali Lihat Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
