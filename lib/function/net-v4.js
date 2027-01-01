/**
 * net-v4.js — paksa IPv4 buat request HTTP keluar (PP WhatsApp dll).
 *
 * KENAPA: di Termux/proot, DNS WhatsApp ngebalikin A + AAAA, tapi rutenya
 * cuma IPv4. Log error nyata (command getpp):
 *   AggregateError: connect ETIMEDOUT 57.144.101.32:443;
 *                   connect ENETUNREACH 2a03:2880:f360:120:face:b00c:0:167:443
 * → Node nyoba IPv6 (ga ada rute = ENETUNREACH) dan sebagian IP IPv4 CDN suka
 * timeout. Solusi: lookup dipaksa family 4 + request di-retry (tiap attempt
 * re-resolve DNS, jadi bisa dapet IP CDN lain yang sehat).
 */
import axios from 'axios'
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'

// proses-global: resolusi diutamakan IPv4 (bantu juga fetch/undici internal)
try { dns.setDefaultResultOrder('ipv4first') } catch { /* versi node lama */ }

// lookup khusus: SELALU IPv4. WAJIB hormatin options.all — net.connect suka
// minta all:true (callback-nya array); kalau dipaksa all:false → "Invalid IP
// address: undefined".
function lookup4(hostname, options, cb) {
    if (typeof options === 'function') { cb = options; options = {} }
    const o = (options && typeof options === 'object') ? { ...options } : {}
    return dns.lookup(hostname, { ...o, family: 4, all: !!o.all }, cb)
}

export const httpV4 = new http.Agent({ keepAlive: true, lookup: lookup4 })
export const httpsV4 = new https.Agent({ keepAlive: true, lookup: lookup4 })

/**
 * fetchBinary(url, opts) — download jadi Buffer, IPv4-only, ada retry.
 * @returns {Promise<Buffer>}
 */
export async function fetchBinary(url, { tries = 3, timeout = 20000, referer, headers = {} } = {}) {
    if (!url) throw new Error('fetchBinary: url kosong')
    let last
    for (let i = 1; i <= tries; i++) {
        try {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout,
                maxRedirects: 5,
                httpAgent: httpV4,
                httpsAgent: httpsV4,
                headers: {
                    'User-Agent': 'WhatsApp/2.24.0',
                    ...(referer ? { Referer: referer } : {}),
                    ...headers
                }
            })
            const buf = Buffer.from(res.data ?? [])
            if (buf.length) return buf
            last = new Error('fetchBinary: isi kosong')
        } catch (e) {
            last = e
            const st = e?.response?.status
            // 4xx (selain 408/429) = percuma diulang → langsung keluar
            if (st && st >= 400 && st < 500 && st !== 408 && st !== 429) break
            if (i < tries) await new Promise((r) => setTimeout(r, 400 * i))
        }
    }
    throw last ?? new Error('fetchBinary: gagal')
}
