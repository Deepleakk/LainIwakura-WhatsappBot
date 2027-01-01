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

        const sekarang = { on: false, maxDb: 3, ...(g.antiloud ?? {}) }
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)

        if (!args.length) {
            await msg.react('📋').catch(() => {})
            return msg.reply(
                `antiloudsticker: *${sekarang.on ? 'on' : 'off'}* · batas -${sekarang.maxDb} dBFS · ${teksPenalty(sekarang.warn)}\n` +
                `${msg.prefix}antiloudsticker on · off · -maxdesibel:3 · -warn:1`
            )
        }

        let maxDb = sekarang.maxDb
        let warn = penaltyAnti(sekarang.warn, 1)
        let on = sekarang.on
        let hanyaFlag = true
        let salah = ''

        for (const arg of args) {
            const batas = /^-?maxdesibel[:=]?(\d{1,2})$/i.exec(arg)
            if (batas) {
                const n = parseInt(batas[1], 10)
                if (!Number.isFinite(n) || n < 1 || n > 30) { salah = 'batas desibel 1-30'; break }
                maxDb = n
                continue
            }
            const w = /^-warn[:=]?(\d{1,2})$/i.exec(arg)
            if (w) {
                warn = Math.min(99, parseInt(w[1], 10))
                continue
            }
            const bawah = arg.toLowerCase()
            if (bawah === 'on' || bawah === 'off') {
                on = bawah === 'on'
                hanyaFlag = false
                continue
            }
            salah = `argumen "${arg}" Tidak Dikenal`
            break
        }

        if (salah) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`${salah}\n${msg.prefix}antiloudsticker on · off · -maxdesibel:3 · -warn:1`)
        }

        updateGroup(msg.from, { antiloud: { on, maxDb, warn } })

        if (hanyaFlag) {
            await msg.react('✅').catch(() => {})
            return msg.reply(`antiloudsticker: batas -${maxDb} dBFS · ${teksPenalty(warn)}`)
        }

        await msg.react(on ? '🔊' : '✅').catch(() => {})
        return msg.reply(
            on
                ? `antiloudsticker on · di atas -${maxDb} dBFS dihapus · ${teksPenalty(warn)}`
                : 'antiloudsticker off'
        )
    } catch (err) {
        if (debugAktif()) logError('antiloudsticker', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antiloudsticker', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antiloudsticker'],
        Alias: ['antiloud', 'loudsticker'],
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
            '\u2318 antiloudsticker',
            '',
            '\u2753 Gunakan ;;antiloudsticker on|off Untuk Mengatur Anti Stiker Berisik'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
