import { getGroup, getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

const esc = (v) => String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const ya = (v) => (v ? 'Aktif' : 'Nonaktif')

const jam = (ms) => {
    const t = Number(ms)
    if (!t) return '-'
    return new Date(t).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'long', year: 'numeric' })
}

function kartu(judul, baris) {
    const isi = baris.map(([label, nilai]) => `
      <div class="row"><span class="lbl">${esc(label)}</span><b class="val">${esc(nilai)}</b></div>`).join('')
    return `
  <div class="card">
    <div class="card-head">${esc(judul)}</div>
    ${isi}
  </div>`
}

function kartuTeks(judul, teks) {
    return `
  <div class="card">
    <div class="card-head">${esc(judul)}</div>
    <div class="teks">${esc(teks || 'Tidak Ada Deskripsi')}</div>
  </div>`
}

function halaman({ meta, peserta, grup }) {
    const totalMember = peserta.length
    const admin = peserta.filter((p) => p?.isAdmin || p?.isSuperAdmin).length
    const gs = grup?.GroupSettings ?? {}

    const info = kartu('Info Grup', [
        ['Nama', meta.subject || '-'],
        ['ID Grup', meta.id || '-'],
        ['Pemilik', meta.owner || '-'],
        ['Dibuat', jam(meta.creation)],
        ['Total Member', `${totalMember} Orang`],
        ['Total Admin', `${admin} Orang`]
    ])

    const deskripsi = kartuTeks('Deskripsi', meta.desc)

    const pengaturan = kartu('Pengaturan', [
        ['Hanya Admin', ya(grup?.OnlyAdmin)],
        ['NSFW', ya(grup?.Nsfw)],
        ['Sambutan', ya(grup?.Welcome)],
        ['Perpisahan', ya(grup?.Goodbye)],
        ['Anti Spam', ya(grup?.AntiSpam)],
        ['Anti Tagall', ya(grup?.AntiTagAll)],
        ['Anti Link', ya(grup?.anti?.link?.length)],
        ['Anti Dm Selalu Lihat', ya(grup?.Antidmsg)],
        ['Anti Fwd Selalu Lihat', ya(grup?.Antifmsg)],
        ['Auto AI', ya(grup?.AutoAI)],
        ['Absen', ya(gs.AbsenActive)],
        ['Grup Buka', ya(gs.Open)],
        ['Grup Tutup', ya(gs.Close)]
    ])

    return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
body{margin:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased}
.gs-wrap{padding:14px 12px 18px;display:flex;flex-direction:column;gap:12px;max-width:380px;margin:0 auto}
.gs-title{font-size:18px;font-weight:800;text-align:center;letter-spacing:.3px}
.gs-sub{font-size:11px;color:#64748b;text-align:center;margin-top:2px}
.card{background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.card-head{font-size:12px;font-weight:800;color:#2563eb;padding:10px 14px;border-bottom:1px solid #eef2f7;background:#f8fafc}
.row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 14px;border-bottom:1px solid #eef2f7}
.row:last-child{border-bottom:none}
.lbl{font-size:12px;color:#64748b;flex:0 0 auto}
.val{font-size:12px;font-weight:700;color:#0f172a;text-align:right;word-break:break-word}
.teks{padding:12px 14px;font-size:12px;line-height:1.6;color:#334155;white-space:pre-wrap;word-break:break-word}
</style>
</head>
<body>
<div class="gs-wrap">
  <div>
    <div class="gs-title">${esc(meta.subject || 'Grup')}</div>
    <div class="gs-sub">Status Grup</div>
  </div>
  ${info}
  ${deskripsi}
  ${pengaturan}
</div>
</body>
</html>`.trim()
}

async function run(msg, helper) {
    await msg.react('⏳').catch(() => {})
    try {
        const mentah = await msg.client.group.queryGroupMetadata(msg.from).catch(() => null)
        const meta = mentah
            ? { id: mentah.id ?? msg.from, subject: mentah.subject ?? '', desc: mentah.desc ?? '', owner: String(mentah.owner ?? '').split('@')[0] || '-', creation: mentah.creation }
            : null
        if (!meta) {
            await msg.react('❌').catch(() => {})
            return msg.reply(helper.bukanGrup.join('\n'))
        }

        const peserta = await getGroupParticipants(msg.client, msg.from)
        const grup = getGroup(msg.from) ?? {}

        await msg.client.sendRich(msg.from, [{
            htmlPayload: halaman({ meta, peserta, grup }),
            disableEdit: true
        }], msg.key)

        await msg.react('✅').catch(() => {})
    } catch (err) {
        if (debugAktif()) logError('groupstate', err)
        await msg.react('❌').catch(() => {})
        const alasan = String(err?.message ?? err ?? '').split('\n')[0].slice(0, 160)
        await msg.reply(
            debugAktif()
                ? balasError(msg, 'groupstate', err)
                : [helper.galat[0], alasan || helper.galat[1]].join('\n')
        ).catch(() => {})
    }
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['groupstate'],
        Alias: ['grupstate', 'statusgrup'],
        Category: ['info'],
        Owner: false,
        Admin: false,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '⌘ 𝕘𝕣𝕠𝕦𝕡𝕤𝕥𝕒𝕥𝕖',
            '',
            '❓ Gunakan ;;groupstate Untuk Melihat Status Dan Pengaturan Grup'
        ],
        bukanGrup: ['⚠️ Command Ini Hanya Bisa Dipakai Di Dalam Grup.'],
        proses: ['⏳ Sedang Menyusun Status Grup, Mohon Tunggu Sebentar...'],
        galat: ['⚠️ Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}