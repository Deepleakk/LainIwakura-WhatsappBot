import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { getProfilePictureBuffer } from '../../lib/handler/getpp.js'

const MAX_ORANG = 50
const CONCURRENCY = 4
const TEKS_KOSONG =
    `🖼 Foto Profil Anda Kosong\n` +
    `pasang pp dulu, terus coba lagi pake ${'{prefix}'}showpp`

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const parts = await withRetry(() => getGroupParticipants(msg.client, msg.from), {
            delayMs: 1200, label: 'showpp metadata'
        })
        const jids = [...new Set(parts.map((p) => p.jid ?? p.lid ?? p.id).filter(Boolean))]
        if (!jids.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('gagal ambil daftar anggota grup')
        }

        const minta = parseInt(msg.args?.[0], 10)
        const limit = Math.min(MAX_ORANG, Math.max(1, Number.isFinite(minta) ? minta : MAX_ORANG))
        const target = jids.slice(0, limit)

        const adaPp = []
        const kosong = []
        const hasil = new Array(target.length)
        let next = 0
        const worker = async () => {
            while (next < target.length) {
                const i = next++
                const jid = target[i]
                const buf = await getProfilePictureBuffer(msg.client, jid).catch(() => null)
                hasil[i] = { jid, buf }
            }
        }
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, target.length) }, worker))

        for (const r of hasil) {
            if (!r) continue
            if (r.buf?.length) adaPp.push({ jid: r.jid, buf: r.buf })
            else kosong.push(r.jid)
        }

        const blocks = adaPp.map((x) => ({
            recipients: [x.jid],
            image: x.buf,
            caption: `🖼 *Show PP*\n\nIni Foto Profil Anda`
        }))
        if (kosong.length) {
            blocks.push({ recipients: kosong, text: TEKS_KOSONG.replace('{prefix}', msg.prefix) })
        }
        if (!blocks.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply('Tidak Ada member yang bisa diproses')
        }

        await msg.client.message.send(msg.from, { sbpr: blocks })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('showpp', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'showpp', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['showpp'],
        Alias: ['ppku', 'gpp', 'showprofile'],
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
            '\u2318 showpp',
            '',
            '\u2753 Gunakan ;;showpp Untuk Menampilkan Foto Profil'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
