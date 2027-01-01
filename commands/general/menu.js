
import os from 'node:os'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ffmpeg } from '../../lib/function/ffmpeg-setup.js'
import { getConfig } from '../../lib/handler/session-config.js'
import pkg from '../../package.json' with { type: 'json' }
import { commands as cmdRegistry } from '../../lib/handler/commandLoader.js'
import { nsfwBoleh, kategoriDisembunyikan } from '../../lib/handler/nsfw.js'
import { findByNumber } from '../../lib/handler/lid-cache.js'
import { getUser } from '../../lib/handler/fetchuser.js'
import { getOwnerNumbers } from '../../lib/handler/owner-store.js'
import { balasError, buildErrorReport, debugAktif, logBox, logError } from '../../lib/handler/log.js'
import { withRetry } from '../../lib/function/retry.js'
import { NativeCarousel } from '../../lib/function/messagebuilder.js'
import { resolveMediaHeader } from '../../lib/function/mediaheader.js'
import { daftarShuffle, pathAset } from '../../lib/function/asset.js'

function jumlahCore() {
    try {
        const n = Number(os.availableParallelism?.())
        if (Number.isFinite(n) && n > 0) return n
    } catch { }
    try {
        const cpuinfo = readFileSync('/proc/cpuinfo', 'utf8')
        const n = (cpuinfo.match(/^processor\s*:/gm) ?? []).length
        if (n > 0) return n
    } catch { }
    try {
        const n = os.cpus()?.length
        if (Number.isFinite(n) && n > 0) return n
    } catch { }
    return '?'
}

async function susunBarisSistem(msg, botName) {
    const config = getConfig()
    const fmtUp = (det) => {
        const d = Math.floor(det / 86400), h = Math.floor((det % 86400) / 3600)
        const m = Math.floor((det % 3600) / 60), sc = Math.floor(det % 60)
        return (d ? `${d}h ` : '') + `${h}j ${m}m ${sc}d`
    }
    const gb = (n) => (n / 1024 / 1024 / 1024).toFixed(1)

    let level = { level: 0, exp: 0 }
    try {
        const { getUserLevel } = await import('../../lib/handler/lid-cache.js')
        for (const k of [msg.senderNumber, msg.senderBare, msg.senderLid].filter(Boolean)) {
            const d = getUserLevel(k)
            if (d && ((d.level ?? 0) > (level.level ?? 0) ||
                ((d.level ?? 0) === (level.level ?? 0) && (d.exp ?? 0) > (level.exp ?? 0)))) {
                level = { level: d.level ?? 0, exp: d.exp ?? 0 }
            }
        }
    } catch { }

    let token = '-'
    try {
        const u = getUser(msg.senderNumber || msg.senderBare)
        token = u?.Token === -1 ? '∞' : String(u?.Token ?? '-')
    } catch { }

    return [
        ['Name', botName],
        ['Mode', String(config?.ConfigBot?.Settings?.Mode ?? 'public')],
        ['Prefix', String(msg.prefix ?? '')],
        ['Server Runtime', fmtUp(os.uptime())],
        ['Bot Runtime', fmtUp(process.uptime())],
        ['Node', process.version],
        ['Core', `${jumlahCore()} Core`],
        ['RAM', `${gb(os.totalmem() - os.freemem())}/${gb(os.totalmem())} GB`],
        ['Kernel', os.release()],
        ['Level', String(level.level ?? 0)],
        ['Experience', String(level.exp ?? 0)],
        ['Token', token]
    ]
}

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)]
const randHex = (n) => randomBytes(n).toString('hex').toUpperCase()
const randDigits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('')

const SHUFFLE = () => {
    const list = daftarShuffle()
    return list.length ? list : [pathAset('shuffle1')]
}
const LOCS = [
    'Jakarta, Indonesia', 'Bandung, Indonesia', 'Surabaya, Indonesia',
    'Yogyakarta, Indonesia', 'Medan, Indonesia', 'Makassar, Indonesia',
    'Semarang, Indonesia', 'Denpasar, Indonesia', 'Palembang, Indonesia'
]

const QUOTES = [
    'Setiap langkah kecil membawa kamu lebih dekat ke tujuan. 💪',
    'Jangan menyerah, hari ini belum berakhir. ✨',
    'Konsisten lebih penting daripada sempurna. 🚀',
    'Kegagalan adalah cara belajar, bukan akhir dari segalanya. 🌟',
    'Percaya pada prosesnya — hasil datang buat yg sabar. 🌈',
    'Kamu lebih kuat dan mampu dari yang kamu kira. 🔥',
    'Hari esok milik mereka yg berusaha hari ini. ☀️',
    'Bangkit tiap kali jatuh, itu tanda kamu juara. 🏆',
    'Kerja keras hari ini adalah hasil manis esok hari. 🍯',
    'Tetap positif, rezeki itu udah ada jalannya. 🌻'
]

export const DESIGNS = {
    '1': { name: 'Kartu', desc: 'Kartu single_select (design case 1)' },
    '2': { name: 'Carousel', desc: 'Carousel per kategori (design case 2)' },
    '3': { name: 'Bottom Sheet', desc: 'Bottom sheet quick_reply per kategori (design case 3)' },
    '4': { name: 'Rich Card', desc: 'Kartu richResponse (GenAIFilePrimitive) + preview gambar (design case 4)' },
    '5': { name: 'A2UI Landscape', desc: 'Bloks widget A2UI: header landscape + tombol kategori (design case 5)' }
}

const goodTime = () => {
    const h = new Date(Date.now() + 7 * 3600e3).getUTCHours()
    if (h >= 5 && h < 12) return 'Good Morning!'
    if (h >= 12 && h < 17) return 'Good Afternoon!'
    if (h >= 17 && h < 21) return 'Good Evening!'
    return 'Good Night!'
}

const getDuration = (buffer) => new Promise((resolve) => {
    const p = join(tmpdir(), `menu-dur-${randHex(6)}`)
    writeFile(p, buffer)
        .then(() => {
            ffmpeg.ffprobe(p, (err, data) => {
                unlink(p).catch(() => {})
                const sec = Number(data?.format?.duration)
                resolve(Number.isFinite(sec) ? Math.max(1, Math.round(sec)) : 1)
            })
        })
        .catch(() => resolve(1))
})

async function run(msg, helper) {
    const config = getConfig()
    await msg.react('⏳').catch(() => {})
    try {
        const sharp = (await import('sharp')).default
        const botName = config.ConfigBot?.Bot?.Name || 'Bot'
        const pn = String(config.ConfigBot?.Bot?.PairingNumber || '').replace(/\D/g, '')

        const nsfw = nsfwBoleh(msg)
        const seen = new Set()
        const catCount = {}
        for (const [, c] of cmdRegistry) {
            const m = c?.meta
            if (!m || seen.has(m) || m.Active === false) continue
            seen.add(m)
            const cat = (m.Category?.[0] || 'lain').toLowerCase()
            if (kategoriDisembunyikan(cat, nsfw)) continue
            catCount[cat] = (catCount[cat] ?? 0) + [...new Set(m.Name || [])].filter(Boolean).length
        }
        const rows = Object.keys(catCount).sort().slice(0, 10).map(cat => ({
            header: 'MENU',
            title: cat.charAt(0).toUpperCase() + cat.slice(1),
            description: `${catCount[cat]} command`,
            id: `${msg.prefix}cate ${cat}`
        }))

        const uname = findByNumber(msg.senderNumber)?.name || msg.pushName || 'User'
        const u = getUser(msg.senderNumber) || {}
        const isOwnerNum = getOwnerNumbers().includes(msg.senderNumber)
        const role = isOwnerNum ? 'Owner' : u.Premium ? 'Premium' : 'Free'
        const total = Object.values(catCount).reduce((n, c) => n + c, 0)
        const mode = config.ConfigBot?.Settings?.Mode ?? 'self'

        const footer = [
            `⁺₊⊹ 💫 ${botName} Menu ⊹₊⁺`,
            '',
            '`Feel Free To Use This Bot! 🙂‍↔️`',
            '',
            '╭─┤⋆₊⊹ User Status ⊹₊⋆',
            `├ ◈ Name  : ${uname}`,
            `├ ◈ Role  : ${role}`,
            `├ ◈ Token : ${u.Token ?? 0}`,
            '└─────────┘',
            '╭─┤⋆₊⊹ System Status ⊹₊⋆',
            `├ ◈ Bot version    : ${pkg.version}`,
            `├ ◈ Bot mode       : ${mode}`,
            `├ ◈ Total Commands : ${total}`,
            '├ ◈ Library        : zapo-js',
            '└──────────────────┘'
        ].join('\n')

        const offerThumb = await sharp(await readFile(pathAset('landscape3')))
            .resize(300, 170).jpeg({ quality: 80 }).toBuffer()
        const rawQuote = await readFile(rand(SHUFFLE()))
        const quoteThumb = await sharp(rawQuote)
            .resize(300, 300, { fit: 'cover' })
            .jpeg({ quality: 80 })
            .toBuffer()

        const senderJid = msg.senderLid ? `${msg.senderLid}@lid` : `${msg.senderNumber}@s.whatsapp.net`
        const orderQuote = {
            stanzaId: randHex(10),
            participant: '0@s.whatsapp.net',
            quotedMessage: {
                orderMessage: {
                    orderId: randDigits(16),
                    thumbnail: quoteThumb,
                    itemCount: total,
                    status: 1,
                    surface: 1,
                    message: uname,
                    orderTitle: botName,
                    sellerJid: pn ? `${pn}@s.whatsapp.net` : '',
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
            },
            mentionedJid: [senderJid]
        }

        const kirimAudioMenu = async () => {
            const audio = await readFile(pathAset('audio'))
            const seconds = await getDuration(audio)
            const up = await withRetry(() => msg.client.message.upload(audio, { type: 'audio', mimetype: 'audio/mpeg' }), { delayMs: 1000, label: 'menu upload audio' })
            await msg.client.message.send(msg.from, {
                audioMessage: {
                    url: up.url,
                    directPath: up.directPath,
                    mediaKey: up.mediaKey,
                    fileSha256: up.fileSha256,
                    fileEncSha256: up.fileEncSha256,
                    fileLength: audio.length,
                    mediaKeyTimestamp: up.mediaKeyTimestamp,
                    mimetype: 'audio/mpeg',
                    seconds,
                    ptt: false,
                    contextInfo: {
                        stanzaId: randHex(10),
                        participant: '0@s.whatsapp.net',
                        remoteJid: 'status@broadcast',
                        quotedMessage: { extendedTextMessage: { text: 'Feel Free To Use! 🍀' } },
                        quotedType: 0
                    }
                }
            })
        }

        if (String(config.menuType || '1') === '4') {
            try {
                const { kirimMenuEnvelope, siapkanFotoKategori } = await import('../../lib/function/menu-native.js')

                const commands = {}
                const seenKat = new Set()
                for (const [, c] of cmdRegistry) {
                    const m = c?.meta
                    if (!m || seenKat.has(m) || m.Active === false) continue
                    seenKat.add(m)
                    const cat = (m.Category?.[0] || 'lain').toLowerCase()
                    if (!(cat in catCount)) continue
                    commands[cat] = [...new Set([
                        ...(commands[cat] ?? []),
                        ...(m.Name ?? []).map(String).filter(Boolean)
                    ])]
                }

                const daftarKat = Object.keys(catCount).sort()
                const fotoBase64 = await siapkanFotoKategori(daftarKat.length)
                const cover = await readFile(pathAset('landscape1')).catch(() => null)
                const audioMenu = await readFile(pathAset('audio')).catch(() => null)

                const tabelInfo = await susunBarisSistem(msg, botName)
                const quotedMenu = msg.key
                    ? {
                        id: msg.key.id,
                        participant: msg.key.participant || msg.key.remoteJid,
                        message: msg.message
                    }
                    : undefined

                try {
                    await withRetry(() => kirimMenuEnvelope(msg.client, msg.from, {
                        botName,
                        uname,
                        total,
                        prefix: String(msg.prefix ?? '').trim() || ';;',
                        kategori: daftarKat,
                        tabel: tabelInfo,
                        coverBuffer: cover,
                        audioBuffer: audioMenu,
                        audioMimetype: 'audio/mpeg',
                        judulAudio: `${botName} Audio`,
                        fotoBase64,
                        commands,
                        quoted: quotedMenu
                    }), { delayMs: 1500, label: 'menu type4 envelope' })
                    await msg.react('✅').catch(() => {})
                    return
                } catch (err) {
                    logError('menu case4 envelope', err)
                    logBox('Menu type 4', [`envelope gagal: ${err?.message ?? err}`, 'jatuh ke desain case 1'])
                }
            } catch (err) {
                logError('menu case4', err)
                logBox('Menu type 4', [`gagal kirim menu: ${err?.message ?? err}`, 'fallback ke desain case 1'])
            }
        }

        if (String(config.menuType || '1') === '5') {
            let terkirim = false
            try {
                const { kirimA2UI } = await import('../../lib/function/a2ui.js')
                const komunitas = config?.ConfigBot?.community ?? {}

                let imageUrl = null
                try {
                    const { catbox } = await import('@itsliaaa/starforge')
                    imageUrl = await catbox(await readFile(pathAset('landscape3')))
                } catch (err) {
                    logBox('Menu type 5', [`upload header gagal: ${err?.message ?? err}`, 'kirim A2UI tanpa Image header'])
                }

                const daftarKat = Object.keys(catCount).sort((a, b) => (catCount[b] ?? 0) - (catCount[a] ?? 0))

                const sistemA2UI = await susunBarisSistem(msg, botName)
                await withRetry(() => kirimA2UI(msg.client, msg.from, {
                    judul: botName,
                    deskripsi: `${goodTime()} ${uname}\n` +
                        `menu utama ${botName}\n` +
                        'pilih 1 kategori buat mulai\n' +
                        'jangan spam ya 😅',
                    imageUrl,
                    kategori: daftarKat,
                    sistem: sistemA2UI,
                    pil: { aktif: false },
                    contextInfo: {
                        mentionedJid: [senderJid],
                        groupMentions: [],
                        statusAttributions: [],
                        stanzaId: orderQuote.stanzaId,
                        participant: orderQuote.participant,
                        quotedMessage: orderQuote.quotedMessage
                    }
                }), { delayMs: 1500, label: 'menu type5 kirim' })
                terkirim = true

                await kirimAudioMenu()
                await msg.react('✅').catch(() => {})
                return
            } catch (err) {
                logError('menu case5', err)
                if (terkirim) {
                    await msg.react('✅').catch(() => {})
                    return
                }
                logBox('Menu type 5', [`gagal kirim A2UI: ${err?.message ?? err}`, 'fallback ke desain case 1'])
            }
        }

        const menuType = String(config.menuType || '1')
        if (menuType === '2') {
            const carousel = new NativeCarousel(msg.client)
                .setBody(' ')
                .setFooter(footer)
                .setContextInfo({
                    mentionedJid: [],
                    groupMentions: [],
                    statusAttributions: [],
                    stanzaId: orderQuote.stanzaId,
                    participant: orderQuote.participant,
                    quotedMessage: orderQuote.quotedMessage
                })
            const kartuShuffle = SHUFFLE()
            carousel.addCard(rows.map((r, i) => ({
                image: kartuShuffle[i % kartuShuffle.length],
                body: `${r.title}\n${r.description}`,
                footer: botName,
                buttons: [{
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({ display_text: `Buka ${r.title}`, id: r.id })
                }]
            })))
            await carousel.send(msg.from)
        } else if (menuType === '3') {
            const header = await resolveMediaHeader(msg.client, 'image', pathAset('landscape1'))
            const vcard = [
                'BEGIN:VCARD',
                'VERSION:3.0',
                `N:;${botName};;;`,
                `FN:${botName}`,
                `TEL;type=Mobile;waid=${pn}:+${pn}`,
                'END:VCARD'
            ].join('\n')
            const tag = `@${msg.senderNumber || msg.senderLid || 'user'}`
            await msg.client.message.send(msg.from, {
                messageContextInfo: {
                    threadId: [],
                    messageSecret: randomBytes(32)
                },
                interactiveMessage: {
                    ...(header ? { header } : {}),
                    body: { text: `hai ${tag}\n\nboot otomatis, pakai aja fiturnya` },
                    footer: { text: uname },
                    nativeFlowMessage: {
                        messageVersion: 1,
                        buttons: [
                            { name: 'single_select', buttonParamsJson: JSON.stringify({ has_multiple_buttons: true }) },
                            { name: 'call_permission_request', buttonParamsJson: JSON.stringify({ has_multiple_buttons: true }) },
                            ...rows.map(r => ({
                                name: 'quick_reply',
                                buttonParamsJson: JSON.stringify({ display_text: `\ud83d\udcc2 ${r.title}`, id: r.id })
                            })),
                            { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'Owner \ud83d\udc51', id: `${msg.prefix}owner` }) },
                            { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'All Menu \ud83d\udccb', id: `${msg.prefix}allmenu` }) },
                            { name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: 'RSS \ud83d\udce1', id: `${msg.prefix}rss` }) }
                        ],
                        messageParamsJson: JSON.stringify({
                            limited_time_offer: {
                                text: goodTime(),
                                url: 'https://www.whatsapp.com/',
                                copy_code: botName,
                                expiration_time: (Date.now() + 604800 * 1000) * 1000
                            },
                            bottom_sheet: {
                                in_thread_buttons_limit: 2,
                                divider_indices: [1, rows.length + 2, 999],
                                list_title: botName,
                                button_title: '📂'
                            }
                        })
                    },
                    contextInfo: {
                        mentionedJid: [senderJid],
                        groupMentions: [],
                        statusAttributions: [],
                        stanzaId: randHex(10),
                        participant: pn ? `${pn}@s.whatsapp.net` : '0@s.whatsapp.net',
                        quotedMessage: {
                            contactMessage: {
                                displayName: `💫 an automated WhatsApp bot`,
                                vcard
                            }
                        },
                        quotedType: 0
                    }
                }
            })
        } else {
            await msg.client.message.send(msg.from, {
                messageContextInfo: {
                    threadId: [],
                    messageSecret: randomBytes(32)
                },
                interactiveMessage: {
                    header: {
                        hasMediaAttachment: true,
                        locationMessage: {
                            name: botName,
                            address: rand(LOCS),
                            jpegThumbnail: offerThumb
                        }
                    },
                    body: { text: ' ' },
                    footer: { text: footer },
                    nativeFlowMessage: {
                        messageVersion: 1,
                        buttons: [
                            {
                                name: 'single_select',
                                buttonParamsJson: JSON.stringify({
                                    title: 'Pilih Kategori',
                                    sections: [{ title: botName, highlight_label: 'KATEGORI', rows }],
                                    icon: 'DEFAULT'
                                })
                            },
                            {
                                name: 'quick_reply',
                                buttonParamsJson: JSON.stringify({ display_text: 'Owner 👑', id: `${msg.prefix}owner` })
                            }
                        ],
                        messageParamsJson: JSON.stringify({
                            limited_time_offer: {
                                text: goodTime(),
                                url: 'https://www.whatsapp.com/',
                                copy_code: botName,
                                expiration_time: Math.floor(Date.now() / 1000) + 604800
                            }
                        })
                    },
                    contextInfo: {
                        mentionedJid: [],
                        groupMentions: [],
                        statusAttributions: [],
                        stanzaId: orderQuote.stanzaId,
                        participant: orderQuote.participant,
                        quotedMessage: orderQuote.quotedMessage
                    }
                }
            })
        }

        await kirimAudioMenu()

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('menu', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'menu', err)).catch(() => {})
    }
}

async function runAuto(msg, helper) {
    return withRetry(() => run(msg, helper), { delayMs: 1200, label: 'menu run' })
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['menu'],
        Alias: [],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Menyiapkan Menu, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Menu Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => runAuto(msg, helper) }
}
