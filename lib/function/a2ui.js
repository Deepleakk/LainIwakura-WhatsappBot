/**
 * a2ui.js — payload A2UI (katalog basic v0.9) untuk menu type 5.
 *
 * Bentuk `data` disalin dari payload klien resmi (bloksWidget.type 'im_a2ui'):
 * { version, createSurface: { surfaceId, catalogId, sendDataModel, components } }.
 * bloksWidget sendiri bersarang di interactiveMessage, bukan di root pesan:
 * proto Message.InteractiveMessage punya field bloksWidget (uuid, data, type).
 *
 * Komponen sengaja dibatasi ke yang dipakai payload asli (Column, Image, Text,
 * Row, Button) karena katalog memakai unevaluatedProperties:false, properti
 * asing bikin surface invalid.
 */

import { randomUUID, randomBytes } from 'node:crypto'
import { getConfig } from '../handler/session-config.js'

export const CATALOG_ID = 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json'
export const A2UI_VERSION = 'v0.9'
export const SURFACE_PREFIX = 'community-'
// Dulu 6 (karena tombol dibatasi 2 baris). Sekarang kategori dirender sebagai
// TABEL, jadi semua kategori bisa masuk — 40 sebagai batas aman ukuran surface.
export const MAKS_KATEGORI = 40
export const KATEGORI_PER_BARIS = 4

// teks kosong/null tetap jadi string bersih, Text wajib punya `text`
const rapi = (v) => String(v ?? '').trim()

/**
 * Susun objek A2UI (pure, tanpa I/O) dari data menu.
 * Image hanya muncul kalau imageUrl ada, karena A2UI mewajibkan URL publik.
 */
export function susunA2UI({
    judul,
    deskripsi,
    imageUrl,
    kategori = [],
    sistem = [],
    uuid = randomUUID(),
    maksKategori = MAKS_KATEGORI,
    perBaris = KATEGORI_PER_BARIS,
    // PIL DEKORATIF (gaya "button teks vertikal" yang dilihat user): deretan
    // tombol kosong dengan tinggi ACAK tiap render, plus 1 tombol penyangga.
    pil = { aktif: true, jumlah: 10, maksBaris: 6, langkah: 2 },
    tanpaTombolKategori = false,
    acak = Math.random
} = {}) {
    const komponen = []
    const anakRoot = []
    const push = (k) => { komponen.push(k); return k.id }

    // upload catbox bisa balik non-string saat gagal, jangan sampai jadi URL "[object Object]"
    const urlGambar = typeof imageUrl === 'string' ? imageUrl.trim() : ''
    if (urlGambar) {
        anakRoot.push(push({
            id: 'header_image',
            component: 'Image',
            url: urlGambar,
            variant: 'header',
            fit: 'cover'
        }))
    }

    anakRoot.push(push({ id: 'judul', component: 'Text', text: rapi(judul) || 'Menu', variant: 'h1' }))

    const isi = rapi(deskripsi)
    if (isi) anakRoot.push(push({ id: 'deskripsi', component: 'Text', text: isi, variant: 'body' }))

    // Tautan/link kanal DIHAPUS (permintaan owner 2026-12-14: "kepenuhan button
    // doang, apus tulisan link + buttonnya"). Parameter `tautan` sengaja
    // dibiarkan diterima tapi nggak dirender, biar pemanggil lama nggak error.

    // ── KARTU 1: informasi sistem ─────────────────────────────────────────
    // A2UI tidak punya "Table"/"DefinitionList", jadi tiap baris dibangun dari
    // Row berisi 2 Text (label | nilai), dibungkus Column di dalam Card.
    // `sistem` = array pasangan [label, nilai] (sumbernya susunBarisSistem()).
    const barisSistem = (Array.isArray(sistem) ? sistem : [])
        .filter((r) => Array.isArray(r) && r.length >= 2)
    if (barisSistem.length) {
        anakRoot.push(push({ id: 'pemisah_atas', component: 'Divider', axis: 'horizontal' }))
        const isiSistem = [
            push({ id: 'sistem_judul', component: 'Text', text: 'INFORMASI SISTEM', variant: 'h4' })
        ]
        // Satu baris = satu `Text` "Label: nilai" (bukan Row kiri|kanan seperti
        // tabel). Lebih ringkas di layar sempit dan tidak perlu lebar kolom.
        barisSistem.forEach(([label, nilai], i) => {
            const idBaris = `sistem_${i + 1}`
            push({
                id: idBaris,
                component: 'Text',
                text: `${rapi(label)}: ${rapi(nilai) || '-'}`,
                variant: 'body'
            })
            isiSistem.push(idBaris)
        })
        push({ id: 'sistem_isi', component: 'Column', children: isiSistem, justify: 'start', align: 'stretch' })
        anakRoot.push(push({ id: 'kartu_sistem', component: 'Card', child: 'sistem_isi' }))
    }

    // ── KARTU 2: KATEGORI (teks) + deret PIL kosong bergaya bug ───────────
    // Permintaan user:
    //   • kategori jadi TEKS di dalam Card (bukan tombol),
    //   • di bawahnya deret "pill" kosong yang meniru bug tombol-teks-vertikal:
    //     10 pil dengan TINGGI ACAK tiap render + 1 pil penyangga tinggi.
    // Tinggi pil dikendalikan oleh banyaknya karakter (tiap karakter turun satu
    // baris karena tombolnya sempit) memakai HANGUL FILLER U+3164 yang tampak
    // kosong, jadi tampilannya "pill kosong" tanpa teks.
    const daftar = (Array.isArray(kategori) ? kategori : []).map(rapi).filter(Boolean)
    const dipakai = daftar.slice(0, Math.max(0, maksKategori))
    const isiKartu = []

    if (dipakai.length) {
        isiKartu.push(push({ id: 'kategori_judul', component: 'Text', text: 'KATEGORI', variant: 'h4' }))
        // Dibagi 3 KOLOM (kiri, tengah, kanan) tanpa nomor urut (permintaan user:
        // "jgn pake nomor berderet vertikal tapi bagi 3 yaitu kiri tengah kanan").
        // Pembagian berurutan + rata tingginya (ceil) supaya urutan baca tetap
        // atas→bawah lalu kolom berikutnya, bukan melompat-lompat.
        const perKolom = Math.ceil(dipakai.length / 3)
        const idKolom = []
        for (let k = 0; k < 3; k++) {
            const potong = dipakai.slice(k * perKolom, (k + 1) * perKolom)
            if (!potong.length) continue
            const isiKolom = potong.map((nama, i) => {
                const idBaris = `kategori_${k + 1}_${i + 1}`
                push({ id: idBaris, component: 'Text', text: nama.toUpperCase(), variant: 'body' })
                return idBaris
            })
            const idKol = `kategori_kolom_${k + 1}`
            push({ id: idKol, component: 'Column', children: isiKolom, justify: 'start' })
            idKolom.push(idKol)
        }
        push({ id: 'kategori_kolom', component: 'Row', children: idKolom, justify: 'spaceBetween', align: 'start' })
        isiKartu.push('kategori_kolom')
    }

    // ── deret pil kosong (di dalam kartu, di bawah daftar kategori) ────────
    const pilCfg = { aktif: true, jumlah: 10, maksBaris: 6, ...(pil && typeof pil === 'object' ? pil : {}) }
    const KOSONG = '\u3164'            // HANGUL FILLER: ada lebar, tidak kelihatan
    const jumlahPil = Math.max(0, Math.min(20, Number(pilCfg.jumlah) || 0))
    const maksBaris = Math.max(2, Math.min(12, Number(pilCfg.maksBaris) || 6))
    const adaPil = pilCfg.aktif !== false && jumlahPil > 0

    if (isiKartu.length) {
        anakRoot.push(push({ id: 'pemisah_bawah', component: 'Divider', axis: 'horizontal' }))
        push({ id: 'kategori_isi', component: 'Column', children: isiKartu, justify: 'start', align: 'stretch' })
        anakRoot.push(push({ id: 'kartu_kategori', component: 'Card', child: 'kategori_isi' }))
    }

    // ── deret PIL (DI LUAR kartu, permintaan user) ────────────────────────
    // Tersebar penuh: pil paling kiri, tengah, dan kanan (justify spaceBetween).
    if (adaPil) {
        const idPil = []
        const langkahPil = Math.max(1, Math.min(Number(pil.langkah) || 2, maksBaris - 1))
        // RANDOM WALK, bukan acak bebas per pil (permintaan user: "kek loncatan nya
        // jauh bgt … cuma nambah 2 atau kurang 2"). Pil pertama ambil angka acak,
        // pil berikutnya cuma boleh geser maksimal `langkahPil` dari pil sebelumnya
        // supaya naik-turunnya nyambung dan tidak pernah melebihi penyangga.
        let baris = 1 + Math.floor(acak() * (maksBaris - 1))
        for (let i = 0; i < jumlahPil; i++) {
            if (i > 0) {
                const bawah = Math.max(1, baris - langkahPil)
                const atas = Math.min(maksBaris - 1, baris + langkahPil)
                baris = Math.min(atas, bawah + Math.floor(acak() * (atas - bawah + 1)))
            }
            const idTeks = `pil_${i + 1}_teks`
            const idButton = `pil_${i + 1}`
            push({ id: idTeks, component: 'Text', text: KOSONG.repeat(baris), variant: 'body' })
            push({
                id: idButton,
                component: 'Button',
                child: idTeks,
                variant: 'primary',
                // Button WAJIB punya action (katalog menolak tanpa action)
                action: { event: { name: 'pil_kosong', context: { pil: String(i + 1) } } }
            })
            idPil.push(idButton)
        }
        anakRoot.push(push({ id: 'baris_pil', component: 'Row', children: idPil, justify: 'spaceBetween', align: 'center' }))
    }

    // ── tombol PENYANGGA tinggi (di luar kartu) ───────────────────────────
    // Pil ke-11: teksnya kosong, tinggi = maksBaris (paling tinggi). Ditaruh
    // SETELAH kartu (di luar area kartu) supaya tidak kelihatan sebagai pil,
    // tapi tetap menahan tinggi area supaya bubble tidak "naik-turun" tiap kali
    // tinggi pil acak berubah.
    if (adaPil) {
        const idTeksJangkar = 'jangkar_teks'
        const idJangkar = 'jangkar'
        push({ id: idTeksJangkar, component: 'Text', text: KOSONG.repeat(maksBaris), variant: 'body' })
        push({
            id: idJangkar,
            component: 'Button',
            child: idTeksJangkar,
            variant: 'borderless',
            action: { event: { name: 'pil_jangkar', context: { pil: 'jangkar' } } }
        })
        anakRoot.push(push({ id: 'baris_jangkar', component: 'Row', children: [idJangkar], justify: 'start', align: 'center' }))
    }

    // `align: 'stretch'` = anak-anak root mengisi LEBAR penuh bubble A2UI.
    // Tanpa ini bubble menyusut selebar teks terpanjang (user: "a2ui nya jadi kecil").
    komponen.unshift({ id: 'root', component: 'Column', children: anakRoot, align: 'stretch' })

    return {
        version: A2UI_VERSION,
        createSurface: {
            surfaceId: SURFACE_PREFIX + uuid,
            catalogId: CATALOG_ID,
            sendDataModel: false,
            components: komponen
        }
    }
}

/**
 * Kirim A2UI sebagai bloksWidget. `contextInfo` diteruskan apa adanya supaya
 * pemanggil bisa menempel quote/mention seperti pesan menu lain.
 * messageContextInfo default meniru payload CRM: threadId kosong + secret 32 byte.
 */
/**
 * Susun `nativeFlowMessage.buttons` — meniru payload CRM yang terbukti render.
 *
 * Struktur asli: [{name:''}, single_select, single_select, cta_url].
 * - Tombol pertama kosong (slot ikon; klien tetap menggambar ikon default).
 * - `single_select` rows: `id` = teks yang DIKIRIM saat baris ditekan → kita isi
 *   command `;;cate <kategori>` sehingga tap langsung memicu command.
 * - `cta_url` menutup dengan tautan kanal.
 * Semua `display_text`/`title` memakai `\u0000` seperti payload asli (klien
 * mengganti dengan ikon), bukan teks kosong biasa.
 */
/** Link kanal dari `config.json` (`community.linkch`) — dipakai tombol cta_url. */
export function tautanKanal() {
    try {
        const kom = getConfig()?.ConfigBot?.community ?? {}
        return String(kom.linkch ?? '').trim() || process.env.MENU_CHANNEL_URL || 'https://whatsapp.com/channel'
    } catch {
        return process.env.MENU_CHANNEL_URL || 'https://whatsapp.com/channel'
    }
}

export function susunTombol(kategori = [], { maxRow = 10, linkKanal = tautanKanal(), tanpaKategori = false } = {}) {
    const daftar = tanpaKategori ? [] : (Array.isArray(kategori) ? kategori : []).slice(0, maxRow)
    const rows = daftar.map((k) => ({
        title: String(k).toUpperCase().slice(0, 24),
        id: `;;cate ${k}`
    }))
    const tombol = [{ name: '' }]
    if (rows.length) {
        tombol.push({
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
                title: '\u0000',
                sections: [{ title: 'Bot Category', highlight_label: 'KATEGORI', rows }]
            })
        })
    }
    // cta_url (tombol kanal) DIPASANG LAGI: owner mengoreksi 2026-12-14 —
    // yang diminta dibuang itu button A2UI (baris pil dekoratif), BUKAN cta_url.
    tombol.push({
        name: 'cta_url',
        buttonParamsJson: JSON.stringify({
            display_text: '\u0000',
            url: linkKanal,
            merchant_url: linkKanal
        })
    })
    return tombol
}

export async function kirimA2UI(client, jid, {
    judul,
    deskripsi,
    imageUrl,
    kategori,
    sistem,
    uuid = randomUUID(),
    tanpaTombolKategori = false,
    // PENTING: `pil` WAJIB diteruskan — dulu nggak, jadi menu yang minta
    // `pil: { aktif: false }` TETAP dikirimi pil/button A2UI (default aktif).
    pil = { aktif: true, jumlah: 10, maksBaris: 6, langkah: 2 },
    contextInfo,
    messageContextInfo
} = {}) {
    const a2ui = susunA2UI({ judul, deskripsi, imageUrl, kategori, sistem, uuid, tanpaTombolKategori, pil })
    const payload = {
        messageContextInfo: messageContextInfo ?? {
            threadId: [],
            messageSecret: randomBytes(32)
        },
        interactiveMessage: {
            /**
             * WAJIB: pesan yang TERBUKTI dirender (CRM dari klien resmi) membawa
             * `nativeFlowMessage.buttons` BERBARENGAN dengan `bloksWidget`.
             * Kalau hanya bloksWidget, klien menolak seluruh pesan
             * ("your version of WhatsApp doesn't support it") dan yang tampil
             * cuma quote orderMessage.
             *
             * Tombol pertama `{ name: '' }` ada di payload asli (slot ikon). Setelah
             * itu `single_select` berisi daftar kategori — tap barisnya MENGIRIM
             * teks id-nya sebagai pesan, jadi id kita isi command (`;;cate <kat>`),
             * sehingga tap langsung menjalankan command. Ditutup `cta_url`.
             */
            nativeFlowMessage: {
                buttons: susunTombol(kategori, { tanpaKategori: tanpaTombolKategori }),
                messageParamsJson: '{}',
                messageVersion: 1
            },
            bloksWidget: {
                uuid,
                data: JSON.stringify(a2ui),
                type: 'im_a2ui'
            },
            /**
             * TIDAK ada header/link preview di sini (user: "hapus aja linkpreview
             * nya kita a2ui only"). `interactiveMessage.header` + externalAdReply
             * sudah dicoba/dihapus: semuanya bikin bubble A2UI menyusut.
             */
            ...(contextInfo ? { contextInfo } : {})
        }
    }

    await client.message.send(jid, payload)
    return { uuid, a2ui, payload }
}
