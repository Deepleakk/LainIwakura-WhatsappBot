/**
 * prompt.js — perakit PROMPT buat autoai.
 *
 * Struktur prompt (sesuai template yg dipakai user, urutannya WAJIB):
 *
 *   Promptsystem:
 *
 *   <isi agent-promptsystem.md>
 *
 *   ---
 *
 *   persona:
 *
 *   <isi persona .txt>
 *
 *   ---
 *
 *   prompt:
 *
 *   <teks yg user ketik>
 *
 *   ---
 *
 *   fetchweb output:          ← blok ini CUMA muncul kalau ai pakai tools
 *
 *   <output>
 *
 * Semua bagian opsional (kalau persona kosong, blok persona dilewat).
 */

export const NAMA_AGENT = 'Agent'
export const PEMISAH = '\n\n---\n\n'
export const DEFAULT_MAX_OUTPUT = 8000

const teks = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** buang spasi/newline berlebih di ujung (tapi newline tengah dibiarin) */
export function rapikan(str) {
    return teks(str).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()
}

/** blok `Promptsystem:` */
export function blokPromptsystem(system) {
    const isi = rapikan(system)
    if (!isi) return ''
    return `Promptsystem:\n\n${isi}`
}

/** blok `persona:` — nama opsional jadi judul */
export function blokPersona(persona, nama = '') {
    const isi = rapikan(persona)
    if (!isi) return ''
    const judul = rapikan(nama)
    return `persona${judul ? ` (${judul})` : ''}:\n\n${isi}`
}

/** blok `prompt:` */
export function blokPrompt(prompt) {
    const isi = rapikan(prompt)
    if (!isi) return ''
    // label SENGAJA tegas: model harus balas blok ini, bukan history di atasnya
    return `prompt (pesan TERBARU — balas HANYA ini):\n\n${isi}`
}

/**
 * blok output tool — format yg dilihat model:
 *   `fetchweb output:\n\n<output>`
 */
export function blokTool(nama, output, maks = DEFAULT_MAX_OUTPUT) {
    const n = rapikan(nama) || 'tool'
    let isi = rapikan(output)
    if (!isi) isi = '(kosong)'
    if (isi.length > maks) {
        isi = `${isi.slice(0, maks)}\n\n[... dipotong, total ${isi.length} karakter]`
    }
    return `${n} output:\n\n${isi}`
}

/**
 * Rakit prompt lengkap.
 * @param {{ system?: string, persona?: string, personaNama?: string,
 *           prompt?: string, tools?: Array<{ nama: string, output: string }> }} o
 * @returns {string}
 */
export const LABEL_HISTORY = '(history chat — konteks sebelumnya, JANGAN dijawab ulang)'

/** blok history chat yg nempel di prompt (di bawah prompt user, sebelum tools) */
export function blokHistory(isi) {
    const teks = String(isi ?? '').trim()
    if (!teks) return ''
    return `${LABEL_HISTORY}:\n${teks}`
}

export function susunPrompt(o = {}) {
    // URUTAN PENTING: history dulu, pesan terbaru TERAKHIR. Kalau history
    // ditaruh setelah prompt, model nganggep baris history sebagai konteks
    // paling baru → kerap menjawab pertanyaan SEBELUMNYA.
    const bagian = [
        blokPromptsystem(o.system),
        blokPersona(o.persona, o.personaNama),
        blokHistory(o.history),
        blokPrompt(o.prompt)
    ].filter(Boolean)

    for (const t of o.tools ?? []) {
        const blok = blokTool(t?.nama, t?.output, t?.maks)
        if (blok) bagian.push(blok)
    }
    return bagian.join(PEMISAH)
}

/** cuma bagian feed tool (buat ditambahin di putaran loop berikutnya) */
export function susunToolFeed(tools = []) {
    return tools
        .map((t) => blokTool(t?.nama, t?.output, t?.maks))
        .filter(Boolean)
        .join(PEMISAH)
}

/**
 * Prefix percakapan buat model: `Nama: teks` (dipakai pas rebuild history).
 *
 * TEKS USER SELALU BAWA QUOTED-NYA: kalau user nge-reply pesan lain, teks
 * pesan yg di-quote ikut masuk ke baris user, format:
 *   `(quoted chat: Budi · "isi pesan yg di-quote")`
 * Quote non-teks (gambar/sticker/video) → `(quoted chat: Budi · [image])`
 * atau `(quoted chat: Budi · [image] "caption-nya")`.
 */
export const MAKS_QUOTED = 300
export function barisChat({ nama, teks: isi, quoted = null, media = null }) {
    const siapa = rapikan(nama) || 'User'
    const potongan = []
    if (quoted) {
        const dari = rapikan(quoted.nama) || 'User'
        const isiKutip = rapikan(quoted.teks).replace(/\s+/g, ' ')
        const jenis = rapikan(quoted.tipe)
        let isiTampil = ''
        if (isiKutip) {
            isiTampil = `"${isiKutip.slice(0, MAKS_QUOTED)}${isiKutip.length > MAKS_QUOTED ? '…' : ''}"`
        } else if (jenis) {
            isiTampil = `[${jenis}]`
        }
        if (isiTampil) potongan.push(`(quoted chat: ${dari} · ${isiTampil})`)
    }
    const prefix = potongan.length ? `${potongan.join(' ')}\n` : ''
    // media yg DIKIRIM user: ditempel di belakang teksnya (bukan prefix)
    let ekor = ''
    if (media && rapikan(media.mimetype)) {
        const cap = rapikan(media.caption).replace(/\s+/g, ' ').slice(0, 80)
        ekor = ` [media ${rapikan(media.mimetype)}${cap ? ` · caption: ${cap}` : ''}]`
    }
    return `${siapa}: ${prefix}${rapikan(isi)}${ekor}`
}

export default { susunPrompt, susunToolFeed, blokTool, blokPrompt, blokPersona, blokPromptsystem, blokHistory, barisChat, NAMA_AGENT, LABEL_HISTORY }
