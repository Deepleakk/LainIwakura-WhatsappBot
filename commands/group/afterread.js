import { getConfig } from '../../lib/handler/session-config.js'
import { parseAfterRead, DEFAULT_SECONDS, MAX_SECONDS } from '../../lib/handler/afterread.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const S = getConfig()?.ConfigBot?.Settings ?? {}
    if (S.AfterRead === false) {
        await msg.react('⚠️').catch(() => {})
        return msg.reply('afterread lagi mati · nyalain lewat Settings.AfterRead')
    }

    const quoted = msg.quoted
    const quotedText = quoted ? (quoted.text || quoted.caption || '') : ''
    const { detik, teks } = parseAfterRead(msg.args, { fallbackText: quotedText })

    if (!teks) {
        return msg.reply(
            `afterread — pesan hilang setelah dibaca\n` +
            `pakai: \`${msg.prefix}ar <detik> <teks>\` · contoh \`${msg.prefix}ar 5 rahasia negara\`\n` +
            `default ${DEFAULT_SECONDS} dtk, maks ${MAX_SECONDS} · baru hilang kalau dibaca`
        )
    }

    try {
        const proto = {
            extendedTextMessage: {
                text: teks,
                previewType: 0,
                contextInfo: {
                    expiration: 0,
                    ephemeralSettingTimestamp: Date.now(),
                    disappearingMode: { initiator: 0, trigger: 1 },
                    afterReadDuration: detik
                },
                inviteLinkGroupTypeV2: 0
            }
        }
        await msg.client.message.send(msg.from, proto)
        await msg.react('✅').catch(() => {})
        logError('[afterread]', JSON.stringify({ jid: msg.from, detik, len: teks.length, fromMe: msg.fromMe }))
    } catch (err) {
        await msg.react('❌').catch(() => {})
        logError('afterread', err)
        return msg.reply(balasError(msg, 'afterread', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['afterread'],
        Alias: ['ar', 'hilang', 'disappear', 'autodelete'],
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
            '\u2318 afterread',
            '',
            '\u2753 Gunakan ;;afterread on|off Untuk Mengatur Pesan Hilang Setelah Dibaca'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
