/**
 * voip-gc.js — mesin "group call play" (gccallplay): antrian lagu per grup +
 * event voip (call active → auto play; outbound selesai → auto next; ended → bersih).
 * Dipasang sekali lewat pasangVoipGC(client) dari lib/socket.js.
 *
 * State disimpan di globalThis[Symbol.for('lainiwakura.gccallplay')] supaya survive
 * reload command (lazyload) — pola sama kayak game-registry.js.
 */
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { CallState } from '@zapo-js/voip'
import { logError } from './log.js'
import { cleanId, isLidJid, numberToLid } from './lid-cache.js'

const KEY = Symbol.for('lainiwakura.gccallplay')
const KEY_WIRED = Symbol.for('lainiwakura.gccallplay.wired')

/**
 * Maksimum member yang di-ring dalam SATU group call.
 * Jangan ring semua member sekaligus: offer dengan ratusan <user> sekaligus
 * memicu server mengunci akun (stream:error 400 lalu 403 failure_locked → logout).
 * Tidak ada API invite/addParticipants mid-call, jadi daftar ring ditentukan
 * di awal — cap di sini adalah satu-satunya rem.
 */
export const MAX_RING_PARTICIPANTS = 8

// ── Guard biar akun bot nggak kelihatan abuse (konsep dari `callplaygc`) ──
// Sumber: `callplaygc.js` (bot lain) memakai MAX_TRACK_SEC / MAX_TRACKED_CALLS /
// MAX_TRACKED_AGE_MS / MAX_RING + offer-per-callId. Yang relevan buat keselamatan
// akun: jangan stream lagu kebangetan panjang, jangan join-leave berulang cepat,
// dan jangan biarkan state numpuk tanpa batas.
export const BATAS_DETIK_LAGU = 30 * 60      // tolak lagu > 30 menit
export const JEDA_GABUNG_MS = 60_000         // minimal 60 dtk antar join per grup
export const MAX_STATE_TERLACAK = 16         // maksimal state grup yang disimpan
export const MAX_UMUR_STATE_MS = 6 * 60 * 60 * 1000 // 6 jam lalu dipangkas

/**
 * Normalisasi daftar participants grup (dari queryGroupMetadata) menjadi bentuk
 * yang WAJIB dipakai startCall group call: `{ jid: '<lid>@lid' }` — LID, bukan PN.
 *
 * Kenapa LID: offer group call dikirim sebagai `<call to="<callId>@call"><offer
 * group-jid=…><group_info><user jid=…>…`; server memvalidasi bahwa user/device di
 * group_info memakai domain @lid (era LID-migration). User @s.whatsapp.net (PN)
 * membuat server menolak offer (ack class="call" type="offer" error → terminate
 * setup_failed, dan/atau stream:error 400 yang me-resume socket). Device sengaja
 * dikosongkan: lib voip akan resolve via syncDeviceList, fallback primary `:0@lid`.
 *
 * @param {Array} participants dari groupMetadata: { jid/id, lid?, phoneNumber? }
 * @param {Set<string>} selfIds bare id (digit) milik bot sendiri, PN & LID
 * @param {object} [opts] { max } default MAX_RING_PARTICIPANTS
 * @returns {Array<{jid: string}>} daftar `{ jid: '<lid>@lid' }`, tanpa self, di-cap
 */
export function participantsRingDariMetadata(participants, selfIds, { max = MAX_RING_PARTICIPANTS } = {}) {
    const out = []
    const seen = new Set()
    for (const p of participants ?? []) {
        const jid = p?.jid ?? p?.id ?? ''
        if (!jid) continue
        if (selfIds?.has(cleanId(jid))) continue // jangan ring diri sendiri (PN & LID dua-duanya dicek)
        let lid = ''
        if (isLidJid(jid)) lid = cleanId(jid)                       // grup mode LID: jid sudah @lid
        else if (p?.lid && isLidJid(p.lid)) lid = cleanId(p.lid)     // grup mode PN: field lid dari metadata
        else lid = numberToLid(cleanId(p?.phoneNumber ?? jid)) ?? '' // fallback: lid-cache (PN → LID)
        if (!lid || seen.has(lid)) continue // tidak bisa di-resolve ke LID → jangan ikut (kalau dipaksa PN = 400)
        seen.add(lid)
        out.push({ jid: `${lid}@lid` })
        if (out.length >= max) break
    }
    return out
}

/**
 * Ambil participants siap-ring dari metadata grup: queryGroupMetadata lalu
 * normalisasi ke LID lewat participantsRingDariMetadata (self dikeluarkan dari
 * meJid/meLid credentials, hasil di-cap MAX_RING_PARTICIPANTS).
 */
export async function participantsRing(client, groupJid, opts = {}) {
    const gmeta = await client.group.queryGroupMetadata(groupJid)
    const creds = client.auth?.credentials ?? {}
    const selfIds = new Set([cleanId(creds.meJid ?? ''), cleanId(creds.meLid ?? '')].filter(Boolean))
    return participantsRingDariMetadata(gmeta?.participants ?? [], selfIds, opts)
}

/** state per grup: { groupJid, callId, active, playing, index, queue: [item], rings: [callId] } */
export function stateGc(groupJid) {
    if (!globalThis[KEY]) globalThis[KEY] = new Map()
    const m = globalThis[KEY]
    if (!m.has(groupJid)) {
        m.set(groupJid, {
            groupJid, callId: null, active: false, playing: false,
            index: 0, queue: [], rings: [], lastAktif: Date.now()
        })
    }
    const st = m.get(groupJid)
    st.lastAktif = Date.now()
    pangkasState()
    return st
}

/**
 * Buang state yang sudah lama / terlalu banyak — biar memori & jumlah call
 * terlacak nggak tumbuh tanpa batas (konsep `MAX_TRACKED_CALLS` /
 * `MAX_TRACKED_AGE_MS` dari referensi).
 * @returns {number} jumlah state yang dibuang
 */
export function pangkasState() {
    const m = globalThis[KEY]
    if (!m) return 0
    const kini = Date.now()
    let dibuang = 0
    for (const [jid, st] of m) {
        const umur = kini - (st.lastAktif ?? 0)
        if (!st.active && umur > MAX_UMUR_STATE_MS) { m.delete(jid); dibuang++; continue }
        if (m.size - dibuang <= MAX_STATE_TERLACAK) break
        if (!st.active) { m.delete(jid); dibuang++ }
    }
    return dibuang
}

/** Jeda join per grup: hindari join→leave→join berulang cepat (pola abuse). */
const jejakGabung = new Map() // groupJid -> timestamp join terakhir
export function bolehGabung(groupJid) {
    const ts = jejakGabung.get(String(groupJid))
    if (!ts) return true
    return Date.now() - ts >= JEDA_GABUNG_MS
}
export function catatGabung(groupJid) {
    jejakGabung.set(String(groupJid), Date.now())
}

/** cari state dari objek call voip (by callId, fallback groupJid) */
export function cariStateByCall(call) {
    const m = globalThis[KEY]
    if (!m || !call) return null
    for (const st of m.values()) if (st.callId === call.callId) return st
    if (call.groupJid && m.has(call.groupJid)) return m.get(call.groupJid)
    return null
}

/** cari metadata lagu via yt-dlp (ytsearch1 / URL langsung) */
export async function cariLagu(query) {
    const isUrl = /^(https?:\/\/)?(www\.)?(youtu\.be|youtube\.com)\//i.test(query)
    const src = isUrl ? (query.startsWith('http') ? query : `https://${query}`) : null
    const { cariLagu: cari, cariVideo } = await import('../function/ytsource.js')
    let hasil
    if (src) {
        const v = await cariVideo(src)
        hasil = { title: v.title, videoId: v.videoId, seconds: v.seconds, author: v.author || '' }
    } else {
        const daftar = await cari(query, { limit: 1 })
        if (!daftar.length) return null
        hasil = daftar[0]
    }
    const title = hasil.title
    const id = hasil.videoId
    const duration = hasil.seconds
    const channel = hasil.author || ''
    if (!id && !src) return null
    const detik = Math.max(1, Math.floor(Number(duration) || 0))
    if (detik > BATAS_DETIK_LAGU) {
        throw new Error(`lagu ${Math.round(detik / 60)} menit — batas ${BATAS_DETIK_LAGU / 60} menit biar call nggak streaming nonstop`)
    }
    return {
        query, title: title || query, id: id || '', channel,
        url: src || `https://youtu.be/${id}`,
        duration: detik,
        filePath: null
    }
}

/** download mp3 ke tmp (dipanggil saat giliran lagu tiba) */
export async function downloadLagu(item, groupJid) {
    const { unduhAudio } = await import('../function/ytsource.js')
    const dir = join(tmpdir(), `gccall-${Buffer.from(String(groupJid)).toString('hex').slice(0, 12)}-${item.id || Date.now()}`)
    await mkdir(dir, { recursive: true })
    const audio = await unduhAudio(item.url)
    if (!audio?.buffer?.length) throw new Error('buffer audio kosong')
    const tujuan = join(dir, `${item.id || Date.now()}.mp3`)
    await writeFile(tujuan, audio.buffer)
    item.filePath = tujuan
    return item.filePath
}

// bisa di-override saat test
export const deps = { cariLagu, downloadLagu }

/** putar item di index sekarang (download kalau belum). return true kalau benar ter-play */
export async function mainkan(client, st) {
    const item = st.queue[st.index]
    if (!item) { st.playing = false; return false }
    if (!st.callId || !st.active) return false
    try {
        if (!item.filePath) await deps.downloadLagu(item, st.groupJid)
        st.lastAktif = Date.now()
        await client.voip.loadAudio(st.callId, item.filePath)
        st.playing = true
        return true
    } catch (e) {
        logError('gccallplay mainkan', e)
        st.playing = false
        return false
    }
}

/** pindah index lalu play kalau call aktif */
export async function pindahIndex(client, st, delta) {
    if (!st.queue.length) return { ok: false, alasan: 'antrian kosong', item: null }
    st.index = Math.min(Math.max(st.index + delta, 0), st.queue.length - 1)
    const played = await mainkan(client, st)
    return { ok: played, item: st.queue[st.index] }
}

/** hapus antrian ke-n (1-based, seperti yang user lihat di list); return item yang dihapus */
export function hapusAntrian(st, n) {
    const i = n - 1
    if (!Number.isInteger(n) || i < 0 || i >= st.queue.length) return null
    const [removed] = st.queue.splice(i, 1)
    if (i < st.index) st.index--
    st.index = Math.min(st.index, Math.max(st.queue.length - 1, 0))
    return removed
}

export function formatList(st) {
    if (!st.queue.length) return '📭 Antrian kosong.'
    const lines = st.queue.map((it, i) => {
        const penanda = i === st.index ? (st.playing ? '▶️' : '🔜') : `${i + 1}.`
        return `${penanda} ${it.title}${it.channel ? ` — ${it.channel}` : ''}`
    })
    return `🎶 *Antrian gccallplay* (${Math.min(st.index + 1, st.queue.length)}/${st.queue.length})\n${lines.join('\n')}`
}

/** pasang event voip untuk gc — dipanggil sekali dari socket.js */
export function pasangVoipGC(client) {
    if (!client?.voip || globalThis[KEY_WIRED]) return
    globalThis[KEY_WIRED] = true

    client.on('voip_call_incoming', (call) => {
        try {
            if (call.isGroupCall && call.groupJid) {
                const st = stateGc(call.groupJid)
                if (!st.rings.includes(call.callId)) st.rings.push(call.callId)
            }
        } catch (e) { logError('voip-gc incoming', e) }
    })

    client.on('message', (ev) => {
        try {
            const jid = ev?.key?.remoteJid
            if (!jid || !String(jid).endsWith('@g.us')) return
            const m = ev?.message ?? {}
            const callId = m?.bcallMessage?.sessionId
                ?? m?.callLogMessage?.callKey?.id
                ?? m?.scheduledCallCreationMessage?.callType
                ?? ''
            if (callId && typeof callId === 'string' && callId.length >= 6) {
                const st = stateGc(jid)
                if (!st.rings.includes(callId)) st.rings.push(callId)
            }
        } catch {}
    })

    client.on('debug_transport_node_in', ({ node } = {}) => {
        try {
            if (String(node?.tag ?? '') !== 'call') return
            const callId = node?.attrs?.['call-id'] ?? ''
            if (!callId) return
            const findGroupJid = (n) => {
                if (!n || typeof n !== 'object') return ''
                const gj = n.attrs?.['group-jid'] || n.attrs?.group_jid || ''
                if (gj && String(gj).endsWith('@g.us')) return String(gj)
                if (Array.isArray(n.content)) {
                    for (const ch of n.content) {
                        const got = findGroupJid(ch)
                        if (got) return got
                    }
                }
                return ''
            }
            const gjid = findGroupJid(node)
            if (gjid) {
                const st = stateGc(gjid)
                if (!st.rings.includes(callId)) st.rings.push(callId)
            }
        } catch {}
    })

    client.on('voip_call_state', (call) => {
        try {
            const st = cariStateByCall(call)
            if (!st) return
            st.callId = call.callId
            if (call.stateData?.state === CallState.Active) {
                st.active = true
                // begitu call aktif, kalau ada lagu di index sekarang dan belum jalan → langsung play
                if (!st.playing && st.queue[st.index]) void mainkan(client, st)
            }
        } catch (e) { logError('voip-gc state', e) }
    })

    client.on('voip_call_outbound_audio_finished', (call) => {
        try {
            const st = cariStateByCall(call)
            if (!st) return
            st.playing = false
            // bersihkan file mp3 yang baru selesai diputar
            const selesai = st.queue[st.index]
            if (selesai?.filePath) { rm(selesai.filePath, { force: true }).catch(() => {}); selesai.filePath = null }
            // lanjut ke index selanjutnya kalau masih ada lagunya
            st.index++
            if (st.queue[st.index]) void mainkan(client, st)
        } catch (e) { logError('voip-gc auto-next', e) }
    })

    client.on('voip_call_ended', (call) => {
        try {
            const st = cariStateByCall(call)
            if (st && st.callId === call.callId) { st.callId = null; st.active = false; st.playing = false }
        } catch (e) { logError('voip-gc ended', e) }
    })
}
