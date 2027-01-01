/**
 * lid-sync.js — FETCH SEMUA LID (grup + kontak), bukan nunggu satu-satu.
 *
 * Latar: dulu pemetaan LID↔nomor cuma keisi pas grup di-query / pas nunggu
 * dedupe jalan. User minta diganti: langsung tarik SEMUA orang yg ada di grup
 * + semua kontak ke database/lid-cache.json.
 *
 * Aturan nama (permintaan user):
 *  • Fetch grup/kontak TIDAK selalu dapet nama (nama kontak baru ketahuan pas
 *    orangnya ngechat) → biarin `name: ''` dulu.
 *  • Pas orangnya ngetik, pushName-nya DITIMPA ke entry lid yg sesuai
 *    (lid-cache.upsertLid({ fromMessage: true })) biar namanya PAS.
 *
 * ⚠️ dedupe TIDAK dipakai di sini — entri cuma ditambah/diupdate, ga dihapus,
 *    biar level/exp/Token user ga ilang (lihat catatan di lid-cache.js).
 *
 * Dipanggil: socket.js pas connection open (background).
 */
import { getAllGroups, getGroupParticipants } from './groupfetch.js'
import { upsertLid, upsertManyBackground, getAll, cleanId } from './lid-cache.js'
import { syncContactsFromStore } from './contact-sync.js'
import { logError } from "./log.js"

const sleep = () => new Promise((r) => setImmediate(r))

/** nomor & lid dari satu participant metadata grup (bentuk zapo bisa macem-macem) */
function dariParticipant(p) {
    const jid = String(p?.jid ?? p?.id ?? '')
    const isLid = /@lid$/i.test(jid) || (jid && !jid.includes('@') && cleanId(jid).length > 15)
    const lid = cleanId(p?.lid ?? (isLid ? jid : ''))
    const number = cleanId(p?.phoneNumber ?? p?.number ?? p?.phone ?? p?.pn ?? (jid && !isLid ? jid : ''))
    const name = String(p?.name ?? p?.notify ?? p?.pushName ?? '')
    return { name, number, lid }
}

/**
 * Tarik seluruh anggota SEMUA grup → lid-cache.
 * @param {object} client WaClient
 * @param {object} [opts] { groupsPerYield = 3, onProgress }
 * @returns {Promise<{grup:number, grupOk:number, entri:number, pasangan:number}>}
 */
export async function syncLidFromGroups(client, { onProgress } = {}) {
    const groups = (getAllGroups() ?? []).filter((g) => /@g\.us$/i.test(String(g?.GroupJid ?? '')))
    // grupOk = grup yg datanya KEBACA (ada participant). getGroupParticipants()
    // nelen error jadi array kosong, jadi grup gagal-query kelihatan "kosong".
    let grupOk = 0, kosong = 0, entri = 0, pasangan = 0
    for (const g of groups) {
        const jid = g.GroupJid
        try {
            const parts = await getGroupParticipants(client, jid)   // sekaligus cache LID bawaan
            const items = []
            for (const p of parts ?? []) {
                const it = dariParticipant(p)
                if (!it.number && !it.lid) continue
                if (it.number && it.lid) pasangan++
                items.push(it)
            }
            if (items.length) {
                // bulk: nama cuma ngisi kalau kosong (bukan nimpa)
                entri += await upsertManyBackground(items, { chunkSize: 200 })
                grupOk++
            } else {
                kosong++
            }
            onProgress?.({ jid, anggota: items.length })
        } catch (err) {
            logError('[lidsync] grup gagal', jid, err?.message ?? err)
        }
        await sleep()   // jangan nge-block event loop, pesan masuk tetep jalan
    }
    return { grup: groups.length, grupOk, kosong, entri, pasangan }
}

/**
 * Tarik kontak dari store sqlite (mailbox_contacts) → lid-cache.
 * Nama kontak ikut keisi kalau ADA di store; kalau kosong, nanti ketimpa
 * pas orangnya ngetik (fromMessage).
 */
export async function syncLidFromContacts({ dbPath = './.auth/state.sqlite', session = 'utama', lidCachePath = null } = {}) {
    try {
        syncContactsFromStore(dbPath, { session, lidCachePath })
        return { ok: true }
    } catch (err) {
        logError('[lidsync] kontak gagal:', err?.message ?? err)
        return { ok: false, error: err?.message ?? String(err) }
    }
}

/** grup + kontak sekaligus (dipake socket.js) */
export async function syncLidAll(client, opts = {}) {
    const kelompok = await syncLidFromGroups(client, opts)
    const kontak = await syncLidFromContacts(opts)
    const total = (getAll() ?? []).length
    logError('[lidsync]', JSON.stringify({ ...kelompok, kontak: kontak.ok, total }))
    return { ...kelompok, kontak, total }
}

/** statistik lid-cache (buat .synclid status) */
export function lidStats() {
    const all = getAll() ?? []
    let punyaLid = 0, punyaNomor = 0, adaNama = 0, adaLevel = 0, lengkap = 0
    for (const e of all) {
        const lid = cleanId(e?.lid), num = cleanId(e?.number)
        if (lid) punyaLid++
        if (num) punyaNomor++
        if (e?.name) adaNama++
        if (Number(e?.level) > 0 || Number(e?.exp) > 0) adaLevel++
        if (lid && num) lengkap++
    }
    return { total: all.length, punyaLid, punyaNomor, lengkap, adaNama, adaLevel }
}
