import { getGroup, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { penaltyAnti, teksPenalty } from '../../lib/handler/anti-warn.js'

const helpText = (prefix) =>
    `pakai: \`${prefix}antitagsw on\` · \`${prefix}antitagsw off\` · \`${prefix}antitagsw -warn:1\``

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        let g = getGroup(msg.from)
        if (!g) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch {}
            g = getGroup(msg.from)
        }
        if (!g) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Grup belum terdata, coba lagi sebentar.')
        }

        const cur = g.antitagsw ?? { on: false, warn: 1 }
        const args = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean)
        let warnBaru = null
        const sisa = []
        for (const a of args) {
            const m = /^-warn[:=]?(\d{1,2})$/i.exec(a)
            if (m) { warnBaru = Math.min(99, parseInt(m[1], 10)); continue }
            sisa.push(a.toLowerCase())
        }

        if (!args.length) {
            await msg.react(cur.on ? '📢' : 'ℹ️').catch(() => {})
            return msg.reply(
                `📢 antitagsw: ${cur.on ? 'ON' : 'OFF'} · ${teksPenalty(penaltyAnti(cur.warn, 1))}\n` + helpText(msg.prefix)
            )
        }

        if (!sisa.length && warnBaru !== null) {
            updateGroup(msg.from, { antitagsw: { ...cur, warn: warnBaru } })
            await msg.react('✅').catch(() => {})
            return msg.reply(warnBaru > 0 ? `antitagsw: pelanggaran kena warn +${warnBaru}` : 'antitagsw: tanpa warn, pesan tag status cuma dihapus')
        }

        const aksi = sisa[sisa.length - 1]
        const nyala = ['on', 'true', '1', 'aktif', 'enable'].includes(aksi)
        const mati = ['off', 'false', '0', 'disable', 'nonaktif'].includes(aksi)
        if (!nyala && !mati) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`Harus diakhiri on atau off\n` + helpText(msg.prefix))
        }

        const nextWarn = warnBaru !== null ? warnBaru : penaltyAnti(cur.warn, 1)
        updateGroup(msg.from, { antitagsw: { on: nyala, warn: nextWarn } })
        await msg.react('✅').catch(() => {})
        return msg.reply(`📢 antitagsw: *${nyala ? 'ON' : 'OFF'}* · ${teksPenalty(nextWarn)}`)
    } catch (err) {
        if (debugAktif()) logError('antitagsw', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'antitagsw', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['antitagsw'],
        Alias: ['antiswtag', 'antigcswtag'],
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
        help: ['⌘ 𝕒𝕟𝕥𝕚𝕥𝕒𝕘𝕤𝕨', '', '❓ Menghapus Otomatis Pesan Tag Status Grup.'],
        proses: ['⏳ Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
