/**
 * sbpr.js — Send Batch Private Relay (zap-native).
 *
 * Kirim SATU stanza grup tapi tiap penerima nerima teks BEDA (personal {name}).
 * Ini dicapai via 3 patch di node_modules/zapo-js (lihat lib/handler/patch-zapo.js):
 *   1. publishGroupDirectMessage baca envelope.plaintextByUser (Map userJid -> padded bytes)
 *   2. sendMessage nurunin sendOptions.plaintextByUser ke envelope
 *   3. routing paksa jalur direct (per-device <enc>) kalau plaintextByUser ada
 * Tanpa patch, jalur grup normal pakai sender-key (skmsg) = satu ciphertext buat semua.
 *
 * Padding message WA (writeRandomPadMax16) direplikasi di sini — jangan dipanggil
 * dari internal (di CJS kena jebakan namespacing padding_1.x).
 */

import { randomBytes } from 'node:crypto'
import { proto } from 'zapo-js'
import { getGroupParticipants } from '../handler/groupfetch.js'

/**
 * Replikasi writeRandomPadMax16 zapos: pad PKCS7-style dgn panjang 1..16 acak.
 * @param {Uint8Array} message bytes yang mau dipad
 * @returns {Uint8Array}
 */
export function randomPadMax16(message) {
    const padLength = (randomBytes(1)[0] & 0x0f) + 1
    const out = new Uint8Array(message.length + padLength)
    out.set(message, 0)
    out.fill(padLength, message.length)
    return out
}

/**
 * Encode satu pesan teks jadi plaintext padded siap-enkripsi.
 * @param {string} text
 * @returns {Uint8Array}
 */
export function buildConversationPlaintext(text) {
    const encoded = proto.Message.encode({ conversation: String(text ?? '') }).finish()
    return randomPadMax16(encoded)
}

/** Ganti {name} (case-insensitive) dgn nilai; "" kalau kosong. */
export function fillTemplate(template, name) {
    return String(template ?? '').replace(/\{name\}/gi, () => String(name ?? ''))
}

/** User JID dari jid mentah: buang suffix :device. */
function toUserJid(jid) {
    const s = String(jid || '')
    const at = s.indexOf('@')
    if (at <= 0) return s
    const colon = s.indexOf(':')
    return colon >= 0 && colon < at ? s.slice(0, colon) + s.slice(at) : s
}

function digitsOf(value) {
    return String(value || '').replace(/[^0-9]/g, '')
}

/** Nama fallback dari JID (bagian digit sebelum @). */
function defaultNameFromJid(jid) {
    const base = toUserJid(jid).split('@')[0] || ''
    return digitsOf(base) || 'teman'
}

/** Kumpulin semua bentuk user JID utk 1 participant (primary + lid + pn). */
function jidFormsFor(participant) {
    const forms = new Set()
    const add = (raw) => {
        if (!raw) return
        const u = toUserJid(raw)
        if (u && u.includes('@')) forms.add(u)
    }
    add(participant?.id)
    add(participant?.jid)
    // lid biasanya id tanpa @domain atau field lid
    if (participant?.lid) add(participant.lid.includes('@') ? participant.lid : `${participant.lid}@lid`)
    // phoneNumber / number = PN
    const pnRaw = participant?.phoneNumber ?? participant?.number ?? participant?.phone
    if (pnRaw) {
        const d = digitsOf(pnRaw)
        if (d) add(`${d}@s.whatsapp.net`)
    }
    return [...forms]
}

/**
 * sendBatchPrivateRelay(client, groupJid, template, opts) — kirim relay privat massal.
 *
 * @param {object} client  WaClient (zapo)
 * @param {string} groupJid JID grup
 * @param {string} template Teks dgn placeholder {name}
 * @param {object} [opts]
 * @param {(jid:string, participant:object)=>Promise<string>|string} [opts.getName]
 *        resolver nama utk {name}. Default: digit dari JID.
 * @param {string[]} [opts.participants] override daftar user JID (kalau mau filter)
 * @returns {Promise<object>} hasil client.message.send
 */
export async function sendBatchPrivateRelay(client, groupJid, template, opts = {}) {
    const { getName, participants: overrideParticipants } = opts

    let parts = overrideParticipants
    if (!parts) parts = await getGroupParticipants(client, groupJid)
    if (!parts?.length) {
        throw new Error('Gak ada participant (metadata grup kosong atau gagal fetch)')
    }

    // Map userJid-form -> padded plaintext. Satu plaintext per ORANG (semua device dia share).
    const plaintextByUser = new Map()
    const fallbackText = fillTemplate(template, '')

    for (const p of parts) {
        const forms = jidFormsFor(p)
        if (!forms.length) continue

        let name = ''
        try {
            name = getName ? await getName(forms[0], p) : ''
        } catch { /* resolver gagal -> fallback nama */ }
        if (!name) name = defaultNameFromJid(forms[0])

        const bytes = buildConversationPlaintext(fillTemplate(template, name))
        for (const form of forms) {
            if (!plaintextByUser.has(form)) plaintextByUser.set(form, bytes)
        }
    }

    if (!plaintextByUser.size) {
        throw new Error('Gak ada target valid utk relay')
    }

    // Placeholder content -> pipeline ngebangun fallback plaintext (dipakai utk
    // peserta yg gak ada di map). Karena semua peserta masuk map, fallback jarang kepakai.
    const placeholder = { type: 'text', text: fallbackText }

    return client.message.send(groupJid, placeholder, { plaintextByUser })
}

export default sendBatchPrivateRelay
