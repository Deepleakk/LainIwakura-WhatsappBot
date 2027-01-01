# lib/autoai — engine AutoAI

Semua modul agentic. **Belum** ada plugin command-nya (`.autoai` di category
group masih didesain) — jadi belum aktif di bot. Butuh RESTART kalau nanti
di-wire.

## Modul

| file | isi |
|---|---|
| `agent-promptsystem.md` | system prompt (Agent + aturan + daftar tool) |
| `prompt.js` | perakit prompt: `Promptsystem:` → `persona:` → `prompt:` → `<tool> output:`; `barisChat()` (prefix nama + `(quoted chat: …)` + `[media …]`) |
| `ai.js` | otak: Gemini (`.gemini` scraper) + **vision** (`pilihGambar`, `unduhGambar`) |
| `loopagent.js` | loop tool: AI → eksekusi tag `<terminal>`/`<fetchweb>`/`<commands>`/`<sqlite>`/`<history>` → balik ke AI → stop kalau ga ada tag |
| `history.js` | file `.md` per grup di `history/` (pemisah `---`), trim 60 turn, `bacaTeksHistory` buat tool `<history>`, `teksHistoryChat` buat history INLINE di prompt |
| `persona.js` | `persona/*.txt`, header `persona:` + `creatorLid:` + `groupJid:`, nama spasi → `-` |
| `terminal.js` | bash di workspace: blocklist destruktif/credential, timeout 20 s, output dipotong, ANSI dibuang |
| `fetchweb.js` | fetch web stabil (retry/redirect/charset/SSRF guard, HTML→teks) |
| `sqlite.js` | baca DB read-only whitelist (`crm`, `store`) + `bacaPesanMentah()` (decode proto) |
| `commands.js` | eksekusi command bot (whitelist) → output tetap `command executed` |
| `agent.js` | orkestrator: 1 pesan → persona + path history + loop + simpan turn |
| `trigger.js` | kapan NYAUT: nama persona (1 kata, cocok URUTAN HURUF) · reply bot · tag bot |
| `setelan.js` | switch per grup + `setSemuaGrupAktif()` (on/off global = ubah `AutoAI` SEMUA grup di group.json) |
| `listener.js` | listener pesan masuk: cek syarat → `jalankanAgent` → reply (+ cooldown 8 dtk, maks 20/mnt, guard dobel) |
| `../commands/group/autoai.js` | plugin `.autoai` (on/off/global/addpersona/listpersona/info/setpersona/delpersona/test/clearhistory) — **admin only**, global owner; prefix di teks bantuan ikut `msg.prefix` (dinamis) |

## Bentuk prompt (1 kali panggilan AI)

```
Promptsystem:  ← isi agent-promptsystem.md (role, rules, tools, format)
…
persona (shinobu-uzuki):
…
prompt:
Budi: shino, kamu siapa?
history: lib/autoai/history/<grup>.md   ← catatan (path file)
chat: ✨ Lain Iwakura Contributor
waktu: Jumat, 23 Oktober 2026 pukul 15.28 WIB

(history chat …):          ← history obrolan INLINE (SEBELUM pesan terbaru, sebelum tools)
Budi: halo
Agent: Halo Budi!

<tool> output:             ← muncul di langkah berikutnya kalau AI panggil tool
```

History sengaja ditaruh **paling bawah sebelum tools** biar model lihat obrolan
terakhir dulu; file `.md` tetep arsip lengkap (bisa dibaca lewat `<history>N</history>`).

## Alur 1 pesan

```
msg masuk
  → agent.jalankanAgent({ msg, nama: namaGrup, jid, personaNama })
      system   = agent-promptsystem.md
      persona  = persona/<personaNama>.txt   (dari group.json → AutoAIPersona)
      prompt   = "Budi: (quoted chat: Ani · \"...\")\\n<cara looping di js?>"
      catatan  = "history: …/learntocode.md" + "chat: Learn To Code" + "waktu: Jumat, 23 Oktober 2026 pukul 15.28 WIB"
      loop     = loopagent(ai = tanyaAI(gemini), handlers = petaHandler(msg))
      simpan   = history.tambahTurn(nama, jid, { user, agent })   ← cuma kalau AutoAI on
  → plugin kirim `balasan` ke chat
```

**Tidak ada injeksi isi history** — AI cuma dikasih *path*, dia baca sendiri
pake `<history>N</history>`. Jadi history grup A ga bakal kecampur ke grup B.

## Listener (pesan masuk → nyaut)

`lib/handler/message-handler.js` manggil `tanganiAutoAI(msg)` tiap pesan grup
non-command (fire-and-forget). Balasan dikirim sebagai **AIRich** (sama kayak
`.gemini`, `kirimAIRich`) + typing indicator, fallback chat biasa kalau AIRich
gagal. Balasan ikut dicatat ke **log chat** (header `AutoAI` + nama persona +
list tool yg dipake). Syarat nyaut ada di `listener.js`:
autoai on (grup/global) · persona ada · kepanggil (nama/reply/tag) · ga kena
jeda 8 dtk & maks 20/menit per chat. AI error → diem (log).

## Contoh wiring plugin (nanti)

```js
import { jalankanAgent } from '../../lib/autoai/agent.js'
import { pilihGambar, unduhGambar } from '../../lib/autoai/ai.js'

// di dalam run(msg), cuma kalau group.AutoAI === true
const targetGambar = pilihGambar(msg.quoted) || pilihGambar(msg)
let gambar = null
if (targetGambar) {
    const unduh = await unduhGambar(targetGambar)
    if (unduh.ok) gambar = unduh.buffer
}
const hasil = await jalankanAgent({
    msg,
    nama: msg.chatName ?? msg.from,        // nama grup → nama file history
    jid: msg.from,
    personaNama: group.AutoAIPersona || '', // dari group.json
    gambar
})
if (hasil.ok) await msg.reply(hasil.balasan)   // atau AIRich
else await msg.reply(`❌ AutoAI: ${hasil.error}`)
```

## Kapan autoai NYAUT (`trigger.js`)

1. **Nama persona dipanggil dalam 1 kata** — dicocokkan per **URUTAN HURUF**
   (kata harus muncul berurutan di nama = substring), min 3 huruf.
   Persona `shinobu` → `shino` ✓ `shin` ✓ `nobu` ✓ `hino` ✓ `shinobu` ✓
   — tapi `shnu` ✗ (ga berurutan) & `shinobux` ✗ (kepanjangan).
2. **User nge-reply pesan bot** — `quoted.key.fromMe`, atau participant/sender
   quoted = PN/LID bot (di grup pesan bot kadang dikirim pake LID jadi `fromMe`
   false; pencocokan pake `cleanId` biar device suffix `:48` ga bikin gagal).
3. **Bot di-tag** (mention di contextInfo, PN atau LID; LID fallback ke
   `lid-cache` kalau `credentials.meLid` kosong).

**Pesan dari akun bot sendiri (`fromMe`) tetap direspon** — owner ngetik pake
akun bot. Anti-loop: id pesan yg dikirim bot dicatet di outbox (`TTL` 5 menit),
jadi echo balasan autoai sendiri di-skip (`alasan: 'balasan-bot'`).

Tidak ada mode "lanjut ngobrol otomatis" — dulu ada thread 5 menit, tapi bikin
persona nyaut pesan yg ga manggil nama ("bentar gw fix dulu") → **dihapus**.

Teks yg dicek: `msg.text`/`msg.body` (caption/media juga masuk karena handler
naruh teks di body). Nama persona = `group.json` → `AutoAIPersona`.

**1 grup = 1 persona AKTIF** (`AutoAIPersona`, dipilih `.autoai setpersona`).
File persona boleh banyak di `persona/`, tapi tiap grup cuma make satu dan
setting-nya sendiri-sendiri — jadi antar grup ga bakal nabrak.

## Config

- `database/group.json` → `AutoAI` (on/off) + `AutoAIPersona` (nama file persona)
- `.autoai on global` / `off global` (owner) → set `AutoAI` di **SEMUA grup** (group.json, sekali tulis). **config.json ga disentuh.**
- `config.json` → `ConfigBot.Bot.Name` (cuma buat label bot)
- Persona: `lib/autoai/persona/<nama>.txt` (`.autoai addpersona <nama>|<persona>`) — header
  nyimpen `creatorLid` + `groupJid`; **cuma bisa dihapus/ditimpa dari grup asalnya**,
  grup lain tetep bisa pake (`setpersona`). Aktif cuma 1 per grup.
- History: `lib/autoai/history/<namagrub>.md`

## Tes

Semua di `agent-helper/mock-autoai-*.test.mjs`:
prompt 35 · sqlite 48 · ai 29 · history 52 · persona 32 · terminal 52 ·
commands 40 · loopagent 38 · agent 41 · fetchweb 103 · trigger 35 ·
autoai command 40 · listener 33.
