/**
 * menu-native.js — isi menu design case 4: jalur ENVELOPE forwarded dengan header
 * video + satu sheet HTML native berisi carousel kategori.
 *
 * Kenapa begini:
 *  • Header foto lewat `RichForward.addImage()` (jalur crypto jarvis-media) —
 *    satu-satunya primitive video di messagebuilder.js. Ga ada opsi `autoplay`
 *    eksplisit; pemutaran diserahkan ke renderer rich response klien.
 *  • Katalog kategori = `RichForward.addSheet()` (FOAIDNixelButtonSheets
 *    + GenAIaeacdsnwHtmlPrimitive) → muncul sebagai entry "See details" INLINE
 *    di bubble yang sama, bukan tile yang membuka layar penuh. HTML-nya disusun
 *    di sini: carousel scroll-snap kartu kategori, tiap kartu bisa diketuk buat
 *    buka panel daftar command. Struktur CSS/JS-nya niru
 *    commands/info/bachar.js (wrapper min-height, hero, card radius, transisi)
 *    dengan palet terang (bg #f5f6f7, kartu putih) biar enak dibaca.
 *  • Foto kartu WAJIB data-URI: webview WA ga bisa load URL http. Buffer
 *    dikecilin dulu di pool sharp (lib/media/sharp-pool.js) lalu base64, dan
 *    totalnya dibatasi supaya HTML tetap di bawah 200 KB.
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { jalankanSharp } from '../media/sharp-pool.js'
import { logWarn } from '../handler/log.js'
import { PEMAIN } from './richforward.js'
import { daftarShuffle, pathAset } from './asset.js'

/** Batas keras ukuran HTML (byte UTF-8) yang boleh masuk satu pesan. */
export const BATAS_HTML = 200 * 1024

/** Porsi byte base64 buat gambar; sisanya CPU buat CSS/JS/data command. */
const BUDGET_FOTO = 168_000

const SHUFFLE = () => {
    const list = daftarShuffle()
    return list.length ? list : [pathAset('shuffle1')]
}

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/** Escape teks buat konteks HTML (atribut & isi elemen). */
export function escapeHtml(nilai) {
    return String(nilai ?? '').replace(/[&<>"']/g, (c) => ESCAPE[c])
}

/**
 * JSON yang aman ditanam di dalam <script>. Tanpa ini nama kategori/command
 * yang mengandung `</script>` bisa motong dokumen.
 */
function jsonAman(nilai) {
    return JSON.stringify(nilai).replace(
        /[<>&\u2028\u2029]/g,
        (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
    )
}

/**
 * Normalisasi daftar kategori jadi bentuk seragam.
 * `kategori` boleh array string, array objek ({nama,jumlah,commands}), atau
 * map { nama: jumlah }. Daftar command diambil dari `commands[nama]`.
 */
function normalisasiKategori(kategori, commands = {}, fotoBase64 = []) {
    const isi = Array.isArray(kategori)
        ? kategori
        : Object.entries(kategori ?? {}).map(([nama, nilai]) =>
            (typeof nilai === 'number' ? { nama, jumlah: nilai } : { nama, ...(nilai ?? {}) }))

    return isi
        .map((k, i) => {
            const nama = typeof k === 'string' ? k : String(k?.nama ?? k?.name ?? '')
            const dariObjek = (typeof k === 'object' && Array.isArray(k?.commands)) ? k.commands : null
            const daftar = (dariObjek ?? commands?.[nama] ?? []).map(String)
            return {
                nama,
                jumlah: Number.isFinite(Number(k?.jumlah)) ? Number(k.jumlah) : daftar.length,
                commands: daftar,
                foto: (typeof k === 'object' && typeof k?.foto === 'string') ? k.foto : (fotoBase64?.[i] ?? '')
            }
        })
        .filter((k) => k.nama)
}

/**
 * Susun HTML sheet kategori. Fungsi PURE (tanpa I/O) biar gampang dites.
 *
 * @param {object} opts
 * @param {string} [opts.botName]
 * @param {string} [opts.uname]
 * @param {number} [opts.total]            total command semua kategori
 * @param {string} [opts.prefix]           prefix command (default ';;')
 * @param {Array}  [opts.kategori]         daftar kategori (string/objek/map)
 * @param {string[]} [opts.fotoBase64]     data-URI sejajar dengan kategori
 * @param {Record<string,string[]>} [opts.commands] nama command per kategori
 * @returns {string} dokumen HTML lengkap
 */
export function susunHtmlKategori({
    botName = 'Bot',
    uname = '',
    total = 0,
    prefix = ';;',
    kategori = [],
    fotoBase64 = [],
    commands = {}
} = {}) {
    const daftar = normalisasiKategori(kategori, commands, fotoBase64)
    const jumlahKategori = daftar.length
    const totalCommand = Number.isFinite(Number(total)) && Number(total) > 0
        ? Number(total)
        : daftar.reduce((n, k) => n + k.jumlah, 0)

    const payload = daftar.map((k) => ({
        nama: k.nama,
        jumlah: k.jumlah,
        cmd: `${prefix}cate ${k.nama}`,
        commands: k.commands.map((c) => `${prefix}${c}`)
    }))

    const kartu = daftar.map((k, i) => `
        <article class="cat-card" data-idx="${i}" role="button" tabindex="0" aria-expanded="false"
          aria-label="Kategori ${escapeHtml(k.nama)}, ${k.jumlah} command"
          onclick="toggleCat(${i})"
          onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleCat(${i})}">
          <div class="thumb">
            ${k.foto
            ? `<img src="${escapeHtml(k.foto)}" alt="${escapeHtml(k.nama)}" width="512" height="512" loading="lazy">`
            : '<span class="thumb-empty" aria-hidden="true">?</span>'}
            <span class="chev" aria-hidden="true">▾</span>
          </div>
          <div class="card-body">
            <h2 class="cat-title">${escapeHtml(k.nama.toUpperCase())}</h2>
            <p class="cat-desc"><code>${escapeHtml(`${prefix}cate ${k.nama}`)}</code> · ${k.jumlah} command</p>
          </div>
        </article>`).join('')

    return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(botName)} · Bot Category</title>
  <style>
    :root {
      --bg: #f5f6f7;
      --panel: #ffffff;
      --card: #ffffff;
      --line: #d9dde1;
      --ink: #111b21;
      --soft: #54656f;
      --muted: #667781;
      --accent: #008069;
      --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    body { overflow-x: hidden; }
    .wrap {
      width: 100%;
      /* min-height besar supaya sheet "See details" kebuka tinggi (pola bachar) */
      min-height: max(100vh, 2200px);
      padding-bottom: 26px;
      animation: fadeIn .3s ease-out;
    }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: none; }
    }
    .hero .sub b { color: var(--soft); font-weight: 700; }
    .sec-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 10px 18px 8px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: .6px;
      text-transform: uppercase;
      color: var(--soft);
    }
    .sec-head .swipe { color: var(--muted); font-weight: 600; letter-spacing: .2px; text-transform: none; }
    .carousel {
      display: flex;
      gap: 12px;
      padding: 2px 18px 16px;
      overflow-x: auto;
      scroll-snap-type: x mandatory;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    .carousel::-webkit-scrollbar { display: none; }
    .cat-card {
      position: relative;
      flex: 0 0 72%;
      min-width: 210px;
      scroll-snap-align: center;
      /* Kartu dibuat jelas terpisah dari latar: putih + bayangan halus +
         garis tipis. Dulu hanya border tipis di atas latar gelap sehingga
         terlihat "tidak ada card". */
      background: var(--card);
      border: .5px solid var(--line);
      border-radius: 16px;
      box-shadow: 0 2px 10px rgba(11, 20, 26, .10), 0 1px 3px rgba(11, 20, 26, .08);
      overflow: hidden;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    .cat-card:hover { transform: translateY(-2px); border-color: #c9ced3; }
    .cat-card.is-active { border-color: var(--accent); box-shadow: 0 0 0 1.5px rgba(0, 168, 132, .22); }
    .cat-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .thumb { position: relative; aspect-ratio: 1 / 1; overflow: hidden; background: #ffffff; }
    .thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .thumb::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(11,20,26,0) 52%, rgba(11,20,26,.88) 100%);
      pointer-events: none;
    }
    .thumb-empty {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100%;
      color: var(--line);
      font-size: 34px;
      font-weight: 800;
    }
    .chev {
      position: absolute;
      right: 10px;
      bottom: 10px;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      background: rgba(11, 20, 26, .72);
      border: .5px solid rgba(255, 255, 255, .30);
      color: var(--accent);
      font-size: 13px;
      transition: transform .2s ease;
    }
    .cat-card.is-active .chev { transform: rotate(180deg); }
    .card-body { padding: 12px 14px 14px; }
    .cat-title { font-size: 15px; font-weight: 800; letter-spacing: .3px; }
    .cat-desc { margin-top: 5px; font-size: 11px; color: var(--muted); }
    .cat-desc code { font-family: var(--mono); font-size: 11px; color: var(--soft); }
    .panel {
      margin: 0 18px;
      background: var(--panel);
      border: .5px solid var(--line);
      border-radius: 16px;
      overflow: hidden;
      max-height: 0;
      opacity: 0;
      transition: max-height .3s ease, opacity .2s ease, margin-bottom .2s ease;
    }
    .panel.is-open { max-height: 2400px; opacity: 1; margin-bottom: 14px; }
    .panel-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      padding: 14px 14px 12px;
      border-bottom: .5px solid var(--line);
    }
    .panel-name { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .4px; }
    .panel-meta { margin-top: 4px; font-size: 11px; color: var(--accent); font-family: var(--mono); }
    .panel-close {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--muted);
      font-family: inherit;
      font-size: 15px;
      line-height: 1;
      width: 44px;
      height: 44px;
      margin: -10px -8px 0 0;
      cursor: pointer;
      border-radius: 10px;
      transition: background .15s ease, color .15s ease;
    }
    .panel-close:hover { background: rgba(134, 150, 160, .14); color: var(--ink); }
    .panel-list { display: flex; flex-direction: column; padding: 6px 8px 10px; }
    .cmd-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 8px;
      border-bottom: .5px solid var(--line);
      font-size: 12px;
      min-height: 40px;
    }
    .cmd-row:last-child { border-bottom: 0; }
    .cmd-row code { font-family: var(--mono); font-size: 12px; color: var(--ink); }
    .empty { padding: 16px 10px; font-size: 12px; color: var(--muted); }
    .panel-foot {
      margin: 0;
      padding: 10px 14px 12px;
      border-top: .5px solid var(--line);
      font-size: 11px;
      line-height: 1.55;
      color: var(--muted);
    }
    .panel-foot code { font-family: var(--mono); color: var(--soft); }
    @media (prefers-reduced-motion: reduce) {
      .wrap { animation: none; }
      .cat-card, .chev, .panel, .panel-close { transition: none; }
    }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="sec-head"><span>Kategori</span><span class="swipe">geser →</span></div>

    <section class="carousel" aria-label="Carousel kategori">
      ${kartu || '<p class="empty">Belum ada kategori.</p>'}
    </section>

    <section class="panel" id="panel" aria-live="polite">
      <div class="panel-head">
        <div>
          <div class="panel-name" id="panel-name"></div>
          <div class="panel-meta" id="panel-meta"></div>
        </div>
        <button class="panel-close" type="button" onclick="tutupPanel()" aria-label="Tutup daftar command">✕</button>
      </div>
      <div class="panel-list" id="panel-list"></div>
      <p class="panel-foot">Salin command-nya dari daftar di atas. Buka kategori langsung dengan
        <code>${escapeHtml(`${prefix}cate <kategori>`)}</code>.</p>
    </section>

  </main>

  <script>
    const DATA = ${jsonAman(payload)};
    const panel = document.getElementById('panel');
    let aktif = -1;

    function tutupPanel() {
      aktif = -1;
      panel.classList.remove('is-open');
      const kartu = document.querySelectorAll('.cat-card');
      for (let i = 0; i < kartu.length; i++) {
        kartu[i].classList.remove('is-active');
        kartu[i].setAttribute('aria-expanded', 'false');
      }
    }

    function bukaPanel(i) {
      const data = DATA[i];
      if (!data) return;
      aktif = i;
      const kartu = document.querySelectorAll('.cat-card');
      for (let j = 0; j < kartu.length; j++) {
        const on = j === i;
        kartu[j].classList.toggle('is-active', on);
        kartu[j].setAttribute('aria-expanded', on ? 'true' : 'false');
      }
      document.getElementById('panel-name').textContent = data.nama.toUpperCase();
      document.getElementById('panel-meta').textContent = data.cmd + ' · ' + data.jumlah + ' command';
      const list = document.getElementById('panel-list');
      list.textContent = '';
      if (!data.commands.length) {
        const kosong = document.createElement('div');
        kosong.className = 'empty';
        kosong.textContent = 'Belum ada command di kategori ini.';
        list.appendChild(kosong);
      }
      for (let k = 0; k < data.commands.length; k++) {
        const row = document.createElement('div');
        row.className = 'cmd-row';
        const code = document.createElement('code');
        code.textContent = data.commands[k];
        row.appendChild(code);
        list.appendChild(row);
      }
      panel.classList.add('is-open');
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function toggleCat(i) {
      if (aktif === i) tutupPanel();
      else bukaPanel(i);
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') tutupPanel();
    });
  </script>
</body>
</html>`
}

/**
 * Siapkan foto carousel jadi data-URI JPEG base64.
 * Buffer asli dibaca dari `assets/image/Shuffle` (diputar 1..5), dikecilin di
 * pool sharp, lalu quality-nya diturunkan bertahap sampai total base64 muat
 * `budgetBytes` — supaya dokumen HTML tetap < 200 KB.
 *
 * @param {number} jumlah jumlah kartu (1 gambar per kartu)
 * @param {{files?: Array<string|Buffer>, width?: number, height?: number,
 *          quality?: number, budgetBytes?: number}} [opts]
 * @returns {Promise<string[]>} data-URI sejajar dengan kartu
 */
export async function siapkanFotoKategori(jumlah = 5, {
    files = SHUFFLE(),
    width = 512,
    height = 512,
    quality = 70,
    budgetBytes = BUDGET_FOTO
} = {}) {
    const n = Math.max(1, Number(jumlah) || files.length)
    const sumber = []
    for (let i = 0; i < n; i++) {
        const f = files[i % files.length]
        sumber.push(Buffer.isBuffer(f) ? f : await readFile(f))
    }

    const kualitas = [quality, 65, 60, 55, 50, 45, 40, 35, 30, 25]
    const ukuran = [width, 448, 384, 320, 256]
    let hasilTerakhir = []

    for (const w of ukuran) {
        const h = Math.max(1, Math.round(height * (w / width)))
        for (const q of kualitas) {
            // estimasi dari gambar pertama dulu biar ga encode semua berkali-kali
            const contoh = await jalankanSharp('sharp.thumbCover', {
                buffer: sumber[0], width: w, height: h, quality: q
            })
            const perkiraan = (contoh.toString('base64').length + 23) * n
            if (perkiraan > budgetBytes) continue

            const hasil = [`data:image/jpeg;base64,${contoh.toString('base64')}`]
            let total = hasil[0].length
            for (let i = 1; i < n; i++) {
                const jpeg = await jalankanSharp('sharp.thumbCover', {
                    buffer: sumber[i], width: w, height: h, quality: q
                })
                const uri = `data:image/jpeg;base64,${jpeg.toString('base64')}`
                total += uri.length
                hasil.push(uri)
            }
            hasilTerakhir = hasil
            if (total <= budgetBytes) return hasil
        }
    }
    return hasilTerakhir
}

/**
 * Host foto header ke URL PUBLIK PLAIN (catbox). Kartu GenAIImaginePrimitive
 * mengambil media langsung dari URL ini; URL CDN WA (mmg.whatsapp.net, hasil
 * upload ber-crypto) TIDAK bisa dipakai. Dulu dipakai `kirimMenuNative` (dihapus) —
 * tanpa ini foto tidak muncul sama sekali di klien.
 */
async function unggahFotoPublik(buffer) {
    const sf = await import('@itsliaaa/starforge')
    if (typeof sf.catbox !== 'function') throw new Error('catbox() tidak tersedia di starforge')
    const url = await sf.catbox(buffer)
    if (!url || !/^https?:\/\//.test(String(url))) throw new Error('catbox tidak mengembalikan URL')
    return String(url)
}

/**
 *
 * Konsekuensi: di mode ini sheet "Click To See All Bot Category" (addNative)
 * tidak ikut di jalur ini; sheet katalog dipasang lewat `addSheet()`.
 */
export async function kirimMenuEnvelope(client, jid, {
    botName = 'Bot',
    uname = '',
    total = 0,
    prefix = ';;',
    kategori = [],
    tabel = [],
    coverBuffer = null,
    audioBuffer = null,
    audioMimetype = 'audio/mpeg',
    judulAudio = null,
    fotoBase64 = [],
    commands = {},
    tabHeader = 'Categories',
    urlSheet = 'https://lain-iwakura.dev',
    trustedSources = ['lain-iwakura.dev', 'nixel.dev'],
    quoted,
    judul = null
} = {}) {
    const { RichForward } = await import('./richforward.js')
    const rich = new RichForward(client, { title: judul || botName })

    const daftarKat = (Array.isArray(kategori) ? kategori : []).map((k) => String(k).toUpperCase())

    // 1) FOTO paling atas (bukti TES C/E1 di HP user: foto besar + player + tabel + sheet
    //    semuanya SATU pesan)
    if (coverBuffer?.length) rich.addImage(coverBuffer, { alt: 'Menu Photo' })
    // 2) PLAYER v1 (audio menu) — gaya v1 = pemutar kecil
    if (audioBuffer?.length) {
        rich.addAudio(audioBuffer, {
            mimetype: audioMimetype,
            gaya: 'v1',
            alt: judulAudio || `${botName} Audio`
        })
    }
    // 3) SAPAAN
    rich.addText(`Hello *${String(uname || 'User').replace(/[*_~]/g, '')}* 👋\n\n` +
        'I Am An Automated WhatsApp Bot! Feel Free To Use All Of My Feature, Please Dont Spam Ok? 😁')
    // 4) TABEL INFO — sebagai MARKDOWN TABLE di display_text.
    //    Ini temuan kunci: di jalur forwarded klien merender `display_text` dan
    //    MENGABAIKAN `sections` (GenATableUXPrimitive tidak pernah muncul), tapi
    //    markdown table di display_text dirender SEMPURNA (TES E1 di HP user).
    if (Array.isArray(tabel) && tabel.length) rich.addTable(tabel, { diTeks: true })
    // 5) DAFTAR KATEGORI — SENGAJA DIBUANG dari body teks: katalog kategori sudah
    //    ada di sheet "See details", jadi blok teksnya cuma bikin bubble panjang.
    // 6) SHEET HTML katalog kategori ("See details") — juga terbukti hidup bareng
    if (daftarKat.length) {
        try {
            const html = susunHtmlKategori({ botName, uname, total, prefix, kategori, fotoBase64, commands })
            const ukuranHtml = Buffer.byteLength(html, 'utf8')
            if (ukuranHtml > BATAS_HTML) throw new Error(`HTML ${(ukuranHtml / 1024).toFixed(1)} KB > ${BATAS_HTML / 1024} KB`)
            rich.addSheet(html, { title: 'Bot Category', tabHeader, url: urlSheet, trustedSources })
        } catch (err) {
            logWarn('[menu-native] sheet HTML dilewati (envelope tetap dikirim)', err)
        }
    }

    await rich.send(jid, quoted ? { quote: quoted } : {})
    return { mode: 'envelope', jumlahKategori: daftarKat.length }
}

