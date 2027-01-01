
import { getGroup, getAllGroups, fetchGroupInfo, updateGroup } from '../../lib/handler/groupfetch.js'
import { daftarPersona, muatPersona, simpanPersona, hapusPersona, slugPersona } from '../../lib/autoai/persona.js'
import { setSemuaGrupAktif, semuaGrupAktif, jumlahGrupAktif } from '../../lib/autoai/setelan.js'
import { apakahDipanggil } from '../../lib/autoai/trigger.js'
import { kosongkanHistory } from '../../lib/autoai/history.js'
import { JEDA_MS } from '../../lib/autoai/listener.js'
import { kirimAIRich } from '../ai/gemini.js'
import { logError } from '../../lib/handler/log.js'

const GARIS = '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌'
const potongKata = (teks, n = 10) => {
    const kata = String(teks ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
    return kata.slice(0, n).join(' ') + (kata.length > n ? ' …' : '')
}

async function run(msg, helper) {
    const pf = String(msg.prefix ?? '.').trim() || '.'
    const args = Array.isArray(msg.args) ? msg.args : []
    const sub = String(args[0] ?? '').toLowerCase()
    const isOwner = msg.isOwner === true
    const senderId = msg.senderLid || msg.senderBare || msg.senderNumber || ''
    const ownerAtauAdmin = isOwner || msg.isAdmin === true
    if (!ownerAtauAdmin) return msg.reply('khusus admin grup')

    if (sub === 'addpersona') {
        const gabung = args.slice(1).join(' ').trim()
        const idx = gabung.indexOf('|')
        if (idx < 1) {
            return msg.reply(`pakai: ${pf}autoai addpersona nama|persona · contoh: ${pf}autoai addpersona hoshino|kamu ai yang manis`)
        }
        let nama
        try {
            nama = slugPersona(gabung.slice(0, idx))
        } catch (err) { logError('autoai', err); nama = '' }
        const isi = gabung.slice(idx + 1).trim()
        if (!nama) return msg.reply('nama persona harus huruf/angka')
        if (!isi) return msg.reply('isi persona Tidak Boleh kosong')
        const lama = muatPersona(nama)
        if (lama.ada && lama.groupJid && lama.groupJid !== msg.from && !isOwner) {
            return msg.reply(`persona "${nama}" Milik Grup Lain, Tidak Bisa ditimpa dari sini`)
        }
        if (lama.ada && lama.creatorLid && lama.creatorLid !== senderId && !isOwner) {
            return msg.reply(`persona "${nama}" dibuat admin lain, Tidak Bisa ditimpa`)
        }
        const r = simpanPersona(nama, isi, { creatorLid: senderId, groupJid: msg.from })
        if (!r.ok) return msg.reply(`gagal simpan · ${r.error}`)
        return msg.reply(`✅ persona "${r.nama}" disimpan`)
    }

    if (sub === 'listpersona') {
        const semua = daftarPersona()
        if (!semua.length) return msg.reply(`belum ada persona · bikin: ${pf}autoai addpersona nama|persona`)
        const baris = [['Persona', 'Potongan Persona']]
        for (const p of semua) {
            const m = muatPersona(p.nama)
            baris.push([p.nama, potongKata(m.isi || '(kosong)')])
        }
        const md = [`| ${baris[0][0]} | ${baris[0][1]} |`, '|---|---|']
            .concat(baris.slice(1).map((b) => `| ${b[0]} | ${b[1]} |`))
            .join('\n')
        try {
            return await kirimAIRich(msg.client, msg.from, md, {
                quoted: msg.key,
                title: `AutoAI · ${baris.length - 1} Persona`
            })
        } catch (err) { logError('autoai', err);
            return msg.reply(md)
        }
    }

    if (sub === 'info') {
        const nama = slugPersona(args.slice(1).join(' '))
        if (!nama) return msg.reply(`contoh: ${pf}autoai info hoshino`)
        const m = muatPersona(nama)
        if (!m.ada) return msg.reply(`persona "${nama}" Tidak Ada · lihat: ${pf}autoai listpersona`)
        const kata = m.isi.split(/\s+/).filter(Boolean)
        const pembuat = m.creatorLid ? String(m.creatorLid).split('@')[0] : '—'
        const isi = m.isi.length > 1500
            ? `${m.isi.slice(0, 1500)}\n\n[… dipotong, total ${m.isi.length} char]`
            : m.isi
        return msg.reply(
            `🧠 persona "${nama}" · ${pembuat}\n`
            + `grup asal ${m.groupJid ? String(m.groupJid).split('@')[0] : 'bebas'} · ${kata.length} kata\n\n`
            + (isi || '(kosong)')
        )
    }

    if (sub === 'delpersona') {
        const nama = slugPersona(args.slice(1).join(' '))
        if (!nama) return msg.reply(`contoh: ${pf}autoai delpersona hoshino`)
        const m = muatPersona(nama)
        if (!m.ada) return msg.reply(`persona "${nama}" Tidak Ada`)
        if (!isOwner && m.groupJid && m.groupJid !== msg.from) {
            return msg.reply(`persona "${nama}" Milik Grup Lain · Hanya Bisa dihapus dari grup asalnya`)
        }
        if (!isOwner && m.creatorLid && m.creatorLid !== senderId) {
            return msg.reply(`persona "${nama}" dibuat admin lain · cuma pembuatnya/owner yang bisa hapus`)
        }
        const r = hapusPersona(nama)
        if (!r.ok) return msg.reply(`gagal hapus · ${r.error}`)
        let dibersihin = 0
        try {
            for (const row of getAllGroups()) {
                const jid = row?.GroupJid ?? row?.groupJid
                if (!jid) continue
                if (slugPersona(row.AutoAIPersona) !== nama) continue
                updateGroup(jid, { AutoAIPersona: '' })
                dibersihin++
            }
        } catch (err) { logError('autoai', err); }
        return msg.reply(`🗑️ persona "${nama}" dihapus${dibersihin ? ` · dicabut dari ${dibersihin} grup` : ''}`)
    }

    if (sub === 'on' || sub === 'off') {
        const v = sub === 'on'
        const modeGlobal = String(args[1] ?? '').toLowerCase() === 'global'
        if (modeGlobal) {
            if (!isOwner) return msg.reply('switch global khusus owner')
            const r = setSemuaGrupAktif(v)
            return msg.reply(`🌐 autoai ${v ? 'on' : 'off'} di semua grup · ${r.jumlah} grup di-update`)
        }
        if (!getGroup(msg.from)) {
            try { await fetchGroupInfo(msg.client, msg.from) } catch (err) { logError('autoai', err); }
        }
        updateGroup(msg.from, { AutoAI: v })
        const namaAktif = slugPersona(getGroup(msg.from)?.AutoAIPersona ?? '')
        if (v && !namaAktif) {
            return msg.reply(`autoai on · persona belum di-set, ai bakal diem · ${pf}autoai setpersona <nama>`)
        }
        if (v && !muatPersona(namaAktif).ada) {
            return msg.reply(`autoai on · file persona "${namaAktif}" Tidak Ada · cek ${pf}autoai listpersona`)
        }
        return msg.reply(`autoai ${v ? 'on' : 'off'}`)
    }

    if (!getGroup(msg.from)) {
        try { await fetchGroupInfo(msg.client, msg.from) } catch (err) { logError('autoai', err); }
    }
    const g = getGroup(msg.from)
    if (!g) return msg.reply('grup belum ke-fetch, coba lagi bentar')

    const statusGrup = () => (g.AutoAI ? 'ON' : 'OFF')

    if (!sub) {
        const semua = daftarPersona()
        const pAktif = slugPersona(g.AutoAIPersona)
        const pAda = pAktif ? muatPersona(pAktif).ada : false
        return msg.reply(
            `🤖 autoai · grup ${statusGrup()} · persona ${pAktif ? `"${pAktif}"${pAda ? '' : ' (filenya ilang)'}` : 'belum di-set'}\n`
            + `${pf}autoai on|off · addpersona nama|persona · setpersona nama\n`
            + `${pf}autoai listpersona · info nama · delpersona · test <teks>`
        )
    }

    if (sub === 'setpersona') {
        const permintaan = args.slice(1).join(' ').trim()
        if (!permintaan) return msg.reply(`contoh: ${pf}autoai setpersona hoshino`)
        if (/[,\n]/.test(permintaan)) {
            return msg.reply(`1 grup Hanya 1 persona · contoh: ${pf}autoai setpersona hoshino`)
        }
        const nama = slugPersona(permintaan)
        if (!nama) return msg.reply('nama persona Tidak Valid')
        if (!muatPersona(nama).ada) {
            return msg.reply(`persona "${nama}" Tidak Ada · cek: ${pf}autoai listpersona`)
        }
        updateGroup(msg.from, { AutoAIPersona: nama })
        return msg.reply(`🤖 persona grup ini: "${nama}"`)
    }

    if (sub === 'test') {
        const teks = args.slice(1).join(' ').trim()
        if (!teks) return msg.reply(`contoh: ${pf}autoai test hoshino, kamu siapa?`)
        const nama = slugPersona(g.AutoAIPersona)
        if (!nama) return msg.reply(`persona grup ini belum di-set · ${pf}autoai setpersona <nama>`)
        if (!muatPersona(nama).ada) return msg.reply(`file persona "${nama}" Tidak Ada`)
        const cek = apakahDipanggil({ text: teks, body: teks, client: msg.client }, nama)
        return msg.reply(
            `🧪 tes "${nama}" · ${cek.dipanggil
                ? `nyaut ✅ (${cek.alasan}${cek.kata ? ` · kata "${cek.kata}"` : ''})`
                : 'Diam, Nama Persona Tidak Terpanggil'}`
        )
    }

    if (sub === 'clearhistory') {
        const namaChat = String(g.Subject ?? '').trim() || msg.from
        const r = kosongkanHistory(namaChat, msg.from)
        if (!r.ok) return msg.reply(`gagal hapus history · ${r.error}`)
        return msg.reply('🧹 history autoai grup ini dikosongin')
    }

    return msg.reply(`subcommand ${sub} Tidak Dikenal · lihat menu: ${pf}autoai`)
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['autoai'],
        Alias: ['agent', 'aiagent'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 autoai',
            '',
            '\u2753 Gunakan ;;autoai <sub command> Untuk Mengatur Persona AI Di Grup'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
