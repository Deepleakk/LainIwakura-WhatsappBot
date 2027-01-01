/**
 * Name: pixiv-dl
 * Creator: Azén
 * Description: Ambil URL gambar original + metadata lengkap dari artwork Pixiv
 *              (termasuk ugoira/zip), pakai cookie login kalau ada
 * Date: 2026-10-28
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Id artwork diambil dari URL apa pun yang ada /artworks/<id> (atau id mentah).
 * - 2–3 request ke endpoint ajax resmi:
 *     1) GET /ajax/illust/<id>            → metadata (judul, author, tag, xRestrict, dll)
 *     2) GET /ajax/illust/<id>/pages      → URL per-halaman (original/regular/small)
 *     3) GET /ajax/illust/<id>/ugoira_meta → hanya kalau illustType = 2 (ugoira)
 *   Bentuk balasan: { error:false, body:<objek|array> }.
 * - Cookie login (PHPSESSID, cf_clearance) bikin artwork R-18 / "login only"
 *   bisa dibuka — tanpa cookie balas 200 tapi meta konten dibatasi / 403.
 *   Cookie login di-hardcode di DEFAULT_COOKIE (lihat bawah) — 1 file only. Masih bisa
 *   ditimpa opts.cookie / env PIXIV_COOKIE. Kalau cookie basi, ulang sekali anon.
 * - File gambar di i.pximg.net WAJIB pakai header Referer https://www.pixiv.net/
 *   (kalau tidak, 403) — itu urusan pemanggil, bukan scraper ini.
 * - Field lama tetap ada biar command lama tak rusak: data.images[].original/regular/small.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const BASE_URL = 'https://www.pixiv.net';
// Cookie login pixiv (akun pemilik bot) — di-hardcode, sengaja TIDAK dari file config.
// Kalau expired/invalid: login ulang di browser, ambil PHPSESSID baru, ganti nilai di bawah.
const DEFAULT_COOKIE =
  '__utmt=1; cc1=2026-10-28%2014%3A38%3A23; first_visit_datetime_pc=2026-10-28%2014%3A38%3A23; p_ab_d_id=610917852; p_ab_id=9; p_ab_id_2=2; cf_clearance=qAYNoh6iBrfuI2gSTuRWgzd7K9N_IxJvdY33OAXlSbw-1793165935-1.2.1.1-AA43TVfraY9ji13rp0P_QTGEl.uAUTFasI7mqHauTlgSI76jgBe6BiOOJNWPAHczgyMnbaeJ35C3WqA26gDF3FryAyccWPd1w_.qSbFR.4Umu4wQNS7D0NvrA_om8QvF4U2Lmmrbl5qOdLsWmkLoK9Gm8vCSgHWO1sKvmNrhFjAGzW0af4wI6LMqVirUksCmYEti0XKJrMHGiXb6bypPgrxLlZTmkr8tDXEl0EEFG3er376Fg4BDsnLXichLhaYzeSDZ.TuVq7CVJ7ZY9teWmV7L241FgNREgw7TGbRPdeb_FdO9jc8OFKCPkQsul1xpx8SfrvPL2UpLnfUWPOmHjTdixV3H2wSmsreGxvFXtn0; cto_bundle=sVt3E19Iekc3QWphWDl0allOWmlneUJEaDNhT2FycHRnUWk4eU9lcGZvMUs4eE8xWnBkeGNpdDZjdFNZVjBETFV5RnRTNlhyQUthNWZjSk43RmREcmpmY2p5dld1OXg2OVVzNVFCeUhXMmFQMWdLYVRsczdIUEh6SmZHRW91dU5BQk4ycg; __cf_bm=x4ts6dcAFHIVClzmLLWrKV0w9UgMuPN6SYL_D8bq3t4-1793166220.6205153-1.0.1.1-hBd4lkH4fDSisClYUQj9rpB4jhWQsO0wTG9B3KyHi9me2b3t3u2y6AhlnYaD3K.XhbAr4DTWADkkuamLrzZTo9VFMd_qRa8P2AbUaeCJJkDkgjj6OzlAB8_pxGf.3yPLot00g6YBclnHFhKPX9SQrQ; _ga_MZ1NL4PHH0=GS2.1.s1793166053$o1$g1$t1793166222$j8$l0$h0; device_token=c4cee9592168dfce2c7cbac26e9d72dc; privacy_policy_agreement=7; show_welcome_modal=1; yuid_b=OSYmADc; _ga=GA1.1.902502535.1793165934; _gcl_au=1.1.789728752.1793165935; PHPSESSID=130562084_RR9fkFQ9m1xenmPv4kBGvGsDnFuU4Pys; __utma=235335808.1747118406.1793165934.1793165934.1793165934.1; __utmb=235335808.9.10.1793165934; __utmc=235335808; __utmv=235335808.|3=plan=normal=1; __utmz=235335808.1793165934.1.1.utmcsr=(direct)|utmccn=(direct)|utmcmd=(none); a_type=0; b_type=1; c_type=24; privacy_policy_notification=0; _ga_75BBYNYN9J=GS2.1.s1793165934$o1$g1$t1793166353$j52$l0$h0';

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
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
  const code = err?.code || '';
  if (['ETIMEDOUT', 'ESOCKETTIMEDOUT', 'ECONNABORTED'].includes(code)) return { status: 504, response: HTTP_STATUS[504] };
  if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(code)) return { status: 502, response: HTTP_STATUS[502] };
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return { status: 503, response: HTTP_STATUS[503] };
  const st = Number(err?.response?.status);
  if (st) return { status: st, response: HTTP_STATUS[st] || `HTTP ${st}` };
  return { status: 502, response: String(err?.message || HTTP_STATUS[502]).slice(0, 220) };
};

function loadCookie(opts = {}) {
  if (opts.cookie === false) return ''; // paksa anon
  if (typeof opts.cookie === 'string' && opts.cookie.trim()) return opts.cookie.trim();
  if (process.env.PIXIV_COOKIE && process.env.PIXIV_COOKIE.trim()) return process.env.PIXIV_COOKIE.trim();
  return DEFAULT_COOKIE;
}

const buildHeaders = (cookie) => ({
  'User-Agent': UA,
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: BASE_URL + '/',
  ...(cookie ? { Cookie: cookie } : {}),
});

const parseId = (input) => {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const match = raw.match(/artworks\/(\d+)/) || raw.match(/^(\d+)$/);
  return match ? match[1] : null;
};

const getJson = async (url, cookie) => {
  const res = await axios.get(url, {
    httpsAgent: AGENT,
    timeout: 25000,
    maxRedirects: 3,
    validateStatus: () => true,
    headers: buildHeaders(cookie),
  });
  return res;
};

/**
 * @param {string|number} artworkUrlOrId  URL artwork, atau id mentah
 * @param {object} [opts]
 * @param {string} [opts.cookie]      cookie pixiv manual (default: env/file)
 * @param {boolean} [opts.withDetail=true]  ikut ambil metadata lengkap
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|object[]}]>}
 */
export async function download(artworkUrlOrId, opts = {}) {
  try {
    const id = parseId(artworkUrlOrId);
    if (!id) {
      return [{ creator: 'Azén', status: 400, response: 'URL/id artwork tidak valid' }, { data: [] }];
    }
    const withDetail = opts.withDetail !== false;
    const cookie = loadCookie(opts);

    const attempt = async (ck) => {
      const pagesRes = await getJson(`${BASE_URL}/ajax/illust/${id}/pages`, ck);
      const detailRes = withDetail ? await getJson(`${BASE_URL}/ajax/illust/${id}`, ck) : null;
      return { pagesRes, detailRes };
    };

    let usedCookie = Boolean(cookie);
    let { pagesRes, detailRes } = await attempt(usedCookie ? cookie : '');
    // cookie basi → ulang sekali tanpa cookie
    if (usedCookie && (pagesRes.status === 403 || pagesRes.data?.error === true)) {
      await sleep(rand(300, 700));
      ({ pagesRes, detailRes } = await attempt(''));
      usedCookie = false;
    }

    if (pagesRes.status !== 200 || pagesRes.data?.error) {
      const status =
        pagesRes.status !== 200
          ? pagesRes.status
          : pagesRes.data?.error === true
            ? 403
            : 502;
      const message =
        status === 404
          ? 'Artwork tidak ditemukan'
          : status === 403
            ? 'Forbidden (artwork dibatasi / butuh login pixiv)'
            : HTTP_STATUS[status] ?? 'Unknown';
      return [{ creator: 'Azén', status, response: message }, { data: [] }];
    }

    const pages = Array.isArray(pagesRes.data?.body) ? pagesRes.data.body : [];
    const images = pages.map((p) => ({
      original: p?.urls?.original || null,
      regular: p?.urls?.regular || null,
      small: p?.urls?.small || null,
      width: Number(p?.width) || null,
      height: Number(p?.height) || null,
    }));

    if (!images.length) {
      return [{ creator: 'Azén', status: 404, response: 'Tidak ada gambar di artwork ini' }, { data: [] }];
    }

    const detail = detailRes?.data?.error === false ? detailRes.data.body || {} : {};
    const illustType = Number(detail?.illustType ?? 0);
    let ugoira = null;
    if (illustType === 2) {
      try {
        const metaRes = await getJson(`${BASE_URL}/ajax/illust/${id}/ugoira_meta`, usedCookie ? cookie : '');
        if (metaRes.status === 200 && metaRes.data?.error === false) {
          const mb = metaRes.data.body || {};
          ugoira = {
            zip: mb?.originalSrc || mb?.src || null,
            frames: Array.isArray(mb?.frames)
              ? mb.frames.map((f) => ({ file: f?.file || null, delay: Number(f?.delay) || 0 }))
              : [],
          };
        }
      } catch {
        ugoira = null;
      }
    }

    return [
      {
        creator: 'Azén',
        status: 200,
        response: 'OK',
        loggedIn: usedCookie,
      },
      {
        data: {
          id,
          artwork: `${BASE_URL}/en/artworks/${id}`,
          title: detail?.title || detail?.illustTitle || null,
          author: detail?.userName || null,
          authorId: detail?.userId ? String(detail.userId) : null,
          authorUrl: detail?.userId ? `${BASE_URL}/en/users/${detail.userId}` : null,
          illustrator: detail?.userAccount ? String(detail.userAccount) : null,
          tags: Array.isArray(detail?.tags?.tags)
            ? detail.tags.tags.map((t) => t?.tag).filter(Boolean)
            : [],
          xRestrict: Number(detail?.xRestrict) || 0,
          isR18: Number(detail?.xRestrict) > 0,
          sanityLevel: Number(detail?.sl) || 0,
          illustType,
          isUgoira: illustType === 2,
          pageCount: Number(detail?.pageCount) || images.length,
          total: images.length,
          images,
          ugoira,
          description: detail?.description || null,
          createDate: detail?.createDate || null,
          width: Number(detail?.width) || null,
          height: Number(detail?.height) || null,
          bookmarkCount: Number(detail?.bookmarkCount) || null,
          likeCount: Number(detail?.likeCount) || null,
          viewCount: Number(detail?.viewCount) || null,
          aiType: Number(detail?.aiType) || 0,
          isOriginal: detail?.isOriginal === true,
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: [] }];
  }
}
