/**
 * loopagent.js — LOOP AGENT buat autoai.
 *
 * Alurnya:
 *   1. kirim prompt (Promptsystem + persona + prompt user) ke AI
 *   2. kalau balasan AI ada tag tool (`<terminal>…</terminal>`, `<fetchweb>`,
 *      `<commands>`, `<sqlite>`, `<history>`) → EKSEKUSI tool-nya
 *   3. hasil tool ditempel ke prompt (`<tool> output:\n\n…`) → tanya AI lagi
 *   4. BERHENTI kalau balasan AI ga ada tag tool → itu jawaban final
 *
 * Batas: `maksLangkah` (default 8) & `maksTag` per langkah (default 3).
 *
 * Handler tool DISUNTIK dari luar (biar module ini ringan & gampang dites):
 *   handlers = {
 *     terminal: async (isi) => ({ ok, output }),
 *     fetchweb: async (isi) => ({ ok, output }),
 *     sqlite:   async (isi) => ({ ok, output }),
 *     history:  async (isi) => ({ ok, output }),
 *     commands: async (isi) => ({ ok, output }) // output: 'command executed'
 *   }
 * `output` = isi MENTAH (tanpa prefix "<tool> output:"), karena prefix-nya
 * ditambahin `blokTool()` di prompt.js.
 */

import { susunPrompt } from './prompt.js'

export const TAGS = ['terminal', 'fetchweb', 'commands', 'sqlite', 'history']
export const MAKS_LANGKAH = 8
export const MAKS_TAG = 3

const RE_TAG = new RegExp(`<(${TAGS.join('|')})>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi')

/** ambil semua tool call dari balasan AI (urut) */
export function parseTools(teks) {
    const s = String(teks ?? '')
    const out = []
    RE_TAG.lastIndex = 0
    let m
    while ((m = RE_TAG.exec(s))) {
        out.push({ nama: m[1].toLowerCase(), isi: m[2].trim(), mentah: m[0] })
    }
    return out
}

/** ada tool call? */
export function adaTool(teks) {
    return parseTools(teks).length > 0
}

/** buang semua tag tool dari teks (buat balasan final) */
export function buangTool(teks) {
    return String(teks ?? '')
        .replace(RE_TAG, '')
        .replace(/^[ \t]+$/gm, '')      // baris yg isinya spasi doang
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

const batas = (n, min, maks, def) => {
    const v = Number(n)
    return Number.isFinite(v) ? Math.max(min, Math.min(Math.trunc(v), maks)) : def
}

function gabungCatatan(prompt, catatan) {
    const ekstra = Array.isArray(catatan) ? catatan.filter(Boolean).join('\n') : String(catatan ?? '').trim()
    return ekstra ? `${prompt}\n\n${ekstra}` : prompt
}

/**
 * Jalanin loop agent.
 * @param {{ system?: string, persona?: string, personaNama?: string,
 *           prompt: string, catatan?: string|string[],
 *           handlers?: Record<string, Function>, ai: Function,
 *           maksLangkah?: number, maksTag?: number,
 *           onTool?: Function, onLangkah?: Function }} o
 * @returns {Promise<{ ok: boolean, balasan?: string, langkah?: number,
 *                     tools?: Array, lewatBatas?: boolean, error?: string,
 *                     code?: string, ms: number }>}
 */
export async function loopAgent(o = {}) {
    const mulai = Date.now()
    const maksLangkah = batas(o.maksLangkah, 1, 20, MAKS_LANGKAH)
    const maksTag = batas(o.maksTag, 1, 5, MAKS_TAG)
    const handlers = o.handlers ?? {}
    const ai = o.ai
    if (typeof ai !== 'function') return { ok: false, code: 'ENOAI', error: 'ai() belum diset', langkah: 0, ms: 0 }
    const teksUser = String(o.prompt ?? '').trim()
    if (!teksUser) return { ok: false, code: 'EKOSONG', error: 'prompt kosong', langkah: 0, ms: 0 }

    const dasar = {
        system: o.system,
        persona: o.persona,
        personaNama: o.personaNama,
        prompt: gabungCatatan(teksUser, o.catatan),
        history: o.history
    }
    const tools = []
    // jejak command bot yang SUDAH dijalankan di turn ini — command punya efek
    // samping (kirim pesan). Kalau model mengulang tag yg sama di langkah
    // berikutnya, JANGAN dieksekusi dua kali (dulu command kepanggil 2x).
    const riwayatCommand = new Map()
    let promptSekarang = susunPrompt(dasar)
    let teksTerakhir = ''

    for (let langkah = 1; langkah <= maksLangkah; langkah++) {
        const r = await ai(promptSekarang)
        if (!r?.ok) {
            return {
                ok: false, code: r?.code ?? 'EAIGAGAL', error: r?.error ?? 'AI gagal',
                langkah, tools, ms: Date.now() - mulai
            }
        }
        teksTerakhir = String(r.teks ?? '').trim()
        const tags = parseTools(teksTerakhir)
        if (!tags.length) {
            return { ok: true, balasan: teksTerakhir, langkah, tools, ms: Date.now() - mulai }
        }
        // buang tag duplikat dalam SATU balasan (model kadang nulis 2x)
        const tagUnik = []
        const kunciTerlihat = new Set()
        for (const t of tags) {
            const k = `${t.nama}\u0000${t.isi}`
            if (kunciTerlihat.has(k)) continue
            kunciTerlihat.add(k)
            tagUnik.push(t)
        }
        for (const tag of tagUnik.slice(0, maksTag)) {
            const fn = handlers[tag.nama]
            let hasil
            if (typeof fn !== 'function') {
                hasil = { ok: false, error: 'tool belum tersedia', output: `(tool ${tag.nama} belum tersedia)` }
            } else if (tag.nama === 'commands' && riwayatCommand.has(`${tag.isi}`.trim().toLowerCase())) {
                // command yang sama sudah jalan di langkah sebelumnya → skip
                hasil = { ok: true, output: '(command ini sudah dijalankan di langkah sebelumnya — TIDAK diulang)' }
            } else {
                try {
                    hasil = await fn(tag.isi, { langkah, tools })
                    if (tag.nama === 'commands' && hasil?.ok !== false) {
                        riwayatCommand.set(`${tag.isi}`.trim().toLowerCase(), String(hasil?.output ?? ''))
                    }
                } catch (e) {
                    hasil = { ok: false, error: String(e?.message ?? e), output: `(${tag.nama} error: ${String(e?.message ?? e)})` }
                }
            }
            const output = typeof hasil === 'string' ? hasil : String(hasil?.output ?? '')
            const satu = {
                nama: tag.nama, isi: tag.isi,
                ok: hasil?.ok !== false,
                output: output || '(kosong)',
                error: hasil?.error
            }
            tools.push(satu)
            if (typeof o.onTool === 'function') {
                try { await o.onTool(satu) } catch { /* ignore */ }
            }
        }
        if (typeof o.onLangkah === 'function') {
            try { await o.onLangkah(langkah, tools) } catch { /* ignore */ }
        }
        if (langkah >= maksLangkah) {
            return { ok: true, balasan: buangTool(teksTerakhir), langkah, tools, lewatBatas: true, ms: Date.now() - mulai }
        }
        promptSekarang = susunPrompt({ ...dasar, tools: tools.map((t) => ({ nama: t.nama, output: t.output })) })
    }
    return { ok: true, balasan: buangTool(teksTerakhir), langkah: maksLangkah, tools, lewatBatas: true, ms: Date.now() - mulai }
}

export default { loopAgent, parseTools, adaTool, buangTool, TAGS, MAKS_LANGKAH, MAKS_TAG }
