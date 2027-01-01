/**
 * meta-proof.js — PROOF (signature + certificate chain) untuk `verificationMetadata`.
 *
 * Dipakai bersama oleh:
 *   • lib/function/messagebuilder.js → AIRich (jalur `sections`, teks/tabel/sheet)
 *   • lib/function/richforward.js       → kartu Muse / rich dokumen / kartu produk
 *
 * Kenapa penting: tanpa proof yang benar, media di kartu rich TIDAK dianggap
 * terverifikasi oleh WhatsApp → thumbnail tidak dirender (gejala: kartu muncul
 * tapi gambarnya kosong). Signature RANDOM (yang dulu dibuat AIRich) tidak cukup.
 *
 * Asal nilai: payload klien resmi (tangkapan lapangan). Nilainya statis & dipakai
 * ulang apa adanya. Disimpan di SATU tempat supaya tidak ada versi berbeda.
 */

/** Proof terbaru (MessageBuilder **V4.7**). */
export const META_PROOF = {
    version: 1,
    useCase: 1,
    signature: 'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LVZlcmlmaWNhdGlvblNpZ25hdHVyZS5NZXRhZGF0YaDKWy0Ld0uLkw==',
    certificateChain: [
        'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGFx81NP8jgOMlxnjmG1toDsC5dmoH9rgk4RlU7Cb5AUFsP1vCgHQzAlENGH0Ymz9kxDNZIAMvdaT9OSpEcJk0OEDXl0MKSmqzPtmzxIlGHeTqnbfSZGovJGG/VJRZ5H9C3y758UR',
        'TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC43LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGHzHj3uaeyDDJWIpWzhUEODnWOCCq2QOEB0CGJE/UGBAt5G4HA3WWwf4v5RHCMz+wjGWnZgzGTc4Y7I9OVVQlK9git+TdStgyWNzxQASjZHTOYavM6TcsJ5JEUmGo+ny1hgzbl9CHvpLzcxhNb+ikunKu0dn3g5teV0osNaX2Tf5oEI06zRA+JIDpsZq616ORJkOm4LT2YQH6R9dIe3OQNpCETi9dZVhykQDzlQMCaduinADq06us'
    ]
}

/** messageSecret dari payload sumber. */
export const META_MESSAGE_SECRET = 'Te3+qURngxgg83qrOBxhr2bxftpDBUJOP2S8MjGSz+g='

/** botJid yang tertulis di contextInfo payload sumber. */
export const META_BOT_JID = '1807055946647697@bot'

export default { META_PROOF, META_MESSAGE_SECRET, META_BOT_JID }
