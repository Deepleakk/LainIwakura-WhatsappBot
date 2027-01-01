/**
 * url-arg.js — ambil URL dari argumen command yang bentuknya bisa ANEH.
 *
 * Kenapa perlu: command bisa dipanggil dengan cara ngetik biasa, tapi juga dari
 * TAP TOMBOL (quick_reply/native flow). Id tombol dikirim balik apa adanya oleh
 * WA — bisa kebawa nama command, ke-URL-encode, kebungkus tanda kurung/kutip,
 * atau nempel tanda baca di ujung. Kalau kita cuma `args.join(' ')` lalu cek
 * `includes('/anime/')`, tap tombol bisa gagal padahal link-nya ada.
 *
 * @param {string[]|string} args argumen command
 * @param {string} kataKunci segmen path yang dicari (mis. 'anime' / 'nonton')
 * @returns {string} URL lengkap, atau '' kalau nggak ketemu
 */
export function ambilUrl(args, kataKunci) {
    const mentah = Array.isArray(args) ? args.join(' ') : String(args ?? '')
    if (!mentah) return ''

    const bersih = (t) => {
        let x = String(t).trim()
        x = x.replace(/^[<("'`]+/, '').replace(/[>)"'`,.;]+$/, '')
        try { x = decodeURIComponent(x) } catch { /* bukan url-encoded */ }
        return x
    }

    // cek utuh dulu (url bisa ke-encode jadi satu token), lalu per potongan
    const kandidat = [bersih(mentah), ...mentah.split(/\s+/).map(bersih)]
    const kunci = String(kataKunci).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

    const lengkap = new RegExp(`https?://[^\\s"'<>]+/${kunci}/[^\\s"'<>]*`, 'i')
    for (const k of kandidat) {
        const m = lengkap.exec(k)
        if (m) return m[0]
    }

    // link tanpa skema (mis. "ww2.otakudesu.biz/anime/xxx/") → tempel https://
    // lazy (`*?`) biar berhenti di "${kunci}/" PERTAMA — pola greedy butuh dua
    // slash sebelum kata kuncinya dan makanya link tanpa skema nggak kedetek.
    const tanpaSkema = new RegExp(`[\\w.-]+\\.[a-z]{2,}/[^\\s"'<>]*?${kunci}/[^\\s"'<>]*`, 'i')
    for (const k of kandidat) {
        const m = tanpaSkema.exec(k)
        if (m) return `https://${m[0]}`
    }
    return ''
}