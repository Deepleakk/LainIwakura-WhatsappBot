/**
 * brat-paket.mjs — renderer brat PAKAI PAKET `brat-canvas` (bratGen / bratVid).
 *
 * Kenapa dipisah dari lib/function/brat.js (renderer custom):
 *   Paket `brat-canvas` bawa @napi-rs/canvas SENDIRI (Skia kedua, puluhan MB)
 *   dan output-nya beda dari renderer custom (font/spasi/justify beda → hasil
 *   "custom", bukan brat asli). Makanya modul ini HANYA dipanggil dari PROSES
 *   ANAK (lib/function/media-jalan.js): Skia kedua mati bareng anaknya, RSS
 *   bot tetap kecil — sama triknya kayak renderer custom dulu.
 *
 * Dipanggil command lewat jalankanMedia():
 *   const png = await jalankanMedia('lib/function/brat-paket.mjs', 'bratGen', [teks])
 *   const mp4 = await jalankanMedia('lib/function/brat-paket.mjs', 'bratVid', [teks, {outputFormat:'mp4'}])
 *
 * Catatan:
 *  • bratVid SPAWN "ffmpeg" polos dari PATH → import ffmpeg-setup DULU
 *    (ffmpeg-static di-prepend ke PATH).
 *  • Kalau paket belum ke-install, lempar error jelas (command kasih tau owner).
 */

export async function bratGen(teks) {
    const { bratGen: gen } = await import('brat-canvas')
    const buf = await gen(String(teks ?? ''))
    return Buffer.from(buf)
}

export async function bratVid(teks, opts = {}) {
    await import('./ffmpeg-setup.js')   // ffmpeg-static ke PATH (bratVid spawn 'ffmpeg' polos)
    const { bratVid: vid } = await import('brat-canvas/video')
    const buf = await vid(String(teks ?? ''), {
        outputFormat: 'mp4',
        ...opts
    })
    return Buffer.from(buf)
}

/** paket brat-canvas bisa di-import? (buat pesan error yang enak dibaca) */
export async function tersedia() {
    try {
        await import('brat-canvas')
        return true
    } catch {
        return false
    }
}

export default { bratGen, bratVid, tersedia }
