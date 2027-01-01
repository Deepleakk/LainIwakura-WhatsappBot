
import { getConfig } from '../../lib/handler/session-config.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'


const htmlPayload = `<style>
*{-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
.fl-box{background:#eff6ff;border:1px solid #e2e8f0;border-radius:10px;padding:6px 12px;text-align:center}
.fl-lbl{font-size:9px;color:#64748b;font-weight:700;letter-spacing:1px}
.fl-val{font-size:16px;font-weight:800;color:#2563eb;margin-top:1px}
@keyframes flFade{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
</style>
<body style="margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;touch-action:manipulation;cursor:pointer;-webkit-font-smoothing:antialiased">
<div style="width:100%;max-width:380px;margin:auto;padding:12px;box-sizing:border-box;animation:flFade .35s ease-out">
<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.05)">

<div style="padding:12px 16px;background:#ffffff;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center">
<div>

<div style="font-size:20px;font-weight:800;color:#0f172a;letter-spacing:.5px">FLAPPY BIRD</div>
</div>
<div style="display:flex;gap:8px">
<div class="fl-box"><div class="fl-lbl">SKOR</div><div class="fl-val" id="flScore">0</div></div>

</div>
</div>

<div style="padding:12px;display:flex;justify-content:center">
<div style="position:relative">
<canvas id="flCv" width="340" height="460" style="width:100%;max-width:340px;height:auto;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;display:block;touch-action:none"></canvas>
<div id="flOverlay" style="position:absolute;inset:0;background:rgba(255,255,255,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:12px;cursor:pointer" onclick="flStart()">
<div id="flOvMedal" style="font-size:30px;margin-bottom:4px"></div>
<div id="flOvTitle" style="font-size:22px;font-weight:800;color:#0f172a">FLAPPY BIRD</div>
<div id="flOvSub" style="font-size:11px;color:#64748b;margin-top:6px;text-align:center;padding:0 24px;line-height:1.7">tap / klik / spasi buat ngepak<br>lewatin pipanya, jangan nyentuh<br><b style="color:#2563eb">TAP BUAT TERBANG</b></div>
</div>
</div>
</div>

<div style="text-align:center;font-size:9px;color:#94a3b8;padding:0 14px 12px">medali: 10+ perunggu &bull; 25+ perak &bull; 50+ emas &bull; 100+ diamond</div>

</div>
</div>
<script>
var flCv = document.getElementById('flCv'), flCtx = flCv.getContext('2d');
var flW = 340, flH = 460;
var flBird = null, flPipes = [], flStars = [], flScore = 0;
var flRunning = false, flDead = false, flRaf = null, flSpawn = 0, flJarak = 0;
var flRafFn = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (fn) { return setTimeout(function () { fn(Date.now()) }, 16); };
var flCancelFn = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : function (id) { clearTimeout(id); };

for (var si = 0; si < 34; si++) {
  flStars.push({ x: Math.random() * flW, y: Math.random() * flH, r: Math.random() * 1.4 + 0.4, sp: Math.random() * 0.3 + 0.08 });
}

function flReset() {
  flBird = { x: 84, y: flH / 2 - 40, vy: 0, r: 12, wing: 0 };
  flPipes = []; flScore = 0; flSpawn = 0; flJarak = 0; flDead = false;
  document.getElementById('flScore').textContent = '0';
}

function flStart() {
  flReset();
  document.getElementById('flOverlay').style.display = 'none';
  document.getElementById('flOvMedal').textContent = '';
  flRunning = true;
  flFlap();
  if (flRaf) flCancelFn(flRaf);
  flLoop();
}

function flFlap() {
  if (flDead) return;
  if (!flRunning) { flStart(); return; }
  flBird.vy = -5.2;
  flBird.wing = 8;
}

function flLaporSkor(skor) {
  var pesan = JSON.stringify({ game: 'flappy', skor: skor });
  try { if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) window.ReactNativeWebView.postMessage(pesan); } catch (e) {}
  try { if (window.parent && window.parent !== window) window.parent.postMessage(pesan, '*'); } catch (e) {}
  try { if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) window.flutter_inappwebview.callHandler('flappy_skor', pesan); } catch (e) {}
  try { if (window.AndroidBridge && window.AndroidBridge.postMessage) window.AndroidBridge.postMessage(pesan); } catch (e) {}
  try { if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.flappy) window.webkit.messageHandlers.flappy.postMessage(pesan); } catch (e) {}
}

function flDie() {
  flDead = true; flRunning = false;
  var medal = flScore >= 100 ? '&#128142;' : flScore >= 50 ? '&#129351;' : flScore >= 25 ? '&#129352;' : flScore >= 10 ? '&#129353;' : '';
  document.getElementById('flOvMedal').innerHTML = medal;
  document.getElementById('flOvTitle').textContent = 'GAME OVER';
  var koin = Math.floor(flScore / 10), token = koin * 5;
  var hadiah = (koin > 0 ? '<span style="color:#0f766e">hadiah: ' + koin + ' koin &bull; ' + token + ' token</span><br>' : '');
  document.getElementById('flOvSub').innerHTML =
    'skor: <b style="color:#2563eb">' + flScore + '</b><br>' + hadiah +
    '<b style="color:#2563eb">TAP BUAT TERBANG LAGI</b>';
  flLaporSkor(flScore);
  document.getElementById('flOverlay').style.display = 'flex';
}

function flKesulitan(skor) {
  return {
    gap: Math.max(108, 156 - skor * 1.5),
    speed: Math.min(4.6, 2.3 + skor * 0.045),
    jarak: Math.max(190, 270 - skor * 2.4)
  };
}

function flLoop() {
  flRaf = flRafFn(flLoop);
  if (!flRunning) { flDraw(); return; }

  flBird.vy += 0.24;
  flBird.y += flBird.vy;
  if (flBird.wing > 0) flBird.wing--;

  for (var i = 0; i < flStars.length; i++) {
    flStars[i].x -= flStars[i].sp;
    if (flStars[i].x < 0) { flStars[i].x = flW; flStars[i].y = Math.random() * flH; }
  }

  flSpawn++;
  var k = flKesulitan(flScore);
  flJarak += k.speed;
  if (flJarak >= k.jarak) {
    flJarak = 0;
    var top = 40 + Math.random() * (flH - k.gap - 120);
    flPipes.push({ x: flW + 30, top: top, gap: k.gap, passed: false, w: 54 });
  }
  for (var p = flPipes.length - 1; p >= 0; p--) {
    var pi = flPipes[p];
    pi.x -= k.speed;
    if (pi.x + pi.w < -10) { flPipes.splice(p, 1); continue; }
    if (!pi.passed && pi.x + pi.w < flBird.x - flBird.r) {
      pi.passed = true; flScore++;
      document.getElementById('flScore').textContent = String(flScore);
    }
    var inX = flBird.x + flBird.r > pi.x && flBird.x - flBird.r < pi.x + pi.w;
    var hitTop = flBird.y - flBird.r < pi.top;
    var hitBot = flBird.y + flBird.r > pi.top + pi.gap;
    if (inX && (hitTop || hitBot)) return flDie();
  }

  if (flBird.y + flBird.r >= flH - 26) return flDie();
  if (flBird.y - flBird.r <= 0) { flBird.y = flBird.r; flBird.vy = 0; }

  flDraw();
}

function flRoundRect(x, y, w, h, r) {
  flCtx.beginPath();
  flCtx.moveTo(x + r, y);
  flCtx.arcTo(x + w, y, x + w, y + h, r);
  flCtx.arcTo(x + w, y + h, x, y + h, r);
  flCtx.arcTo(x, y + h, x, y, r);
  flCtx.arcTo(x, y, x + w, y, r);
  flCtx.closePath();
}

function flDraw() {
  var grad = flCtx.createLinearGradient(0, 0, 0, flH);
  grad.addColorStop(0, '#f8fafc'); grad.addColorStop(0.6, '#f1f5f9'); grad.addColorStop(1, '#e2e8f0');
  flCtx.fillStyle = grad; flCtx.fillRect(0, 0, flW, flH);

  for (var i = 0; i < flStars.length; i++) {
    var st = flStars[i];
    flCtx.fillStyle = 'rgba(148,163,184,' + (st.r / 1.8 * 0.55 + 0.10) + ')';
    flCtx.fillRect(st.x, st.y, st.r * 1.6, st.r * 1.6);
  }

  for (var p = 0; p < flPipes.length; p++) {
    var pi = flPipes[p];
    flCtx.fillStyle = '#334155';
    flRoundRect(pi.x, -8, pi.w, pi.top + 8, 6); flCtx.fill();
    flRoundRect(pi.x, pi.top + pi.gap, pi.w, flH - pi.top - pi.gap - 18, 6); flCtx.fill();
    flCtx.fillStyle = 'rgba(255,255,255,.22)';
    flCtx.fillRect(pi.x + 6, -8, 7, pi.top + 8);
    flCtx.fillRect(pi.x + 6, pi.top + pi.gap, 7, flH - pi.top - pi.gap - 18);
    flCtx.fillStyle = '#1e293b';
    flCtx.fillRect(pi.x - 4, pi.top - 14, pi.w + 8, 14);
    flCtx.fillRect(pi.x - 4, pi.top + pi.gap, pi.w + 8, 14);
  }

  flCtx.fillStyle = '#e2e8f0';
  flCtx.fillRect(0, flH - 26, flW, 26);
  flCtx.fillStyle = 'rgba(148,163,184,.55)';
  for (var gx = 0; gx < flW; gx += 16) flCtx.fillRect(gx, flH - 26, 8, 4);

  if (flBird) {
    flCtx.save();
    flCtx.translate(flBird.x, flBird.y);
    var ang = Math.max(-0.5, Math.min(1.1, flBird.vy * 0.09));
    flCtx.rotate(ang);
    flCtx.fillStyle = '#2563eb';
    flCtx.beginPath(); flCtx.arc(0, 0, flBird.r, 0, Math.PI * 2); flCtx.fill();
    var wy = flBird.wing > 0 ? -4 : 3;
    flCtx.fillStyle = '#93c5fd';
    flCtx.beginPath(); flCtx.ellipse(-4, wy, 7, 4, flBird.wing > 0 ? -0.6 : 0.4, 0, Math.PI * 2); flCtx.fill();
    flCtx.fillStyle = '#1e293b';
    flCtx.beginPath(); flCtx.arc(5, -3, 2.4, 0, Math.PI * 2); flCtx.fill();
    flCtx.fillStyle = '#fb923c';
    flCtx.beginPath(); flCtx.moveTo(10, 1); flCtx.lineTo(17, 3); flCtx.lineTo(10, 6); flCtx.closePath(); flCtx.fill();
    flCtx.restore();
  }

  if (flDead) {
    flCtx.fillStyle = 'rgba(255,255,255,.06)';
    flCtx.fillRect(0, flBird.y - 1, flW, 2);
  }
}

document.addEventListener('keydown', function (e) {
  if (e.key === ' ' || e.key === 'ArrowUp') { flFlap(); e.preventDefault(); }
});
flCv.addEventListener('touchstart', function (e) { flFlap(); e.preventDefault(); }, { passive: false });
flCv.addEventListener('mousedown', function () { flFlap(); });

function flTap(e) {
  var ov = document.getElementById('flOverlay');
  var kebuka = ov && ov.style.display !== 'none';
  if (kebuka) { flStart(); }
  else { flFlap(); }
  if (e && typeof e.preventDefault === 'function') { try { e.preventDefault(); } catch (err) {} }
}
document.addEventListener('pointerdown', flTap, { passive: false });
document.addEventListener('click', flTap);
document.addEventListener('touchstart', flTap, { passive: false });

flReset(); flDraw();
</script></body>`

async function run(msg, helper) {
    const config = getConfig()
    await msg.react('🎮').catch(() => {})
    try {
        await msg.client.sendRich(msg.from, [{
            htmlPayload,
            disableEdit: true
        }], msg.key)
    } catch (err) {
        if (debugAktif()) logError('flappybird', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'flappybird', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['flappy'],
        Alias: ['flappybird', 'gameflappy', 'fb'],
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
            '⌘ 𝕗𝕝𝕒𝕡𝕡𝕪',
            '',
            '❓ Gunakan ;;flappy Untuk Bermain Flappy Bird Di Kartu WhatsApp',
            '🎮 Ketuk Layar Untuk Terbang, Hindari Pipa'
        ],
        proses: ['⏳ Sedang Menyiapkan Game, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
