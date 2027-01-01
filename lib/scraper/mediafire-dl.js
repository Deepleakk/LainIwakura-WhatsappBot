/**
 * Name: mediafire-dl
 * Creator: Azén
 * Description: Download file MediaFire — ambil link direct + metadata (nama, ukuran,
 *              tipe, thumbnail) dari halaman /file tanpa login, tanpa browser
 * Date: 2026-10-21
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Alur: (1) validasi/kanonisasi link mediafire.com/file/<id>/<nama>/file
 *          (2) GET halaman file (axios, desktop UA, tanpa CF/login saat ini)
 *          (3) parse <a id="downloadButton"> → href = link direct CDN
 *              (attr bisa urut bebas: class/aria-label/href/id/rel)
 *              + teks tombol "Download (17.41MB)" → size
 *              filename: itemprop="name" → og:title → basename link direct
 *              thumb: og:image (ikon tipe file dari static.mediafire.com)
 *          (4) HEAD ke link direct → sizeBytes (content-length) + mime
 *              (content-type) — kalau HEAD gagal, field jadi null tapi
 *              data tetap dikembalikan
 * - Halaman file mati/expired → MediaFire balas HTTP404 → "File tidak tersedia".
 * - File berpassword → form password →403 khusus.
 * - Link direct CDN bersifat sementara (token path) — dipakai langsung, jangan
 *   disimpan/di-commit.
 * - Endpoint/pola HTML bisa berubah sewaktu-waktu oleh MediaFire.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

const mapNetworkError = (err) => {
  const code = err?.code || '';
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(code)) return { status: 504, response: HTTP_STATUS[504] };
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH'].includes(code))
    return { status: 502, response: HTTP_STATUS[502] };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: HTTP_STATUS[503] };
  const st = Number(err?.response?.status);
  if (st) return { status: st, response: HTTP_STATUS[st] || `HTTP ${st}` };
  return { status: 500, response: `${HTTP_STATUS[500]} (${code || 'UNKNOWN'})` };
};

/* ---------- validasi & kanonisasi link ---------- */
function normalizeUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (host !== 'mediafire.com' && !/\.mediafire\.com$/.test(host)) return null;
  // halaman file: /file/<id>/... (dgn/tanpa akhiran /file)
  if (!/\/file\//.test(u.pathname)) return null;
  if (/\/file\/[^/]+\/?$/.test(u.pathname) && !/\/file\/[^/]+\/[^/]+/.test(u.pathname)) {
    // id doang tanpa nama — biarkan, mediafire tetap melayani
  }
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) {
    if (!/^(?:r|d|has|p|g)$/.test(k)) u.searchParams.delete(k); // buang tracking
  }
  return { url: u.pathname + (u.search || '') ? `https://www.mediafire.com${u.pathname}${u.search}` : u.href };
}

/* ---------- parse halaman file ---------- */
const unescapeAttr = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

function parsePage(html, mimeHint = null) {
  // <a ... id="downloadButton" ...> — urutan attr bebas; cari tag-nya dulu
  let downloadUrl = null;
  let size = null;
  const tags = html.match(/<a\s[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/id="downloadButton"|aria-label="Download file"/i.test(tag)) continue;
    const href = /href="([^"]+)"/i.exec(tag);
    if (href) downloadUrl = unescapeAttr(href[1]);
    break;
  }
  if (downloadUrl) {
    const btn = new RegExp(`<a\\b[^>]*id="downloadButton"[^>]*>[\\s\\S]{0,300}?\\(([^)]{1,30})\\)`, 'i').exec(html);
    if (btn) size = btn[1].trim();
    if (!size) {
      const alt = /Download\s*\(([\d.,]+\s*[KMGT]?B)\)/i.exec(html);
      if (alt) size = alt[1].trim();
    }
  }

  let filename = null;
  const fp = /<[^>]+itemprop="name"[^>]+content="([^"]+)"/i.exec(html) || /<[^>]+content="([^"]+)"[^>]+itemprop="name"/i.exec(html);
  if (fp) filename = unescapeAttr(fp[1]).trim();
  if (!filename) {
    const og = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(html);
    if (og) filename = unescapeAttr(og[1]).trim();
  }
  if (!filename && downloadUrl) {
    try {
      const base = decodeURIComponent(downloadUrl.split('?')[0].split('/').filter(Boolean).pop() || '');
      filename = base.replace(/\+/g, ' ').trim() || null;
    } catch { /* biarkan null */ }
  }

  const thumb = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html)?.[1] || null;

  // ext: nama file → basename link direct (nama kadang tanpa ekstensi) → mime
  let ext = null;
  const EXT_RE = /\.([a-z0-9]{1,8})$/i;
  const em = EXT_RE.exec(filename || '');
  if (em) ext = em[1].toLowerCase();
  if (!ext && downloadUrl) {
    try {
      const base = decodeURIComponent(downloadUrl.split('?')[0].split('/').filter(Boolean).pop() || '').replace(/\+/g, ' ');
      const em2 = EXT_RE.exec(base);
      if (em2) ext = em2[1].toLowerCase();
    } catch { /* lanjut ke mime */ }
  }
  if (!ext && mimeHint && !/^application\/octet-stream$/i.test(mimeHint) && !mimeHint.includes('charset')) {
    const sub = mimeHint.split('/').pop().replace(/^x-/, '');
    if (/^[a-z0-9]{1,8}$/.test(sub) && !['binary', 'stream', 'document'].includes(sub)) ext = sub;
  }

  return { downloadUrl, filename, size, thumb: thumb ? unescapeAttr(thumb) : null, ext };
}

const PASSWORD_RE = /password.{0,40}(?:protect|required)|(?:this file is|file is) password|name="password"/i;

/* ---------- ekspor utama ---------- */
/**
 * @param {string} url   link file MediaFire (www.mediafire.com/file/<id>/...)
 * @param {object} [opts]
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function dl(url, opts = {}) {
  void opts; // parity signature dengan scraper lain; belum dipakai
  try {
    if (typeof url !== 'string' || !url.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'URL kosong' }, { data: null }];
    }
    const norm = normalizeUrl(url);
    if (!norm) {
      return [{ creator: 'Azén', status: 400, response: 'URL MediaFire tidak valid' }, { data: null }];
    }

    await sleep(rand(300, 900)); // random delay

    let last = { status: 502, response: HTTP_STATUS[502] };
    for (let attempt = 1; attempt <= 2; attempt++) {
      let res;
      try {
        res = await axios.get(norm.url, {
          httpsAgent: AGENT,
          timeout: 30000,
          maxRedirects: 5,
          maxContentLength: 8 * 1024 * 1024,
          headers: {
            'User-Agent': UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
          },
          validateStatus: (s) => s < 500,
          responseType: 'text',
          transformResponse: [(d) => d],
        });
      } catch (err) {
        last = mapNetworkError(err);
        if (attempt < 2) {
          await sleep(rand(700, 1500));
          continue;
        }
        break;
      }

      const status = res.status;
      const html = String(res.data || '');

      if (status === 404) {
        last = { status: 404, response: 'File tidak tersedia (expired/dihapus)' };
        break;
      }
      if (status === 429) {
        last = { status: 429, response: HTTP_STATUS[429] };
        break;
      }
      if (status === 403 || status === 401) {
        last = { status: status, response: HTTP_STATUS[status] };
        break;
      }
      if (status !== 200) {
        last = { status: status || 502, response: HTTP_STATUS[status] || HTTP_STATUS[502] };
        if (attempt < 2) {
          await sleep(rand(700, 1500));
          continue;
        }
        break;
      }

      if (PASSWORD_RE.test(html)) {
        last = { status: 403, response: 'File dilindungi password' };
        break;
      }

      const pageMime = String(res.headers['content-type'] || '').split(';')[0].trim();
      const parsed = parsePage(html, /^text\/html|^text\/plain/.test(pageMime) ? null : pageMime);
      if (!parsed.downloadUrl) {
        last = { status: 404, response: 'Link download tidak ditemukan di halaman' };
        if (attempt < 2) {
          await sleep(rand(700, 1500));
          continue;
        }
        break;
      }

      // HEAD ke link direct → sizeBytes + mime (gagalpun data tetap valid)
      let sizeBytes = null;
      let mime = null;
      try {
        const h = await axios.head(parsed.downloadUrl, {
          httpsAgent: AGENT,
          timeout: 30000,
          maxRedirects: 5,
          headers: { 'User-Agent': UA },
          validateStatus: (s) => s < 500,
        });
        if (h.status >= 200 && h.status < 400) {
          const len = Number(h.headers['content-length']);
          if (Number.isFinite(len) && len > 0) sizeBytes = len;
          const ct = h.headers['content-type'];
          if (ct) mime = String(ct).split(';')[0].trim();
        }
      } catch { /* HEAD gagal → null */ }

      return [
        { creator: 'Azén', status: 200, response: 'OK' },
        {
          data: {
            url: norm.url,
            filename: parsed.filename,
            size: parsed.size,
            sizeBytes,
            ext: parsed.ext,
            mime,
            thumb: parsed.thumb,
            downloadUrl: parsed.downloadUrl,
          },
        },
      ];
    }

    return [{ creator: 'Azén', status: last.status, response: String(last.response) }, { data: null }];
  } catch (err) {
    const mapped = mapNetworkError(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
