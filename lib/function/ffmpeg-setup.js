/**
 * ffmpeg-setup.js — nyetel path ffmpeg/ffprobe buat fluent-ffmpeg.
 *
 * Semua pencarian + reparasi binary-nya ada di `ffbin.js` (satu tempat):
 * server panel biasanya kena `spawn ffmpeg ENOENT` karena (a) postinstall
 * `ffmpeg-static` di-skip, atau (b) symlink `.ffbin` nunjuk path mesin dev.
 *
 * Import module ini SEBELUM pakai fluent-ffmpeg / wa-sticker-formatter video.
 *
 * PENTING ffprobe: tanpa di-set, `ffmpeg.ffprobe()` gagal "Cannot find ffprobe"
 * secara SENYAP kalau pemanggilnya pakai try/catch — akibatnya durasi media
 * jatuh ke default (pernah bikin `seconds` audio stiker jadi 1 dtk).
 */
import ffmpeg from 'fluent-ffmpeg'
import { siapkanFfmpeg } from './ffbin.js'

const { ffmpegPath, ffprobePath } = siapkanFfmpeg()

if (ffmpegPath) ffmpeg.setFfmpegPath(ffmpegPath)
if (ffprobePath) ffmpeg.setFfprobePath(ffprobePath)

export { ffmpeg, ffmpegPath, ffprobePath }
export default ffmpeg
