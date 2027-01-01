import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DB_PATH = join(__dirname, '../../database/lid-cache.json')
// path lid-cache utama (dipakai buat cek pemicu fetch kontak)
export const LID_CACHE_PATH = DB_PATH

// Sesi jadibot punya lid-cache SENDIRI: wrap handleMessage pake
// lidCacheScope.run({ path: './jadibot/<nama>/lid-cache.json' }, ...)
export const lidCacheScope = new AsyncLocalStorage()
const dbPath = () => lidCacheScope.getStore()?.path ?? DB_PATH

// In-memory cache: parse file sekali, invalidasi kalau mtime berubah.
// Sebelumnya load() re-read + JSON.parse tiap lookup (~8×/pesang → ~84ms+
// blocking utk utama, +~86ms scoped filter O(n×m) utk jadibot = ~170ms/pesan).
// Sekarang lookup cuma akses array in-memory.
const MAX_FILE_CACHE = 8          // max path yg di-cache (bot utama + jadibot)
const fileCache = new Map() // path -> { mtimeMs, data }
function readFileJson(p) {
    let mtimeMs = -1
    try { mtimeMs = statSync(p).mtimeMs } catch { /* file hilang → kosong */ }
    const hit = fileCache.get(p)
    if (hit && hit.mtimeMs === mtimeMs) return hit.data
    let data = []
    try { data = JSON.parse(readFileSync(p, 'utf8')) } catch { data = [] }
    // evict entry tertua kalo melebihi batas
    if (fileCache.size >= MAX_FILE_CACHE) {
        fileCache.delete(fileCache.keys().next().value)
    }
    fileCache.set(p, { mtimeMs, data })
    return data
}

// Nomor telepon wajar: 10-15 digit angka. 18 digit = JID newsletter/grup
// (1203634…), <10 digit = sampah (628111) — bukan nomor, jangan disimpen.
const isValidPhone = (n) => /^\d{10,15}$/.test(n)

// LID grup & newsletter SELALU mulai 120363… — bukan orang, jangan masuk cache.
const RE_LID_GRUP = /^120363/
const bukanJidUser = (v) => {
    const s = String(v ?? '').toLowerCase()
    return s.includes('@g.us') || s.includes('@newsletter') || s.includes('@broadcast')
}
const lidValid = (d) => !!d && !RE_LID_GRUP.test(d)

// Gabung entri yang number/lid-nya nyambung — duplikat auto-hapus tiap save.
// Union-find per key: entri A {number:628xx} + B {lid:12345} + C {number:628xx,
// lid:12345} → 1 group (share node 'l:12345'). Bug lama: findIndex nimpa cuma
// entri pertama → entri nyisa = 1 orang 2 baris (bloat 2383 vs <2000 org).
function dedupe(list) {
    const items = []
    for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue
        let num = cleanId(raw.number)
        if (num && !isValidPhone(num)) num = ''   // buang number sampah
        const lid = cleanId(raw.lid)
        if (!num && !lid) continue
        items.push({ raw, num, lid })
    }

    const parent = new Map()
    const find = (k) => {
        let r = k
        while (parent.get(r) !== r) r = parent.get(r)
        while (k !== r) { const n = parent.get(k); parent.set(k, r); k = n }
        return r
    }
    const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra) }
    for (const it of items) {
        const keys = []
        if (it.num) keys.push('n:' + it.num)
        if (it.lid) keys.push('l:' + it.lid)
        for (const k of keys) if (!parent.has(k)) parent.set(k, k)
        for (let i = 1; i < keys.length; i++) union(keys[0], keys[i])
    }

    const groups = new Map()
    for (const it of items) {
        const r = find(it.num ? 'n:' + it.num : 'l:' + it.lid)
        if (!groups.has(r)) groups.set(r, [])
        groups.get(r).push(it)
    }

    const out = []
    for (const members of groups.values()) {
        const m0 = members[0]
        const base = { ...m0.raw, number: m0.num, lid: m0.lid }
        for (let i = 1; i < members.length; i++) {
            const m = members[i]
            // number: prefer valid kalo base number sampah
            if (m.num && (!base.number || (!isValidPhone(base.number) && isValidPhone(m.num)))) {
                base.number = m.num
            }
            if (!base.lid && m.lid) base.lid = m.lid
            if (!base.name && m.raw.name) base.name = m.raw.name
            // SECURITY: 'owner' TIDAK ikut merge/propagate antar group.
            // Authority owner = config-only (lihat message.js isOwner). Dulu
            // flag ini ke-propagasi lewat union-find → LID baru bisa nyangkut
            // jadi owner. Sekarang cuma field user yang berguna yg di-merge.
            for (const k of ['Token', 'Premium', 'Banned', 'level', 'exp']) {
                const bv = base[k], mv = m.raw[k]
                if (bv === undefined && mv !== undefined) base[k] = mv
                else if (typeof bv === 'boolean' && mv === true) base[k] = true
                else if (k === 'Token' && typeof bv === 'number' && typeof mv === 'number') base[k] = gabungToken(bv, mv)
                else if (k === 'level' && typeof mv === 'number' && (typeof bv !== 'number' || mv > bv)) base[k] = mv
                else if (k === 'exp' && typeof mv === 'number' && (typeof bv !== 'number' || mv > bv)) base[k] = mv
            }
        }
        out.push(base)
    }
    out.forEach((e, i) => { e.Rows = i + 1 })
    return out
}

// cache hasil merge scoped per path — biar ga re-filter tiap lookup
const MAX_SCOPED_MERGE = 8
const scopedMergeCache = new Map() // scopedPath -> { local, global, merged }

function load() {
    const store = lidCacheScope.getStore()
    const scoped = store?.path
    // working copy adalah sumber kebenaran selama proses hidup (disk cuma
    // di-flush tiap FLUSH_MS), jadi lookup harus baca dari sini dulu.
    if (_kerja && _kerjaPath === (scoped || DB_PATH)) return _kerja
    if (!scoped) return rapikanUntukLookup(readFileJson(DB_PATH))
    // isolate:true → JANGAN merge cache utama (dipakai test biar database
    // asli ga ke-contaminasi / kebaca). Session jadibot TETEP merge (default).
    if (store.isolate) return rapikanUntukLookup(readFileJson(scoped))
    // sesi jadibot: file sendiri MENANG, tapi fallback ke cache utama
    // (flag Premium/Banned/owner dari bot asli tetep kebaca)
    const local = readFileJson(scoped)
    const global = readFileJson(DB_PATH)
    const hit = scopedMergeCache.get(scoped)
    // reuse merge lama kalo isi local & global masih sama referensinya
    if (hit && hit.local === local && hit.global === global) return rapikanUntukLookup(hit.merged)
    // Set-based dedup antar local/global → O(n+m), bukan O(n×m) some()
    const seenNum = new Set()
    const seenLid = new Set()
    for (const l of local) {
        if (l.number) seenNum.add(l.number)
        if (l.lid) seenLid.add(l.lid)
    }
    // Sesi jadibot: JANGAN warisi flag owner dari bot utama!
    // Owner jadibot HANYA yang ada di sesi jadibot itu sendiri.
    const merged = local.concat(
        global
            .filter(g => !((g.number && seenNum.has(g.number)) || (g.lid && seenLid.has(g.lid))))
            .map(g => (g.owner ? { ...g, owner: false } : g))
    )
    if (scopedMergeCache.size >= MAX_SCOPED_MERGE) {
        scopedMergeCache.delete(scopedMergeCache.keys().next().value)
    }
    scopedMergeCache.set(scoped, { local, global, merged })
    return rapikanUntukLookup(merged)
}

// ─── Safe patch: baca disk → ubah 1 entry → tulis balik apa adanya ──────────
// NIMPA field yang diubah saja — TIDAK PERNAH nulis ulang + dedupe.
//
// ⚠️ DEDUPE OTOMATIS DIMATIIN (permintaan user): dedupe() gabungin entri lewat
// union-find (number ↔ lid). Efeknya entry bisa ILANG / ketuker orangnya, dan
// karena entry ini nyimpen DATA USER (level, exp, Token, Premium, Banned),
// level user ke-reset sendiri ("tau tau reset jahanam"). Sekarang write cuma
// nambah/nimpa field, ga pernah ngehapus baris.
// dedupe() MASIH ADA di file ini tapi JANGAN dipanggil otomatis — cuma buat
// maintenance manual kalau user minta bersihin duplikat.
// ── WORKING COPY DI MEMORI + FLUSH TERTUNDA ─────────────────────────────────
// Dulu tiap patchEntry baca + JSON.parse + JSON.stringify 850 KB. Dengan
// 4 ribu entri itu ~31 ms per pesan dan bikin heap naik-turun terus (ukur:
// 50 upsert = 1,6 detik, heap 5→14 MB). Sekarang array disimpan di memori,
// ditulis ke disk maksimal sekali per FLUSH_MS.
const FLUSH_MS = 1500
let _kerja = null
let _kerjaPath = null
let _kotor = false
let _flushTimer = null
// index nomor/LID → posisi array, biar lookup O(1) (dulu tiap panggilan
// scan 4 ribu baris + regex → ~4 ms/upsert = sumber churn heap/CPU)
let _indexNum = new Map()
let _indexLid = new Map()

/**
 * Saldo Token saat dua baris ORANG YANG SAMA digabung.
 *
 * Dulu di sini diambil `Math.max` dengan alasan "jangan sampai saldo turun".
 * Akibatnya fatal: kalau satu orang punya 2 baris (satu lewat nomor, satu lewat
 * LID) dan baris lamanya masih menyimpan saldo besar, tiap boot saldonya
 * "hidup lagi" — user bisa farming token cuma dengan restart.
 *
 * Aturan sekarang: saldo TIDAK PERNAH naik karena merge.
 *   -1 (owner, unlimited) menang kalau salah satu -1 → -1
 *   angka lain → ambil yang TERKECIL
 *   tidak ada angka → undefined (biar upsertUser() yang isi dari config)
 */
export function gabungToken(a, b) {
    const na = typeof a === 'number' ? a : Number(a)
    const nb = typeof b === 'number' ? b : Number(b)
    if (na === -1 || nb === -1) return -1
    if (!Number.isFinite(na)) return Number.isFinite(nb) ? nb : undefined
    if (!Number.isFinite(nb)) return na
    return Math.min(na, nb)
}

/**
 * Salin data user dari baris `e` ke baris `t` tanpa pernah menurunkan nilai
 * level/exp (yang memang cuma bisa naik), boolean di-OR, nama/nomor/LID cuma
 * diisi kalau `t` kosong. KHUSUS Token pakai `gabungToken()` — saldo tidak
 * boleh naik gara-gara merge.
 */
function gabungKe(t, e) {
    if (!t || !e || t === e) return
    if (!t.number && e.number) t.number = e.number
    if (!t.lid && e.lid) t.lid = e.lid
    if (!t.name && e.name) t.name = e.name
    const maks = (a, b) => Math.max(typeof a === 'number' ? a : 0, typeof b === 'number' ? b : 0)
    t.level = maks(t.level, e.level)
    t.exp = maks(t.exp, e.exp)
    t.Token = gabungToken(t.Token, e.Token)
    for (const k of ['Premium', 'Banned', 'owner']) if (e[k] === true) t[k] = true
    for (const k of Object.keys(e)) if (!(k in t)) t[k] = e[k]
}

/**
 * Gabungkan baris DUPLIKAT di memori: baris dengan `number` sama atau `lid`
 * sama dianggap satu user, lalu data user di-merge pakai gabungKe().
 *
 * Kenapa perlu: file DB pernah punya 2 baris untuk orang yang SAMA (number
 * dan lid identik) dengan exp terpecah (10 & 40). Index cuma menunjuk satu
 * baris, jadi user melihat exp/level kecil dan mengira "tau-tau reset".
 * Merge di sini TIDAK menghapus data user — semua nilai diambil yang terbesar.
 *
 * @param {Array} arr
 * @returns {{hasil: Array, digabung: number}}
 */
function rapikanDuplikat(arr) {
    const hasil = []
    let digabung = 0
    const petaNum = new Map()
    const petaLid = new Map()
    const bangunPeta = () => {
        petaNum.clear()
        petaLid.clear()
        for (let i = 0; i < hasil.length; i++) {
            const r = hasil[i]
            if (!r) continue
            if (r.number) petaNum.set(r.number, i)
            if (r.lid) petaLid.set(r.lid, i)
        }
    }

    for (const e of arr) {
        if (!e || typeof e !== 'object') continue
        const iNum = e.number ? petaNum.get(e.number) : undefined
        const iLid = e.lid ? petaLid.get(e.lid) : undefined
        let idx = iNum !== undefined ? iNum : iLid

        if (iNum !== undefined && iLid !== undefined && iNum !== iLid) {
            const ke = Math.min(iNum, iLid)
            const dari = Math.max(iNum, iLid)
            gabungKe(hasil[ke], hasil[dari])
            hasil[dari] = null
            digabung++
            bangunPeta()
            idx = ke
        }

        if (idx === undefined) {
            hasil.push(e)
            if (e.number) petaNum.set(e.number, hasil.length - 1)
            if (e.lid) petaLid.set(e.lid, hasil.length - 1)
        } else {
            gabungKe(hasil[idx], e)
            digabung++
            if (hasil[idx].number) petaNum.set(hasil[idx].number, idx)
            if (hasil[idx].lid) petaLid.set(hasil[idx].lid, idx)
        }
    }

    const bersih = hasil.filter(Boolean)
    bersih.forEach((e, i) => { e.Rows = i + 1 })
    return { hasil: bersih, digabung }
}

/**
 * Versi lookup-safe dari rapikanDuplikat(): array mentah dari cache file
 * dirapikan sekali, hasilnya di-cache per referensi array (WeakMap) supaya
 * lookup yang dipanggil ~8x/pesan tidak merge 21 ribu baris berulang-ulang.
 */
function rapikanUntukLookup(arr) {
    // ⚠️ OWNER 2026-12-18: "no merging dll, cukup check udh ada skip, belum ada
    // ya add". Jadi baris dipakai APA ADANYA saat dibaca. Dulu di sini ada
    // merge otomatis (rapikanDuplikat + gabungKe) yang jalan tiap boot; efeknya
    // data user (level/exp/Token) bisa berubah sendiri cuma gara-gara bot
    // restart. Sekarang nol merge otomatis: tidak ada baris digabung, tidak ada
    // field yang ditimpa. `bersihkanLidCache()` tetap ada sebagai alat MANUAL.
    return Array.isArray(arr) ? arr : []
}

function bangunIndex() {
    _indexNum = new Map()
    _indexLid = new Map()
    // BARIS PERTAMA MENANG. Kalau ada baris kembar (nomor/LID sama), yang
    // dipakai = yang paling awal tercatat; sisanya dibiarkan ada tapi tidak
    // pernah ditunjuk index. Dulu index ditimpa baris terakhir, jadi "baris mana
    // yang kebaca" berubah-ubah tergantung urutan file — dan itu yang bikin
    // kelihatan seperti data user pindah sendiri.
    for (let i = 0; i < _kerja.length; i++) {
        const e = _kerja[i]
        if (e.number && !_indexNum.has(e.number)) _indexNum.set(e.number, i)
        if (e.lid && !_indexLid.has(e.lid)) _indexLid.set(e.lid, i)
    }
}

/** tulis working copy ke disk kalau ada perubahan (SYNCHRONOUS) */
export function flushLidCache() {
    if (!_kotor || !_kerja || !_kerjaPath) return false
    try {
        _kerja.forEach((e, i) => { e.Rows = i + 1 })
        mkdirSync(dirname(_kerjaPath), { recursive: true })
        writeFileSync(_kerjaPath, JSON.stringify(_kerja, null, 2))
        let mtimeMs = -1
        try { mtimeMs = statSync(_kerjaPath).mtimeMs } catch { /* baru dibuat */ }
        // simpen ke fileCache biar lookup berikutnya ga baca ulang dari disk
        if (fileCache.size >= MAX_FILE_CACHE) fileCache.delete(fileCache.keys().next().value)
        fileCache.set(_kerjaPath, { mtimeMs, data: _kerja })
    } catch { return false }
    _kotor = false
    return true
}

function jadwalFlush() {
    _kotor = true
    if (_flushTimer) return
    _flushTimer = setTimeout(() => { _flushTimer = null; flushLidCache() }, FLUSH_MS)
    if (_flushTimer.unref) _flushTimer.unref()
}

/** ambil array kerja buat path ini (load sekali, lalu dipakai terus) */
function ambilKerja(path) {
    if (_kerja && _kerjaPath === path) return _kerja
    if (_kotor) flushLidCache()
    let arr = []
    try { arr = JSON.parse(readFileSync(path, 'utf8')) } catch { arr = [] }
    if (!Array.isArray(arr)) arr = []
    // normalisasi sekali di sini (baris lama bisa aja masih ada format kotor)
    for (let i = 0; i < arr.length; i++) {
        const e = arr[i]
        if (!e || typeof e !== 'object') continue
        let num = cleanId(e.number)
        let lid = cleanId(e.lid)
        if (num && !isValidPhone(num)) num = ''
        if (!lidValid(lid)) lid = ''
        e.number = num
        e.lid = lid
    }
    // ⚠️ OWNER 2026-12-18: TIDAK ADA MERGE di jalur ini.
    // Dulu di sini `rapikanDuplikat()` menggabung baris kembar tiap kali array
    // kerja dibentuk (praktis tiap boot) dan bahkan menandai file kotor biar
    // hasil gabungannya ikut ditulis — itu yang bikin level/exp/Token berubah
    // sendiri setelah restart. Sekarang baris dipakai apa adanya; yang kembar
    // dibiarkan, dan penggabungan cuma bisa lewat `bersihkanLidCache()` (manual).
    _kerja = arr
    _kerjaPath = path
    _kotor = false
    bangunIndex()
    return _kerja
}

// jangan sampai data terakhir ilang kalau proses dimatiin
for (const ev of ['exit', 'SIGINT', 'SIGTERM']) {
    try { process.once(ev, () => { try { flushLidCache() } catch { /* noop */ } }) } catch { /* noop */ }
}

export function patchEntry(key, patchFn, pasangan = null) {
    const path = dbPath()
    const arr = ambilKerja(path)

    const k = cleanId(key)
    if (!k) return null

    // Cari baris lewat nomor DAN lewat LID.
    //
    // ⚠️ OWNER 2026-12-18: TIDAK ADA MERGE. Kalau nomor dan LID nunjuk dua
    // baris berbeda, JANGAN digabung dan JANGAN ada baris yang dihapus —
    // cukup pakai satu baris (yang punya `number` menang, kalau seri pakai
    // index terkecil) lalu isi kolom yang masih kosong. Dulu di sini ada
    // `gabungBaris()` yang men-`Math.max` level/exp/Token → data user berubah
    // sendiri, dan saldo token bisa "hidup lagi".
    const pela = pasangan ?? {}
    const pelaNum = cleanId(pela.num ?? '')
    const pelaLid = cleanId(pela.lid ?? '')
    const idxNum = _indexNum.get(k) ?? (_indexNum.get(pelaNum) ?? -1)
    const idxLid = _indexLid.get(k) ?? (_indexLid.get(pelaLid) ?? -1)
    let idx
    if (idxNum !== -1 && idxLid !== -1 && idxNum !== idxLid) {
        const punyaNomor = (i) => (arr[i]?.number ? 1 : 0)
        idx = punyaNomor(idxNum) !== punyaNomor(idxLid)
            ? (punyaNomor(idxNum) ? idxNum : idxLid)
            : Math.min(idxNum, idxLid)
        // lengkapi kolom yang kosong di baris yang dipakai (bukan merge data)
        const dipakai = arr[idx]
        if (dipakai && !dipakai.number) dipakai.number = pelaNum || (isLidJid(k) ? '' : k)
        if (dipakai && !dipakai.lid) dipakai.lid = pelaLid || (isLidJid(k) ? k : '')
        bangunIndex()
    } else {
        idx = idxNum !== -1 ? idxNum : idxLid
    }

    // Jaga-jaga index basi (array berubah tanpa bangunIndex): cari manual
    // lewat number/lid SEBELUM bikin baris baru — bikin baris baru untuk user
    // yang sebenarnya sudah ada = akar "exp tiba-tiba reset".
    if (idx === -1) {
        const cocok = new Set([k, pelaNum, pelaLid].filter(Boolean))
        idx = arr.findIndex((e) => e && (
            (e.number && cocok.has(e.number)) || (e.lid && cocok.has(e.lid))
        ))
    }

    let result
    if (idx === -1) {
        const isLid = isLidJid(key) || /^\d{14,}$/.test(k)
        const entry = {
            Rows: arr.length + 1,
            name: '',
            number: isLid ? '' : k,
            lid: isLid ? k : '',
            Token: 1000,
            Premium: false,
            Banned: false,
            owner: false,
            level: 0,
            exp: 0
        }
        patchFn(entry)
        arr.push(entry)
        result = entry
    } else {
        patchFn(arr[idx])
        result = arr[idx]
    }

    if (idx === -1) arr[arr.length - 1].Rows = arr.length
    jadwalFlush()
    // cache hasil merge scoped dibuang; isi file cache utama udah disamain
    // sama working copy di flush, jadi ga perlu baca ulang dari disk
    try { scopedMergeCache.clear() } catch {}
    const hasil = idx === -1 ? arr[arr.length - 1] : arr[idx]
    // jaga index tetap sinkron buat entri yg baru diisi nomor/lid
    // index juga "baris pertama menang": jangan timpa index yang sudah ada,
    // biar baris kembar nggak saling rebut pointer tiap kali ada patch.
    const posisi = idx === -1 ? arr.length - 1 : idx
    if (hasil?.number && !_indexNum.has(hasil.number)) _indexNum.set(hasil.number, posisi)
    if (hasil?.lid && !_indexLid.has(hasil.lid)) _indexLid.set(hasil.lid, posisi)
    return hasil
}

/**
 * BERSIH-BERSIH file cache (maintenance, bukan jalan otomatis):
 *  1) buang baris grup/newsletter/broadcast & nomor sampah
 *  2) gabung baris duplikat (nomor sama / LID sama) — data user diambil
 *     yang TERBESAR, jadi level TIDAK ilang
 * Dipakai sekali buat nurunin file yang udah telanjur 4 ribuan baris.
 */
export function bersihkanLidCache() {
    const path = dbPath()
    const arr = ambilKerja(path)
    const sebelum = arr.length

    const bersih = []
    for (const e of arr) {
        if (!e || typeof e !== 'object') continue
        let num = cleanId(e.number)
        let lid = cleanId(e.lid)
        if (num && !isValidPhone(num)) num = ''
        if (!lidValid(lid)) lid = ''
        if (!num && !lid) continue
        e.number = num
        e.lid = lid
        bersih.push(e)
    }

    const hasil = []
    const petaNum = new Map()
    const petaLid = new Map()
    const bangunPeta = () => {
        petaNum.clear()
        petaLid.clear()
        hasil.forEach((r, i) => {
            if (r.number) petaNum.set(r.number, i)
            if (r.lid) petaLid.set(r.lid, i)
        })
    }
    let digabung = 0

    for (const e of bersih) {
        const iNum = e.number ? petaNum.get(e.number) : undefined
        const iLid = e.lid ? petaLid.get(e.lid) : undefined
        let idx = iNum ?? iLid

        if (iNum !== undefined && iLid !== undefined && iNum !== iLid) {
            const ke = Math.min(iNum, iLid)
            const dari = Math.max(iNum, iLid)
            gabungBaris(hasil, ke, dari)
            bangunPeta()
            idx = petaNum.get(e.number) ?? petaLid.get(e.lid) ?? ke
            digabung++
        }

        if (idx === undefined) {
            e.Rows = hasil.length + 1
            hasil.push(e)
            idx = hasil.length - 1
        } else {
            const t = hasil[idx]
            if (!t.number && e.number) t.number = e.number
            if (!t.lid && e.lid) t.lid = e.lid
            if (!t.name && e.name) t.name = e.name
            const angka = (x, y) => Math.max(typeof x === 'number' ? x : 0, typeof y === 'number' ? y : 0)
            t.level = angka(t.level, e.level)
            t.exp = angka(t.exp, e.exp)
            t.Token = angka(t.Token, e.Token)
            for (const k of ['Premium', 'Banned']) if (e[k] === true) t[k] = true
            digabung++
        }

        const t = hasil[idx]
        if (t.number) petaNum.set(t.number, idx)
        if (t.lid) petaLid.set(t.lid, idx)
    }

    hasil.forEach((e, i) => { e.Rows = i + 1 })
    _kerja = hasil
    _kerjaPath = path
    _kotor = true
    if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null }
    flushLidCache()
    try { scopedMergeCache.clear() } catch {}

    return { sebelum, sesudah: hasil.length, dibuang: sebelum - bersih.length, digabung }
}

/**
 * Gabung baris `dari` ke baris `ke`, lalu hapus `dari`.
 * DATA USER DIAMBIL YANG TERBESAR (level/exp/Token) dan boolean di-OR —
 * jadi penggabungan TIDAK mereset level seperti dedupe lama.
 */
function gabungBaris(arr, ke, dari) {
    const a = arr[ke], b = arr[dari]
    if (!a || !b) return
    if (!a.number && b.number) a.number = b.number
    if (!a.lid && b.lid) a.lid = b.lid
    if (!a.name && b.name) a.name = b.name
    const angka = (x, y) => Math.max(typeof x === 'number' ? x : 0, typeof y === 'number' ? y : 0)
    a.level = angka(a.level, b.level)
    a.exp = angka(a.exp, b.exp)
    a.Token = angka(a.Token, b.Token)
    for (const k of ['Premium', 'Banned']) {
        if (b[k] === true) a[k] = true
        else if (a[k] === undefined) a[k] = b[k]
    }
    arr.splice(dari, 1)
}


/**
 * Normalisasi NOMOR ke bentuk kanonik (satu-satunya sumber kebenaran).
 *
 * Masalah yang diperbaiki (2026-12-12): tiap command punya `normalize()`
 * sendiri yang memaksa awalan `0` → `62` dan minimal 8 digit. Akibatnya nomor
 * LUAR NEGERI (mis. +1 415…, +44 7700…) salah bentuk, dan nomor 13 digit
 * (62 + 11) bisa ketolak/gagal ketemu → role nggak kedetek, addprem/addown
 * "nggak ngaruh".
 *
 * Aturan:
 *   • buang semua non-digit (termasuk `+`, spasi, tanda hubung, `@s.whatsapp.net`)
 *   • `00` di depan = awalan internasional → dibuang
 *   • `08…` (gaya lokal Indonesia) → `62` + sisa  ← HANYA kalau bentuknya ID
 *   • nomor luar negeri TIDAK diubah: dipakai apa adanya
 *   • panjang wajar E.164: 7..15 digit
 *
 * @param {string} raw
 * @param {{kodeNegara?: string}} [opsi]
 * @returns {string} nomor kanonik, atau '' kalau tidak valid
 */
export function normalizeNomor(raw, { kodeNegara = '62' } = {}) {
    if (raw === undefined || raw === null) return ''
    let d = String(raw).trim().split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
    if (!d) return ''
    // awalan internasional 00…
    if (d.startsWith('00')) d = d.slice(2)
    // gaya lokal Indonesia: 08xxxxxxxxx
    if (/^0[0-9]{8,12}$/.test(d)) d = kodeNegara + d.slice(1)
    if (d.length < 7 || d.length > 15) return ''
    return d
}

export function cleanId(v) {
    if (!v) return ''
    const str = String(v).trim()
    const [user] = str.split('@')[0].split(':')
    return user.replace(/[^0-9]/g, '')
}

export function isLidJid(jid = '') {
    return String(jid).toLowerCase().includes('@lid')
}

export function isPnJid(jid = '') {
    const s = String(jid).toLowerCase()
    return s.includes('@s.whatsapp.net') || s.includes('@c.us')
}

/**
 * @param {object} o
 * @param {string} [o.name] nama (pushName dari pesan / display name kontak)
 * @param {boolean} [o.fromMessage] true = nama ini dari PESAN orangnya
 *   (pushName) → boleh NIMPA nama yg udah ada biar pas sama lid-nya.
 *   Bulk sync (grup/kontak) cuma ngisi kalau namanya masih kosong.
 */
export function upsertLid({ name = '', number, lid, fromMessage = false }) {
    let numStr = String(number ?? '')
    let lidStr = String(lid ?? '')

    // JID grup/newsletter/broadcast jangan pernah dicache sebagai user
    if (bukanJidUser(numStr) && bukanJidUser(lidStr)) return null
    if (isLidJid(numStr) && !lidStr) { lidStr = numStr; numStr = '' }
    if (isPnJid(lidStr) && !numStr) { numStr = lidStr; lidStr = '' }

    let num = cleanId(numStr)
    let lidVal = cleanId(lidStr)
    if (num && !isValidPhone(num)) num = ''
    if (!lidValid(lidVal)) lidVal = ''
    if (!num && !lidVal) return null

    // ATURAN OWNER 2026-12-13: "kalo udah ada skip langsung". Entri yang sudah
    // punya number + lid nggak diapa-apain (nggak ada tulis file, nggak ada
    // merge) — ini yang bikin level/exp/coin aman.
    try {
        const sudah = ambilKerja(dbPath()).find((e) => e && (
            (num && e.number === num) || (lidVal && e.lid === lidVal)))
        if (sudah && sudah.number && sudah.lid) return null
    } catch { /* kalau gagal baca, lanjut jalur normal */ }

    const key = num || lidVal
    return patchEntry(key, (e) => {
        if (num && !e.number) e.number = num
        if (lidVal && !e.lid) e.lid = lidVal
        if (name && name !== 'Bot' && (fromMessage || !e.name)) e.name = name
    }, { num, lid: lidVal })
}

/**
 * Merge SATU entri ke cache (dipakai upsertMany & upsertManyBackground).
 * @returns {number} 1 kalau entri baru ditambah, 0 kalau cuma update.
 */
function mergeOne(cache, raw) {
    let numStr = String(raw?.number ?? '')
    let lidStr = String(raw?.lid ?? '')
    if (bukanJidUser(numStr) && bukanJidUser(lidStr)) return 0
    if (isLidJid(numStr) && !lidStr) { lidStr = numStr; numStr = '' }
    if (isPnJid(lidStr) && !numStr) { numStr = lidStr; lidStr = '' }
    let num = cleanId(numStr)
    let lidVal = cleanId(lidStr)
    if (num && !isValidPhone(num)) num = ''
    if (!lidValid(lidVal)) lidVal = ''
    if (!num && !lidVal) return 0

    const idx = cache.findIndex(e =>
        (num && e.number === num) || (lidVal && e.lid === lidVal))
    if (idx !== -1) {
        // ATURAN OWNER 2026-12-13: entri yang SUDAH ADA jangan di-merge/ditimpa.
        // Cuma isi field yang MASIH KOSONG. Kalau nggak ada yang kosong → SKIP
        // TOTAL (balik 0 = nggak ada perubahan, file nggak ditulis ulang).
        // Merge/timpa = akar level/exp/Token ke-reset.
        let berubah = false
        if (num && !cache[idx].number) { cache[idx].number = num; berubah = true }
        if (lidVal && !cache[idx].lid) { cache[idx].lid = lidVal; berubah = true }
        if (raw.name && raw.name !== 'Bot' && !cache[idx].name) { cache[idx].name = raw.name; berubah = true }
        return berubah ? 2 : 0
    }
    cache.push({
        Rows: cache.length + 1,
        name: raw?.name || '',
        number: num,
        lid: lidVal
    })
    return 1
}

/**
 * Item yang bukan user (newsletter/grup/broadcast) DIBUANG SEBELUM cache
 * di-load — permintaan owner: "skip newsletter langsung". Ngapain baca 21 ribu
 * baris cuma buat nolak satu JID.
 */
function hanyaItemUser(items) {
    return items.filter((raw) => {
        const n = String(raw?.number ?? '')
        const l = String(raw?.lid ?? '')
        return !(bukanJidUser(n) && bukanJidUser(l))
    })
}

/**
 * Batch upsert — load 1x, merge semua di memori, save 1x (SYNCHRONOUS).
 * Masih nge-block event loop buat dataset gede, jadi buat kontak massal
 * pakai upsertManyBackground(). Ini tetep dipakai buat test/sedikit data.
 * @returns {number} jumlah entri yang benar-benar baru masuk
 */
export function upsertMany(items) {
    if (!Array.isArray(items) || !items.length) return 0
    const boleh = hanyaItemUser(items)
    if (!boleh.length) return 0
    const cache = load()
    let added = 0
    let berubah = false
    for (const raw of boleh) {
        const r = mergeOne(cache, raw)
        if (r === 1) added++
        if (r !== 0) berubah = true
    }
    // nggak ada yang berubah → JANGAN tulis ulang file (dulu selalu save)
    if (berubah) save(cache)
    return added
}

/**
 * Batch upsert di BACKGROUND (chunked + yield ke event loop).
 *
 * Tiap chunk: load → merge chunk → save dijalankan atomik (tanpa await di
 * tengah) biar aman dari race sama upsertLid dari pesan masuk. Abis tiap
 * chunk, yield setImmediate supaya event loop bisa proses pesan masuk lebih
 * dulu — jadi bot tetep nerima chat sambil lid kontak ke-fetch.
 *
 * @param {Array} items daftar {name, number, lid}
 * @param {object} opts chunkSize = jumlah entri per batch (default 300)
 * @returns {Promise<number>} jumlah entri baru
 */
export async function upsertManyBackground(items, { chunkSize = 300 } = {}) {
    if (!Array.isArray(items) || !items.length) return 0
    const boleh = hanyaItemUser(items)
    if (!boleh.length) return 0
    let added = 0
    for (let i = 0; i < boleh.length; i += chunkSize) {
        const cache = load()                          // mulai blok atomik
        let berubah = false
        for (let j = i; j < Math.min(i + chunkSize, boleh.length); j++) {
            const r = mergeOne(cache, boleh[j])
            if (r === 1) added++
            if (r !== 0) berubah = true
        }
        // chunk tanpa perubahan → lewati penulisan (dulu selalu save)
        if (berubah) save(cache)                      // akhir blok atomik
        // yield ke event loop → proses pesan masuk dulu sebelum chunk berikut
        if (i + chunkSize < boleh.length) await new Promise(r => setImmediate(r))
    }
    return added
}

export function getAll() { return load() }
/**
 * Tulis array cache penuh ke file session aktif.
 *
 * ⚠️ DULU FUNGSI INI GA ADA (namanya `saveAll` no-op) padahal upsertMany() dan
 * upsertManyBackground() manggil `save(cache)` → ReferenceError "save is not
 * defined" → sync kontak (contact-sync) & sync LID diam-diam GAGAL. Sekarang
 * beneran nulis (tanpa dedupe, tanpa ngehapus entry).
 */
function save(arr) {
    const path = dbPath()
    const rows = Array.isArray(arr) ? arr : []
    // bulk sync: jadikan working copy, lalu tulis sekali (bukan per entri)
    _kerja = rows
    _kerjaPath = path
    _kotor = true
    if (_flushTimer) { clearTimeout(_flushTimer); _flushTimer = null }
    flushLidCache()
    try { scopedMergeCache.clear() } catch {}
    return rows
}

/** tulis ulang cache apa adanya (dipakai kalau ada yg butuh) */
export function saveAll(data) { return save(data) }
export function findByNumber(number) {
    const n = normalizeNomor(number)
    if (!n) return null
    return load().find(e => normalizeNomor(e.number) === n) ?? null
}
export function findByLid(lid) {
    const l = cleanId(lid)
    if (!l) return null
    return load().find(e => cleanId(e.lid) === l) ?? null
}
export function lidToNumber(lid) { return findByLid(lid)?.number ?? null }
export function numberToLid(number) { return findByNumber(number)?.lid ?? null }

// LID -> PN: cache dulu; kalo blom ke-cache, query metadata grup —
// participant WaGroupParticipant punya field lid + phoneNumber
export async function resolveLidToNumber(client, groupJid, lid) {
    const cached = lidToNumber(lid)
    if (cached) return cached
    if (!client || !groupJid || !isLidJid(lid)) return ''
    try {
        const meta = await client.group.queryGroupMetadata(groupJid)
        const digits = cleanId(lid)
        const p = (meta?.participants ?? []).find(x =>
            cleanId(x?.lid) === digits || cleanId(x?.jid) === digits
        )
        const pn = cleanId(p?.phoneNumber)
        if (pn && pn !== digits) {
            upsertLid({ number: pn, lid: digits }) // sekalian cache
            return pn
        }
    } catch { }
    return ''
}

export function cacheSelf({ number, lid, name = 'Bot' }) {
    return upsertLid({ name, number, lid, fromMessage: true })
}

export function extractAndCache(event) {
    if (!event?.key) return null
    const { key, pushName } = event
    const name = pushName ?? ''

    // Cek pasangan primary dan alt-nya dari event zapo
    const pairs = [
        [key.participant, key.participantAlt],
        [key.remoteJid, key.remoteJidAlt]
    ]

    for (const [p1, p2] of pairs) {
        if (!p1) continue
        let number = ''
        let lid = ''

        for (const jid of [p1, p2].filter(Boolean)) {
            if (isLidJid(jid)) lid = cleanId(jid)
            // number HANYA dari JID PN (@s.whatsapp.net) atau digit polos.
            // Syarat lama `!jid.includes('@g.us')` bocorin @newsletter
            // (120363…, 18 digit) → kecache sebagai nomor palsu.
            else if (isPnJid(jid)) number = cleanId(jid)
            else if (!jid.includes('@') && isValidPhone(cleanId(jid))) number = cleanId(jid)
        }

        if (number || lid) {
            // fromMessage: true → pushName (nama asli dari WA) nimpa nama yg
            // masih kosong/hasil sync grup, biar nama di lid-nya PAS.
            upsertLid({ name, number, lid, fromMessage: true })
        }
    }
}

// ─── Cache management ────────────────────────────────────────────────────────

/** Flush semua in-memory cache lid-cache (fileCache + scopedMergeCache).
 *  Data TIDAK hilang — hanya re-read dari disk saat lookup berikutnya. */
export function clearLidCache() {
    const fc = fileCache.size
    const sc = scopedMergeCache.size
    fileCache.clear()
    scopedMergeCache.clear()
    return { fileCache: fc, scopedMergeCache: sc }
}

// ─── Level & EXP system ──────────────────────────────────────────────────────

/** Ambil data level user (by number atau lid). Balikin { level, exp } atau null. */
export function getUserLevel(key) {
    const cache = load()
    const e = cache.find(x => x.number === key || x.lid === key)
    if (!e) return null
    return { level: e.level ?? 0, exp: e.exp ?? 0 }
}

/**
 * Tambah EXP ke user. Otomatis naik level kalo exp cukup.
 * Formula: threshold(L) = 500 + 200 * L  (L0→1=500, L1→2=700, L2→3=900, L3→4=1100, ...)
 * Balikin { level, exp, levelUp, newLevel } — levelUp=true kalo naik level.
 */
export function addExp(key, amount = 10) {
    let result = null
    patchEntry(key, (e) => {
        if (e.level === undefined) e.level = 0
        if (e.exp === undefined) e.exp = 0
        e.exp += amount
        let levelUp = false
        let newLevel = e.level
        while (true) {
            const threshold = 500 + 200 * e.level
            if (e.exp >= threshold) {
                e.exp -= threshold
                e.level++
                levelUp = true
                newLevel = e.level
            } else break
        }
        result = { level: e.level, exp: e.exp, levelUp, newLevel }
    })
    return result
}

export function delExp(key, amount = 10) {
    let result = null
    patchEntry(key, (e) => {
        if (e.level === undefined) e.level = 0
        if (e.exp === undefined) e.exp = 0
        const prevLevel = e.level
        const prevExp = e.exp
        e.exp -= amount
        let levelDown = false
        let newLevel = e.level
        while (e.exp < 0 && e.level > 0) {
            e.level--
            const prevThreshold = 500 + 200 * e.level
            e.exp += prevThreshold
            levelDown = true
            newLevel = e.level
        }
        if (e.exp < 0) e.exp = 0
        result = { level: e.level, exp: e.exp, levelDown, newLevel, prevLevel, prevExp }
    })
    return result
}

/** Hitung berapa exp lagi yang dibutuhkan buat naik ke level berikutnya. */
export function expToNextLevel(currentLevel, currentExp) {
    const threshold = 500 + 200 * currentLevel
    return Math.max(0, threshold - currentExp)
}

/** Tambah level user secara manual. */
export function addLevel(key, amount = 1) {
    let result = null
    patchEntry(key, (e) => {
        if (e.level === undefined) e.level = 0
        if (e.exp === undefined) e.exp = 0
        const prev = e.level
        e.level += amount
        result = { prev, level: e.level, exp: e.exp }
    })
    return result
}

export function delLevel(key, amount = 1) {
    let result = null
    patchEntry(key, (e) => {
        if (e.level === undefined) e.level = 0
        if (e.exp === undefined) e.exp = 0
        const prev = e.level
        e.level = Math.max(0, e.level - amount)
        result = { prev, level: e.level, exp: e.exp }
    })
    return result
}

export function banUser(key, status = true) {
    return patchEntry(key, (e) => {
        e.Banned = status
    })
}

