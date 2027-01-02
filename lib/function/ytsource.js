import axios from 'axios'
import { fetchBin } from './fetchbin.js'
import { cariFfmpeg } from './ffbin.js'

const API = 'https://api-cloud.my.id/downloader/youtubev2'

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36'

export function ambilVideoId(sumber) {
    const s = String(sumber ?? '').trim()
    if (!s) return ''
    const pola = [
        /(?:youtu\.be\/)([\w-]{6,})/i,
        /[?&]v=([\w-]{6,})/i,
        /\/shorts\/([\w-]{6,})/i,
        /\/embed\/([\w-]{6,})/i,
        /^([\w-]{11})$/
    ]
    for (const p of pola) {
        const m = p.exec(s)
        if (m) return m[1]
    }
    return ''
}

export function urlVideo(sumber) {
    const id = ambilVideoId(sumber)
    return id ? `https://www.youtube.com/watch?v=${id}` : String(sumber ?? '')
}

export function urlThumbnail(sumber) {
    const id = ambilVideoId(sumber)
    return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null
}

export async function infoVideo(sumber) {
    const url = urlVideo(sumber)
    if (!/^https?:\/\//i.test(url)) throw new Error('link YouTube tidak valid')
    const r = await axios.get(API, {
        params: { url },
        timeout: 60000,
        validateStatus: () => true,
        headers: { 'User-Agent': UA }
    })
    const d = r?.data?.result
    if (!d) {
        const alasan = r?.data?.error || r?.data?.message || `HTTP ${r?.status ?? '?'}`
        throw new Error(`API YouTube: ${alasan}`)
    }
    return d
}

function rapikan(v, id) {
    const penulis = typeof v?.author === 'string' ? v.author : (v?.author?.name ?? '')
    return {
        title: v?.title ?? '',
        videoId: v?.id || v?.videoId || id || '',
        seconds: Number(v?.duration ?? v?.seconds) || 0,
        thumbnail: v?.thumbnail || urlThumbnail(v?.id || v?.videoId || id),
        author: penulis,
        description: v?.description ?? '',
        views: Number(v?.views) || 0,
        url: v?.url || urlVideo(v?.id || v?.videoId || id)
    }
}

export async function cariLagu(query, { limit = 1 } = {}) {
    const teks = String(query ?? '').trim()
    if (!teks) throw new Error('kata kunci kosong')
    const yts = (await import('yt-search')).default
    const hasil = await yts(teks)
    const videos = Array.isArray(hasil?.videos) ? hasil.videos : []
    return videos.slice(0, Math.max(1, limit)).map((v) => rapikan(v, v.videoId))
}

export async function cariVideo(sumber) {
    const id = ambilVideoId(sumber)
    if (!id) throw new Error(`videoId tidak terbaca dari: ${sumber}`)
    const d = await infoVideo(id)
    return rapikan(d, id)
}

export function pilihFormatVideo(info, kualitas) {
    const daftar = (Array.isArray(info?.video_formats) ? info.video_formats : [])
        .filter((f) => f?.downloadUrl)
        .sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0))
    const target = Number(kualitas) || 0
    if (target) {
        const cocok = daftar.find((f) => (Number(f.height) || 0) <= target)
        if (cocok) return cocok
    }
    if (info?.video?.downloadUrl) return info.video
    return daftar[0] ?? null
}

export async function unduhAudio(sumber) {
    const info = await infoVideo(sumber)
    const url = info?.audio?.downloadUrl
    if (!url) throw new Error('audio tidak tersedia dari API')
    const buffer = await fetchBin(url)
    if (!buffer?.length) throw new Error('buffer audio kosong')
    return {
        buffer,
        mimetype: 'audio/mpeg',
        title: info.title ?? '',
        videoId: info.id ?? ambilVideoId(sumber),
        seconds: Number(info.duration) || 0,
        thumbnail: info.thumbnail ?? urlThumbnail(sumber)
    }
}

export async function unduhVideo(sumber, { kualitas } = {}) {
    const info = await infoVideo(sumber)
    const format = pilihFormatVideo(info, kualitas)
    if (!format?.downloadUrl) throw new Error('video tidak tersedia dari API')
    const buffer = await fetchBin(format.downloadUrl)
    if (!buffer?.length) throw new Error('buffer video kosong')
    return {
        buffer,
        mimetype: 'video/mp4',
        title: info.title ?? '',
        videoId: info.id ?? ambilVideoId(sumber),
        seconds: Number(info.duration) || 0,
        thumbnail: info.thumbnail ?? urlThumbnail(sumber),
        kualitas: Number(format.height) || 0
    }
}

export function daftarKualitas(info) {
    return (Array.isArray(info?.video_formats) ? info.video_formats : [])
        .filter((f) => f?.downloadUrl)
        .map((f) => Number(f.height))
        .filter(Boolean)
        .sort((a, b) => b - a)
}

export function infoSumber() {
    return {
        sumber: 'api-cloud.my.id/downloader/youtubev2',
        pencarian: 'yt-search',
        ffmpeg: cariFfmpeg() ?? 'TIDAK ADA',
        ytdlp: 'DIHAPUS'
    }
}