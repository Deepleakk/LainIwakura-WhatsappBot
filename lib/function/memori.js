/**
 * memori.js — bantu RSS balik turun setelah kerja berat.
 *
 * Kenapa perlu: Skia (@napi-rs/canvas) & libvips (sharp) itu native. Heap-nya
 * TIDAK ikut V8 GC — begitu satu perintah canvas jalan, allocator native
 * nahan halaman ke proses dan RSS ga turun lagi walau buffer udah dibuang.
 * Jadi setelah kerja berat kita: (1) paksa V8 GC, (2) matiin cache libvips,
 * (3) biarin V8 balikin halaman heap ke OS.
 */
import v8 from 'node:v8'
import vm from 'node:vm'
import { logError } from "../handler/log.js"

let gcSiap = false

/** aktifin global.gc tanpa harus start node pakai --expose-gc */
export function aktifkanGc() {
    if (gcSiap && typeof globalThis.gc === 'function') return true
    try {
        v8.setFlagsFromString('--expose-gc')
        const gc = vm.runInNewContext('gc')
        if (typeof gc === 'function') {
            globalThis.gc = gc
            gcSiap = true
        }
    } catch { /* tetep jalan tanpa gc */ }
    return gcSiap
}

/** RSS sekarang (MB) */
export function rssMb() {
    return Math.round(process.memoryUsage().rss / 1048576)
}

/**
 * GC ringan TANPA jeda — buat dipanggil setelah tiap command berat.
 * Tujuannya cuma ngelepas objek JS (canvas/buffer) segera, biar heap ga
 * sempat naik dulu baru turun (itu yang bikin grafik RSS naik-turun).
 */
export function trimCepat() {
    if (!gcSiap) return false
    try { globalThis.gc?.() } catch { /* noop */ }
    return true
}

/**
 * Buang memori yang bisa dibuang. Dipanggil setelah command berat
 * (sticker/brat/smeme/canvas) dan berkala kalau RSS udah tinggi.
 * Aman dipanggil kapan aja: ga ada yang throw.
 */
export async function trimMemori({ paksa = false } = {}) {
    const sebelum = rssMb()
    if (gcSiap || paksa) {
        // Skia/libvips ngelepas native-nya lewat finalizer, bukan langsung.
        // Satu gc() doang cuma ngumpulin objek JS; butuh beberapa putaran
        // (+jeda biar finalizer jalan) baru RSS-nya balik.
        for (let i = 0; i < 3; i++) {
            try { globalThis.gc?.() } catch { /* noop */ }
            await new Promise((r) => setTimeout(r, 60))
        }
    }
    // cache libvips nahan buffer hasil resize — matiin biar langsung dilepas
    try {
        const { sharpTerbatas } = await import('./sharp-limit.js')
        const sharp = await sharpTerbatas()
        if (typeof sharp.cache === 'function') sharp.cache(false)
    } catch { /* sharp belum kepake / ga ada */ }
    return { sebelum, sesudah: rssMb() }
}

/**
 * Pasang pembersih otomatis: tiap `tiapMs` cek RSS, cuma bertindak kalau
 * udah lewat `ambangMb`. Interval di-unref biar ga nahan proses shutdown.
 */
export function pasangTrimOtomatis({ tiapMs = 5 * 60 * 1000, ambangMb = 160 } = {}) {
    const timer = setInterval(async () => {
        if (rssMb() < ambangMb) return
        const { sebelum, sesudah } = await trimMemori()
        logError('[memori]', JSON.stringify({ sebelum, sesudah }))
    }, tiapMs)
    if (timer.unref) timer.unref()
    return timer
}
