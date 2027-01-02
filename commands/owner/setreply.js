
import {
    REPLY_TYPES,
    DAFTAR_TYPE,
    labelReplyType,
    normalisasiReplyType,
    replyTypeAktif,
    simpanReplyType,
    communityInfo,
    thumbShuffle
} from '../../lib/handler/replytype.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'

async function run(msg, helper) {
    try {
        const raw = String(msg.args?.[0] ?? '').trim()
        const config = (await import('../../lib/handler/session-config.js')).getConfig()

        if (/^\d+$/.test(raw) && REPLY_TYPES[Number(raw)]) {
            const tipe = simpanReplyType(normalisasiReplyType(raw))
            logError('[setreply]', JSON.stringify({ jid: msg.from, tipe }))
            await msg.react('✅').catch(() => {})
            const info = REPLY_TYPES[tipe]
            return msg.reply(`type reply di ubah ke *${tipe}* — ${info?.nama ?? ''}\n${info?.deskripsi ?? info?.singkat ?? ''}`)
        }

        if (raw) {
            await msg.react('❌').catch(() => {})
            return msg.reply(
                `tipe "${raw}" tidak ada · pilih: ${DAFTAR_TYPE.join('|')}`
            )
        }

        const aktif = replyTypeAktif()
        const botName = config?.ConfigBot?.Bot?.Name || 'Bot'
        const c = communityInfo()

        const jpegThumb = await thumbShuffle(300, 170)

        const buatRow = (t) => ({
            header: '',
            title: `${t}. ${REPLY_TYPES[t].nama}`,
            description: REPLY_TYPES[t].deskripsi.slice(0, 72),
            rowId: `${msg.prefix}setreply ${t}`,
            id: `${msg.prefix}setreply ${t}`
        })
        // highlight_label TIDAK dihapus — cuma pindah ke section milik tipe
        // yang lagi aktif (section berisi row aktif saja). Row lain tetap di
        // section biasa tanpa highlight.
        const rowsSebelum = DAFTAR_TYPE.filter((t) => t < aktif).map(buatRow)
        const rowsSesudah = DAFTAR_TYPE.filter((t) => t > aktif).map(buatRow)
        const sections = []
        if (rowsSebelum.length) sections.push({ title: 'Tipe Reply', rows: rowsSebelum })
        sections.push({ title: 'Tipe Aktif', highlight_label: 'Aktif', rows: [buatRow(aktif)] })
        if (rowsSesudah.length) sections.push({ title: 'Tipe Lain', rows: rowsSesudah })

        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                header: {
                    hasMediaAttachment: true,
                    locationMessage: {
                        jpegThumbnail: jpegThumb,
                        name: `--- 「 ${botName} 」 ---`,
                        address: `Tipe aktif: ${aktif} — ${REPLY_TYPES[aktif].nama}`
                    }
                },
                body: {
                    text: `🔁 *Pilih Tipe Reply*\n` +
                          `Sekarang: *${aktif} — ${REPLY_TYPES[aktif].nama}*\n` +
                          `${REPLY_TYPES[aktif].deskripsi}\n\n` +
                          `🌱 *Community* (buat type 3-7)\n` +
                          `link: ${c.botLink || '(kosong)'}\n` +
                          `nama: ${c.linkName || '(kosong)'}\n` +
                          `newsletter: ${c.newsletterName || '(kosong)'} (${c.newsletterId || '-'})\n\n` +
                          `Tap row buat ganti tipe:`
                },
                footer: { text: botName },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [{
                        name: 'single_select',
                        buttonParamsJson: JSON.stringify({
                            title: 'Pilih Tipe Reply',
                            sections
                        })
                    }]
                }
            }
        }, msg.opsiReply())

        await msg.react('🔁').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setreply', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setreply', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setreply'],
        Alias: ['rtype', 'tipereply'],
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
            '\u2318 setreply',
            '',
            '❓ Mengatur Gaya Balasan',
            '📌 Contoh: <prefix>setreply <tipe>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
