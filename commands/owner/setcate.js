import { readFileSync } from 'node:fs'
import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { CATE_DESIGNS, cateTypeAktif, simpanCateType, labelCateType, thumbLandscape } from '../../lib/handler/catetype.js'

const daftarId = () => Object.keys(CATE_DESIGNS).join(' | ')

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const raw = (msg.args?.[0] ?? '').trim()

        if (raw) {
            if (!CATE_DESIGNS[raw]) {
                await msg.react('❌').catch(() => {})
                return msg.reply(`pilihan itu tidak ada · pakai: ${msg.prefix}setcate <${daftarId()}>`)
            }
            const hasil = simpanCateType(raw)
            if (!hasil.ok) throw new Error(hasil.alasan)
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ design .cate → ${labelCateType(raw)}`)
        }

        const current = cateTypeAktif()
        const botName = config?.ConfigBot?.Bot?.Name || 'Bot'
        const jpegThumb = await thumbLandscape(300, 170)

        const rows = Object.keys(CATE_DESIGNS).map((n) => ({
            header: '',
            title: `${n}. ${CATE_DESIGNS[n].name}`,
            description: CATE_DESIGNS[n].desc + (n === current ? '  — AKTIF' : ''),
            rowId: `${msg.prefix}setcate ${n}`,
            id: `${msg.prefix}setcate ${n}`
        }))

        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                header: {
                    hasMediaAttachment: true,
                    locationMessage: {
                        jpegThumbnail: jpegThumb,
                        name: `--- 「 ${botName} 」 ---`,
                        address: `Cate aktif: ${current} — ${CATE_DESIGNS[current].name}`
                    }
                },
                body: {
                    text: `📂 *Pilih Design .cate*\n` +
                          `Sekarang: *${current} — ${CATE_DESIGNS[current].name}*\n\n` +
                          `Tap design yg mau dipakai:`
                },
                footer: { text: botName },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [{
                        name: 'single_select',
                        buttonParamsJson: JSON.stringify({
                            title: 'Pilih Design .cate',
                            sections: [{
                                title: botName,
                                highlight_label: `Aktif: ${current}`,
                                rows
                            }]
                        })
                    }]
                }
            }
        }, msg.opsiReply())

        await msg.react('📂').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setcate', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setcate', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 1,
        Name: ['setcate'],
        Alias: ['catetype', 'setcatetype'],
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
            '\u2318 setcate',
            '',
            '❓ Mengatur Kategori Tampilan',
            '📌 Contoh: <prefix>setcate <kategori>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
