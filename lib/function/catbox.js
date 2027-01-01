/**
 * catbox.js — upload buffer ke host publik (catbox.moe) → URL http(s).
 *
 * Dipakai buat endpoint api-cloud yang cuma nerima URL publik (gemini-vision,
 * nsfwscan, winkhd, deepnudes, dll). Coba `@itsliaaa/starforge` dulu (dipakai
 * command lain), kalau gagal fallback upload langsung ke catbox.moe.
 */
function tebakMime(buf, mime, filename) {
    const b = buf
    if (b.length >= 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', filename: 'gambar.png' }
    if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', filename: 'gambar.webp' }
    if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return { mime: 'image/jpeg', filename: 'gambar.jpg' }
    if (b.length >= 4 && b.toString('ascii', 0, 3) === 'GIF') return { mime: 'image/gif', filename: 'gambar.gif' }
    if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') return { mime: 'video/mp4', filename: 'video.mp4' }
    return { mime, filename }
}

export async function uploadCatbox(buffer, { filename = 'file.bin', mime = 'application/octet-stream' } = {}) {
    const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? [])
    if (!buf.length) throw new Error('buffer kosong, ga bisa diupload')
    ;({ mime, filename } = tebakMime(buf, mime, filename))
    const valid = (s) => /^https?:\/\/\S+$/i.test(String(s ?? '').trim())

    try {
        const { catbox } = await import('@itsliaaa/starforge')
        if (typeof catbox === 'function') {
            const link = await catbox(buf)
            if (valid(link)) return String(link).trim()
        }
    } catch { /* lanjut fallback */ }

    try {
        const fd = new FormData()
        fd.append('reqtype', 'fileupload')
        fd.append('fileToUpload', new Blob([buf], { type: mime }), filename)
        const res = await fetch('https://catbox.moe/user/api.php', {
            method: 'POST',
            body: fd,
            signal: AbortSignal.timeout(120000)
        })
        const teks = String(await res.text()).trim()
        if (res.status === 200 && valid(teks)) return teks
        throw new Error(`HTTP ${res.status}: ${teks.slice(0, 120) || 'balasan kosong'}`)
    } catch (err) {
        throw new Error(`upload catbox gagal — ${err?.message || err}`)
    }
}

export default { uploadCatbox }
