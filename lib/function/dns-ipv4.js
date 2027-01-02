/**
 * dns-ipv4.js — resolusi DNS diciptakan IPv4-first.
 *
 * KENAPA ADA (laporan owner 2026-12-12, command `;;tiktok`):
 *     Error: download media gagal — getaddrinfo EAI_AGAIN tikcdn.io
 *
 * Bukan scraper-nya yang rusak. Di environment ini (proot Android) TIDAK ADA
 * rute IPv6, dan `dns.lookup()` tanpa `family` (= family 0, minta A + AAAA
 * sekaligus) balikin EAI_AGAIN. Diukur langsung di mesin ini:
 *
 *     dns.lookup('tikcdn.io', { all: true })            → EAI_AGAIN  (~711 ms)
 *     dns.lookup('tikcdn.io', { family: 4, all: true }) → 22 alamat IPv4 (~137 ms)
 *     net.connect('157.180.15.62', 443)                 → CONNECT OK
 *     net.connect('2a01:4f8:192:52a2::2', 443)          → ENETUNREACH
 *     dns.setDefaultResultOrder('ipv4first')            → TIDAK menolong (tetap EAI_AGAIN)
 *
 * Jadi `dns.lookup` dibungkus: family 0/undefined → coba `family: 4` dulu, dan
 * kalau gagal (mis. host-nya AAAA-only) baru serahkan ke pemanggilan aslinya.
 * Kena SEMUA jalur (axios, fetch/undici, net.connect) karena semuanya lewat
 * `dns.lookup`; `dns.promises.lookup` dibungkus terpisah karena jalurnya sendiri.
 *
 * Bisa dimatikan tanpa edit file: `DNS_IPV4_FIRST=0`.
 */
import dns from 'node:dns'

let terpasang = false

/** Bungkus satu fungsi lookup (callback-style maupun promise). */
function bungkus(fn) {
    return function (hostname, options, callback) {
        if (typeof options === 'function') {
            callback = options
            options = {}
        }
        const opt = typeof options === 'number' ? { family: options } : { ...(options || {}) }
        const familyBebas = opt.family === 0 || opt.family === undefined || opt.family === null
        if (!familyBebas || typeof hostname !== 'string') return fn.call(dns, hostname, options, callback)
        return fn.call(dns, hostname, { ...opt, family: 4 }, (err, ...sisa) => {
            // IPv4 gagal (host AAAA-only / DNS aneh) → ulangi pakai perilaku asli
            if (err) return fn.call(dns, hostname, opt, callback)
            return callback(null, ...sisa)
        })
    }
}

export function pasangDnsIpv4() {
    if (terpasang || globalThis.__LAINIWAKURA_DNS_IPV4__) return
    terpasang = true
    globalThis.__LAINIWAKURA_DNS_IPV4__ = true
    if (process.env.DNS_IPV4_FIRST === '0') return
    dns.lookup = bungkus(dns.lookup)
    if (dns.promises?.lookup) dns.promises.lookup = bungkus(dns.promises.lookup)
}
