import { getGroupParticipants } from '../../lib/handler/groupfetch.js'
import { resolveTargets } from '../../lib/handler/gctarget.js'
import { cleanId } from '../../lib/handler/lid-cache.js'
import { namaPeserta, pesertaUntukTag } from './mention.js'

export function pilihAcak(daftar) {
    const isi = Array.isArray(daftar) ? daftar.filter(Boolean) : []
    if (!isi.length) return null
    return isi[Math.floor(Math.random() * isi.length)]
}

export function persenAcak() {
    return Math.floor(Math.random() * 100) + 1
}

export async function daftarAnggota(msg) {
    const parts = await getGroupParticipants(msg.client, msg.from)
    if (!Array.isArray(parts) || !parts.length) return []
    return pesertaUntukTag(parts).filter((t) => t.jid)
}

export async function anggotaAcak(msg) {
    const daftar = await daftarAnggota(msg)
    if (!daftar.length) return null
    return pilihAcak(daftar)
}

export function sebut(t) {
    if (!t) return ''
    return `${t.mention} (${t.nama})`
}

export function tierCinta(persen) {
    if (persen <= 10) return 'Yahh Kurang Serasi Nih, Semoga Betah Aja Ya'
    if (persen <= 25) return 'Masih Jauh Dari Kata Cocok, Tapi Bisa Diusahakan'
    if (persen <= 40) return 'Lumayan, Ada Sedikit Kecocokan Di Antara Kalian'
    if (persen <= 55) return 'Lagi Di Tahap Saling Mengenal, Jangan Buru Buru'
    if (persen <= 70) return 'Cocok Nih, Bisa Lanjut Ke Tahap Lebih Serius'
    if (persen <= 85) return 'Serasi Banget, Tinggal Tunggu Restu Aja'
    return 'Jodoh Banget Sih Ini, Sudah Takdir Kayaknya'
}

export function labelMutu(persen, kata) {
    const dasar = `${kata} Kamu Hari Ini`
    if (persen <= 15) return `${dasar}: Parah Banget, Mending Rebahan`
    if (persen <= 35) return `${dasar}: Kurang, Perlu Perbaikan`
    if (persen <= 55) return `${dasar}: Sedang, Standar Aja`
    if (persen <= 75) return `${dasar}: Bagus, Ada Peningkatan`
    if (persen <= 90) return `${dasar}: Sangat Bagus, Pertahankan`
    return `${dasar}: Luar Biasa, Nyaris Sempurna`
}

export async function targetAtauDiri(msg) {
    const daftar = msg.isGroup ? await daftarAnggota(msg) : []
    const diri = daftar.find((t) => t.pn && t.pn === cleanId(msg.senderBare)) ?? null
    let jid = ''
    try {
        const hasil = await resolveTargets(msg)
        if (Array.isArray(hasil) && hasil.length) jid = hasil[0]
    } catch {}
    if (!jid) jid = msg.senderBare ? `${cleanId(msg.senderBare)}@s.whatsapp.net` : ''
    const cocok = daftar.find((t) => t.jid === jid || t.pn === cleanId(jid) || t.lid === cleanId(jid))
    return {
        jid,
        mention: cocok?.mention ?? (jid ? `@${cleanId(jid)}` : ''),
        nama: cocok?.nama ?? msg.pushName ?? 'Kamu',
        diri: Boolean(cocok && diri && cocok.jid === diri.jid) || !msg.quoted && !msg.args?.length
    }
}

export function duaTarget(msg) {
    const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid ?? []
    if (mentioned.length >= 2) return mentioned.slice(0, 2)
    if (msg.quoted?.sender && mentioned.length === 1) return [mentioned[0], msg.quoted.sender]
    return null
}

export default { pilihAcak, persenAcak, daftarAnggota, anggotaAcak, sebut, tierCinta, labelMutu, targetAtauDiri, duaTarget, namaPeserta }