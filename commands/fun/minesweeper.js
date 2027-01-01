import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const htmlPayload = (botName) => `<style>
*{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.ms-card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.05)}
.ms-pill{background:#eff6ff;border:1px solid #e2e8f0;border-radius:10px;padding:6px 12px;text-align:center;min-width:56px}
.ms-lbl{font-size:9px;color:#64748b;font-weight:700;letter-spacing:1px}
.ms-val{font-size:16px;font-weight:800;color:#2563eb;margin-top:1px}
.ms-btn{border:1px solid #e2e8f0;background:#f8fafc;color:#0f172a;border-radius:10px;padding:7px 12px;font-size:12px;font-weight:700;cursor:pointer}
.ms-btn.on{background:#2563eb;border-color:#2563eb;color:#fff}
.ms-sel{background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;color:#0f172a;font-size:14px;font-weight:700;display:flex;align-items:center;justify-content:center;cursor:pointer}
.ms-sel.buka{background:#f8fafc;border-color:#e2e8f0;cursor:default;font-weight:800;font-size:15px}
.ms-sel.buka.n1{background:#dbeafe;border-color:#93c5fd;color:#1d4ed8}
.ms-sel.buka.n2{background:#dcfce7;border-color:#86efac;color:#15803d}
.ms-sel.buka.n3{background:#fee2e2;border-color:#fca5a5;color:#b91c1c}
.ms-sel.buka.n4{background:#e0e7ff;border-color:#a5b4fc;color:#3730a3}
.ms-sel.buka.n5{background:#fef3c7;border-color:#fcd34d;color:#92400e}
.ms-sel.buka.n6{background:#ccfbf1;border-color:#5eead4;color:#0f766e}
.ms-sel.buka.n7{background:#fce7f3;border-color:#f9a8d4;color:#9d174d}
.ms-sel.buka.n8{background:#e5e7eb;border-color:#9ca3af;color:#374151}
.ms-sel.buka.n0{background:#ffffff;border-color:#eef2f7}
.ms-sel.mine{background:#fee2e2;border-color:#fecaca}
.ms-sel.flag{background:#fef9c3;border-color:#fde68a}
.ms-flag{position:relative;width:2px;height:14px;background:#a16207;border-radius:1px}
.ms-flag::after{content:'';position:absolute;left:2px;top:0;width:0;height:0;border-top:5px solid transparent;border-bottom:5px solid transparent;border-left:8px solid #b91c1c}
.ms-mine{width:62%;height:62%;border-radius:50%;background:#111827;box-shadow:inset 0 0 0 2px rgba(255,255,255,.55)}
@keyframes msFade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
</style>
<body style="margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased">
<div style="width:100%;max-width:400px;margin:auto;padding:12px;box-sizing:border-box;animation:msFade .35s ease-out">
<div class="ms-card">
  <div style="padding:12px 16px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center">
    <div>
      <div style="font-size:9px;letter-spacing:2px;color:#94a3b8;font-weight:700">${botName} GAMES</div>
      <div style="font-size:20px;font-weight:800;color:#0f172a">MINESWEEPER</div>
    </div>
    <div style="display:flex;gap:8px">
      <div class="ms-pill"><div class="ms-lbl">RANJAU</div><div class="ms-val" id="msSisa">0</div></div>
      <div class="ms-pill"><div class="ms-lbl">WAKTU</div><div class="ms-val" id="msWaktu">0</div></div>
    </div>
  </div>

  <div style="padding:12px;display:flex;gap:6px;justify-content:center;flex-wrap:wrap">
    <button class="ms-btn on" id="msMudah" onclick="msTingkat('mudah')">mudah</button>
    <button class="ms-btn" id="msSedang" onclick="msTingkat('sedang')">sedang</button>
    <button class="ms-btn" id="msSulit" onclick="msTingkat('sulit')">sulit</button>
    <button class="ms-btn" id="msFlagBtn" onclick="msToggleFlag()">bendera</button>
    <button class="ms-btn" onclick="msMulai()">ulang</button>
  </div>

  <div style="padding:0 12px 12px;display:flex;justify-content:center">
    <div id="msPapan" style="display:grid;gap:3px;position:relative"></div>
  </div>

  <div id="msPesan" style="text-align:center;font-size:11px;color:#64748b;padding:0 16px 14px;line-height:1.7">tap kotak buat buka · tap pertama dijamin aman<br>tombol bendera buat nandain ranjau</div>
</div>
</div>
<script>
var MS_TINGKAT = { mudah: { r: 9, c: 9, m: 10 }, sedang: { r: 12, c: 12, m: 26 }, sulit: { r: 14, c: 14, m: 45 } };
var msPapan = [], msR = 9, msC = 9, msM = 10, msBuka = 0, msSelesai = false, msFlagMode = false, msDetik = 0, msTimer = null, msJalan = false;

function msBuatPapan(baris, kolom, ranjau, hindariR, hindariC) {
  var papan = [], i, j;
  for (i = 0; i < baris; i++) {
    papan.push([]);
    for (j = 0; j < kolom; j++) papan[i].push({ mine: false, sekitar: 0, buka: false, flag: false });
  }
  var maks = baris * kolom - 1;
  var n = Math.max(0, Math.min(Math.floor(ranjau), maks));
  var ditaruh = 0, putar = 0;
  while (ditaruh < n && putar < n * 200) {
    putar++;
    var r = Math.floor(Math.random() * baris), c = Math.floor(Math.random() * kolom);
    if (papan[r][c].mine) continue;
    if (hindariR != null && Math.abs(r - hindariR) <= 1 && Math.abs(c - hindariC) <= 1) continue;
    papan[r][c].mine = true; ditaruh++;
  }
  for (i = 0; i < baris; i++) {
    for (j = 0; j < kolom; j++) {
      if (papan[i][j].mine) { papan[i][j].sekitar = -1; continue; }
      var t = 0;
      for (var dr = -1; dr <= 1; dr++) {
        for (var dc = -1; dc <= 1; dc++) {
          var rr = i + dr, cc = j + dc;
          if (rr < 0 || cc < 0 || rr >= baris || cc >= kolom) continue;
          if (papan[rr][cc].mine) t++;
        }
      }
      papan[i][j].sekitar = t;
    }
  }
  return papan;
}

function msSisaRanjau(papan) {
  var sisa = 0;
  for (var i = 0; i < papan.length; i++) {
    for (var j = 0; j < papan[i].length; j++) if (papan[i][j].mine || papan[i][j].flag) sisa++;
  }
  return sisa;
}

function msUkuran(r, c) {
  var lebar = Math.min(window.innerWidth || 360, 400) - 48;
  return Math.max(18, Math.floor((lebar - (c - 1) * 3) / c));
}

function msRender() {
  var el = document.getElementById('msPapan');
  var uk = msUkuran(msR, msC);
  el.style.gridTemplateColumns = 'repeat(' + msC + ', ' + uk + 'px)';
  el.innerHTML = '';
  for (var i = 0; i < msR; i++) {
    for (var j = 0; j < msC; j++) {
      var k = msPapan[i][j];
      var d = document.createElement('div');
      d.className = 'ms-sel';
      d.style.height = uk + 'px';
      d.style.fontSize = Math.max(10, Math.floor(uk * 0.55)) + 'px';
      if (k.buka) {
        d.classList.add('buka');
        if (k.mine) {
          d.classList.add('mine');
          var bom = document.createElement('div'); bom.className = 'ms-mine';
          d.appendChild(bom);
        } else if (k.sekitar > 0) {
          d.classList.add('n' + k.sekitar);
          d.textContent = String(k.sekitar);
        } else {
          d.classList.add('n0');
        }
      } else if (k.flag) {
        d.classList.add('flag');
        var bd = document.createElement('div'); bd.className = 'ms-flag';
        d.appendChild(bd);
      }
      d.setAttribute('data-r', i); d.setAttribute('data-c', j);
      d.addEventListener('click', msKlik);
      el.appendChild(d);
    }
  }
  document.getElementById('msSisa').textContent = String(msSisaRanjau(msPapan));
}

function msKlik(ev) {
  if (msSelesai) return;
  var r = parseInt(ev.currentTarget.getAttribute('data-r'), 10);
  var c = parseInt(ev.currentTarget.getAttribute('data-c'), 10);
  var k = msPapan[r][c];
  if (k.buka) return;

  if (msFlagMode) {
    if (!msJalan) return;
    k.flag = !k.flag;
    msRender();
    return;
  }
  if (k.flag) return;

  if (!msJalan) {
    msPapan = msBuatPapan(msR, msC, msM, r, c);
    msJalan = true;
    msDetik = 0;
    if (msTimer) clearInterval(msTimer);
    msTimer = setInterval(function () {
      if (msSelesai) return;
      msDetik++; document.getElementById('msWaktu').textContent = String(msDetik);
    }, 1000);
    k = msPapan[r][c];
  }

  if (k.mine) return msKalah(r, c);
  msBukaLuas(r, c);
  msRender();
  msCekMenang();
}

function msLaporTile(jumlah) {
  var pesan = JSON.stringify({ game: 'minesweeper', tile: jumlah });
  try { if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(pesan); } catch (e) {}
  try { if (window.parent && window.parent !== window) window.parent.postMessage(pesan, '*'); } catch (e) {}
  try { if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) window.flutter_inappwebview.callHandler('minesweeper_tile', pesan); } catch (e) {}
  try { if (window.AndroidBridge && window.AndroidBridge.postMessage) window.AndroidBridge.postMessage(pesan); } catch (e) {}
}

function msBukaLuas(r, c) {
  var tumpuk = [[r, c]];
  while (tumpuk.length) {
    var pos = tumpuk.pop(), i = pos[0], j = pos[1];
    if (i < 0 || j < 0 || i >= msR || j >= msC) continue;
    var k = msPapan[i][j];
    if (k.buka || k.flag || k.mine) continue;
    k.buka = true; msBuka++;
    if (msBuka % 5 === 0) msLaporTile(msBuka);
    if (k.sekitar !== 0) continue;
    for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      tumpuk.push([i + dr, j + dc]);
    }
  }
}

function msCekMenang() {
  var total = msR * msC, ranjau = 0;
  for (var i = 0; i < msR; i++) for (var j = 0; j < msC; j++) if (msPapan[i][j].mine) ranjau++;
  if (msBuka >= total - ranjau) msMenang();
}

function msKalah(r, c) {
  msSelesai = true;
  if (msTimer) clearInterval(msTimer);
  for (var i = 0; i < msR; i++) for (var j = 0; j < msC; j++) if (msPapan[i][j].mine) msPapan[i][j].buka = true;
  msPapan[r][c].buka = true;
  msRender();
  msPesan('kena ranjau · waktu ' + msDetik + ' dtk<br>tap "ulang" buat main lagi', '#b91c1c');
}

function msMenang() {
  msSelesai = true;
  if (msTimer) clearInterval(msTimer);
  msRender();
  msPesan('bersih! waktu ' + msDetik + ' dtk<br>tap "ulang" buat main lagi', '#2563eb');
}

function msPesan(html, warna) {
  var el = document.getElementById('msPesan');
  el.innerHTML = html;
  el.style.color = warna || '#64748b';
}

function msToggleFlag() {
  msFlagMode = !msFlagMode;
  document.getElementById('msFlagBtn').className = 'ms-btn' + (msFlagMode ? ' on' : '');
}

function msTingkat(nama) {
  var t = MS_TINGKAT[nama]; if (!t) return;
  msR = t.r; msC = t.c; msM = t.m;
  document.getElementById('msMudah').className = 'ms-btn' + (nama === 'mudah' ? ' on' : '');
  document.getElementById('msSedang').className = 'ms-btn' + (nama === 'sedang' ? ' on' : '');
  document.getElementById('msSulit').className = 'ms-btn' + (nama === 'sulit' ? ' on' : '');
  msMulai();
}

function msMulai() {
  if (msTimer) clearInterval(msTimer);
  msSelesai = false; msJalan = false; msBuka = 0; msDetik = 0; msFlagMode = false;
  document.getElementById('msFlagBtn').className = 'ms-btn';
  document.getElementById('msWaktu').textContent = '0';
  msPapan = msBuatPapan(msR, msC, 0, null, null);
  msPesan('tap kotak buat buka · tap pertama dijamin aman<br>tombol bendera buat nandain ranjau');
  msRender();
}

msMulai();
window.addEventListener('resize', function () { msRender(); });
</script>`

async function run(msg, helper) {
    const botName = (getConfig()?.ConfigBot?.Bot?.Name || 'Bot').toUpperCase()
    try {
        await msg.react('🎮').catch(() => {})
        await msg.client.sendRich(msg.from, [{
            htmlPayload: htmlPayload(botName),
            disableEdit: true
        }], msg.key)
    } catch (err) {
        if (debugAktif()) logError('minesweeper', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'minesweeper', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['minesweeper'],
        Alias: ['msweep', 'ranjau'],
        Category: ['fun'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕞𝕚𝕟𝕖𝕤𝕨𝕖𝕖𝕡𝕖𝕣',
            '',
            '❓ Gunakan ;;minesweeper Untuk Bermain Minesweeper Di Kartu WhatsApp',
            '🕹️ Ketuk Kotak Untuk Membuka, Tombol Bendera Untuk Menandai Ranjau'
        ],
        proses: ['⏳ Sedang Menyiapkan Game, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
