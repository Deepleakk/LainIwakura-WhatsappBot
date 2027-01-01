import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * patch-modules.js — Patch modul pihak ketiga saat bot startup:
 * 
 * 1. wa-sticker-formatter:
 *    wa-sticker-formatter membawa sub-dependency sharp (0.30.7) sendiri
 *    di dalam node_modules/wa-sticker-formatter/node_modules/sharp.
 *    Ini memicu dua libvips terload ke memory runtime Node.js sekaligus,
 *    menggandakan RSS memory dan memperlambat konversi webp/sticker.
 *    Patch ini mengarahkan require("sharp") ke root sharp project.
 */
export function applyModulePatches() {
    const hasil = []

    // ── 1. Patch wa-sticker-formatter ─────────────────────────────────────────
    const wsfConvert = join(process.cwd(), 'node_modules', 'wa-sticker-formatter', 'dist', 'internal', 'convert.js')
    if (existsSync(wsfConvert)) {
        try {
            let content = readFileSync(wsfConvert, 'utf8')
            const ANCHOR = 'const sharp_1 = __importStar(require("sharp"));'
            const PATCH = '// PATCH-ROOT-SHARP: redirect ke sharp utama bot agar tidak meload libvips kedua\nconst sharp_1 = __importStar(require("../../../sharp"));'
            
            if (content.includes(ANCHOR)) {
                content = content.replace(ANCHOR, PATCH)
                writeFileSync(wsfConvert, content, 'utf8')
                hasil.push({ module: 'wa-sticker-formatter', status: 'patched (root sharp redirected)' })
            } else if (content.includes('PATCH-ROOT-SHARP')) {
                // Perbaiki jika relpath sebelumnya salah
                if (content.includes('../../../../sharp')) {
                    content = content.replace('../../../../sharp', '../../../sharp')
                    writeFileSync(wsfConvert, content, 'utf8')
                    hasil.push({ module: 'wa-sticker-formatter', status: 'path corrected to ../../../sharp' })
                } else {
                    hasil.push({ module: 'wa-sticker-formatter', status: 'already patched' })
                }
            }
        } catch (err) {
            hasil.push({ module: 'wa-sticker-formatter', status: 'error', error: err.message })
        }
    }

    return hasil
}

// Jalankan otomatis jika dipanggil langsung
if (process.argv[1]?.endsWith('patch-modules.js')) {
    const res = applyModulePatches()
    console.log('[patch-modules]', JSON.stringify(res, null, 2))
}

export default { applyModulePatches }
