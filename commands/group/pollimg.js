import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, buildErrorReport, debugAktif, logError } from '../../lib/handler/log.js'
import {
    siapkanOpsi, kirimPollGambar, MIN_OPSI, MAX_OPSI
} from '../../lib/handler/imagepoll.js'
import { mulaiSesi, sesiAktif, batalSesi, tungguKoleksi } from '../../lib/handler/pollimg-session.js'

try {
    const { setDefaultResultOrder } = await import('node:dns')
    setDefaultResultOrder('ipv4first')
} catch { }

const MAX_BYTES = 8 * 1024 * 1024
const TIMEOUT_MS = 20000

function validasi(buf, url, type = '') {
    if (type && !/^image\//i.test(type)) throw new Error(`bukan gambar (${type}) ${url}`)
    if (!buf?.length) throw new Error(`gambar kosong ${url}`)
    if (buf.length > MAX_BYTES) throw new Error(`gambar kegedean (${(buf.length / 1048576).toFixed(1)}MB) ${url}`)
    return buf
}

async function viaFetch(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return validasi(Buffer.from(await res.arrayBuffer()), url, res.headers.get('content-type') || '')
}

async function viaAxios(url) {
    const axios = (await import('axios')).default
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: TIMEOUT_MS,
        maxContentLength: MAX_BYTES,
        maxRedirects: 5,
        headers: { 'user-agent': 'Mozilla/5.0 (WhatsApp-Bot)' },
        validateStatus: (st) => st >= 200 && st < 300
    })
    return validasi(Buffer.from(res.data), url, String(res.headers?.['content-type'] ?? ''))
}

async function viaCurl(url) {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    const { mkdtemp, readFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const execFileAsync = promisify(execFile)
    const dir = await mkdtemp(join(tmpdir(), 'pollimg-'))
    const out = join(dir, 'img.bin')
    try {
        const { stdout } = await execFileAsync('curl', [
            '-sL', '--max-time', String(Math.ceil(TIMEOUT_MS / 1000)),
            '--max-filesize', String(MAX_BYTES),
            '-A', 'Mozilla/5.0 (WhatsApp-Bot)',
            '-w', '%{http_code}|%{content_type}',
            '-o', out, url
        ])
        const [code, type] = String(stdout || '').split('|')
        if (code && code !== '000' && !/^2\d\d$/.test(String(code))) throw new Error(`HTTP ${code}`)
        return validasi(await readFile(out), url, type || '')
    } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
}

export async function ambilGambar(url) {
    const cara = [['fetch', viaFetch], ['axios', viaAxios], ['curl', viaCurl]]
    const gagal = []
    for (const [nama, fn] of cara) {
        try {
            const buf = await fn(url)
            if (gagal.length) logError('[pollimg] download ok via', nama, '| gagal sebelumnya:', gagal.join(' ; '))
            return buf
        } catch (err) {
            const cause = err?.cause?.code || err?.cause?.message || err?.code || ''
            gagal.push(`${nama}: ${err?.message ?? err}${cause ? ` (${cause})` : ''}`)
        }
    }
    throw new Error(`download gagal — ${gagal.join(' ; ')}`)
}

export function parsePollImg(args) {
    const raw = (Array.isArray(args) ? args : []).join(' ').trim()
    const parts = raw.split('|').map((s) => s.trim()).filter(Boolean)
    const judul = parts.shift() || ''
    const opsi = []
    for (const p of parts) {
        const i = p.indexOf('=')
        if (i < 1) throw new Error(`format opsi salah: "${p}" (harus nama=url)`)
        const nama = p.slice(0, i).trim()
        const url = p.slice(i + 1).trim()
        if (!nama) throw new Error(`nama opsi kosong: "${p}"`)
        if (!/^https?:\/\//i.test(url)) throw new Error(`url opsi "${nama}" ga valid`)
        opsi.push({ nama, url })
    }
    return { judul, opsi }
}

async function run(msg, helper) {
    const S = getConfig()?.ConfigBot?.Settings ?? {}
    if (S.ImagePoll === false) return msg.reply('poll bergambar lagi mati · Settings.ImagePoll')

    const args = Array.isArray(msg.args) ? msg.args : []
    const raw = args.join(' ').trim()
    const pakaiSesi = !raw.includes('|')

    if (pakaiSesi) {
        const kata = raw.toLowerCase()
        if (kata === 'done' || kata === 'kirim' || kata === 'selesai') {
            return kirimSesi(msg)
        }
        if (kata === 'cancel' || kata === 'batal') {
            return msg.reply(batalSesi(msg.from) ? 'sesi poll dibatalkan' : 'Tidak Ada sesi poll')
        }
        if (!raw) return bantuan(msg)
        const aktif = sesiAktif(msg.from)
        mulaiSesi(msg.from, raw)
        return msg.reply(
            `📊 *Sesi poll dimulai*\njudul: *${raw}*\n` +
            (aktif ? `\n_(sesi lama diganti — ${aktif.opsi.length} foto lama dibuang)_\n` : '\n') +
            `Sekarang kirim / balas *FOTONYA* (caption foto = nama opsi).\n` +
            `minimal ${MIN_OPSI} foto, maks ${MAX_OPSI}\n` +
            `kalau udah: \`${msg.prefix}pollimg done\`\n` +
            `batal: \`${msg.prefix}pollimg cancel\``
        )
    }

    let judul, opsi
    try {
        ({ judul, opsi } = parsePollImg(args))
    } catch (err) {
        return msg.reply(balasError(msg, 'pollimg', err))
    }

    if (!judul) return bantuan(msg)
    if (opsi.length < MIN_OPSI) return msg.reply(`minimal ${MIN_OPSI} opsi, kamu kasih ${opsi.length}`)
    if (opsi.length > MAX_OPSI) return msg.reply(`maksimal ${MAX_OPSI} opsi, kamu kasih ${opsi.length}`)

    await msg.react('⏳').catch(() => {})
    try {
        const siap = []
        for (const o of opsi) {
            const buffer = await ambilGambar(o.url)
            siap.push(await siapkanOpsi(msg.client, { nama: o.nama, buffer }))
        }
        const hasil = await kirimPollGambar(msg.client, msg.from, { judul, opsi: siap })
        await msg.react('✅').catch(() => {})
        logError('[pollimg]', JSON.stringify({ jid: msg.from, judul, opsi: siap.length }))
        return msg.reply(
            `✅ *Poll bergambar terkirim*\njudul: ${judul}\nopsi: ${hasil.jumlah}\n` +
            `ℹ️ Gambar tiap opsi muncul menyusul (kalau belum kelihatan, tunggu beberapa detik).`
        )
    } catch (err) {
        await msg.react('❌').catch(() => {})
        logError('pollimg', err)
        return msg.reply(balasError(msg, 'pollimg', err))
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['pollimg'],
        Alias: ['pollfoto', 'imagepoll', 'pollimage'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 pollimg',
            '',
            '\u2753 Gunakan ;;pollimg <pertanyaan> Untuk Membuat Pilihan Bergambar'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
