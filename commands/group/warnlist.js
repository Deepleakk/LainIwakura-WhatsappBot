import { jalankanWarn } from '../../lib/function/warn-aksi.js'
import { balasError, debugAktif, logError } from '../../lib/handler/log.js'

function run(msg, helper) {
    return jalankanWarn(msg, 'daftar')
}

export async function command() {
    const data = {
        Token: 0,
        Name: ['warnlist'],
        Alias: ['listwarn', 'warns'],
        Category: ['group'],
        Owner: false,
        Admin: true,
        Premium: false,
        Active: true,
        onlyGroup: true,
        onlyPrivate: false
    }

    const helper = {
        help: [
            '\u2318 warnlist',
            '',
            '\u2753 Gunakan ;;warnlist Untuk Menampilkan Daftar Peringatan'
        ],
        proses: ['\u23f3 Sedang Memproses, Mohon Tunggu Sebentar...'],
        galat: ['\u26a0\ufe0f Terjadi Kesalahan!', 'Silakan Coba Lagi Nanti.']
    }

    return { data, helper, run: (msg) => run(msg, helper) }
}
