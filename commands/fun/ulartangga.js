import { RichForward } from '../../lib/function/richforward.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const buildHtml = (defaultName) => `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none}
body{margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a}
.ut-wrap{max-width:400px;margin:auto;padding:12px}
.ut-card{background:#fff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden;box-shadow:0 1px 3px rgba(15,23,42,.06),0 8px 24px rgba(15,23,42,.05)}
.ut-head{padding:12px 16px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center}
.ut-title{font-size:18px;font-weight:800;color:#0f172a}
.ut-pill{background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:4px 10px;text-align:center}
.ut-lbl{font-size:9px;color:#64748b;font-weight:700}
.ut-val{font-size:11px;font-weight:800;color:#2563eb}
.ut-home{padding:26px 20px 24px;text-align:center}
.ut-name-wrap{margin:10px auto 22px;max-width:260px}
.ut-name-hint{font-size:11px;font-weight:700;color:#94a3b8;letter-spacing:1px;margin-bottom:6px;text-transform:uppercase}
.ut-bare-input{width:100%;border:none;border-bottom:2px solid #cbd5e1;background:transparent;text-align:center;font-size:17px;font-weight:800;color:#0f172a;padding:6px 4px;outline:none;border-radius:0;user-select:text;-webkit-user-select:text}
.ut-bare-input:focus{border-bottom-color:#2563eb}
.ut-home-btns{display:flex;gap:10px;justify-content:center}
.ut-join-box{margin-top:16px;display:none;flex-direction:column;align-items:center;gap:10px}
.ut-join-box.on{display:flex}
.ut-err{font-size:11px;color:#dc2626;font-weight:600;min-height:16px;margin-top:8px}
.ut-players{display:flex;justify-content:space-between;gap:8px;padding:8px 14px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700}
.ut-stage{position:relative;width:100%;aspect-ratio:1/1;background:#f8fafc;padding:8px}
.ut-board{width:100%;height:100%;display:grid;grid-template-columns:repeat(10,1fr);grid-template-rows:repeat(10,1fr);gap:2px;position:relative;z-index:1}
.ut-svg{position:absolute;inset:8px;width:calc(100% - 16px);height:calc(100% - 16px);z-index:2;pointer-events:none}
.ut-cell{border-radius:4px;font-size:9px;font-weight:800;color:#1e293b;display:flex;align-items:flex-start;justify-content:flex-start;padding:2px 3px;position:relative;box-shadow:inset 0 0 0 1px rgba(15,23,42,.06)}
.ut-cell.c0{background:#dbeafe}
.ut-cell.c1{background:#fce7f3}
.ut-cell.c2{background:#dcfce7}
.ut-cell.c3{background:#fef3c7}
.ut-cell.c4{background:#ede9fe}
.ut-cell.fin{background:linear-gradient(135deg,#fde047,#f59e0b);color:#78350f}
.ut-tokens{position:absolute;inset:8px;z-index:3;pointer-events:none}
.ut-tok{position:absolute;width:14px;height:14px;border-radius:50%;transform:translate(-50%,-50%);transition:left .32s ease,top .32s ease;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,.35)}
.ut-t1{background:#2563eb}
.ut-t2{background:#dc2626}
.ut-ctrl{padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid #e2e8f0}
.ut-btn{flex:1;border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:10px;padding:10px 14px;font-size:13px;font-weight:700;cursor:pointer}
.ut-btn.sec{background:#f8fafc;color:#0f172a;border-color:#e2e8f0}
.ut-btn:disabled{opacity:.5;cursor:not-allowed}
.ut-log{padding:0 16px 14px;font-size:11px;color:#475569;text-align:center}
</style>
</head>
<body>
<div class="ut-wrap">
  <div class="ut-card">
    <div class="ut-head">
      <div class="ut-title">ULAR TANGGA</div>
      <div class="ut-pill">
        <div class="ut-lbl" id="pillTop">LOBBY</div>
        <div class="ut-val" id="wsState">SIAP</div>
      </div>
    </div>

    <div id="homeView" class="ut-home">
      <div class="ut-name-wrap">
        <div class="ut-name-hint">Nama Pemain</div>
        <input class="ut-bare-input" id="nameInp" type="text" maxlength="18" value=${JSON.stringify(defaultName)} placeholder="Tulis nama di sini...">
      </div>
      <div class="ut-home-btns">
        <button class="ut-btn" onclick="createRoom()">Create Room</button>
        <button class="ut-btn sec" onclick="toggleJoin()">Join Room</button>
      </div>
      <div class="ut-join-box" id="joinBox">
        <input class="ut-bare-input" id="roomInp" type="text" maxlength="8" placeholder="Kode Room (cth: AB12C)" style="max-width:200px;text-transform:uppercase;letter-spacing:2px">
        <button class="ut-btn" style="max-width:200px;width:100%" onclick="joinRoom()">Masuk Room</button>
      </div>
      <div class="ut-err" id="homeErr"></div>
    </div>

    <div id="gameView" style="display:none">
      <div class="ut-players">
        <span style="color:#2563eb" id="p1Lbl">🔵 P1: -</span>
        <span style="color:#dc2626" id="p2Lbl">🔴 P2: Menunggu...</span>
      </div>
      <div class="ut-stage">
        <div class="ut-board" id="board"></div>
        <svg class="ut-svg" id="svgOverlay" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
        <div class="ut-tokens">
          <div class="ut-tok ut-t1" id="tok1"></div>
          <div class="ut-tok ut-t2" id="tok2"></div>
        </div>
      </div>
      <div class="ut-ctrl">
        <div style="font-size:12px;font-weight:700" id="turnInfo">Giliran: P1</div>
        <div style="display:flex;gap:6px">
          <button class="ut-btn sec" style="flex:0 0 auto;padding:9px 12px" onclick="resetGame()">Ulang</button>
          <button class="ut-btn" style="flex:0 0 auto;padding:9px 14px" id="rollBtn" onclick="kocok()">Kocok Dadu</button>
        </div>
      </div>
      <div class="ut-log" id="log">Bagikan kode room ke teman untuk mabar</div>
    </div>
  </div>
</div>
<script>
var TANGGA = { 4:14, 9:31, 20:38, 28:84, 40:59, 51:67, 63:81, 71:91 };
var ULAR = { 17:7, 54:34, 62:19, 64:60, 87:24, 93:73, 95:75, 99:78 };
var BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
];
var brokerIdx = 0, ws = null, pingTimer = null, subReady = false;
var myId = 'u_' + Math.random().toString(36).slice(2, 8);
var myName = 'Pemain', mySlot = 0, roomCode = '', topic = '';
var names = ['', ''], pos = [1, 1], giliran = 0, selesai = false;

function mStr(s) {
  var b = new TextEncoder().encode(s);
  return [(b.length >> 8) & 255, b.length & 255].concat(Array.from(b));
}
function pktConnect(cid) {
  var vh = mStr('MQTT').concat([4, 2, 0, 45]);
  var pl = mStr(cid);
  return new Uint8Array([0x10, vh.length + pl.length].concat(vh, pl));
}
function pktSub(t) {
  var pl = [0, 1].concat(mStr(t), [0]);
  return new Uint8Array([0x82, pl.length].concat(pl));
}
function pktPub(t, msg) {
  var vh = mStr(t);
  var mb = Array.from(new TextEncoder().encode(msg));
  var rem = vh.length + mb.length;
  var lenBytes = [];
  var x = rem;
  do { var b = x % 128; x = Math.floor(x / 128); if (x > 0) b |= 128; lenBytes.push(b); } while (x > 0);
  return new Uint8Array([0x30].concat(lenBytes, vh, mb));
}

function posKeXY(num) {
  var idx = Math.max(1, Math.min(100, num)) - 1;
  var r = Math.floor(idx / 10);
  var c = (r % 2 === 0) ? (idx % 10) : (9 - (idx % 10));
  return { x: c * 10 + 5, y: (9 - r) * 10 + 5 };
}

function gambarPapan() {
  var b = document.getElementById('board');
  b.innerHTML = '';
  for (var r = 9; r >= 0; r--) {
    var genap = r % 2 === 0;
    for (var c = 0; c < 10; c++) {
      var num = r * 10 + (genap ? (c + 1) : (10 - c));
      var el = document.createElement('div');
      el.className = num === 100 ? 'ut-cell fin' : ('ut-cell c' + ((r + c) % 5));
      el.textContent = num;
      b.appendChild(el);
    }
  }
  var svg = document.getElementById('svgOverlay');
  var h = '';
  for (var k in TANGGA) {
    var a = posKeXY(Number(k)), z = posKeXY(TANGGA[k]);
    var dx = z.x - a.x, dy = z.y - a.y, len = Math.hypot(dx, dy) || 1;
    var nx = (-dy / len) * 1.4, ny = (dx / len) * 1.4;
    h += '<line x1="' + (a.x + nx) + '" y1="' + (a.y + ny) + '" x2="' + (z.x + nx) + '" y2="' + (z.y + ny) + '" stroke="#92400e" stroke-width="1.3" stroke-linecap="round" opacity="0.88"/>';
    h += '<line x1="' + (a.x - nx) + '" y1="' + (a.y - ny) + '" x2="' + (z.x - nx) + '" y2="' + (z.y - ny) + '" stroke="#92400e" stroke-width="1.3" stroke-linecap="round" opacity="0.88"/>';
    var steps = Math.max(3, Math.floor(len / 5));
    for (var s = 1; s < steps; s++) {
      var t = s / steps;
      var rx = a.x + dx * t, ry = a.y + dy * t;
      h += '<line x1="' + (rx + nx) + '" y1="' + (ry + ny) + '" x2="' + (rx - nx) + '" y2="' + (ry - ny) + '" stroke="#b45309" stroke-width="0.9"/>';
    }
  }
  var warnaUlar = ['#dc2626', '#9333ea', '#059669', '#ea580c'];
  var ui = 0;
  for (var u in ULAR) {
    var a2 = posKeXY(Number(u)), z2 = posKeXY(ULAR[u]);
    var col = warnaUlar[ui++ % warnaUlar.length];
    var mx = (a2.x + z2.x) / 2 + ((ui % 2 === 0) ? 7 : -7);
    var my = (a2.y + z2.y) / 2;
    h += '<path d="M ' + a2.x + ' ' + a2.y + ' Q ' + mx + ' ' + my + ' ' + z2.x + ' ' + z2.y + '" fill="none" stroke="' + col + '" stroke-width="2.1" stroke-linecap="round" opacity="0.88"/>';
    h += '<circle cx="' + a2.x + '" cy="' + a2.y + '" r="1.9" fill="' + col + '"/>';
  }
  svg.innerHTML = h;
}

function sambungWs(onJoined) {
  if (brokerIdx >= BROKERS.length) {
    document.getElementById('wsState').textContent = 'OFFLINE';
    return;
  }
  document.getElementById('wsState').textContent = 'KONEK...';
  try {
    ws = new WebSocket(BROKERS[brokerIdx], ['mqtt']);
    ws.binaryType = 'arraybuffer';
    ws.onopen = function() {
      ws.send(pktConnect('ut_' + myId));
    };
    ws.onerror = function() {
      brokerIdx++;
      sambungWs(onJoined);
    };
    ws.onmessage = function(ev) {
      var u = new Uint8Array(ev.data);
      var type = u[0] >> 4;
      if (type === 2) {
        ws.send(pktSub(topic));
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(function(){
          if (ws && ws.readyState === 1) ws.send(new Uint8Array([0xC0, 0x00]));
        }, 25000);
      } else if (type === 9) {
        subReady = true;
        document.getElementById('wsState').textContent = 'ONLINE';
        if (onJoined) { onJoined(); onJoined = null; }
      } else if (type === 3) {
        var p = 1, mult = 1, b;
        do { b = u[p++]; mult *= 128; } while (b & 128);
        var tlen = (u[p] << 8) | u[p + 1];
        var raw = new TextDecoder().decode(u.slice(p + 2 + tlen));
        try { terimaPesan(JSON.parse(raw)); } catch {}
      }
    };
  } catch { brokerIdx++; sambungWs(onJoined); }
}

function broadcast(obj) {
  if (ws && ws.readyState === 1 && subReady) {
    try { ws.send(pktPub(topic, JSON.stringify(obj))); } catch {}
  }
}

function terimaPesan(d) {
  if (!d || d.sender === myId) return;
  if (d.type === 'join' && mySlot === 0) {
    names[1] = d.name || 'Pemain 2';
    updateUI(names[1] + ' bergabung ke room!');
    broadcast({ type: 'state', sender: myId, names: names, pos: pos, giliran: giliran, selesai: selesai, info: names[1] + ' siap bermain!' });
    return;
  }
  if (d.type === 'state') {
    if (Array.isArray(d.names)) names = d.names;
    if (Array.isArray(d.pos)) pos = d.pos;
    if (typeof d.giliran === 'number') giliran = d.giliran;
    selesai = !!d.selesai;
    updateUI(d.info || '');
  }
}

function ambilNama() {
  var n = document.getElementById('nameInp').value.trim();
  if (!n) {
    document.getElementById('homeErr').textContent = 'Isi nama dulu sebelum bermain.';
    return '';
  }
  document.getElementById('homeErr').textContent = '';
  return n;
}

function masukGame(kode, slot) {
  roomCode = kode;
  mySlot = slot;
  topic = 'yawazen/ut/' + roomCode;
  document.getElementById('homeView').style.display = 'none';
  document.getElementById('gameView').style.display = 'block';
  document.getElementById('pillTop').textContent = 'ROOM ' + roomCode;
  gambarPapan();
  updateUI(slot === 0 ? ('Room ' + roomCode + ' dibuat · bagikan kode ke teman') : ('Bergabung ke room ' + roomCode + '...'));
  sambungWs(function() {
    if (slot === 1) broadcast({ type: 'join', sender: myId, name: myName });
  });
}

function createRoom() {
  var n = ambilNama();
  if (!n) return;
  myName = n;
  names = [myName, ''];
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var kode = '';
  for (var i = 0; i < 5; i++) kode += chars[Math.floor(Math.random() * chars.length)];
  masukGame(kode, 0);
}

function toggleJoin() {
  var box = document.getElementById('joinBox');
  box.classList.toggle('on');
}

function joinRoom() {
  var n = ambilNama();
  if (!n) return;
  var kode = document.getElementById('roomInp').value.trim().toUpperCase();
  if (!kode || kode.length < 3) {
    document.getElementById('homeErr').textContent = 'Masukkan kode room yang valid.';
    return;
  }
  myName = n;
  names = ['Host', myName];
  masukGame(kode, 1);
}

function updateUI(info) {
  document.getElementById('p1Lbl').textContent = '🔵 ' + (names[0] || 'P1');
  document.getElementById('p2Lbl').textContent = '🔴 ' + (names[1] || 'Menunggu P2...');
  var p1 = posKeXY(pos[0]), p2 = posKeXY(pos[1]);
  var t1 = document.getElementById('tok1'), t2 = document.getElementById('tok2');
  t1.style.left = (p1.x - (pos[0] === pos[1] ? 1.8 : 0)) + '%';
  t1.style.top = p1.y + '%';
  t2.style.left = (p2.x + (pos[0] === pos[1] ? 1.8 : 0)) + '%';
  t2.style.top = p2.y + '%';
  var namaGiliran = names[giliran] || ('P' + (giliran + 1));
  document.getElementById('turnInfo').textContent = selesai
    ? ('Pemenang: ' + (pos[0] === 100 ? (names[0] || 'P1') : (names[1] || 'P2')))
    : ('Giliran: ' + namaGiliran);
  var btn = document.getElementById('rollBtn');
  var adaLawan = !!names[1] && subReady;
  btn.disabled = selesai || (adaLawan && giliran !== mySlot);
  if (info) document.getElementById('log').textContent = info;
}

function kocok() {
  if (selesai) return;
  var dadu = Math.floor(Math.random() * 6) + 1;
  var p = giliran;
  var nama = names[p] || ('P' + (p + 1));
  var lanjut = pos[p] + dadu;
  if (lanjut > 100) lanjut = 100 - (lanjut - 100);
  var ket = nama + ' lempar ' + dadu + ' → ' + lanjut;
  if (TANGGA[lanjut]) { lanjut = TANGGA[lanjut]; ket += ' (naik tangga → ' + lanjut + ')'; }
  else if (ULAR[lanjut]) { lanjut = ULAR[lanjut]; ket += ' (digigit ular → ' + lanjut + ')'; }
  pos[p] = lanjut;
  if (lanjut === 100) {
    selesai = true;
    ket = '🎉 ' + nama + ' MENANG!';
  } else {
    giliran = 1 - giliran;
  }
  updateUI(ket);
  broadcast({ type: 'state', sender: myId, names: names, pos: pos, giliran: giliran, selesai: selesai, info: ket });
}

function resetGame() {
  pos = [1, 1]; giliran = 0; selesai = false;
  var ket = 'Permainan diulang';
  updateUI(ket);
  broadcast({ type: 'state', sender: myId, names: names, pos: pos, giliran: giliran, selesai: selesai, info: ket });
}
</script>
</body>
</html>`

async function run(msg, helper) {
    const defaultName = String(msg.pushName || msg.senderNumber || 'Pemain').slice(0, 18)
    await msg.react('🎲').catch(() => {})
    try {
        const rich = new RichForward(msg.client)
        rich.addHtml(buildHtml(defaultName), {
            trustedSources: ['broker.emqx.io', 'broker.hivemq.com']
        })
        await rich.send(msg.from, { quote: msg.key })
        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('ulartangga', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'ulartangga', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['ulartangga'],
        Alias: ['snakeladder'],
        Category: ['fun'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕦𝕝𝕒𝕣𝕥𝕒𝕟𝕘𝕘𝕒', '', '❓ Memainkan Game Ular Tangga Multiplayer Di Lembar Interaktif.'],
        proses: ['⏳ Sedang Menyiapkan Lobby Ular Tangga, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
