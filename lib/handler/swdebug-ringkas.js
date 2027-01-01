/** swdebug-ringkas.js — ringkas event jadi 1 baris (dipisah biar socket ga berat) */
export function ringkasEvent(ev = {}) {
    const k = ev.key ?? {}
    return {
        waktu: new Date().toISOString().slice(11, 19),
        remoteJid: k.remoteJid ?? '(kosong)',
        fromMe: k.fromMe ?? null,
        id: k.id ?? '',
        participant: k.participant ?? '',
        participantAlt: k.participantAlt ?? '',
        remoteJidAlt: k.remoteJidAlt ?? '',
        stub: ev.messageStubType ?? null,
        pesan: Object.keys(ev.message ?? {}).filter((x) => !/contextInfo|messageContextInfo/.test(x)).join(',') || '(kosong)',
        pushName: ev.pushName ?? ''
    }
}
export default { ringkasEvent }
