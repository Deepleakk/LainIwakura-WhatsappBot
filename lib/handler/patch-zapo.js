import { readFileSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'
import { logError, logWarn } from "./log.js"

/**
 * Auto-patch zapo-js saat bot start atau setelah npm install.
 * Memastikan dukungan pesan interaktif tetap aktif permanen:
 *
 * Patch 1 — CAROUSEL:
 *   zapo cuma nempelin companion node <biz><interactive type=native_flow v=1
 *   name=mixed v=9/> buat interactiveMessage.nativeFlowMessage. Carousel
 *   (interactiveMessage.carouselMessage) gak dapet node itu → client WA
 *   nolak render ("your version of WhatsApp is not supported"). Patch ini
 *   bikin carouselMessage juga dapet biz node.
 *   (Referensi: NIXCODE MessageBuilder v4.7 selalu nempelkan biz node ini
 *   manual lewat additionalNodes tiap kirim carousel.)
 *
 * Patch 6 — SBPR per-user plaintext (lihat blok sbpr-per-user-plaintext).
 *
 * Patch 2 — AIRICH / botForwardedMessage:
 *   Pesan "AI rich response" (richResponseMessage dibungkus
 *   botForwardedMessage) gak ada di daftar tipe stanza TEXT zapo → jatuh ke
 *   type=media + tanpa mediatype → server nolak. Patch ini nambahin
 *   botForwardedMessage ke branch TEXT biar stanza-nya kebentuk benar.
 */

const CAROUSEL_ANCHOR =
  'const nativeFlow = msg.interactiveMessage?.nativeFlowMessage;\n    if (nativeFlow)\n        return resolveNativeFlowAddonKind(nativeFlow);'

const CAROUSEL_PATCH =
  `${CAROUSEL_ANCHOR}\n    if (msg.interactiveMessage?.carouselMessage)\n        return 'interactive';`

// PATCH ZAPO — EVENT INVITE (fix ack 479 SMAX_INVALID):
// `eventInviteMessage` TIDAK ada di daftar resolveMessageTypeAttrFrom() →
// jatuh ke fallback `type="media"`. Server WA nolak: "negative publish ack …
// error=479". Event invite itu pesan TEKS (bukan media) → harusnya `type="text"`.
// ANCHOR = satu baris ASLI zapo (paling stabil, ga ikut berubah kalau nambah
// entry). MARKER = sentinel unik yg cuma ada kalau patch udah kepasang.
const EVENTINVITE_ANCHOR = '        msg.newsletterAdminInviteMessage ||'
const EVENTINVITE_MARKER = 'msg.callLogMessage ||'
const EVENTINVITE_PATCH =
  '        msg.newsletterAdminInviteMessage ||\n        msg.eventInviteMessage ||\n        msg.callLogMessage ||'

const AIRICH_ANCHOR =
  'msg.interactiveMessage ||\n        msg.keepInChatMessage ||'

const AIRICH_PATCH =
  'msg.interactiveMessage ||\n        msg.botForwardedMessage ||\n        msg.keepInChatMessage ||'

// PATCH 3 — REVOKE TANPA ATTR EDIT:
// zapo nempelin edit="7" (sender) / edit="8" (admin) di tiap REVOKE → server
// validasi kepemilikan → nge-revoke pesan orang (dmsg) ditolak. Baileys ngirim
// REVOKE polos tanpa attr itu → server nerima. Buang attr-nya biar parity.
const REVOKE_ANCHOR =
  '        if (protocolType === proto.Message.ProtocolMessage.Type.REVOKE) {\n            return msg.protocolMessage.key?.fromMe === false\n                ? WA_EDIT_ATTRS.ADMIN_REVOKE\n                : WA_EDIT_ATTRS.SENDER_REVOKE;\n        }'

const REVOKE_PATCH =
  '        if (protocolType === proto.Message.ProtocolMessage.Type.REVOKE) {\n            // PATCH-ZAPO-REVOKE: baileys-parity, tanpa attr edit biar server ga validasi kepemilikan\n            return null;\n        }'



// PATCH 4 — SELECTIVE GROUP FANOUT (spr "send private relay" ke grup):
// participant list grup diambil dari groupMetadataCache tanpa filter → semua
// member kefanout + nerima skmsg. Nambah whitelist opsional `options.recipients`:
// kalo diisi, cuma participant itu yang dikirim (org lain ga nerima stanza).
// PATCH-ZAPO-SUPPRESS-EDIT: collision dmsg (stanza id = target) WAJIB tanpa
// attr edit — plugin asli lewat relayMessage baileys (tanpa attr); attr "1"
// bikin server validasi kepemilikan pesan org lain → drop. Sentinel
// additionalAttributes.__suppressEdit dihapus bareng attr edit-nya.
const SUPPRESS_EDIT_ANCHOR =
  '    if (input.additionalAttributes) {\n        Object.assign(attrs, input.additionalAttributes);\n    }\n    return attrs;'
const SUPPRESS_EDIT_PATCH =
  '    if (input.additionalAttributes) {\n        Object.assign(attrs, input.additionalAttributes);\n        // PATCH-ZAPO-SUPPRESS-EDIT: __suppressEdit hapus attr edit — parity relayMessage baileys utk collision dmsg\n        if (input.additionalAttributes.__suppressEdit) {\n            delete attrs.__suppressEdit;\n            delete attrs.edit;\n        }\n    }\n    return attrs;'
const H_SK = '    async publishGroupSenderKeyMessage(groupJid, envelope, retryContext = {}) {\n        const { message, plaintext, type, edit, mediatype, sendOptions } = envelope;\n        const meJid = this.requireCurrentMeJid(\'sendMessage\');\n        const participantUserJids = retryContext.forceRefreshParticipants\n            ? await this.deps.groupMetadataCache.refreshParticipantUsers(groupJid)\n            : await this.deps.groupMetadataCache.resolveParticipantUsers(groupJid);'
const P_SK = '    async publishGroupSenderKeyMessage(groupJid, envelope, retryContext = {}) {\n        const { message, plaintext, type, edit, mediatype, sendOptions } = envelope;\n        const meJid = this.requireCurrentMeJid(\'sendMessage\');\n        let participantUserJids = retryContext.forceRefreshParticipants\n            ? await this.deps.groupMetadataCache.refreshParticipantUsers(groupJid)\n            : await this.deps.groupMetadataCache.resolveParticipantUsers(groupJid);\n        // PATCH-ZAPO-RECIPS-SEND: options.recipients = whitelist fanout grup\n        if (sendOptions.recipients?.length) {\n            const keep = new Set(sendOptions.recipients.flatMap((j) => [j, toUserJid(j)]));\n            participantUserJids = participantUserJids.filter((j) => keep.has(j) || keep.has(toUserJid(j)));\n        }'
const H_DIR = '    async publishGroupDirectMessage(groupJid, envelope, retryContext = {}) {\n        const { message, plaintext, type, edit, mediatype, sendOptions } = envelope;\n        const meJid = this.requireCurrentMeJid(\'sendMessage\');\n        const participantUserJids = retryContext.forceRefreshParticipants\n            ? await this.deps.groupMetadataCache.refreshParticipantUsers(groupJid)\n            : await this.deps.groupMetadataCache.resolveParticipantUsers(groupJid);'
const P_DIR = '    async publishGroupDirectMessage(groupJid, envelope, retryContext = {}) {\n        const { message, plaintext, type, edit, mediatype, sendOptions } = envelope;\n        const meJid = this.requireCurrentMeJid(\'sendMessage\');\n        let participantUserJids = retryContext.forceRefreshParticipants\n            ? await this.deps.groupMetadataCache.refreshParticipantUsers(groupJid)\n            : await this.deps.groupMetadataCache.resolveParticipantUsers(groupJid);\n        // PATCH-ZAPO-RECIPS-DIRECT: options.recipients = whitelist fanout grup\n        if (sendOptions.recipients?.length) {\n            const keep = new Set(sendOptions.recipients.flatMap((j) => [j, toUserJid(j)]));\n            participantUserJids = participantUserJids.filter((j) => keep.has(j) || keep.has(toUserJid(j)));\n        }'
const A_DEDUP = '        const distributionData = await this.distributionDedup.run(`dist:${groupJid}:${senderKeyId}`, () => this.encryptGroupDistributionParticipants(groupJid, senderKeyId, senderKeyDistributionMessage, participantUserJids));'
// PATCH 5 — IQ default15s terlalu mepet buat pairing code (request sering timeout15000)
const A_IQ = '    IQ_TIMEOUT_MS: 15000,'
const P_IQ = '    IQ_TIMEOUT_MS: 60000, // PATCH-ZAPO-IQ60: pairing code butuh >15s'
const P_DEDUP = '        // PATCH-ZAPO-RECIPS-DEDUP: recipients whitelist -> skip dedup (key boleh di-distribusi ulang ke subset)\n        const distributionData = sendOptions.recipients?.length\n            ? await this.encryptGroupDistributionParticipants(groupJid, senderKeyId, senderKeyDistributionMessage, participantUserJids)\n            : await this.distributionDedup.run(`dist:${groupJid}:${senderKeyId}`, () => this.encryptGroupDistributionParticipants(groupJid, senderKeyId, senderKeyDistributionMessage, participantUserJids));'

// CJS twin (dist/message/encode/content.js) — sintaks beda (_proto_1 + constants_1)
const REVOKE_ANCHOR_CJS =
  '        if (protocolType === _proto_1.proto.Message.ProtocolMessage.Type.REVOKE) {\n            return msg.protocolMessage.key?.fromMe === false\n                ? constants_1.WA_EDIT_ATTRS.ADMIN_REVOKE\n                : constants_1.WA_EDIT_ATTRS.SENDER_REVOKE;\n        }'

const REVOKE_PATCH_CJS =
  '        if (protocolType === _proto_1.proto.Message.ProtocolMessage.Type.REVOKE) {\n            // PATCH-ZAPO-REVOKE: baileys-parity, tanpa attr edit biar server ga validasi kepemilikan\n            return null;\n        }'

function patchFile(filePath, replacements) {
  if (!existsSync(filePath)) return

  try {
    let content = readFileSync(filePath, 'utf-8')
    const applied = []

    // REPAIR: patch `retry-diag` (sudah dicabut) dulu nyuntik `logError(...)`
    // ke file zapo yang TIDAK mengimpor logError → tiap incoming retry request
    // meledak "logError is not defined" dan resend-nya gagal. Buang sisanya.
    if (content.includes("logError('[spr-diag] retry-in'")) {
      content = content.replace(/^[ \t]*logError\('\[spr-diag\] retry-in'[^\n]*\n/gm, '')
      writeFileSync(filePath, content, 'utf-8')
      applied.push('bersihkan diag retry lama')
    }

    const isEsm = filePath.includes('/esm/')
    for (const { id, marker, anchor, patch, files, include } of replacements) {
      // Filter jenis build: files: ['esm'] hanya utk file esm, ['cjs'] hanya utk non-esm
      if (files) {
        const wantEsm = files.includes('esm')
        const wantCjs = files.includes('cjs')
        if ((isEsm && !wantEsm) || (!isEsm && !wantCjs)) continue
      }
      // Filter path: include: 'message/encode/content.js' → cuma file itu
      if (include && !filePath.includes(include)) continue
      // Idempotent: skip kalau patch sudah kepasang
      if (content.includes(marker)) {
        applied.push(`${id} (sudah ada)`)
        continue
      }

      if (!content.includes(anchor)) {
        applied.push(`${id} (anchor gak ketemu — versi zapo beda?)`)
        continue
      }

      // global: replace SEMUA kemunculan (buat typo yang nongol di banyak tempat)
      if (replacements.find((r) => r.id === id)?.global) {
        const jml = content.split(anchor).length - 1
        if (!jml) { applied.push(`${id} (anchor gak ketemu)`); continue }
        content = content.split(anchor).join(patch)
        applied.push(`${id} ✅ (${jml}x)`)
      } else {
        content = content.replace(anchor, patch)
        applied.push(`${id} ✅`)
      }
    }

    const baru = applied.filter((x) => x.includes('✅'))
    if (baru.length) writeFileSync(filePath, content, 'utf-8')
    return {
      file: filePath.split('node_modules')[1],
      baru,
      sudah: applied.filter((x) => x.includes('sudah ada')).length,
      hilang: applied.filter((x) => x.includes('anchor gak ketemu')).map((x) => x.split(' ')[0])
    }
  } catch (err) {
    return { file: filePath.split('node_modules')[1], baru: [], sudah: 0, hilang: [], error: String(err?.message ?? err) }
  }
}

export function applyZapoPatches() {
  const targetFiles = [
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'message', 'encode', 'content.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'message', 'encode', 'content.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'client', 'coordinators', 'WaMessageDispatchCoordinator.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'client', 'coordinators', 'WaMessageDispatchCoordinator.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'protocol', 'defaults.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'protocol', 'defaults.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'retry', 'replay.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'retry', 'replay.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'signal', 'group', 'SenderKeyManager.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'signal', 'group', 'SenderKeyManager.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'transport', 'node', 'builders', 'message.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'transport', 'node', 'builders', 'message.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'client', 'coordinators', 'WaRetryCoordinator.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'client', 'coordinators', 'WaRetryCoordinator.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'client', 'WaClientFactory.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'client', 'WaClientFactory.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'message', 'WaMessageClient.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'message', 'WaMessageClient.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'client', 'coordinators', 'WaAppStateMutationCoordinator.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'client', 'WaClient.js'),
    join(process.cwd(), 'node_modules', 'zapo-js', 'dist', 'esm', 'appstate', 'sync', 'WaAppStateSyncClient.js'),
    // spec/proto: SATU-SATUNYA sumber `proto` (dist/proto.js cuma re-export).
    // Ada TYPO di sana: `callLogMesssage` (3 huruf s) → CallLogMessage ga kebaca
    // dari Message wrapper, padahal field number 69 udah bener.
    join(process.cwd(), 'node_modules', 'zapo-js', 'spec', 'proto', 'index.js')
  ]

  const replacements = [
    {
      id: 'carousel-biz-node',
      include: 'message/encode/content.js',
      marker: CAROUSEL_PATCH,
      anchor: CAROUSEL_ANCHOR,
      patch: CAROUSEL_PATCH
    },
    {
      id: 'airich-stanza-text',
      include: 'message/encode/content.js',
      marker: AIRICH_PATCH,
      anchor: AIRICH_ANCHOR,
      patch: AIRICH_PATCH
    },
    // TYPO proto zapo: `callLogMesssage` (3x 's') → harusnya `callLogMessage`.
    // Efeknya: Message.decode() ga pernah ngisi callLogMessage (dianggap KOSONG
    // di .crm) & ga bisa dikirim sama sekali. Field number-nya (69) udah bener,
    // jadi cukup betulkan nama field-nya.
    {
      id: 'calllog-typo',
      include: 'spec/proto/index.js',
      marker: 'callLogMessage&&Object.hasOwnProperty',
      anchor: 'callLogMesssage',
      patch: 'callLogMessage',
      global: true
    },
    // eventInviteMessage → type="text" (bukan media). Tanpa ini server WA
    // balas nack 479 SMAX_INVALID: ".setcate 2" / reply type 11 gagal kirim.
    {
      id: 'eventinvite-stanza-text',
      include: 'message/encode/content.js',
      marker: EVENTINVITE_MARKER,
      anchor: EVENTINVITE_ANCHOR,
      patch: EVENTINVITE_PATCH
    },
    // REVOKE: JANGAN dipatch lagi (permintaan user) — revoke bawaan zapo
    // dibiarin UTUH: fromMe:false → ADMIN_REVOKE (edit="8"), else SENDER_REVOKE
    // (edit="7"). Fungsi delete custom TIDAK lewat jalur revoke: dmsg pakai
    // ProtocolMessage.Type.DELETE (tipe tambahan kita, lihat clientExtender.js),
    // jadi struktur zapo-js ga disentuh.
    {
      id: 'suppress-edit-esm',
      include: 'transport/node/builders/message.js',
      marker: 'PATCH-ZAPO-SUPPRESS-EDIT',
      files: ['esm'],
      anchor: SUPPRESS_EDIT_ANCHOR,
      patch: SUPPRESS_EDIT_PATCH
    },
    {
      id: 'suppress-edit-cjs',
      include: 'transport/node/builders/message.js',
      marker: 'PATCH-ZAPO-SUPPRESS-EDIT',
      files: ['cjs'],
      anchor: SUPPRESS_EDIT_ANCHOR,
      patch: SUPPRESS_EDIT_PATCH
    },
    {
      id: 'recips-filter-senderkey',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      marker: 'PATCH-ZAPO-RECIPS-SEND',
      anchor: H_SK,
      patch: P_SK
    },
    {
      id: 'recips-filter-direct',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      marker: 'PATCH-ZAPO-RECIPS-DIRECT',
      anchor: H_DIR,
      patch: P_DIR
    },
    {
      id: 'recips-dedup-bypass',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      marker: 'PATCH-ZAPO-RECIPS-DEDUP',
      anchor: A_DEDUP,
      patch: P_DEDUP
    },
    {
      id: 'iq-timeout-60s',
      include: 'protocol/defaults.js',
      marker: 'PATCH-ZAPO-IQ60',
      anchor: A_IQ,
      patch: P_IQ
    },
    {
      id: 'sbpr-per-user-plaintext',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['esm'],
      marker: 'PATCH-ZAPO-SBPR-SKDM-LOOP',
      anchor: "        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);\n        for (let index = 0; index < resolvedFanoutTargets.length; index += 1) {\n            const target = resolvedFanoutTargets[index];\n            participantEncryptRequests[index] = {\n                address: target.address,\n                plaintext\n            };\n        }",
      patch: "        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);\n        // PATCH-ZAPO-SBPR: izinkan plaintext BEDA per penerima (batch private relay).\n        // envelope.plaintextByUser = Map/object: userJid -> bytes (sudah dipad).\n        // Self-contained: normalisasi user-key INLINE (tanpa import) biar aman di\n        // ESM (named import) & CJS (namespaced jid_1.x) \u2014 gak bergantung cara zapo import.\n        const _sbprByUser = envelope.plaintextByUser\n            ? (envelope.plaintextByUser instanceof Map\n                ? envelope.plaintextByUser\n                : new Map(Object.entries(envelope.plaintextByUser)))\n            : null;\n        const _sbprUserKey = (jid) => {\n            const s = String(jid || '');\n            const at = s.indexOf('@');\n            if (at <= 0) return s;\n            const colon = s.indexOf(':');\n            return colon >= 0 && colon < at ? s.slice(0, colon) + s.slice(at) : s;\n        };\n        for (let index = 0; index < resolvedFanoutTargets.length; index += 1) {\n            const target = resolvedFanoutTargets[index];\n            let _sbprPlaintext = effectivePlaintext;\n            if (_sbprByUser) {\n                const _userKey = _sbprUserKey(target.jid);\n                _sbprPlaintext = _sbprByUser.get(_userKey)\n                    ?? _sbprByUser.get(target.jid)\n                    ?? effectivePlaintext;\n                // PATCH-ZAPO-SBPR-SKDM-LOOP: per-user plaintext beda dari effectivePlaintext\n                // (tanpa SKDM) → wrap SKDM sendiri biar penerima bisa decrypt.\n                if (_sbprSkdmMsg && _sbprPlaintext !== effectivePlaintext) {\n                    const _pm = proto.Message.decode(unpadPkcs7(_sbprPlaintext));\n                    _pm.senderKeyDistributionMessage = _sbprSkdmMsg;\n                    _sbprPlaintext = await writeRandomPadMax16(proto.Message.encode(_pm).finish());\n                }\n            }\n            participantEncryptRequests[index] = {\n                address: target.address,\n                plaintext: _sbprPlaintext\n            };\n        }"
    },
    {
      id: 'sbpr-envelope-plaintextByUser',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      marker: "PATCH-ZAPO-SBPR-ENVELOPE",
      anchor: "            customNodes: customNodes.length > 0 ? customNodes : undefined,\n            sendOptions\n        };",
      patch: "            customNodes: customNodes.length > 0 ? customNodes : undefined,\n            sendOptions,\n            // PATCH-ZAPO-SBPR-ENVELOPE: teruskan plaintext per-penerima ke envelope\n            plaintextByUser: sendOptions?.plaintextByUser\n        };"
    },
    {
      id: 'sbpr-route-direct',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      marker: "PATCH-ZAPO-SBPR-ROUTE",
      anchor: "        const publishResult = isGroup\n            ? this.shouldUseGroupDirectPath(messageWithIcdc)\n                ? await this.publishGroupDirectMessage(recipientJid, envelope)\n                : await this.publishGroupSenderKeyMessage(recipientJid, envelope)\n            : await this.publishDirectSignalMessageWithFanout(directRecipientJid, envelope, peerRecipientPn);",
      patch: "        const publishResult = isGroup\n            // PATCH-ZAPO-SBPR-ROUTE: paksa jalur direct (per-device <enc>) kalau ada plaintextByUser\n            ? (this.shouldUseGroupDirectPath(messageWithIcdc) || envelope.plaintextByUser)\n                ? await this.publishGroupDirectMessage(recipientJid, envelope)\n                : await this.publishGroupSenderKeyMessage(recipientJid, envelope)\n            : await this.publishDirectSignalMessageWithFanout(directRecipientJid, envelope, peerRecipientPn);"
    },
    // PATCH 7 — FIX ack=479: direct path (SBPR/plaintextByUser) ngirim <enc type=msg>
    // per-device TANPA sender key distribution → penerima ga bisa decrypt → server
    // balas ack=479. Fix: embed SKDM (prepareGroupEncryption) ke dalam plaintext
    // proto sebelum encrypt per-device. Receiver proses senderKeyDistributionMessage
    // dulu (incoming.js pickSenderKeyDistributionPayload) lalu decrypt message-nya.
    {
      id: 'sbpr-embed-skdm-direct',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['esm'],
      // PENTING: marker patch base TIDAK boleh jadi substring marker loop
      // (`...-SKDM-LOOP`), kalau tidak cek idempotensi `content.includes(marker)`
      // menganggapnya sudah terpasang dan patch ini DILEWATI → `effectivePlaintext`
      // & `_sbprSkdmMsg` tidak pernah dideklarasikan (ReferenceError di jalur
      // relay grup direct / plaintextByUser).
      marker: "PATCH-ZAPO-SBPR-SKDM-BASE",
      anchor: "            throw new Error('group direct send resolved no signal sessions');\n        }\n        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);",
      patch: "            throw new Error('group direct send resolved no signal sessions');\n        }\n        // PATCH-ZAPO-SBPR-SKDM-BASE: embed SKDM ke plaintext biar penerima bisa decrypt (fix ack=479)\n        let effectivePlaintext = plaintext;\n        let _sbprSkdmMsg = null;\n        if (envelope.plaintextByUser) {\n            const senderAddr = parseSignalAddressFromJid(senderJid);\n            const { distributionMessage } = await this.deps.senderKeyManager.prepareGroupEncryption(groupJid, senderAddr, effectivePlaintext);\n            _sbprSkdmMsg = {\n                groupId: groupJid,\n                axolotlSenderKeyDistributionMessage: distributionMessage.axolotlSenderKeyDistributionMessage\n            };\n            const protoMsg = proto.Message.decode(unpadPkcs7(effectivePlaintext));\n            protoMsg.senderKeyDistributionMessage = _sbprSkdmMsg;\n            effectivePlaintext = await writeRandomPadMax16(proto.Message.encode(protoMsg).finish());\n        }\n        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);"
    },
    // ---- CJS twins (namespaces: _proto_1, padding_1, jid_1) ----
    {
      id: 'sbpr-embed-skdm-direct-cjs',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['cjs'],
      marker: "PATCH-ZAPO-SBPR-SKDM-CJS",
      // anchor disamakan dengan isi file AKTUAL (tanpa baris kosong); versi lama
      // memakai `}\n\n` sehingga anchor tidak ketemu dan patch CJS dilewati.
      anchor: "            throw new Error('group direct send resolved no signal sessions');\n        }\n        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);",
      patch: "            throw new Error('group direct send resolved no signal sessions');\n        }\n\n        // PATCH-ZAPO-SBPR-SKDM-CJS: embed SKDM (fix ack=479)\n        let effectivePlaintext = plaintext;\n        let _sbprSkdmMsg = null;\n        if (envelope.plaintextByUser) {\n            const senderAddr = (0, jid_1.parseSignalAddressFromJid)(senderJid);\n            const { distributionMessage } = await this.deps.senderKeyManager.prepareGroupEncryption(groupJid, senderAddr, effectivePlaintext);\n            _sbprSkdmMsg = {\n                groupId: groupJid,\n                axolotlSenderKeyDistributionMessage: distributionMessage.axolotlSenderKeyDistributionMessage\n            };\n            const protoMsg = _proto_1.proto.Message.decode((0, padding_1.unpadPkcs7)(effectivePlaintext));\n            protoMsg.senderKeyDistributionMessage = _sbprSkdmMsg;\n            effectivePlaintext = await (0, padding_1.writeRandomPadMax16)(_proto_1.proto.Message.encode(protoMsg).finish());\n        }\n        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);"
    },
    {
      id: 'sbpr-per-user-plaintext-cjs',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['cjs'],
      marker: 'PATCH-ZAPO-SBPR-LOOP-CJS',
      anchor: "        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);\n        for (let index = 0; index < resolvedFanoutTargets.length; index += 1) {\n            const target = resolvedFanoutTargets[index];\n            participantEncryptRequests[index] = {\n                address: target.address,\n                plaintext\n            };\n        }",
      patch: "        const participantEncryptRequests = new Array(resolvedFanoutTargets.length);\n        // PATCH-ZAPO-SBPR-LOOP-CJS: per-user plaintext (batch private relay)\n        const _sbprByUser = envelope.plaintextByUser\n            ? (envelope.plaintextByUser instanceof Map\n                ? envelope.plaintextByUser\n                : new Map(Object.entries(envelope.plaintextByUser)))\n            : null;\n        const _sbprUserKey = (jid) => {\n            const s = String(jid || '');\n            const at = s.indexOf('@');\n            if (at <= 0) return s;\n            const colon = s.indexOf(':');\n            return colon >= 0 && colon < at ? s.slice(0, colon) + s.slice(at) : s;\n        };\n        for (let index = 0; index < resolvedFanoutTargets.length; index += 1) {\n            const target = resolvedFanoutTargets[index];\n            let _sbprPlaintext = effectivePlaintext;\n            if (_sbprByUser) {\n                const _userKey = _sbprUserKey(target.jid);\n                _sbprPlaintext = _sbprByUser.get(_userKey)\n                    ?? _sbprByUser.get(target.jid)\n                    ?? effectivePlaintext;\n                if (_sbprSkdmMsg && _sbprPlaintext !== effectivePlaintext) {\n                    const _pm = _proto_1.proto.Message.decode((0, padding_1.unpadPkcs7)(_sbprPlaintext));\n                    _pm.senderKeyDistributionMessage = _sbprSkdmMsg;\n                    _sbprPlaintext = await (0, padding_1.writeRandomPadMax16)(_proto_1.proto.Message.encode(_pm).finish());\n                }\n            }\n            participantEncryptRequests[index] = {\n                address: target.address,\n                plaintext: _sbprPlaintext\n            };\n        }"
    },
    {
      id: 'sbpr-reporting-effective-plaintext-esm',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['esm'],
      marker: 'PATCH-ZAPO-SBPR-REPORTING',
      anchor: "            messageBytes: unpadPkcs7(plaintext),\n            stanzaId: sendOptions.id,\n            senderUserJid: toUserJid(senderJid),\n            remoteJid: groupJid,\n            context: 'group_direct'\n        });",
      patch: "            // PATCH-ZAPO-SBPR-REPORTING\n            messageBytes: unpadPkcs7(effectivePlaintext),\n            stanzaId: sendOptions.id,\n            senderUserJid: toUserJid(senderJid),\n            remoteJid: groupJid,\n            context: 'group_direct'\n        });"
    },
    {
      id: 'sbpr-reporting-effective-plaintext-cjs',
      include: 'coordinators/WaMessageDispatchCoordinator.js',
      files: ['cjs'],
      marker: 'PATCH-ZAPO-SBPR-REPORTING-CJS',
      anchor: "            messageBytes: (0, padding_1.unpadPkcs7)(plaintext),\n            stanzaId: sendOptions.id,\n            senderUserJid: (0, jid_1.toUserJid)(senderJid),\n            remoteJid: groupJid,\n            context: 'group_direct'\n        });",
      patch: "            // PATCH-ZAPO-SBPR-REPORTING-CJS\n            messageBytes: (0, padding_1.unpadPkcs7)(effectivePlaintext),\n            stanzaId: sendOptions.id,\n            senderUserJid: (0, jid_1.toUserJid)(senderJid),\n            remoteJid: groupJid,\n            context: 'group_direct'\n        });"
    },
    {
      id: 'signal-key-timeout-60s',
      include: 'protocol/defaults.js',
      marker: 'PATCH-ZAPO-SIGNALKEY60',
      anchor: '    SIGNAL_FETCH_KEY_BUNDLES_TIMEOUT_MS: 20000,',
      patch: '    SIGNAL_FETCH_KEY_BUNDLES_TIMEOUT_MS: 60000, // PATCH-ZAPO-SIGNALKEY60: key fetch sering timeout 20s -> fanout drop'
    },
    {
      id: 'rotate-senderkey-esm',
      include: 'signal/group/SenderKeyManager.js',
      marker: 'PATCH-ZAPO-SENDERKEY-ROTATE',
      anchor: '    runWithSenderLock(groupId, sender, task) {\n        return this.senderLock.run(`senderKey:${groupId}:${signalAddressKey(sender)}`, task);',
      patch: `    // PATCH-ZAPO-SENDERKEY-ROTATE: paksa sender key BARU (keyId fresh) — decoy
    // spr dienkripsi dgn keyId baru; member lain cuma pegang keyId lama → gak bisa
    // decrypt decoy sama sekali (pairwise tetap jalan utk target).
    async rotateSenderKey(groupId, sender) {
        return this.runWithSenderLock(groupId, sender, async () => {
            const [signingKeyPair, keyId, chainKey] = await Promise.all([
                X25519.generateKeyPair(),
                randomIntAsync(1, 2147483647),
                randomBytesAsync(32)
            ]);
            const created = {
                groupId,
                sender,
                keyId,
                iteration: 0,
                chainKey,
                signingPublicKey: toSerializedPubKey(signingKeyPair.pubKey),
                signingPrivateKey: signingKeyPair.privKey,
                unusedMessageKeys: []
            };
            await this.store.upsertSenderKey(created);
            return created;
        });
    }
    runWithSenderLock(groupId, sender, task) {\n        return this.senderLock.run(\`senderKey:\${groupId}:\${signalAddressKey(sender)}\`, task);`
    },
    {
      id: 'rotate-senderkey-cjs',
      include: 'signal/group/SenderKeyManager.js',
      marker: 'PATCH-ZAPO-SENDERKEY-ROTATE',
      anchor: '    runWithSenderLock(groupId, sender, task) {\n        return this.senderLock.run(`senderKey:${groupId}:${(0, jid_1.signalAddressKey)(sender)}`, task);',
      patch: `    // PATCH-ZAPO-SENDERKEY-ROTATE: paksa sender key BARU (keyId fresh) — decoy
    // spr dienkripsi dgn keyId baru; member lain cuma pegang keyId lama → gak bisa
    // decrypt decoy sama sekali (pairwise tetap jalan utk target).
    async rotateSenderKey(groupId, sender) {
        return this.runWithSenderLock(groupId, sender, async () => {
            const [signingKeyPair, keyId, chainKey] = await Promise.all([
                _crypto_1.X25519.generateKeyPair(),
                (0, _crypto_1.randomIntAsync)(1, 2147483647),
                (0, _crypto_1.randomBytesAsync)(32)
            ]);
            const created = {
                groupId,
                sender,
                keyId,
                iteration: 0,
                chainKey,
                signingPublicKey: (0, _crypto_1.toSerializedPubKey)(signingKeyPair.pubKey),
                signingPrivateKey: signingKeyPair.privKey,
                unusedMessageKeys: []
            };
            await this.store.upsertSenderKey(created);
            return created;
        });
    }
    runWithSenderLock(groupId, sender, task) {\n        return this.senderLock.run(\`senderKey:\${groupId}:\${(0, jid_1.signalAddressKey)(sender)}\`, task);`
    },
    {
      id: 'spr-restricted-retry-esm',
      include: 'retry/replay.js',
      files: ['esm'],
      marker: 'PATCH-ZAPO-SPR-RESTRICTED',
      anchor: '    async resendOutboundMessage(outbound, requesterJid, retryCount) {\n        const payload = outbound.replayPayload instanceof Uint8Array\n            ? decodeRetryReplayPayload(outbound.replayPayload)',
      patch: `    async resendOutboundMessage(outbound, requesterJid, retryCount) {
        // PATCH-ZAPO-SPR-RESTRICTED: pesan relay privat (spr/sbpr) hanya boleh
        // di-replay ke penerima aslinya; retry request dari device lain diabaikan
        // (biar member lain gak pernah dapet SKDM/konten lewat jalur retry).
        const _sprMap = globalThis.__SPR_RESTRICTED__;
        if (_sprMap instanceof Map && outbound?.messageId && _sprMap.has(String(outbound.messageId))) {
            const _tgts = String(_sprMap.get(String(outbound.messageId)) || '').split(',')
                .map((s) => s.split('@')[0].split(':')[0]).filter(Boolean);
            const _req = String(requesterJid || '').split('@')[0].split(':')[0];
            if (_tgts.length && !_tgts.includes(_req)) {
                return 'ineligible';
            }
        }
        const payload = outbound.replayPayload instanceof Uint8Array
            ? decodeRetryReplayPayload(outbound.replayPayload)`
    },
    {
      id: 'spr-restricted-retry-cjs',
      include: 'retry/replay.js',
      files: ['cjs'],
      marker: 'PATCH-ZAPO-SPR-RESTRICTED',
      anchor: '    async resendOutboundMessage(outbound, requesterJid, retryCount) {\n        const payload = outbound.replayPayload instanceof Uint8Array\n            ? (0, codec_1.decodeRetryReplayPayload)(outbound.replayPayload)',
      patch: `    async resendOutboundMessage(outbound, requesterJid, retryCount) {
        // PATCH-ZAPO-SPR-RESTRICTED: pesan relay privat (spr/sbpr) hanya boleh
        // di-replay ke penerima aslinya; retry request dari device lain diabaikan
        // (biar member lain gak pernah dapet SKDM/konten lewat jalur retry).
        const _sprMap = globalThis.__SPR_RESTRICTED__;
        if (_sprMap instanceof Map && outbound?.messageId && _sprMap.has(String(outbound.messageId))) {
            const _tgts = String(_sprMap.get(String(outbound.messageId)) || '').split(',')
                .map((s) => s.split('@')[0].split(':')[0]).filter(Boolean);
            const _req = String(requesterJid || '').split('@')[0].split(':')[0];
            if (_tgts.length && !_tgts.includes(_req)) {
                return 'ineligible';
            }
        }
        const payload = outbound.replayPayload instanceof Uint8Array
            ? (0, codec_1.decodeRetryReplayPayload)(outbound.replayPayload)`
    },
    // PATCH-ZAPO-SPR-RETRYBYTES: retry replay utk pesan relay privat (spr/sbpr)
    // kirim plaintext ORIGINAL milik requester (dari __SPR_RETRY_BYTES__), bukan
    // decoy grup — device penerima yg session-nya stale bisa self-heal tanpa
    // liat "🔒 Private".
    {
      id: 'spr-retrybytes-esm',
      include: 'retry/replay.js',
      files: ['esm'],
      marker: 'PATCH-ZAPO-SPR-RETRYBYTES',
      anchor: '    async resendGroupPlaintextPayload(outbound, payload, requesterJid, requesterAddress, retryCount) {\n        const plaintext = (await this.refreshRetryPlaintext(payload, {',
      patch: `    async resendGroupPlaintextPayload(outbound, payload, requesterJid, requesterAddress, retryCount) {
        // PATCH-ZAPO-SPR-RETRYBYTES: requester adalah penerima asli → replay
        // konten ASLI milik dia, bukan decoy grup.
        const _sprRbAll = globalThis.__SPR_RETRY_BYTES__;
        if (_sprRbAll instanceof Map && outbound?.messageId) {
            const _rbMap = _sprRbAll.get(String(outbound.messageId));
            const _rbReq = String(requesterJid || '').split('@')[0].split(':')[0];
            if (_rbMap instanceof Map && _rbMap.has(_rbReq)) {
                payload = { ...payload, plaintext: _rbMap.get(_rbReq) };
            }
        }
        const plaintext = (await this.refreshRetryPlaintext(payload, {`
    },
    {
      id: 'spr-retrybytes-cjs',
      include: 'retry/replay.js',
      files: ['cjs'],
      marker: 'PATCH-ZAPO-SPR-RETRYBYTES',
      anchor: '    async resendGroupPlaintextPayload(outbound, payload, requesterJid, requesterAddress, retryCount) {\n        const plaintext = (await this.refreshRetryPlaintext(payload, {',
      patch: `    async resendGroupPlaintextPayload(outbound, payload, requesterJid, requesterAddress, retryCount) {
        // PATCH-ZAPO-SPR-RETRYBYTES: requester adalah penerima asli → replay
        // konten ASLI milik dia, bukan decoy grup.
        const _sprRbAll = globalThis.__SPR_RETRY_BYTES__;
        if (_sprRbAll instanceof Map && outbound?.messageId) {
            const _rbMap = _sprRbAll.get(String(outbound.messageId));
            const _rbReq = String(requesterJid || '').split('@')[0].split(':')[0];
            if (_rbMap instanceof Map && _rbMap.has(_rbReq)) {
                payload = { ...payload, plaintext: _rbMap.get(_rbReq) };
            }
        }
        const plaintext = (await this.refreshRetryPlaintext(payload, {`
    },
    {
      id: 'imgpoll-guard-esm',
      files: ['esm'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-GUARD',
      anchor: '    if (!polltype && !eventType && !viewOnce) {',
      patch: `    // PATCH-ZAPO-IMGPOLL-GUARD: poll bergambar (pollContentType=IMAGE) butuh
    // <meta contenttype="image"> di parent, dan anak opsi (pollCreationOptionImageMessage)
    // butuh <meta message_association_type="media_poll"> (associationType 7).
    const __pollimg = globalThis.__ZAPO_POLLIMG || {};
    const __assocType = msg.messageContextInfo?.messageAssociation?.associationType;
    const __assocAttr = (__assocType === 7 && __pollimg.assoc !== false) ? 'media_poll' : undefined;
    if (!polltype && !eventType && !viewOnce && !__assocAttr) {`
    },
    {
      id: 'imgpoll-attrs-esm',
      files: ['esm'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-ATTRS',
      anchor: '    if (viewOnce)\n        attrs.view_once = viewOnce;',
      patch: `    if (viewOnce)
        attrs.view_once = viewOnce;
    // PATCH-ZAPO-IMGPOLL-ATTRS: atribut tambahan buat image poll + media association
    if (__assocAttr)
        attrs.message_association_type = __assocAttr;
    const __pollMsg = msg.pollCreationMessage || msg.pollCreationMessageV2 ||
        msg.pollCreationMessageV3 || msg.pollCreationMessageV5 || msg.pollCreationMessageV6;
    if (__pollMsg && __pollMsg.pollContentType === 2 && __pollimg.contenttype !== false)
        attrs.contenttype = 'image';`
    },
    {
      id: 'imgpoll-guard-cjs',
      files: ['cjs'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-GUARD',
      anchor: '    if (!polltype && !eventType && !viewOnce) {',
      patch: `    // PATCH-ZAPO-IMGPOLL-GUARD: poll bergambar (pollContentType=IMAGE) butuh
    // <meta contenttype="image"> di parent, dan anak opsi (pollCreationOptionImageMessage)
    // butuh <meta message_association_type="media_poll"> (associationType 7).
    const __pollimg = globalThis.__ZAPO_POLLIMG || {};
    const __assocType = msg.messageContextInfo?.messageAssociation?.associationType;
    const __assocAttr = (__assocType === 7 && __pollimg.assoc !== false) ? 'media_poll' : undefined;
    if (!polltype && !eventType && !viewOnce && !__assocAttr) {`
    },
    {
      id: 'imgpoll-attrs-cjs',
      files: ['cjs'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-ATTRS',
      anchor: '    if (viewOnce)\n        attrs.view_once = viewOnce;',
      patch: `    if (viewOnce)
        attrs.view_once = viewOnce;
    // PATCH-ZAPO-IMGPOLL-ATTRS: atribut tambahan buat image poll + media association
    if (__assocAttr)
        attrs.message_association_type = __assocAttr;
    const __pollMsg = msg.pollCreationMessage || msg.pollCreationMessageV2 ||
        msg.pollCreationMessageV3 || msg.pollCreationMessageV5 || msg.pollCreationMessageV6;
    if (__pollMsg && __pollMsg.pollContentType === 2 && __pollimg.contenttype !== false)
        attrs.contenttype = 'image';`
    },
    {
      id: 'imgpoll-type-esm',
      files: ['esm'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-TYPE',
      anchor: '    return WA_STANZA_MSG_TYPES.MEDIA;\n}\nconst REVOKED_REACTION_TEXT = \'\';',
      patch: `    // PATCH-ZAPO-IMGPOLL-TYPE: anak poll bergambar (pollCreationOptionImageMessage) BUKAN
    // media biasa. Fork baileys yg jalan ngirim type="text" (mediaType '' -> text),
    // sedangkan zapo fallback ke "media" -> WA ga render.
    if (msg.pollCreationOptionImageMessage) {
        const __ov = globalThis.__ZAPO_POLLIMG?.type;
        return __ov ?? WA_STANZA_MSG_TYPES.TEXT;
    }
    return WA_STANZA_MSG_TYPES.MEDIA;
}
const REVOKED_REACTION_TEXT = '';`
    },
    {
      id: 'imgpoll-type-cjs',
      files: ['cjs'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-IMGPOLL-TYPE',
      anchor: '    return constants_1.WA_STANZA_MSG_TYPES.MEDIA;\n}\nconst REVOKED_REACTION_TEXT = \'\';',
      patch: `    // PATCH-ZAPO-IMGPOLL-TYPE: anak poll bergambar (pollCreationOptionImageMessage) BUKAN
    // media biasa. Fork baileys yg jalan ngirim type="text" (mediaType '' -> text),
    // sedangkan zapo fallback ke "media" -> WA ga render.
    if (msg.pollCreationOptionImageMessage) {
        const __ov = globalThis.__ZAPO_POLLIMG?.type;
        return __ov ?? constants_1.WA_STANZA_MSG_TYPES.TEXT;
    }
    return constants_1.WA_STANZA_MSG_TYPES.MEDIA;
}
const REVOKED_REACTION_TEXT = '';`
    },
    // PATCH-ZAPO-NCT-SNAPSHOT — app-state snapshot harus DIPROSES.
    // Default zapo: emitSnapshotMutations = (options.chatEvents?.emitSnapshotMutations === true)
    // alias FALSE. Akibatnya mutation yang datang dari SNAPSHOT dilewati,
    // termasuk NctSaltSyncAction (field 80) → nctSalt ga pernah kesimpen →
    // csToken selalu null (fallback token buat kontak yang belum punya tctoken).
    {
      id: 'nct-snapshot-esm',
      files: ['esm'],
      include: 'WaClientFactory.js',
      marker: 'PATCH-ZAPO-NCT-SNAPSHOT',
      anchor: '        emitSnapshotMutations: options.chatEvents?.emitSnapshotMutations === true,',
      patch: `        // PATCH-ZAPO-NCT-SNAPSHOT: snapshot app-state WAJIB diproses supaya
        // NctSaltSyncAction (field 80) kena handleNctSaltMutation → csToken hidup.
        emitSnapshotMutations: true,`
    },
    {
      id: 'nct-snapshot-cjs',
      files: ['cjs'],
      include: 'WaClientFactory.js',
      marker: 'PATCH-ZAPO-NCT-SNAPSHOT',
      anchor: '        emitSnapshotMutations: options.chatEvents?.emitSnapshotMutations === true,',
      patch: `        // PATCH-ZAPO-NCT-SNAPSHOT: snapshot app-state WAJIB diproses supaya
        // NctSaltSyncAction (field 80) kena handleNctSaltMutation → csToken hidup.
        emitSnapshotMutations: true,`
    },
    // PATCH-ZAPO-ACK-DIAG — laporkan NEGATIVE ACK (463/479 dll) ke bot.
    // Tanpa ini, ack error server ditelan zapo → bot ga tau pesannya ditolak.
    {
      id: 'ack-diag-esm',
      files: ['esm'],
      include: 'WaMessageClient.js',
      marker: 'PATCH-ZAPO-ACK-DIAG',
      anchor: '                if (isNegativeAckNode(ackNode)) {\n                    throw new MessagePublishNackError(`negative publish ack: ${describeAckNode(ackNode)}`, isRetryableNegativeAck(ackNode));\n                }',
      patch: `                if (isNegativeAckNode(ackNode)) {
                    // PATCH-ZAPO-ACK-DIAG: laporin nack (463/479 dll) ke bot
                    try {
                        globalThis.__LAINIWAKURA_ACK?.({
                            ackNode,
                            to: node.attrs.to,
                            type: node.attrs.type,
                            id,
                            retryable: isRetryableNegativeAck(ackNode)
                        });
                    }
                    catch { /* diagnosa ga boleh ganggu kirim */ }
                    throw new MessagePublishNackError(\`negative publish ack: \${describeAckNode(ackNode)}\`, isRetryableNegativeAck(ackNode));
                }`
    },
    {
      id: 'ack-diag-cjs',
      files: ['cjs'],
      include: 'WaMessageClient.js',
      marker: 'PATCH-ZAPO-ACK-DIAG',
      anchor: '                if ((0, ack_1.isNegativeAckNode)(ackNode)) {\n                    throw new MessagePublishNackError(`negative publish ack: ${(0, ack_1.describeAckNode)(ackNode)}`, (0, ack_1.isRetryableNegativeAck)(ackNode));\n                }',
      patch: `                if ((0, ack_1.isNegativeAckNode)(ackNode)) {
                    // PATCH-ZAPO-ACK-DIAG: laporin nack (463/479 dll) ke bot
                    try {
                        globalThis.__LAINIWAKURA_ACK?.({
                            ackNode,
                            to: node.attrs.to,
                            type: node.attrs.type,
                            id,
                            retryable: (0, ack_1.isRetryableNegativeAck)(ackNode)
                        });
                    }
                    catch { /* diagnosa ga boleh ganggu kirim */ }
                    throw new MessagePublishNackError(\`negative publish ack: \${(0, ack_1.describeAckNode)(ackNode)}\`, (0, ack_1.isRetryableNegativeAck)(ackNode));
                }`
    },
    // PATCH-ZAPO-NCT-DEBUG — buktiin apakah server kirim NCT salt.
    {
      id: 'nct-debug-mut',
      files: ['esm'],
      include: 'WaAppStateMutationCoordinator.js',
      marker: 'PATCH-ZAPO-NCT-DEBUG-MUT',
      anchor: '    handleNctSaltMutation(mutation) {\n        if (!this.nctSaltSink)\n            return;',
      patch: `    handleNctSaltMutation(mutation) {
        // PATCH-ZAPO-NCT-DEBUG-MUT: hitung mutation + key yang dibawa
        if (globalThis.__NCT_STAT) {
            const _s = globalThis.__NCT_STAT;
            _s.mutasi++;
            const _v = mutation?.value ?? {};
            for (const _k of Object.keys(_v)) {
                if (_v[_k] != null) _s.keys.set(_k, (_s.keys.get(_k) || 0) + 1);
            }
            if (_v.nctSaltSyncAction) _s.nctMutasi++;
        }
        if (!this.nctSaltSink)
            return;`
    },
    {
      id: 'nct-debug-hs',
      files: ['esm'],
      include: 'WaClient.js',
      marker: 'PATCH-ZAPO-NCT-DEBUG-HS',
      anchor: '                    onNctSalt: (salt) => this.deps.trustedContactToken.hydrateNctSaltFromHistorySync(salt),',
      patch: `                    // PATCH-ZAPO-NCT-DEBUG-HS: hitung history sync + salt
                    onNctSalt: (salt) => {
                        const _s = globalThis.__NCT_STAT;
                        if (_s) { _s.historySync++; if (salt && salt.length) _s.historySalt++; }
                        return this.deps.trustedContactToken.hydrateNctSaltFromHistorySync(salt);
                    },`
    },
    // PATCH-ZAPO-NCT-DEBUG-PAYLOAD — catat isi payload app-state per koleksi
    // (ada snapshot? berapa patch? state apa?) biar ketahuan server beneran
    // ngirim snapshot atau cuma "success" kosong.
    {
      id: 'nct-debug-payload',
      files: ['esm'],
      include: 'WaAppStateSyncClient.js',
      marker: 'PATCH-ZAPO-NCT-DEBUG-PAYLOAD',
      anchor: '            let appliedMutations = [];\n            if (payload.snapshotReference && this.mobilePrimary()) {',
      patch: `            let appliedMutations = [];
            // PATCH-ZAPO-NCT-DEBUG-PAYLOAD
            if (globalThis.__NCT_STAT) {
                const _s = globalThis.__NCT_STAT;
                if (!_s.payload) _s.payload = [];
                _s.payload.push({
                    c: payload.collection,
                    snap: !!payload.snapshotReference,
                    patches: (payload.patches || []).length,
                    state: payload.state,
                    ver: payload.version ?? null
                });
                if (_s.payload.length > 12) _s.payload.shift();
            }
            if (payload.snapshotReference && this.mobilePrimary()) {`
    },
    // PATCH-ZAPO-CHATZ-THEME — chat theme grup (protocolMessage type 34).
    // Acuan: contoh Baileys `tmp/chatz-theme-contoh.js` — stanza WAJIB
    // type="media" + enc mediatype="chat_theme". Default zapo:
    // resolveMessageTypeAttrFrom() nganggep SEMUA protocolMessage = "text"
    // (jadi nggak ada mediatype) → server balas nack 421 dan tema nggak pernah
    // kebaca. Patch ini bikin jalur `client.message.send` biasa (yang addressing,
    // phash, & retry-nya sudah terbukti jalan buat pesan lain) bisa dipakai.
    {
      id: 'chatz-theme-type-esm',
      files: ['esm'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-CHATZ-THEME-TYPE',
      anchor: '        msg.protocolMessage ||\n',
      patch: '        // PATCH-ZAPO-CHATZ-THEME-TYPE: chat theme (34) = stanza media\n        (msg.protocolMessage && msg.protocolMessage.type !== 34) ||\n'
    },
    {
      id: 'chatz-theme-type-cjs',
      files: ['cjs'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-CHATZ-THEME-TYPE',
      anchor: '        msg.protocolMessage ||\n',
      patch: '        // PATCH-ZAPO-CHATZ-THEME-TYPE: chat theme (34) = stanza media\n        (msg.protocolMessage && msg.protocolMessage.type !== 34) ||\n'
    },
    {
      id: 'chatz-theme-mediatype-esm',
      files: ['esm'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-CHATZ-THEME-MEDIA',
      anchor: 'function resolveEncMediaTypeFrom(msg) {\n    if (msg.imageMessage)\n        return WA_ENC_MEDIA_TYPES.IMAGE;\n',
      patch: "function resolveEncMediaTypeFrom(msg) {\n    // PATCH-ZAPO-CHATZ-THEME-MEDIA: chat theme wajib mediatype chat_theme\n    if (msg.protocolMessage && msg.protocolMessage.type === 34)\n        return 'chat_theme';\n    if (msg.imageMessage)\n        return WA_ENC_MEDIA_TYPES.IMAGE;\n"
    },
    {
      id: 'chatz-theme-mediatype-cjs',
      files: ['cjs'],
      include: 'message/encode/content.js',
      marker: 'PATCH-ZAPO-CHATZ-THEME-MEDIA',
      anchor: 'function resolveEncMediaTypeFrom(msg) {\n    if (msg.imageMessage)\n        return constants_1.WA_ENC_MEDIA_TYPES.IMAGE;\n',
      patch: "function resolveEncMediaTypeFrom(msg) {\n    // PATCH-ZAPO-CHATZ-THEME-MEDIA: chat theme wajib mediatype chat_theme\n    if (msg.protocolMessage && msg.protocolMessage.type === 34)\n        return 'chat_theme';\n    if (msg.imageMessage)\n        return constants_1.WA_ENC_MEDIA_TYPES.IMAGE;\n"
    },
  ]

  const totalBaru = []
  const totalHilang = []
  let totalSudah = 0
  const error = []
  for (const filePath of targetFiles) {
    const r = patchFile(filePath, replacements)
    if (!r) continue
    if (r.error) { error.push(`${r.file}: ${r.error}`); continue }
    totalSudah += r.sudah
    for (const b of r.baru) totalBaru.push(`${b.replace(' ✅', '')} (${r.file})`)
    for (const h of r.hilang) totalHilang.push(`${h} (${r.file})`)
  }

  // Log cuma kalau ada yang BARU dipasang / error. Kalau semua sudah aktif,
  // diam (dulu tiap boot nyetak daftar panjang "anchor gak ketemu").
  if (error.length) logWarn(`⚠️ [Auto-Patch] gagal: ${error.join(' | ')}`)
  if (totalBaru.length) {
    console.log(`🛠️  [Auto-Patch] zapo-js: ${totalBaru.length} patch BARU dipasang → ${totalBaru.join(' | ')}`)
  }
  if (process.env.OC_PATCH_DEBUG === '1') {
    console.log(`🛠️  [Auto-Patch] debug: sudah aktif ${totalSudah}, anchor hilang ${totalHilang.length}${totalHilang.length ? ' → ' + totalHilang.join(' | ') : ''}`)
  }
}

// Jalankan patch otomatis saat modul ini di-load
applyZapoPatches()
