import { getUser } from '../../lib/handler/fetchuser.js'
import { cleanId, findByLid, findByNumber, isLidJid, numberToLid, resolveLidToNumber } from '../../lib/handler/lid-cache.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'
import { getGroup, isGroupAdmin } from '../../lib/handler/groupfetch.js'
import { expToNextLevel, getUserLevel } from '../../lib/handler/lid-cache.js'
import { formatKoin, getKoin } from '../../lib/function/koin.js'
import { fetchBinary } from '../../lib/function/net-v4.js'

const yn = (v) => (v ? '✅' : '❌')

const esc = (v) => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function normalize(raw) {
    let d = String(raw ?? '').replace(/[^0-9]/g, '')
    if (d.startsWith('0')) d = '62' + d.slice(1)
    return d.length >= 8 ? d : ''
}

function deviceIdFromJid(jid) {
    const m = /^(\d+):(\d+)@/.exec(String(jid ?? ''))
    return m ? m[2] : ''
}

const meJidSafe = (msg) => String(msg?.client?.auth?.credentials?.meJid ?? '')

function kartuProfil({ avatar = '', nama = '', nomor = '', baris = [], sumber = '' } = {}) {
    const namaTampil = String(nama ?? '').trim()
    const pakaiNama = namaTampil && namaTampil !== '-' && namaTampil !== String(nomor ?? '')
    const judul = pakaiNama ? esc(namaTampil) : esc(nomor ? `+${nomor}` : '-')
    const sub = pakaiNama && nomor ? `+${esc(nomor)}` : (sumber ? esc(sumber) : '')

    const IKON_COPY = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg>'

    const isiBaris = baris.map(([label, nilai], i) => {
        const akhir = i === baris.length - 1
        return `
    <div class="row${akhir ? ' last' : ''}">
      <div class="txt"><span class="lbl">${esc(label)}:</span> <b class="val">${esc(nilai)}</b></div>
      <button class="cpy" onclick="pfCopy(this)" data-v="${esc(nilai)}" aria-label="copy">${IKON_COPY}</button>
    </div>`
    }).join('')

    return `<style>
*{box-sizing:border-box}
body{margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased}
.pf-wrap{padding:52px 12px 14px;display:flex;justify-content:center}
.pf-card{position:relative;width:100%;max-width:360px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:0 0 6px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.pf-ava{position:absolute;top:0;left:50%;transform:translate(-50%,-50%);width:84px;height:84px;border-radius:50%;overflow:hidden;background:#f1f5f9;border:3px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,.10);display:flex;align-items:center;justify-content:center}
.pf-ava img{width:100%;height:100%;object-fit:cover;display:block}
.pf-ava .kosong{font-size:26px;font-weight:800;color:#94a3b8}
.pf-idn{padding:52px 16px 10px;text-align:center}
.pf-nama{font-size:15px;font-weight:800;color:#0f172a;line-height:1.3;word-break:break-word}
.pf-sub{font-size:11px;color:#94a3b8;margin-top:2px}
.pf-sep{height:1px;background:#eef2f7;margin:0 16px}
.row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 16px;border-bottom:1px solid #eef2f7}
.row.last{border-bottom:none}
.txt{flex:1 1 auto;min-width:0;font-size:12px;color:#0f172a;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lbl{color:#64748b}
.val{font-weight:700;color:#0f172a}
.cpy{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;color:#2563eb;background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;padding:0;cursor:pointer}
.cpy:active{background:#eff6ff}
.cpy.ok{color:#15803d;border-color:#86efac;background:#f0fdf4}
</style>
<body>
<div class="pf-wrap">
  <div class="pf-card">
    <div class="pf-ava">${avatar ? `<img src="${avatar}" alt="">` : '<div class="kosong">👤</div>'}</div>
    <div class="pf-idn">
      <div class="pf-nama">${judul}</div>
      ${sub ? `<div class="pf-sub">${sub}</div>` : ''}
    </div>
    <div class="pf-sep"></div>${isiBaris}
  </div>
</div>
<script>
function pfCopy(btn){
  var v = btn.getAttribute('data-v') || '';
  function kasihTau(){ btn.classList.add('ok'); setTimeout(function(){ btn.classList.remove('ok'); }, 1000); }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(v).then(kasihTau, function(){ pfFallback(); }); return; }
  } catch(e){}
  pfFallback();
  function pfFallback(){
    try {
      var t = document.createElement('textarea');
      t.value = v; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); document.execCommand('copy'); document.body.removeChild(t); kasihTau();
    } catch(e){}
  }
}
</script>
</body>`
}

async function tentukanTarget(msg) {
    let number = ''
    let lid = ''
    let source = 'diri sendiri'

    const rawArg = String(msg.args?.[0] ?? '').trim()
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0]
    const targetJid = mentioned || (msg.quoted?.sender ?? '')

    if (targetJid) {
        source = mentioned ? 'tag' : 'reply'
        if (isLidJid(targetJid)) {
            lid = cleanId(targetJid)
            number = findByLid(lid)?.number || ''
            if (!number && msg.isGroup) number = normalize(await resolveLidToNumber(msg.client, msg.from, targetJid))
        } else {
            number = normalize(targetJid)
            lid = findByNumber(number)?.lid || ''
        }
    } else if (rawArg) {
        const digits = rawArg.replace(/[^0-9]/g, '')
        source = 'nomor'
        if (digits.length >= 14) {
            lid = digits
            number = findByLid(lid)?.number || ''
        } else {
            number = normalize(rawArg)
            lid = findByNumber(number)?.lid || ''
        }
    } else {
        number = msg.senderNumber || ''
        lid = msg.senderLid || numberToLid(number) || ''
    }

    return { number, lid, source, targetJid }
}

async function ambilAvatar(msg, { targetJid, isSelf, lid, number }) {
    try {
        const jidFoto = targetJid || (isSelf
            ? (msg.senderLid ? `${cleanId(msg.senderLid)}@lid` : meJidSafe(msg))
            : (lid ? `${lid}@lid` : `${number}@s.whatsapp.net`))

        let hasilFoto = null
        for (const tipe of ['image', 'preview']) {
            try {
                hasilFoto = await msg.client.profile?.getProfilePicture?.(jidFoto, tipe)
            } catch {
                hasilFoto = null
            }
            if (hasilFoto) break
        }

        const urlFoto = typeof hasilFoto === 'string' ? hasilFoto : (hasilFoto?.url ?? '')
        if (!urlFoto) return ''
        if (urlFoto.startsWith('data:')) return urlFoto

        const buf = await fetchBinary(urlFoto).catch(() => null)
        return buf?.length ? `data:image/jpeg;base64,${Buffer.from(buf).toString('base64')}` : ''
    } catch {
        return ''
    }
}

function susunBaris({ msg, number, lid, fullJid, name, role, isOwner, isAdmin, e, level, exp, expNext, koinUser, deviceId, isSelf }) {
    const baris = [
        ['Nomor', number ? `+${number}` : '-'],
        ['LID', lid || '-'],
        ['JID', fullJid],
        ['Nama', name],
        ['Role', role],
        ['Level', expNext ? `${level} · ${exp}/${expNext} Exp` : String(level)],
        ['Koin', formatKoin(koinUser)],
        ['Token', String(e?.Token ?? 0)],
        ['Premium', yn(e?.Premium === true)],
        ['Owner', yn(isOwner)],
        ['Admin', msg.isGroup ? yn(isAdmin) : '-'],
        ['Status', e?.Banned === true ? 'Banned' : 'Aktif']
    ]

    if (msg.isGroup) {
        const g = getGroup(msg.from)
        baris.push(['Grup', g?.Subject || '-'])
        baris.push(['Member', String(g?.Size ?? '?')])
        baris.push(['Mode', String(g?.AddressingMode || '?')])
    }

    try {
        const rodAktif = String(e?.rod ?? (e?.owner === true ? 'devrod' : 'kayu-butut'))
        const umpanAktif = String(e?.bait ?? (e?.owner === true ? 'devbait' : '-'))
        const stokUmpan = (e?.umpan && typeof e.umpan === 'object')
            ? Object.entries(e.umpan).filter(([, n]) => Number(n) > 0).map(([n, j]) => `${n} ${j}`).join(', ')
            : ''
        baris.push(['Rod', rodAktif])
        baris.push(['Umpan', umpanAktif])
        if (stokUmpan) baris.push(['Stok Umpan', stokUmpan])
    } catch {}

    if (isSelf && deviceId) baris.push(['Device', deviceId])
    return baris
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const { number, lid, source, targetJid } = await tentukanTarget(msg)
        const isSelf = source === 'diri sendiri'
        const e = number ? getUser(number) : null
        const name = e?.name || findByLid(lid)?.name || findByNumber(number)?.name || msg.pushName || '-'

        const isOwner = !!(e?.owner === true) || (isSelf && msg.isOwner)
        let isAdmin = false
        if (msg.isGroup) {
            const checkLid = isSelf ? msg.senderLid : lid
            const checkBare = isSelf ? msg.senderBare : (number || lid)
            if (checkLid || checkBare) {
                isAdmin = await isGroupAdmin(msg.client, msg.from, checkLid, checkBare).catch(() => false)
            }
        }
        const role = isOwner ? 'Owner' : (isAdmin ? 'Admin Grup' : (e?.Premium ? 'Premium' : 'User'))

        const meJid = msg.client?.auth?.credentials?.meJid || ''
        const deviceId = isSelf ? deviceIdFromJid(meJid) : ''
        const fullJid = isSelf && meJid ? meJid : (lid ? `${lid}@lid` : (number ? `${number}@s.whatsapp.net` : '-'))

        let level = 0
        let exp = 0
        try {
            const lv = getUserLevel(lid || number) || {}
            level = Number(lv.level ?? 0)
            exp = Number(lv.exp ?? 0)
        } catch {}
        let expNext = 0
        try {
            expNext = Number(expToNextLevel(level)) || 0
        } catch {}
        let koinUser = 0
        try {
            koinUser = getKoin(number || lid)
        } catch {}

        const avatar = await ambilAvatar(msg, { targetJid, isSelf, lid, number })
        const baris = susunBaris({
            msg, number, lid, fullJid, name, role, isOwner, isAdmin, e,
            level, exp, expNext, koinUser, deviceId, isSelf
        })

        await msg.client.sendRich(msg.from, [{
            htmlPayload: kartuProfil({ avatar, nama: name, nomor: number, baris, sumber: source }),
            disableEdit: true
        }], msg.key)

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('profile', err)
        await msg.react('❌').catch(() => {})
        await msg.reply(balasError(msg, 'profile', err)).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['profile'],
        Alias: ['userinfo', 'me', 'info'],
        Category: ['general'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: false,
        onlyPrivate: false
    }

    const helper = {
        help: ['⌘ 𝕡𝕣𝕠𝕗𝕚𝕝𝕖', '', '❓ Menampilkan Kartu Profil Pengguna Lengkap.'],
        subTarget: ['Contoh: ⌘ Profile — Reply Pesan, Tag, Atau Tulis Nomor.'],
        proses: ['⏳ Sedang Mengambil Data Profil, Mohon Tunggu Sebentar...'],
        selesai: ['✅ Kartu Profil Berhasil Ditampilkan.'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}