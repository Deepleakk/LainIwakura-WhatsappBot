/**
 * history.js — INGATAN autoai per chat (group/DM).
 *
 * File: `lib/autoai/history/<namagrub>.md` (nama grub di-slug: lowercase,
 * buang selain a-z0-9). Contoh: group "Learn To Code" → `learntocode.md`.
 * DM → `dm<nomor>.md`.
 *
 * Isi: transcript markdown, tiap CONVERSATION dipisah baris persis `---`.
 * Kapasitas: `MAKS_TURN = 60` conversation terakhir (default), lewat itu
 * conversation terlama dibuang (dicatat di header `trimmed`).
 *
 * PENTING: module ini GAK pernah nyuntik "ingatan" ke prompt. AI dikasih tau
 * PATH file history-nya (cuma file chat itu) lalu baca sendiri pake tool
 * `<history>` → history grup lain ga bakal kebawa.
 *
 * Format lengkap: `agent-helper/autoai-history-format.md`
 *
 * API:
 *   slugChat(nama, jid)                    → 'learntocode'
 *   fileHistory(nama, jid)                 → '/.../history/learntocode.md'
 *   muatHistory(nama, jid)                 → { ok, header, turns }
 *   tambahTurn(nama, jid, { user, agent }) → { ok, file, turns, trimmed }
 *   bacaTeksHistory(nama, jid, { ekor })   → md mentah (buat tool `<history>`)
 *   pathRelatifHistory(nama, jid)          → 'lib/autoai/history/x.md'
 *   kosongkanHistory(nama, jid)            → hapus isi (header tetep)
 */

import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { barisChat, rapikan, MAKS_QUOTED } from './prompt.js'

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/** folder history — MUTABLE biar test pake tmpdir */
export let FOLDER_HISTORY = path.join(AKAR, 'lib', 'autoai', 'history')
export function setFolderHistory(dir) { FOLDER_HISTORY = dir }

export const MAKS_TURN = 60          // ingatan: 60 conversation terakhir
export const MAKS_BYTE = 1024 * 1024 // batas file 1 MB
export const MAKS_OUTPUT_TOOL = 4000 // output tool yg disimpen (char)
export const NAMA_AGENT = 'Agent'

const RE_HEADER = /^<!--\s*autoai\s+([^>]*?)-->$/
const RE_ROLE = /^\*\*(.+?)\*\*\s*·\s*(.+?)\s*$/
const RE_TOOL = /^>\s*tool\s+([\w-]+)\s*·\s*(.*?)\s*·\s*ok\s*(\S*)\s*·\s*(\d+)\s*ms\s*$/
const RE_TOOL_TANPA_MS = /^>\s*tool\s+([\w-]+)\s*·\s*(.*?)\s*·\s*ok\s*(\S*)\s*$/
const RE_FENCE_BUKA = /^>\s*```/
const RE_FENCE_TUTUP = /^>\s*```\s*$/

// ── slug & path ────────────────────────────────────────────────────────────
export function slugChat(nama, jid = '') {
    const slug = String(nama ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60)
    if (slug) return slug
    const digit = String(jid ?? '').replace(/\D/g, '')
    return `chat${digit.slice(-8) || '00000000'}`
}

const jidDm = (jid) => /@s\.whatsapp\.net$|@lid$/.test(String(jid ?? '')) && !String(jid).endsWith('@g.us')

/** path file history (belum tentu ada) */
export function fileHistory(nama, jid = '') {
    const dasar = slugChat(nama, jid)
    const slug = jidDm(jid) ? `dm${String(jid).replace(/\D/g, '').slice(-14) || dasar}` : dasar
    return path.join(FOLDER_HISTORY, `${slug}.md`)
}

/** slug final yg dipake (dm prefix buat chat pribadi) */
export function slugFinal(nama, jid = '') {
    return path.basename(fileHistory(nama, jid), '.md')
}

/**
 * Kalau file dgn slug sama udah dipake chat LAIN (2 grup nama mirip),
 * tambahin suffix `-<4hex>` biar ga tabrakan.
 */
function fileAman(nama, jid = '') {
    const dasar = fileHistory(nama, jid)
    if (!fs.existsSync(dasar)) return dasar
    try {
        const isi = fs.readFileSync(dasar, 'utf8')
        const h = bacaHeader(isi)
        if (!jid || !h.chat || h.chat === String(jid)) return dasar
        const suffix = crypto.createHash('sha1').update(String(jid)).digest('hex').slice(0, 4)
        const alt = dasar.replace(/\.md$/, `-${suffix}.md`)
        return alt
    } catch {
        return dasar
    }
}

// ── waktu ──────────────────────────────────────────────────────────────────
const dua = (n) => String(n).padStart(2, '0')
export function formatWaktu(at = new Date()) {
    const d = at instanceof Date ? at : new Date(at)
    const t = Number.isNaN(d.getTime()) ? new Date() : d
    return `${t.getFullYear()}-${dua(t.getMonth() + 1)}-${dua(t.getDate())} ${dua(t.getHours())}:${dua(t.getMinutes())}`
}

// ── escape biar `---` di dalam teks ga mecah blok ─────────────────────────
export const escapePemisah = (s) => String(s ?? '').replace(/^---$/gm, '\\---')
export const unescapePemisah = (s) => String(s ?? '').replace(/^\\---$/gm, '---')

// ── header ─────────────────────────────────────────────────────────────────
function bacaHeader(isi = '') {
    for (const baris of String(isi).split('\n').slice(0, 5)) {
        const m = baris.trim().match(RE_HEADER)
        if (!m) continue
        const out = {}
        for (const bagian of m[1].trim().split(/\s+/)) {
            const i = bagian.indexOf('=')
            if (i > 0) out[bagian.slice(0, i)] = decodeURIComponent(bagian.slice(i + 1))
        }
        return out
    }
    return {}
}

function tulisHeader({ chat = '', persona = '', updated = '', turns = 0, trimmed = 0 }) {
    const enc = (v) => encodeURIComponent(String(v ?? ''))
    return `<!-- autoai chat=${enc(chat)} persona=${enc(persona)} updated=${enc(updated)} turns=${turns} trimmed=${trimmed} -->`
}

// ── parse 1 turn ───────────────────────────────────────────────────────────
function parseBarisUser(baris = []) {
    const user = { nama: '', at: '', level: '', teks: '', quoted: null, media: null }
    if (!baris.length) return user
    const m = baris[0].match(RE_ROLE)
    let sisa = baris
    if (m) {
        user.nama = m[1].trim()
        const bagian = m[2].split('·').map((x) => x.trim())
        user.at = bagian[0] ?? ''
        user.level = bagian[1] ?? ''
        sisa = baris.slice(1)
    }
    let teks = sisa.join('\n').trim()
    const mq = teks.match(/^\(quoted chat:\s*(.+?)\s*·\s*([\s\S]*?)\)\s*$/m)
    if (mq) {
        const isiKutip = mq[2].trim()
        const mm = isiKutip.match(/^\[([\w]+)\]$/)
        if (mm) user.quoted = { nama: mq[1].trim(), tipe: mm[1], teks: '' }
        else {
            const teksKutip = isiKutip.replace(/^"|"$/g, '')
            user.quoted = { nama: mq[1].trim(), tipe: 'text', teks: teksKutip }
        }
        teks = teks.replace(mq[0], '').trim()
    }
    const mm = teks.match(/\[media\s+([^\s\]]+)(?:\s*·\s*caption:\s*([\s\S]*?))?\]\s*$/)
    if (mm) {
        user.media = { mimetype: mm[1], caption: (mm[2] ?? '').trim() }
        teks = teks.replace(mm[0], '').trim()
    }
    user.teks = teks
    return user
}

function parseTool(blok = []) {
    const tools = []
    let i = 0
    while (i < blok.length) {
        const baris = blok[i]
        const m = baris.match(RE_TOOL) ?? baris.match(RE_TOOL_TANPA_MS)
        if (!m) { i++; continue }
        const tool = {
            nama: m[1],
            input: m[2].trim(),
            status: m[3] || '',
            ms: m[4] ? Number(m[4]) : 0,
            output: ''
        }
        i++
        if (i < blok.length && RE_FENCE_BUKA.test(blok[i])) {
            i++
            const isi = []
            while (i < blok.length && !RE_FENCE_TUTUP.test(blok[i])) {
                isi.push(blok[i].replace(/^>\s?/, ''))
                i++
            }
            i++ // tutup fence
            tool.output = isi.join('\n').trim()
        }
        tools.push(tool)
    }
    return tools
}

function parseTurn(blok = []) {
    const idxAgent = blok.findIndex((b) => {
        const m = b.match(RE_ROLE)
        return m && m[1].trim() === NAMA_AGENT
    })
    const barisUser = idxAgent < 0 ? blok : blok.slice(0, idxAgent)
    const barisAgent = idxAgent < 0 ? [] : blok.slice(idxAgent)
    const user = parseBarisUser(barisUser)

    let agent = null
    if (idxAgent >= 0) {
        const m = barisAgent[0].match(RE_ROLE)
        const bagian = (m?.[2] ?? '').split('·').map((x) => x.trim())
        agent = {
            at: bagian[0] ?? '',
            persona: (bagian.find((x) => x.startsWith('persona:')) ?? '').slice(8).trim(),
            durasi: Number((bagian.find((x) => /^\d+(\.\d+)?s$/.test(x)) ?? '0s').replace('s', '')) || 0,
            tools: [],
            teks: ''
        }
        const sisa = barisAgent.slice(1)
        let i = 0
        while (i < sisa.length && /^>/.test(sisa[i])) i++
        agent.tools = parseTool(sisa.slice(0, i))
        agent.teks = sisa.slice(i).join('\n').trim()
    }
    return { user, agent }
}

// ── baca file ──────────────────────────────────────────────────────────────
export function muatHistory(nama, jid = '') {
    const file = fileAman(nama, jid)
    if (!fs.existsSync(file)) return { ok: true, file, ada: false, header: {}, turns: [] }
    let isi = ''
    try {
        isi = fs.readFileSync(file, 'utf8')
    } catch (e) {
        return { ok: false, file, error: `gagal baca file: ${e.message}`, turns: [] }
    }
    const header = bacaHeader(isi)
    const baris = isi.replace(/\r\n?/g, '\n').split('\n')
    // buang judul `# slug` + header comment
    let mulai = 0
    for (let i = 0; i < baris.length; i++) {
        if (baris[i].trim() === '' || /^#\s/.test(baris[i]) || RE_HEADER.test(baris[i].trim())) mulai = i + 1
        else break
    }
    const turns = []
    let buf = []
    const tutup = () => {
        const blok = buf.join('\n').trim()
        buf = []
        if (blok) turns.push(parseTurn(blok.split('\n').map(unescapePemisah)))
    }
    for (let i = mulai; i < baris.length; i++) {
        const line = baris[i]
        if (/^---$/.test(line.trim())) { tutup(); continue }
        buf.push(line)
    }
    tutup()
    return { ok: true, file, ada: true, header, turns }
}

// ── tulis (atomic) ─────────────────────────────────────────────────────────
function renderTurn({ user, agent }) {
    const out = []
    const namaUser = rapikan(user?.nama) || 'User'
    const waktuUser = user?.at || formatWaktu()
    out.push(`**${namaUser}** · ${waktuUser}${user?.level ? ` · ${user.level}` : ''}`)
    const barisPertama = []
    if (user?.quoted) {
        const kutip = rapikan(user.quoted.teks).replace(/\s+/g, ' ').slice(0, MAKS_QUOTED)
        if (kutip) barisPertama.push(`(quoted chat: ${rapikan(user.quoted.nama) || 'User'} · "${kutip}${(user.quoted.teks ?? '').length > MAKS_QUOTED ? '…' : ''}")`)
        else if (user.quoted.tipe) barisPertama.push(`(quoted chat: ${rapikan(user.quoted.nama) || 'User'} · [${user.quoted.tipe}])`)
    }
    let teksUser = escapePemisah(rapikan(user?.teks))
    if (user?.media?.mimetype) {
        const cap = rapikan(user.media.caption).replace(/\s+/g, ' ').slice(0, 80)
        teksUser += `${teksUser ? ' ' : ''}[media ${rapikan(user.media.mimetype)}${cap ? ` · caption: ${cap}` : ''}]`
    }
    if (barisPertama.length) out.push(barisPertama.join(' '))
    if (teksUser) out.push(teksUser)

    if (agent) {
        out.push('')
        const waktu = agent.at || formatWaktu()
        const info = [`**${NAMA_AGENT}** · ${waktu}`]
        if (agent.persona) info.push(`persona:${agent.persona}`)
        if (agent.durasi) info.push(`${agent.durasi}s`)
        out.push(info.join(' · '))
        for (const t of agent.tools ?? []) {
            out.push(`> tool ${t.nama} · ${rapikan(t.input) || '-'} · ok ${t.status ?? ''} · ${t.ms ?? 0} ms`)
            const isi = rapikan(t.output).slice(0, MAKS_OUTPUT_TOOL)
            if (isi) {
                out.push('> ```text')
                for (const l of isi.split('\n')) out.push(`> ${l}`)
                out.push('> ```')
            }
        }
        if (agent.teks) out.push('', escapePemisah(rapikan(agent.teks)))
    }
    return out.join('\n')
}

function renderFile({ nama, jid, persona, turns, trimmed }) {
    const isi = [
        `# ${slugChat(nama, jid)}`,
        tulisHeader({ chat: jid ?? nama ?? '', persona, updated: new Date().toISOString(), turns: turns.length, trimmed }),
        ''
    ]
    const blok = turns.map(renderTurn)
    return `${isi.join('\n')}${blok.join('\n\n---\n\n')}${blok.length ? '\n' : ''}`
}

/**
 * Tambah 1 conversation (user + balasan agent) ke history.
 * @param {string} nama  nama chat/group
 * @param {string} jid   jid chat (buat prefix dm + dedupe nama dobel)
 * @param {{ chat?: string, persona?: string, user: object,
 *           agent?: object|null, maksTurn?: number }} o
 */
export function tambahTurn(nama, jid = '', o = {}) {
    const file = fileAman(nama, jid)
    const ada = muatHistory(nama, jid)
    if (!ada.ok) return { ok: false, file, error: ada.error }
    const turns = [...ada.turns]
    const turn = { user: { ...(o.user ?? {}) }, agent: o.agent ?? null }
    // user & agent di turn yg sama ga boleh kosong dua-duanya
    if (!turn.user?.teks && !turn.user?.media && !turn.agent) {
        return { ok: false, file, error: 'turn kosong (user & agent kosong)' }
    }
    turns.push(turn)
    let trimmed = Number(ada.header.trimmed ?? 0) || 0
    const maks = Math.max(1, Number(o.maksTurn ?? MAKS_TURN) || MAKS_TURN)
    while (turns.length > maks) { turns.shift(); trimmed++ }
    const argFile = { nama, jid, persona: o.persona ?? ada.header.persona ?? '', turns, trimmed }
    if (Buffer.byteLength(renderFile(argFile)) > MAKS_BYTE && turns.length > 1) {
        while (Buffer.byteLength(renderFile(argFile)) > MAKS_BYTE && turns.length > 1) {
            turns.shift(); trimmed++
        }
    }
    const isiFinal = renderFile(argFile)
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
        fs.writeFileSync(tmp, isiFinal, 'utf8')
        fs.renameSync(tmp, file)
    } catch (e) {
        return { ok: false, file, error: `gagal tulis file: ${e.message}` }
    }
    return { ok: true, file, turns: turns.length, trimmed, bytes: Buffer.byteLength(isiFinal) }
}

/**
 * Baca isi file history APA ADANYA (md mentah) — dipake TOOL `<history>`.
 *
 * SENGAJA GAK ADA "ingatan" / konteks otomatis: history cuma dibaca kalau AI
 * sendiri minta (biar ga nyebar ke grup lain). Isi file = cuma chat ini.
 *
 * @param {string} nama nama chat/group
 * @param {string} jid  jid chat
 * @param {{ ekor?: number, maksChar?: number, mulai?: number }} [o]
 *        ekor = ambil N baris terakhir (0 = semua)
 * @returns {{ ok: boolean, file?: string, relatif?: string, teks?: string,
 *             baris?: number, ada?: boolean, error?: string }}
 */
export function bacaTeksHistory(nama, jid = '', o = {}) {
    const file = fileAman(nama, jid)
    if (!fs.existsSync(file)) {
        return { ok: true, ada: false, file, relatif: path.relative(AKAR, file), teks: '', baris: 0 }
    }
    let raw = ''
    try {
        raw = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
    } catch (e) {
        return { ok: false, file, error: `gagal baca file: ${e.message}` }
    }
    const semua = raw.split('\n')
    const maksChar = Math.max(200, Math.min(Number(o.maksChar ?? 20000) || 20000, 60000))
    let baris = semua
    const ekor = Number(o.ekor ?? 0) || 0
    if (ekor > 0) baris = semua.slice(-Math.min(ekor, semua.length))
    else if (Number(o.mulai) > 0) baris = semua.slice(Math.max(0, Number(o.mulai) - 1))
    let teks = baris.join('\n')
    if (teks.length > maksChar) teks = `[...dipotong, ${teks.length} char]\n${teks.slice(-maksChar)}`
    return {
        ok: true, ada: true, file, relatif: path.relative(AKAR, file),
        teks, baris: baris.length, totalBaris: semua.length
    }
}

/** path history RELATIF (buat dikasih tau ke AI di prompt) */
export function pathRelatifHistory(nama, jid = '') {
    return path.relative(AKAR, fileAman(nama, jid))
}

/** hapus isi history (file tetep, header baru) */
export function kosongkanHistory(nama, jid = '') {
    const file = fileAman(nama, jid)
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, renderFile({ chat: nama, persona: '', turns: [], trimmed: 0 }), 'utf8')
        return { ok: true, file }
    } catch (e) {
        return { ok: false, file, error: e.message }
    }
}

/**
 * History INLINE buat prompt: baris chat ringkas (`Nama: teks` / `Agent: teks`)
 * dari turn terakhir — biar AI ga perlu baca file dulu buat tau obrolan
 * sebelumnya (file .md tetep arsip lengkap).
 * @returns {string}
 */
export function teksHistoryChat(nama, jid = '', { maksTurn = 20, maksChar = 4000 } = {}) {
    const h = muatHistory(nama, jid)
    if (!h.ok) return ''
    const turns = (h.turns ?? []).slice(-Math.max(1, Number(maksTurn) || 20))
    const baris = []
    for (const t of turns) {
        const siapa = String(t?.user?.nama ?? 'User').trim() || 'User'
        const teksUser = String(t?.user?.teks ?? '').trim()
        if (teksUser) baris.push(`${siapa}: ${teksUser}`)
        const mentah = t?.agent
        const jawab = String(typeof mentah === 'string' ? mentah : (mentah?.teks ?? '')).trim()
        if (jawab) baris.push(`Agent: ${jawab}`)
    }
    let out = baris.join('\n')
    const batas = Math.max(200, Number(maksChar) || 4000)
    if (out.length > batas) out = `…${out.slice(-batas)}`
    return out
}

export default {
    slugChat, slugFinal, fileHistory, muatHistory, tambahTurn, bacaTeksHistory, teksHistoryChat,
    pathRelatifHistory, kosongkanHistory, formatWaktu, setFolderHistory, MAKS_TURN, MAKS_BYTE
}
