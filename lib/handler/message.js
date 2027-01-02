import { appendFileSync } from 'node:fs'
import { getConfig } from './session-config.js'
import { downloadMediaBuffer } from './mediafetch.js'
import { cleanId, isLidJid, isPnJid, findByNumber, findByLid, lidToNumber, normalizeNomor } from './lid-cache.js'
import { getContextInfo, getContentType, unwrapMessage } from 'zapo-js'
import { opsiReply, replyTypeAktif, commandReplyType as dekorasiReplyType } from './replytype.js'
import { tungguRespond } from './respond-delay.js'
import { pesanDariBot } from './bot-sent.js'
import { kirimReactSticker, hapusStikerProses } from './react-sticker.js'

// ── UNWRAP PENUH — zapo `unwrapMessage` BELUM ngebuka viewOnceMessageV2Extension ──
// (verified: unwrapMessage({viewOnceMessageV2Extension}) balikin wrapper-nya utuh)
// Akibatnya pesan viewonce-V2Ext kebaca type "viewOnceMessageV2Extension" + body
// kosong → mute/bungkam & filter lain bisa DIBOBOL kirim viewonce. Wrapper list
// = superset zapo (sama kayak ANCHOR_WRAPPERS di handler/antibug.js).
const PENUH_WRAPPER = [
    'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
    'documentWithCaptionMessage', 'editedMessage', 'deviceSentMessage', 'botInvokeMessage'
]
/** @returns {{message:object, depth:number, viewOnce:boolean}} */
export function unwrapFull(message) {
    let cur = message
    let depth = 0
    let viewOnce = false
    while (cur && typeof cur === 'object' && depth < 16) {
        const w = PENUH_WRAPPER.find((x) => cur[x]?.message)
        if (!w) break
        if (w.startsWith('viewOnce')) viewOnce = true
        cur = cur[w].message
        depth++
    }
    return { message: cur ?? {}, depth, viewOnce }
}

/**
 * kontenEfektif — unwrap penuh + **PESAN YANG DIEDIT**.
 *
 * MASALAH NYATA (laporan owner, 2026-10-22): user yang dibungkam/di-mute LOLOS
 * cuma dengan ngedit pesannya. WA ngirim edit sebagai:
 *   protocolMessage{ type: 14 (MESSAGE_EDIT), key:{id: <pesan asli>}, editedMessage:{...} }
 * zapo cuma ngebuka wrapper FutureProof (`editedMessage`) tapi TIDAK nyentuh
 * `protocolMessage` → type='protocolMessage', body='' → mute/antibug lewat.
 * Sekarang isi hasil edit dipakai sebagai KONTEN pesan, dan id pesan aslinya
 * dibawa di `editTarget` biar guard bisa hapus bubble aslinya juga.
 *
 * @returns {{message:object, depth:number, viewOnce:boolean, edited:boolean, editTarget:object|null}}
 */
export function kontenEfektif(message) {
    const w = unwrapFull(message)
    const pm = w.message?.protocolMessage
    const edit = pm?.editedMessage
    if (edit) {
        // Proto: `protocolMessage.editedMessage` = **Message** (langsung).
        // Sebagian client/kode lain ngirim FutureProofMessage `{message: Message}`.
        // Coba dua-duanya, ambil yang beneran punya konten.
        let isi = null
        let viewOnceEdit = false
        for (const kandidat of [edit, edit?.message].filter(Boolean)) {
            const e = unwrapFull(kandidat)
            if (getContentType(e.message)) {
                isi = e
                viewOnceEdit = e.viewOnce
                break
            }
        }
        isi = isi ?? unwrapFull(edit)
        return {
            message: isi.message,
            depth: w.depth + 1 + isi.depth,
            viewOnce: w.viewOnce || viewOnceEdit,
            edited: true,
            editTarget: pm.key ?? null
        }
    }
    return { message: w.message, depth: w.depth, viewOnce: w.viewOnce, edited: false, editTarget: null }
}

// Prefix per-SESSION (bukan module load) — biar jadibot punya prefix sendiri
// dari jadibot/<nama>/config.json. Bisa string atau array ["'", "!"].
export function resolvePrefixes() {
    const raw = getConfig()?.ConfigBot?.Bot?.Prefix
    const list = Array.isArray(raw) ? raw : [raw]
    const out = list.map(p => String(p ?? '').trim()).filter(Boolean)
    return out.length ? out : ['.']
}

export function getText(message) {
    if (!message) return ''
    const m = kontenEfektif(message).message
    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.documentMessage?.caption ||
        m.documentWithCaptionMessage?.message?.documentMessage?.caption ||
        // tap tombol (buttonsMessage / templateButton / list) -> buttonId jadi command
        m.buttonsResponseMessage?.selectedButtonId ||
        m.templateButtonReplyMessage?.selectedId ||
        m.templateButtonReplyMessage?.selectedButtonId ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        // tap native flow quick_reply (interactiveMessage) -> paramsJson.id
        (() => {
            try {
                const nf = m.interactiveResponseMessage?.nativeFlowResponseMessage
                if (nf?.paramsJson) return JSON.parse(nf.paramsJson).id || ''
                if (nf?.id) return nf.id
            } catch { /* paramsJson bukan JSON */ }
            return ''
        })() ||
        ''
    )
}

// DUMP payload tombol (quick_reply / native flow) — buat liat shape asli
// kalo id ga kebaca, baris ini nunjukin field aslinya di mana
function dumpButtonPayload(message) {
    try {
        const m = unwrapFull(message).message
        if (m?.buttonsResponseMessage || m?.interactiveResponseMessage || m?.templateButtonReplyMessage) {
            appendFileSync('./database/log/btn-raw.log',
                `[${new Date().toISOString()}] ` + JSON.stringify({
                    buttonsResponseMessage: m.buttonsResponseMessage,
                    interactiveResponseMessage: m.interactiveResponseMessage,
                    templateButtonReplyMessage: m.templateButtonReplyMessage
                }) + '\n')
        }
    } catch {}
}

export function parseMessage(event, client, opts = {}) {
    const message = event.message
    // Pesan yang gagal didekripsi (skmsg "missing sender key", sender-key belum
    // ketuker) datang tanpa `event.message` → unwrapMessage(undefined) meledak
    // dan bikin handleMessage crash. Skip aja pesannya.
    if (!message || typeof message !== 'object') return null
    try { dumpButtonPayload(message) } catch {}
    const key = event.key
    // quoteKey: key yang dipakai buat quote/reaction balasan. Default = key pesan
    // masuk (atau key pesan ASLI kalau ini stanza EDIT); shortcut (reactcmd/
    // stickercmd) mengisi ini dengan key pesan TARGET supaya balasan & reaction
    // nyantol ke pesan yang di-reply, bukan ke stanza pemicunya.
    let quoteKey = opts?.quoteKey ?? null
    const from = key.remoteJid ?? ''
    const fromMe = key.fromMe ?? false
    // true = pesan ini dikirim BOT sendiri (tercatat di bot-sent.js), bukan
    // diketik manual dari nomor bot lewat WA primary/app. Dipakai autorespond
    // biar abaikan echo bot tanpa ikut mengabaikan pesan fromMe biasa.
    const dariBot = fromMe && (pesanDariBot(key.id) || !!event.message?.botInvokeMessage)
    const isGroup = from.endsWith('@g.us')
    const isPrivate = from.endsWith('@s.whatsapp.net')
    // Deteksi status TOLERAN (owner 19 Des: "attrs sw dipindah WA"): jid broadcast
    // saja tidak cukup, jadi ikut cek statusMentions di messageContextInfo /
    // contextInfo pesan. Sengaja ADDITIF — tidak pernah menandai pesan biasa.
    const ctxStatus = message?.extendedTextMessage?.contextInfo
        ?? message?.messageContextInfo
        ?? message?.imageMessage?.contextInfo
        ?? message?.videoMessage?.contextInfo
        ?? {}
    const adaStatusMention = Array.isArray(ctxStatus?.statusMentions) && ctxStatus.statusMentions.length > 0
    const isBroadcast = from.endsWith('@broadcast') || /status@broadcast/i.test(String(from)) || adaStatusMention

    // senderRaw: jika fromMe, utamakan akun bot sendiri (meJid / meLid)
    const senderRaw = fromMe
        ? (client.auth?.credentials?.meJid ?? key.participant ?? from)
        : (isGroup ? (key.participant ?? from) : from)

    const senderBare = cleanId(senderRaw)

    // Kandidat JID pengirim untuk pencocokan owner & log
    const candidateJids = [
        senderRaw,
        key.participant,
        key.participantAlt,
        key.remoteJid,
        key.remoteJidAlt
    ].filter(Boolean)

    let senderNumber = ''
    let senderLid = ''

    for (const rawJid of candidateJids) {
        const bare = cleanId(rawJid)
        if (isPnJid(rawJid) && !senderNumber) senderNumber = bare
        if (isLidJid(rawJid) && !senderLid) senderLid = bare
    }

    if (!senderNumber && senderLid) {
        senderNumber = findByLid(senderLid)?.number || ''
    }
    if (!senderLid && senderNumber) {
        senderLid = findByNumber(senderNumber)?.lid || ''
    }

    // flag Premium dari lid-cache (bawaan .addpremium)
    const isPremium = !!(findByLid(senderLid)?.Premium || findByNumber(senderNumber)?.Premium)

    // Penentuan isOwner:
    // 1. Jika fromMe = true -> 100% dikirim dari akun bot / owner sendiri
    let isOwner = fromMe

    // 2. ⚠️ SECURITY: flag `owner:true` di lid-cache TIDAK dipercaya lagi.
    //    Data itu mutable (bisa ke-flag lama / propagasi) → dulu bisa bikin
    //    non-owner naik jadi owner penuh (eval + `$` terminal). Otoritas owner
    //    HANYA dari config (blok di bawah).

    if (!isOwner) {
        // otoritas = nomor owner di config sesi aktif
        // (Owner bisa string "628xx" atau array ["628xx","628yy"] — utk jadibot)
        const _bot = getConfig()?.ConfigBot?.Bot
        const ownerField = _bot?.Owner
        const ownerList = (Array.isArray(ownerField) ? ownerField : [ownerField])
            .flatMap(v => String(v ?? '').split(','))
            .map(v => normalizeNomor(v.trim()))
            .filter(Boolean)
        // SECURITY: authority owner HANYA dari config (Owner array/string +
        // PairingNumber). Flag owner di lid-cache TIDAK dipercaya — data itu
        // mutable & ke-propagasi lewat dedupe union-find (bug: LID baru bisa
        // jadi owner). Sekarang config-only, lid-cache cuma cache nama/nomor.
        const ownerNumbers = ownerList.filter(Boolean)

        const botNumber = cleanId(_bot?.PairingNumber)
        if (botNumber && !ownerNumbers.includes(botNumber)) {
            ownerNumbers.push(botNumber)
        }

        // ── OPSI (b) owner 2026-12-16: otoritas tambahan dari lid-cache ──
        // `.addowner` nulis flag di lid-cache (config tetap cuma bootstrap +
        // proteksi biar nggak bisa dihapus). CELAH LAMA yang ditutup:
        //  1. HANYA dicek lewat NOMOR (PN) — bukan LID, jadi LID baru nggak bisa
        //     nyangkut jadi owner.
        //  2. HANYA entry yang eksplisit punya `ownerVia: 'addowner'` (di-set
        //     cuma oleh command `.addowner`), jadi flag yang kebawa merga/
        //     propagasi/seed config TIDAK dihitung.
        //  3. `dedupe()` di lid-cache nggak pernah merge field `owner`/`ownerVia`
        //     (lihat daftar field yang di-merge: Token/Premium/Banned/level/exp).
        if (!isOwner && senderNumber) {
            try {
                const entri = findByNumber(cleanId(senderNumber))
                if (entri?.owner === true && entri?.ownerVia === 'addowner') isOwner = true
            } catch { /* lookup gagal → tetap non-owner */ }
        }

        for (const rawJid of candidateJids) {
            const bare = cleanId(rawJid)
            if (!bare) continue

            // Jika sender berbentuk nomor WA biasa (PN) — bandingkan bentuk
            // KANONIK, jadi `0857…` / `+62 857…` / `62857…` sama-sama cocok dan
            // nomor luar negeri (mis. +1, +44) tetap kebaca.
            if (isPnJid(rawJid) || (!isLidJid(rawJid) && !rawJid.includes('@g.us'))) {
                if (ownerNumbers.includes(normalizeNomor(bare))) {
                    isOwner = true
                    break
                }
            }

            // Jika sender berbentuk LID
            if (isLidJid(rawJid)) {
                const entry = findByLid(bare)
                if (entry?.number && ownerNumbers.includes(normalizeNomor(entry.number))) {
                    isOwner = true
                    break
                }
                for (const num of ownerNumbers) {
                    const e = findByNumber(num)
                    if (e?.lid && cleanId(e.lid) === bare) {
                        isOwner = true
                        break
                    }
                }
                if (isOwner) break
            }
        }
    }

    // Unwrapping PENUH (zapo unwrapMessage + viewOnceMessageV2Extension) + EDIT
    const wrapInfo = kontenEfektif(message)
    // Stanza EDIT id-nya bukan bubble yang kelihatan di chat → quote/reaction
    // harus pakai key pesan ASLI yang diedit (editTarget), bukan key stanza edit.
    if (!quoteKey) {
        const et = wrapInfo.editTarget
        quoteKey = (wrapInfo.edited && et?.id) ? { ...key, ...et } : key
    }
    const unwrapped = wrapInfo.message
    const type = getContentType(unwrapped) || 'unknown'
    const body = getText(message)

    const prefix = resolvePrefixes().find(p => body.startsWith(p)) ?? ''
    const isCmd = !!prefix && body.length > 1
    const parts = isCmd ? body.slice(prefix.length).trim().split(/\s+/) : []
    const command = parts[0]?.toLowerCase() ?? ''
    const args = parts.slice(1)
    // Teks argumen murni setelah command (misal: .setwaname Azén -> text: "Azén")
    const text = isCmd ? body.slice(prefix.length).trim().slice(command.length).trim() : body

    // Ekstraksi contextInfo dan quotedMessage dengan zapo getContextInfo
    const ctxInfo = getContextInfo(unwrapped) || {}
    const quotedMessage = ctxInfo.quotedMessage
    const unwrappedQuoted = quotedMessage ? unwrapFull(quotedMessage).message : null
    const quotedType = unwrappedQuoted ? getContentType(unwrappedQuoted) : null

    const quoted = quotedMessage ? {
        type: quotedType,
        message: unwrappedQuoted,
        rawMessage: quotedMessage,
        key: {
            remoteJid: from,
            fromMe: cleanId(ctxInfo.participant ?? '') === cleanId(client.auth?.credentials?.meJid ?? ''),
            id: ctxInfo.stanzaId,
            participant: ctxInfo.participant
        },
        id: ctxInfo.stanzaId,
        sender: ctxInfo.participant ?? '',
        text: getText(quotedMessage),
        download: async () => downloadMediaBuffer(client, quotedMessage, event)
    } : null

    // reply SELALU ngikut tipe aktif (config.json top-level `replyType`,
    // diatur lewat .setreply) — 7 tipe (Log 560):
    //   1 = Default (quote asli WA, tanpa metadata)
    //   2 = Forwarded Many Times (quote + forwardingScore 43, tanpa newsletter)
    //   3 = Newsletter Forward (konten + metadata forwarded newsletter)
    //   4 = Link Preview (konten + link preview besar previewType 1)
    //   5 = Document (document palsu 1 TB + quote fake order bergambar)
    //   6 = Fake Reply Vcard + Forwarded From Newsletter
    //   7 = Fake Group Reply + Newsletter + Catalog Preview (previewType 0)
    // ── Helper filter mentions & teks agar LID dikonversi ke PN ──────────
    const filterLidOut = (txt, options = {}) => {
        let finalTxt = txt
        let finalOpts = { ...options }

        // 0. Placeholder `<prefix>` → prefix session SEKARANG (help command
        //    dinamis). Pola yang sama dipakai togif.js — jadi `;;` di help
        //    diganti `<prefix>` dan hasilnya selalu ikut prefix user.
        if (typeof finalTxt === 'string' && finalTxt.includes('<prefix>')) {
            finalTxt = finalTxt.split('<prefix>').join(prefix)
        }

        // 1. Convert mentionedJid jika ada @lid
        if (Array.isArray(finalOpts.mentions)) {
            finalOpts.mentions = finalOpts.mentions.map((j) => {
                const s = String(j || '')
                if (isLidJid(s) || (cleanId(s).length >= 14 && s.includes('@lid'))) {
                    const pn = lidToNumber(cleanId(s))
                    return pn ? `${pn}@s.whatsapp.net` : s
                }
                return s
            })
        }

        // 2. Scan teks: kalau ada mention @123456789012345 (LID), ganti ke nomor asli
        if (typeof finalTxt === 'string') {
            finalTxt = finalTxt.replace(/@(\d{14,})/g, (match, id) => {
                const pn = lidToNumber(id)
                return pn ? `@${pn}` : match
            })
        }

        return { text: finalTxt, opts: finalOpts }
    }

    // QUOTE ASLI WAJIB bawa `quotedMessage` (proto isi pesan yang di-quote).
    // zapo resolveSendContextInfo cuma ngisi contextInfo.quotedMessage dari
    // `quote.message`; kalau cuma key (stanzaId/participant), header quote
    // TIDAK dirender di WA (owner 3 Jan: "reply nya pada ilang jir").
    // Quote juga dilengkapi participant di grup kalau key tidak membawanya.
    const isiQuote = opts?.quoteMessage ?? unwrapped
    const quoteUntukKirim = () => {
        if (!quoteKey || typeof quoteKey !== 'object') return quoteKey
        const q = { ...quoteKey }
        if (isGroup && !q.participant) {
            q.participant = q.fromMe
                ? (client?.auth?.credentials?.meLid || client?.auth?.credentials?.meJid || senderRaw)
                : (senderRaw || q.participantAlt)
        }
        if (!q.message) q.message = isiQuote
        // info pengirim buat tipe 6: replytype bikin quote vCard (displayName +
        // nomor) seolah dibalas akun WHATSAPP (lihat opsiReply tipe 6)
        q._vc = {
            nama: event.pushName ?? '',
            waid: senderNumber || senderBare || ''
        }
        // command yang sedang dieksekusi (termasuk tap tombol/list/native flow
        // yang teksnya diambil getText) — dipakai teks item quote fake order
        // tipe 5/7 biar tidak jatuh ke fallback.
        const teksCmd = body || (command ? `${prefix}${command}` : '')
        if (teksCmd) q._cmd = teksCmd
        return q
    }
    const reply = async (text, opts = {}) => {
        // delay respond (config respondspeed/respondtimespeed, min 500ms) —
        // owner 2 Jan: balasan instant kelihatan kayak bot.
        await tungguRespond()
        const { text: cleanText, opts: cleanOpts } = filterLidOut(text, opts)
        // replyType (owner 3 Jan 2027): design HARUS di KONTEN pesan keluar,
        // quote tetap quote asli (kecuali tipe 5/6/7 fake quote). Tipe 4/7
        // tambah linkPreview + URL di teks; tipe 5 ubah teks jadi document.
        const { konten, opsi } = await dekorasiReplyType(cleanText, quoteUntukKirim(), cleanOpts)
        return client.message.send(from, konten, opsi)
    }
    // buat plugin yg kirim manual: ...msg.opsiReply({ mentions }) → quote + tipe
    const opsiReplyPesan = (opts = {}) => {
        const { opts: cleanOpts } = filterLidOut('', opts)
        return opsiReply(quoteUntukKirim(), cleanOpts)
    }
    // buat plugin yg mau "merapikan" konten sendiri tanpa ditimpa:
    // const { konten, opsi } = msg.commandReplyType(konten, { mentions })
    // client.message.send(msg.from, konten, opsi)
    const commandReplyTypePesan = async (konten, opts = {}) => {
        const { text: cleanKonten, opts: cleanOpts } = filterLidOut(konten, opts)
        return dekorasiReplyType(cleanKonten, quoteUntukKirim(), cleanOpts)
    }
    // ⏳ (jam proses) — Log 529: feedback proses panjang wajib ada.
    // Sejak Log 533:
    //  • '⏳' = STIKER proses dari `path.process` (Process.mp4) lewat
    //    associationType 11; kalau encode/kirim gagal → fallback reaction ⏳.
    //  • '✅' = hapus dulu stiker proses (revoke pesan stiker sendiri) + buang
    //    reaction ⏳ lama (kalau tadi fallback emoji), BARU stiker sukses
    //    dari `path.success` (Success.mp4). Gagal stiker → emoji '✅'.
    //  • emoji lain (mis. '❌' gagal) = hapus stiker proses dulu, lalu kirim
    //    reaction emoji biasa (emoji menimpa reaction lama otomatis).
    const react = (emoji) => {
        if (emoji === '✅') {
            return hapusStikerProses(client, from, quoteKey)
                .catch(() => false)
                .then(() => client.message.send(from, { type: 'reaction', emoji: '', target: quoteKey }).catch(() => {}))
                .then(() => kirimReactSticker(client, from, quoteKey, '✅', { asset: 'success' }))
        }
        if (emoji === '⏳') {
            return kirimReactSticker(client, from, quoteKey, '⏳', { asset: 'process' })
        }
        return hapusStikerProses(client, from, quoteKey)
            .catch(() => false)
            .then(() => client.message.send(from, { type: 'reaction', emoji, target: quoteKey }))
    }
    const download = async () => downloadMediaBuffer(client, message, event)

    return {
        from, sender: senderRaw, senderBare, fromMe, dariBot,
        senderNumber, senderLid,
        isGroup, isPrivate, isBroadcast,
        pushName: event.pushName ?? '',
        timestamp: Number(event.messageTimestamp ?? 0),
        body, type, message: unwrapped,
        viewOnce: wrapInfo.viewOnce,   // true kalau pesan dibungkus viewOnce*
        edited: wrapInfo.edited,       // true kalau ini stanza EDIT (protocolMessage type 14)
        editTarget: wrapInfo.editTarget, // key pesan ASLI yang diedit (buat hapus bubble-nya)
        prefix, isCmd, command, args, text,
        isOwner, isAdmin: false, isPremium,
        quoted, key: quoteKey, event, client,
        reply, react, download,
        replyType: replyTypeAktif(),   // tipe reply aktif (1..7)
        opsiReply: opsiReplyPesan,      // opsi kirim manual yg udah ngikut tipe
        commandReplyType: commandReplyTypePesan // dekorasi non-destruktif konten + quote
    }
}
