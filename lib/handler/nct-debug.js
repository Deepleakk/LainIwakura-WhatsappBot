/**
 * nct-debug.js — penghitung untuk membuktikan apakah server BENAR-BENAR
 * mengirim NCT salt atau tidak (bukan menebak).
 *
 * Dipasang lewat patch:
 *   • PATCH-ZAPO-NCT-DEBUG-mut  → hitung mutation app-state yang masuk ke
 *     handleNctSaltMutation + key apa saja yang dibawa (cari nctSaltSyncAction)
 *   • PATCH-ZAPO-NCT-DEBUG-hs   → hitung history sync notification + apakah
 *     bawa onNctSalt
 */
export function pasangNctDebug() {
    if (globalThis.__NCT_STAT) return false
    globalThis.__NCT_STAT = {
        mulai: Date.now(),
        mutasi: 0,
        nctMutasi: 0,
        keys: new Map(),
        historySync: 0,
        historySalt: 0
    }
    return true
}

export function ringkasanNct() {
    const s = globalThis.__NCT_STAT
    if (!s) return null
    const mencurigakan = [...s.keys.entries()]
        .filter(([k]) => /nct|salt/i.test(k))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
    return {
        menit: Math.round((Date.now() - s.mulai) / 60000),
        mutasi: s.mutasi,
        nctMutasi: s.nctMutasi,
        historySync: s.historySync,
        historySalt: s.historySalt,
        payload: (s.payload ?? []).slice(-8),
        mencurigakan
    }
}
