/**
 * Name: jadwal-sholat
 * Creator: Azén
 * Description: Jadwal sholat harian sebuah kota Indonesia (API Al-Adhan, keyless)
 *              — ketik "request" untuk lihat daftar kota yang didukung
 * Date: 2026-10-23
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint: GET https://api.aladhan.com/v1/timingsByCity?city=<kota>&country=Indonesia
 *   &method=20 → JSON gratis, TANPA API key. method=20 = KEMENAG (Kementerian
 *   Agama RI), cocok untuk jadwal sholat Indonesia.
 * - MODE DAFTAR KOTA: kalau argumen kota = "request" (huruf besar/kecil bebas)
 *   atau opts.list = true, scraper TIDAK memanggil API — balikin daftar kota
 *   Indonesia yang didukung (array statis di bawah) supaya user bisa lihat dulu.
 * - Nama kota harus dikenali Al-Adhan; kota dengan nama umum ("Bandung",
 *   "Jakarta", "Surabaya") paling aman. Kota tidak ketemu → 404 + saran "request".
 * - Balasan berisi tanggal Masehi + Hijriah, timezone, dan jam: imsak, fajr,
 *   sunrise, dhuhr, asr, sunset, maghrib, isha, midnight.
 * - Jam dikembalikan apa adanya (string "HH:MM") sesuai timezone kota dari API.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const API_BASE = 'https://api.aladhan.com/v1/timingsByCity';
const DEFAULT_METHOD = 20; // KEMENAG RI

/** daftar kota Indonesia yang umum dipakai (untuk mode "request") */
const DAFTAR_KOTA = [
  'Banda Aceh', 'Medan', 'Padang', 'Pekanbaru', 'Batam', 'Tanjung Pinang', 'Jambi', 'Palembang',
  'Bengkulu', 'Pangkal Pinang', 'Bandar Lampung', 'Metro', 'Serang', 'Cilegon', 'Tangerang',
  'Tangerang Selatan', 'Jakarta', 'Depok', 'Bekasi', 'Bogor', 'Bandung', 'Cimahi', 'Sukabumi',
  'Tasikmalaya', 'Cirebon', 'Purwokerto', 'Semarang', 'Solo', 'Magelang', 'Salatiga', 'Yogyakarta',
  'Surabaya', 'Sidoarjo', 'Gresik', 'Malang', 'Kediri', 'Madiun', 'Probolinggo', 'Jember',
  'Banyuwangi', 'Denpasar', 'Singaraja', 'Mataram', 'Kupang', 'Pontianak', 'Singkawang',
  'Banjarmasin', 'Banjarbaru', 'Palangkaraya', 'Samarinda', 'Balikpapan', 'Bontang', 'Tanjung Selor',
  'Tarakan', 'Manado', 'Bitung', 'Tomohon', 'Gorontalo', 'Palu', 'Donggala', 'Kendari', 'Bau-Bau',
  'Makassar', 'Parepare', 'Palopo', 'Majene', 'Mamuju', 'Ambon', 'Tual', 'Ternate', 'Tidore',
  'Sofifi', 'Manokwari', 'Sorong', 'Jayapura', 'Merauke', 'Timika', 'Nabire', 'Wamena', 'Biak',
];

const HTTP_STATUS = {
  200: 'OK',
  400: 'Bad Request',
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

const isRequestMode = (kota, opts) =>
  opts?.list === true || /^request$/i.test(String(kota || '').trim()) || /^daftar$/i.test(String(kota || '').trim());

/**
 * @param {string} kota  nama kota Indonesia, atau "request" untuk lihat daftar kota
 * @param {object} [opts]
 * @param {boolean} [opts.list]  paksa mode daftar kota
 * @param {number}  [opts.method=20]  metode perhitungan Al-Adhan (20 = KEMENAG)
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function jadwalSholat(kota, opts = {}) {
  try {
    // mode daftar kota (tanpa hit API)
    if (isRequestMode(kota, opts)) {
      return [
        { creator: 'Azén', status: 200, response: 'OK' },
        {
          data: {
            mode: 'daftar-kota',
            total: DAFTAR_KOTA.length,
            daftarKota: DAFTAR_KOTA,
            catatan: "Panggil jadwalSholat('<nama kota>') untuk jadwal harian.",
          },
        },
      ];
    }

    if (typeof kota !== 'string' || !kota.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Nama kota kosong (pakai "request" untuk lihat daftar)' }, { data: null }];
    }
    const nama = kota.trim();
    const method = Number.isFinite(Number.parseInt(opts?.method, 10)) ? Number.parseInt(opts.method, 10) : DEFAULT_METHOD;

    await sleep(rand(300, 800)); // jeda acak biar sopan

    const res = await axios.get(API_BASE, {
      httpsAgent: AGENT,
      timeout: 30000,
      maxRedirects: 3,
      validateStatus: () => true,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
      params: { city: nama, country: 'Indonesia', method },
    });

    const json = res.data || {};
    if (res.status !== 200 || Number(json?.code) !== 200 || !json?.data) {
      const msg = String(json?.data || json?.status || HTTP_STATUS[res.status] || 'Unknown').slice(0, 160);
      // Al-Adhan kadang balas HTTP 200 + {code:400,data:"Geocoding is temporarily
      // unavailable..."} untuk kota yang tidak dikenali → perlakukan sebagai 404.
      const notFound =
        res.status === 400 ||
        /not found|unable to find|invalid|geocoding|no result|city/i.test(msg) ||
        Number(json?.code) === 400;
      return [
        {
          creator: 'Azén',
          status: notFound ? 404 : res.status === 200 ? 502 : res.status,
          response: notFound ? `Kota "${nama}" tidak dikenali (pakai "request" untuk lihat daftar kota)` : msg,
        },
        { data: null },
      ];
    }

    const d = json.data;
    const t = d.timings || {};
    const g = d.date?.gregorian || {};
    const h = d.date?.hijri || {};
    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          kota: nama,
          negara: 'Indonesia',
          tanggal: g.date || null,
          tanggalLengkap: g.readable || null,
          tanggalHijriah: h.date ? `${h.date} ${h.month?.en || ''} ${h.year || ''}`.trim() : null,
          timezone: d.meta?.timezone || null,
          method: Number(d.meta?.method?.id || method),
          jadwal: {
            imsak: t.Imsak || null,
            subuh: t.Fajr || null,
            terbit: t.Sunrise || null,
            dzuhur: t.Dhuhr || null,
            ashar: t.Asr || null,
            terbenam: t.Sunset || null,
            maghrib: t.Maghrib || null,
            isya: t.Isha || null,
            tengahMalam: t.Midnight || null,
          },
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
