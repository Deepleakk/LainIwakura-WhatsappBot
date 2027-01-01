/**
 * Wrapper tipis ke `lib/media/pure/igimg.js`.
 *
 * Logika render ada di pure module (dipanggil child pool lewat op `maker.igimg`).
 * File ini dipertahankan biar jalur lama (`media-jalan`/import langsung) tetap jalan.
 */
export { makeIgImg } from '../../media/pure/igimg.js'
