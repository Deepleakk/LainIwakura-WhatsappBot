/**
 * terminal.js — tool `<terminal>` buat autoai (jalanin bash di workspace).
 *
 * KEAMANAN (bukan sandbox, tapi pagar):
 *   • blocklist command destruktif (`rm -rf /`, `dd if=`, `mkfs`, `shutdown`,
 *     fork bomb, `chmod -R 777 /`, `curl|sh`, dll)
 *   • blokir sudo / apt / apt-get / dnf / yum / pacman / snap (host ga boleh diutak-atik)
 *   • blokir nulis path ABSOLUT di luar workspace (`/etc`, `/root`, `~`, …)
 *   • blokir baca credential (`~/.ssh`, `~/.aws`, `.auth/`, `session/`, `.env`)
 *   • timeout (default 20 s) + maxBuffer + output dipotong
 *   • env disaring (PATH/HOME/LANG/TZ doang — token/API key di env GA kebawa)
 *
 * API:
 *   cekBahaya(cmd)              → { ok, alasan? }
 *   jalanTerminal(cmd, opts)    → { ok, code, output, stdout, stderr, truncated, ms }
 */

import { execFile } from 'node:child_process'
import path from 'path'
import { fileURLToPath } from 'url'

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const TIMEOUT_MS = 20000
export const MAKS_BARIS = 100
export const MAKS_CHAR = 8000
const MAKS_BUFFER = 2 * 1024 * 1024

// command destruktif / berbahaya
const BLOKIR = [
    { re: /\brm\s+(?:-[a-zA-Z-]+\s+)*(?:~\/?|\/(?![\w.\/-]*\bautoai\b)|\$HOME\b|\*)(?:\s|$)/i, alasan: 'rm -rf di root/home' },
    { re: /\bmkfs(\.\w+)?\b/i, alasan: 'mkfs (format disk)' },
    { re: /\bdd\s+[^\n]*\bof=\/dev\//i, alasan: 'dd ke device' },
    { re: /\b(shutdown|reboot|halt|poweroff|init\s+0)\b/i, alasan: 'matiin/reboot host' },
    { re: /:\s*\(\s*\)\s*\{[^}]*\|[^}]*&/, alasan: 'fork bomb' },
    { re: /\bchmod\s+(-[a-z]*\s+)*777\s+\/(\s|$)/i, alasan: 'chmod 777 /' },
    { re: /\bchown\s+(-[a-z]*\s+)*\S+\s+\/(\s|$)/i, alasan: 'chown /' },
    { re: /\b(curl|wget)\b[^\n|]*\|\s*(ba)?sh\b/i, alasan: 'pipe ke shell (curl|sh)' },
    { re: /\b(sudo|su)\s/i, alasan: 'sudo/su dilarang' },
    { re: /\b(apt|apt-get|dnf|yum|pacman|snap|zypper)\s+(install|update|upgrade|remove|-S)\b/i, alasan: 'install paket sistem dilarang' },
    { re: /\bnpm\s+(i|install)\s+-g\b/i, alasan: 'npm global install dilarang' },
    { re: /\bkill\s+-9\s+1(\s|$)/i, alasan: 'kill init' },
    { re: /\b:\(\)\s*\{/, alasan: 'fork bomb' },
    { re: />\s*\/dev\/(sd|nvme|mmcblk)/i, alasan: 'tulis ke disk device' }
]

// path yg ga boleh DISENTUH sama sekali (credential)
const BLOKIR_PATH = /(?:^|[\s'"=<>|])(?:~\/\.(?:ssh|aws|config|gnupg|netrc|npmrc|git-credentials)|\/\.ssh|\/\.aws|\.auth\/|session\/|\.env(?:\b|$)|config\.json)/i

// command yg NULIS (buat cek path absolut di luar workspace)
const TULIS = /\b(rm|rmdir|mv|cp|chmod|chown|truncate|shred|tee|ln|touch|mkdir|install|unlink)\b|>{1,2}\s*\S/i

const pathAbsolutDiLuarWorkspace = (cmd) => {
    const kandidat = String(cmd).match(/(?:^|[\s'"=<>|])(\/[^\s'"|;&<>)]+)/g) ?? []
    for (const raw of kandidat) {
        const p = raw.replace(/^[\s'"=<>|]+/, '')
        if (!p.startsWith('/')) continue
        if (p === '/dev/null' || p.startsWith('/tmp/') || p === '/tmp') continue
        const abs = path.resolve(p)
        if (abs === AKAR || abs.startsWith(`${AKAR}/`)) continue
        return p
    }
    return ''
}

/** cek command aman atau nggak */
export function cekBahaya(cmd) {
    const s = String(cmd ?? '').trim()
    if (!s) return { ok: false, alasan: 'command kosong' }
    for (const b of BLOKIR) {
        if (b.re.test(s)) return { ok: false, alasan: `diblokir: ${b.alasan}` }
    }
    if (BLOKIR_PATH.test(s)) return { ok: false, alasan: 'diblokir: nyentuh credential/auth/config' }
    if (TULIS.test(s)) {
        const luar = pathAbsolutDiLuarWorkspace(s)
        if (luar) return { ok: false, alasan: `diblokir: nulis path di luar workspace (${luar})` }
    }
    return { ok: true }
}

// buang ANSI escape (warna/progress bar) biar prompt bersih
const RE_ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007?/g

/** potong output: baris terakhir doang + cap char */
function potong(teks) {
    const s = String(teks ?? '').replace(RE_ANSI, '').replace(/\r\n?/g, '\n').trim()
    if (!s) return { teks: '', truncated: false }
    const baris = s.split('\n')
    let hasil = baris.slice(-MAKS_BARIS).join('\n')
    let truncated = baris.length > MAKS_BARIS
    if (hasil.length > MAKS_CHAR) {
        hasil = hasil.slice(-MAKS_CHAR)
        truncated = true
    }
    if (truncated) hasil = `[...dipotong${baris.length > MAKS_BARIS ? `, ${baris.length} baris` : ''}]\n${hasil}`
    return { teks: hasil, truncated }
}

/**
 * Jalanin command bash.
 * @param {string} cmd
 * @param {{ timeoutMs?: number, cwd?: string, maksBaris?: number }} [o]
 */
export function jalanTerminal(cmd, o = {}) {
    const mulai = Date.now()
    const cek = cekBahaya(cmd)
    if (!cek.ok) return { ok: false, code: -1, error: cek.alasan, output: '', stdout: '', stderr: '', ms: 0, ditolak: true }
    const timeout = Math.max(1000, Math.min(Number(o.timeoutMs ?? TIMEOUT_MS) || TIMEOUT_MS, 60000))
    const env = {}
    for (const k of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR']) {
        if (process.env[k]) env[k] = process.env[k]
    }
    env.TERM = 'dumb'
    return new Promise((resolve) => {
        // --noprofile --norc: jangan source rc user (banner/prompt_command bisa
        // nyelip ke output); shell-nya bash biar sintaks bash jalan
        execFile('/bin/bash', ['--noprofile', '--norc', '-c', String(cmd)], {
            cwd: o.cwd ?? AKAR,
            timeout,
            maxBuffer: MAKS_BUFFER,
            env,
            windowsHide: true
        }, (err, stdout, stderr) => {
            const kode = err ? (typeof err.code === 'number' ? err.code : 1) : 0
            const habisWaktu = !!(err && (err.killed || err.signal))
            const gabung = [String(stdout ?? '').trim(), String(stderr ?? '').trim()].filter(Boolean).join('\n')
            const potong1 = potong(gabung)
            resolve({
                ok: kode === 0,
                code: kode,
                output: potong1.teks,
                stdout: String(stdout ?? '').replace(RE_ANSI, '').trim().slice(0, MAKS_CHAR),
                stderr: String(stderr ?? '').replace(RE_ANSI, '').trim().slice(0, MAKS_CHAR),
                truncated: potong1.truncated,
                timeout: habisWaktu,
                error: kode === 0 ? undefined : (habisWaktu ? `timeout ${timeout} ms` : (String(stderr ?? '').trim().split('\n').pop() || `exit ${kode}`)),
                ms: Date.now() - mulai
            })
        })
    })
}

export default { cekBahaya, jalanTerminal, TIMEOUT_MS, MAKS_BARIS, MAKS_CHAR }
