/**
 * menu-native.js — isi menu design case 4: SATU pesan/bubble berisi
 * kartu produk (`addProduct`, cover shuffle1) + foto landscape1 + audio v1 +
 * sapaan + tabel sistem + User Information + tabel user + sheet HTML + kartu
 * dokumen (`addDokumen`, cover landscape2, file HTML menu yang sama).
 *
 * Kenapa begini:
 *  • Semua digabung lewat `RichForward` mode SECTIONS MURNI (`payloadSections()`):
 *    kartu produk → foto (`GenAIImagePrimitive`) → audio (kartu file
 *    `GenAIFilePrimitive`, di-upload sebagai document) → sapaan → tabel sistem
 *    (`GenATableUXPrimitive` + submessage type 4) → "User Information" + tabel
 *    user → sheet HTML (`addNative` / `embedded_screens`) → kartu dokumen
 *    (`GenAIFilePrimitive`) dalam SATU `richResponseMessage` `forwardOrigin: 4`
 *    (base64, TANPA `passthrough_payload`). Gabungan sections+envelope dulu
 *    terbukti diabaikan klien (produk/dokumen/media hilang).
 *  • Header foto lewat `RichForward.addImage()` (jalur crypto jarvis-media).
 *  • Katalog kategori = `RichForward.addNative()` (FOAIDNixelButtonSheets
 *    + GenAIaeacdsnwHtmlPrimitive) → muncul sebagai entry "See details" INLINE
 *    di pesan yang sama. HTML-nya disusun di sini: carousel kartu kategori
 *    (tanpa autoscroll), tiap kartu bisa diketuk buat buka panel daftar command,
 *    dan tiap command bisa di-expand buat melihat cara pakai + tombol salin.
 *  • Foto kartu WAJIB data-URI: webview WA ga bisa load URL http. Buffer
 *    dikecilin dulu di pool sharp (lib/media/sharp-pool.js) lalu base64, dan
 *    totalnya dibatasi supaya HTML tetap di bawah 200 KB.
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { jalankanSharp } from '../media/sharp-pool.js'
import { logWarn } from '../handler/log.js'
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

/** Normalisasi teks bantuan command: array string, `<prefix>` diganti prefix asli. */
function normalisasiHelp(help, prefix = ';;') {
    const daftar = Array.isArray(help) ? help : (help ? [help] : [])
    return daftar
        .map((x) => String(x ?? '').replace(/<prefix>/gi, prefix))
        .filter((x) => x.trim())
}

const IKON_COPY = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>'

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
 * @param {Record<string,string[]>} [opts.help] teks bantuan per nama command (lowercase)
 * @returns {string} dokumen HTML lengkap
 */
export function susunHtmlKategori({
    botName = 'Bot',
    uname = '',
    total = 0,
    prefix = ';;',
    kategori = [],
    fotoBase64 = [],
    commands = {},
    help = {}
} = {}) {
    const daftar = normalisasiKategori(kategori, commands, fotoBase64)
    const jumlahKategori = daftar.length
    const totalCommand = Number.isFinite(Number(total)) && Number(total) > 0
        ? Number(total)
        : daftar.reduce((n, k) => n + k.jumlah, 0)

    const helpLower = {}
    for (const [k, v] of Object.entries(help ?? {})) helpLower[String(k).toLowerCase()] = v

    const payload = daftar.map((k) => ({
        nama: k.nama,
        jumlah: k.jumlah,
        commands: k.commands.map((c) => ({
            cmd: `${prefix}${c}`,
            help: normalisasiHelp(helpLower[c.toLowerCase()], prefix)
        }))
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
          </div>
          <div class="card-body">
            <h2 class="cat-title">${escapeHtml(k.nama.toUpperCase())}</h2>
            <p class="cat-count">${k.jumlah} command</p>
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
    .carousel {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px 14px 14px;
      overflow-x: auto;
      scrollbar-width: none;
      -webkit-overflow-scrolling: touch;
    }
    .carousel::-webkit-scrollbar { display: none; }
    .cat-card {
      position: relative;
      /* Owner 2 Jan: foto lebih besar (74% lebar) + teks rata kiri, kartu tetap 1:1. */
      flex: 0 0 48%;
      min-width: 158px;
      /* Kartu juga 1:1 (bukan cuma gambarnya). */
      aspect-ratio: 1 / 1;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      padding: 8px;
      /* Kartu dibuat jelas terpisah dari latar: putih + bayangan halus +
         garis tipis. Dulu hanya border tipis di atas latar gelap sehingga
         terlihat "tidak ada card". */
      background: var(--card);
      border: .5px solid var(--line);
      border-radius: 14px;
      box-shadow: 0 2px 10px rgba(11, 20, 26, .10), 0 1px 3px rgba(11, 20, 26, .08);
      overflow: hidden;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    .cat-card:hover { transform: translateY(-2px); border-color: #c9ced3; }
    .cat-card.is-active { border-color: var(--accent); box-shadow: 0 0 0 1.5px rgba(0, 168, 132, .22); }
    .cat-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .thumb {
      position: relative;
      width: 74%;
      height: auto;
      flex: 0 0 auto;
      margin: 0 auto;
      aspect-ratio: 1 / 1;
      overflow: hidden;
      background: #eef1f3;
      border: 1px solid var(--line);
      border-radius: 10px;
    }
    .thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .thumb-empty {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100%;
      color: var(--line);
      font-size: 20px;
      font-weight: 800;
    }
    .card-body { width: 100%; padding: 5px 2px 0; text-align: left; }
    .cat-title { font-size: 12px; font-weight: 800; letter-spacing: .3px; }
    .cat-count { margin-top: 3px; font-size: 11px; font-weight: 700; color: #1f2c34; }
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
    .panel.is-open { max-height: 6000px; opacity: 1; margin-bottom: 14px; }
    .panel-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 10px;
      padding: 14px 14px 12px;
      border-bottom: .5px solid var(--line);
    }
    .panel-name { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .4px; }
    .panel-meta { margin-top: 4px; font-size: 12px; font-weight: 700; color: #0b141a; }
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
    .panel-list { display: flex; flex-direction: column; gap: 10px; padding: 12px; }
    .cmd-card {
      background: var(--card);
      border: .5px solid var(--line);
      border-radius: 16px;
      box-shadow: 0 2px 10px rgba(11, 20, 26, .10), 0 1px 3px rgba(11, 20, 26, .08);
      overflow: hidden;
      -webkit-tap-highlight-color: transparent;
      transition: border-color .18s ease, box-shadow .18s ease;
    }
    .cmd-card:hover { border-color: #c9ced3; }
    .cmd-card.is-open { border-color: var(--accent); box-shadow: 0 0 0 1.5px rgba(0, 168, 132, .22); }
    .cmd-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 14px;
      min-height: 48px;
      cursor: pointer;
    }
    .cmd-head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .cmd-head code { font-family: var(--mono); font-size: 12.5px; color: var(--ink); word-break: break-word; }
    .cpy {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      color: #2563eb;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 0;
      cursor: pointer;
    }
    .cpy:active { background: #eff6ff; }
    .cpy.ok { color: #15803d; border-color: #86efac; background: #f0fdf4; }
    .cmd-help {
      max-height: 0;
      opacity: 0;
      overflow: hidden;
      transition: max-height .28s ease, opacity .2s ease;
    }
    .cmd-card.is-open .cmd-help { max-height: 1200px; opacity: 1; }
    .cmd-help-in { padding: 10px 14px 14px; border-top: .5px solid var(--line); }
    .help-line { font-size: 12px; line-height: 1.6; color: var(--soft); white-space: pre-wrap; word-break: break-word; }
    .help-line + .help-line { margin-top: 2px; }
    .empty { padding: 16px 10px; font-size: 12px; color: var(--muted); }
    .panel-foot {
      margin: 0;
      padding: 11px 14px 13px;
      border-top: .5px solid var(--line);
      font-size: 12px;
      font-weight: 600;
      line-height: 1.55;
      text-align: center;
      color: var(--soft);
    }
    @media (prefers-reduced-motion: reduce) {
      .wrap { animation: none; }
      .cat-card, .panel, .panel-close, .cmd-card, .cmd-help { transition: none; }
    }
  </style>
</head>
<body>
  <main class="wrap">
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
      <p class="panel-foot">Klik Salah Satu Command Untuk Melihat Cara Pakai Nya</p>
    </section>

  </main>

  <script>
    const DATA = ${jsonAman(payload)};
    const IKON_COPY = ${jsonAman(IKON_COPY)};
    const panel = document.getElementById('panel');
    let aktif = -1;
    let cmdAktif = -1;

    function pfCopy(btn) {
      const v = btn.getAttribute('data-v') || '';
      function kasihTau() {
        btn.classList.add('ok');
        setTimeout(function () { btn.classList.remove('ok'); }, 1000);
      }
      function pfFallback() {
        try {
          const t = document.createElement('textarea');
          t.value = v;
          t.style.position = 'fixed';
          t.style.opacity = '0';
          document.body.appendChild(t);
          t.select();
          document.execCommand('copy');
          document.body.removeChild(t);
          kasihTau();
        } catch (e) {}
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(v).then(kasihTau, pfFallback);
          return;
        }
      } catch (e) {}
      pfFallback();
    }

    function tutupPanel() {
      aktif = -1;
      cmdAktif = -1;
      panel.classList.remove('is-open');
      const kartu = document.querySelectorAll('.cat-card');
      for (let i = 0; i < kartu.length; i++) {
        kartu[i].classList.remove('is-active');
        kartu[i].setAttribute('aria-expanded', 'false');
      }
    }

    function buatCmd(item, idx) {
      const card = document.createElement('div');
      card.className = 'cmd-card';
      card.setAttribute('data-idx', String(idx));

      const head = document.createElement('div');
      head.className = 'cmd-head';
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.setAttribute('aria-expanded', 'false');
      head.setAttribute('aria-label', 'Tampilkan cara pakai ' + item.cmd);
      head.onclick = function () { toggleCmd(idx); };
      head.onkeydown = function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleCmd(idx);
        }
      };

      const code = document.createElement('code');
      code.textContent = item.cmd;
      head.appendChild(code);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cpy';
      btn.setAttribute('aria-label', 'Salin command');
      btn.setAttribute('data-v', item.cmd);
      btn.innerHTML = IKON_COPY;
      btn.onclick = function (ev) {
        ev.stopPropagation();
        pfCopy(btn);
      };
      head.appendChild(btn);
      card.appendChild(head);

      const help = document.createElement('div');
      help.className = 'cmd-help';
      const inner = document.createElement('div');
      inner.className = 'cmd-help-in';
      const baris = (item.help && item.help.length)
        ? item.help
        : ['Ketik ' + item.cmd + ' untuk menjalankan command ini.'];
      for (let i = 0; i < baris.length; i++) {
        const line = document.createElement('div');
        line.className = 'help-line';
        line.textContent = baris[i];
        inner.appendChild(line);
      }
      help.appendChild(inner);
      card.appendChild(help);
      return card;
    }

    function toggleCmd(idx) {
      const cards = document.querySelectorAll('.cmd-card');
      const sama = cmdAktif === idx;
      for (let i = 0; i < cards.length; i++) {
        const on = !sama && i === idx;
        cards[i].classList.toggle('is-open', on);
        const head = cards[i].querySelector('.cmd-head');
        if (head) head.setAttribute('aria-expanded', on ? 'true' : 'false');
      }
      cmdAktif = sama ? -1 : idx;
    }

    function bukaPanel(i) {
      const data = DATA[i];
      if (!data) return;
      aktif = i;
      cmdAktif = -1;
      const kartu = document.querySelectorAll('.cat-card');
      for (let j = 0; j < kartu.length; j++) {
        const on = j === i;
        kartu[j].classList.toggle('is-active', on);
        kartu[j].setAttribute('aria-expanded', on ? 'true' : 'false');
      }
      document.getElementById('panel-name').textContent = data.nama.toUpperCase();
      document.getElementById('panel-meta').textContent = data.jumlah + ' command';
      const list = document.getElementById('panel-list');
      list.textContent = '';
      if (!data.commands.length) {
        const kosong = document.createElement('div');
        kosong.className = 'empty';
        kosong.textContent = 'Belum ada command di kategori ini.';
        list.appendChild(kosong);
      }
      for (let k = 0; k < data.commands.length; k++) {
        list.appendChild(buatCmd(data.commands[k], k));
      }
      panel.classList.add('is-open');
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

    const kualitas = [...new Set([quality, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25]
        .map(Number)
        .filter((q) => Number.isFinite(q) && q > 0))]
        .sort((a, b) => b - a)
    const ukuran = [...new Set([width, 448, 384, 320, 256]
        .map(Number)
        .filter((w) => Number.isFinite(w) && w > 0 && w <= width))]
        .sort((a, b) => b - a)
    if (!ukuran.length && Number(width) > 0) ukuran.push(Number(width))

    const totalBudget = Math.max(4000, Number(budgetBytes) || BUDGET_FOTO)
    // Budget rata-rata per kartu; kalau kolektif muat, total tetap dijaga.
    const perFoto = Math.max(600, Math.floor(totalBudget / n))
    const encode = async (buf, w, h, q) => {
        const jpeg = await jalankanSharp('sharp.thumbCover', { buffer: buf, width: w, height: h, quality: q })
        return `data:image/jpeg;base64,${jpeg.toString('base64')}`
    }

    let kandidat = null   // kandidat lengkap dengan total terkecil yang masih masuk budget
    let terkecil = null   // kombinasi ukuran/kualitas terkecil (fallback supaya TIDAK pernah [])

    for (const w of ukuran) {
        const h = Math.max(1, Math.round(height * (w / width)))
        for (const q of kualitas) {
            try {
                // Estimasi dari gambar pertama dulu biar nggak encode semua berkali-kali.
                const contoh = await encode(sumber[0], w, h, q)
                const perkiraan = contoh.length * n
                if (!terkecil || perkiraan < terkecil.perkiraan) terkecil = { w, h, q, perkiraan }
                // Foto pertama saja sudah lewat budget per kartu → lewati cepat.
                if (contoh.length > perFoto && perkiraan > totalBudget) continue

                const hasil = [contoh]
                let total = contoh.length
                for (let i = 1; i < n; i++) {
                    const uri = await encode(sumber[i], w, h, q)
                    hasil.push(uri)
                    total += uri.length
                }
                if (total <= totalBudget) return hasil
                if (!kandidat || total < kandidat.total) kandidat = { hasil, total }
            } catch (err) {
                logWarn('[menu-native] encode foto kategori gagal', err)
            }
        }
    }

    if (kandidat) return kandidat.hasil
    // Fallback terakhir: pakai kombinasi terkecil (walau sedikit lewat budget).
    // JANGAN pernah return [] — daftar kosong bikin semua kartu jadi tanda "?".
    if (terkecil) {
        try {
            const hasil = []
            for (let i = 0; i < n; i++) {
                hasil.push(await encode(sumber[i], terkecil.w, terkecil.h, terkecil.q))
            }
            return hasil
        } catch (err) {
            logWarn('[menu-native] fallback foto kategori gagal', err)
        }
    }
    return Array.from({ length: n }, () => '')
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

/** Slug nama file dokumen dari nama bot: huruf kecil, non-alfanumerik → '-'. */
function slugAman(s) {
    return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bot'
}

/** Tabel array-of-array → baris markdown `| a | b |`. */
function barisMarkdown(tabel = []) {
    return (Array.isArray(tabel) ? tabel : [])
        .filter((r) => Array.isArray(r) && r.length)
        .map((r) => `| ${r.map((c) => String(c ?? '').replace(/\|/g, '\\|')).join(' | ')} |`)
}

/**
 * Teks fallback kartu dokumen kalau HTML menu gagal disusun (mis. lewat
 * BATAS_HTML). Isinya tetap menu lengkap: sapaan, tabel sistem, User
 * Information, lalu daftar kategori + command + cara pakai.
 */
export function susunTeksDokumen({
    botName = 'Bot',
    uname = '',
    total = 0,
    prefix = ';;',
    kategori = [],
    commands = {},
    help = {},
    tabel = [],
    userTabel = []
} = {}) {
    const baris = [
        `${botName} Menu`,
        '',
        `Hello *${String(uname || 'User').replace(/[*_~]/g, '')}* 👋`,
        'I Am An Automated WhatsApp Bot! Feel Free To Use All Of My Feature, Please Dont Spam Ok? 😁',
        ''
    ]
    if (tabel.length) baris.push(...barisMarkdown(tabel), '')
    if (userTabel.length) baris.push('User Information', '', ...barisMarkdown(userTabel), '')

    const helpLower = {}
    for (const [k, v] of Object.entries(help ?? {})) helpLower[String(k).toLowerCase()] = v
    const daftar = Array.isArray(kategori) ? kategori : []
    baris.push(`Total ${Number(total) || 0} command di ${daftar.length} kategori`, '')
    for (const k of daftar) {
        const nama = typeof k === 'string' ? k : String(k?.nama ?? k?.name ?? '')
        if (!nama) continue
        const list = (Array.isArray(k?.commands) ? k.commands : (commands?.[nama] ?? [])).map(String)
        baris.push(`[ ${nama.toUpperCase()} ] ${list.length} command`)
        for (const c of list) {
            baris.push(`${prefix}${c}`)
            const bantuan = helpLower[c.toLowerCase()]
            if (Array.isArray(bantuan) && bantuan.length) {
                for (const b of bantuan) baris.push(`  ${String(b).replace(/<prefix>/gi, prefix)}`)
            }
        }
        baris.push('')
    }
    return baris.join('\n')
}

/**
 * Kirim menu type 4 dalam SATU pesan/bubble (mode SECTIONS murni RichForward,
 * `forwardOrigin: 4`, base64, TANPA `passthrough_payload` — passthrough audio
 * bikin WA menolak pesan "versi WhatsApp tidak mendukung", dikembalikan ke
 * format sections lama 2 Jan):
 * kartu produk (`addProduct`, cover shuffle1) → foto landscape1
 * (`GenAIImagePrimitive`) → audio (kartu file `GenAIFilePrimitive`, upload
 * document) → sapaan → tabel sistem (`GenATableUXPrimitive`) →
 * teks "User Information" + tabel user → sheet HTML (`addNative`) →
 * kartu dokumen (`addDokumen`, cover landscape2, file HTML menu).
 * Kegagalan kirim dilempar ke pemanggil biar retry/fallback case 1 jalan.
 */
export async function kirimMenuEnvelope(client, jid, {
    botName = 'Bot',
    uname = '',
    total = 0,
    prefix = ';;',
    kategori = [],
    tabel = [],
    userTabel = [],
    coverBuffer = null,
    audioBuffer = null,
    audioMimetype = 'audio/mpeg',
    judulAudio = null,
    fotoBase64 = [],
    commands = {},
    help = {},
    produk = null,
    produkBuffer = null,
    dokumenCoverBuffer = null,
    tabHeader = 'Categories',
    urlSheet = 'https://lain-iwakura.dev',
    trustedSources = ['lain-iwakura.dev', 'nixel.dev'],
    quoted,
    judul = null
} = {}) {
    const { RichForward } = await import('./richforward.js')
    const daftarKat = (Array.isArray(kategori) ? kategori : []).map((k) => String(k).toUpperCase())

    // HTML menu disusun SEKALI: dipakai sheet (embedded_screens) + isi kartu dokumen.
    let htmlMenu = ''
    if (daftarKat.length) {
        try {
            const html = susunHtmlKategori({ botName, uname, total, prefix, kategori, fotoBase64, commands, help })
            const ukuranHtml = Buffer.byteLength(html, 'utf8')
            if (ukuranHtml > BATAS_HTML) throw new Error(`HTML ${(ukuranHtml / 1024).toFixed(1)} KB > ${BATAS_HTML / 1024} KB`)
            htmlMenu = html
        } catch (err) {
            logWarn('[menu-native] sheet HTML dilewati (menu tetap dikirim)', err)
        }
    }

    // SATU pesan mode GABUNGAN (resep AIRich.build): `sections` (kartu produk +
    // kartu dokumen) + `passthrough_payload` envelope (foto & audio player +
    // display_text berisi sapaan + TABEL MARKDOWN yang tampil sebagai kartu
    // "Table · N rows" bisa dibuka) + `embedded_screens` (sheet HTML kategori).
    // WAJIB botForwardedMessage (bukan richResponseMessage telanjang): tabel
    // bisa dibuka dari bubble forward dan playrich juga cuma jalan di forward.
    const rich = new RichForward(client, { title: judul || botName, bungkus: 'forwarded' })
    const adaProduk = !!(produk && typeof produk === 'object')
    if (adaProduk) {
        rich.addProduct({
            ...produk,
            ...(produkBuffer?.length ? { image: produkBuffer } : {})
        })
    }
    if (coverBuffer?.length) rich.addImage(coverBuffer, { alt: 'Menu Photo' })
    if (audioBuffer?.length) {
        rich.addAudio(audioBuffer, {
            mimetype: audioMimetype,
            gaya: 'v1',
            alt: judulAudio || `${botName} Audio`
        })
    }
    rich.addText(`Hello *${String(uname || 'User').replace(/[*_~]/g, '')}* 👋\n\n` +
        'I Am An Automated WhatsApp Bot! Feel Free To Use All Of My Feature, Please Dont Spam Ok? 😁')
    // TABEL INFO — markdown table di `display_text` envelope = kartu tabel
    // gelap berlogo file + judul ("Table · N rows") yang BISA DIBUKA di klien.
    // (GenATableUXPrimitive inline di sections tidak bisa dibuka.)
    if (Array.isArray(tabel) && tabel.length) rich.addTable(tabel, { diTeks: true })
    if (Array.isArray(userTabel) && userTabel.length) {
        rich.addText('User Information')
        rich.addTable(userTabel, { diTeks: true })
    }
    if (htmlMenu) {
        // addSheet (bukan addNative) supaya `_mode()` memilih GABUNGAN dan
        // sheet ikut `embedded_screens` di pesan yang sama.
        rich.addSheet(htmlMenu, { title: 'Bot Category', tabHeader, url: urlSheet, trustedSources })
    }
    // Kartu dokumen: file = HTML menu yang sama (fallback teks .txt kalau HTML
    // gagal disusun), cover landscape2.
    const adaDokumen = daftarKat.length > 0
    if (adaDokumen) {
        const pakaiHtml = !!htmlMenu
        const isi = pakaiHtml
            ? htmlMenu
            : susunTeksDokumen({ botName, uname, total, prefix, kategori, commands, help, tabel, userTabel })
        const slug = slugAman(botName)
        rich.addDokumen({
            file: Buffer.from(isi, 'utf8'),
            title: `${botName} Menu`,
            subtitle: 'Menu & Daftar Command',
            fileName: `Menu-${slug}.${pakaiHtml ? 'html' : 'txt'}`,
            mimetype: pakaiHtml ? 'text/html' : 'text/plain',
            ...(dokumenCoverBuffer?.length ? { cover: dokumenCoverBuffer } : {})
        })
    }

    await rich.send(jid, quoted ? { quote: quoted } : {})

    return {
        mode: rich._mode(),
        jumlahKategori: daftarKat.length,
        produk: adaProduk,
        dokumen: adaDokumen
    }
}

