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

function pilihVideo(videoList) {
  const list = Object.entries(videoList || {})
    .map(([key, v]) => ({ key, ...v }))
    .filter((v) => v?.url && !/\.m3u8(\?|$)/i.test(v.url))
  if (!list.length) return null
  const skor = (v) => (Number(v.width) || 0) * (Number(v.height) || 0)
  return [...list].sort((a, b) => skor(b) - skor(a))[0]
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

    const orig = pin.images?.orig ||
      Object.values(pin.images || {}).sort((a, b) => (b?.width || 0) * (b?.height || 0) - (a?.width || 0) * (a?.height || 0))[0]
    const vid = pilihVideo(pin.videos?.video_list)

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          id,
          title: pin.title || pin.grid_title || pin.description || null,
          description: pin.description || null,
          author: pin.pinner?.username || pin.pinner?.full_name || null,
          image: orig?.url || null,
          video: vid?.url || null,
          width: vid?.width || orig?.width || null,
          height: vid?.height || orig?.height || null,
          duration: vid?.duration ? Math.round(Number(vid.duration) / 1000) : null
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
