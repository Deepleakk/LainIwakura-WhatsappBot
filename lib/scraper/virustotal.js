/**
 * virustotal.js — cek reputasi URL / domain / IP / hash file via VirusTotal API v3.
 *
 * CATATAN: VirusTotal WAJIB API key (gratis, daftar di virustotal.com →
 * profil → API key). Key dibaca dari (urutan):
 *   1. `process.env.VT_API_KEY`
 *   2. `config.json` → `ConfigBot.ApiKeys.VirusTotal`
 *
 * Yang bisa dicek (ditebak otomatis dari input):
 *   • URL     (http/https)      → GET /urls/{base64url(url)}
 *   • domain  (contoh.com)      → GET /domains/{domain}
 *   • IP      (1.2.3.4)         → GET /ip_addresses/{ip}
 *   • hash    (md5/sha1/sha256) → GET /files/{hash}
 */
import axios from 'axios'
import { getConfig } from '../handler/session-config.js'

const BASE = 'https://www.virustotal.com/api/v3'

/** API key dari env atau config.json */
export function ambilApiKey() {
    if (process.env.VT_API_KEY) return String(process.env.VT_API_KEY).trim()
    try {
        return String(getConfig()?.ConfigBot?.ApiKeys?.VirusTotal ?? '').trim()
    } catch { return '' }
}

/** Tebak jenis input: url | domain | ip | hash */
export function jenisTarget(input) {
    const s = String(input ?? '').trim()
    if (/^https?:\/\//i.test(s)) return 'url'
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(s)) return 'ip'
    if (/^[a-f0-9]{32}$|^[a-f0-9]{40}$|^[a-f0-9]{64}$/i.test(s)) return 'hash'
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s)) return 'domain'
    return null
}

const b64url = (s) => Buffer.from(String(s)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/**
 * Cek target ke VirusTotal.
 * @returns {Promise<{ok:boolean, jenis?:string, kelas?:string, nama?:string,
 *   deteksi?:number, total?:number, link?:string, mentah?:any, alasan?:string}>}
 */
export async function cekVirusTotal(target, { apiKey = ambilApiKey(), timeout = 25000 } = {}) {
    const jenis = jenisTarget(target)
    if (!jenis) return { ok: false, alasan: 'format nggak dikenali (URL/domain/IP/hash)' }
    if (!apiKey) return { ok: false, alasan: 'API key VirusTotal belum diisi', jenis }

    const path = jenis === 'url' ? `urls/${b64url(target)}`
        : jenis === 'domain' ? `domains/${target}`
        : jenis === 'ip' ? `ip_addresses/${target}`
        : `files/${target}`

    try {
        const r = await axios.get(`${BASE}/${path}`, {
            timeout,
            headers: { 'x-apikey': apiKey, accept: 'application/json' },
            validateStatus: () => true
        })
        if (r.status === 401) return { ok: false, jenis, alasan: 'API key ditolak (401)' }
        if (r.status === 404) return { ok: false, jenis, alasan: 'belum pernah dianalisis VirusTotal (404)' }
        if (r.status === 429) return { ok: false, jenis, alasan: 'kena rate limit VirusTotal (429), coba lagi nanti' }
        if (r.status !== 200) return { ok: false, jenis, alasan: `VirusTotal balas HTTP ${r.status}` }

        const at = r.data?.data?.attributes ?? {}
        const stats = at.last_analysis_stats ?? {}
        const deteksi = Number(stats.malicious ?? 0) + Number(stats.suspicious ?? 0)
        const total = deteksi + Number(stats.harmless ?? 0) + Number(stats.undetected ?? 0)

        return {
            ok: true,
            jenis,
            kelas: at.type_description || at.type || jenis,
            nama: at.meaningful_name || at.name || at.id || String(target),
            deteksi,
            total,
            link: r.data?.data?.id
                ? `https://www.virustotal.com/gui/${jenis === 'url' ? `url/${b64url(target)}`
                    : jenis === 'domain' ? `domain/${target}`
                    : jenis === 'ip' ? `ip-address/${target}`
                    : `file/${target}`}`
                : '',
            mentah: { reputasi: at.reputation ?? null, terakhir: at.last_analysis_date ?? null }
        }
    } catch (err) {
        return { ok: false, jenis, alasan: err?.message || 'gagal hubungi VirusTotal' }
    }
}

export default { cekVirusTotal, jenisTarget, ambilApiKey }
