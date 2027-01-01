/**
 * handler.js — thin entry point (backward compat untuk socket.js).
 *
 * Logika DIPINDAH ke:
 *   lib/handler/dispatch.js       — gate + eksekusi command
 *   lib/handler/message-handler.js — handleMessage per event
 *
 * handleMessage di sini dynamic-import message-handler.js dengan timestamp
 * (__handlerTs) yang di-bump tiap loadCommands() / .reload — jadi dispatch +
 * message-handler ikut fresh tanpa restart socket/session.
 */
import { loadCommands } from './handler/commandLoader.js'

export { loadCommands }

// Timestamp yang di-bump tiap reload → cache-bust dynamic import handler
export let __handlerTs = Date.now()
let cachedHandle = null
let cachedTs = 0

export function bumpHandlerTs() {
    __handlerTs = Date.now()
    cachedHandle = null
}

// Hook aktivitas restart-manager (idle 20m): fire-and-forget, modulnya di-cache.
let muatManajerRestart = null
function tandaiAktivitas() {
    if (!muatManajerRestart) muatManajerRestart = import('./handler/restart-manager.js').catch(() => null)
    muatManajerRestart.then(m => { try { m?.catatAktivitas?.() } catch {} }).catch(() => {})
}

/**
 * Prewarm pool media (OPSIONAL, default MATI).
 *
 * Tanpa prewarm, command canvas PERTAMA sesudah bot boot/restart bayar cold
 * start ~5-7 detik (anak spawn + load Skia) — job-job berikutnya cuma ~0,2-0,9 dtk.
 * Dengan `MEDIA_PREWARM=full`, begitu ada pesan pertama kita muat lib berat di
 * dalam anak (job `panas`) sehingga command pertama pun langsung cepat.
 *
 * Kenapa default MATI: prewarm bikin anak menahan ~54 MB selama nganggur (sampai
 * idle-kill pool 15 menit). Prioritas proyek ini hemat memori, jadi biaya itu
 * harus dipilih sadar oleh operator, bukan dipaksakan.
 */
let prewarmSudah = false
function prewarmMedia() {
    if (prewarmSudah) return
    if (String(process.env.MEDIA_PREWARM || '').toLowerCase() !== 'full') return
    prewarmSudah = true
    // diberi jeda biar tidak berebut CPU dengan pemrosesan pesan yang barusan masuk
    const t = setTimeout(() => {
        import('./function/media-worker-pool.js')
            .then(m => m?.jalankanMedia?.('panas', { lib: 'all' }, { timeoutMs: 120_000 }))
            .catch(() => { /* prewarm gagal = bukan error fatal, cukup cold start seperti biasa */ })
    }, 3000)
    if (typeof t.unref === 'function') t.unref()
}

export async function handleMessage(event, client) {
    tandaiAktivitas()
    prewarmMedia()
    // Cache imported handler di memory — hanya dynamic-import saat startup atau setelah .reload
    if (!cachedHandle || cachedTs !== __handlerTs) {
        cachedTs = __handlerTs
        const { handleMessage: _handle } = await import(
            new URL(`./handler/message-handler.js?t=${__handlerTs}`, import.meta.url).href
        )
        cachedHandle = _handle
    }
    return cachedHandle(event, client)
}
