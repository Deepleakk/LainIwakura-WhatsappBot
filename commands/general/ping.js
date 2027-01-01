import { readFileSync } from 'fs'
import os from 'os'
import { proto } from 'zapo-js'
import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { pathAset } from '../../lib/function/asset.js'

const botStartTime = Date.now()

function formatUptime(ms) {
    const s = Math.floor(ms / 1000)
    const hr = Math.floor(s / 3600)
    const min = Math.floor((s % 3600) / 60)
    const sec = s % 60
    return `${hr}hr ${min}min ${sec}sec`
}

function formatBytes(bytes) {
    const gb = bytes / 1024 ** 3
    if (gb >= 1) return `${gb.toFixed(1)}GB`
    return `${(bytes / 1024 ** 2).toFixed(0)}MB`
}

function getCpuUsage() {
    const cpus = os.cpus()
    let totalIdle = 0
    let totalTick = 0
    for (const cpu of cpus) {
        for (const type in cpu.times) totalTick += cpu.times[type]
        totalIdle += cpu.times.idle
    }
    return Math.round(100 - (totalIdle / totalTick) * 100)
}

async function getDiskInfo() {
    try {
        const { execSync } = await import('child_process')
        const out = execSync('df / --output=size,used,avail --block-size=1 | tail -1').toString().trim().split(/\s+/)
        const total = parseInt(out[0])
        const used = parseInt(out[1])
        return {
            used: formatBytes(used),
            total: formatBytes(total),
            usage: `${Math.round((used / total) * 100)}%`
        }
    } catch {
        return { used: 'N/A', total: 'N/A', usage: 'N/A' }
    }
}

function getSwapInfo() {
    try {
        const meminfo = readFileSync('/proc/meminfo', 'utf-8')
        const total = Number(/SwapTotal:\s+(\d+) kB/.exec(meminfo)?.[1] || 0) * 1024
        const free = Number(/SwapFree:\s+(\d+) kB/.exec(meminfo)?.[1] || 0) * 1024
        if (!total) return { used: 'N/A', total: 'N/A' }
        return { used: formatBytes(total - free), total: formatBytes(total) }
    } catch {
        return { used: 'N/A', total: 'N/A' }
    }
}

export async function getSystemInfo(latency) {
    const now = Date.now()
    const botUptime = now - botStartTime
    const serverUptime = os.uptime() * 1000
    const totalRam = os.totalmem()
    const freeRam = os.freemem()
    const usedRam = totalRam - freeRam
    const cpus = os.cpus()
    const cpuName = cpus[0]?.model ?? 'Unknown'
    const cores = cpus.length
    const cpuUsage = getCpuUsage()
    const memUsage = process.memoryUsage()
    const minHeap = formatBytes(memUsage.rss)
    const avgHeap = formatBytes(memUsage.heapUsed)
    const maxHeap = formatBytes(memUsage.heapTotal)
    const disk = await getDiskInfo()

    return {
        latency: `${latency}ms`,
        botUptime: formatUptime(botUptime),
        serverUptime: formatUptime(serverUptime),
        cpuName,
        cores: `${cores} Core`,
        cpuUsage: `${cpuUsage}%`,
        minHeap,
        avgHeap,
        maxHeap,
        usedRam: formatBytes(usedRam),
        totalRam: formatBytes(totalRam),
        ramUsage: `${Math.round((usedRam / totalRam) * 100)}%`,
        disk,
        nodeVersion: process.version,
        platform: os.platform(),
        kernel: os.release(),
        arch: os.arch(),
        distro: os.version(),
        hostname: os.hostname(),
        cpuSpeed: `${cpus[0]?.speed ?? 0} MHz`,
        loadAvg: os.loadavg().map((n) => n.toFixed(2)).join(' '),
        swap: getSwapInfo(),
        processUptime: formatUptime(process.uptime() * 1000)
    }
}

async function kirimPing(msg, latency, sent) {
    const { client, from, prefix } = msg
    const sharp = (await import('sharp')).default
    const config = getConfig()
    const botName = config?.ConfigBot?.Bot?.Name || 'Bot'
    const info = await getSystemInfo(latency)

    const thumb = await sharp(readFileSync(pathAset('landscape1')))
        .resize(300, 170)
        .jpeg({ quality: 80 })
        .toBuffer()

    try {
        const sentId = sent?.id ?? sent?.key?.id
        if (sentId) {
            await client.message.send(from, `🏓 Pong! *${info.latency}*`, { editKey: { id: sentId } })
        }
    } catch {}

    const footerText = `🖥️ Server Latention\n\n◊ Response: ${info.latency}\n◊ Bot Uptime: ${info.botUptime}\n◊ Server Uptime: ${info.serverUptime}\n\n🖥️ Server Information\n\n◊ Operating System: ${info.platform}\n◊ NodeJS Version: ${info.nodeVersion}\n\n🖥️ Server Specifications\n\n◊ CPU:\n◈ ${info.cpuName}\n◈ ${info.cores}\n◈ ${info.minHeap}/${info.avgHeap}/${info.maxHeap}\n◈ ${info.cpuUsage} Usage\n\n◊ Disk:\n◈ ${info.disk.used}/${info.disk.total}\n◈ ${info.disk.usage} Usage\n\n◊ Ram:\n◈ ${info.usedRam}/${info.totalRam}\n◈ ${info.ramUsage} Usage`

    await client.message.send(from, {
        buttonsMessage: {
            headerType: proto.Message.ButtonsMessage.HeaderType.LOCATION,
            locationMessage: {
                jpegThumbnail: thumb,
                name: `--- 「 ${botName} 」 ---`,
                address: `⏱️ ${info.botUptime} 💫 ${info.cpuUsage} 💾 ${info.disk.usage}`
            },
            contentText: `Inilah Informasi Keseluruhan System ${botName}`,
            footerText,
            buttons: [
                {
                    buttonId: `${prefix}ping`,
                    buttonText: { displayText: 'Ulangi 🔥' },
                    type: proto.Message.ButtonsMessage.Button.Type.RESPONSE
                },
                {
                    buttonId: `${prefix}menu`,
                    buttonText: { displayText: 'Menu ✨' },
                    type: proto.Message.ButtonsMessage.Button.Type.RESPONSE
                }
            ]
        }
    }, msg.opsiReply())
}

async function run(msg, helper) {
    const { client, from } = msg
    await msg.react('⏳').catch(() => {})
    try {
        const start = Date.now()
        const sent = await client.message.send(from, '⏳ Pinging...', msg.opsiReply())
        const latency = Date.now() - start
        await kirimPing(msg, latency, sent)
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ping', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ping', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ping'],
        Alias: ['p', 'speed'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengambil Informasi Sistem, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Informasi Sistem Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}