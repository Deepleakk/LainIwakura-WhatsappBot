/**
 * waweb.js — helper buat command yang ngubah PROFIL / SETELAN WhatsApp
 * (bukan config bot): nama WA, PP bot, banner, alamat, deskripsi, status.
 *
 * Semua lewat `client.lowlevel.query(node)` (escape hatch zapo) — JADI ga perlu
 * nge-patch node_modules, aman kalau zapo di-reinstall. Ini pola yang sama
 * dengan lib/handler/blokir.js.
 *
 * PENTING soal keandalan: IQ profil WA itu "best-effort". Sebagian fitur
 * (banner/cover profil) WA sendiri belum dokumentasi & banyak klien tidak
 * render. Makanya tiap fungsi balikin { ok, resp } dan command-nya WAJIB
 * ngasih tau hasil apa adanya, jangan bilang sukses tanpa bukti.
 */
import { toUserJid } from 'zapo-js'

export const S_WA = 's.whatsapp.net'

/** client dari msg (zapo client) */
export function getClient(msg) {
    return msg?.client ?? null
}

/** lempar error jelas kalau client/escape-hatch ga ada */
export function pastikanClient(client) {
    if (!client?.lowlevel?.query) throw new Error('client.lowlevel.query ga ada (zapo versi lama?)')
    return client
}

/** jid akun ini (bot): `<nomor>@s.whatsapp.net` */
export function jidSendiri(client) {
    const me = client?.auth?.credentials?.me
    const raw = me?.id ?? me?.phoneNumber ?? me?.jid ?? ''
    const jid = toUserJid(String(raw))
    if (!jid) throw new Error('jid akun bot ga kebaca (login belum selesai?)')
    return jid
}

/** IQ `w:profile:picture` SET — isi Buffer jpeg/png */
export async function setProfilePicture(client, jpeg, { targetJid = '', timeoutMs = 180000 } = {}) {
    pastikanClient(client)
    const node = {
        tag: 'iq',
        attrs: { to: S_WA, type: 'set', xmlns: 'w:profile:picture', ...(targetJid ? { target: targetJid } : {}) },
        content: [{ tag: 'picture', attrs: { type: 'image' }, content: jpeg }]
    }
    const resp = await client.lowlevel.query(node, timeoutMs)
    return { ok: String(resp?.attrs?.type ?? 'result').toLowerCase() !== 'error', resp }
}

/** IQ `w:profile:picture` DELETE — hapus PP (akun sendiri / grup) */
export async function delProfilePicture(client, { targetJid = '' } = {}) {
    pastikanClient(client)
    const node = {
        tag: 'iq',
        attrs: { to: S_WA, type: 'set', xmlns: 'w:profile:picture', ...(targetJid ? { target: targetJid } : {}) }
    }
    const resp = await client.lowlevel.query(node)
    return { ok: String(resp?.attrs?.type ?? 'result').toLowerCase() !== 'error', resp }
}

/** status/about profil WA ("Pesan saya") */
export async function setStatusText(client, text) {
    if (!client?.profile?.setStatus) throw new Error('zapo versi ini ga punya profile.setStatus')
    await client.profile.setStatus(String(text ?? ''))
    return { ok: true }
}

/** nama profil WA (pushName) */
export async function setPushName(client, name) {
    if (!client?.profile?.setPushName) throw new Error('zapo versi ini ga punya profile.setPushName')
    await client.profile.setPushName(String(name ?? ''))
    return { ok: true }
}

/** ambil teks dari quoted (kalau ada) / args */
export function teksDari(msg) {
    const dariMsg = String(msg?.text ?? '').trim()
    if (dariMsg) return dariMsg
    const quoted = msg?.quoted
    const dariQuoted = String(quoted?.text ?? quoted?.caption ?? '').trim()
    return dariQuoted
}

export default {
    S_WA, getClient, pastikanClient, jidSendiri,
    setProfilePicture, delProfilePicture, setStatusText, setPushName, teksDari
}
