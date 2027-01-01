/**
 * Name: facebook-dl
 * Creator: Azén
 * Description: Download video Facebook (watch/reel/story/fb.watch) — TANPA browser &
 *              TANPA API key. Utama: scrape snapsave.gg (situs downloader) lalu UNPACK
 *              payload packer-nya di Node murni. Fallback: parse halaman publik
 *              m.facebook via tls-agent (TLS fingerprint Chrome).
 * Date: 2026-10-22
 * Tools/Library: Nodejs/axios (snapsave) + tools/tls-agent.js (fallback facebook)
 *
 * Catatan penting:
 * - Jalur utama (snapsave.gg): POST https://snapsave.gg/action.php?lang=en (form
 *   url=<link fb>) → balasan berupa JS ter-obfuskasi:
 *     eval(function(h,u,n,t,e,r){...}("<payload>",<u>,"<dict>",<t>,<e>,<r>))
 *   Unpacker-nya dijalankan ULANG di sini TANPA eval:
 *     - delimiter = dict[e]; tiap segmen = karakter dict → index digit;
 *       nilai = parseInt(digits, e); karakter = String.fromCharCode(nilai - t)
 *       (di-& 0xff → buffer UTF-8)
 *   Hasil decode = string JS yang meng-assign innerHTML berisi tabel download:
 *     <td class="video-quality">720p (HD)</td> ... <a href="https://video-*.fbcdn.net/...mp4">
 *     + <img src="https://scontent-*.fbcdn.net/...jpg"> (thumbnail)
 *   → ambil media (kualitas/tinggi/url), thumbnail.
 * - CADANGAN: SNAPSAVE_HOSTS = ['snapsave.gg', 'snapsave.app'] — dua situs engine
 *   yang sama; dicoba berurutan sampai dapat media. snapsave.app membalas packer
 *   serupa, tapi link medianya lewat proxy d.rapidcdn.app (Content-Type
 *   application/octet-stream, nama file "..._hd.mp4", magic ftypisom = mp4 asli).
 * - Metadata tambahan (title/author/duration/og:url) diambil best-effort dari
 *   halaman publik m.facebook.com (tls-agent); kalau gagal, tetap sukses dengan
 *   field null.
 * - Fallback total: bila snapsave error/kosong → parse m.facebook/mbasic langsung
 *   (pola hd_src/sd_src, og:video*, playable_url, efg base64).
 * - opts.cookie (string manual) hanya dipakai di jalur fallback utk video tertutup.
 *   TIDAK ADA mode 'auto'/CDP — CDP tidak tersedia di Railway/cloud.
 * - facebook.com menolak TLS Node polos (HTTP 400 di semua path) → fallback wajib
 *   lewat tls-agent (curl-impersonate chrome-116, biner sudah divendor di bin/).
 * - URL CDN bersifat sementara (token query) — pakai langsung, jangan disimpan.
 * - Endpoint/pola HTML kedua situs tidak terdokumentasi & bisa berubah sewaktu-waktu.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';
import { request } from './tools/tls-agent.js';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const UA_MOBILE =
  'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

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

/* ================= UNPACKER PACKER (snapsave.gg) — tanpa eval ================= */
/** unescape escape-sequence string JS (\" \/ \\ \uXXXX \xXX \n dst) */
const jsUnescape = (s) =>
  String(s).replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (m, g) => {
    if (g[0] === 'u' || g[0] === 'x') return String.fromCharCode(parseInt(g.slice(1), 16));
    return g === 'n' ? '\n' : g === 'r' ? '\r' : g === 't' ? '\t' : g;
  });

/**
 * Decode payload `eval(function(h,u,n,t,e,r){...}(PAYLOAD,u,dict,t,base,r))`
 * secara manual (string ops), TANPA mengeksekusi kode apa pun.
 * @returns {string|null} string hasil decode
 */
function unpackPacker(text) {
  const body = String(text || '');
  // cari tuple argumen IIFE: ("payload", u, "dict", t, e, r) — payload panjang
  const re = /\(\s*"([^"]{50,})"\s*,\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g;
  let m;
  let best = null;
  while ((m = re.exec(body))) {
    if (!best || m[1].length > best[1].length) best = m;
  }
  if (!best) return null;
  const payload = best[1];
  const dict = best[3];
  const offset = Number(best[4]);
  const base = Number(best[5]);
  const delim = dict[base]; // n[e] — e = arg ke-5 (juga dipakai sebagai base)
  if (!delim || !Number.isFinite(base) || base < 2) return null;

  const codes = [];
  for (const seg of payload.split(delim)) {
    if (!seg) continue;
    let digits = '';
    for (const ch of seg) {
      const idx = dict.indexOf(ch);
      if (idx < 0) {
        digits = '';
        break;
      }
      digits += String(idx);
    }
    if (!digits) continue;
    const val = parseInt(digits, base);
    if (!Number.isFinite(val)) continue;
    codes.push((val - offset) & 0xff);
  }
  if (!codes.length) return null;
  return Buffer.from(codes).toString('utf8');
}

/** ambil media + thumbnail dari HTML hasil decode snapsave */
function parseSnapsave(decoded) {
  const html = jsUnescape(decoded);
  const media = [];
  const rows = html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g);
  for (const row of rows) {
    const rowHtml = row[0];
    const labelM = /<td[^>]*class="video-quality"[^>]*>([^<]+)</.exec(rowHtml);
    if (!labelM) continue;
    const label = String(labelM[1] || '').trim();
    const href = /href="([^"]+)"/.exec(rowHtml)?.[1];
    if (!href) continue;
    const url = href.replace(/&amp;/g, '&').replace(/\\\//g, '/');
    if (!/^https:\/\//.test(url)) continue;
    let key;
    try {
      key = new URL(url).pathname;
    } catch {
      key = url;
    }
    if (media.some((x) => x.key === key)) continue;
    const height = Number((/(\d{3,4})\s*p/i.exec(label) || [])[1]) || heightFromUrl(url) || null;
    media.push({ key, quality: /hd/i.test(label) ? 'hd' : 'sd', url, width: null, height });
  }
  const thumbnail = (/<img[^>]+src="([^"]+)"/.exec(html) || [])[1] || null;
  media.sort((a, b) => (a.quality === 'hd' ? 0 : 1) - (b.quality === 'hd' ? 0 : 1));
  return { media: media.map(({ key, ...rest }) => rest), thumbnail: thumbnail ? thumbnail.replace(/&amp;/g, '&') : null };
}

/* Daftar situs snapsave: [0] primer, sisanya cadangan (engine sama). */
const SNAPSAVE_HOSTS = ['snapsave.gg', 'snapsave.app'];

/** POST ke satu host snapsave lalu unpack */
async function snapsaveFetchHost(host, fbUrl) {
  const base = `https://${host}`;
  const res = await axios.post(
    `${base}/action.php?lang=en`,
    new URLSearchParams({ url: fbUrl }).toString(),
    {
      httpsAgent: AGENT,
      timeout: 40000,
      maxRedirects: 5,
      maxContentLength: 4 * 1024 * 1024,
      responseType: 'text',
      transformResponse: [(d) => d],
      validateStatus: (s) => s < 500,
      headers: {
        'User-Agent': UA_DESKTOP,
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: base,
        Referer: `${base}/`,
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      },
    },
  );
  if (res.status !== 200) return { media: [], thumbnail: null, status: res.status };
  const decoded = unpackPacker(String(res.data || ''));
  if (!decoded) return { media: [], thumbnail: null, status: 200 };
  const parsed = parseSnapsave(decoded);
  return { ...parsed, status: 200, host };
}

/** Coba semua host snapsave (primer → cadangan) sampai dapat media */
async function snapsaveFetch(fbUrl) {
  let lastError = null;
  for (let i = 0; i < SNAPSAVE_HOSTS.length; i++) {
    try {
      const r = await snapsaveFetchHost(SNAPSAVE_HOSTS[i], fbUrl);
      if (r.media && r.media.length) return r;
    } catch (err) {
      lastError = err;
    }
    if (i < SNAPSAVE_HOSTS.length - 1) await sleep(rand(400, 900)); // jeda acak antar situs
  }
  return { media: [], thumbnail: null, status: 0, error: lastError };
}

/* ================= FALLBACK: parse halaman publik facebook ================= */
function normalizeUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (host === 'fb.watch' || host === 'fb.me') return { kind: 'short', url: u.href };
  if (!/(^|\.)facebook\.com$/.test(host)) return null;
  if (host.startsWith('l.') || host.startsWith('lm.')) {
    const redir = u.searchParams.get('u');
    if (redir) return normalizeUrl(redir);
  }
  const keep = new URLSearchParams();
  for (const k of ['v', 'story_fbid', 'story_id']) {
    if (u.searchParams.get(k)) keep.set(k, u.searchParams.get(k));
  }
  const qs = keep.toString();
  return { kind: 'canonical', path: `${u.pathname}${qs ? `?${qs}` : ''}` };
}

const unescapeUrl = (s) =>
  String(s)
    .replace(/\\\//g, '/')
    .replace(/\\u0025/g, '%')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026amp;/gi, '&')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'");

const ogContent = (html, prop) => {
  const esc = prop.replace(/:/g, '\\:');
  const m1 = new RegExp(`<meta[^>]+property=["']${esc}["'][^>]+content=["']([^"']+)["']`, 'i').exec(html);
  const m2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${esc}["']`, 'i').exec(html);
  return m1?.[1] || m2?.[1] || null;
};

const ogAll = (html, propPrefix) => {
  const out = [];
  const re = /<meta[^>]*>/gi;
  let t;
  while ((t = re.exec(html))) {
    const tag = t[0];
    const p = /property=["']([^"']+)["']/i.exec(tag)?.[1] || '';
    if (!p.startsWith(propPrefix)) continue;
    const c = /content=["']([^"']+)["']/i.exec(tag)?.[1];
    if (c) out.push(c);
  }
  return out;
};

const heightFromUrl = (url) => {
  const m = /(?:_|\/|%2F)(\d{3,4})p(?:_|\/|%2F|\.|$)/.exec(url);
  return m ? Number(m[1]) : null;
};

const decodeEntities = (s) =>
  String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = parseInt(h, 16);
      return n > 31 && n < 1114112 ? String.fromCodePoint(n) : '?';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const n = Number(d);
      return n > 31 && n < 1114112 ? String.fromCodePoint(n) : '?';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ');

function decodeEfg(b64) {
  try {
    let s = b64.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    return Buffer.from(s, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

const heightFromEfg = (url) => {
  const efg = /[?&]efg=([A-Za-z0-9_+/=-]+)/.exec(url) || /efg%3D([A-Za-z0-9_+/=-]+)/i.exec(url);
  if (!efg) return null;
  const dec = decodeEfg(efg[1]);
  if (!dec) return null;
  const m = /(\d{3,4})\.[a-z]*_?(?:hd|sd)/i.exec(dec) || /"C\d\.(\d{3,4})"/.exec(dec);
  return m ? Number(m[1]) : null;
};

function qualityFromUrl(url) {
  const tag = /[?&]tag=sve_(\w+)/.exec(url) || /tag%3Dsve_(\w+)/i.exec(url);
  if (tag) return /hd/i.test(tag[1]) ? 'hd' : 'sd';
  const efg = /[?&]efg=([A-Za-z0-9_+/=-]+)/.exec(url) || /efg%3D([A-Za-z0-9_+/=-]+)/i.exec(url);
  if (efg) {
    const dec = decodeEfg(efg[1]);
    const m = dec && /(\d{3,4})\.[a-z]*_?(hd|sd)/i.exec(dec);
    if (m) return /hd/i.test(m[2]) ? 'hd' : 'sd';
  }
  return null;
}

function parsePage(html) {
  const found = [];
  const push = (quality, raw) => {
    const url = unescapeUrl(raw).replace(/\\(.)/g, '$1');
    if (!/^https:\/\//.test(url)) return;
    let key;
    try {
      key = new URL(url).pathname;
    } catch {
      key = url;
    }
    if (found.some((f) => f.key === key)) return;
    found.push({ quality, url, key, width: null, height: heightFromUrl(url) || heightFromEfg(url) });
  };

  for (const [q, re] of [
    ['hd', /"hd_src_no_ratelimit":"([^"]+)"/],
    ['hd', /"hd_src":"([^"]+)"/],
    ['sd', /"sd_src_no_ratelimit":"([^"]+)"/],
    ['sd', /"sd_src":"([^"]+)"/],
  ]) {
    let m;
    while ((m = re.exec(html))) push(q, m[1]);
  }

  for (const raw of ogAll(html, 'og:video')) {
    const url = unescapeUrl(raw);
    push(qualityFromUrl(url), url);
  }

  for (const m of html.matchAll(/"(playable_url(?:_quality_hd)?)":"([^"]{20,600})"/g)) {
    const url = unescapeUrl(m[2]);
    push(m[1].endsWith('_quality_hd') ? 'hd' : qualityFromUrl(url), url);
  }

  const vsrc = /<video[^>]+src=["']([^"']+)["']/i.exec(html);
  if (vsrc) push(qualityFromUrl(vsrc[1]), unescapeUrl(vsrc[1]));

  const titleRaw = ogContent(html, 'og:title') || (/<title[^>]*>([^<]+)<\/title>/i.exec(html) || [])[1] || null;
  const title = titleRaw
    ? decodeEntities(unescapeUrl(titleRaw))
        .replace(/\s+/g, ' ')
        .replace(/\s*[|\-–]\s*Facebook\s*$/i, '')
        .trim()
    : null;
  const thumbnail = ogContent(html, 'og:image');
  const ogUrl = ogContent(html, 'og:url');

  let duration = null;
  const dur = /"videoDuration":(\d{1,5})/.exec(html) || /"duration":(\d{1,5})(?:\.|")/.exec(html);
  if (dur) duration = Number(dur[1]);
  if (duration == null) {
    const efg = /[?&]efg=([A-Za-z0-9_+/=-]+)/.exec(html) || /efg%3D([A-Za-z0-9_+/=-]+)/i.exec(html);
    const dec = efg && decodeEfg(efg[1]);
    const dm = dec && /"duration_s":(\d{1,5})/.exec(dec);
    if (dm) duration = Number(dm[1]);
  }

  let author =
    (/"videoOwnerName":"([^"]{1,120})"/.exec(html) || [])[1] ||
    (/"ownername":"([^"]{1,120})"/.exec(html) || [])[1] ||
    null;
  if (!author && title) {
    const hm = /^(.+?)\s+on\s+(?:Reels|Facebook)$/i.exec(title);
    if (hm) author = hm[1].trim();
  }

  return {
    media: found
      .map(({ key, ...rest }) => ({
        ...rest,
        // kalau situs tidak kasih label hd/sd, tebak dari tinggi (>=720 dianggap hd)
        quality: rest.quality || ((rest.height || 0) >= 720 ? 'hd' : 'sd'),
      }))
      .sort((a, b) => (a.quality === 'hd' ? 0 : 1) - (b.quality === 'hd' ? 0 : 1)),
    title,
    thumbnail,
    ogUrl,
    duration,
    author: author ? decodeEntities(unescapeUrl(author)).trim() : null,
  };
}

const LOGIN_RE =
  /input[^>]+name=["']pass["']|login\/\?next=|login_homepage|(?:<title>[^<]*(?:Masuk atau Daftar|Log in or sign up))/i;
const GONE_RE = /konten ini tidak tersedia|content isn'?t available|halaman ini tidak tersedia|page isn'?t available/i;

async function fetchPage(url, cookie) {
  const headers = {
    'User-Agent': UA_MOBILE,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
  };
  if (cookie) headers.Cookie = cookie;
  const r = await request({ url, headers, follow: true, noJar: !!cookie, timeout: 30 });
  return { status: r.status, body: r.body || '', error: r.error };
}

/** metadata best-effort dari m.facebook (tidak menggagalkan hasil utama) */
async function grabMeta(norm, cookie) {
  try {
    const page = await fetchPage(`https://m.facebook.com${norm.path}`, cookie);
    if (page.error || page.status !== 200) return null;
    if (LOGIN_RE.test(page.body) || GONE_RE.test(page.body)) return null;
    return parsePage(page.body);
  } catch {
    return null;
  }
}

/* ================= ekspor utama ================= */
/**
 * @param {string} url     link Facebook apa pun (watch/reel/story/fb.watch/l.facebook)
 * @param {object} [opts]
 * @param {string} [opts.cookie] cookie login FB (opsional, hanya jalur fallback)
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function dl(url, opts = {}) {
  try {
    if (typeof url !== 'string' || !url.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'URL kosong' }, { data: null }];
    }
    const input = url.trim();
    const norm = normalizeUrl(input);
    if (!norm) {
      return [{ creator: 'Azén', status: 400, response: 'URL Facebook tidak valid' }, { data: null }];
    }
    const cookie = typeof opts.cookie === 'string' && opts.cookie.trim() !== 'auto' ? opts.cookie.trim() : '';

    await sleep(rand(300, 900)); // random delay

    // ---------- jalur utama: snapsave (primer .gg → cadangan .app), tanpa login ----------
    let ss = null;
    try {
      ss = await snapsaveFetch(input);
    } catch (err) {
      ss = { media: [], thumbnail: null, error: err };
    }

    if (ss && ss.media && ss.media.length) {
      let meta = null;
      if (norm.kind === 'canonical') meta = await grabMeta(norm, cookie);
      const kindUrl = meta?.ogUrl || (norm.kind === 'canonical' ? `https://www.facebook.com${norm.path}` : input);
      return [
        { creator: 'Azén', status: 200, response: 'OK' },
        {
          data: {
            url: kindUrl,
            type: /\/reel\//.test(kindUrl + (norm.path || '')) ? 'reel' : 'video',
            title: meta?.title || null,
            author: meta?.author || null,
            thumbnail: ss.thumbnail || meta?.thumbnail || null,
            duration: meta?.duration ?? null,
            media: ss.media.map((m) => ({ quality: m.quality, url: m.url, width: m.width, height: m.height })),
          },
        },
      ];
    }

    // ---------- fallback: parse halaman publik m.facebook/mbasic ----------
    let target = norm;
    if (norm.kind === 'short') {
      const page = await fetchPage(norm.url, cookie);
      if (page.error) {
        const m = mapTransport(page.error);
        return [{ creator: 'Azén', status: m.status, response: m.response }, { data: null }];
      }
      const eff = (page.body.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) || [])[1];
      const resolved = eff ? normalizeUrl(eff) : null;
      if (!resolved || resolved.kind !== 'canonical') {
        return [{ creator: 'Azén', status: 404, response: 'Link pendek tidak menuju video' }, { data: null }];
      }
      target = resolved;
    }

    let last = { status: 502, response: HTTP_STATUS[502] };
    for (let attempt = 1; attempt <= 2; attempt++) {
      for (const host of ['m.facebook.com', 'mbasic.facebook.com']) {
        let page;
        try {
          page = await fetchPage(`https://${host}${target.path}`, cookie);
        } catch (err) {
          last = mapTransport(err);
          continue;
        }
        if (page.error) {
          last = mapTransport(page.error);
          continue;
        }
        if (page.status === 429) return [{ creator: 'Azén', status: 429, response: HTTP_STATUS[429] }, { data: null }];
        if (LOGIN_RE.test(page.body)) {
          last = { status: 403, response: cookie ? 'Cookie tidak valid / video tidak publik' : 'Video tertutup (login) — beri opts.cookie' };
          continue;
        }
        if (GONE_RE.test(page.body)) {
          last = { status: 404, response: 'Konten tidak tersedia' };
          continue;
        }
        if (page.status !== 200) {
          last = { status: page.status || 502, response: HTTP_STATUS[page.status] || HTTP_STATUS[502] };
          continue;
        }
        const parsed = parsePage(page.body);
        if (parsed.media.length) {
          const kindUrl = parsed.ogUrl || `https://www.facebook.com${target.path}`;
          return [
            { creator: 'Azén', status: 200, response: 'OK' },
            {
              data: {
                url: kindUrl,
                type: /\/reel\//.test(kindUrl + target.path) ? 'reel' : 'video',
                title: parsed.title,
                author: parsed.author,
                thumbnail: parsed.thumbnail,
                duration: parsed.duration,
                media: parsed.media.map((m) => ({ quality: m.quality, url: m.url, width: m.width, height: m.height })),
              },
            },
          ];
        }
        last = { status: 404, response: 'Video tidak ditemukan di halaman' };
      }
      if (last.status === 403 || last.status === 404) break;
      await sleep(rand(700, 1500));
    }
    return [{ creator: 'Azén', status: last.status, response: String(last.response) }, { data: null }];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
