
import { readFileSync } from 'node:fs'
import { getConfig, saveConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import { DESIGNS } from '../general/menu.js'
import { pathAset } from '../../lib/function/asset.js'

const label = (v) => `${v} → ${DESIGNS[v]?.name ?? '?'} (${DESIGNS[v]?.desc ?? '-'})`

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const config = getConfig()
        const raw = (msg.args?.[0] ?? '').trim()

        if (DESIGNS[raw]) {
            config.menuType = raw
            saveConfig(config)
            await msg.react('✅').catch(() => {})
            return msg.reply(`✅ design menu → ${label(raw)}`)
        }

        if (raw) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`pilihan itu tidak ada · pakai: ${msg.prefix}setmenu <${Object.keys(DESIGNS).join('|')}>`)
        }

        const current = String(config.menuType || '1')
        const botName = config.ConfigBot?.Bot?.Name || 'Bot'

        const sharp = (await import('sharp')).default
        const jpegThumb = await sharp(readFileSync(pathAset('landscape2')))
            .resize(300, 170).jpeg({ quality: 80 }).toBuffer()

        const rows = Object.keys(DESIGNS).map((n) => ({
            header: '',
            title: `${n}. ${DESIGNS[n].name}`,
            description: DESIGNS[n].desc + (n === current ? ' · aktif' : ''),
            rowId: `${msg.prefix}setmenu ${n}`,
            id: `${msg.prefix}setmenu ${n}`
        }))

        await msg.client.message.send(msg.from, {
            interactiveMessage: {
                header: {
                    hasMediaAttachment: true,
                    locationMessage: {
                        jpegThumbnail: jpegThumb,
                        name: `--- 「 ${botName} 」 ---`,
                        address: `design aktif: ${current} · ${DESIGNS[current]?.name ?? 'Kartu'}`
                    }
                },
                body: {
                    text: `🎨 pilih design menu\n` +
                          `sekarang: ${current} — ${DESIGNS[current]?.name ?? 'Kartu'}\n` +
                          `tap salah satu`
                },
                footer: { text: botName },
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [{
                        name: 'single_select',
                        buttonParamsJson: JSON.stringify({
                            title: 'pilih design menu',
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

        await msg.react('🎨').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('setmenu', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'setmenu', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['setmenu'],
        Alias: ['setmenudesign', 'menudesign'],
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
            '\u2318 setmenu',
            '',
            '❓ Mengatur Desain Menu',
            '📌 Contoh: <prefix>setmenu <desain>'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
