import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, fetchGroupInfo } from '../../lib/handler/groupfetch.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import {
    mulaiAfk, hapusAfk, cariAfk, formatDurasiAfk, hitungHadiahAfk, beriHadiahAfk
} from '../../lib/handler/afk.js'

async function run(msg, helper) {
    try {
        if (!getGroup(msg.from)) await fetchGroupInfo(msg.client, msg.from)
        const lid = cleanId(msg.senderLid || msg.senderBare || '')
        if (!lid) {
            await msg.react('❌').catch(() => {})
            return msg.reply('ID Anda Tidak Terbaca, Silakan Coba Lagi')
        }

        const isi = (msg.args ?? []).map((a) => String(a).trim()).filter(Boolean).join(' ')
        const bawah = isi.toLowerCase()

        if (bawah === 'batal' || bawah === 'off' || bawah === 'cancel') {
            const entri = hapusAfk(msg.from, lid)
            if (!entri) {
                await msg.react('ℹ️').catch(() => {})
                return msg.reply('Anda Tidak Sedang AFK')
            }
            const ms = Date.now() - new Date(entri.date).getTime()
            const hadiah = beriHadiahAfk(lid, ms)
            await msg.react('✅').catch(() => {})
            return msg.reply(
                `afk dibatalin · ${formatDurasiAfk(ms)}` +
                (hadiah.koin > 0 ? `\n💰 +${hadiah.koin} koin · +${hadiah.token} token` : '')
            )
        }

        if (!isi || bawah === 'status') {
            const entri = cariAfk(msg.from, lid)
            if (!entri && bawah !== 'status') {
                mulaiAfk(msg.from, lid, 'tanpa alasan')
                await msg.react('💤').catch(() => {})
                return msg.reply('💤 afk · tanpa alasan\ninteraksi apa pun = afk batal')
            }
            if (!entri) {
                await msg.react('ℹ️').catch(() => {})
                return msg.reply('Anda Tidak Sedang AFK, Gunakan: \`' + msg.prefix + 'afk\` buat afk')
            }
            const ms = Date.now() - new Date(entri.date).getTime()
            const hadiah = hitungHadiahAfk(ms)
            const alasan = String(entri.alasan ?? '').trim()
            await msg.react('💤').catch(() => {})
            return msg.reply(
                `💤 afk ${formatDurasiAfk(ms)}` +
                (alasan ? `\nalasan: "${alasan}"` : '') +
                `\nhadiah kalau batal: ${hadiah.koin} koin · ${hadiah.token} token`
            )
        }

        mulaiAfk(msg.from, lid, isi)
        await msg.react('💤').catch(() => {})
        return msg.reply(
            `💤 afk: "${isi.slice(0, 80)}"\n` +
            `interaksi apa pun = afk batal · dapat 1 koin & 1 token / 5 menit`
        )
    } catch (err) {
        if (debugAktif()) logError('afk', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'afk', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['afk'],
        Alias: ['away'],
        Category: ['group'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 afk',
            '',
            '\u2753 Gunakan ;;afk [alasan] Untuk Menandai Diri Sedang AFK'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
