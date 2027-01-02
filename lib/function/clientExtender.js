/**
 * clientExtender.js — nempelin helper proto ke WaClient biar bisa dipanggil
 * lewat client.xxx tanpa import manual tiap file.
 *
 * Pola extend sama kayak starforge extendSocket(client) di socket.js:
 * mutasi objek client yang sama, nambah namespace tanpa nged override method
 * bawaan zapo.
 *
 * Pakai:
 *   import { extendClient } from './function/clientExtender.js'
 *   extendClient(client)
 *   ...
 *   await client.proto.carousel({ cards: [...] })
 *   await client.proto.aiRich({ submessages: [client.proto.aiRichText('halo')] })
 */

import Proto, {
    AI_RICH, AI_CONTENT_ITEM, IMAGE_SOURCE, STATUS_ATTR, CAROUSEL_CARD,
} from './helper.js'

// Proto encoder & padding dari zapo-js (untuk spr/sbpr per-user plaintext)
import { proto as waProto, writeRandomPadMax16, delay } from 'zapo-js'
import { promises as fsp } from 'node:fs'
// normalisasi PN<->LID + metadata grup (buat addressing_mode yang bener)
import { cleanId, numberToLid, lidToNumber } from '../handler/lid-cache.js'
import { getGroupParticipants } from '../handler/groupfetch.js'
// node addon resmi utk interactiveMessage nativeFlow (tanpa ini klien nerima
// "your WhatsApp version does not support it")
import { buildButtonAddonNode } from '../../node_modules/zapo-js/dist/esm/transport/node/builders/message.js'
import { resolveButtonAddonKind } from '../../node_modules/zapo-js/dist/esm/message/encode/content.js'
import { logError } from "../handler/log.js"
// Log 534: thumbnail frame pertama (ffmpeg) untuk semua kirim foto/video
// + konversi foto ke JPEG progressive (scanLengths/scansSidecar) ala WA
import {
    tempelThumbnailKonten,
    catatUploadThumb,
    catatUploadProgressive,
    siapkanGambarProgressive,
} from './thumbnail.js'

// ── ProtocolMessage.Type versi KITA: DELETE ─────────────────────────────────
// Enum asli WA (zapo): REVOKE = 0, MESSAGE_EDIT = 14, dst. Kita TAMBAH satu tipe
// sendiri di enum-nya (bukan fungsi terpisah) supaya:
//   • encoder protobufjs mau nge-encode nilainya (verify enum lewat object ini),
//   • client penerima ga ngenalin tipenya → protocolMessage-nya ga dirender,
//   • dipakai buat dmsg: stanza collision (stanza id = id pesan target) bawa
//     tipe ini → record pesan target yang ketimpa jadi kosong total =
//     ILANG SUNYI (tanpa placeholder "pesan ini telah dihapus" kayak REVOKE,
//     tanpa tanda "diedit" kayak MESSAGE_EDIT).
// TIDAK menyentuh REVOKE/MESSAGE_EDIT — jalur bawaan tetap utuh.
const PM_TYPE = waProto.Message.ProtocolMessage.Type
if (PM_TYPE.DELETE === undefined) {
    PM_TYPE.DELETE = 99
    PM_TYPE[99] = 'DELETE'
}
export const PROTOCOL_MESSAGE_DELETE = PM_TYPE.DELETE

/**
 * Tempel seluruh builder Proto ke client.proto, plus enum biar gampang diakses.
 * Idempotent — extend dua kali aman (yang kedua lewati).
 */
export function extendClient(client) {
    if (!client) return client

    // namespace utama: client.proto.<builder>()
    if (!client.proto) {
        client.proto = Object.create(null)
        for (const [name, fn] of Object.entries(Proto)) {
            if (typeof fn === 'function') client.proto[name] = fn
        }
    }

    // enum di bawah client.protoEnum (biar client.proto tetap khusus builder)
    if (!client.protoEnum) {
        client.protoEnum = Object.freeze({
            AI_RICH,
            AI_CONTENT_ITEM,
            IMAGE_SOURCE,
            STATUS_ATTR,
            CAROUSEL_CARD,
        })
    }

    // ---- spr / sbpr (private relay) — pola asli plugin sBPR (owner) ----
    // 1 stanza grup:
    //   <enc skmsg>       = konten generik/decoy — main enc WAJIB (tanpa ini
    //                       server balas ack=479)
    //   <participants>    = per-device PAIRWISE berisi konten PERSONAL —
    //                       klien resmi render versi pairwise utk device tsb;
    //                       device yang TIDAK didaftarin cuma daput decoy
    //   <device-identity> = kalau ada enc pkmsg
    const sprLog = (...a) => {
        console.log('[spr]', ...a)
        logError('[spr]', ...a)  // TEMP diag: error log live (log utama buffer flush di exit)
    }

    // extendedTextMessage + mentionedJid + conversionData (pola plugin asli)
    const extTextBytes = async (text, mentionedJid) => writeRandomPadMax16(
        waProto.Message.encode({
            extendedTextMessage: {
                text: String(text ?? ''),
                contextInfo: {
                    ...(mentionedJid?.length ? { mentionedJid } : {}),
                    conversionData: globalThis.crypto.getRandomValues(new Uint8Array(512))
                }
            }
        }).finish())

    // mirror parseSignalAddressFromJid: { user, server, device }
    const sigAddrFromJid = (jid) => {
        const s = String(jid || '')
        const atIndex = s.indexOf('@')
        const base = s.slice(0, atIndex)
        const colon = base.indexOf(':')
        return {
            user: colon === -1 ? base : base.slice(0, colon),
            server: s.slice(atIndex + 1),
            device: colon === -1 ? 0 : Number(base.slice(colon + 1) || 0)
        }
    }

    const relayPrivateGroup = async (groupJid, { perDevice, addonKind, restrictRetryTo, rotateDecoy }, _retry = null) => {
        const dispatch = client.message?.messageDispatch
        if (!dispatch?.deps?.fanoutResolver || !dispatch.deps.messageClient) {
            throw new Error('private relay: dispatch coordinator deps tidak tersedia')
        }
        const creds = client.auth?.credentials ?? {}
        const isLidStr = (j) => String(j ?? '').endsWith('@lid')
        const digitsOf = (j) => String(j ?? '').split('@')[0].split(':')[0]
        const rawJids = [...new Set(perDevice.map((d) => d.jid))]

        // ── MODE ADDRESSING GRUP + MAPPING PN<->LID ──────────────────────────
        // 421 STALE_GROUP_ADDRESSING_MODE = participants dikirim dlm bentuk JID
        // yang beda dari mode grup (mis. PN padahal grupnya lid-mode). Mode =
        // paritas resmi resolveGroupAddressingMode (ADA participant @lid → lid).
        // Mapping dari metadata grup (cache 5 menit di groupfetch); pas retry 421
        // metadata di-fetch ULANG (parity forceRefreshParticipants).
        let parts = []
        let metaMode
        if (_retry?.freshMeta) {
            const meta = await client.group.queryGroupMetadata(groupJid).catch(() => null)
            parts = meta?.participants ?? []
            metaMode = meta?.addressingMode
        } else {
            parts = await getGroupParticipants(client, groupJid).catch(() => [])
        }
        const pnToLid = new Map()
        const lidToPn = new Map()
        for (const p of parts) {
            // cek @lid di string MENTAH — cleanId() udah buang suffix, jadi kalau
            // dicek setelah cleanId hasilnya selalu false → mapping PN<->LID kosong
            // (bug: konversi jid ke mode grup ga jalan, 421 STALE_GROUP_ADDRESSING_MODE)
            const aRaw = String(p?.jid ?? p?.id ?? '')
            const bRaw = String(p?.lid ?? p?.phoneNumber ?? p?.number ?? p?.phone ?? '')
            const a = cleanId(aRaw)
            const b = cleanId(bRaw)
            const lid = isLidStr(aRaw) ? a : (isLidStr(bRaw) ? b : '')
            const pn = (!isLidStr(aRaw) && a) ? a : ((!isLidStr(bRaw) && b) ? b : '')
            if (lid && pn && lid !== pn) {
                pnToLid.set(digitsOf(pn), digitsOf(lid))
                lidToPn.set(digitsOf(lid), digitsOf(pn))
            }
        }
        let lidMode
        if (metaMode) lidMode = metaMode === 'lid'
        else if (parts.length) lidMode = parts.some((p) => isLidStr(p?.jid ?? p?.id ?? ''))
        else lidMode = rawJids.some(isLidStr)
        // metadata gak ngasih mode & tebakan sama kaya percobaan sebelumnya →
        // coba mode satunya (pas nack server gak ngirim info mode).
        if (_retry && !metaMode && _retry.prevMode === lidMode) lidMode = !lidMode

        // normalisasi jid penerima ke bentuk mode grup: PN → lid (grup lid-mode),
        // lid → PN (grup pn-mode). Fallback lid-cache kalo metadata gak lengkap.
        const normJid = (jid) => {
            const j = String(jid ?? '')
            const d = digitsOf(j)
            if (!d) return j
            if (isLidStr(j)) {
                if (lidMode) return j
                const pn = lidToPn.get(d) ?? lidToNumber(d)
                return pn ? `${pn}@s.whatsapp.net` : j
            }
            if (!lidMode) return j
            const lid = pnToLid.get(d) ?? numberToLid(d)
            return lid ? `${lid}@lid` : j
        }
        const perDevice2 = perDevice.map((d) => ({ ...d, jid: normJid(d.jid) }))
        if (perDevice2.some((d, i) => d.jid !== perDevice[i].jid)) {
            logError('[spr-diag] jid-normalized', JSON.stringify({
                lidMode, from: rawJids, to: perDevice2.map((d) => d.jid)
            }))
        }
        const userJids = [...new Set(perDevice2.map((d) => d.jid))]

        // filter hosted device (pola plugin: skip :99 / @hosted.lid)
        const deviceJids = (await dispatch.deps.fanoutResolver.resolveGroupParticipantDeviceJids(userJids))
            .filter((j) => !String(j).includes(':99') && !String(j).endsWith('@hosted.lid'))
        if (!deviceJids.length) throw new Error('private relay: tidak ada device valid')
        const targets = await dispatch.deps.sessionResolver.ensureSessionsBatch(deviceJids)
        if (!targets?.length) throw new Error('private relay: signal session gagal')

        // perDevice: [{ jid, bytes }] — plaintext SUDAH di-encode+pad per recipient
        const byBytes = new Map(perDevice2.map((d) => [digitsOf(d.jid), d.bytes]))
        // DECOY = isi yg kebaca SEMUA member grup (blob skmsg group-wide) — ini yg
        // diliat NON-recipient. CUMA SATU TIPE (gak ada opsi decoyKind):
        // protocolMessage REVOKE ke id pesan yg GAK ADA. Client yg nerima revoke
        // utk pesan tak dikenal = no-op → gak ada bubble, dan pas ada yg nge-reply
        // pesan ini quote-nya juga kosong (dulu non-recipient liat '🔒 Private').
        const invisibleBytes = async () => writeRandomPadMax16(
            waProto.Message.encode({
                protocolMessage: {
                    type: waProto.Message.ProtocolMessage.Type.REVOKE,
                    key: {
                        remoteJid: groupJid,
                        fromMe: false,
                        id: '3EB0' + Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)))
                            .map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
                    },
                    timestampMs: Date.now()
                }
            }).finish())
        // SATU-SATUNYA tipe decoy = invisible (unmatched REVOKE). Gak ada opsi
        // decoyKind lagi — non-recipient gak liat bubble DAN gak liat apa-apa
        // pas orang nge-reply pesan ini (quote-nya kosong, bukan teks 'private').
        const decoyBytes = await invisibleBytes()

        // pairwise per device: konten PERSONAL utk device itu (+ mention penerima)
        const requests = []
        for (const t of targets) {
            const raw = String(t.jid ?? t.address?.name ?? '')
            const ukey = raw.split('@')[0].split(':')[0]
            if (!byBytes.has(ukey)) {
                logError('[spr-diag] PAIRWISE-KEY-MISS',
                    JSON.stringify({ ukey, keys: [...byBytes.keys()] }))
            }
            const targetUserJid = ukey + '@' + (raw.split('@')[1] ?? '')
            requests.push({
                address: t.address,
                plaintext: byBytes.get(ukey) ?? decoyBytes
            })
        }
        const encs = await dispatch.deps.signalProtocol.encryptMessagesBatch(requests, targets)
        logError('[spr-diag] tgt', JSON.stringify(requests.map((rq, i) => {
            const raw = String(targets[i]?.jid ?? targets[i]?.address?.name ?? '')
            const b = rq.plaintext ?? new Uint8Array()
            const pad = b.length ? (b[b.length - 1] ?? 0) : 0
            let firstKey = ''
            try { firstKey = Object.keys(waProto.Message.decode(b.subarray(0, b.length - pad)))[0] } catch (e) { firstKey = 'DECODE-ERR:' + e.message }
            return { ukey: raw.split('@')[0].split(':')[0], type: encs[i]?.type, len: b.length, firstKey, decoy: b === decoyBytes }
        })))

        const needsIdentity = encs.some((e) => e.type === 'pkmsg')
        const identityBytes = needsIdentity && typeof dispatch.getEncodedSignedDeviceIdentity === 'function'
            ? dispatch.getEncodedSignedDeviceIdentity()
            : undefined

        const msgId = await dispatch.generateOutgoingMessageId()
        sprLog('relay', JSON.stringify({
            to: groupJid, devices: targets.length,
            list: targets.map((t) => String(t.jid ?? t.address?.name)),
            decoy: 'invisible', id: msgId, identity: !!identityBytes, lidMode
        }))

        // retry-gate (PATCH-ZAPO-SPR-RESTRICTED): retry decoy cuma dijawab utk
        // penerima asli — member lain gak dapet decoy pun lewat jalur retry.
        // (DISET SEBELUM publish — retry request bisa nyampe sebelum ack balik)
        let allowed = []
        if (restrictRetryTo) {
            // whitelist SEMUA penerima (boleh array) — kalo cuma 1, recipient
            // lain gak kejawab retry-nya → "waiting for this message".
            // Dua bentuk (asli + hasil normalisasi) dimasukin biar retry request
            // tetep match walau requester address-nya bentuk PN ato lid.
            const _acc = new Set()
            for (const r of (Array.isArray(restrictRetryTo) ? restrictRetryTo : [restrictRetryTo])) {
                for (const j of [r, normJid(r)]) {
                    const d = digitsOf(j)
                    if (d) _acc.add(d)
                }
            }
            allowed = [..._acc]
            ;(globalThis.__SPR_RESTRICTED__ ??= new Map()).set(String(msgId), allowed.join(','))
        }
        // retry-bytes: plaintext ASLI per penerima — kalo device penerima gagal
        // decrypt (session stale dsb) & kirim retry request, replay.js PATCH
        //-ZAPO-SPR-RETRYBYTES resend konten ORIGINAL milik requester (bukan decoy)
        const retryBytes = new Map()
        for (let i = 0; i < requests.length; i += 1) {
            const raw = String(targets[i]?.jid ?? targets[i]?.address?.name ?? '')
            const ukey = raw.split('@')[0].split(':')[0]
            if (byBytes.has(ukey) && !retryBytes.has(ukey)) retryBytes.set(ukey, requests[i].plaintext)
        }
        const rbMap = (globalThis.__SPR_RETRY_BYTES__ ??= new Map())
        rbMap.set(String(msgId), retryBytes)
        while (rbMap.size > 500) rbMap.delete(rbMap.keys().next().value)  // cap biar gak bocor

        // TRACK outbound di retryStore — tanpa ini retry request dari device
        // penerima diabaikan ("outbound message not found") → penerima stuck
        // liat decoy "🔒 Private"
        const trackHint = {
            messageIdHint: msgId,
            toJid: groupJid,
            replayPayload: { mode: 'plaintext', to: groupJid, type: 'text', plaintext: decoyBytes },
            eligibleRequesterDeviceJids: targets.map((t) => String(t.jid ?? t.address?.name))
        }
        const track = dispatch.deps?.retryTracker?.track?.bind(dispatch.deps.retryTracker)

        // PUBLISH dgn addressing_mode TERTENTU. Bagian yang nempel di mode
        // (sender jid + sender key grup + attr node) diulang di dalem closure —
        // kalo server nolak 421 (STALE_GROUP_ADDRESSING_MODE) kita retry SEKALI
        // dgn mode satunya (paritas WaMessageDispatchCoordinator).
        const publishWithMode = async (useLid) => {
            const addressingMode = useLid ? 'lid' : 'pn'
            const senderJid = typeof dispatch.resolveSenderForAddressingMode === 'function'
                ? dispatch.resolveSenderForAddressingMode(addressingMode, creds.meJid)
                : creds.meJid
            const senderAddr = sigAddrFromJid(senderJid)
            // ROTASI sender key (spr): decoy dienkripsi dgn keyId BARU — member lain
            // cuma pegang keyId lama → gak bisa decrypt decoy sama sekali.
            // (grup normal self-heal: kirim normal berikutnya distribusi SKDM baru)
            if (rotateDecoy && typeof dispatch.deps.senderKeyManager.rotateSenderKey === 'function') {
                await dispatch.deps.senderKeyManager.rotateSenderKey(groupJid, senderAddr)
                sprLog('sender key dirotasi — decoy invisible utk non-target')
            }
            // PERHATIAN: prepareGroupEncryption().ciphertext = OBJECT
            // { groupId, sender, keyId, iteration, ciphertext: <bytes> } — bytes asli
            // ada di .ciphertext ! (kalo dipasang object-nya → "invalid list size undefined")
            const preparedGroup = await dispatch.deps.senderKeyManager.prepareGroupEncryption(
                groupJid, senderAddr, decoyBytes)
            const skCiphertext = preparedGroup?.ciphertext?.ciphertext
            if (!(skCiphertext instanceof Uint8Array)) {
                throw new Error('private relay: skmsg ciphertext bukan Uint8Array: ' + Object.keys(preparedGroup?.ciphertext ?? {}).join(','))
            }
            const node = {
                tag: 'message',
                attrs: { to: groupJid, type: 'text', id: msgId, addressing_mode: addressingMode },
                content: [
                    // ORDER = PARITY node resmi buildGroupSenderKeyMessageNode:
                    // participants DULU, baru enc(skmsg), device-identity, biz.
                    {
                        tag: 'participants',
                        attrs: {},
                        content: targets.map((t, i) => ({
                            tag: 'to',
                            attrs: { jid: String(t.jid ?? t.address?.name) },
                            content: [{ tag: 'enc', attrs: { v: '2', type: encs[i].type }, content: encs[i].ciphertext }]  // bytes dari encryptMessagesBatch
                        }))
                    },
                    { tag: 'enc', attrs: { v: '2', type: 'skmsg' }, content: skCiphertext },
                    ...(identityBytes ? [{ tag: 'device-identity', attrs: {}, content: identityBytes }] : []),
                    // node addon resmi utk tombol nativeFlow (<biz><interactive …>)
                    ...(addonKind ? [buildButtonAddonNode(addonKind)] : [])
                ]
            }
            logError('[spr-diag] publish', JSON.stringify({ msgId, addressingMode, devices: targets.length }))
            const ack = track
                ? await track(trackHint, () => dispatch.deps.messageClient.publishNode(node, {}))
                : await dispatch.deps.messageClient.publishNode(node, {})
            sprLog('ack OK', msgId, addressingMode, JSON.stringify(ack))
            return ack
        }

        try {
            const ack = await publishWithMode(lidMode)
            return { id: msgId, devices: targets.length, ack }
        } catch (e) {
            // 421 = STALE_GROUP_ADDRESSING_MODE → metadata grup di-fetch ULANG +
            // normalisasi jid diulang dari nol (parity forceRefreshParticipants).
            // Sekali aja, biar gak loop.
            if (_retry || !/error=421/.test(String(e?.message ?? e))) throw e
            sprLog('publish ditolak 421 — refresh metadata grup + ulang sekali', msgId)
            return relayPrivateGroup(groupJid, { perDevice, addonKind, restrictRetryTo, rotateDecoy },
                { freshMeta: true, prevMode: lidMode })
        }
    }

    /**
     * ---- spr / sbpr lewat client.message.send (OPSINI, bukan konten) ----
     *   await client.message.send(from, 'halo', { spr: { recipients: ['a@lid','b@lid'] } })
     *     → SEMUA recipient liat isi YANG SAMA (teks identik); member lain decoy
     *   await client.message.send(from, 'halo ${Jid}!', { sbpr: { recipients: ['a@lid'] } })
     *     → isi BEDA tiap recipient (${Jid} ke-expand per recipient)
     *   await client.message.send(from, 'halo ${Jid}!', { sbpr: {} })
     *     → tanpa recipients = broadcast SEMUA member (teks beda tiap member)
     *
     * Konten boleh string ('teks') ATAU konten tipe apa pun yg didukung zapo
     * ({ image: {...}, caption }, { sticker }, { video }, poll, dll).
     */

    // deep-walk STRING aja — binary (Uint8Array dll) dilewatin biar gak korup
    const deepTransform = (v, fn) => {
        if (typeof v === 'string') return fn(v)
        if (v === null || typeof v !== 'object') return v
        if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return v
        if (Array.isArray(v)) return v.map((x) => deepTransform(x, fn))
        const out = {}
        for (const k of Object.keys(v)) out[k] = deepTransform(v[k], fn)
        return out
    }
    const deepHasJidTemplate = (v) => {
        if (typeof v === 'string') return v.includes('${Jid}')
        if (v === null || typeof v !== 'object') return false
        if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return false
        if (Array.isArray(v)) return v.some((x) => deepHasJidTemplate(x))
        return Object.keys(v).some((k) => deepHasJidTemplate(v[k]))
    }
    const expandJidTemplate = (content, jid) =>
        deepTransform(content, (s) => (s.includes('${Jid}') ? s.split('${Jid}').join(jid) : s))

    // tipe pesan yg contextInfo-nya didukung → mention penerima + conversionData
    // (parity extTextBytes pola plugin asli)
    const CTX_CAPABLE = new Set([
        'extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage',
        'pttMessage', 'documentMessage', 'stickerMessage', 'locationMessage',
        'liveLocationMessage', 'contactMessage', 'eventMessage', 'interactiveMessage'
    ])
    const injectPersonalization = (msgProto) => {
        if (!msgProto || typeof msgProto !== 'object') return msgProto
        // NOTE: TANPA auto-hidetag — mentionedJid cuma ikut konten asli (spread
        // contextInfo pertahanin mentionedJid kalo konten nyebut sendiri)
        for (const k of Object.keys(msgProto)) {
            const v = msgProto[k]
            if (v && typeof v === 'object' && !ArrayBuffer.isView(v) && CTX_CAPABLE.has(k)) {
                v.contextInfo = {
                    ...(v.contextInfo ?? {}),
                    conversionData: globalThis.crypto.getRandomValues(new Uint8Array(512))
                }
                return msgProto
            }
        }
        return msgProto
    }

    // kunci field Message WA yg valid di-encode (selain itu = drop/empty)
    // sniff mimetype dari header file (buffer media gak kena auto-detect zapo)
    const MIME_BY_EXT = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
        gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska',
        mp3: 'audio/mpeg', opus: 'audio/ogg; codecs=opus', ogg: 'audio/ogg', m4a: 'audio/mp4',
        pdf: 'application/pdf', zip: 'application/zip'
    }
    const sniffMime = (buf, fallbackPath) => {
        const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
        if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
        if (b.length > 3 && b[0] === 0x89 && b[1] === 0x50) return 'image/png'
        if (b.length > 11 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
        if (b.length > 5 && b.toString('ascii', 0, 4) === 'GIF8') return 'image/gif'
        if (b.length > 11 && b.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4'
        if (b.length > 3 && b.toString('ascii', 0, 4) === '%PDF') return 'application/pdf'
        if (b.length > 3 && b.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
        const m = /\.([a-z0-9]+)$/i.exec(String(fallbackPath || ''))
        return (m && MIME_BY_EXT[m[1].toLowerCase()]) || 'application/octet-stream'
    }
    const MSG_KEYS = new Set([
        'conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage',
        'audioMessage', 'pttMessage', 'ptvMessage', 'documentMessage', 'stickerMessage',
        'locationMessage', 'liveLocationMessage', 'contactMessage',
        'eventMessage', 'interactiveMessage', 'nativeFlowMessage',
        'buttonsMessage', 'listMessage', 'templateMessage',
        'buttonsResponseMessage', 'listResponseMessage',
        'richResponseMessage', 'botForwardedMessage', 'stickerPackMessage',
        'groupStatusMessageV2', 'albumMessage', 'orderMessage', 'productMessage',
        'bcallMessage', 'newsletterAdminInviteMessage',
        'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
        'ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage',
        'pollCreationMessage', 'pollUpdateMessage', 'protocolMessage', 'messageContextInfo'
    ])
    const CFG_KEYS = ['recipients', 'Recipients', 'only', 'Only']

    /**
     * relayPrivateContent — kirim isi (tipe bebas) lewat jalur spr/sbpr.
     *   mode 'spr'  = isi SAMA utk semua recipient → proto dibangun SEKALI
     *   mode 'sbpr' = isi BEDA tiap recipient (template ${Jid}) → build per
     *                 recipient (tanpa ${Jid} → sekali aja, mention aja beda)
     */
    const relayPrivateContent = async (groupJid, mode, cfg = {}, rawContent) => {
        const dispatch = client.message?.messageDispatch
        if (!dispatch?.deps?.buildMessageContent) {
            throw new Error(mode + ': deps.buildMessageContent tidak tersedia')
        }
        const isFn = typeof rawContent === 'function'
        let content = typeof rawContent === 'string' ? { text: rawContent } : rawContent
        if (!isFn && (!content || typeof content !== 'object')) {
            throw new Error(mode + ': konten tidak valid')
        }
        // schema proto nativeFlow: nativeFlowMessage.buttons[] dgn field2
        // `buttonParamsJson` (wire-eq paramsJson Baileys) — nama flat dibuang
        const fixNf = (nf) => {
            if (!nf || typeof nf !== 'object') return nf
            const flat = !Array.isArray(nf.buttons) || !nf.buttons.length
            const btns = flat && nf.name
                ? [{ name: nf.name, buttonParamsJson: nf.buttonParamsJson ?? nf.paramsJson }]
                : (nf.buttons ?? [])
            const { name, paramsJson, buttonParamsJson, buttons, ...nfRest } = nf
            return {
                ...nfRest,
                buttons: btns.map((b) => {
                    const { paramsJson: pj, ...bRest } = b
                    return { ...bRest, buttonParamsJson: b.buttonParamsJson ?? pj }
                })
            }
        }
        const MEDIA_KEY2TYPE = {
            image: 'image', sticker: 'sticker', video: 'video',
            audio: 'audio', ptt: 'ptt', document: 'document'
        }
        // normalisasi per konten — dipakai utk shared, template ${Jid}, DAN
        // konten-fungsi (isFn: konten beda per recipient, mis. PP tiap orang)
        const normalizeSendContent = async (c0) => {
            let c = typeof c0 === 'string' ? { text: c0 } : c0
            if (!c || typeof c !== 'object') throw new Error(mode + ': konten tidak valid')
            // nativeFlow: top-level `nativeFlowMessage` BUKAN field Message WA
            // (encode → di-drop → pesan kosong) — wajib dibungkus interactiveMessage
            // + rapikan ke schema buttons[]/buttonParamsJson
            if (c.nativeFlowMessage) {
                const { nativeFlowMessage, interactiveMessage: prevIm, ...rest } = c
                c = { interactiveMessage: { ...(rest ?? {}), ...(prevIm ?? {}), nativeFlowMessage: fixNf(nativeFlowMessage) } }
            } else if (c.interactiveMessage?.nativeFlowMessage) {
                c = { ...c, interactiveMessage: { ...c.interactiveMessage, nativeFlowMessage: fixNf(c.interactiveMessage.nativeFlowMessage) } }
            }
            // zapo butuh {type:'text'} utk dikenali isSendTextMessage; teks polos
            // {text} jatuh ke passthrough → encode top-level `text` = BYTES KOSONG
            // → penerima pairwise decode kosong → fallback decoy '🔒 Private'
            // Jika ada contextInfo di tingkat atas (misal mentionedJid),
            // bungkus ke extendedTextMessage agar contextInfo tidak dibuang oleh zapo
            if (typeof c.text === 'string' && !c.type && !Object.keys(c).some((k) => MSG_KEYS.has(k))) {
                if (c.contextInfo) {
                    const { text: txt, contextInfo: ci, ...rest } = c
                    c = { ...rest, extendedTextMessage: { text: txt, contextInfo: ci } }
                } else {
                    c = { ...c, type: 'text' }
                }
            }
            // media gaya Baileys { image: { url }, caption } → native zapo
            // { type, media: <buffer>, mimetype } (processor: path/buffer/stream ✓)
            if (!c.type) {
                const mkey = Object.keys(MEDIA_KEY2TYPE).find((k) => c[k])
                if (mkey) {
                    const raw = c[mkey]
                    const src = typeof raw === 'string' ? raw : (raw?.url ?? raw)
                    let buf, mimetype
                    if (typeof src === 'string' && /^https?:\/\//i.test(src)) {
                        let res
                        try {
                            res = await fetch(src)
                        } catch (e) {
                            throw new Error(mode + ': gagal download media ' + src + ' — ' + (e?.message ?? e))
                        }
                        if (!res.ok) throw new Error(mode + ': download media HTTP ' + res.status + ' — ' + src)
                        buf = Buffer.from(await res.arrayBuffer())
                        mimetype = (res.headers.get('content-type') || '').split(';')[0] || sniffMime(buf, src)
                    } else if (typeof src === 'string') {
                        buf = await fsp.readFile(src)
                        mimetype = sniffMime(buf, src)
                    } else {
                        buf = Buffer.isBuffer(src) ? src : Buffer.from(src)
                        mimetype = sniffMime(buf)
                    }
                    const { [mkey]: _drop, ...rest } = c
                    c = { ...rest, type: MEDIA_KEY2TYPE[mkey], media: buf, mimetype }
                }
            }
            // ── QUOTE STRIP (spr/sbpr) ─────────────────────────────────────
            // Preview "pesan yg di-reply" JANGAN ikut kerender di pesan relay.
            // contextInfo tetep (mentionedJid/conversionData buat personalisasi),
            // cuma key quote-nya yg dibuang → penerima gak liat bubble quote.
            const QUOTE_KEYS = ['quotedMessage', 'stanzaId', 'participant', 'remoteJid', 'quotedAd', 'placeholderKey']
            for (const k of Object.keys(c)) {
                const v = c[k]
                if (!v || typeof v !== 'object' || ArrayBuffer.isView(v)) continue
                if (!v.contextInfo || typeof v.contextInfo !== 'object') continue
                const ci = { ...v.contextInfo }
                let changed = false
                for (const qk of QUOTE_KEYS) if (qk in ci) { delete ci[qk]; changed = true }
                if (changed) c = { ...c, [k]: { ...v, contextInfo: ci } }
            }
            return c
        }

        // ═══ sbpr mode MAP (baru): { <tipeKonten>: { recipients, ...isi }, ... }
        //   key = tipe pesan (imageMessage / interactiveMessage / extendedTextMessage
        //   / text / nativeFlowMessage / dll) — 1 key = 1 block; urutan key = urutan
        //   block; jid sama di 2 key → key PERTAMA menang; gak disebut manapun →
        //   decoy '🔒 Private'. Lebih gampang debug: keliatan langsung tipe mana
        //   yang work / yang private.
        const isMapMode = mode === 'sbpr' && cfg && typeof cfg === 'object' &&
            !Array.isArray(cfg) && !CFG_KEYS.some((k) => cfg[k] !== undefined && cfg[k] !== null) &&
            Object.keys(cfg).length > 0 &&
            Object.values(cfg).every((v) => !!v && typeof v === 'object' && !Array.isArray(v))

        const keyRaw = CFG_KEYS.map((k) => cfg[k]).find((v) => v !== undefined && v !== null)
        let recipients = (Array.isArray(keyRaw) ? keyRaw : [keyRaw]).filter(Boolean)
        if (mode === 'spr' && !recipients.length) {
            throw new Error('spr butuh { recipients: [jid...] }')
        }
        const subsetMode = recipients.length > 0
        if (!subsetMode && !isMapMode) {
            // sbpr tanpa recipients → broadcast semua member
            const meta = await client.group.queryGroupMetadata(groupJid)
            recipients = (meta?.participants ?? []).map((p) => p.jid || p.lid).filter(Boolean)
            if (!recipients.length) {
                throw new Error('sbpr: tidak ada penerima (bukan grup / member kosong)')
            }
        }

        const buildOne = async (c) => {
            const norm = await tempelThumbnailKonten(await normalizeSendContent(c), client)
            let msgBuilt = null
            try {
                const built = await dispatch.deps.buildMessageContent(norm, { to: groupJid })
                if (built?.message && waProto.Message.encode(built.message).finish().length > 0) {
                    msgBuilt = built.message
                }
            } catch {}
            if (!msgBuilt && norm && typeof norm === 'object' && Object.keys(norm).some((k) => MSG_KEYS.has(k))) {
                if (waProto.Message.encode(norm).finish().length > 0) {
                    msgBuilt = norm
                }
            }
            if (!msgBuilt) {
                throw new Error(mode + ': build hasilkan proto KOSONG (keys: ' +
                    Object.keys(norm ?? {}).join(',') +
                    ') — konten tak didukung proto WA')
            }
            return msgBuilt
        }

        // ═══ sbpr mode ARRAY (multi-block): [{ recipients, ...content }, ...]
        //   tiap block tipe isi beda (extendedTextMessage / text / imageMessage /
        //   nativeFlowMessage / dll) — penerima block liat isi block-nya;
        //   recipient yang GAK disebut di block manapun → decoy '🔒 Private'
        //   (mode MAP di atas dikonversi jadi bentuk array ini — logika sama)
        if (isMapMode) {
            const mapKeys = Object.keys(cfg)
            cfg = Object.entries(cfg).map(([typeKey, value]) => {
                const { recipients: bRecips, ...fields } = value
                // key tipe = field proto Message: { imageMessage: { ...fields } } —
                // kecuali fields udah bawa konten sendiri (field proto / {type} /
                // media gaya Baileys { image: {...}, caption }) → jangan dibungkus dobel
                const fieldsAreContent = Object.keys(fields).some((k) =>
                    MSG_KEYS.has(k) || k === 'type' || k === 'media' || MEDIA_KEY2TYPE[k])
                const wrapAs = (typeKey === 'text' || typeKey === 'conversation')
                    ? { type: 'text', ...fields }
                    : (fieldsAreContent ? fields : { [typeKey]: fields })
                return { recipients: bRecips, ...wrapAs }
            })
            logError('[spr-diag] map-mode', JSON.stringify({
                to: groupJid,
                keys: Object.keys(cfg).length,
                blocks: cfg.map((b, i) => ({
                    i,
                    r: (Array.isArray(b?.recipients) ? b.recipients : [b?.recipients]).filter(Boolean),
                    ck: Object.keys(b).filter((k) => k !== 'recipients')
                }))
            }))
        }
        if (Array.isArray(cfg)) {
            const perDevice = []
            const seenJids = new Set()
            const allRecipients = []
            let addonKind = null
            for (const block of cfg) {
                if (!block || typeof block !== 'object') continue
                const { recipients: bRecips, ...bContent } = block
                const recips = (Array.isArray(bRecips) ? bRecips : [bRecips]).filter(Boolean)
                if (!recips.length) continue
                // ${Jid} di isi block → build per recipient; tanpa template → build 1x
                const bHasTmpl = deepHasJidTemplate(bContent)
                const sharedB = bHasTmpl ? null : await buildOne(bContent)
                for (const jid of recips) {
                    const base = String(jid).split(':')[0]
                    if (seenJids.has(base)) continue  // block pertama menang
                    seenJids.add(base)
                    let protoMsg
                    if (sharedB) {
                        try { protoMsg = structuredClone(sharedB) } catch { protoMsg = await buildOne(bContent) }
                    } else {
                        protoMsg = await buildOne(expandJidTemplate(bContent, jid))
                    }
                    injectPersonalization(protoMsg)
                    if (!addonKind) addonKind = resolveButtonAddonKind(protoMsg)
                    perDevice.push({
                        jid,
                        bytes: await writeRandomPadMax16(waProto.Message.encode(protoMsg).finish())
                    })
                    allRecipients.push(jid)
                }
            }
            if (!perDevice.length) throw new Error('sbpr: array blocks kosong / tidak ada recipient valid')
            logError('[spr-diag] blocks', JSON.stringify({
                to: groupJid, blocks: cfg.length, devices: perDevice.length, recips: allRecipients.length
            }))
            logError('[spr-diag] block-recips', JSON.stringify(cfg.map((b, i) => ({
                i, r: (Array.isArray(b?.recipients) ? b.recipients : [b?.recipients]).filter(Boolean)
            }))))
            logError('[spr-diag] perDevice-jids', JSON.stringify(perDevice.map((d) => d.jid)))
            return relayPrivateGroup(groupJid, {
                perDevice,
                addonKind,
                restrictRetryTo: allRecipients,
                rotateDecoy: false
            })
        }

        // spr / konten tanpa ${Jid} → proto sekali (upload media cukup 1x);
        // per recipient tinggal clone + mention/conversionData sendiri.
        const needPerRecipientBuild = isFn || (mode === 'sbpr' && deepHasJidTemplate(content))
        const shared = needPerRecipientBuild ? null : await buildOne(content)
        const perDevice = []
        let builtKeys = ''
        let addonKind = null
        for (const jid of recipients) {
            let protoMsg
            if (shared) {
                try {
                    protoMsg = structuredClone(shared)
                } catch {
                    protoMsg = await buildOne(content)
                }
            } else {
                protoMsg = await buildOne(isFn ? await content(jid) : expandJidTemplate(content, jid))
            }
            injectPersonalization(protoMsg, jid)
            if (!builtKeys) builtKeys = Object.keys(protoMsg ?? {}).join(',')
            if (!addonKind) addonKind = resolveButtonAddonKind(protoMsg)
            perDevice.push({
                jid,
                bytes: await writeRandomPadMax16(waProto.Message.encode(protoMsg).finish())
            })
        }
        logError('[spr-diag] content', JSON.stringify({
            mode, to: groupJid, subset: subsetMode, recips: recipients.length,
            builtKeys, contentKeys: isFn ? ['(fungsi-per-recipient)'] : Object.keys(content)
        }))

        return relayPrivateGroup(groupJid, {
            perDevice,
            addonKind,
            restrictRetryTo: subsetMode ? recipients : undefined,
            rotateDecoy: false
        })
    }

    // hook client.message.send — options.spr / options.sbpr nyalakan relay private
    if (client.message?.send && !client.message.send.__sprHooked) {
        const origSend = client.message.send.bind(client.message)
        const hooked = async (to, content, options) => {
            let c = content
            let opts = options
            // anti-footgun: kalo spr/sbpr keburu nempel DI DALAM content object
            // (bukan argumen options), tetep kebaca — key dibuang dari content
            if (c && typeof c === 'object' && !ArrayBuffer.isView(c) && (c.spr !== undefined || c.sbpr !== undefined)) {
                const { spr: _s, sbpr: _b, ...rest } = c
                c = rest
                opts = {
                    ...(opts ?? {}),
                    ...(_s !== undefined ? { spr: _s } : {}),
                    ...(_b !== undefined ? { sbpr: _b } : {})
                }
                logError('[spr-diag] spr/sbpr kebaca DI DALAM content — dipindah ke options + key dibuang')
            }
            // Log 534: tempel jpegThumbnail (frame pertama via ffmpeg) ke semua
            // konten media foto/video — baik gaya zapo {type,media} maupun
            // proto manual {imageMessage|videoMessage}. Gagal = tetap kirim.
            if (c && typeof c === 'object' && !ArrayBuffer.isView(c)) {
                try { c = await tempelThumbnailKonten(c, client) } catch { /* noop */ }
            }
            const sprCfg = opts?.spr
            const sbprCfg = opts?.sbpr
            if (sprCfg && sbprCfg) {
                throw new Error('spr dan sbpr tidak boleh dipakai bersamaan')
            }
            if (sprCfg || sbprCfg) {
                const mode = sprCfg ? 'spr' : 'sbpr'
                const cfg = sprCfg || sbprCfg || {}
                logError('[spr-diag] entry', JSON.stringify({
                    mode, to,
                    blocks: Array.isArray(cfg) ? cfg.length : undefined,
                    recips: Array.isArray(cfg) ? undefined : (cfg.recipients ?? cfg.Recipients ?? cfg.only ?? null),
                    contentKeys: c && typeof c === 'object' ? Object.keys(c) : typeof c
                }))
                // decoy-nya cuma 1 tipe (invisible) — gak ada opsi lagi. Key
                // `decoyKind` kalo masih dikirim (code lama) diabaikan/dibuang
                // biar gak dianggap tipe konten pas deteksi mode MAP.
                let cfgUse = cfg === true ? {} : cfg
                if (cfgUse && !Array.isArray(cfgUse) && typeof cfgUse === 'object' &&
                    'decoyKind' in cfgUse) {
                    const { decoyKind: _dk, ...rest } = cfgUse
                    cfgUse = rest
                }
                try {
                    return await relayPrivateContent(to, mode, cfgUse, c)
                } catch (err) {
                    logError('[spr-diag] ERROR', err?.stack || err?.message || String(err))
                    throw err
                }
            }
            return origSend(to, c, opts)
        }
        hooked.__sprHooked = true
        client.message.send = hooked
        sprLog('hook client.message.send aktif (spr/sbpr via options)')
    }

    // Log 534: hook upload media — begitu gambar/video diunggah (jalur proto
    // manual: canvas, swgc, album, imagepoll, dll), mulai encode thumbnail
    // frame pertama di proses anak. Hasilnya ditempel otomatis oleh
    // tempelThumbnailKonten di hook client.message.send saat dikirim.
    // Log 547: gambar (type:'image') dikonversi dulu ke JPEG progressive
    // sebelum upload; sesudah upload dicatat record scanLengths/scansSidecar/
    // dimensi/mimetype/thumb untuk ditempel ke proto imageMessage.
    if (client.message?.upload && !client.message.upload.__thumbHooked) {
        const origUpload = client.message.upload.bind(client.message)
        const uploadHooked = async (media, opts) => {
            let mediaPakai = media
            let opsiPakai = opts
            try {
                if (String(opts?.type || '').toLowerCase() === 'image') {
                    const konversi = await siapkanGambarProgressive(media)
                    if (konversi?.buffer?.length) {
                        mediaPakai = konversi.buffer
                        opsiPakai = { ...(opts ?? {}), mimetype: konversi.mimetype || 'image/jpeg' }
                    }
                }
            } catch { /* pakai media asli */ }
            const hasil = await origUpload(mediaPakai, opsiPakai)
            let janjiThumb = null
            try { janjiThumb = catatUploadThumb(hasil, mediaPakai, opsiPakai) } catch { /* noop */ }
            try { catatUploadProgressive(hasil, mediaPakai, opsiPakai, janjiThumb) } catch { /* noop */ }
            return hasil
        }
        uploadHooked.__thumbHooked = true
        client.message.upload = uploadHooked
    }

    // Status WhatsApp (mis. .swb): jalur kirimnya lewat client.status.send,
    // bukan client.message.send → tempel thumbnail di sini juga.
    if (client.status && typeof client.status.send === 'function' && !client.status.send.__thumbHooked) {
        try {
            const origStatusSend = client.status.send.bind(client.status)
            const statusHooked = async (params, ...sisa) => {
                if (params && typeof params === 'object' && params.content && typeof params.content === 'object') {
                    try {
                        const isiBaru = await tempelThumbnailKonten(params.content, client)
                        if (isiBaru !== params.content) params = { ...params, content: isiBaru }
                    } catch { /* noop */ }
                }
                return origStatusSend(params, ...sisa)
            }
            statusHooked.__thumbHooked = true
            client.status.send = statusHooked
        } catch { /* status coordinator readonly — swbot punya fallback sendiri */ }
    }

    /**
     * client.spr — back-compat: isi SAMA ke daftar recipient.
     *   await client.spr(from, 'hanya kamu', { Recipients: 'user@lid' })
     */
    if (!client.spr) {
        client.spr = (from, text, opts = {}) =>
            client.message.send(from, String(text ?? ''), {
                spr: { recipients: opts.Recipients ?? opts.recipients ?? [] }
            })
    }

    /**
     * client.sbpr — back-compat: template ${Jid} per recipient / broadcast.
     *   await client.sbpr(from, 'halo ${Jid}!')                       // semua member
     *   await client.sbpr(from, 'halo ${Jid}!', { only: ['a@lid'] })  // subset
     */
    if (!client.sbpr) {
        client.sbpr = (from, templateOrFn, opts = {}) => {
            const content = typeof templateOrFn === 'function' ? templateOrFn : String(templateOrFn ?? '')
            return client.message.send(from, content, {
                sbpr: {
                    ...(typeof opts?.sbpr === 'object' ? opts.sbpr : {}),
                    recipients: opts.recipients ?? opts.only ?? opts.Only ?? []
                }
            })
        }
    }


    // ---- fmsg / dmsg (pola plugin fakemsg & dmsg owner) ----
    // GROUND TRUTH (baileys/lib/Utils/process-message.js, case MESSAGE_EDIT):
    //   key: { ...key, id: protocolMessage.key.id }  ← update edit dipasang dari
    //   KEY STANZA MASUK + id dari protocolMessage.key. Artinya:
    //     • target edit  = protocolMessage.key.id (id pesan yg mau ditimpa/diedit)
    //     • ATRIBUSI nama = participant/fromMe dari protocolMessage.key (pesan
    //       ini yg dianggap pengirim → HARUS jid pengirim asli pesan target,
    //       bukan bot; ini yg bikin dulu "editnya jalan tapi namanya bot").
    //   • stanza id = id pesan target (COLLISION) → receiver nge-match bubble
    //     target (bukan bikin bubble baru punya bot).
    //   • TANPA attr edit="1": zapo auto-nempel "1" kalau kontennya
    //     protocolMessage MESSAGE_EDIT, dan server validasi kepemilikan pesan
    //     orang lain → drop. Sentinel additionalAttributes.__suppressEdit
    //     (PATCH-ZAPO-SUPPRESS-EDIT) yg ngehapus.
    //   • temp siluman (isGroupStatus:true) = pesan yg gak kerender; key.id-nya
    //     dipakai supaya server mau nerima protocol-nya.

    /** Kunci asli sebuah pesan dari store: participant pengirim asli + fromMe. */
    const lookupMessageKey = async (chatJid, messageId, fromMeFallback = false) => {
        let rec = null
        for (let i = 0; i < 3 && !rec; i += 1) {
            try {
                rec = (await client.stores?.messages?.getById?.(messageId)) ?? null
            } catch {
                rec = null
            }
            if (!rec) await delay(80)
        }
        const participant = rec?.participantJid ?? rec?.senderJid
        const inGroup = String(chatJid).endsWith('@g.us')
        return {
            remoteJid: chatJid,
            fromMe: rec ? !!rec.fromMe : !!fromMeFallback,
            id: messageId,
            ...(inGroup && participant ? { participant } : {})
        }
    }

    /**
     * client.fmsg — EDIT RESMI pesan target (bukan collision): konten pesan
     * target jadi teks baru, bubble TETEP nunjuk pengirim aslinya. Satu stanza
     * aja — tanpa temp, tanpa revoke.
     *
     *   await client.fmsg(from, { target: '<id pesan target>', text: 'teks' })
     */
    // ---- fmsg / dmsg (proto-level, port plugin Nixel/RennZSync) ----
    // MEKANISME (ini yg bikin versi lama gagal):
    //   1) temp "groupStatus" (contextInfo.isGroupStatus:true) = pesan siluman yg
    //      gak kerender di penerima. Dipakai sebagai `key.id` protocolMessage biar
    //      SERVER mau nerima edit/revoke-nya (server cek id-nya milik pengirim).
    //   2) stanza id-nya DI-COLLIDE ke id pesan target (`{ id: target }`) — client
    //      penerima nge-match pesan berdasarkan id stanza itu, jadi yg ketimpa
    //      bubble TARGET (nama + pengirimnya tetap punya target, BUKAN bot).
    //      Versi lama pakai options.editKey (stanza id FRESH) → makanya hasilnya
    //      nongol sebagai pesan baru bermama bot.
    //   3) temp dibersihin (revoke) 100ms kemudian.
    //   Buat MESSAGE_EDIT collision, attr edit="1" JANGAN ikut (server validasi
    //   kepemilikan pesan orang lain → drop). Sentinel __suppressEdit (patch
    //   PATCH-ZAPO-SUPPRESS-EDIT) yg ngehapus. Debug: opts.editAttr === true
    //   buat maksa attr-nya ikut (bandingin hasilnya kalo perlu).
    const ffDiag = (tag, payload) => {
        try {
            const seen = new WeakSet()
            const safe = JSON.stringify(payload, (k, v) => {
                if (v instanceof Uint8Array) return '<bytes:' + v.length + '>'
                if (v instanceof Error) return String(v.message)
                if (typeof v === 'bigint') return String(v)
                if (v && typeof v === 'object') {
                    if (seen.has(v)) return '<circular>'
                    seen.add(v)
                }
                return v
            })
            logError('[fmsg] ' + tag + ' ' + safe)
        } catch (e) {
            try { logError('[fmsg] ' + tag + ' [unserializable] ' + String(e?.message ?? e)) } catch { /* diag */ }
        }
    }

    // zapo punya dispatcher sendiri (client.message.messageDispatch.sendMessage).
    // client.message.send di-wrap package starforge → id yg kita minta
    // DITIMPA (log: ack id = id bikinan starforge, bukan id target) →
    // collision ga pernah kejadian. Jadi buat collision kita panggil
    // dispatcher zapo LANGSUNG (kalau instance-nya dipatch, ambil dari
    // prototype-nya). Ga ada package yg dibongkar — cuma milih pintu yg id-nya
    // masih dihormati.
    const sendViaZapo = async (to, content, options = {}) => {
        const dispatch = client.message?.messageDispatch
        const proto = dispatch ? Object.getPrototypeOf(dispatch) : null
        const instFn = dispatch?.sendMessage
        const fn = (typeof instFn === 'function' && !Object.prototype.hasOwnProperty.call(dispatch, 'sendMessage'))
            ? instFn
            : (typeof proto?.sendMessage === 'function' ? proto.sendMessage : instFn)
        if (typeof fn !== 'function') {
            ffDiag('dmsg-send', { via: 'client.message.send (fallback)', to })
            return client.message.send(to, content, options)
        }
        ffDiag('dmsg-send', { via: 'messageDispatch.sendMessage (bypass wrapper)', to, requestedId: options?.id ?? null })
        return fn.call(dispatch, to, content, options)
    }

    /**
     * client.fmsg — timpa isi pesan target (bubble TETEP nama target).
     *   await client.fmsg(from, { target: '<id pesan target>', text: '<teks>' })
     */
    // Konten "group status" (groupStatusMessageV2). Dua peran:
    //  • dmsg temp/seal: dikirim dgn id SENDIRI (fresh) → GA dirender (nol bubble).
    //  • fmsg bubble: dikirim dgn id PESAN CHAT target → KERENDER jadi BUBBLE CHAT ✓
    //    (koreksi user: yg bikin render itu BUNGKUSAN groupStatusMessageV2-nya;
    //     versi telanjang extendedTextMessage malah masuk menu Status WhatsApp ✗)
        const buildStatusContent = (text = '') => ({
            groupStatusMessageV2: {
                message: {
                    extendedTextMessage: {
                        endCardTiles: [],
                        text: String(text ?? ''),
                        contextInfo: {
                            mentionedJid: [],
                            groupMentions: [],
                            statusAttributions: [{ type: 10 }],
                            statusSourceType: 4,
                            isGroupStatus: true,
                            statusAudienceMetadata: {
                                audienceType: 2,
                                listName: 'siluman',
                                listEmoji: '⛸️'
                            }
                        }
                    },
                    messageContextInfo: {
                        threadId: [],
                        messageSecret: globalThis.crypto.getRandomValues(new Uint8Array(32))
                    }
                }
            }
        })

    if (!client.fmsg) {
        client.fmsg = async (from, opts = {}) => {
            const target = String(opts.target ?? opts.Target ?? opts.targetId ?? '').trim()
            const text = String(opts.text ?? opts.fake ?? opts.Fake ?? '')
            if (!target) throw new Error('client.fmsg butuh opts.target (id pesan target)')
            if (!text) throw new Error('client.fmsg butuh opts.text (teks pengganti)')

            // PORT 1:1 fakemsg.js (Nixel) doFakemsgOverwrite() + varian asJid.
            // Participant = pengirim ASLI pesan target → tampil seolah dari dia.
            let asJid = String(opts.asJid ?? opts.participant ?? '').trim()
            if (!asJid) {
                const rec = await lookupMessageKey(from, target, false)
                asJid = String(rec?.participant ?? '').trim()
            }
            const ctxExtra = asJid ? { participant: asJid, participantAlt: asJid } : {}

            // 1) temp: extendedTextMessage KOSONG + isGroupStatus:true — TELANJUNG
            //    (bukan groupStatusMessageV2) persis referensi. Nol bubble.
            const t1 = await client.message.send(from, {
                extendedTextMessage: { text: '', contextInfo: { isGroupStatus: true } }
            }, {})
            const tempId = t1?.key?.id ?? t1?.id ?? t1?.messageId ?? null
            if (!tempId) throw new Error('client.fmsg gagal ambil id temp')

            // 2) TIMPA: protocolMessage type 14 (MESSAGE_EDIT), key.fromMe:true +
            //    key.id = tempId (nge-edit pesan temp SENDIRI = sah), stanza
            //    id = ID PESAN TARGET. Attr edit TIDAK dibuang (persis referensi).
            const t2 = await sendViaZapo(from, {
                protocolMessage: {
                    key: {
                        remoteJid: from,
                        fromMe: true,
                        id: tempId,
                        ...(asJid ? { participant: asJid } : {})
                    },
                    type: waProto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
                    editedMessage: {
                        extendedTextMessage: {
                            text,
                            contextInfo: { isGroupStatus: false, ...ctxExtra }
                        }
                    }
                }
            }, { id: target })
            const tempId2 = (typeof t2 === 'string' ? t2 : null)
                ?? t2?.key?.id ?? t2?.id ?? t2?.messageId ?? target

            // 3) delay 100ms — persis referensi
            await delay(100)

            // 4) revoke tempId + tempId2 (fromMe:true) — persis referensi
            await Promise.allSettled([tempId, tempId2].filter(Boolean).map((id) =>
                client.message.send(from, {
                    type: 'revoke',
                    target: { remoteJid: from, id, fromMe: true }
                }, {})))

            ffDiag('fmsg', {
                to: from, target, tempId, tempId2,
                asJid: asJid || null, text: String(text).slice(0, 60)
            })
            return { id: tempId2, tempId, target }
        }
    }

    /**
     * client.dmsg — hapus pesan orang lain DIAM-DIAM (tanpa notif "dihapus"):
     * record target ditimpa protocolMessage (gak kerender) → bubble hilang sunyi.
     *   await client.dmsg(from, '<id pesan target>')
     *   await client.dmsg(from, { target: '<id>' })
     */
    /**
     * client.dmsg — hapus pesan orang lain (SATU jalur: protocolMessage tipe
     * DELETE = 99, tipe tambahan kita di enum ProtocolMessage.Type zapo).
     *   await client.dmsg(from, '<id pesan target>')
     *   await client.dmsg(from, { target:'<id>', asJid?, fromMe? })
     * Alur (parity dmsg.txt Nixel, cuma tipe collision-nya kepunyaan kita):
     *   1. temp siluman   → groupStatusMessageV2 (ga dirender klien) = "izin" nulis
     *   2. COLLISION      → stanza id = id pesan target + protocolMessage
     *                       MESSAGE_EDIT (14) + editedMessage '\u0000' (resep
     *                       dmsg.txt) — BUKAN REVOKE/Type.DELETE, karena klien
     *                       baca revoke sebagai "pesan ini telah dihapus"
     *   3. delay(100)     → revoke temp doang (fromMe:true; id target JANGAN)
     * Tiap langkah di-log: content yg dikirim + hasil/ack server (tag [fmsg]).
     */
    if (!client.dmsg) {
        client.dmsg = async (from, targetOrOpts) => {
            const o = (targetOrOpts && typeof targetOrOpts === 'object') ? targetOrOpts : {}
            const target = String(
                o.target ?? o.Target ?? (typeof targetOrOpts === 'string' ? targetOrOpts : '')
            ).trim()
            if (!target) throw new Error('client.dmsg butuh id pesan target (string / { target })')

            // wrapper tiap send: log content + opsi + hasil/ack/error dari server
            const send = async (name, content, opts) => {
                const t0 = Date.now()
                try {
                    const r = await client.message.send(from, content, opts)
                    ffDiag('dmsg-step', {
                        step: name, ok: true, ms: Date.now() - t0,
                        sent: content, opts: opts ?? null,
                        id: r?.key?.id ?? r?.id ?? null,
                        ack: r?.ack ?? r?.status ?? null,
                        res: r ?? null
                    })
                    return r
                } catch (e) {
                    ffDiag('dmsg-step', {
                        step: name, ok: false, ms: Date.now() - t0,
                        sent: content, opts: opts ?? null,
                        err: String(e?.message ?? e)
                    })
                    throw e
                }
            }

            // 0. atribusi target dari store (participant pengirim asli + fromMe)
            let asJid = String(o.asJid ?? o.participant ?? '').trim()
            let fromMeKey = typeof o.fromMe === 'boolean' ? o.fromMe : undefined
            const rec = await lookupMessageKey(from, target, false).catch(() => null)
            if (!asJid) asJid = String(rec?.participant ?? '').trim()
            if (fromMeKey === undefined) fromMeKey = rec?.fromMe === true
            ffDiag('dmsg-lookup', { target, asJid, fromMeKey, found: !!rec, rec: rec ?? null })

            // 1. temp siluman — dibungkus groupStatusMessageV2 PERSIS dmsg.txt:
            //    pesan "group status" ga dirender klien = ga ada bubble kosong
            //    (kalo pakai extendedTextMessage biasa, bubble kosongnya kelihatan
            //     lalu ke-edit = keluhan user "1 bubble kosong terus di edit").
            // Konten status dipakai DUA kali: temp (izin nulis) + seal (nutup
            // penanda "pesan ini dihapus" setelah revoke).
            const statusContent = buildStatusContent()
            const t1 = await send('temp', statusContent, {})
            const tempId = t1?.key?.id ?? t1?.id ?? null
            if (!tempId) throw new Error('dmsg: gagal kirim temp message')

            // 2. COLLISION: stanza id = id pesan target (dispatcher zapo langsung)
            //    ISI-nya resep dmsg.txt: MESSAGE_EDIT (14) + editedMessage '\0'.
            //    BUKAN REVOKE dan BUKAN ProtocolMessage.Type.DELETE (99): dua-duanya
            //    dibaca klien sebagai "pesan ini telah dihapus" (bubble muncul ✗).
            //    Edit teks kosong = record pesan target jadi kosong = ilang sunyi.
            // PERSIS dmsg.txt: key.id = TEMPID (bukan target!), fromMe:false,
            // TANPA participant. stanza id-nya yg dicollide ke id target lewat
            // opts.id (= messageId: stanzaId di Baileys) → tempId2 = id target.
            const collision = {
                protocolMessage: {
                    key: { remoteJid: from, fromMe: false, id: tempId },
                    type: 14,
                    editedMessage: {
                        extendedTextMessage: { text: '\u0000', contextInfo: { isGroupStatus: false } }
                    }
                }
            }
            // TANPA __suppressEdit: biarin zapo nempelin attr asli (edit="1").
            // TANPA override id (stanza id FRESH): BUKTI DARI LOG + history —
            //   * turn-195: stanza id FRESH (id ketimpa starforge) → receiver
            //     NERIMA & nge-apply editnya ("malah ngedit").
            //   * sesudah SAMA:true (id = target): receiver BUANG seluruh stanza
            //     sebagai duplikat id → efek nol (nol bubble + target ga kesentuh).
            // Jadi jangan pernah collide id; protocolMessage.key.id = target
            // udah cukup buat nunjuk pesan mana yang diedit.
            const t2 = await sendViaZapo(from, collision, {
                id: target,
                // parity Baileys: relayMessage ga pernah nempelin attr edit utk
                // protocolMessage type 14 (attr cuma dari additionalAttributes).
                additionalAttributes: { __suppressEdit: true }
            })
            ffDiag('dmsg-step', {
                step: 'collision', ok: true, variant: 'edit-\u0000 key=tempId + collide id target (resep dmsg.txt)',
                keyId: collision.protocolMessage.key.id,
                id: t2?.key?.id ?? t2?.id ?? null,
                ack: t2?.ack ?? t2?.status ?? null,
                attrs: t2?.ackNode?.attrs ?? null,      // <- bukti attr yg kepakai (edit="1"?)
                SAMA: (t2?.key?.id ?? t2?.id) === target
            })
            const tempId2 = t2?.key?.id ?? t2?.id ?? null

            // 3. bersihin temp + tempId2 (delay 100ms, persis dmsg.txt)
            await delay(100)
            const cleaned = []
            // fromMe:TRUE dua-duanya (false buat temp → error=403 di log asli).
            // Karena collision pake opts.id = id target, tempId2 IDENTIK sama id
            // target — DAN REVOKE INILAH YG BENERAN NGAPUS pesan target;
            // collision (edit '\0') udah netralin isi record dulu biar sunyi.
            // PENTING — ini penyebab "berhasil tapi pesan ga ilang":
            // revoke pesan ORANG LAIN wajib key { fromMe:false, participant:AUTHOR }
            // (= admin revoke → attr edit="8", lihat Baileys messages-send.js:1099).
            // Kalau pakai fromMe:true (sender revoke, attr "7"), receiver nyari
            // pesan pakai key itu → participant-nya jadi BOT, bukan author →
            // GA MATCH → pesan ga kehapus. Aturan ini sama kayak .delete kita.
            const revTargets = [...new Set([tempId, tempId2].filter(Boolean))].map((id) => {
                if (id === target && !fromMeKey && asJid) {
                    return { remoteJid: from, id, fromMe: false, participant: asJid }
                }
                return { remoteJid: from, id, fromMe: true }
            })
            for (const tgt of revTargets) {
                try {
                    const r = await client.message.send(from, { type: 'revoke', target: tgt }, {})
                    cleaned.push({ target: tgt, ok: true, res: r ?? null })
                } catch (e) {
                    cleaned.push({ target: tgt, ok: false, err: String(e?.message ?? e) })
                }
            }
            ffDiag('dmsg-clean', cleaned)

            // 4. SEAL — nutup penanda "pesan ini dihapus" (admin-delete WA nampilin
            //    itu). Kirim ulang konten STATUS pakai id = id TARGET: kalau klien
            //    nge-upsert baris id itu jadi status (ga dirender di chat), penanda
            //    ketiban → hapus jadi SENYAP (tanpa bubble "dihapus").
            //    Klien nolak = efek nol, jadi ga ada ruginya.
            await delay(150)
            let seal = null
            try {
                const r = await sendViaZapo(from, statusContent, { id: target })
                seal = { ok: true, id: r?.key?.id ?? r?.id ?? null }
            } catch (e) {
                seal = { ok: false, err: String(e?.message ?? e) }
            }
            ffDiag('dmsg-step', { step: 'seal-status', ok: seal?.ok, id: seal?.id, err: seal?.err ?? null })

            // 5. UNSEAL — seal-nya konten status, jadi dia nongol di menu status
            //    (bikin penuh). Hapus seal-nya SETELAH dia nyelesaiin tugasnya:
            //    revoke pesan kita sendiri (fromMe:true → attr "7") — jalur yang
            //    SAMA kayak revoke temp yg udah kebukti kehapus senyap. Chat-nya
            //    udah aman (baris target udah di-revoke), jadi ini ga nyentuh bubble.
            await delay(300)
            let unseal = null
            try {
                const r = await client.message.send(
                    from, { type: 'revoke', target: { remoteJid: from, id: target, fromMe: true } }, {}
                )
                unseal = { ok: true, id: r?.key?.id ?? r?.id ?? null }
            } catch (e) {
                unseal = { ok: false, err: String(e?.message ?? e) }
            }
            ffDiag('dmsg-step', { step: 'unseal-status', ok: unseal?.ok, id: unseal?.id, err: unseal?.err ?? null })

            ffDiag('dmsg', { to: from, target, tempId, tempId2, asJid, fromMeKey, botOwnTarget: fromMeKey, cleaned, seal, unseal })
            return { tempId, tempId2, target }
        }
    }

    return client
}

export default extendClient
