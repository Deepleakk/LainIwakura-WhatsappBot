/**
 * Name: pinterest-dl
 * Creator: Azén
 * Description: Download pin Pinterest (gambar atau video) lewat PinResource API
 * Date: 2026-01-02
 * Tools/Library: Nodejs (axios)
 *
 * Catatan: halaman pin yang di-fetch axios cuma balikin app-shell (data di-render
 * JS), jadi data pin diambil dari endpoint internal `resource/PinResource/get/`
 * (sama seperti pinterest-search.js pakai BaseSearchResource). Butuh cookie dari
 * halaman pin + ID pin NUMERIK (bukan id terenkripsi `e1_...` dari search).
 *
 * Ada 4 bentuk pin:
 *  1. Pin gambar biasa   → `images.orig`
 *  2. Pin video biasa    → `videos.video_list` (biasanya ada V_720P mp4)
 *  3. Idea Pin / Story   → `story_pin_data.pages[]` — tiap page bisa video
 *                          (`page.video.video_list`, sering cuma HLS `.m3u8`)
 *                          dan/atau gambar (`page.image.images`).
 *                          (laporan owner 2 Jan: pin "Fondo de anime" jadi foto
 *                           karena videonya di story_pin_data, bukan di pin.videos)
 *  4. Pin carousel / multi → `carousel_data.carousel_slots[]` — tiap slot
 *                          bisa video (`slot.videos.video_list`, V_720P mp4)
 *                          atau gambar (`slot.images`) → semua dijadikan album.
 *                          (laporan owner 2 Jan: pin `pin.it/kygQHce7q` isinya
 *                           beberapa video+foto tapi cuma keluar foto cover)
 **/

import axios from 'axios'
import { Agent as HttpsAgent } from 'node:https'

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 })
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json, text/javascript, */*, q=0.01',
  'Accept-Language': 'en-US,en;q=0.9',
  'x-requested-with': 'XMLHttpRequest',
  'x-pinterest-appstate': 'active',
  'x-pinterest-pws-handler': 'www/pin/[id].js',
  'x-app-version': 'a406a26'
}

const HTTP_STATUS = {
  200: 'OK',
  301: 'Moved Permanently',
  302: 'Found',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable'
}

/** Ambil ID pin numerik dari URL `/pin/<id>/`, `/pin/<slug>--<id>/`. */
export function ambilIdPin(url) {
  const m = String(url ?? '').match(/\/pin\/(?:[a-z0-9_-]+--)?(\d+)/i)
  return m ? m[1] : null
}

async function resolveUrl(url) {
  if (!/^https?:\/\/pin\.it\//i.test(url)) return url
  const res = await axios.get(url, {
    httpsAgent: AGENT,
    timeout: 15000,
    maxRedirects: 5,
    validateStatus: () => true,
    headers: { 'User-Agent': UA, Accept: 'text/html' }
  })
  return res.request?.res?.responseUrl || res.request?.responseURL || url
}

/** Pilih video terbaik: utamakan MP4 progressive, kalau nggak ada baru HLS (.m3u8). */
function pilihVideo(videoList) {
  const list = Object.entries(videoList || {})
    .map(([key, v]) => ({ key, ...v }))
    .filter((v) => v?.url)
  if (!list.length) return null
  const isHls = (u) => /\.m3u8(\?|$)/i.test(String(u))
  const progresif = list.filter((v) => !isHls(v.url))
  const pilih = progresif.length ? progresif : list
  const skor = (v) => (Number(v.width) || 0) * (Number(v.height) || 0)
  const terbaik = [...pilih].sort((a, b) => skor(b) - skor(a))[0]
  return { ...terbaik, hls: isHls(terbaik.url) }
}

function pilihGambar(images) {
  if (!images || typeof images !== 'object') return null
  const list = Object.values(images).filter((v) => v?.url)
  if (!list.length) return null
  const orig = images.orig
  if (orig?.url) return orig
  return [...list].sort((a, b) => (Number(b.width) || 0) * (Number(b.height) || 0) - (Number(a.width) || 0) * (Number(a.height) || 0))[0]
}

function buatMediaVideo(vid, gambarCadangan) {
  return {
    type: 'video',
    url: vid.url,
    hls: !!vid.hls,
    width: vid.width || null,
    height: vid.height || null,
    duration: vid.duration ? Math.round(Number(vid.duration) / 1000) : null,
    thumbnail: vid.thumbnail || gambarCadangan || null
  }
}

/** Media dari satu halaman/slot (video diutamakan, fallback gambar). */
function mediaDariSlot(slot, gambarCadangan = null) {
  const media = []

  // Slot yang isinya story/idea pin sendiri (punya pages[])
  const pages = Array.isArray(slot?.story_pin_data?.pages) ? slot.story_pin_data.pages : []
  if (pages.length) {
    for (const p of pages) {
      const vid = pilihVideo(p?.video?.video_list)
      const img = pilihGambar(p?.image?.images)?.url || gambarCadangan
      if (vid) media.push(buatMediaVideo(vid, img))
      else if (img) media.push({ type: 'image', url: img })
    }
    return media
  }

  const img = pilihGambar(slot?.images)?.url || gambarCadangan || null
  const vid = pilihVideo(slot?.videos?.video_list)
  if (vid) media.push(buatMediaVideo(vid, img))
  else if (img) media.push({ type: 'image', url: img })
  return media
}

/** Kumpulin semua media pin (gambar, video, Idea Pin multi-page, carousel multi-media). */
function kumpulkanMedia(pin) {
  const media = []
  const orig = pin.images?.orig?.url || null

  // 1. Idea Pin / story pin: halaman-halaman di story_pin_data.pages
  const pages = Array.isArray(pin.story_pin_data?.pages) ? pin.story_pin_data.pages : []
  if (pages.length) {
    media.push(...mediaDariSlot({ story_pin_data: pin.story_pin_data }, orig))
  }

  // 2. Pin carousel / multi-media: semua slot di carousel_data.carousel_slots
  //    (mis. 2 foto + 2 video) → dikirim semua sebagai album, bukan cuma cover.
  const slots = Array.isArray(pin.carousel_data?.carousel_slots) ? pin.carousel_data.carousel_slots : []
  if (!media.length && slots.length) {
    for (const slot of slots) {
      media.push(...mediaDariSlot(slot, orig))
    }
  }

  // 3. Pin video biasa
  if (!media.length && pin.videos?.video_list) {
    const vid = pilihVideo(pin.videos.video_list)
    if (vid) media.push(buatMediaVideo(vid, orig))
  }

  // 4. Pin gambar biasa
  if (!media.length) {
    const img = orig || pilihGambar(pin.images)?.url
    if (img) media.push({ type: 'image', url: img })
  }

  return media
}

export async function dl(url) {
  try {
    const urlFinal = await resolveUrl(String(url ?? '').trim())
    const id = ambilIdPin(urlFinal)
    if (!id) {
      return [
        { creator: 'Azén', status: 400, response: 'Bad Request (ID pin tidak ditemukan)' },
        { data: null }
      ]
    }

    const sourceUrl = `/pin/${id}/`
    const page = await axios.get(`https://www.pinterest.com/pin/${id}/`, {
      httpsAgent: AGENT,
      timeout: 15000,
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      validateStatus: () => true,
      maxRedirects: 5
    })
    const jar = {}
    for (const c of page.headers['set-cookie'] || []) {
      const [kv] = c.split(';')
      const i = kv.indexOf('=')
      if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim()
    }

    const data = encodeURIComponent(JSON.stringify({
      options: { id, field_set_key: 'detailed' },
      context: {}
    }))
    const res = await axios.get(
      'https://www.pinterest.com/resource/PinResource/get/' +
      `?source_url=${encodeURIComponent(sourceUrl)}&data=${data}`,
      {
        httpsAgent: AGENT,
        timeout: 15000,
        headers: {
          ...HEADERS,
          'x-pinterest-source-url': sourceUrl,
          Referer: 'https://www.pinterest.com/',
          Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')
        },
        validateStatus: () => true
      }
    )

    if (res.status !== 200) {
      return [
        { creator: 'Azén', status: res.status, response: HTTP_STATUS[res.status] ?? `HTTP ${res.status}` },
        { data: null }
      ]
    }

    const rr = res.data?.resource_response || {}
    const pin = rr.data
    if (!pin || rr.error) {
      return [
        { creator: 'Azén', status: 404, response: rr.error?.message || 'Pin tidak ditemukan' },
        { data: null }
      ]
    }

    const media = kumpulkanMedia(pin)
    const video = media.find((m) => m.type === 'video') || null
    const gambar = media.find((m) => m.type === 'image') || null

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          id,
          title: pin.title || pin.grid_title || pin.seo_title || pin.alt_text || pin.description || null,
          description: pin.description || null,
          author: pin.pinner?.username || pin.pinner?.full_name || null,
          media,
          image: gambar?.url || pin.images?.orig?.url || null,
          video: video?.url || null,
          hls: !!video?.hls,
          width: video?.width || null,
          height: video?.height || null,
          duration: video?.duration || null
        }
      }
    ]
  } catch (err) {
    const status = err.response?.status ?? 500
    return [
      { creator: 'Azén', status, response: HTTP_STATUS[status] ?? (err.message || 'Unknown') },
      { data: null }
    ]
  }
}
