import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getSystemInfo } from './ping.js'

const LOCATIONS = [
    { latitude: -6.2088, longitude: 106.8456, name: 'Jakarta, Indonesia' },
    { latitude: -7.7956, longitude: 110.3695, name: 'Yogyakarta, Indonesia' },
    { latitude: -6.9175, longitude: 107.6191, name: 'Bandung, Indonesia' },
    { latitude: -3.3194, longitude: 114.5908, name: 'Banjarmasin, Indonesia' },
    { latitude: 1.3521, longitude: 103.8198, name: 'Singapore' },
    { latitude: 35.6762, longitude: 139.6503, name: 'Tokyo, Japan' },
    { latitude: -33.8688, longitude: 151.2093, name: 'Sydney, Australia' }
]

function tengahMalam() {
    const d = new Date()
    d.setHours(24, 0, 0, 0)
    return Math.floor(d.getTime() / 1000)
}

function buatKeterangan(info) {
    return `🏓 Response: ${info.latency}\n` +
        `⏱️ Bot Uptime: ${info.botUptime}\n` +
        `🌐 Server Uptime: ${info.serverUptime}\n` +
        `💻 ${info.platform} — Node ${info.nodeVersion}\n` +
        `🧬 Kernel: ${info.kernel} — ${info.arch}\n` +
        `🐧 ${info.distro} — ${info.hostname}\n` +
        `🖥️ ${info.cpuName} (${info.cores}) — ${info.cpuSpeed}\n` +
        `📊 CPU: ${info.cpuUsage} — Load: ${info.loadAvg}\n` +
        `🧠 RSS: ${info.minHeap} — Heap: ${info.avgHeap}/${info.maxHeap}\n` +
        `🗄️ RAM: ${info.usedRam}/${info.totalRam} (${info.ramUsage}) — Swap: ${info.swap.used}/${info.swap.total}\n` +
        `💾 Disk: ${info.disk.used}/${info.disk.total} (${info.disk.usage})\n` +
        `⏳ Process: ${info.processUptime}`
}

function lokasiAcak() {
    return LOCATIONS[Math.floor(Math.random() * LOCATIONS.length)]
}

async function run(msg, helper) {
    const config = getConfig()
    const { client, from } = msg
    await msg.react('⏳').catch(() => {})
    try {
        const start = Date.now()
        const sent = await client.message.send(from, '⏳ Pinging...', msg.opsiReply())
        const latency = Date.now() - start
        const info = await getSystemInfo(latency)

        try {
            const sentId = sent?.id ?? sent?.key?.id
            if (sentId) {
                await client.message.send(from, `🏓 Pong! *${info.latency}*`, { editKey: { id: sentId } })
            }
        } catch {}

        await client.message.send(from, {
            type: 'event',
            name: config.ConfigBot?.Bot?.Name || 'Bot',
            description: buatKeterangan(info),
            startTime: Math.floor(Date.now() / 1000),
            endTime: tengahMalam(),
            location: lokasiAcak(),
            extraGuestsAllowed: true,
            isScheduleCall: false
        }, msg.opsiReply())

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('pingv2', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'pingv2', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pingv2'],
        Alias: ['ping2'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        proses: ['⏳ Sedang Mengukur Latensi, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Informasi Sistem Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}