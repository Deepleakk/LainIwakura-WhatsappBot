/**
 * commands.js — tool `<commands>` buat autoai: EKSEKUSI command bot.
 *
 * Command dijalanin kayak user ngetik sendiri (msg di-clone: args, command,
 * text di-set). Command-nya boleh ngirim balasan sendiri ke chat — tapi yang
 * dikirim balik ke AI cuma **"command executed"** (sesuai spek).
 *
 * BEBAS: semua command aktif boleh dilihat & dijalanin AI (permintaan owner),
 * tapi tetap ikut aturan akses command itu sendiri (Owner/Admin/Premium/
 * onlyGroup/onlyPrivate) + command `Active:false` ditolak. `izin` custom
 * masih bisa dipakai buat membatasi kalau perlu.
 *
 * API:
 *   daftarCommand(reg)                        → nama command aktif (unik)
 *   cariCommand(nama, reg)                    → { ok, cmd, nama, error? }
 *   eksekusiCommand({ nama, args, msg, ... }) → { ok, nama, output, error?, ms }
 */

import { commands as registry } from '../handler/commandLoader.js'

/** null = semua command aktif diizinkan (dibatasi aturan meta masing-masing command) */
export const IZIN_DEFAULT = null
export const OUTPUT_TETAP = 'command executed'

/** nama command unik dari registry (skip Active:false) */
export function daftarCommand(reg = registry) {
    const out = new Set()
    const terlihat = new Set()
    for (const [, isi] of reg) {
        const meta = isi?.meta
        if (!meta || terlihat.has(meta)) continue
        terlihat.add(meta)
        if (meta.Active === false) continue
        for (const n of Array.isArray(meta.Name) ? meta.Name : meta.Name ? [meta.Name] : []) {
            if (n) out.add(String(n).toLowerCase())
        }
    }
    return [...out].sort()
}

/** cari 1 command (termasuk alias) */
export function cariCommand(nama, reg = registry) {
    const key = String(nama ?? '').trim().toLowerCase()
    if (!key) return { ok: false, error: 'nama command kosong' }
    const isi = reg.get(key)
    if (!isi || typeof isi.run !== 'function') return { ok: false, error: `command "${key}" ga ada` }
    if (isi.meta?.Active === false) return { ok: false, error: `command "${key}" lagi nonaktif` }
    return { ok: true, cmd: isi, nama: key }
}

/**
 * Eksekusi command bot.
 * @param {{ nama: string, args?: string|string[], msg: object,
 *           izin?: string[], reg?: Map }} o
 */
export async function eksekusiCommand(o = {}) {
    const mulai = Date.now()
    const nama = String(o.nama ?? '').trim().toLowerCase().replace(/^[^\w]+/, '')
    if (!nama) return { ok: false, nama, code: 'ENAMA', error: 'nama command kosong', ms: Date.now() - mulai }
    const cari = cariCommand(nama, o.reg ?? registry)
    if (!cari.ok) return { ok: false, nama, code: 'ENOTFOUND', error: cari.error, ms: Date.now() - mulai }
    const daftarIzin = Array.isArray(o.izin) ? o.izin : (Array.isArray(IZIN_DEFAULT) ? IZIN_DEFAULT : null)
    if (daftarIzin) {
        const izin = daftarIzin.map((x) => String(x).toLowerCase())
        if (!izin.includes(nama)) {
            return { ok: false, nama, code: 'EIZIN', error: `command "${nama}" ga diizinin buat AI (izin: ${izin.join(', ')})`, ms: Date.now() - mulai }
        }
    }
    if (!o.msg || typeof o.msg !== 'object') {
        return { ok: false, nama, code: 'EMSG', error: 'msg (konteks pesan) ga ada', ms: Date.now() - mulai }
    }
    const meta = cari.cmd.meta ?? {}
    if (meta.Owner === true && o.msg.isOwner !== true) {
        return { ok: false, nama, code: 'EOWNER', error: `command "${nama}" khusus owner`, ms: Date.now() - mulai }
    }
    if (meta.Admin === true && o.msg.isOwner !== true && o.msg.isAdmin !== true) {
        return { ok: false, nama, code: 'EADMIN', error: `command "${nama}" khusus admin`, ms: Date.now() - mulai }
    }
    if (meta.Premium === true && o.msg.isOwner !== true && o.msg.isAdmin !== true && o.msg.isPremium !== true) {
        return { ok: false, nama, code: 'EPREMIUM', error: `command "${nama}" khusus premium`, ms: Date.now() - mulai }
    }
    if (meta.onlyGroup === true && o.msg.isGroup !== true) {
        return { ok: false, nama, code: 'EGROUP', error: `command "${nama}" khusus grup`, ms: Date.now() - mulai }
    }
    if (meta.onlyPrivate === true && o.msg.isGroup === true) {
        return { ok: false, nama, code: 'EPRIVATE', error: `command "${nama}" khusus private chat`, ms: Date.now() - mulai }
    }
    const argsArr = Array.isArray(o.args)
        ? o.args.map((x) => String(x))
        : String(o.args ?? '').trim().split(/\s+/).filter(Boolean)
    // clone msg: prototype + semua field + override args/command/text
    let klon
    try {
        klon = Object.assign(Object.create(Object.getPrototypeOf(o.msg) ?? Object.prototype), o.msg, {
            args: argsArr,
            command: nama,
            text: argsArr.join(' ')
        })
    } catch (e) {
        return { ok: false, nama, code: 'ECLONE', error: `gagal bikin konteks msg: ${e.message}`, ms: Date.now() - mulai }
    }
    try {
        await cari.cmd.run(klon)
        return { ok: true, nama, output: OUTPUT_TETAP, ms: Date.now() - mulai }
    } catch (e) {
        return { ok: false, nama, code: 'ERUN', error: `command gagal: ${e.message}`.slice(0, 300), output: OUTPUT_TETAP, ms: Date.now() - mulai }
    }
}

export default { daftarCommand, cariCommand, eksekusiCommand, IZIN_DEFAULT, OUTPUT_TETAP }
