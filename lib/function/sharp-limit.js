/**
 * sharp-limit.js — libvips (sharp) puluhan MB. Jangan di-import di boot.
 * Pemakai pertama panggil sharpTerbatas(); cache + thread dibatasi
 * biar RSS ga naik terus setelah resize.
 */
let siap = null

export function sharpTerbatas() {
    if (!siap) {
        siap = import("sharp").then(({ default: sharp }) => {
            try {
                sharp.cache(false)
                sharp.concurrency(1)
                sharp.simd(false)
            } catch { /* versi lama mungkin ga punya simd */ }
            return sharp
        })
    }
    return siap
}

