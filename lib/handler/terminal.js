/**
 * terminal.js — GERBANG OTORISASI untuk fitur eksekusi shell:
 *   • `$ <perintah>`  (listener socket.js)
 *   • dipakai juga buat cek ulang oleh command .eval / .crm (defense-in-depth)
 *
 * MASALAH LAMA (kenapa "longgar"):
 *  1. socket.js nyocokin `owners.includes(senderNum)` di mana `senderNum` bisa
 *     KOSONG ('') kalau LID-nya ga ketemu di lid-cache → dan kalau daftar owner
 *     juga kosong, `[].includes('')` false sih… tapi kalau mapping LID→nomor di
 *     cache SALAH, orang lain bisa kebaca sebagai nomor owner.
 *  2. penentuan owner dulu ngambil dari lid-cache (field `owner:true`) — data
 *     mutable, bisa kena propagasi/flag lama → naik jadi owner penuh (eval+shell).
 *  3. ga ada log buat percobaan yang ditolak → kejadian kayak gini ga kelihatan.
 *
 * SEKARANG (fail-closed):
 *  • otoritas owner HANYA dari config sesi aktif (ConfigBot.Bot.Owner +
 *    PairingNumber). lid-cache cuma cache nama/nomor, TIDAK dipakai buat auth.
 *  • kalau nomor pengirim ga bisa dipastikan → TOLAK.
 *  • `fromMe === true` (dikirim dari akun bot sendiri) tetap boleh.
 *  • bisa dimatikan total: Settings.Terminal = false.
 *  • semua penolakan di-log (socket.js) biar kelihatan siapa yang nyoba.
 */
import { RichForward } from '../function/richforward.js'
import { cleanId, isPnJid, findByLid } from './lid-cache.js'
import { getConfig } from './session-config.js'
import { getConfigOwnerNumbers, getPairingNumber } from './owner-store.js'

/** teksnya berbentuk `$ perintah`? */
export function isTerminalText(text) {
    return /^\$\s+\S/.test(String(text ?? ''))
}

/** ambil perintahnya doang (`$ ls -la` → `ls -la`) */
export function terminalCommand(text) {
    return String(text ?? '').replace(/^\$\s+/, '').trim()
}

/**
 * Nomor pengirim dari message key. '' kalau ga bisa dipastikan (FAIL-CLOSED).
 * LID → nomor cuma lewat cache; kalau ga ada mapping, jangan nebak.
 */
export function senderNumberFromKey(key) {
    const raw = key?.participant ?? key?.remoteJid ?? ''
    if (!raw) return ''
    const bare = cleanId(raw)
    if (!bare) return ''
    if (isPnJid(raw)) return bare
    return cleanId(findByLid(bare)?.number) || ''
}

/** daftar owner sesi aktif — CONFIG ONLY (+ nomor bot) */
export function ownerNumbersSesi() {
    const set = new Set(getConfigOwnerNumbers())
    const bot = cleanId(getPairingNumber())
    if (bot) set.add(bot)
    return set
}

/**
 * Judul pesan terminal → masuk ke botMetadata.messageDisclaimerText
 * (bukan teks di body). Contoh: "🍀 Command: ls" / "🍀 Command: ls ┃ exit 2".
 */
export function judulTerminal(cmd, code = 0) {
    const dasar = `🍀 Command: ${String(cmd ?? '').trim()}`
    return code ? `${dasar} ┃ exit ${code}` : dasar
}

/**
 * Output terminal jalur forwarded: disclaimerText = judulTerminal(), body = codeblock
 * output aja (ga ada tulisan "# executing" di dalam pesan).
 */
export function richTerminal(client, cmd, out, code = 0) {
    const rich = new RichForward(client).setTitle(judulTerminal(cmd, code))
    rich.addCode('output', String(out ?? '') || '(no output)')
    return rich
}

/**
 * Cek boleh ga jalanin terminal / eval.
 * @param {{fromMe?:boolean, participant?:string, remoteJid?:string}} key
 * @param {{enabled?:boolean, owners?:Set<string>|string[]}} [opts]
 * @returns {{ok:boolean, sender:string, via?:'fromMe'|'owner', reason?:string}}
 */
export function cekTerminal(key, opts = {}) {
    const cfgSettings = getConfig()?.ConfigBot?.Settings ?? {}
    const enabled = opts.enabled ?? (cfgSettings.Terminal !== false)
    if (!enabled) {
        return { ok: false, sender: '', reason: 'terminal dimatikan (Settings.Terminal=false)' }
    }

    const sender = senderNumberFromKey(key)
    if (key?.fromMe === true) return { ok: true, sender, via: 'fromMe' }

    if (!sender) return { ok: false, sender: '', reason: 'nomor pengirim ga bisa dipastikan' }

    const owners = opts.owners ?? ownerNumbersSesi()
    const has = (n) => (owners instanceof Set ? owners.has(n) : Array.isArray(owners) && owners.includes(n))
    if (!has(sender)) return { ok: false, sender, reason: 'bukan owner di config' }
    return { ok: true, sender, via: 'owner' }
}
