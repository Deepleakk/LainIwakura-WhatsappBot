/**
 * Name: cuaca
 * Creator: Azén
 * Description: Cek cuaca realtime + prakiraan 7 hari sebuah kota (Indonesia)
 *              lewat API publik keyless (OpenStreetMap Nominatim + Open-Meteo)
 * Date: 2026-10-23
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Dua langkah: (1) geocode nama kota → lat/lon via Nominatim OpenStreetMap
 *   (https://nominatim.openstreetmap.org/search?q=<kota>&format=json&limit=1),
 *   (2) forecast via Open-Meteo (https://api.open-meteo.com/v1/forecast) dengan
 *   current + daily, timezone=auto. Dua-duanya GRATIS & TANPA API key.
 * - Nominatim minta User-Agent yang jelas (sudah dipasang) dan max ~1 req/detik;
 *   scraper ini kasih jeda acak sebelum request.
 * - Kode cuaca Open-Meteo pakai standar WMO (0..99) → diterjemahkan ke bahasa
 *   Indonesia lewat tabel WMO di bawah. Kode tidak dikenal → "Tidak diketahui".
 * - Nama kota Indonesia cukup "Jakarta", "Bandung", "Kota Surabaya", dsb.
 *   Kalau kota tidak ketemu → 404 (coba nama lain / tambah "Kota"/"Kabupaten").
 * - Satuan bawaan Open-Meteo: suhu °C, angin km/jam, kelembapan %.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const GEO_BASE = 'https://nominatim.openstreetmap.org/search';
const FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';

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

/** terjemahan kode cuaca WMO → bahasa Indonesia */
const WMO = {
  0: 'Cerah',
  1: 'Cerah berawan',
  2: 'Berawan sebagian',
  3: 'Berawan tebal / mendung',
  45: 'Kabut',
  48: 'Kabut beku',
  51: 'Gerimis ringan',
  53: 'Gerimis sedang',
  55: 'Gerimis lebat',
  56: 'Gerimis beku ringan',
  57: 'Gerimis beku lebat',
  61: 'Hujan ringan',
  63: 'Hujan sedang',
  65: 'Hujan lebat',
  66: 'Hujan beku ringan',
  67: 'Hujan beku lebat',
  71: 'Salju ringan',
  73: 'Salju sedang',
  75: 'Salju lebat',
  77: 'Butir salju',
  80: 'Hujan lokal ringan',
  81: 'Hujan lokal sedang',
  82: 'Hujan lokal lebat',
  85: 'Hujan salju ringan',
  86: 'Hujan salju lebat',
  95: 'Badai petir',
  96: 'Badai petir + hujan es ringan',
  99: 'Badai petir + hujan es lebat',
};
const describe = (code) => WMO[Number(code)] || 'Tidak diketahui';

/**
 * @param {string} kota  nama kota (contoh: "Jakarta", "Kota Bandung")
 * @param {object} [opts]
 * @param {number} [opts.days=7]  jumlah hari prakiraan (1-14)
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function cuaca(kota, opts = {}) {
  try {
    if (typeof kota !== 'string' || !kota.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Nama kota kosong' }, { data: null }];
    }
    const nama = kota.trim();
    const days = Math.min(Math.max(Number.parseInt(opts?.days, 10) || 7, 1), 14);

    await sleep(rand(300, 800)); // sopan ke Nominatim

    // 1) geocode
    const geo = await axios.get(GEO_BASE, {
      httpsAgent: AGENT,
      timeout: 30000,
      maxRedirects: 3,
      validateStatus: () => true,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
      params: { q: nama, format: 'json', limit: 1, countrycodes: 'id' },
    });
    const place = Array.isArray(geo.data) ? geo.data[0] : null;
    if (geo.status !== 200 || !place) {
      return [{ creator: 'Azén', status: 404, response: `Kota "${nama}" tidak ditemukan (coba nama lain)` }, { data: null }];
    }
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    const namaLokasi = String(place.display_name || nama).split(',')[0].trim();

    // 2) forecast
    const fc = await axios.get(FORECAST_BASE, {
      httpsAgent: AGENT,
      timeout: 30000,
      maxRedirects: 3,
      validateStatus: () => true,
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      params: {
        latitude: lat,
        longitude: lon,
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: 'auto',
        forecast_days: days,
      },
    });
    if (fc.status !== 200 || !fc.data?.current) {
      return [{ creator: 'Azén', status: 502, response: 'Open-Meteo tidak mengembalikan data cuaca' }, { data: null }];
    }
    const cur = fc.data.current;
    const daily = fc.data.daily || {};
    const prakiraan = [];
    for (let i = 0; i < (daily.time || []).length; i++) {
      const code = (daily.weather_code || [])[i];
      prakiraan.push({
        tanggal: (daily.time || [])[i] || null,
        kondisi: describe(code),
        kode: code ?? null,
        suhuMax: (daily.temperature_2m_max || [])[i] ?? null,
        suhuMin: (daily.temperature_2m_min || [])[i] ?? null,
        peluangHujan: (daily.precipitation_probability_max || [])[i] ?? null,
      });
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          kota: namaLokasi,
          alamat: String(place.display_name || '').trim(),
          lat,
          lon,
          timezone: fc.data.timezone || null,
          waktu: cur.time || null,
          suhu: cur.temperature_2m ?? null,
          terasa: cur.apparent_temperature ?? null,
          kelembapan: cur.relative_humidity_2m ?? null,
          angin: cur.wind_speed_10m ?? null,
          kondisi: describe(cur.weather_code),
          kode: cur.weather_code ?? null,
          satuan: { suhu: '°C', angin: 'km/jam', kelembapan: '%' },
          prakiraan,
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
