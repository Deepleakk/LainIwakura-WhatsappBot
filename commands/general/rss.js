import os from 'node:os'
import process from 'node:process'
import { readFileSync } from 'node:fs'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { jalankanSharp } from '../../lib/media/sharp-pool.js'
import { pathAset } from '../../lib/function/asset.js'

const LINKS = [
    { url: 'https://neal.fun', title: 'Neal.fun', description: 'Interactive fun things on the internet' },
    { url: 'https://theuselessweb.com', title: 'The Useless Web', description: 'One random useless website at a time' },
    { url: 'https://pointerpointer.com', title: 'Pointer Pointer', description: 'Photos of people pointing at your cursor' },
    { url: 'https://windows93.net', title: 'Windows 93', description: 'Welcome to the web of 1993' },
    { url: 'https://placekitten.com', title: 'PlaceKitten', description: 'Adorable kittens for placeholder images' },
    { url: 'https://zzz.com.ua', title: 'ZZZ', description: 'Absolutely nothing to see here' }
]

const THUMBS = () => [
    pathAset('shuffle1'),
    pathAset('shuffle2'),
    pathAset('shuffle3'),
    pathAset('shuffle4'),
    pathAset('shuffle5'),
    pathAset('landscape1'),
    pathAset('landscape2'),
    pathAset('landscape3')
].filter(Boolean)

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)]

function formatBytes(bytes) {
    if (!bytes) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let v = Number(bytes)
    let i = 0
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024
        i++
    }
    return `${v.toFixed(2)} ${units[i]}`
}

function formatUptime(seconds) {
    const s = Math.floor(seconds)
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    const parts = []
    if (d > 0) parts.push(`${d}d`)
    if (h > 0) parts.push(`${h}h`)
    if (m > 0) parts.push(`${m}m`)
    parts.push(`${sec}s`)
    return parts.join(' ')
}

function buatStats() {
    const mem = process.memoryUsage()
    const totalMem = os.totalmem()
    const freeMem = os.freemem()
    const usedMem = totalMem - freeMem
    const cpus = os.cpus()

    return [
        '📊 *System And Memory Stats*',
        '',
        '💾 *Process Memory*',
        `RSS: *${formatBytes(mem.rss)}*`,
        `Heap Used: *${formatBytes(mem.heapUsed)}*`,
        `Heap Total: *${formatBytes(mem.heapTotal)}*`,
        `External: *${formatBytes(mem.external)}*`,
        '',
        '🖥️ *Server Memory*',
        `RAM Used: *${formatBytes(usedMem)}* / *${formatBytes(totalMem)}* (${((usedMem / totalMem) * 100).toFixed(1)}%)`,
        `RAM Free: *${formatBytes(freeMem)}*`,
        '',
        '⚙️ *System Info*',
        `OS: *${os.type()} ${os.release()} (${os.arch()})*`,
        `CPU: *${cpus[0]?.model || 'Unknown'}* (${cpus.length} Cores)`,
        `Node.js: *${process.version}*`,
        `Bot Uptime: *${formatUptime(process.uptime())}*`,
        `Sys Uptime: *${formatUptime(os.uptime())}*`
    ].join('\n')
}

async function ambilThumb() {
    const buf = readFileSync(rand(THUMBS()))
    return jalankanSharp('sharp.thumbCover', { buffer: buf, width: 800, height: 450, quality: 90 })
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const link = rand(LINKS)
        const thumb = await ambilThumb()
        await msg.client.message.send(msg.from, {
            extendedTextMessage: {
                text: `${link.url}\n${buatStats()}`,
                matchedText: link.url,
                title: link.title,
                description: link.description,
                previewType: 0,
                jpegThumbnail: thumb,
                thumbnailWidth: 800,
                thumbnailHeight: 450
            }
        }, msg.opsiReply())
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('rss', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'rss', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['rss'],
        Alias: ['ram', 'mem', 'memory'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Membaca Statistik Memori, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Statistik Memori Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}