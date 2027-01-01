import os from 'node:os'
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { commands as registry } from '../../lib/handler/commandLoader.js'
import { statusPool } from '../../lib/function/media-worker-pool.js'
import { binaryValid, cariFfmpeg, cariFfprobe } from '../../lib/function/ffbin.js'
import { bacaKebijakan } from '../../lib/handler/restart-manager.js'
import { getConfig } from '../../lib/handler/session-config.js'

const DIR_LOGS = './database/log/error'

const mb = (n) => `${(Number(n || 0) / 1048576).toFixed(1)} MB`

function bagianProses() {
    return [
        `Node ${process.version}`,
        `${process.platform} ${process.arch}`,
        `PID ${process.pid}, Uptime ${Math.floor(process.uptime())} Detik`,
        `CWD ${process.cwd()}`
    ].join('\n')
}

function bagianMemori() {
    const m = process.memoryUsage()
    return [
        `RSS ${mb(m.rss)}`,
        `Heap ${mb(m.heapUsed)} / ${mb(m.heapTotal)}`,
        `External ${mb(m.external)}`
    ].join('\n')
}

function bagianPool() {
    try {
        const s = statusPool()
        return [
            `Worker Hidup ${s.hidup}, Sibuk ${s.sibuk}, Antre ${s.antre}`,
            `Total Job ${s.totalJob}, Dibunuh ${s.workerDibunuh}`,
            `RSS Proses ${mb(s.memoriMB)}${s.memoriAnakMB ? `, Anak ${mb(s.memoriAnakMB)}` : ''}`,
            `Opsi ${JSON.stringify(s.opsi)}`
        ].join('\n')
    } catch (err) {
        return `Gagal Baca Pool: ${err.message}`
    }
}

function bagianFfbin() {
    const baris = []
    const ff = cariFfmpeg()
    const fp = cariFfprobe()
    baris.push(`ffmpeg ${ff ? `${ff} (${binaryValid(ff) ? 'Valid' : 'Tidak Valid'})` : 'Tidak Ditemukan'}`)
    baris.push(`ffprobe ${fp ? `${fp} (${binaryValid(fp) ? 'Valid' : 'Tidak Valid'})` : 'Tidak Ditemukan'}`)

    const dir = join(process.cwd(), '.ffbin')
    if (!existsSync(dir)) {
        baris.push('.ffbin Tidak Ada')
        return baris.join('\n')
    }
    try {
        for (const nama of readdirSync(dir).slice(0, 6)) {
            const p = join(dir, nama)
            const st = lstatSync(p)
            if (st.isSymbolicLink()) {
                const target = readlinkSync(p)
                baris.push(`${nama} → ${target} (${existsSync(p) ? 'Hidup' : 'Rusak'})`)
            } else {
                baris.push(`${nama} (${st.size} Byte)`)
            }
        }
    } catch (err) {
        baris.push(`Gagal Baca .ffbin: ${err.message}`)
    }
    return baris.join('\n')
}

function bagianLog() {
    try {
        const files = readdirSync(DIR_LOGS)
            .filter((f) => f.endsWith('.txt'))
            .map((f) => ({ f, t: statSync(join(DIR_LOGS, f)).mtimeMs }))
            .sort((a, b) => b.t - a.t)
        if (!files.length) return 'Belum Ada Log Error'
        const isi = readFileSync(join(DIR_LOGS, files[0].f), 'utf8').trim().split('\n').slice(-8)
        return [`File ${files[0].f}`, ...isi.map((l) => `  ${l.slice(0, 160)}`)].join('\n')
    } catch (err) {
        return `Gagal Baca Log: ${err.message}`
    }
}

function bagianZapoLog() {
    try {
        const p = join(process.cwd(), 'database/log/zapo.log')
        if (!existsSync(p)) return 'Belum Ada Log Zapo'
        const baris = readFileSync(p, 'utf8').trim().split('\n').filter(Boolean)
        if (!baris.length) return 'Log Zapo Kosong'
        return baris.slice(-5).map((l) => l.slice(0, 200)).join('\n')
    } catch (err) {
        return `Gagal Baca Log Zapo: ${err.message}`
    }
}

function bagianStatus(msg) {
    try {
        const akar = join(process.cwd(), '.auth/state.sqlite')
        if (!existsSync(akar)) return 'Database Tidak Ada'
        const Database = require('better-sqlite3')
        const db = new Database(akar, { readonly: true })
        const total = db.prepare("SELECT COUNT(*) n FROM mailbox_messages WHERE thread_jid LIKE '%broadcast%'").get()
        const terakhir = db.prepare("SELECT sender_jid, timestamp_ms FROM mailbox_messages WHERE thread_jid LIKE '%broadcast%' ORDER BY timestamp_ms DESC LIMIT 1").get()
        db.close()
        const waktu = terakhir?.timestamp_ms
            ? new Date(Number(terakhir.timestamp_ms)).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
            : '-'
        return [
            `Baris Status Di Database ${total?.n ?? 0}`,
            `Status Terakhir ${terakhir?.sender_jid ?? '-'} · ${waktu}`
        ].join('\n')
    } catch (err) {
        return `Gagal Baca Status: ${err.message}`
    }
}

function bagianConfig() {
    try {
        const c = getConfig()?.ConfigBot ?? {}
        const k = bacaKebijakan()
        return [
            `Debug ${c.Settings?.Debug === true ? 'ON' : 'OFF'}`,
            `Owner ${(c.Bot?.Owner ?? []).length} Nomor, Prefix ${(c.Bot?.Prefix ?? []).join(' ')}`,
            `RSS Lunak ${k.rssLimitMB || 'Off'} MB, Keras ${k.rssHardLimitMB || 'Off'} MB`,
            `Token Reset ${c.Settings?.Token?.DailyReset ? 'Aktif' : 'Mati'} ${c.Settings?.TokenResetTime ?? ''}`
        ].join('\n')
    } catch (err) {
        return `Gagal Baca Config: ${err.message}`
    }
}

function versiVoip() {
    try {
        const p = join(process.cwd(), 'node_modules/@zapo-js/voip/package.json')
        return `Versi Plugin ${JSON.parse(readFileSync(p, 'utf8')).version}`
    } catch {
        return 'Versi Plugin Tidak Terbaca'
    }
}

function bagianVoip(msg) {
    const log = Array.isArray(globalThis.__voipLog) ? globalThis.__voipLog : []
    const c = msg?.client
    const plugin = !!c?.voip
    let listener = '-'
    try { listener = typeof c?.listenerCount === 'function' ? c.listenerCount('voip_call_incoming') : '-' } catch {}
    const baris = [
        `Plugin VoIP ${plugin ? 'Ada' : 'Tidak Ada'}`,
        versiVoip(),
        `Listener Panggilan Masuk ${listener}`,
        `AntiCall ${getConfig()?.ConfigBot?.Settings?.AntiCall ? 'Aktif' : 'Nonaktif'}`
    ]
    if (!log.length) baris.push('Belum Ada Event VoIP')
    else for (const e of log.slice(-5)) {
        const jam = new Date(Number(e.waktu) || Date.now()).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })
        baris.push(`${e.nama} ${jam} ${e.callId || '-'}`)
    }

    const mentah = Array.isArray(globalThis.__voipRaw) ? globalThis.__voipRaw : []
    if (!mentah.length) baris.push('Belum Ada Stanza Call Masuk')
    else for (const r of mentah.slice(-5)) {
        const jam = new Date(Number(r.waktu) || Date.now()).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })
        baris.push(`stanza call ${jam} ${r.callId || '-'} [${(r.anak || []).join(',')}]`)
    }
    return baris.join('\n')
}

function susunLaporan(msg) {
    return [
        '🩺 *Diagnosa Runtime*',
        '',
        '*Proses*',
        bagianProses(),
        '',
        '*Memori*',
        bagianMemori(),
        '',
        '*Pool Media*',
        bagianPool(),
        '',
        '*Ffbin*',
        bagianFfbin(),
        '',
        '*Log Error Terakhir*',
        bagianLog(),
        '',
        '*VoIP*',
        bagianVoip(msg),
        '',
        '*Log Zapo*',
        bagianZapoLog(),
        '',
        '*Status Database*',
        bagianStatus(msg),
        '',
        '*Config*',
        bagianConfig(),
        '',
        `*Registry* ${registry.size} Command`
    ].join('\n')
}

async function run(msg, helper) {
    try {
        const laporan = susunLaporan(msg)
        const potongan = laporan.length > 3500 ? laporan.slice(0, 3500) + '\n... (Dipotong)' : laporan
        await msg.reply(potongan)
        await msg.react('🩺').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('diag', err)
        await msg.reply(balasError(msg, 'diag', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['diag'],
        Alias: ['diagnosa', 'cekpanel'],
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
            '⌘ 𝕕𝕚𝕒𝕘',
            '',
            '❓ Menampilkan Diagnosa Runtime Bot',
            '📌 Contoh: <prefix>diag'
        ],
        proses: ['⏳ Sedang Menyusun Diagnosa, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
