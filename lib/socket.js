import { AsyncLocalStorage } from 'node:async_hooks'
export const blacklistBypassScope = new AsyncLocalStorage()
/**
 * socket.js — inisialisasi WaClient zapo-js.
 * JANGAN DIMODIFIKASI tanpa alasan kuat.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { WaClient, createStore, proto, fetchLatestWaWebVersion, WA_VERSION } from 'zapo-js'
import { isLidJid, normalizeDeviceJid, toUserJid } from 'zapo-js'

/**
 * Versi WA Web untuk connect. Bundled zapo-js (WA_VERSION) bisa KEDALUWARSA —
 * server bisa nolak stanza tertentu (mis. offer call → ack error 412 → berujung
 * 403 failure_locked/lock) dan connect bisa ditolak 405 client_too_old.
 * Makanya: ambil versi terbaru dari sumber publik (fetchLatestWaWebVersion),
 * di-cache sekali per proses; kalau gagal → fallback ke versi bundled.
 */
let cachedWaVersion = null
async function resolveWaWebVersion() {
    if (cachedWaVersion) return cachedWaVersion
    try {
        const v = await fetchLatestWaWebVersion()
        if (v?.version) {
            cachedWaVersion = v.version
            logBox('WA Version', [`latest: ${v.version} (bundled zapo: ${WA_VERSION})`])
            return cachedWaVersion
        }
    } catch (e) {
        logWarn('fetchLatestWaWebVersion gagal — fallback ke versi bundled zapo', e)
    }
    return WA_VERSION
}

// resolver type-attr internal zapo (subpath exports ga ngebolehin, file path aman)
let resolveTypeAttr = null
try {
    ({ resolveMessageTypeAttr: resolveTypeAttr } = await import(
        new URL('../node_modules/zapo-js/dist/esm/message/encode/content.js', import.meta.url).href))
} catch {
    logBox('Warning', ['Resolver type-attr gagal diimpor — auto additionalAttributes NONAKTIF'])
}
import { createSqliteStore } from '@zapo-js/store-sqlite'
import pino from 'pino'
import config from '../config.json' with { type: 'json' }
import { cacheSelf, cleanId, isPnJid, findByLid, LID_CACHE_PATH } from './handler/lid-cache.js'
import { unwrapMessage } from 'zapo-js'
import { exec } from 'node:child_process'
import { promisify } from 'node:util'
import { handleMessage, loadCommands } from './handler.js'
import { cakBugKeluar, antibugConfig } from './handler/antibug.js'
import { logOnline, logStart, logBox, logError, logWarn } from './handler/log.js'
import { voipPlugin } from '@zapo-js/voip'
import { withRetry } from './function/retry.js'
import { catatPesanBot, idDariHasilKirim } from './handler/bot-sent.js'
import { lengkapiOpsiKirim } from './handler/autoquote.js'
import { prewarmReplyType } from './handler/replytype.js'
import { getBlacklistJids, startGroupScheduler, handleGroupEvent, fetchGroupInfo, refreshAllGroups } from './handler/groupfetch.js'
import { openBypass, isBypassOpen, catatDropBlacklist } from './handler/blacklist-bypass.js'
import { isTerminalText } from './handler/terminal.js'
import { syncContactsFromStore } from './handler/contact-sync.js'
import { autojoinChannels } from './handler/autojoin.js'
import { runOptimize } from './handler/db-optimize.js'

// Pastikan folder database/log ada untuk log otomatis
if (!existsSync('./database')) {
    mkdirSync('./database', { recursive: true })
}
if (!existsSync('./database/log')) {
    mkdirSync('./database/log', { recursive: true })
}

// Fungsi tulis log otomatis saat bot mati/stop
function tulisLogBotStop(status, err = null) {
    const now = new Date()
    const timestamp = now.toLocaleString('id-ID', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).replace(/\//g, '-').replace(/:/g, '-')
    const logPath = `database/log/log-${timestamp}.txt`
    const content = `=== Bot Stop ${status} ===
Waktu: ${now.toISOString()}
Error: ${err ? err.message : 'None'}
===============================`
    try {
        writeFileSync(logPath, content, 'utf-8')
        logBox('Log Stop', [`File: ${logPath}`])
    } catch (e) {
        logError('socket', ([`Gagal tulis log stop: ${e.message}`]).join(' '))
    }
}

// Pastikan folder .auth dan database ada
if (!existsSync('./.auth')) {
    mkdirSync('./.auth', { recursive: true })
}
if (!existsSync('./database')) {
    mkdirSync('./database', { recursive: true })
}

const pairingNumber = String(config.ConfigBot?.Bot?.PairingNumber || '').replace(/[^0-9]/g, '')
const sessionId = config.ConfigBot?.Bot?.sessionId || 'lainiwakura'

const FIVE_MIN = 5 * 60 * 1000 // 300000ms

// Memori: aktifkan gc tanpa perlu `node --expose-gc`, lalu pasang pembersih.
// Native (Skia/libvips) nahan halaman walau buffer udah dibuang, jadi gc doang
// ga cukup — lib/function/memori.js juga matiin cache libvips + balikin heap.
const { aktifkanGc, pasangTrimOtomatis } = await import('./function/memori.js')
// Hook negative-ack (patch PATCH-ZAPO-ACK-DIAG) → 463/479 kelihatan di log
const { pasangAckHook } = await import('./handler/ack-diag.js')
pasangAckHook()
// Statistik NCT (patch PATCH-ZAPO-NCT-DEBUG) — buktiin server kirim salt/nggak
const { pasangNctDebug } = await import('./handler/nct-debug.js')
pasangNctDebug()
aktifkanGc()
pasangTrimOtomatis({ tiapMs: 10 * 60 * 1000, ambangMb: 220 })

export async function startBot() {
    logStart()
    await loadCommands()
    // prewarm thumbnail quote design replytype (document/orderMessage) —
    // opsiReply() sinkron, jadi cache disiapkan di background setelah command siap
    void prewarmReplyType().catch(() => {})

    // ── STORE PROVIDERS ────────────────────────────────────────────────────
    // Domain WAJIB (ga bisa 'none'): auth/signal/preKey/session/identity/
    // senderKey/appState/privacyToken — kalau hilang, sesi WA rusak.
    // Domain MAILBOX (messages/threads/contacts) boleh 'none' → zapo ga
    // nyimpen apa-apa (NOOP store, tanpa cache) → hemat disk + I/O + RSS.
    // Diatur dari config.json → ConfigBot.Store (default sqlite semua).
    const storeCfg = config.ConfigBot?.Store ?? {}
    const mailboxMode = (nama) => {
        const v = String(storeCfg[nama] ?? 'sqlite').toLowerCase()
        if (!['none', 'memory', 'sqlite'].includes(v)) {
            logBox('Warning', [`ConfigBot.Store.${nama} = "${v}" ga dikenal → pakai sqlite`])
            return 'sqlite'
        }
        return v
    }
    const providerMailbox = {
        messages: mailboxMode('messages'),
        threads: mailboxMode('threads'),
        contacts: mailboxMode('contacts')
    }
    logBox('Store', [
        `mailbox: messages=${providerMailbox.messages}, threads=${providerMailbox.threads}, contacts=${providerMailbox.contacts}`,
        providerMailbox.messages === 'none' || providerMailbox.threads === 'none' || providerMailbox.contacts === 'none'
            ? '⚠️ salah satu domain mailbox = none → riwayat/thread/kontak TIDAK disimpan (fitur baca DB history mati)'
            : 'semua mailbox disimpan di sqlite'
    ])
    const store = createStore({
        backends: {
            sqlite: createSqliteStore({ path: './.auth/state.sqlite' })
        },
        providers: {
            auth: 'sqlite',
            preKey: 'sqlite',
            session: 'sqlite',
            identity: 'sqlite',
            signal: 'sqlite',
            senderKey: 'sqlite',
            appState: 'sqlite',
            privacyToken: 'sqlite',
            ...providerMailbox
        }
    })

    // Logger zapo tidak lagi 'silent': ditulis ke database/log/zapo.log supaya kegagalan
    // VoIP (offer gagal didekripsi, at capacity, reject gagal) punya jejak. Level 'warn'
    // normal, 'debug' kalau Settings.Debug ON. (Owner 19 Des: "error ga jelas".)
    const levelZapo = (() => {
        try { return config?.ConfigBot?.Settings?.Debug === true ? 'debug' : 'warn' } catch { return 'warn' }
    })()
    const logger = pino({ level: levelZapo }, pino.destination({ dest: './database/log/zapo.log', sync: false }))

    const client = new WaClient({
        store,
        sessionId,
        logger,
        deviceBrowser: 'chrome',
        deviceOsDisplayName: 'Windows',
        deviceOsVersion: '10.0.0',
        connectTimeoutMs: 60_000,   // 1 menit (naik dari default 10s comms timeout)
        iqTimeoutMs: FIVE_MIN,
        mediaTimeoutMs: FIVE_MIN,
        markOnlineOnConnect: true,
        // versi WA Web selalu terbaru (anti 412/405 client_too_old), auto-recover kalau tetap 405
        version: resolveWaWebVersion,
        recoverFromClientTooOld: true,
        // voip (group call play, dll): client.voip + event voip_*
        plugins: [voipPlugin({ maxConcurrentCalls: 5 })],
    })

    // pasang handler group-call play (antrian per grup, auto-next, dll)
    try { (await import('./handler/voip-gc.js')).pasangVoipGC(client) } catch (e) { logWarn('pasang voip-gc gagal', e) }

    // starforge: nambahin method kayak client.sendAlbum() (album message beneran)
    try {
        const { extendSocket } = await import('@itsliaaa/starforge')
        extendSocket(client)
    } catch (e) { logError('socket', ([`Starforge extendSocket gagal: ${e.message}`]).join(' ')) }

    // helper proto: nempelin client.proto.* / client.carousel() dll
    // (builder proto yang belum punya typed builder di zapo-js)
    try {
        const { extendClient } = await import('./function/clientExtender.js')
        extendClient(client)
    } catch (e) { logError('socket', ([`extendClient gagal: ${e.message}`]).join(' ')) }

    // samain format message-id ke klien Android ASLI (md5 + 0xac,32 hex uppercase)
    // — default zapo = gaya web "3EB0…" → ke-detect beda sama official client
    try { client.message.messageDispatch.mobileMessageIdFormat = () => true } catch {}

    // GUARD payload senyap: content object yg proto-encode → 0 byte (field ga
    // dikenal zapo, misal noteMessage top-level) = pesan terkirim TAPI NGGAK
    // MUNCUL tanpa error. Di-reject biar .eval / .crm langsung nunjukin fieldnya.
    const __origSend = client.message.send.bind(client.message)
    const __seen = new Set()
    client.message.send = (jid, content, opts) => {
        // AUTO-QUOTE: kiriman command ke chat yg sama tanpa quote → dilengkapi
        // quote + metadata replytype (konten tak kompatibel di-skip otomatis).
        try { opts = lengkapiOpsiKirim(jid, content, opts) } catch { /* jangan bikin send gagal */ }
        // Block pengiriman pesan ke grup yang di-blacklist
        // Bypass: (1) AsyncLocalStorage scope, (2) fallback window owner-bypass
        // — ALS bisa ke-reset kalau ada gap async di jalur zapo, jadi window
        // 8 detik dari blacklist-bypass.js nge-backup supaya respon owner
        // tetap tembus ke grup blacklist.
        if (typeof jid === 'string' && jid.endsWith('@g.us') && !opts?._ignoreBlacklist
            && !blacklistBypassScope.getStore() && !isBypassOpen(jid)) {
            try {
                if (getBlacklistJids().has(jid)) {
                    catatDropBlacklist(jid)
                    return Promise.resolve({ key: { remoteJid: jid, id: 'blacklisted_drop' } })
                }
            } catch {}
        }
        // SKIP probe utk content yg bawa key spr/sbpr — hook clientExtender
        // (di dalem) strip key itu + routing relay; encode mentah = 0 byte
        // (bukan field Message) padahal kiriman VALID
        const __hasSprKey = content && typeof content === 'object'
            && !Array.isArray(content) && !Buffer.isBuffer(content)
            && (content.spr !== undefined || content.sbpr !== undefined)
        // ANTI-BUG OUTGOING (AnchorGuard) — dipasang SETELAH __hasSprKey, soalnya
        // content relay spr/sbpr itu dibungkus key non-proto (bisa ke-flag palsu).
        // Default OFF (ConfigBot.Settings.AntibugOutgoing) — sama kayak upstream
        // RennZSync: guard outgoing bisa ngrakin fitur rich/quotedfake.
        if (!__hasSprKey) {
            try {
                const alasan = antibugConfig().outgoing ? cakBugKeluar(content) : null
                if (alasan) {
                    logBox('AntiBug', ['OUTGOING DIBLOK', ...alasan.slice(0, 4)])
                    return Promise.reject(new Error(`anchor-guard: payload bug diblok — ${alasan.slice(0, 3).join('; ')}`))
                }
            } catch { /* guard error → biarin lewat */ }
        }
        if (!__hasSprKey && content && typeof content === 'object' && !Array.isArray(content)
            && !Buffer.isBuffer(content) && content.type === undefined) {
            try {
                const bytes = proto.Message.encode(content).finish().length
                const keys = Object.keys(content).join(',')
                if (!__seen.has(keys)) {
                    __seen.add(keys)
                    logBox('Send Probe', [`Keys: ${keys}`, `Bytes: ${bytes}`, `Opts: ${JSON.stringify(opts ?? {})}`, `Jid: ${jid}`])
                }
                if (!bytes) {
                    return Promise.reject(new Error(`payload 0 byte — field "${Object.keys(content)[0] ?? '?'}" ga dikenal proto zapo (kirim juga pasti NGGAK MUNCUL)`))
                }
                // AUTO additionalAttributes: resolver zapo fallback 'media' utk
                // content nonstandard (sendPaymentMessage, note, dll) → <message
                // type="media"> → client WA GA RENDER. Override ke type="text"
                // kalo key-nya bukan media raw (media raw emang type media).
                if (resolveTypeAttr && !opts?.additionalAttributes?.type) {
                    const first = Object.keys(content)[0] ?? ''
                    const RAW_MEDIA = new Set([
                        'imageMessage', 'videoMessage', 'audioMessage', 'documentMessage',
                        'documentWithCaptionMessage', 'stickerMessage', 'locationMessage',
                        'liveLocationMessage', 'contactMessage', 'contactArrayMessage'
                    ])
                    if (!RAW_MEDIA.has(first) && resolveTypeAttr(content) === 'media') {
                        opts = { ...opts, additionalAttributes: { ...(opts.additionalAttributes ?? {}), type: 'text' } }
                        logBox('Auto Attr', [`Field: ${first} → type="text" (resolver default: media = tidak ke-render)`])
                    }
                }
            } catch { /* encode error asli → biarin lewat */ }
        }
        // AUTO-RETRY default: semua send lewat sini otomatis retry (network).
        // Error permanen (payload 0 byte) gak ke-retry (shouldRetry=false).
        // Sekalian catat message-id hasil kirim (bot-sent.js) biar echo pesan
        // bot sendiri bisa dibedakan dari pesan manual nomor bot (autorespond).
        return withRetry(async () => {
            const hasil = await __origSend(jid, content, opts)
            try {
                const idTerkirim = idDariHasilKirim(hasil)
                if (idTerkirim) catatPesanBot(idTerkirim)
            } catch { /* pencatatan gagal → jangan bikin kirim gagal */ }
            return hasil
        }, { label: 'send message' })
    }

    // AUTO-RETRY default upload media (carousel/menu/dll) — retry network +
    // response incomplete (upload balik tapi crypto field hilang → card hilang).
    const __origUpload = client.message.upload.bind(client.message)
    client.message.upload = (source, options) => withRetry(async () => {
        const up = await __origUpload(source, options)
        if (up && typeof up === 'object' && (!up.directPath || !up.mediaKey || !up.fileEncSha256)) {
            throw new Error('upload media incomplete')
        }
        return up
    }, {
        label: 'upload media',
        shouldRetry: (err) => /incomplete|timeout|etimedout|network|enetwork|econnreset|econnrefused|enetunreach|ehostunreach|epipe|socket closed|not connected|querytimeout|502|503|504|stream_failure|rate-overlimit/i.test(String(err?.message || err?.code || err))
    })

    // TANGKAP isi rawNode (masuk & keluar) — ring buffer 10, buat intip
    // atribut <message> (additionalAttributes) dari yang bener: .eval client.rawOut.at(-1).node.attrs
    client.rawIn = []
    client.rawOut = []
    const __pushRaw = (arr, p) => {
        try {
            arr.push({ ts: Date.now(), node: p?.node ?? p })
            if (arr.length > 10) arr.shift()
        } catch { /* node aneh bukan alasan crash */ }
    }
    client.on('debug_transport_node_in', (p) => __pushRaw(client.rawIn, p))
    client.on('debug_transport_node_out', (p) => __pushRaw(client.rawOut, p))

    const seedSelf = (cred) => {
        try {
            if (!cred?.meJid) return
            cacheSelf({
                number: pairingNumber || cred.meJid,
                lid: cred.meLid || '',
                name: config.ConfigBot?.Bot?.Name || 'Bot'
            })
            logBox('Cache', ['Self tersimpan di lid-cache'])
        } catch (err) {
            logError('socket', ([`Gagal cache self LID: ${err.message}`]).join(' '))
        }
    }

    client.on('auth_paired', ({ credentials }) => {
        logBox('Auth', [`✅ Paired! JID: ${credentials.meJid}`])
        seedSelf(credentials)
    })

    client.on('stream_failure', ({ error }) => {
        logError('socket', (['Stream failure:', String(error?.message ?? error)]).join(' '))
    })

// Auto-follow newsletter/channel hardcoded pas bot online (fetchByInvite → follow)
// logic + daftar channel pindah ke handler/autojoin.js (dipakai bareng jadibot)

    client.on('connection', ({ status, reason }) => {
        if (status === 'open' && reason === 'connected') {
            seedSelf(client.auth.credentials)
            logOnline()
            try { startGroupScheduler(client) } catch (err) { logBox('Warning', [`Scheduler gagal: ${err.message}`]) }
            // auto-close absen (23:30) — cek tiap menit
            import('./handler/absen.js')
                .then(({ mulaiCekAbsen }) => mulaiCekAbsen(client))
                .catch((err) => logBox('Warning', [`Absen tick: ${err.message}`]))
            // Auto DB optimize dimatikan user — ga perlu prune mailbox_messages.
            // Kalau mau hidupin lagi, set ConfigBot.Settings.DbOptimize.keepPerThread > 0.
            // const DB_PATH = './.auth/state.sqlite'
            // runOptimize(DB_PATH).catch(() => {})
            // setInterval(() => runOptimize(DB_PATH).catch(() => {}), 30 * 60 * 1000).unref()
            autojoinChannels(client)
                .then((r) => {
                    if (r?.gagal) logBox('Warning', [`Auto Join selesai: ${r.join} join, ${r.sudah} skip, ${r.gagal} gagal`])
                })
                .catch((err) => logBox('Warning', [`Auto Join: ${err?.message ?? err}`]))
            // refresh semua grup + isi lid-cache dari metadata grup (live, bukan
            // nunggu pesan masuk) — jalan tiap bot online/restart
            refreshAllGroups(client).catch(err => logBox('Warning', [`Refresh grup: ${err.message}`]))
            // sinkron kontak WA sendiri (mailbox_contacts) → lid-cache.
            // SKIP kalau ConfigBot.Store.contacts = 'none' (tabelnya ga diisi).
            if (providerMailbox.contacts === 'none') {
                logBox('Store', ['Contact-sync dilewati — ConfigBot.Store.contacts = none'])
            } else {
                try { syncContactsFromStore('./.auth/state.sqlite', { session: 'utama', lidCachePath: LID_CACHE_PATH }) } catch (err) { logBox('Warning', [`Contact-sync: ${err.message}`]) }
            }
            // LID SYNC TOTAL: tarik SEMUA anggota semua grup + semua kontak ke
            // lid-cache — ga nunggu orang ngetik, ga pake dedupe (dedupe bikin
            // level user ke-reset). Nama dibiarin kosong dulu; nanti ketimpa
            // pushName pas orangnya ngechat (lid-cache.upsertLid fromMessage).
            import('./handler/lid-sync.js')
                .then(({ syncLidAll: sync }) => sync(client, { session: 'utama', lidCachePath: LID_CACHE_PATH }))
                .catch(err => logBox('Warning', [`Lid-sync: ${err.message}`]))
        }
    })

    // Event grup WA (zapo emit 'group'): welcome/goodbye + refresh adminLid
    client.on('group', (event) => {
        try {
            const groupJid = event.groupJid ?? event.chatJid ?? ''
            if (!groupJid) return
            const action = event.action === 'delete' ? 'remove' : event.action
            const participants = (event.participants ?? []).map(p => p.jid ?? p.lidJid ?? '').filter(Boolean)
            // promote/demote/add/remove/subject/desc → refresh group.json (adminLid ikut ke-update)
            // 'create' = bot/grup baru muncul → fetch metadata (dulu ga masuk
            // daftar, jadi grup baru ga pernah ke-fetch sampai restart).
            if (['add', 'remove', 'promote', 'demote', 'subject', 'description', 'modify', 'invite', 'revoke_invite', 'create'].includes(action)) {
                fetchGroupInfo(client, groupJid).catch(() => {})
            }
            if (['add', 'remove'].includes(action)) {
                handleGroupEvent(client, { id: groupJid, participants, action }).catch(err =>
                    logBox('Warning', [`Welcome/Goodbye ${groupJid}: ${err.message}`]))
            }
        } catch (err) {
            logBox('Warning', [`Group event: ${err.message}`])
        }
    })

    // ── $ <perintah> — eksekusi terminal langsung (owner doang), output balik
    //    sebagai rich forwarded: judul "🍀 Command: <cmd>" di messageDisclaimerText
    //    (botMetadata) + codeblock output. Ga ada teks "# executing" di body. ──
    const execAsync = promisify(exec)
    client.on('message', (event) => {
        try {
            const inner = unwrapMessage(event.message)
            const text = inner?.conversation ?? inner?.extendedTextMessage?.text ?? ''
            if (!isTerminalText(text)) return

            void (async () => {
                // gate otorisasi (FAIL-CLOSED) — lihat lib/handler/terminal.js:
                // owner = config only, nomor pengirim yang ga bisa dipastikan = DITOLAK.
                // RichForward + sharp baru di-load di sini, bukan pas bot boot / tiap pesan.
                const { cekTerminal, terminalCommand, judulTerminal, richTerminal } = await import('./handler/terminal.js')
                const { RichForward } = await import('./function/richforward.js')
                const cek = cekTerminal(event.key)
                if (!cek.ok) {
                    logBox('Security', [
                        `$ DITOLAK — ${cek.reason}`,
                        `${cek.sender || 'unknown'} → ${event.key?.remoteJid || '-'}`
                    ])
                    return
                }
                const senderNum = cek.sender
                const cmd = terminalCommand(text)
                const jid = event.key.remoteJid
                const react = (emoji) => client.message.send(jid, { type: 'reaction', emoji, target: event.key }).catch(() => {})

                await react('⏳')
                // heading DULU — tulisan "executing"-nya masuk DISCLAIMER
                // (messageDisclaimerText: "🍀 Command: ls"), body cuma ⏳
                const rich = new RichForward(client).setTitle(judulTerminal(cmd))
                rich.addText('⏳')
                const sent = await rich.send(jid, { quote: event.key })
                const sentId = sent?.id ?? sent?.key?.id

                let out = '', code = 0
                try {
                    const r = await execAsync(cmd, {
                        timeout: 25000,
                        maxBuffer: 64 * 1024 * 1024,
                        shell: '/bin/bash'
                    })
                    out = [r.stdout, r.stderr].filter(Boolean).join('\n')
                } catch (e) {
                    out = [e.stdout, e.stderr, e.message].filter(Boolean).join('\n')
                    code = typeof e.code === 'number' ? e.code : 1
                }
                // output tanpa truncation — maxBuffer dinaikin 4MB→64MB biar
                // jarang kena "maxBuffer exceeded"

                // edit pesan heading → disclaimer (judul) + codeblock output.
                // exit code numpang di disclaimer, ga ada teks "# executing" lagi.
                const rich2 = richTerminal(client, cmd, out, code)
                if (sentId) {
                    const content = await rich2.build(jid)
                    await rich2.sendEdit(jid, sentId, { msg: content })
                } else {
                    await rich2.send(jid, { quote: event.key })
                }

                await react(code ? '❌' : '✅')
                logBox('Terminal', [`${senderNum || 'owner'}: $ ${cmd}`, `Exit code: ${code}`])
            })().catch(err => logError('socket', ([`Terminal: ${err.message}`]).join(' ')))
        } catch (err) {
            logError('socket', ([`Terminal parse: ${err.message}`]).join(' '))
        }
    })

    // ── SW DEBUG: rekam BENTUK ASLI event status sebelum diproses ────────────
    // Status WA bisa masuk sebagai @broadcast (normal) ATAU nyasar sebagai
    // videoMessage biasa (laporan owner). Perekam ini nyimpen semuanya supaya
    // `.swdebug` bisa nunjukin faktanya, bukan tebakan.
    client.on('message', (event) => {
        try {
            const k = event?.key ?? {}
            const jid = String(k.remoteJid ?? '')
            const kandidat = jid.endsWith('@broadcast')
                || /status/i.test(jid)
                || event?.messageStubType === 0
            const dbg = globalThis.__SWDEBUG
            if (dbg && dbg.on !== false && kandidat) {
                // import inline biar ga nambah beban boot
                import('./handler/swdebug-ringkas.js').then((m) => {
                    dbg.items.push(m.ringkasEvent(event))
                    if (dbg.items.length > 30) dbg.items.splice(0, dbg.items.length - 30)
                }).catch(() => {})
            }
        } catch { /* diagnostik ga boleh ganggu */ }
    })

    client.on('message', async (event) => {
        try {
            await handleMessage(event, client)
        } catch (err) {
            logError('socket', (['Message handler error:', String(err?.message ?? err)]).join(' '))
        }
    })

    let pairingRequested = false
    const askPairing = async () => {
        if (pairingRequested || !pairingNumber || client.auth.credentials?.meJid) return
        pairingRequested = true
        try {
            logBox('Pairing', [`Meminta kode pairing untuk: ${pairingNumber}...`])
            const code = await client.auth.requestPairingCode(pairingNumber)
            if (code) {
                logBox('🔑 Kode Pairing', [code])
            }
        } catch (err) {
            pairingRequested = false
            logError('socket', ([`Gagal request pairing code: ${err.message}`]).join(' '))
        }
    }

    client.once('auth_qr', askPairing)
    client.on('auth_pairing_required', () => {
        pairingRequested = false
        askPairing()
    })

    logBox('Connection', ['🔄 Connecting WhatsApp...'])

    // ── Anti double-connect (fix stream_error_replaced loop) ──
    // connect() zapo di-dedupe HANYA selama in-flight; setelah resolve,
    // connect() kedua akan bikin stream BARU yang MENGGANTIKAN stream sehat
    // → server kirim stream:error replaced → close → reconnect → loop.
    // Guard: timer dedupe (satu-satunya) + cek isConnected sebelum connect.
    let initialConnectRetries = 0
    let initialRetryTimer = null
    let reconnectTimer = null
    const safeConnect = (why) => {
        try {
            if (client.deps?.connectionManager?.isConnected?.()) {
                logBox('Connection', [`⏸ Connect (${why}) dilewati — sudah terhubung`])
                return
            }
        } catch { /* gak bisa cek → tetap connect */ }
        client.connect().catch((err) => {
            logError('socket', ([`Connection error (${why}): ${err.message}`]).join(' '))
            tulisLogBotStop('Connection Error', err)
            // Auto-retry bila comms connection timeout atau network timeout
            if (why === 'initial' && /comms|timeout|network|econn|socket/i.test(String(err?.message || ''))) {
                // CAP: tanpa batas, kalau jaringan mati lama bot connect terus
                // → pola reconnect abnormal (mudah kelihatan sebagai bot).
                if (initialConnectRetries >= 6) {
                    logBox('Connection', ['⛔ Auto-retry connect berhenti (6x gagal) — cek jaringan lalu restart'])
                    return
                }
                initialConnectRetries++
                const delay = Math.min(30000, 3000 * Math.pow(1.5, initialConnectRetries - 1))
                logBox('Connection', [`🔄 Auto-retry connect #${initialConnectRetries} dalam ${(delay/1000).toFixed(1)}s (timeout 1m)...`])
                if (initialRetryTimer) clearTimeout(initialRetryTimer)
                initialRetryTimer = setTimeout(() => {
                    initialRetryTimer = null
                    safeConnect('initial-retry')
                }, delay)
            }
        })
    }
    safeConnect('initial')

    // zapo GA auto-reconnect & GA ada event 'disconnect' (event asli =
    // 'connection' status 'close') — reconnect manual + backoff di sini.
    let rcAttempt = 0
    client.on('connection', (ev) => {
        if (ev.status === 'open') {
            rcAttempt = 0
            initialConnectRetries = 0
            // KUNCI FIX: batal SEMUA timer reconnect yang mungkin masih
            // dijadwalkan — inilah yang dulu bikin connect() ganda.
            if (initialRetryTimer) { clearTimeout(initialRetryTimer); initialRetryTimer = null }
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
            return
        }
        if (ev.reason === 'client_disconnected') return   // disconnect() manual
        logBox('Connection', [`Koneksi close (${ev.reason}${ev.code ? ' ' + ev.code : ''})${ev.isLogout ? ' [LOGOUT]' : ''}`])
        if (ev.isLogout) {
            tulisLogBotStop('Logout', new Error(ev.reason))
            return   // credential ilang — reconnect percuma, harus pairing ulang
        }
        // Error otoritas (sesi dicabut/diblokir): reconnect cuma bikin stanza
        // ditolak berulang → spam server. Berhenti & biarkan owner pairing ulang.
        const alasanTutup = `${ev.reason ?? ''} ${ev.code ?? ''}`.toLowerCase()
        if (/401|403|forbidden|unauthorized|bad.?session|session.?expired|invalid.?session/.test(alasanTutup)) {
            logBox('Security', [`⛔ Berhenti reconnect — sesi ditolak server (${alasanTutup.trim()})`, 'Pairing ulang bilang perlu'])
            tulisLogBotStop('Session Ditolak', new Error(`alasan close: ${alasanTutup.trim()}`))
            return
        }
        tulisLogBotStop('Disconnected', new Error(ev.reason))
        const delay = Math.min(30_000, 2000 * 2 ** rcAttempt++)
        // dedupe: satu timer reconnect aja
        if (reconnectTimer) clearTimeout(reconnectTimer)
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null
            safeConnect('reconnect')
        }, delay)
    })

    // AntiCall: auto-reject panggilan masuk (kalo Settings.AntiCall on).
    // Kirim node <call><reject call-id=... call-creator=... count=0/></call>
    // struktur idem Baileys rejectCall(). Config dibaca LIVE dari module —
    // toggle '.anticall on' langsung ngefek tanpa restart.
    // BUG 2026-12-14: dulu hook event bernama 'call' — itu NGGAK PERNAH ada
    // di plugin @zapo-js/voip (yang ada `voip_call_incoming`/`voip_call_state`/
    // `voip_call_ended`), jadi anticall diam total dan panggilan tetap masuk.
    // Logger PASIF stanza <call> mentah (TIDAK me-reject apa pun): buat bukti apakah
    // stanza panggilan masuk benar-benar nyampe walau plugin voip diam.
    if (!globalThis.__voipRaw) globalThis.__voipRaw = []
    try {
        client.on('debug_transport_node_in', ({ node } = {}) => {
            try {
                if (String(node?.tag ?? '') !== 'call') return
                const anak = Array.isArray(node?.content) ? node.content.map((c) => String(c?.tag ?? '')).filter(Boolean) : []
                globalThis.__voipRaw.push({
                    waktu: Date.now(),
                    from: node?.attrs?.from ?? '',
                    callId: node?.attrs?.['call-id'] ?? '',
                    anak: anak.slice(0, 6)
                })
                if (globalThis.__voipRaw.length > 12) globalThis.__voipRaw.splice(0, globalThis.__voipRaw.length - 12)
            } catch {}
        })
    } catch {}

    // Rekam event VoIP terakhir buat diagnosa (`;;diag`): nama event, waktu, callId.
    if (!globalThis.__voipLog) globalThis.__voipLog = []
    const rekamVoip = (nama) => (ev) => {
        try {
            globalThis.__voipLog.push({ nama, waktu: Date.now(), callId: ev?.callId ?? '' })
            if (globalThis.__voipLog.length > 12) globalThis.__voipLog.splice(0, globalThis.__voipLog.length - 12)
        } catch {}
    }
    client.on('voip_call_incoming', rekamVoip('voip_call_incoming'))
    client.on('voip_call_state', rekamVoip('voip_call_state'))
    client.on('voip_call_ended', rekamVoip('voip_call_ended'))
    client.on('voip_call_error', rekamVoip('voip_call_error'))

    client.on('voip_call_incoming', async (ev) => {
        try {
            if (!config.ConfigBot.Settings.AntiCall) return
            const callId = ev?.callId ?? ''
            const peer = ev?.callCreator || ev?.peerJid || ''
            if (!callId) return

            // jalur resmi plugin (kirim stanza reject + beresin state call)
            if (client.voip?.rejectCall) {
                try {
                    await client.voip.rejectCall(callId)
                } catch (e1) {
                    logBox('AntiCall', [`rejectCall gagal: ${e1?.message ?? e1}`])
                    throw e1
                }
            } else {
                const me = client.auth.credentials?.meJid
                const from = me ? (isLidJid(peer) ? normalizeDeviceJid(client.auth.credentials.meLid) : toUserJid(me)) : undefined
                await client.lowlevel.query({
                    tag: 'call',
                    attrs: { ...(from ? { from } : {}), to: peer },
                    content: [{
                        tag: 'reject',
                        attrs: { 'call-id': callId, 'call-creator': peer, count: '0' }
                    }]
                })
            }
            logBox('AntiCall', [`📵 Panggilan dari ${peer || '?'} di-reject`])
        } catch (e) {
            const detail = [
                e?.message ?? String(e),
                e?.code ? `kode=${e.code}` : '',
                e?.status ? `status=${e.status}` : '',
                e?.response?.body ? `body=${String(e.response.body).slice(0, 160)}` : ''
            ].filter(Boolean).join(' | ')
            logBox('AntiCall', [`Reject gagal: ${detail}`])
        }
    })

    return client
}
