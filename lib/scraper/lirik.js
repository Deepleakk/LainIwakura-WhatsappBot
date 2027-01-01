/**
 * Name: lirik
 * Creator: Azén
 * Description: Cari lirik lagu berdasarkan nama artis + judul (API lyrics.ovh,
 *              keyless, tanpa browser)
 * Date: 2026-10-23
 * Tools/Library: Nodejs/axios
 *
 * Catatan penting:
 * - Endpoint: GET https://api.lyrics.ovh/v1/<artis>/<judul> → JSON {lyrics}.
 *   Gratis, TANPA API key. Nama artis & judul di-encode ke URL (spasi → %20).
 * - Lagu tidak ditemukan → balasan HTTP 404 / body {"error":"No lyrics found"}.
 * - Teks lirik dari API ini suka ada "\r\n" + spasi ganda/baris kosong di awal —
 *   dirapikan (ambil section [Verse]/[Chorus] tetap dipertahankan apa adanya).
 * - Pencarian pakai nama artis harus cukup dikenal (mis. "Sheila on 7",
 *   "Tulus", "Coldplay"). Kalau ragu, masukkan nama depan artis saja.
 */

import axios from 'axios';
import { Agent as HttpsAgent } from 'node:https';

const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const API_BASE = 'https://api.lyrics.ovh/v1';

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

/** rapikan teks lirik: normalisasi newline, buang spasi berlebih di akhir baris */
function rapikan(teks) {
  return String(teks || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * @param {string} artis  nama artis/band (mis. "Sheila on 7")
 * @param {string} judul  judul lagu (mis. "Dan")
 * @returns {Promise<[{creator:string,status:number,response:string},{data:object|null}]>}
 */
export async function lirik(artis, judul) {
  try {
    if (typeof artis !== 'string' || !artis.trim() || typeof judul !== 'string' || !judul.trim()) {
      return [{ creator: 'Azén', status: 400, response: 'Butuh nama artis dan judul lagu' }, { data: null }];
    }
    const a = artis.trim();
    const j = judul.trim();

    await sleep(rand(300, 800)); // jeda acak biar sopan

    const res = await axios.get(`${API_BASE}/${encodeURIComponent(a)}/${encodeURIComponent(j)}`, {
      httpsAgent: AGENT,
      timeout: 30000,
      maxRedirects: 3,
      validateStatus: () => true,
      headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
    });

    const json = res.data || {};
    const teks = rapikan(json?.lyrics);
    if (res.status !== 200 || !teks) {
      const msg = String(json?.error || '').trim();
      const notFound = res.status === 404 || /no lyrics|not found/i.test(msg);
      return [
        {
          creator: 'Azén',
          status: notFound ? 404 : res.status === 200 ? 502 : res.status,
          response: notFound ? `Lirik "${j}" oleh "${a}" tidak ditemukan (cek ejaan artis/judul)` : msg || HTTP_STATUS[res.status] || 'Unknown',
        },
        { data: null },
      ];
    }

    return [
      { creator: 'Azén', status: 200, response: 'OK' },
      {
        data: {
          artis: a,
          judul: j,
          lirik: teks,
          jumlahBaris: teks.split('\n').length,
        },
      },
    ];
  } catch (err) {
    const mapped = mapTransport(err);
    return [{ creator: 'Azén', status: mapped.status, response: mapped.response }, { data: null }];
  }
}
