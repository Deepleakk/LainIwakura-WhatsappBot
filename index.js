import { existsSync, mkdirSync } from 'node:fs'
import dns from 'node:dns'

// ── MALLOC TUNING (harus SEBELUM alokasi apa pun) ─────────────────────────
// Skia (canvas) & libvips (sharp) itu native: begitu dipakai, glibc nyimpen
// halaman freed di arena & ga balikin ke OS → RSS naik terus walau udah idle.
// Dengan arena dibatasi + trim threshold kecil, memori balik ke OS begitu
// `global.gc()` + trim dipanggil (lib/function/memori.js). Env cuma kebaca
// saat proses start, jadi kalau belum di-set kita re-exec diri sendiri.
const MALLOC_ENV = {
    MALLOC_ARENA_MAX: '2',
    MALLOC_TRIM_THRESHOLD_: '65536',
    MALLOC_MMAP_THRESHOLD_: '131072'
}
// Flag V8: heap dibatasi biar ga sempat melar lalu nyusut (RSS naik-turun),
// dan gc diekspos biar lib/function/memori.js bisa ngelepas native segera.
const NODE_FLAGS = [
    '--max-old-space-size=256',
    '--max-semi-space-size=8',
    '--expose-gc'
]
if (!process.env.__LAINIWAKURA_MALLOC_TUNED) {
    const { spawnSync } = await import('node:child_process')
    // Proses ini = LAUNCHER (ga pernah boot bot). Loop-nya yang bikin restart
    // PROSES beneran: anak exit 75 = minta spawn ulang, code lain = keluar
    // seperti biasa (perilaku lama). Anak ditandai __LAINIWAKURA_SUPERVISED.
    while (true) {
        const mulai = Date.now()
        const anak = spawnSync(process.execPath, [...NODE_FLAGS, ...process.argv.slice(1)], {
            stdio: 'inherit',
            env: {
                ...process.env, ...MALLOC_ENV,
                __LAINIWAKURA_MALLOC_TUNED: '1',
                __LAINIWAKURA_SUPERVISED: '1'
            }
        })
        if (anak.error) break   // gagal re-exec (mis. spawn diblokir) → lanjut apa adanya
        if (anak.status !== 75) process.exit(anak.status ?? 0)
        console.log('\n🔁 Proses minta restart (exit 75) — spawn ulang…\n')
        // jaga-jaga kalau anak langsung mati terus (crash loop) → jangan ngebut
        if (Date.now() - mulai < 5000) await new Promise(r => setTimeout(r, 2000))
    }
}

console.log('\n🚀 Starting Lain Iwakura!\n')

// Autocreate .auth & database bila belum ada
if (!existsSync('./.auth')) mkdirSync('./.auth', { recursive: true })
if (!existsSync('./database')) mkdirSync('./database', { recursive: true })

// ── DNS IPv4-FIRST (harus SEBELUM request jaringan pertama) ───────────────
// Environment ini nggak punya rute IPv6, dan `dns.lookup()` family 0 balikin
// EAI_AGAIN → downloader mati ("getaddrinfo EAI_AGAIN tikcdn.io"). Lihat
// lib/function/dns-ipv4.js. Matikan dengan env DNS_IPV4_FIRST=0.
// Dipasang inline pakai builtin dulu supaya auto-update bootstrap (sebelum
// lib/* ada) tetap bisa resolve GitHub.
function pasangDnsIpv4Dasar() {
    if (globalThis.__LAINIWAKURA_DNS_IPV4__) return
    globalThis.__LAINIWAKURA_DNS_IPV4__ = true
    if (process.env.DNS_IPV4_FIRST === '0') return
    const bungkus = (fn) => function (hostname, options, callback) {
        if (typeof options === 'function') {
            callback = options
            options = {}
        }
        const opt = typeof options === 'number' ? { family: options } : { ...(options || {}) }
        const familyBebas = opt.family === 0 || opt.family === undefined || opt.family === null
        if (!familyBebas || typeof hostname !== 'string') return fn.call(dns, hostname, options, callback)
        return fn.call(dns, hostname, { ...opt, family: 4 }, (err, ...sisa) => {
            if (err) return fn.call(dns, hostname, opt, callback)
            return callback(null, ...sisa)
        })
    }
    dns.lookup = bungkus(dns.lookup)
    if (dns.promises?.lookup) dns.promises.lookup = bungkus(dns.promises.lookup)
}
pasangDnsIpv4Dasar()

// ── AUTO-UPDATE dari GitHub tiap start/restart ────────────────────────────
// Cek + pasang file baru/berubah otomatis sebelum lib/* di-import (biar kode
// baru langsung kepakai). Gagal jaringan saat file lokal sudah lengkap → cuma
// warning lalu lanjut boot. Bootstrap pertama (zip minimal, file inti belum
// ada) → retry beberapa kali; kalau tetap gagal berhenti dengan pesan jelas.
const tidur = (ms) => new Promise((r) => setTimeout(r, ms))

async function siapkanKode(tahap = 'boot') {
    let updater
    try {
        updater = await import('./lib/function/updater.js')
    } catch (err) {
        console.error(`❌ [auto-update] gagal memuat lib/function/updater.js: ${err?.message ?? err}`)
        process.exit(1)
    }
    let hasil = await updater.autoUpdateSaatBoot({ log: console.log, logWarn: console.warn })
    if (hasil.incomplete) {
        const jeda = [2000, 5000, 10000, 15000, 20000]
        for (let i = 0; i < jeda.length && hasil.incomplete; i++) {
            const sebab = hasil.error || hasil.alasan || 'tidak diketahui'
            console.warn(`⚠️ [auto-update] file inti belum lengkap (${sebab}) — coba lagi ${i + 1}/${jeda.length}…`)
            await tidur(jeda[i])
            hasil = await updater.autoUpdateSaatBoot({ log: console.log, logWarn: console.warn })
        }
        if (hasil.incomplete) {
            console.error(
                `❌ [auto-update] GAGAL: file inti bot belum lengkap setelah retry ` +
                `(${hasil.error || hasil.alasan || 'tidak diketahui'}). ` +
                `Pastikan HP online & config.json blok update benar.`
            )
            process.exit(1)
        }
    } else if (!hasil.ok) {
        const sebab = hasil.error || hasil.alasan ||
            (hasil.gagal?.length ? `${hasil.gagal.length} file gagal` : 'tidak diketahui')
        console.warn(`⚠️ [auto-update] dilewati (${tahap}): ${sebab} — lanjut pakai file lokal`)
    } else if (hasil.terpasang || hasil.keyBaru || hasil.npm) {
        console.log(`✅ [auto-update] selesai: ${hasil.terpasang ?? 0} file, ${hasil.keyBaru ?? 0} key config`)
    }
    return hasil
}

await siapkanKode('boot')

// ── Import lib/* DINAMIS setelah auto-update + npm install ────────────────
const { logError, logWarn } = await import('./lib/handler/log.js')
const { mulaiManajerRestart, ambilNotaRestart } = await import('./lib/handler/restart-manager.js')
const { siapkanFfmpeg, diagnosaFfmpeg } = await import('./lib/function/ffbin.js')
try { (await import('./lib/function/dns-ipv4.js')).pasangDnsIpv4() } catch {}

// ── FFMPEG/FFPROBE (.ffbin) — SEBELUM apa pun yang ny-spawn media ──────────
// Symlink `.ffbin` di repo ini nunjuk path absolut mesin dev → di panel RUSAK
// ("spawn ffmpeg ENOENT"), dan `ffmpeg-static` nggak punya biner sama sekali
// kalau postinstall-nya di-skip. siapkanFfmpeg() mereparasi link + nyari
// cadangan (ffmpeg sistem / @ffmpeg-installer) + masukin ke PATH.
const __ff = siapkanFfmpeg()
if (!__ff.ffmpegPath || !__ff.ffprobePath) {
    logWarn(`⚠️ [ffbin] ${!__ff.ffmpegPath ? 'ffmpeg' : 'ffprobe'} nggak ketemu:\n${diagnosaFfmpeg()}`)
}

// Patch fork zapo WAJIB dicek tiap boot (idempotent): kalau `npm install`
// baru jalan / ada update zapo, patch bisa hilang (carousel, airich, NCT
// snapshot, dll). Lebih aman dipastikan di sini daripada cuma postinstall.
try { await import('./lib/handler/patch-zapo.js') } catch (err) { logWarn('⚠️ patch zapo gagal:', err.message) }
try { (await import('./lib/handler/patch-modules.js')).applyModulePatches() } catch (err) { logWarn('⚠️ patch modules gagal:', err.message) }

// ── RAPIKAN database/group.json tiap boot ────────────────────────────────────
// Idempotent: normalisasi tipe/field legacy + samain urutan key + array primitif
// 1 baris. File cuma ditulis kalau memang ada yang beda, jadi aman dipanggil
// terus-terusan (biar file lama yg masih berantakan ikut rapi sendiri).
try {
    const { rapikanSemuaGrup } = await import('./lib/handler/groupfetch.js')
    const { rows, changed } = rapikanSemuaGrup()
    if (changed) console.log(`🧹 database/group.json dirapikan — ${rows} grup`)
} catch (err) { logWarn('⚠️ rapikan group.json gagal:', err.message) }

// ── boot runner: `;;restart` cukup re-import lib/socket.js (cache-busted) +
//    startBot() lagi, TANPA proses baru. Restart PROSES beneran (idle/RSS/
//    jadwal/manual) lewat lib/handler/restart-manager.js → exit 75 → loop
//    launcher di atas yang nge-spawn ulang. ──
let currentClient = null

async function boot(tag) {
    // matiin client lama dulu (kalo ada)
    try { await currentClient?.disconnect?.() } catch {}
    const { startBot } = await import(`./lib/socket.js?t=${tag}`)
    currentClient = await startBot()

    // Manajer restart PROSES: idle 20m / RSS / jadwal 12j (lihat restart-manager.js).
    // Idempotent — boot ulang (;;restart) cuma nge-update client-nya.
    try { mulaiManajerRestart(currentClient) } catch (err) { logWarn('⚠️ manajer restart gagal nyala:', err.message) }
    try {
        const { mulaiPenjagaSider } = await import('./lib/handler/sider.js')
        mulaiPenjagaSider(currentClient)
        const { mulaiPenjagaSewa } = await import('./lib/handler/sewa.js')
        mulaiPenjagaSewa(currentClient)
    } catch {}

    // Reset Token harian (config Settings.Token.DailyReset + TokenResetTime).
    // Dulu fitur ini TIDAK ADA implementasinya — waktu habis, token tidak pernah
    // balik. Modulnya idempoten, jadi aman dipanggil tiap boot/restart.
    try {
        const { mulaiTokenReset } = await import('./lib/handler/tokenreset.js')
        mulaiTokenReset()
    } catch (err) { logWarn('⚠️ token reset harian gagal nyala:', err.message) }

    currentClient.once('connection', async ({ status, reason }) => {
        if (status === 'open' && reason === 'connected') {
            console.log(`✅ RESTART SELESAI (${tag}) — ${currentClient.auth?.credentials?.meJid ?? ''}`)
            // kabarin chat yg minta restart (nota file biar selamat dari restart proses)
            let pending = null
            try { pending = ambilNotaRestart({ withKey: true }) } catch {}
            if (pending?.from) {
                const me = currentClient.auth?.credentials?.meJid ?? '?'
                let opts = {}
                if (pending.key) {
                    try {
                        const { opsiReply } = await import('./lib/handler/replytype.js')
                        opts = opsiReply(pending.key)
                    } catch { opts = { quote: pending.key } }
                }
                currentClient.message.send(pending.from, `✅ *RESTART SELESAI* — proses baru online (${me})`, opts).catch(() => {})
            }
        }
    })
    return currentClient
}

process.on('lainiwakura:restart', () => {
    const tag = Date.now()
    console.log(`🔁 RESTART ${tag} — re-import socket + startBot()…`)
    ;(async () => {
        await siapkanKode('restart')
        await boot(tag)
    })().catch(err => logError('❌ restart gagal:', err))
})

await boot('boot')
