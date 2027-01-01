const HURUF_BESAR = {
    A: '\u{1D538}', B: '\u{1D539}', C: '\u{2102}', D: '\u{1D53B}', E: '\u{1D53C}',
    F: '\u{1D53D}', G: '\u{1D53E}', H: '\u{210D}', I: '\u{1D540}', J: '\u{1D541}',
    K: '\u{1D542}', L: '\u{1D543}', M: '\u{1D544}', N: '\u{2115}', O: '\u{1D546}',
    P: '\u{2119}', Q: '\u{211A}', R: '\u{211D}', S: '\u{1D54A}', T: '\u{1D54B}',
    U: '\u{1D54C}', V: '\u{1D54D}', W: '\u{1D54E}', X: '\u{1D54F}', Y: '\u{1D550}',
    Z: '\u{2124}'
}

const HURUF_KECIL = '\u{1D552}'

export function fontTebal(teks) {
    let hasil = ''
    for (const ch of String(teks ?? '')) {
        if (HURUF_BESAR[ch]) hasil += HURUF_BESAR[ch]
        else if (ch >= 'a' && ch <= 'z') hasil += String.fromCodePoint(HURUF_KECIL.codePointAt(0) + (ch.charCodeAt(0) - 97))
        else hasil += ch
    }
    return hasil
}

export function captionDownloader(nama, baris = []) {
    const isi = (Array.isArray(baris) ? baris : [])
        .filter(([, nilai]) => nilai !== undefined && nilai !== null && String(nilai).trim() !== '')
        .map(([label, nilai]) => `${label}: ${nilai}`)
    return [`\u{2318} ${fontTebal(nama)} ${fontTebal('Downloader')}`, '', ...isi].join('\n')
}

export default { fontTebal, captionDownloader }