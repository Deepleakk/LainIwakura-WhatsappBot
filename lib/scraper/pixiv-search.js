/**
 * Name: pixiv-search
 * Creator: Azén
 * Description: Cari ilustrasi/manga Pixiv lewat endpoint ajax resmi — pakai cookie
 *              login kalau ada (hasil lebih banyak + filter R-18 aktif)
 * Date: 2026-10-28
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint: GET https://www.pixiv.net/ajax/search/illustrations/<keyword>
 *     ?word=<keyword>&order=<date_d|date|popular_desc>&mode=<all|safe|r18>
 *     &p=<page>&s_mode=s_tag_full&type=<illust_and_ugoira|illust|manga|all>&lang=en
 *   Bentuk balasan: { error:false, body:{ illust:{data:[…],total}, manga:{data:[…],total} } }
 * - TANPA cookie: pixiv balas 200 tapi `mode=r18` DIABAIKAN (hasil tetap mode all)
 *   dan total lebih kecil (tes 2026-10-28: "hatsune miku" anon total 2659 vs login 3100).
 * - DENGAN cookie login (PHPSESSID + cf_clearance): mode=r18 beneran nyaring
 *   (total 122 utk kata kunci yang sama) dan item R-18 ikut muncul sesuai setting
 *   "Show explicit content" akun.
 * - Cookie login di-hardcode di DEFAULT_COOKIE (lihat bawah) — 1 file only, tanpa file config.
 *   Masih bisa ditimpa opts.cookie / env PIXIV_COOKIE kalau perlu.
 *   Kalau cookie basi/403, request diulang SEKALI tanpa cookie (anon) biar ga total gagal.
 * - Item search TIDAK punya URL original (cuma thumbnail 250px); URL asli ada di
 *   pixiv-dl.js (/ajax/illust/<id>/pages). Field `artwork` sengaja dipertahankan
 *   supaya command lama (pixivsearch) tetap jalan.
 * - xRestrict: 0 = aman, 1 = R-18, 2 = R-18G. aiType: 0/2 = bukan AI, 1/3 = AI.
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

/** cookie dari opts / env / file (diam-diam kosong kalau tidak ada) */
export function loadCookie(opts = {}) {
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

const mapItem = (item) => ({
  id: String(item?.id || ''),
  title: item?.title || item?.alt || null,
  artwork: BASE_URL + '/en/artworks/' + item?.id,
  author: item?.userName || null,
  authorId: item?.userId ? String(item.userId) : null,
  authorUrl: item?.userId ? BASE_URL + '/en/users/' + item.userId : null,
  tags: Array.isArray(item?.tags) ? item.tags.filter((t) => typeof t === 'string') : [],
  pageCount: Number(item?.pageCount) || 1,
  width: Number(item?.width) || null,
  height: Number(item?.height) || null,
  thumbnail: item?.url || null,
  xRestrict: Number(item?.xRestrict) || 0,
  isR18: Number(item?.xRestrict) > 0,
  aiType: Number(item?.aiType) || 0,
  createDate: item?.createDate || null,
  illustType: Number(item?.illustType) || 0,
});

/**
 * @param {string} query  kata kunci (tag/judul)
 * @param {number} [page=1]  halaman hasil (1..)
 * @param {object} [opts]
 * @param {string} [opts.cookie]   cookie pixiv manual (default: env/file)
 * @param {'all'|'safe'|'r18'} [opts.mode='all']
 * @param {'date_d'|'date'|'popular_desc'} [opts.order='date_d']
 * @param {'all'|'illust'|'manga'|'illust_and_ugoira'} [opts.type='illust_and_ugoira']
 * @param {number} [opts.limit=0]  batasi jumlah item (0 = semua)
 * @returns {Promise<[{creator:string,status:number,response:string,page:number,total?:number,mode?:string,loggedIn?:boolean},{data:object[]}]>}
 */
export async function search(query, page = 1, opts = {}) {
  try {
    if (typeof query !== 'string' || !query.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Query kosong', page }, { data: [] }];
    }
    const p = Math.max(Number.parseInt(page, 10) || 1, 1);
    const mode = ['all', 'safe', 'r18'].includes(opts.mode) ? opts.mode : 'all';
    const order = ['date_d', 'date', 'popular_desc'].includes(opts.order) ? opts.order : 'date_d';
    const type = ['all', 'illust', 'manga', 'illust_and_ugoira'].includes(opts.type) ? opts.type : 'illust_and_ugoira';
    const limit = Math.max(Number.parseInt(opts.limit, 10) || 0, 0);
    const keyword = encodeURIComponent(query.trim());
    const url =
      `${BASE_URL}/ajax/search/illustrations/${keyword}?word=${keyword}` +
      `&order=${order}&mode=${mode}&p=${p}&s_mode=s_tag_full&type=${type}&lang=en`;

    const cookie = loadCookie(opts);
    const attempt = async (ck) => {
      const res = await axios.get(url, {
        httpsAgent: AGENT,
        timeout: 25000,
        maxRedirects: 3,
        validateStatus: () => true,
        headers: buildHeaders(ck),
      });
      return res;
    };

    let usedCookie = Boolean(cookie);
    let res = await attempt(usedCookie ? cookie : '');
    // cookie basi → ulang sekali tanpa cookie
    if (usedCookie && (res.status === 403 || res.data?.error === true)) {
      await sleep(rand(300, 700));
      res = await attempt('');
      usedCookie = false;
    }

    if (res.status !== 200 || res.data?.error) {
      const status = res.status !== 200 ? res.status : res.data?.error === true ? 403 : 502;
      return [
        {
          creator: 'Azén',
          status,
          response: status === 403 ? 'Forbidden (login pixiv / konten dibatasi)' : HTTP_STATUS[status] ?? 'Unknown',
          page: p,
        },
        { data: [] },
      ];
    }

    const body = res.data?.body || {};
    const pick = (key) => (type === 'manga' ? [] : body?.[key]?.data || []);
    const data = [...pick('illust'), ...pick('manga')].map(mapItem);
    const total = Number(body?.illust?.total ?? body?.manga?.total ?? data.length) || data.length;
    const finalData = limit > 0 ? data.slice(0, limit) : data;

    if (!finalData.length) {
      return [{ creator: 'Azén', status: 404, response: 'Tidak ada hasil', page: p, total, mode, loggedIn: usedCookie }, { data: [] }];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK', page: p, total, mode, loggedIn: usedCookie },
      { data: finalData },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response, page }, { data: [] }];
  }
}
