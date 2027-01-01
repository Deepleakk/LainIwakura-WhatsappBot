import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { penaltyAnti, teksPenalty } from '../../lib/handler/anti-warn.js'

const KATEGORI = ['all', 'whatsapp', 'medsos']
const tampil = (list) => (Array.isArray(list) && list.length ? list.join(', ') : '(mati)')

const helpText = (prefix) =>
    `pakai: \`${prefix}antilink on\` · \`whatsapp\` · \`medsos\` · \`off\` · \`-warn:1\``

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let g = getGroup(msg.from)
        if (!g) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch { }
            g = getGroup(msg.from)
        }
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('grup belum ke-fetch, coba lagi bentar')
        }

        const anti = g.anti ?? {}
        const sekarang = Array.isArray(anti.link) ? anti.link : []
        const warnSekarang = penaltyAnti(anti.warn, 1)
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)

        let warnBaru = null
        const sisa = []
        for (const a of args) {
            const m = /^-warn[:=]?(\d{1,2})$/i.exec(a)
            if (m) { warnBaru = Math.min(99, parseInt(m[1], 10)); continue }
            sisa.push(a.toLowerCase())
        }

        if (!args.length) {
            await msg.react(sekarang.length ? '🔗' : 'ℹ️').catch(() => {})
            return msg.reply(
                `🔗 antilink: ${tampil(sekarang)} · ${teksPenalty(warnSekarang)}\n` + helpText(msg.prefix)
            )
        }

        if (!sisa.length) {
            updateGroup(msg.from, { anti: { ...anti, link: sekarang, warn: warnBaru } })
            await msg.react(warnBaru > 0 ? '⚠️' : '✅').catch(() => {})
            return msg.reply(
                warnBaru > 0
                    ? `antilink: pelanggaran kena warn +${warnBaru}`
                    : 'antilink: tanpa warn, pesan link cuma dihapus'
            )
        }

        const aksi = sisa[sisa.length - 1]
        const nyala = ['on', 'true', '1', 'aktif', 'enable'].includes(aksi)
        const mati = ['off', 'false', '0', 'disable', 'nonaktif'].includes(aksi)
        if (!nyala && !mati) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`harus diakhiri on atau off\n` + helpText(msg.prefix))
        }

        let baru = []
        if (nyala) {
            const pilih = sisa.slice(0, -1)
            baru = pilih.length ? pilih : ['all']
            const asing = baru.filter((x) => !KATEGORI.includes(x))
            if (asing.length) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`kategori ${asing.join(', ')} Tidak Dikenal · pilihan: ${KATEGORI.join(', ')}`)
            }
            if (baru.includes('all')) baru = ['all']
            baru = [...new Set(baru)]
        }

        const warnPakai = warnBaru ?? warnSekarang
        updateGroup(msg.from, { anti: { ...anti, link: baru, warn: warnPakai } })
        await msg.react(baru.length ? '🔗' : '✅').catch(() => {})
        return msg.reply(
            baru.length
                ? `🔗 *Antilink AKTIF* — ${tampil(baru)} · ${teksPenalty(warnPakai)}`
                : `✅ *Antilink NONAKTIF* — link dibiarkan.`
        )
    } catch (err) {
        if (debugAktif()) logError('antilink', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antilink', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antilink'],
        Alias: ['nolink', 'antilinkgc'],
        Category: ['group'],
        Owner: false, Admin: true, Premium: false,
        Active: true, onlyGroup: true, onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 antilink',
            '',
            '\u2753 Gunakan ;;antilink on|off Untuk Mengatur Anti Tautan Di Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
