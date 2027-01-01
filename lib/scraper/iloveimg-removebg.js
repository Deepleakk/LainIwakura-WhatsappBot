/**
 * Name: iloveimg-removebg
 * Creator: Azén
 * Description: Remove image background via iLoveIMG. Accepts URL, Buffer, or file path; downloads first if URL, extracts per-session taskId from the tool page, uploads, then returns the processed PNG.
 * Date: 2026-10-12
 * Tools: axios, form-data
 * Library: Nodejs
 **/

import axios from 'axios';
import FormData from 'form-data';
import { Agent as HttpsAgent } from 'node:https';

// Force IPv4 — Node's happy-eyeballs (IPv6-first) times out against
// Cloudflare hosts inside proot; curl/IPv4 works fine.
const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });

const PAGE_URL = 'https://www.iloveimg.com/remove-background';
const API_BASE = 'https://api6g.iloveimg.com/v1';
const TASK_NAME = 'iloveimg-background-removed';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const HTTP_STATUS = {
  200: 'OK',
  301: 'Moved Permanently',
  302: 'Found',
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const PAGE_HEADERS = {
  'User-Agent': UA,
  Accept:
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

/**
 * Resolve any supported input into a Buffer + metadata.
 * @param {string|Buffer} input - URL, Buffer, or file path
 * @returns {Promise<{buffer: Buffer, filename: string, mimetype: string}>}
 */
async function resolveBuffer(input) {
  if (Buffer.isBuffer(input)) {
    return {
      buffer: input,
      filename: 'image.jpg',
      mimetype: 'image/jpeg',
    };
  }

  if (typeof input === 'string') {
    // URL — download into a Buffer first
    if (input.startsWith('http')) {
      const res = await axios.get(input, {
        responseType: 'arraybuffer',
        timeout: 30000,
        httpsAgent: AGENT,
        headers: {
          'User-Agent': UA,
        },
      });
      const mime = res.headers['content-type']?.split(';')[0] || 'image/jpeg';
      const ext = mime.includes('png')
        ? 'png'
        : mime.includes('webp')
          ? 'webp'
          : 'jpg';
      return {
        buffer: Buffer.from(res.data),
        filename: `image.${ext}`,
        mimetype: mime,
      };
    }

    // file path
    const { readFileSync, existsSync } = await import('node:fs');
    const { basename } = await import('node:path');
    if (!existsSync(input)) {
      throw new Error(`File tidak ditemukan: ${input}`);
    }
    const buffer = readFileSync(input);
    const filename = basename(input);
    const mimetype = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return {
      buffer,
      filename,
      mimetype,
    };
  }

  throw new Error('Input harus Buffer, URL string, atau file path');
}

/**
 * Extract the per-session taskId inlined in the tool page HTML.
 * @returns {Promise<string>}
 */
async function getSession() {
  const { data: html } = await axios.get(PAGE_URL, {
    headers: PAGE_HEADERS,
    timeout: 30000,
    httpsAgent: AGENT,
  });
  const taskMatch = html.match(
    /ilovepdfConfig\.taskId\s*=\s*'([^']+)'/
  );
  if (!taskMatch) {
    throw new Error('Gagal ambil taskId dari halaman iLoveIMG');
  }
  const tokenMatch = html.match(
    /token["']?\s*[:=]\s*["']([A-Za-z0-9._-]{20,})["']/
  );
  if (!tokenMatch) {
    throw new Error('Gagal ambil token dari halaman iLoveIMG');
  }
  return {
    taskId: taskMatch[1],
    token: tokenMatch[1],
  };
}

/**
 * Remove image background via iLoveIMG.
 * @param {string|Buffer} input - URL, Buffer, or file path
 * @returns {Promise<Array>} [meta, { data }] per scraper convention
 */
export async function removeBackground(input) {
  try {
    if (!input || (typeof input !== 'string' && !Buffer.isBuffer(input))) {
      return [
        {
          creator: 'Azén',
          status: 400,
          response: 'Bad Request',
        },
        {
          data: [],
        },
      ];
    }

    // 1. Resolve input → Buffer (downloads first when given a URL)
    const { buffer, filename, mimetype } = await resolveBuffer(input);

    // 2. Get a fresh per-session taskId + token from the tool page
    const { taskId, token } = await getSession();

    // 3. Upload the image, tagged with the taskId
    const uploadForm = new FormData();
    uploadForm.append('task', taskId);
    uploadForm.append('preview', '0');
    uploadForm.append('file', buffer, {
      filename,
      contentType: mimetype,
    });

    const uploadRes = await axios.post(`${API_BASE}/upload`, uploadForm, {
      headers: {
        ...uploadForm.getHeaders(),
        Authorization: `Bearer ${token}`,
        'User-Agent': UA,
        Origin: 'https://www.iloveimg.com',
        Referer: 'https://www.iloveimg.com/',
      },
      timeout: 60000,
      httpsAgent: AGENT,
    });

    const serverFilename = uploadRes.data?.server_filename;
    if (!serverFilename) {
      return [
        {
          creator: 'Azén',
          status: 500,
          response: 'Internal Server Error',
        },
        {
          data: [],
        },
      ];
    }

    // 4. Trigger background removal — returns the processed PNG binary
    const taskForm = new FormData();
    taskForm.append('task', taskId);
    taskForm.append('server_filename', serverFilename);

    const taskRes = await axios.post(
      `${API_BASE}/removebackground`,
      taskForm,
      {
        headers: {
          ...taskForm.getHeaders(),
          Authorization: `Bearer ${token}`,
          'User-Agent': UA,
          Origin: 'https://www.iloveimg.com',
          Referer: 'https://www.iloveimg.com/',
        },
        responseType: 'arraybuffer',
        timeout: 120000,
        httpsAgent: AGENT,
      }
    );

    const result = {
      image: Buffer.from(taskRes.data),
      mime: taskRes.headers['content-type']?.split(';')[0] || 'image/png',
    };

    return [
      {
        creator: 'Azén',
        status: 200,
        response: 'OK',
      },
      {
        data: [result],
      },
    ];
  } catch (err) {
    const status = err.response?.status ?? 500;
    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
      },
      {
        data: [],
      },
    ];
  }
}
