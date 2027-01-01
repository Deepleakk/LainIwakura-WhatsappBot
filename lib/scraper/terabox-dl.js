/**
 * Name: terabox-dl
 * Creator: Azén
 * Description: Ambil file dari link share TeraBox (1024tera/mirrobox/4funbox juga)
 *              + link unduh langsung, keyless, tanpa browser
 * Date: 2026-10-23
 * Tools/Library: Nodejs/axios + tls-agent (cadangan)
 *
 * Catatan penting (hasil riset 2026-10-23):
 * - JALUR UTAMA (verified): situs teraboxdownloaders.com punya endpoint WordPress
 *   AJAX yang mengubah link share → file list + link unduh (proxy Cloudflare Worker
 *   lixevu.workers.dev):
 *     GET  https://teraboxdownloaders.com/            → ambil nonce
 *          (regex "nonce":"<hex>" dari <script> var terabox_ajax={...})
 *     POST https://teraboxdownloaders.com/wp-admin/admin-ajax.php
 *          body: action=terabox_fetch&url=<link share>&nonce=<nonce>
 *     → {success:true, data:{status, files:[{name,size,file_type,download_url,
 *        zip_url,thumbnail_url,stream_urls[],subtitle_url,duration,quality}],
 *        total_files}}
 *   download_url = proxy worker (…/dlink-fetch?token=…) yang meneruskan ke dlink
 *   TeraBox. VERIFIED: GET Range → HTTP 206, content-type sesuai file
 *   (application/vnd.android.package-archive), Content-Disposition attachment,
 *   magic APK "PK\x03\x04" (file utuh, bukan HTML).
 *   Nonce disimpan di cache modul ~10 menit biar tidak fetch halaman terus.
 * - JALUR CADANGAN: API TeraBox asli /share/list (KEYLESS, verified):
 *     GET https://www.terabox.app/share/list?shorturl=<surl>&root=1&app_id=250528
 *        &web=1&channel=dubox&clienttype=0&page=1&num=100&clientfrom=h5
 *     Wajib lewat tls-agent (axios polos dibalas "[object Object]" = WAF TLS).
 *     Kalau situs utama mati, minimal daftar file tetap dapat (tanpa dlink).
 * - LINK UNDUH langsung dari API TeraBox (/api/filemetas) BUTUH cookie login
 *   (tanpa cookie errno -6) → karena itu jalur situs utama dipakai. opts.cookie
 *   tetap didukung untuk cadangan native kalau user punya cookie login.
 * - Konvensi link: /s/1<surl> — prefix "1" BUKAN bagian surl (redirect resmi
 *   membuangnya). /sharing/link?surl=<surl> → surl apa adanya.
 * - Pesan situs saat gagal: "Unable to find the files...", "URL is required",
 *   "[Debug: HTTP 200]" → dipetakan ke 404/400.
 * - `download_url` BUKAN shortlink/redirect: worker mem-proxy isi file langsung
 *   (verified: GET → 200 + Content-Length asli + Content-Disposition attachment,
 *   Range → 206). Jadi command tinggal GET seperti file biasa; tidak ada link
 *   TeraBox mentah yang bisa di-"resolve" (token 399 char = blob terenkripsi,
 *   worker tidak balas JSON/redirect). Pakai cekDlink() untuk verifikasi +
 *   ambil nama file asli sebelum unduh.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';
import { request } from './tools/tls-agent.js';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const SITE = 'https://teraboxdownloaders.com';
const AJAX = `${SITE}/wp-admin/admin-ajax.php`;
const API_HOST = 'https://www.terabox.app';
const SHARE_BASE = 'https://www.terabox.app/sharing/link';
const APP_ID = '250528';
const PAGE_SIZE = 100;
const MAX_FILES = 200;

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

const mapTransport = (err) => {
  if (err?.code === 'TIMEOUT') return { status: 504, response: HTTP_STATUS[504] };
  if (err?.code === 'TLS_AGENT_BINARY') return { status: 502, response: String(err.message).slice(0, 220) };
  const code = err?.code || '';
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(code)) return { status: 504, response: HTTP_STATUS[504] };
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) return { status: 502, response: HTTP_STATUS[502] };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: HTTP_STATUS[503] };
  const st = Number(err?.response?.status);
  if (st) return { status: st, response: HTTP_STATUS[st] || `HTTP ${st}` };
  return { status: 502, response: String(err?.message || HTTP_STATUS[502]).slice(0, 220) };
};

/** ambil surl dari berbagai bentuk link share terabox */
function parseShareUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const allowed = /(^|\.)(terabox|1024tera|mirrobox|4funbox|teraboxapp)\.(com|app|net|cc)$/;
  if (!allowed.test(host)) return null;
  const fromPath = /\/s\/([A-Za-z0-9_-]{5,})/.exec(u.pathname)?.[1];
  const fromQuery = u.searchParams.get('surl');
  let surl = (fromQuery || fromPath || '').trim();
  // Konvensi TeraBox: /s/1<surl> — prefix "1" itu penanda, BUKAN bagian surl.
  if (!fromQuery && fromPath && fromPath.length > 15 && fromPath.startsWith('1')) surl = fromPath.slice(1);
  if (!surl) return null;
  return { surl, raw: u.href };
}

const absUrl = (v) => {
  if (!v || typeof v !== 'string') return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith('//')) return `https:${v}`;
  return null;
};

/** "280.96 MB" / "1.2 GB" / "512 KB" → byte */
function parseSize(text) {
  const m = /^([\d.,]+)\s*(B|KB|MB|GB|TB)$/i.exec(String(text || '').trim());
  if (!m) return null;
  const num = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  const unit = m[2].toUpperCase();
  const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[unit];
  return Math.round(num * mult);
}

// cache nonce WordPress (~10 menit) biar tidak fetch halaman tiap panggilan
let nonceCache = { value: null, at: 0 };
async function getNonce(force = false) {
  if (!force && nonceCache.value && Date.now() - nonceCache.at < 10 * 60 * 1000) return nonceCache.value;
  const g = await axios.get(SITE + '/', {
    httpsAgent: AGENT,
    timeout: 30000,
    maxRedirects: 5,
    validateStatus: () => true,
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
  });
  const nonce = (/"nonce":"([0-9a-f]{6,})"/.exec(String(g.data || '')) || [])[1] || null;
  if (nonce) nonceCache = { value: nonce, at: Date.now() };
  return nonce;
}

/** jalur utama: situs teraboxdownloaders.com (fetch → file list + link unduh) */
async function fetchViaSite(url) {
  let nonce = await getNonce();
  if (!nonce) throw Object.assign(new Error('nonce situs tidak ditemukan'), { code: 'ENONCE' });
  const post = async (n) =>
    axios.post(AJAX, new URLSearchParams({ action: 'terabox_fetch', url, nonce: n }).toString(), {
      httpsAgent: AGENT,
      timeout: 60000,
      maxRedirects: 5,
      validateStatus: () => true,
      responseType: 'text',
      transformResponse: [(d) => d],
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'Accept-Language': 'en-US,en;q=0.9',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Origin: SITE,
        Referer: SITE + '/',
      },
    });
  let res = await post(nonce);
  let json = null;
  try {
    json = JSON.parse(res.data);
  } catch {
    json = null;
  }
  // nonce kadaluarsa → ambil baru sekali
  if (!json || (!json.success && /nonce/i.test(String(json?.data || '')))) {
    nonce = await getNonce(true);
    if (nonce) {
      res = await post(nonce);
      try {
        json = JSON.parse(res.data);
      } catch {
        json = null;
      }
    }
  }
  return json;
}

const mapSiteFile = (f) => {
  const sizeText = f?.size ? String(f.size) : null;
  const isDir = String(f?.file_type || '').toLowerCase() === 'folder' || String(f?.file_type || '').toLowerCase() === 'dir';
  return {
    name: String(f?.name || ''),
    path: String(f?.file_path || f?.path || '') || null,
    isDir,
    sizeText,
    sizeBytes: isDir ? null : parseSize(sizeText),
    md5: f?.md5 || null,
    thumbnail: absUrl(f?.thumbnail_url),
    dlink: absUrl(f?.download_url),
    zipUrl: absUrl(f?.zip_url),
    streamUrls: Array.isArray(f?.stream_urls) ? f.stream_urls.filter((x) => typeof x === 'string') : [],
    subtitleUrl: absUrl(f?.subtitle_url),
    duration: f?.duration || null,
    quality: f?.quality || null,
  };
};

/** jalur cadangan: API asli TeraBox /share/list (keyless, tanpa dlink) */
async function fetchViaNative(surl, cookie) {
  const files = [];
  let total = 0;
  let listTitle = null;
  for (let page = 1; page <= Math.ceil(MAX_FILES / PAGE_SIZE) + 1; page++) {
    const qs = new URLSearchParams({
      shorturl: surl,
      root: '1',
      app_id: APP_ID,
      web: '1',
      channel: 'dubox',
      clienttype: '0',
      page: String(page),
      num: String(PAGE_SIZE),
      clientfrom: 'h5',
    });
    const r = await request({
      url: `${API_HOST}/share/list?${qs}`,
      follow: true,
      timeout: 35,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: `${SHARE_BASE}?surl=${surl}`,
        Origin: API_HOST,
        Cookie: cookie || 'lang=en',
      },
    });
    if (r.error) throw Object.assign(new Error(r.error.message || 'request gagal'), { code: r.error.code });
    let json = null;
    try {
      json = JSON.parse(r.body || '');
    } catch {
      throw Object.assign(new Error('balasan bukan JSON'), { code: 'EBADJSON' });
    }
    const errno = Number(json?.errno);
    if (errno !== 0) {
      const status = errno === 105 || errno === 115 || errno === 140 || errno === 190 ? 404 : 502;
      throw Object.assign(new Error(json?.show_msg || `TeraBox errno ${errno}`), { code: 'ETB', status });
    }
    if (page === 1) {
      listTitle = typeof json?.title === 'string' ? json.title : null;
      total = Number(json?.total ?? json?.fcount ?? 0) || 0;
    }
    const items = Array.isArray(json?.list) ? json.list : [];
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const isDir = String(it.isdir) === '1';
      files.push({
        name: String(it.server_filename || (it.path || '').split('/').pop() || ''),
        path: String(it.path || '') || null,
        isDir,
        sizeText: null,
        sizeBytes: isDir ? null : Number(it.size) || null,
        md5: it.md5 || null,
        thumbnail: absUrl(it.thumbs?.url3 || it.thumbs?.url2 || it.thumbs?.url1 || null),
        dlink: null,
        zipUrl: null,
        streamUrls: [],
        subtitleUrl: null,
        duration: null,
        quality: null,
      });
      if (files.length >= MAX_FILES) break;
    }
    if (items.length < PAGE_SIZE || files.length >= MAX_FILES) break;
    await sleep(rand(300, 700));
  }
  return { files, total, title: listTitle };
}

/**
 * Cek satu dlink (proxy worker) tanpa mengunduh isinya: Range 0-0.
 * Berguna buat command yang mau download otomatis — dapat nama file asli,
 * ukuran, dan tipe sebelum mulai unduh, plus memastikan token masih hidup.
 *
 * @param {string} url  download_url hasil dl()
 * @param {object} [opts]
 * @param {number} [opts.timeout=20000]
 * @returns {Promise<{ok:boolean, status:number, contentType:string|null, filename:string|null, sizeBytes:number|null, acceptRanges:string|null}>}
 */
export async function cekDlink(url, opts = {}) {
  const kosong = { ok: false, status: 0, contentType: null, filename: null, sizeBytes: null, acceptRanges: null };
  const target = absUrl(url);
  if (!target) return { ...kosong, status: 400 };
  try {
    const r = await axios.get(target, {
      httpsAgent: AGENT,
      timeout: Number(opts?.timeout) || 20000,
      maxRedirects: 8,
      responseType: 'stream',
      validateStatus: () => true,
      headers: { 'User-Agent': UA, Range: 'bytes=0-0', Accept: '*/*' },
    });
    r.data?.destroy?.(); // tutup stream segera — cuma butuh header
    const cd = String(r.headers['content-disposition'] || '');
    const fnStar = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
    const fnPlain = /filename="?([^";]+)"?/i.exec(cd)?.[1];
    let filename = null;
    try {
      filename = fnStar ? decodeURIComponent(fnStar.trim()) : fnPlain ? decodeURIComponent(fnPlain.trim()) : null;
    } catch {
      filename = fnStar || fnPlain || null;
    }
    const cr = String(r.headers['content-range'] || '');
    const cl = Number(cr.split('/')[1] || r.headers['content-length']);
    return {
      ok: r.status === 200 || r.status === 206,
      status: r.status,
      contentType: r.headers['content-type'] || null,
      filename,
      sizeBytes: Number.isFinite(cl) && cl > 1 ? cl : null,
      acceptRanges: r.headers['accept-ranges'] || null,
    };
  } catch (err) {
    const mapped = mapTransport(err);
    return { ...kosong, status: mapped.status };
  }
}

/**
 * @param {string} url   link share TeraBox (…/s/<surl> atau /sharing/link?surl=…)
 * @param {object} [opts]
 * @param {string} [opts.cookie] cookie login TeraBox (opsional, hanya untuk cadangan native)
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function dl(url, opts = {}) {
  try {
    if (typeof url !== 'string' || !url.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'URL kosong' }, { data: null }];
    }
    const parsed = parseShareUrl(url);
    if (!parsed) {
      return [{ creator: 'Azén', status: 400, response: 'Link share TeraBox tidak valid' }, { data: null }];
    }
    const cookie = typeof opts.cookie === 'string' && opts.cookie.trim() ? opts.cookie.trim() : '';
    const shareUrl = `${SHARE_BASE}?surl=${parsed.surl}`;

    await sleep(rand(300, 900)); // jeda acak biar sopan

    // 1) jalur utama: situs teraboxdownloaders.com
    let siteJson = null;
    let siteErr = null;
    try {
      siteJson = await fetchViaSite(url);
    } catch (err) {
      siteErr = err;
    }
    const siteFiles = Array.isArray(siteJson?.data?.files) ? siteJson.data.files.map(mapSiteFile).filter((f) => f.name) : [];
    if (siteJson?.success && siteFiles.length) {
      // opsional: verifikasi dlink (Range 0-0) → nama file & ukuran asli
      if (opts?.probe) {
        const kandidat = siteFiles.filter((f) => !f.isDir && f.dlink).slice(0, 5);
        for (const f of kandidat) {
          const info = await cekDlink(f.dlink, { timeout: opts?.probeTimeout });
          f.probe = info;
          if (!f.sizeBytes && info.sizeBytes) f.sizeBytes = info.sizeBytes;
        }
      }
      return [
        { creator: 'Azén', status: 200, response: 'OK' },
        {
          data: {
            url: shareUrl,
            surl: parsed.surl,
            source: 'teraboxdownloaders',
            title: siteFiles[0]?.name || null,
            thumbnail: siteFiles.find((f) => f.thumbnail)?.thumbnail || null,
            totalFiles: Number(siteJson?.data?.total_files) || siteFiles.length,
            needsCookie: false,
            files: siteFiles,
          },
        },
      ];
    }

    // 2) cadangan: API TeraBox asli (keyless listing)
    try {
      const native = await fetchViaNative(parsed.surl, cookie);
      if (native.files.length) {
        return [
          {
            creator: 'Azén',
            status: 200,
            response: cookie
              ? 'OK (daftar file; link unduh butuh cookie valid)'
              : 'OK (daftar file saja — link unduh butuh cookie login)',
          },
          {
            data: {
              url: shareUrl,
              surl: parsed.surl,
              source: 'native',
              title: native.title || native.files[0]?.name || null,
              thumbnail: native.files.find((f) => f.thumbnail)?.thumbnail || null,
              totalFiles: native.total || native.files.length,
              needsCookie: true,
              files: native.files,
            },
          },
        ];
      }
    } catch (err) {
      const st = Number(err?.status);
      if (st) return [{ creator: 'Azén', status: st, response: String(err.message).slice(0, 200) }, { data: null }];
    }

    // 3) dua-duanya gagal → laporkan penyebab yang paling informatif
    const siteMsg = String(siteJson?.data || '').replace(/\s*\[Debug:[^\]]*\]/, '').trim();
    if (/unable to find/i.test(siteMsg)) {
      return [{ creator: 'Azén', status: 404, response: 'Share tidak ditemukan / file sudah dihapus' }, { data: null }];
    }
    if (/url is required/i.test(siteMsg)) {
      return [{ creator: 'Azén', status: 400, response: 'Link share kosong' }, { data: null }];
    }
    if (siteMsg) return [{ creator: 'Azén', status: 404, response: siteMsg.slice(0, 200) }, { data: null }];
    const mapped = mapTransport(siteErr || new Error('gagal mengambil data share'));
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}

/**
 * API BARU (owner 2026-12-16): `https://api-cloud.my.id/downloader/terabox?url=`.
 * Bentuk balikan disamain sama `dl()` biar command-nya nggak perlu diubah:
 *   [{ creator, status, response }, { data: { totalFiles, files: [{name,sizeBytes,sizeText,dlink,isDir}] } }]
 */
export async function dlApi(url, opts = {}) {
  try {
    if (typeof url !== 'string' || !url.trim()) {
      return [{ creator: 'api-cloud', status: 400, response: 'URL kosong' }, { data: null }];
    }
    const r = await axios.get('https://api-cloud.my.id/downloader/terabox', {
      params: { url: url.trim() },
      timeout: 90000,
      validateStatus: () => true
    });
    if (r.status !== 200) {
      return [{ creator: 'api-cloud', status: r.status, response: `API balas HTTP ${r.status}` }, { data: null }];
    }
    const daftar = r.data?.result?.data;
    if (!Array.isArray(daftar) || !daftar.length) {
      return [{ creator: 'api-cloud', status: 404, response: r.data?.error || 'data file nggak ada di response' }, { data: null }];
    }
    const files = daftar.map((f) => ({
      name: f.fileName || 'terabox-file',
      isDir: !!f.isDir,
      sizeBytes: Number(f.fileSize) || 0,
      sizeText: f.fileSizeMB || '',
      dlink: f.downloadLink || '',
      path: f.path || ''
    }));
    return [
      { creator: 'api-cloud', status: 200, response: 'OK' },
      { data: { totalFiles: files.length, files } }
    ];
  } catch (err) {
    return [{ creator: 'api-cloud', status: 500, response: String(err?.message || err).slice(0, 160) }, { data: null }];
  }
}
