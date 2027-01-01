import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { rapikanDaftarKata } from '../../lib/handler/antitoxic.js'
import { penaltyAnti, teksPenalty } from '../../lib/handler/anti-warn.js'

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const g = getGroup(msg.from)
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }

        const sekarang = { on: false, kata: [], ...(g.antitoxic ?? {}) }
        const daftarKata = Array.isArray(sekarang.kata) ? sekarang.kata : []
        const warnSekarang = penaltyAnti(sekarang.warn, 1)
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        const gabung = args.join(' ')

        if (!args.length) {
            await msg.react('📋').catch(() => {})
            return msg.reply(
                `antitoxic: *${sekarang.on ? 'on' : 'off'}* · ${daftarKata.length} kata · ${teksPenalty(warnSekarang)}\n` +
                `${msg.prefix}antitoxic on · off · -add:kata · -del:kata · -warn:1`
            )
        }

        const tambah = /^-add[:=\s]?(.+)$/i.exec(gabung)
        if (tambah) {
            const baru = rapikanDaftarKata(String(tambah[1]).split(','))
            if (!baru.length) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}antitoxic -add:anjing,bangsat`)
            }
            const total = rapikanDaftarKata([...daftarKata, ...baru])
            updateGroup(msg.from, { antitoxic: { ...sekarang, kata: total } })
            await msg.react('✅').catch(() => {})
            return msg.reply(`+${baru.length} kata · total ${total.length}`)
        }

        const buang = /^-del[:=\s]?(.+)$/i.exec(gabung)
        if (buang) {
            const target = rapikanDaftarKata(String(buang[1]).split(','))
            if (!target.length) {
                await msg.react('❓').catch(() => {})
                return msg.reply(`contoh: ${msg.prefix}antitoxic -del:anjing`)
            }
            const sisa = daftarKata.filter((k) => !target.includes(k))
            updateGroup(msg.from, { antitoxic: { ...sekarang, kata: sisa } })
            await msg.react('✅').catch(() => {})
            return msg.reply(`-${daftarKata.length - sisa.length} kata · total ${sisa.length}`)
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
            return msg.reply(`argumen "${a}" Tidak Dikenal\n${msg.prefix}antitoxic on · off · -add:kata · -warn:1`)
        }

        updateGroup(msg.from, { antitoxic: { ...sekarang, on, kata: daftarKata, warn } })

        if (!adaSaklar) {
            await msg.react(warn > 0 ? '⚠️' : '✅').catch(() => {})
            return msg.reply(`antitoxic: ${teksPenalty(warn)}`)
        }

        await msg.react(on ? '🛡️' : '✅').catch(() => {})
        return msg.reply(
            on
                ? (daftarKata.length
                    ? `antitoxic on · ${daftarKata.length} kata dipantau · ${teksPenalty(warn)}`
                    : `antitoxic on · belum ada kata, tambah pakai ${msg.prefix}antitoxic -add:kata`)
                : 'antitoxic off'
        )
    } catch (err) {
        if (debugAktif()) logError('antitoxic', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antitoxic', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antitoxic'],
        Alias: ['antikata', 'toxicfilter'],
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
            '\u2318 antitoxic',
            '',
            '\u2753 Gunakan ;;antitoxic on|off Untuk Mengatur Filter Kata Toxic'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
