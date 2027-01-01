/**
 * Wrapper tipis ke `lib/media/pure/igqc.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.igqc`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeIgQc } from '../../media/pure/igqc.js'
