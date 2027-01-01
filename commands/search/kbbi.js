import { search as kbbiSearch } from '../../lib/scraper/kbbi-search.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const KELAS = {
    a: 'Adjektiva', adv: 'Adverbia', n: 'Nomina', v: 'Verba', p: 'Partikel',
    pron: 'Pronomina', num: 'Numeralia', kt: 'Kata Tugas', kl: 'Klasifikasi',
    konj: 'Konjungsi', prep: 'Preposisi', interj: 'Interjeksi', ark: 'Arkais',
    cak: 'Cakapan', hor: 'Hormat', kas: 'Kasar', ki: 'Kiasan', Isl: 'Islam',
    Kim: 'Kimia', Bio: 'Biologi', Fis: 'Fisika', Mat: 'Matematika',
    Ling: 'Linguistik', Huk: 'Hukum', Ek: 'Ekonomi', Olr: 'Olahraga',
    Sen: 'Seni', Tek: 'Teknik', Dok: 'Kedokteran', Graf: 'Grafika',
    Kom: 'Komputer', Mil: 'Militer', Mus: 'Musik', Pel: 'Pelayaran',
    Per: 'Perdagangan', Pol: 'Politik', Tern: 'Ternak', Zool: 'Zoologi',
    Bot: 'Botani', Geo: 'Geografi', Fil: 'Filsafat', Sastra: 'Sastra'
}

function fmtKelas(k) {
    if (!k) return ''
    const daftar = Array.isArray(k) ? k : String(k).split(/[,;]/)
    return daftar
        .map((x) => String(x).trim())
        .filter(Boolean)
        .map((x) => KELAS[x] ?? x)
        .join(', ')
}

function formatSenses(entry) {
    if (!entry?.senses?.length) return ''

    const rapikanContoh = (c) => String(c ?? '')
        .replace(/^\s*[-–——]+\s*/, '')
        .replace(/[;\s]+$/, '')
        .trim()

    const baris = []
    entry.senses.forEach((s, i) => {
        const nomor = `${i + 1}.`
        const kelas = fmtKelas(s.kelas)
        const makna = String(s.makna ?? '').trim()

        const tampilKelas = kelas && kelas !== (entry.__kelasUtama ?? '')
        baris.push(`${nomor}${tampilKelas ? ` _${kelas}_` : ''} ${makna}`.trim())

        for (const c of s.contoh ?? []) {
            const teks = rapikanContoh(c)
            if (teks) baris.push(`   💬 "${teks}"`)
        }

        ;(s.anak ?? []).forEach((a, j) => {
            const sub = `${i + 1}.${j + 1}`
            baris.push(`   ${sub} ${String(a.makna ?? '').trim()}`.trimEnd())
            for (const c of a.contoh ?? []) {
                const teks = rapikanContoh(c)
                if (teks) baris.push(`      💬 "${teks}"`)
            }
        })
    })
    return baris.join('\n')
}

function susunEntri(entry) {
    let text = `📖 *KBBI: ${entry.word}*`
    if (entry.lafal) text += ` \n🗣️ /${entry.lafal}/`

    const kelasSemua = [...new Set((entry.senses ?? []).map((x) => fmtKelas(x.kelas)).filter(Boolean))]
    const topKelas = fmtKelas(entry.kelas) || (kelasSemua.length === 1 ? kelasSemua[0] : '')
    entry.__kelasUtama = kelasSemua.length === 1 ? kelasSemua[0] : ''
    if (topKelas) text += `\n🏷️ ${topKelas}`
    if (entry.homograf > 1) text += `, ${entry.homograf} Homograf`
    text += '\n\n' + formatSenses(entry)
    return text
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const q = (msg.args ?? []).join(' ').trim()
        if (!q) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }

        const [, { data }] = await kbbiSearch(q)
        if (!data.length) {
            await msg.react('❌').catch(() => {})
            return msg.reply(`${helper.kosong[0]} "${q}"`)
        }

        await msg.reply(susunEntri(data[0]))
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('kbbi', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'kbbi', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['kbbi'],
        Alias: ['kamus', 'definisi'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕜𝕓𝕓𝕚', '', '❓ Mencari Arti Kata Di Kamus Besar Bahasa Indonesia.'],
        kosong: ['⚠️ Kata Tidak Ditemukan Di KBBI:'],
        proses: ['⏳ Sedang Mencari Di KBBI, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}