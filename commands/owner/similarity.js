
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    const config = getConfig()
    const arg = (msg.args?.[0] ?? '').toLowerCase()
    if (arg === 'on' || arg === 'off') {
        const val = arg === 'on'
        config.ConfigBot.Settings.Similarity = val
        saveConfig(config)
        return msg.reply(`⚙️ Similarity ${val ? '✅ ON' : '❌ OFF'} (persist di config.json)`)
    }
    const now = config.ConfigBot?.Settings?.Similarity !== false
    await msg.reply(
        `*Similarity* sekarang: ${now ? '✅ ON' : '❌ OFF'}\n\n` +
        `${msg.prefix}similarity on\n` +
        `${msg.prefix}similarity off`
    )
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['similarity'],
        Alias: ['fuzzy'],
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
            '\u2318 similarity',
            '',
            '❓ Menguji Kemiripan Teks',
            '📌 Contoh: <prefix>similarity <teks>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
