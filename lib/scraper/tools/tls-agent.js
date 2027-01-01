/**
 * Name: tls-agent
 * Creator: Azén
 * Description: HTTP client dengan TLS/HTTP2 fingerprint Chrome — request lewat biner
 *              curl-impersonate (BoringSSL) supaya lolos Cloudflare/JA3 di situs yang
 *              memblokir Node https biasa (Facebook, ChatGPT, dkk). Murni spawn biner,
 *              tanpa browser.
 * Date: 2026-10-20
 * Tools/Library: Nodejs (child_process.spawn)
 *
 * Autodetect biner (urutan resolusi — biar repo tidak bergantung file vendor):
 *     1) env CURL_IMPERSONATE_BIN (path biner pilihan sendiri — selalu menang)
 *     2) "curl-impersonate-chrome" di PATH (brew/apt/build-from-source)
 *     3) lokasi instal umum di luar PATH (/opt/homebrew/bin, /usr/local/bin, dst)
 *     4) biner vendor per-arch di lib/scraper/bin/ (jaring pengaman zero-setup)
 *     5) error informatif berisi matriks arsitektur di bawah
 *
 * Matriks arsitektur (varian vendor):
 *   linux-x64    → curl-impersonate-chrome-linux-x86
 *   linux-arm64  → curl-impersonate-chrome-linux-aarch64
 *   darwin-x64   → curl-impersonate-chrome-darwin-x86
 *   darwin-arm64 → memakai varian darwin-x86 (jalan di Apple Silicon via Rosetta 2;
 *                   kalau exec format error → pesan error menyebut Rosetta)
 *
 * Catatan:
 * - Preset TLS = chrome-116 (flag `--ciphers`, `--alps`, `--tls-permute-extensions`,
 *   `--cert-compression brotli`, HTTP/2) + header Sec-CH-UA/UA Chrome 116 — terbukti
 *   menembus chatgpt.com & facebook.com (axios polos dibalas400 di keduanya).
 * - Cookie jar default dipakai bersama di $TMPDIR/azn-impersonate-cookies.txt (stabil
 *   antar request). Untuk Cookie EKSPISIT dari pemanggil (mis. opts.cookie Facebook)
 *   kirim noJar:true supaya jar tidak ikut terkirim.
 * - Biner berbasis glibc: di distro musl (Alpine) build sendiri lalu taruh di PATH
 *   atau arahkan CURL_IMPERSONATE_BIN.
 */

import { spawn } from 'node:child_process';
import { existsSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/* ---------- preset chrome-116 (argv siap pakai) ---------- */
const PRESET_FLAGS = [
  '--ciphers',
  'TLS_AES_128_GCM_SHA256,TLS_AES_256_GCM_SHA384,TLS_CHACHA20_POLY1305_SHA256,' +
    'ECDHE-ECDSA-AES128-GCM-SHA256,ECDHE-RSA-AES128-GCM-SHA256,ECDHE-ECDSA-AES256-GCM-SHA384,' +
    'ECDHE-RSA-AES256-GCM-SHA384,ECDHE-ECDSA-CHACHA20-POLY1305,ECDHE-RSA-CHACHA20-POLY1305,' +
    'ECDHE-RSA-AES128-SHA,ECDHE-RSA-AES256-SHA,AES128-GCM-SHA256,AES256-GCM-SHA384,' +
    'AES128-SHA,AES256-SHA',
  '--http2',
  '--http2-no-server-push',
  '--compressed',
  '--tlsv1.2',
  '--alps',
  '--tls-permute-extensions',
  '--cert-compression',
  'brotli',
];

const PRESET_HEADERS = {
  'sec-ch-ua': '"Chromium";v="116", "Not A;Brand";v="99", "Google Chrome";v="116"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': 'Windows',
  'Upgrade-Insecure-Requests': '1',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-User': '?1',
  'Sec-Fetch-Dest': 'document',
  'Accept-Encoding': 'gzip, deflate, br',
  'Accept-Language': 'en-US,en;q=0.9',
};

/** UA preset — dipakai konsumen biar fingerprint di body attestation selaras dgn header. */
export const ua = PRESET_HEADERS['User-Agent'];

/* ---------- matriks biner per-arch + autodetect ---------- */
const BIN_DIR = fileURLToPath(new URL('../bin/', import.meta.url));
const BIN_MAP = {
  'linux-x64': 'curl-impersonate-chrome-linux-x86',
  'linux-arm64': 'curl-impersonate-chrome-linux-aarch64',
  'darwin-x64': 'curl-impersonate-chrome-darwin-x86',
  'darwin-arm64': 'curl-impersonate-chrome-darwin-x86', // via Rosetta 2
};
const COMMON_DIRS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
  '/snap/bin',
  `${process.env.HOME || ''}/.local/bin`,
  `${process.env.HOME || ''}/bin`,
];

const DEFAULT_JAR = join(tmpdir(), 'azn-impersonate-cookies.txt');
const ENV_BIN = 'CURL_IMPERSONATE_BIN';
let resolvedBin = null;

const fail = (message) => {
  const err = new Error(message);
  err.code = 'TLS_AGENT_BINARY';
  return err;
};

function ensureExec(p) {
  try {
    chmodSync(p, 0o755);
  } catch { /* sudah exec atau baca-saja */ }
  return p;
}

function resolveBinary() {
  if (resolvedBin) return resolvedBin;
  const env = process.env[ENV_BIN];
  if (env) {
    if (!existsSync(env)) throw fail(`${ENV_BIN} menunjuk file yang tidak ada: ${env}`);
    resolvedBin = env;
    return resolvedBin;
  }
  for (const dir of String(process.env.PATH || '').split(':').filter(Boolean)) {
    const p = join(dir, 'curl-impersonate-chrome');
    if (existsSync(p)) return (resolvedBin = ensureExec(p));
  }
  for (const dir of COMMON_DIRS) {
    if (!dir || dir === '/') continue;
    const p = join(dir, 'curl-impersonate-chrome');
    if (existsSync(p)) return (resolvedBin = ensureExec(p));
  }
  const name = BIN_MAP[`${process.platform}-${process.arch}`];
  if (name) {
    const p = join(BIN_DIR, name);
    if (existsSync(p)) return (resolvedBin = ensureExec(p));
  }
  const arch = `${process.platform}-${process.arch}`;
  throw fail(
    `biner curl-impersonate tidak ditemukan untuk ${arch}. ` +
      `Opsi: (1) env ${ENV_BIN}=/path/curl-impersonate-chrome, ` +
      `(2) pasang curl-impersonate sistem (PATH / ${COMMON_DIRS[0]}), ` +
      `(3) vendor ${BIN_MAP[arch] || '<nama-arch>'} ke lib/scraper/bin/. ` +
      `Matriks vendor: ${Object.keys(BIN_MAP).join(', ')} (darwin-arm64 via Rosetta 2).`
  );
}

/* ---------- parser respons ---------- */
function parseResponse(raw) {
  // dengan -L ada beberapa blok header; status/headers final = blok TERAKHIR,
  // body = isi setelah blok terakhir (blok-blok intermediate dibuang)
  const re = /^HTTP\/(?:[\d.]+|2)\s+(\d{3})[^\n]*\r?\n/gm;
  let mm; let last = null;
  while ((mm = re.exec(raw))) last = { index: mm.index, status: Number(mm[1]) };
  if (!last) return { status: 0, headers: {}, body: raw };
  const he = raw.indexOf('\r\n\r\n', last.index);
  const head = raw.slice(last.index, he === -1 ? raw.length : he);
  const body = he === -1 ? '' : raw.slice(he + 4);
  const lines = head.split('\r\n');
  const headers = {};
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].indexOf(':');
    if (c > 0) headers[lines[i].slice(0, c).trim().toLowerCase()] = lines[i].slice(c + 1).trim();
  }
  return { status: last.status, headers, body };
}

/* ---------- request utama ---------- */
/**
 * @param {object} o
 * @param {string} o.url
 * @param {'GET'|'POST'} [o.method='GET']
 * @param {Record<string,string>} [o.headers]  menimpa preset (case-insensitive)
 * @param {string|URLSearchParams} [o.body]
 * @param {string} [o.contentType]
 * @param {boolean} [o.form]
 * @param {boolean} [o.follow]     ikuti redirect (-L)
 * @param {boolean} [o.effective]  sertakan effectiveUrl final setelah follow
 * @param {boolean} [o.noJar]      matikan cookie jar bersama (untuk Cookie eksplisit)
 * @param {number} [o.timeout=45]  detik
 * @param {string} [o.jar]
 * @returns {Promise<{status:number, headers:Record<string,string>, body:string, error:{code:string,message:string}|null}>}
 */
export function request(o) {
  return new Promise((resolve) => {
    let bin;
    try {
      bin = resolveBinary();
    } catch (e) {
      resolve({ status: 0, headers: {}, body: '', error: { code: e.code || 'BIN', message: e.message } });
      return;
    }

    const jar = o.noJar ? null : o.jar || DEFAULT_JAR;
    const timeout = Number.isFinite(o.timeout) ? o.timeout : 45;

    const merged = new Map();
    for (const [k, v] of Object.entries(PRESET_HEADERS)) merged.set(k.toLowerCase(), [k, v]);
    for (const [k, v] of Object.entries(o.headers || {})) merged.set(k.toLowerCase(), [k, String(v)]);

    let body = o.body;
    if (body instanceof URLSearchParams) body = body.toString();
    let contentType = o.contentType;
    if (!contentType && o.form) contentType = 'application/x-www-form-urlencoded;charset=UTF-8';
    if (contentType) merged.set('content-type', ['Content-Type', contentType]);

    const args = [...PRESET_FLAGS, '-sS', '-i', '-N', '--max-time', String(timeout)];
    if (o.follow) args.push('-L');
    if (o.effective && o.follow) args.push('-w', '\\n%{url_effective}');
    if (jar) args.push('-b', jar, '-c', jar);
    for (const [, [k, v]] of merged) args.push('-H', `${k}: ${v}`);
    if ((o.method || 'GET') === 'POST' && o.url) args.push('-X', 'POST');
    if (body !== undefined && body !== null) args.push('--data-binary', String(body));
    args.push(o.url);

    const chunks = [];
    let errBuf = '';
    let settled = false;
    const done = (result) => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    let proc;
    try {
      proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      done({ status: 0, headers: {}, body: '', error: { code: 'SPAWN', message: String(e && e.message) } });
      return;
    }

    proc.stdout.on('data', (c) => chunks.push(c));
    proc.stderr.on('data', (c) => {
      errBuf += c.toString('utf8');
      if (errBuf.length > 8192) errBuf = errBuf.slice(-8192);
    });
    proc.on('error', (e) => {
      let msg = `gagal menjalankan biner ${bin}: ${e.message}`;
      if (e.code === 'ENOEXEC') msg += ' — di darwin-arm64 pasang Rosetta 2, atau set env ' + ENV_BIN;
      if (process.platform === 'linux') msg += ' — Alpine/musl? build curl-impersonate sendiri lalu taruh di PATH.';
      done({ status: 0, headers: {}, body: '', error: { code: e.code || 'SPAWN', message: msg } });
    });
    proc.on('close', (code) => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const parsed = parseResponse(raw);
      if (o.effective) {
        const nl = parsed.body.lastIndexOf('\nhttp');
        if (nl >= 0) {
          parsed.effectiveUrl = parsed.body.slice(nl + 1).trim();
          parsed.body = parsed.body.slice(0, nl);
        }
      }
      if (parsed.status > 0) {
        done({ ...parsed, error: code === 28 ? { code: 'TIMEOUT', message: `timeout ${timeout}s` } : null });
        return;
      }
      if (code === 28) {
        done({ ...parsed, error: { code: 'TIMEOUT', message: `timeout ${timeout}s` } });
        return;
      }
      done({ ...parsed, error: { code: `EXIT_${code}`, message: (errBuf || `curl exit ${code}`).trim().slice(0, 400) } });
    });
  });
}
