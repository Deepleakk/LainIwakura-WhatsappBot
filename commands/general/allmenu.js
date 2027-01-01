import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { getConfig } from '../../lib/handler/session-config.js'
import { nsfwBoleh } from '../../lib/handler/nsfw.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { kumpulkanKategori, urutkanKategori } from '../../lib/handler/kategori.js'
import { communityInfo } from '../../lib/handler/replytype.js'
import { thumbLandscape } from '../../lib/handler/catetype.js'
import { pathAset } from '../../lib/function/asset.js'

function hitungTotal(cats) {
    return Object.values(cats).reduce((n, l) => n + l.length, 0)
}

function buatBlok(prefix, cats, total) {
    const baris = [
        '╭⊣ ₋⁺.`⊹ 𝕒𝕝𝕝𝕞𝕖𝕟𝕦 ⊹`.⁺₋ ⊢╼',
        `│⌑ Total ${total} Commands`,
        '│╾─────────────────────╼'
    ]
    for (const cat of urutkanKategori(cats)) {
        const title = cat.charAt(0).toUpperCase() + cat.slice(1)
        baris.push(`│⌑ ⌜ ${title} ⌟`)
        baris.push('│')
        for (const n of [...new Set(cats[cat])].sort()) {
            baris.push(`│⊦ ${prefix}${n}`)
        }
        baris.push('│╾─────────────────────╼')
    }
    return baris.join('\n')
}

async function uploadVideoGif(client) {
    try {
        const video = await readFile(pathAset('video'))
        const up = await client?.message?.upload?.(video, { type: 'video', mimetype: 'video/mp4' })
        if (!up?.url) return null
        return {
            url: up.url,
            directPath: up.directPath,
            mediaKey: up.mediaKey,
            fileSha256: up.fileSha256,
            fileEncSha256: up.fileEncSha256,
            fileLength: video.length,
            mediaKeyTimestamp: up.mediaKeyTimestamp,
            mimetype: 'video/mp4',
            gifPlayback: true
        }
    } catch {}
    return null
}

async function run(msg, helper) {
    const config = getConfig()
    await msg.react('⏳').catch(() => {})
    try {
        const nsfw = nsfwBoleh(msg)
        const cats = kumpulkanKategori(nsfw)
        const total = hitungTotal(cats)
        const botName = config.ConfigBot?.Bot?.Name || 'Bot'
        const community = communityInfo()
        const teksMenu = buatBlok(msg.prefix, cats, total)
        const videoMsg = await uploadVideoGif(msg.client)
        const quoteThumb = await thumbLandscape(300, 300)

        const pn = String(config?.ConfigBot?.Bot?.PairingNumber || msg.senderNumber || '').replace(/\D/g, '')
        const urlPromo = community.linkch || community.botLink || (pn ? `https://wa.me/${pn}` : 'https://www.whatsapp.com/')

        const contextInfo = {
            mentionedJid: [],
            groupMentions: [],
            statusAttributions: [],
            forwardingScore: 999,
            isForwarded: true,
            forwardedNewsletterMessageInfo: {
                newsletterJid: community.newsletterId,
                serverMessageId: Math.floor(Math.random() * 90000) + 1000,
                newsletterName: community.newsletterName
            },
            forwardOrigin: 0,
            stanzaId: randomBytes(5).toString('hex'),
            participant: '0@s.whatsapp.net',
            quotedMessage: {
                orderMessage: {
                    orderId: String(Math.floor(Math.random() * 1e16)).padStart(16, '0'),
                    thumbnail: quoteThumb,
                    itemCount: total,
                    status: 1,
                    surface: 1,
                    message: 'All Menu',
                    orderTitle: botName,
                    sellerJid: '',
                    token: randomBytes(32).toString('base64'),
                    totalAmount1000: 0,
                    totalCurrencyCode: 'USD',
                    messageVersion: 2,
                    contextInfo: {
                        mentionedJid: [],
                        groupMentions: [],
                        statusAttributions: [],
                        mediaDomainInfo: { mediaKeyDomain: 2 }
                    }
                }
            }
        }

        if (videoMsg) videoMsg.contextInfo = contextInfo

        await msg.client.message.send(msg.from, {
            messageContextInfo: {
                threadId: [],
                messageSecret: randomBytes(32)
            },
            interactiveMessage: {
                header: videoMsg
                    ? { hasMediaAttachment: true, videoMessage: videoMsg }
                    : { hasMediaAttachment: false },
                body: { text: teksMenu },
                contextInfo,
                nativeFlowMessage: {
                    messageVersion: 1,
                    buttons: [
                        {
                            name: 'quick_reply',
                            buttonParamsJson: JSON.stringify({
                                display_text: 'Menu Utama 🍡',
                                id: `${msg.prefix}menu`
                            })
                        },
                        {
                            name: 'quick_reply',
                            buttonParamsJson: JSON.stringify({
                                display_text: 'Ping 🏓',
                                id: `${msg.prefix}ping`
                            })
                        }
                    ],
                    messageParamsJson: JSON.stringify({
                        limited_time_offer: {
                            text: `${total} command siap dipakai!`,
                            url: urlPromo,
                            copy_code: `${msg.prefix}allmenu`,
                            expiration_time: Math.floor(Date.now() / 1000) + 24 * 3600
                        }
                    })
                }
            }
        })

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('allmenu', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'allmenu', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['allmenu'],
        Alias: ['listcmd'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengumpulkan Seluruh Command, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Seluruh Command Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
