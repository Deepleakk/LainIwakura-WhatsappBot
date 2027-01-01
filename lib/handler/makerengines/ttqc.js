/**
 * Wrapper tipis ke `lib/media/pure/ttqc.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.ttqc`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeTtqc } from '../../media/pure/ttqc.js'
