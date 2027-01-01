/**
 * listener.js — "LISTENER" autoai: nyambungin pesan masuk → agent → balasan.
 *
 * Ini yang bikin autoai BENERAN NYAUT. Dipanggil dari
 * lib/handler/message-handler.js tiap pesan grup (non-command, bukan
 * blacklist), fire-and-forget — ga nge-blok command lain.
 *
 * Syarat nyaut:
 *   1. grup + autoai ON (group.json AutoAI atau global ON)
 *   2. grup udah punya persona (AutoAIPersona) & file-nya ada
 *   3. ke-trigger: nama persona dipanggil / reply pesan bot / bot di-tag
 *      (TIDAK ADA mode "lanjut ngobrol otomatis" — dulu ada thread 5 menit,
 *       tapi bikin persona nyaut pesan yg ga manggil nama → DIHAPUS)
 *   4. ga kena jeda (cooldown) & ga lewat batas per menit
 *
 * PESAN DARI AKUN BOT SENDIRI (`fromMe`): tetep direspon (owner ngetik pake
 * akun bot). Yang di-skip cuma echo balasan yg baru dikirim bot sendiri —
 * dicocokin lewat outbox message-id (anti infinite loop).
 *
 * Kalau AI error → DIEM (biar ga spam error di grup), errornya cuma masuk log.
 * Balasan dikirim sebagai **AIRich** (sama kayak `.gemini`): markdown → section
 * AIRich (code block, tabel, teks). Kalau AIRich gagal → fallback chat biasa.
 *
 * API:
 *   tanganiAutoAI(msg, o?)   → { ok, alasan?, balasan?, langkah?, tools? }
 *   cekJeda(chat, now, o?)   → { ok, alasan?, sisa }
 *   catatBalasan(chat, now)
 *   catatPesanKeluar(chat, id)  → catet id pesan yg DIKIRIM bot (anti-loop)
 *   pesanKeluar(chat, id)       → true kalau itu pesan kiriman bot sendiri
 *   resetAutoAI()            → bersihin state (buat tes)
 */

import { getGroup, fetchGroupInfo } from '../handler/groupfetch.js'
import { logError, logChat } from '../handler/log.js'
import { autoaiAktif } from './setelan.js'
import { apakahDipanggil } from './trigger.js'
import { muatPersona, slugPersona } from './persona.js'
import { jalankanAgent } from './agent.js'
import { pilihGambar, unduhGambar, MAKS_GAMBAR } from './ai.js'
import { kirimAIRich } from '../../commands/ai/gemini.js'

export const DISCLAIMER_AUTOAI = 'This Message Is Created By AutoAI'

export const JEDA_MS = 8000                 // jeda minimal antar balasan per chat
export const MAKS_PER_MENIT = 20            // batas balasan per chat per menit

/** chat → pesan TERBARU yang nunggu giliran (biar ga dijawab pertanyaan lama) */
const antrean = new Map()
const timerAntrean = new Map()

/** chat → { terakhir, jendela: number[] } */
const state = new Map()
/** chat yg lagi diproses (biar ga dobel jawab) */
const sedang = new Set()

export function resetAutoAI() {
    outbox.clear()
    state.clear()
    sedang.clear()
}

function ambilState(chat) {
    let s = state.get(chat)
    if (!s) { s = { terakhir: 0, jendela: [] }; state.set(chat, s) }
    return s
}

/**
 * Masih kena jeda?
 * @returns {{ ok: boolean, alasan?: string, sisa?: number }}
 */
export const TTL_PESAN_KELUAR = 5 * 60 * 1000
/** chat → Map(id → waktu kirim) */
const outbox = new Map()

/** catet id pesan yg DIKIRIM bot (biar echo-nya ga dianggap panggilan) */
export function catatPesanKeluar(chat, id, now = Date.now()) {
    const key = String(chat ?? '')
    const idPesan = String(id ?? '').trim()
    if (!key || !idPesan) return false
    let peta = outbox.get(key)
    if (!peta) { peta = new Map(); outbox.set(key, peta) }
    peta.set(idPesan, now)
    for (const [k, t] of peta) if (now - t > TTL_PESAN_KELUAR) peta.delete(k)
    return true
}

/** ini pesan yg baru dikirim bot sendiri? */
export function pesanKeluar(chat, id, now = Date.now()) {
    const key = String(chat ?? '')
    const idPesan = String(id ?? '').trim()
    if (!key || !idPesan) return false
    const peta = outbox.get(key)
    if (!peta) return false
    const t = peta.get(idPesan)
    if (!t) return false
    if (now - t > TTL_PESAN_KELUAR) { peta.delete(idPesan); return false }
    return true
}

export function cekJeda(chat, now = Date.now(), { jeda = JEDA_MS, maksPerMenit = MAKS_PER_MENIT } = {}) {
    const s = ambilState(chat)
    const sisa = s.terakhir + jeda - now
    if (s.terakhir && sisa > 0) return { ok: false, alasan: 'jeda', sisa }
    s.jendela = s.jendela.filter((t) => now - t < 60000)
    if (s.jendela.length >= maksPerMenit) return { ok: false, alasan: 'limit-menit', sisa: 60000 - (now - s.jendela[0]) }
    return { ok: true }
}

/** catat bot baru jawab: set cooldown + jendela per-menit */
export function catatBalasan(chat, now = Date.now()) {
    const s = ambilState(chat)
    s.terakhir = now
    s.jendela = s.jendela.filter((t) => now - t < 60000)
    s.jendela.push(now)
    return s
}

/** nandain mulai diproses (buat cooldown & guard dobel) */
function tandaiMulai(chat, now) {
    const s = ambilState(chat)
    s.terakhir = now
    s.jendela = s.jendela.filter((t) => now - t < 60000)
    s.jendela.push(now)
}

/** reset jeda buat 1 chat (dipakai saat memproses pesan yg diantre) */
export function lupakanJeda(chat) {
    const s = state.get(chat)
    if (s) s.terakhir = 0
}

/** simpan pesan terbaru buat diproses setelah yang sekarang selesai */
function simpanAntrean(chat, msg, o) {
    antrean.set(chat, { msg, o, waktu: Date.now() })
}

/** proses pesan terbaru yang nyangkut di antrean */
async function prosesAntrean(chat) {
    const it = antrean.get(chat)
    if (!it) return
    antrean.delete(chat)
    if (Date.now() - it.waktu > 30000) return           // basi → buang
    if ((it.o?._rantai ?? 0) >= 2) return                // batasi rantai
    lupakanJeda(chat)
    await tanganiAutoAI(it.msg, { ...(it.o ?? {}), _rantai: (it.o?._rantai ?? 0) + 1 }).catch(() => {})
}

/**
 * Handler utama: cek syarat, jalanin agent, kirim balasan.
 * @param {object} msg — objek pesan dari parseMessage()
 * @param {{ ai?: Function, handlers?: object, group?: object,
 *           now?: number, jeda?: number, maksPerMenit?: number }} [o]
 */
export async function tanganiAutoAI(msg, o = {}) {
    const now = Number(o.now ?? Date.now())
    if (!msg) return { ok: false, alasan: 'tanpa-msg' }
    if (!msg.isGroup) return { ok: false, alasan: 'bukan-grup' }
    // Pesan dari akun bot sendiri: owner ngetik pake akun bot (fromMe) HARUS
    // direspon. Yang di-skip cuma echo balasan yg baru dikirim bot (id-nya
    // dicatet di outbox) — biar ga infinite loop.
    if (msg.fromMe && pesanKeluar(msg.from, msg?.key?.id, now)) {
        return { ok: false, alasan: 'balasan-bot' }
    }
    if (msg.isCmd) return { ok: false, alasan: 'command' }
    if (msg._blacklisted) return { ok: false, alasan: 'blacklist' }

    const chat = msg.from
    let group = o.group
    if (!group) {
        group = getGroup(chat)
        if (!group) {
            try { group = await fetchGroupInfo(msg.client, chat) } catch { group = null }
        }
    }
    if (!group) return { ok: false, alasan: 'tanpa-grup' }
    if (!autoaiAktif(group)) return { ok: false, alasan: 'off' }

    // 1 grup = 1 persona AKTIF (dipilih via .autoai setpersona). File persona
    // boleh banyak; tiap grup setting-nya sendiri jadi ga bakal nabrak.
    const personaNama = slugPersona(group.AutoAIPersona)
    if (!personaNama) return { ok: false, alasan: 'tanpa-persona' }
    const persona = muatPersona(personaNama)
    if (!persona.ada) return { ok: false, alasan: 'persona-hilang' }

    const dipanggil = apakahDipanggil(msg, personaNama)
    if (!dipanggil.dipanggil) return { ok: false, alasan: 'tanpa-panggil' }
    if (sedang.has(chat)) {
        // lagi mikir buat pesan ini → SIMPAN yang terbaru, jangan dibuang
        simpanAntrean(chat, msg, o)
        return { ok: false, alasan: 'sedang-proses' }
    }
    const jeda = cekJeda(chat, now, { jeda: o.jeda ?? JEDA_MS, maksPerMenit: o.maksPerMenit ?? MAKS_PER_MENIT })
    if (!jeda.ok) {
        // kena jeda → jangan dibuang; jadwalkan setelah jeda habis
        if (jeda.alasan === 'jeda') {
            simpanAntrean(chat, msg, o)
            if (!timerAntrean.has(chat)) {
                const t = setTimeout(() => {
                    timerAntrean.delete(chat)
                    prosesAntrean(chat).catch(() => {})
                }, Math.max(300, Number(jeda.sisa ?? 1000) + 150))
                if (t.unref) t.unref()
                timerAntrean.set(chat, t)
            }
        }
        return { ok: false, alasan: jeda.alasan, sisa: jeda.sisa }
    }

    sedang.add(chat)
    tandaiMulai(chat, now)
    // indikator "lagi ngetik" selama mikir (kayak .gemini pas AutoType)
    const poke = () => msg.client?.presence?.sendChatstate?.(chat, { state: 'composing' }).catch(() => {})
    poke()
    const typer = setInterval(poke, 4000)
    try {
        // gambar: dari pesan yg di-reply atau pesan itu sendiri (vision)
        let gambar = null
        const target = pilihGambar(msg.quoted) || pilihGambar(msg)
        if (target) {
            const unduh = await unduhGambar(target, MAKS_GAMBAR)
            if (unduh.ok) gambar = unduh.buffer
        }

        const hasil = await jalankanAgent({
            msg,
            teks: msg.text ?? msg.body ?? '',   // parseMessage: teks di .body
            nama: String(group.Subject ?? '').trim() || chat,
            jid: chat,
            personaNama,
            gambar,
            ai: o.ai,
            handlers: o.handlers
        })

        if (!hasil.ok) {
            logError('AutoAI', new Error(`${hasil.code ?? 'ERROR'}: ${hasil.error ?? '-'}`))
            return { ok: false, alasan: 'ai-gagal', error: hasil.error, code: hasil.code }
        }
        if (!hasil.balasan) return { ok: false, alasan: 'balasan-kosong' }

        // kirim sebagai AIRich (sama kayak ai/gemini.js) — fallback chat biasa
        let terkirim = false
        try {
            const kiriman = await kirimAIRich(msg.client, msg.from, hasil.balasan, {
                quoted: msg.key,
                title: DISCLAIMER_AUTOAI
            })
            catatPesanKeluar(chat, kiriman?.id ?? kiriman?.key?.id, Date.now())
            terkirim = true
        } catch (e) {
            logError('AutoAI kirim AIRich', e instanceof Error ? e : new Error(String(e)))
        }
        if (!terkirim) {
            try {
                const kiriman = await msg.reply(hasil.balasan)
                catatPesanKeluar(chat, kiriman?.id ?? kiriman?.key?.id, Date.now())
            } catch (e) {
                logError('AutoAI kirim balasan', e instanceof Error ? e : new Error(String(e)))
                return { ok: false, alasan: 'gagal-kirim', balasan: hasil.balasan }
            }
        }
        catatBalasan(chat, Date.now())
        // catat balasan autoai di log chat (biar kelihatan di console/log)
        try {
            const kred = msg.client?.auth?.credentials ?? {}
            logChat({
                chatType: 'AutoAI',
                name: `${personaNama} (AI)`,
                number: String(kred.meJid ?? '').replace(/\D/g, ''),
                lid: String(kred.meLid ?? ''),
                groupName: String(group.Subject ?? ''),
                messageType: 'AutoAI Reply',
                body: `${hasil.balasan}${hasil.tools?.length
                    ? `\n\n(tools: ${hasil.tools.map((t) => `${t.nama}${t.ok ? '' : ' ✗'}`).join(', ')})`
                    : ''}`
            })
        } catch { /* log ga boleh ganggu */ }
        return {
            ok: true,
            alasan: dipanggil.alasan,
            balasan: hasil.balasan,
            langkah: hasil.langkah,
            tools: hasil.tools
        }
    } catch (e) {
        logError('AutoAI listener', e instanceof Error ? e : new Error(String(e)))
        return { ok: false, alasan: 'error', error: String(e?.message ?? e) }
    } finally {
        clearInterval(typer)
        msg.client?.presence?.sendChatstate?.(chat, { state: 'paused' }).catch(() => {})
        sedang.delete(chat)
        // ada pesan lebih baru yang masuk selama mikir? jawab YANG ITU, bukan yang lama
        if (antrean.has(chat) && (o?._rantai ?? 0) < 2) {
            setImmediate(() => { prosesAntrean(chat).catch(() => {}) })
        }
    }
}

export default { tanganiAutoAI, cekJeda, catatBalasan, catatPesanKeluar, pesanKeluar, resetAutoAI, DISCLAIMER_AUTOAI, JEDA_MS, MAKS_PER_MENIT }
