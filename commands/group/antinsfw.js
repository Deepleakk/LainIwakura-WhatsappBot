import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { penaltyAnti, teksPenalty } from '../../lib/handler/anti-warn.js'

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }
        const sekarang = { on: false, warn: 1, ...(g.antinsfw ?? {}) }
        const warnSekarang = penaltyAnti(sekarang.warn, 1)
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        if (!args.length) {
            await msg.react('🔞').catch(() => {})
            return msg.reply(
                `antinsfw: *${sekarang.on ? 'on' : 'off'}* · ${teksPenalty(warnSekarang)}\n` +
                `${msg.prefix}antinsfw on · off · -warn:1\n` +
                '📸 Scan foto otomatis (rate limit 10 detik/request)'
            )
        }

        let on = sekarang.on
        let warn = warnSekarang
        let adaSaklar = false
        for (const a of args) {
            const w = /^-warn[:=]?(\d{1,2})$/i.exec(a)
            if (w) { warn = Math.min(99, parseInt(w[1], 10)); continue }
            const bawah = a.toLowerCase()
            if (bawah === 'on' || bawah === 'off') { on = bawah === 'on'; adaSaklar = true; continue }
            await msg.react('❓').catch(() => {})
            return msg.reply(`argumen "${a}" Tidak Dikenal\n${msg.prefix}antinsfw on · off · -warn:1`)
        }

        updateGroup(msg.from, { antinsfw: { ...sekarang, on, warn } })
        if (!adaSaklar) {
            await msg.react(warn > 0 ? '⚠️' : '✅').catch(() => {})
            return msg.reply(`antinsfw: ${teksPenalty(warn)}`)
        }
        await msg.react(on ? '🛡️' : '✅').catch(() => {})
        return msg.reply(on ? `antinsfw on · ${teksPenalty(warn)} · foto grup dipindai otomatis` : 'antinsfw off')
    } catch (err) {
        if (debugAktif()) logError('antinsfw', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antinsfw', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antinsfw'],
        Alias: ['nsfwguard', 'nsfwfilter'],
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
            '\u2318 antinsfw',
            '',
            '\u2753 Gunakan <prefix>antinsfw on|off Untuk Mengatur Filter Foto NSFW Di Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
