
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
import { findByNumber, numberToLid, getUserLevel, expToNextLevel } from '../../lib/handler/lid-cache.js'
import { getUser } from '../../lib/handler/fetchuser.js'
import { getOwnerNumbers } from '../../lib/handler/owner-store.js'
import { getGroup, isGroupAdmin } from '../../lib/handler/groupfetch.js'
import { formatKoin, getKoin } from '../../lib/function/koin.js'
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

// Peta MIDR ARM (`CPU implementer` + `CPU part` di /proc/cpuinfo) → nama CPU.
// Di Android /proc/cpuinfo TIDAK punya `model name`, cuma dua field itu.
const CPU_ARM_PART = {
    '0x41:0xd03': 'ARM Cortex-A53',
    '0x41:0xd04': 'ARM Cortex-A35',
    '0x41:0xd05': 'ARM Cortex-A55',
    '0x41:0xd06': 'ARM Cortex-A65',
    '0x41:0xd07': 'ARM Cortex-A57',
    '0x41:0xd08': 'ARM Cortex-A72',
    '0x41:0xd09': 'ARM Cortex-A73',
    '0x41:0xd0a': 'ARM Cortex-A75',
    '0x41:0xd0b': 'ARM Cortex-A76',
    '0x41:0xd0c': 'ARM Neoverse-N1',
    '0x41:0xd0d': 'ARM Cortex-A77',
    '0x41:0xd40': 'ARM Neoverse-V1',
    '0x41:0xd41': 'ARM Cortex-A78',
    '0x41:0xd42': 'ARM Cortex-A78AE',
    '0x41:0xd44': 'ARM Cortex-X1',
    '0x41:0xd46': 'ARM Cortex-A510',
    '0x41:0xd47': 'ARM Cortex-A710',
    '0x41:0xd48': 'ARM Cortex-X2',
    '0x41:0xd49': 'ARM Neoverse-N2',
    '0x41:0xd4a': 'ARM Cortex-A78C',
    '0x41:0xd4d': 'ARM Cortex-A715',
    '0x41:0xd4e': 'ARM Cortex-X3',
    '0x41:0xd80': 'ARM Cortex-A520',
    '0x41:0xd81': 'ARM Cortex-A720',
    '0x41:0xd82': 'ARM Cortex-X4'
}

function bacaArmCpu() {
    try {
        const info = readFileSync('/proc/cpuinfo', 'utf8')
        const impl = /^CPU implementer\s*:\s*(0x[0-9a-f]+)/mi.exec(info)?.[1]?.toLowerCase()
        const part = /^CPU part\s*:\s*(0x[0-9a-f]+)/mi.exec(info)?.[1]?.toLowerCase()
        if (!impl || !part) return ''
        const kunci = `${impl}:${part}`
        if (CPU_ARM_PART[kunci]) return CPU_ARM_PART[kunci]
        if (impl === '0x41') return `ARM CPU (part ${part})`
        if (impl === '0x51') return `Qualcomm Kryo (part ${part})`
        if (impl === '0x53') return `Samsung Exynos (part ${part})`
        if (impl === '0x4e') return `NVIDIA Denver (part ${part})`
        return `CPU ${impl} part ${part}`
    } catch { return '' }
}

function infoCpu() {
    let model = ''
    let mhz = 0
    let threads = 0
    try {
        const info = readFileSync('/proc/cpuinfo', 'utf8')
        const modelM = info.match(/^(?:model name|Hardware|Processor)\s*:\s*(.+)$/mi)
        if (modelM) model = modelM[1].trim().replace(/\s+/g, ' ')
        const mhzList = [...info.matchAll(/^cpu MHz\s*:\s*([\d.]+)/gmi)]
            .map((m) => Number(m[1]))
            .filter((n) => Number.isFinite(n) && n > 0)
        if (mhzList.length) mhz = Math.max(...mhzList)
        const proc = (info.match(/^processor\s*:/gm) ?? []).length
        if (proc > 0) threads = proc
    } catch { }
    if (!model) model = bacaArmCpu()
    try {
        const cpus = os.cpus() ?? []
        if (!model && cpus[0]?.model) model = String(cpus[0].model).trim().replace(/\s+/g, ' ')
        if (!mhz && cpus[0]?.speed) mhz = Number(cpus[0].speed)
        if (!threads && cpus.length) threads = cpus.length
    } catch { }
    // MHz fallback: sysfs cpufreq (kHz) — /proc/cpuinfo Android sering tanpa cpu MHz.
    if (!mhz) {
        for (const p of [
            '/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq',
            '/sys/devices/system/cpu/cpu0/cpufreq/scaling_max_freq',
            '/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_cur_freq'
        ]) {
            try {
                const khz = Number(readFileSync(p, 'utf8').trim())
                if (Number.isFinite(khz) && khz > 0) { mhz = khz / 1000; break }
            } catch { }
        }
    }
    const nCore = jumlahCore()
    return {
        model: model || '-',
        mhz: mhz > 0 ? `${Math.round(mhz)} MHz` : '-',
        threads: threads > 0 ? threads : (Number.isFinite(Number(nCore)) ? Number(nCore) : '-')
    }
}

async function susunBarisSistem(msg, botName) {
    const config = getConfig()
    const fmtUp = (det) => {
        const d = Math.floor(det / 86400), h = Math.floor((det % 86400) / 3600)
        const m = Math.floor((det % 3600) / 60), sc = Math.floor(det % 60)
        return (d ? `${d}h ` : '') + `${h}j ${m}m ${sc}d`
    }
    const gb = (n) => (n / 1024 / 1024 / 1024).toFixed(1)

    const cpu = infoCpu()

    return [
        ['Name', botName],
        ['Mode', String(config?.ConfigBot?.Settings?.Mode ?? 'public')],
        ['Prefix', String(msg.prefix ?? '')],
        ['Server Runtime', fmtUp(os.uptime())],
        ['Bot Runtime', fmtUp(process.uptime())],
        ['Node', process.version],
        ['Core', `${jumlahCore()} Core`],
        ['RAM', `${gb(os.totalmem() - os.freemem())}/${gb(os.totalmem())} GB`],
        ['MHz', cpu.mhz],
        ['Kernel', os.release()],
        ['Architecture', os.arch()],
        ['CPU', cpu.model],
        ['Threads', String(cpu.threads)]
    ]
}

/**
 * Baris informasi user (selengkap kartu profile.js) buat tabel "User Information"
 * di menu type 4. Semua bagian rawan dibungkus try/catch supaya satu data
 * hilang nggak bikin menu gagal total.
 */
async function susunBarisUser(msg, { uname = '', isOwnerNum = false, e = null } = {}) {
    const yn = (v) => (v ? '✅' : '❌')
    const number = String(msg.senderNumber || '').replace(/\D/g, '')
    const lid = String(msg.senderLid || '').replace(/\D/g, '') || numberToLid(number) || ''
    const name = e?.name || findByNumber(number)?.name || msg.pushName || uname || '-'
    const isOwner = e?.owner === true || !!isOwnerNum || msg.isOwner === true

    let isAdmin = false
    if (msg.isGroup) {
        try {
            isAdmin = await isGroupAdmin(msg.client, msg.from, lid || undefined, msg.senderBare || number || lid)
                .catch(() => false)
        } catch { isAdmin = false }
    }
    const role = isOwner ? 'Owner' : (isAdmin ? 'Admin Grup' : (e?.Premium ? 'Premium' : 'User'))

    const meJid = String(msg.client?.auth?.credentials?.meJid ?? '')
    const mDev = /^(\d+):(\d+)@/.exec(meJid)
    const deviceId = mDev ? mDev[2] : ''
    const fullJid = meJid || (lid ? `${lid}@lid` : (number ? `${number}@s.whatsapp.net` : '-'))

    let level = 0
    let exp = 0
    let expNext = 0
    try {
        const lv = getUserLevel(lid || number) || {}
        level = Number(lv.level ?? 0)
        exp = Number(lv.exp ?? 0)
    } catch { }
    try { expNext = Number(expToNextLevel(level, exp)) || 0 } catch { }

    let koinUser = 0
    try { koinUser = getKoin(number || lid) } catch { }

    const baris = [
        ['Nama', name],
        ['Nomor', number ? `+${number}` : '-'],
        ['LID', lid || '-'],
        ['JID', fullJid],
        ['Role', role],
        ['Level', expNext ? `${level} · ${exp}/${exp + expNext} Exp` : String(level)],
        ['Koin', formatKoin(koinUser)],
        ['Token', String(e?.Token ?? 0)],
        ['Premium', yn(e?.Premium === true)],
        ['Owner', yn(isOwner)],
        ['Admin', msg.isGroup ? yn(isAdmin) : '-'],
        ['Status', e?.Banned === true ? 'Banned' : 'Aktif']
    ]

    if (msg.isGroup) {
        try {
            const g = getGroup(msg.from)
            baris.push(['Grup', g?.Subject || '-'])
            baris.push(['Member', String(g?.Size ?? '?')])
            baris.push(['Mode', String(g?.AddressingMode || '?')])
        } catch { }
    }

    try {
        const rodAktif = String(e?.rod ?? (e?.owner === true ? 'devrod' : 'kayu-butut'))
        const umpanAktif = String(e?.bait ?? (e?.owner === true ? 'devbait' : '-'))
        const stokUmpan = (e?.umpan && typeof e.umpan === 'object')
            ? Object.entries(e.umpan)
                .filter(([, n]) => Number(n) > 0)
                .map(([n, j]) => `${n} ${j}`)
                .join(', ')
            : ''
        baris.push(['Rod', rodAktif])
        baris.push(['Umpan', umpanAktif])
        if (stokUmpan) baris.push(['Stok Umpan', stokUmpan])
    } catch { }

    if (deviceId) baris.push(['Device', deviceId])
    return baris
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
                const help = {}
                const seenKat = new Set()
                for (const [, c] of cmdRegistry) {
                    const m = c?.meta
                    if (!m || seenKat.has(m) || m.Active === false) continue
                    seenKat.add(m)
                    const cat = (m.Category?.[0] || 'lain').toLowerCase()
                    if (!(cat in catCount)) continue
                    const names = [...new Set((m.Name ?? []).map(String).filter(Boolean))]
                    commands[cat] = [...new Set([
                        ...(commands[cat] ?? []),
                        ...names
                    ])]
                    if (Array.isArray(c?.help) && c.help.length) {
                        for (const n of names) help[n.toLowerCase()] = c.help
                    }
                }

                const daftarKat = Object.keys(catCount).sort()
                // Data help ikut masuk HTML sheet → kecilkan budget foto supaya
                // total dokumen tetap di bawah BATAS_HTML (200 KB).
                const ukuranHelp = Buffer.byteLength(JSON.stringify(help), 'utf8')
                const perkiraanLain = Math.ceil(ukuranHelp * 1.7) + 37_000
                const budgetFoto = Math.max(12_000, Math.min(168_000, 195_000 - perkiraanLain))
                const fotoBase64 = await siapkanFotoKategori(daftarKat.length, { budgetBytes: budgetFoto })
                const cover = await readFile(pathAset('landscape1')).catch(() => null)
                const audioMenu = await readFile(pathAset('audio')).catch(() => null)
                const produkBuffer = await readFile(pathAset('shuffle1')).catch(() => null)
                const dokumenCoverBuffer = await readFile(pathAset('landscape2')).catch(() => null)

                const tabelInfo = await susunBarisSistem(msg, botName)
                const tabelUser = await susunBarisUser(msg, { uname, isOwnerNum, e: u })
                const community = config?.ConfigBot?.community ?? {}
                const produkUrl = String(community.botLink || '').trim() ||
                    (pn ? `https://wa.me/${pn}` : 'https://wa.me/')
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
                        userTabel: tabelUser,
                        coverBuffer: cover,
                        audioBuffer: audioMenu,
                        audioMimetype: 'audio/mpeg',
                        judulAudio: `${botName} Audio`,
                        fotoBase64,
                        commands,
                        help,
                        produk: {
                            title: `${botName} Menu`,
                            brand: botName,
                            price: 'Free',
                            sale_price: 'Free',
                            url: produkUrl
                        },
                        produkBuffer,
                        dokumenCoverBuffer,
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
