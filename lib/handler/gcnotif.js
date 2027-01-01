/**
 * gcnotif.js — notifikasi event grup (promote / demote / tambah / keluar / join link).
 *
 * Setelan disimpan PER GRUP di database/group.json pada field `Notif` supaya
 * ikut file DB grup yang sudah ada (nggak nambah file baru).
 *
 * Bentuk default: semua MATI (opt-in), biar grup lama nggak tiba-tiba rame.
 *
 * Contoh keluaran (sesuai permintaan user):
 *   @Marr 🎧💤 Di Promosikan Menjadi Admin Oleh @alz tzy
 *   @alz tzy Di Tambahkan Ke Grup Oleh @Rènn
 *   @matha Masuk Ke Grup Menggunakan Link Grup
 */
import { getGroup, upsertGroup } from './groupfetch.js'
import { logError } from './log.js'

/** Daftar jenis notifikasi yang bisa dinyalakan/dimatikan. */
export const JENIS_NOTIF = {
    admin: 'Promosi / pencabutan admin (29 / 30)',
    add: 'Member ditambahkan orang lain (27)',
    remove: 'Member dikeluarkan (28)',
    leave: 'Member keluar sendiri (32)',
    link: 'Join lewat link grup',
    all: 'Semua di atas sekaligus'
}

/** Alias input user → kunci internal. */
export const ALIAS_NOTIF = {
    admin: 'admin', adm: 'admin', promote: 'admin', demote: 'admin',
    add: 'add', tambah: 'add', ditambahkan: 'add',
    remove: 'remove', kick: 'remove', keluarkan: 'remove', tendang: 'remove',
    leave: 'leave', keluar: 'leave',
    link: 'link', tautan: 'link', invite: 'link',
    all: 'all', semua: 'all'
}

const DEFAULT_NOTIF = { admin: false, add: false, remove: false, leave: false, link: false }

/** Normalisasi setelan notif grup (aman kalau field belum ada). */
export function bacaNotif(groupJid) {
    const g = getGroup(groupJid) ?? {}
    const n = g.Notif ?? {}
    return { ...DEFAULT_NOTIF, ...n }
}

/** Simpan setelan notif grup. */
export function simpanNotif(groupJid, patch) {
    const sekarang = bacaNotif(groupJid)
    const baru = { ...sekarang, ...patch }
    upsertGroup(groupJid, '', { Notif: baru })
    return baru
}

/** Apakah jenis notif tertentu aktif untuk grup ini? */
export function notifAktif(groupJid, jenis) {
    const n = bacaNotif(groupJid)
    if (n.all === true) return true
    return n[jenis] === true
}

/** Label ringkas buat ditampilkan di list. */
export function labelList(groupJid) {
    const n = bacaNotif(groupJid)
    return Object.keys(JENIS_NOTIF).map(k => {
        const nyala = k === 'all' ? n.all === true : (n.all === true || n[k] === true)
        return `${nyala ? '✅' : '⛔'} \`${k}\` — ${JENIS_NOTIF[k]}`
    }).join('\n')
}

/** jid → teks mention (nomor atau lid). */
function keMention(jid) {
    const s = String(jid ?? '')
    if (!s) return ''
    return '@' + s.split('@')[0].split(':')[0]
}

/**
 * Kirim notifikasi event grup.
 *
 * @param {object} client
 * @param {object} msg        hasil parseMessage (punya from, senderBare, senderLid, key)
 * @param {number} stubType   event.messageStubType
 * @param {string[]} params   event.messageStubParameters (biasanya [jid target])
 * @returns {Promise<boolean>} true kalau ada notif terkirim
 */
export async function kirimNotifEvent(client, msg, stubType, params = []) {
    try {
        if (!msg?.isGroup || !msg?.from) return false
        const target = params?.[0] ? keMention(params[0]) : ''
        const pelaku = keMention(msg.senderBare || msg.senderLid)

        // Tentukan jenis + teks
        let jenis = null
        let teks = null

        switch (stubType) {
            case 29: // member jadi admin
                jenis = 'admin'
                teks = `${target || 'Member'} *Di Promosikan Menjadi Admin*${pelaku ? ` Oleh ${pelaku}` : ''}`
                break
            case 30: // admin dicabut
                jenis = 'admin'
                teks = `${target || 'Member'} *Dicabut Dari Admin*${pelaku ? ` Oleh ${pelaku}` : ''}`
                break
            case 27: // ditambahkan
                jenis = 'add'
                teks = `${target || 'Member'} *Di Tambahkan Ke Grup*${pelaku ? ` Oleh ${pelaku}` : ''}`
                break
            case 28: // dikeluarkan
                jenis = 'remove'
                teks = `${target || 'Member'} *Dikeluarkan Dari Grup*${pelaku ? ` Oleh ${pelaku}` : ''}`
                break
            case 32: // keluar sendiri
                jenis = 'leave'
                teks = `${target || 'Member'} *Keluar Dari Grup*`
                break
            default:
                // join lewat link: WA kadang lapor sebagai 27 tanpa pelaku yang jelas,
                // atau sebagai 31 (diundang). Kalau pelaku kosong & 27/31 → anggap link.
                if ((stubType === 27 || stubType === 31) && !msg.senderBare && !msg.senderLid) {
                    jenis = 'link'
                    teks = `${target || 'Member'} *Masuk Ke Grup Menggunakan Link Grup*`
                }
        }

        if (!jenis || !teks) return false
        if (!notifAktif(msg.from, jenis)) return false

        const mentions = [params?.[0], msg.senderBare, msg.senderLid].filter(Boolean)
        await client.message.send(msg.from, {
            extendedTextMessage: { text: teks, contextInfo: { mentionedJid: mentions } }
        })
        return true
    } catch (err) {
        logError('gcnotif', err)
        return false
    }
}

export default { JENIS_NOTIF, ALIAS_NOTIF, bacaNotif, simpanNotif, notifAktif, labelList, kirimNotifEvent }
