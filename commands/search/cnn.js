import { cnnApi, daftarItem, normalisasiDetail, metaHalaman } from '../../lib/scraper/cnn-cloud.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const LIST_AKSI = ['latest', 'headline', 'popular', 'foto', 'video', 'infografis', 'kolom', 'tv', 'livety', 'fokus', 'indeks', 'rss', 'sitemap']
const URUT_AKSI = ['home', ...LIST_AKSI, 'channels', 'channel', 'search', 'tag', 'detail']

function fmtDate(d) {
    if (!d) return '-'
    try {
        return new Date(d).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
    } catch {
        return String(d)
    }
}

function parseArgs(args) {
    const raw = (args ?? []).map((a) => String(a ?? '')).join(' ').trim()
    const parts = raw.split(/\s*\|\s*/)
    let page = 1
    const sisa = [parts[0].trim()]
    for (let i = 1; i < parts.length; i++) {
        const p = parseInt(parts[i], 10)
        if (!Number.isNaN(p) && p > 0) page = p
        else if (parts[i].trim()) sisa.push(parts[i].trim())
    }
    const teks = sisa.join(' ').trim()
    const tokens = teks.split(/\s+/).filter(Boolean)
    let aksi = null
    let sisaTeks = teks
    if (tokens.length && URUT_AKSI.includes(tokens[0].toLowerCase())) {
        aksi = tokens.shift().toLowerCase()
        sisaTeks = tokens.join(' ').trim()
    }
    if (!aksi) {
        aksi = teks ? 'search' : 'home'
    }
    let q = ''
    let channel = ''
    let url = ''
    if (aksi === 'search' || aksi === 'tag') q = sisaTeks
    else if (aksi === 'channel') channel = sisaTeks
    else if (aksi === 'detail') url = sisaTeks || tokens.join(' ').trim()
    else if (sisaTeks) {
        // mis. `<prefix>cnn latest jakarta` → anggap search
        if (aksi === 'home' || LIST_AKSI.includes(aksi)) {
            aksi = 'search'
            q = sisaTeks
        }
    }
    return { aksi, q, channel, url, page }
}

function barisBerita(items) {
    return items.slice(0, 10).map((it, i) =>
        `${i + 1}. *${it.title || 'Tanpa Judul'}*\n` +
        `   📁 ${it.kategori || '-'} — 📅 ${fmtDate(it.tanggal)}\n` +
        `   📝 ${(it.ringkasan || '').slice(0, 100)}${it.ringkasan?.length > 100 ? '…' : ''}\n` +
        `   🔗 ${it.url || ''}`
    ).join('\n\n')
}

async function kirimBerita(msg, { judul, items, footnote, teksCadangan }) {
    try {
        const { RichForward } = await import('../../lib/function/richforward.js')
        const potong = items.slice(0, 10)
        const rich = new RichForward(msg.client, { title: judul })
        rich.addProduct(potong.map((it, i) => ({
            title: `${i + 1}. ${it.title || 'Tanpa Judul'}`,
            brand: it.kategori || 'CNN Indonesia',
            price: fmtDate(it.tanggal),
            sale_price: (it.ringkasan || '').slice(0, 60),
            url: it.url || '',
            ...(it.image ? { image: it.image } : {})
        })))
        rich.addText(footnote)
        await rich.send(msg.from, msg.opsiReply ? msg.opsiReply() : {})
        return true
    } catch (err) {
        if (debugAktif()) logError('cnn produk', err)
        await msg.reply(teksCadangan).catch(() => {})
        return false
    }
}

async function adaTeks(msg, teks) {
    // <prefix> harus diganti manual: jalur ini kirim conversation langsung,
    // bukan lewat msg.reply (yang ngerender <prefix> otomatis).
    const isi = String(teks ?? '').split('<prefix>').join(msg.prefix || '')
    try {
        await msg.client.message.send(msg.from, { conversation: isi }, msg.opsiReply ? msg.opsiReply() : {})
    } catch {
        await msg.reply(isi).catch(() => {})
    }
}

async function runDaftar(msg, { aksi, q, channel, page }, helper) {
    const req = { action: aksi, page }
    if (q) req.q = q
    if (channel) req.channel = channel
    const hasil = await cnnApi(req)
    if (!hasil.ok) throw new Error(`CNN: ${hasil.error}`)

    const items = daftarItem(hasil.result)
    const meta = metaHalaman(hasil.result, page, 10)
    if (!items.length) {
        await msg.react('❌').catch(() => {})
        const label = q ? ` \"${q}\"` : ''
        if (aksi === 'rss' || aksi === 'sitemap') {
            let mentah = ''
            try { mentah = typeof hasil.result === 'string' ? hasil.result : JSON.stringify(hasil.result) } catch { /* ignore */ }
            return adaTeks(msg, `📰 *CNN ${aksi.toUpperCase()}*\n\n${mentah.slice(0, 3500) || '(kosong)'}`)
        }
        return msg.reply(`${helper.kosongCari[0]}${label}`.trim())
    }

    const judulMap = {
        home: '📰 CNN Indonesia Terbaru',
        latest: '📰 CNN Terbaru',
        headline: '🗞️ CNN Headline',
        popular: '🔥 CNN Populer',
        foto: '📸 CNN Foto',
        video: '🎬 CNN Video',
        infografis: '📊 CNN Infografis',
        kolom: '✍️ CNN Kolom',
        tv: '📺 CNN TV',
        livety: '📡 CNN Live TV',
        fokus: '🎯 CNN Fokus',
        indeks: '🗂️ CNN Indeks',
        search: `🔍 CNN: ${q}`,
        tag: `🏷️ CNN Tag: ${q}`,
        channel: `📁 CNN Channel: ${channel}`,
        rss: '📡 CNN RSS',
        sitemap: '🗺️ CNN Sitemap'
    }
    const judul = judulMap[aksi] || `📰 CNN ${aksi}`
    const infoHalaman = meta.total > items.length || meta.page > 1
        ? ` · Halaman ${meta.page}/${meta.totalPages || 1}`
        : ''
    const jumlah = meta.total || items.length
    await kirimBerita(msg, {
        judul,
        items,
        footnote: `${judul}${infoHalaman} · ${jumlah} Berita`,
        teksCadangan: `${judul}${infoHalaman} · ${jumlah} Berita\n\n${barisBerita(items)}`
    })
    await msg.react('✅').catch(() => {})
}

async function runChannels(msg) {
    const hasil = await cnnApi({ action: 'channels' })
    if (!hasil.ok) throw new Error(`CNN: ${hasil.error}`)
    const arr = Array.isArray(hasil.result) ? hasil.result : (Array.isArray(hasil.result?.items) ? hasil.result.items : [])
    if (!arr.length) {
        await msg.react('❌').catch(() => {})
        return msg.reply('⚠️ Daftar channel CNN kosong.')
    }
    const teks = arr.map((c, i) =>
        `${i + 1}. *${c.name || c.slug || '-'}* (\`${c.slug || '-'}\`)` +
        (Array.isArray(c.sub) && c.sub.length ? `\n   └ ${c.sub.map((s) => s.slug).filter(Boolean).join(', ')}` : '')
    ).join('\n')
    await adaTeks(msg, `📁 *Channel CNN Indonesia*\n\n${teks}\n\n💡 Pakai: <prefix>cnn channel <slug>`)
    await msg.react('✅').catch(() => {})
}

async function runDetail(msg, url) {
    if (!/^https?:\/\//i.test(url || '')) {
        await msg.react('❓').catch(() => {})
        return msg.reply('❓ Contoh: <prefix>cnn detail https://www.cnnindonesia.com/...')
    }
    const hasil = await cnnApi({ action: 'detail', url })
    if (!hasil.ok) throw new Error(`CNN: ${hasil.error}`)
    const d = normalisasiDetail(hasil.result?.data ?? hasil.result ?? {})
    if (!d.title && !d.paragraphs.length && !d.url) {
        await msg.react('❌').catch(() => {})
        return msg.reply('⚠️ Detail berita tidak ditemukan.')
    }
    const isi = d.paragraphs.length ? d.paragraphs.join('\n\n') : (d.ringkasan || '')
    const teks = `📰 *${d.title}*\n` +
        (d.kategori ? `📁 ${d.kategori}` : '') +
        (d.tanggal ? ` · 📅 ${fmtDate(d.tanggal)}` : '') + '\n' +
        (d.author ? `✍️ ${d.author}\n` : '') +
        `\n${isi.slice(0, 3500)}` +
        (isi.length > 3500 ? '…' : '') +
        (d.url ? `\n\n🔗 ${d.url}` : '')
    let terkirim = false
    if (d.image) {
        try {
            const { fetchBin } = await import('../../lib/function/fetchbin.js')
            const buf = await fetchBin(d.image, { tries: 1, timeout: 20000 })
            if (buf?.length) {
                await msg.client.message.send(msg.from, {
                    type: 'image',
                    media: buf,
                    mimetype: 'image/jpeg',
                    caption: teks
                }, msg.opsiReply ? msg.opsiReply() : {})
                terkirim = true
            }
        } catch { /* fallback teks */ }
    }
    if (!terkirim) await adaTeks(msg, teks)
    await msg.react('✅').catch(() => {})
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const o = parseArgs(msg.args)
        if (o.aksi === 'channels') return await runChannels(msg)
        if (o.aksi === 'detail') return await runDetail(msg, o.url)
        if (o.aksi === 'channel' && !o.channel) {
            await msg.react('❓').catch(() => {})
            return msg.reply(`❓ Contoh: <prefix>cnn channel nasional\n${helper.help.join('\n')}`)
        }
        if ((o.aksi === 'search' || o.aksi === 'tag') && !o.q) {
            await msg.react('❓').catch(() => {})
            return msg.reply(helper.help.join('\n'))
        }
        return await runDaftar(msg, o, helper)
    } catch (err) {
        if (debugAktif()) logError('cnn', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'cnn', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['cnn'],
        Alias: ['cnnsearch', 'berita'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕔𝕟𝕟',
            '',
            '❓ Mencari Berita CNN Indonesia.',
            '📰 Aksi: home, latest, headline, popular, foto, video, infografis, kolom, tv, fokus, indeks',
            '🔍 search <kata>, tag <tag>, channel <slug>, channels, detail <url>',
            '📄 Tambah |2 Untuk Halaman Lain, Contoh: <prefix>cnn latest |2'
        ],
        kosongHome: ['⚠️ Tidak Ada Berita Terbaru.'],
        kosongCari: ['⚠️ Berita Tidak Ditemukan:'],
        proses: ['⏳ Sedang Mencari Berita CNN, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
