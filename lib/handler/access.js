/**
 * access.js — aturan akses bot (mode global + onlyadmin grup).
 *
 * Mode global (config.json → ConfigBot.Settings.Mode):
 *   public          → semua orang
 *   self            → owner saja
 *   admin           → owner + admin grup (mode lama)
 *   premium         → owner + user premium (mode lama)
 *   admin-premium   → owner + admin ATAU premium (mode lama)
 *   selfadmin       → owner + admin grup
 *   selfprem        → owner + premium
 *   selfadminprem   → owner + admin grup ATAU premium
 */
export const MODE_VALID = [
    'public', 'self', 'admin', 'premium', 'admin-premium',
    'selfadmin', 'selfprem', 'selfadminprem'
]

/** mode yang butuh status admin grup dicek live */
export const MODE_BUTUH_ADMIN = ['admin', 'admin-premium', 'selfadmin', 'selfadminprem']

/** mode yang butuh status premium (biar ga query sia-sia) */
export const MODE_BUTUH_PREMIUM = ['premium', 'admin-premium', 'selfprem', 'selfadminprem']

export function modeBoleh(mode, msg = {}) {
    if (msg.isOwner) return true
    switch (String(mode ?? 'self')) {
        case 'public': return true
        case 'self': return false
        case 'admin': return msg.isAdmin === true
        case 'premium': return msg.isPremium === true
        case 'admin-premium': return msg.isAdmin === true || msg.isPremium === true
        case 'selfadmin': return msg.isAdmin === true
        case 'selfprem': return msg.isPremium === true
        case 'selfadminprem': return msg.isAdmin === true || msg.isPremium === true
        default: return false
    }
}

/** grup OnlyAdmin aktif & pengirim bukan admin → tolak (owner tetap boleh) */
export function onlyAdminBlokir(g, msg) {
    if (!msg?.isGroup || msg?.isOwner) return false
    return g?.OnlyAdmin === true && msg.isAdmin !== true
}

export default { MODE_VALID, MODE_BUTUH_ADMIN, MODE_BUTUH_PREMIUM, modeBoleh, onlyAdminBlokir }
