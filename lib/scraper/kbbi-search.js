/**
 * Name: kbbi-search
 * Creator: Azén
 * Description: Search KBBI (Kamus Besar Bahasa Indonesia) via kbbi.web.id mirror; returns word, pronunciation, word class, senses with examples, sub-entries, and derived words.
 * Date: 2026-10-12
 * Tools: axios, cheerio
 * Library: Nodejs
 **/

import axios from 'axios';
import * as cheerio from 'cheerio';
import { Agent as HttpsAgent } from 'node:https';

// Force IPv4 — Node's happy-eyeballs (IPv6-first) times out against
// some hosts inside proot; curl/IPv4 works fine.
const AGENT = new HttpsAgent({ keepAlive: true, family: 4 });

const BASE_URL = 'https://kbbi.web.id';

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

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const decodeEntities = (s) =>
  (s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

// strip homograf superscript (buku1 -> buku)
const cleanHtml = (s) => decodeEntities(s).replace(/<sup>.*?<\/sup>/gs, '').trim();

// word-class token: v, n ki, Man, Kim, Ek, Ling, ...
const KELAS_RE = /^[A-Za-z]{1,6}(\s+[A-Za-z]{1,6})?$/;

// placeholder -> headword ("-- " / single "-" / "~")
const fillPlaceholder = (s, word) =>
  s
    .replace(/--/g, word)
    .replace(/~/g, word)
    .replace(/(^|[\s:;(])-([\s,;)]|$)/g, (_, a, b) => a + word + b)
    .replace(/\s+,/g, ',')
    .trim();

/**
 * Parse KBBI entry HTML into structured senses.
 * Structure rules learned from the mirror:
 *  - head opener <b>word</b> <em>kelas</em> text
 *  - <b>N</b> starts a new sense (first number reuses the opener sense)
 *  - <b>-- sub</b> (or single dash under derived words) = sub-entry, may hold its own senses
 *  - <b>mem·bu·ku·kan</b> after head = derived word block
 *  - numbers right after an example <em> = idiom sub-meanings -> sense.anak
 * @param {string} html
 * @returns {{word: string, lafal: string|null, kelas: string|null, homograf: number, senses: Array}|null}
 */
function parseEntry(html) {
  const $ = cheerio.load(html);
  const word = cleanHtml($('#w1 li a').first().html());
  const homograf = $('#w1 li a').length;
  const d1 = $('#d1').first();

  if (!word || !d1.length) return null;

  const plain = d1.text().replace(/\s+/g, ' ');
  const lafal = (plain.match(/\/([^/]{2,40})\//) || [])[1]?.trim() || null;
  const firstEm = d1.find('b').first().next('em');
  const kelas = firstEm.length ? cleanHtml(firstEm.html()) : null;

  let head = null; // { senses: [], sublesi?: [], turunan?: [] }
  let block = null; // head or current derived word
  let curSense = null;
  let curSub = null; // current sub-entry block
  let curChild = null; // idiom sub-meaning inside curSense
  let prevNode = null; // 'em' | 'b' | 'text' | 'br'
  let lastEmContoh = false;

  const pushSense = (holder, no) => {
    const s = { no, kelas: [], makna: '', contoh: [], _numbered: true };
    holder.senses.push(s);
    return s;
  };
  const newChild = (no) => {
    const c = { no, makna: '', contoh: [], kelas: [] };
    (curSense.anak = curSense.anak || []).push(c);
    return c;
  };

  d1.contents().each((_, node) => {
    if (node.type === 'text') {
      const txt = decodeEntities($(node).text());
      if (!txt.trim()) return; // whitespace must not reset prevNode (idiom detection)
      prevNode = 'text';
      if (curChild) curChild.makna += txt;
      else if (curSense) curSense.makna += txt;
      else if (curSub) {
        curSense = pushSense(curSub, curSub.senses.length + 1);
        curSense.makna += txt;
      } else if (block) {
        curSense = pushSense(block, 1);
        curSense.makna += txt;
      }
      return;
    }
    if (node.type !== 'tag') return;
    const $n = $(node);

    if (node.name === 'br') {
      prevNode = 'br';
      return;
    }

    if (node.name === 'b') {
      const wasEm = prevNode === 'em';
      prevNode = 'b';
      const txt = cleanHtml($n.html());
      if (/^\d+$/.test(txt)) {
        const holder = curSub || block;
        if (!holder) return;
        const no = Number(txt);
        if (curChild) {
          curChild = newChild(no); // continue idiom sub-meanings
        } else if (wasEm && lastEmContoh && no === 1 && curSense && curSense._numbered) {
          // example <em> followed by restart at 1 -> idiom sub-meaning
          curChild = newChild(no);
        } else if (
          curSense &&
          !curSense._numbered &&
          !curSense.makna.trim() &&
          holder.senses[holder.senses.length - 1] === curSense
        ) {
          curSense.no = no;
          curSense._numbered = true;
        } else {
          curChild = null;
          curSense = pushSense(holder, no);
        }
      } else if (/^-{1,2}\s*\S/.test(txt)) {
        // sub-entry: "-- acara" (under head), "- alami" (under derived word)
        prevNode = 'b';
        curChild = null;
        curSense = null;
        curSub = {
          kata: txt.replace(/^-{1,2}\s*/, '').trim(),
          senses: [],
        };
        (block || head || { senses: [] }).sublesi ||= [];
        (block || head).sublesi.push(curSub);
      } else if (!head) {
        // first word opener = headword
        head = { senses: [] };
        block = head;
        curSub = null;
        curChild = null;
        curSense = pushSense(head, 1);
        curSense._numbered = false;
      } else if (txt) {
        // derived word opener (mem·bu·ku·kan)
        block = { kata: txt, senses: [] };
        head.turunan ||= [];
        head.turunan.push(block);
        curSub = null;
        curChild = null;
        curSense = null;
      }
      lastEmContoh = false;
      return;
    }

    if (node.name === 'em') {
      prevNode = 'em';
      const txt = cleanHtml($n.html());
      const title = $n.attr('title') || '';
      const target = curChild || curSense;
      const isKelas = !!title || (KELAS_RE.test(txt) && target && !target.makna.trim() && !target.contoh.length);

      if (target && isKelas) {
        target.kelas.push(title || txt);
        lastEmContoh = false;
      } else if (target && txt) {
        target.contoh.push(fillPlaceholder(txt, word));
        lastEmContoh = true;
      } else if (txt) {
        // kelas of a sub-entry / derived block before its first sense
        const holder = curSub || block;
        if (holder && KELAS_RE.test(txt) && !holder.kelas) holder.kelas = title || txt;
        lastEmContoh = false;
      } else {
        lastEmContoh = false;
      }
      return;
    }
  });

  const fmtSense = (s) => {
    const o = { no: s.no };
    if (s.kelas?.length) o.kelas = [...new Set(s.kelas)].join(' ');
    o.makna = s.makna.replace(/\/[^/]*\//g, '').replace(/\s+/g, ' ').trim().replace(/[:;,]+$/, '');
    if (s.contoh?.length) o.contoh = s.contoh;
    if (s.anak?.length) {
      o.submakna = s.anak
        .map((c) => ({
          no: c.no,
          makna: c.makna.replace(/\s+/g, ' ').trim().replace(/[:;,]+$/, ''),
          ...(c.contoh.length ? { contoh: c.contoh } : {}),
        }))
        .filter((c) => c.makna);
      if (!o.submakna.length) delete o.submakna;
    }
    return o;
  };
  const fmtBlock = (b) => {
    const o = {};
    if (b.kata) o.kata = b.kata;
    if (b.kelas) o.kelas = b.kelas;
    o.senses = b.senses.map(fmtSense).filter((s) => s.makna || s.submakna);
    if (b.sublesi?.length) o.sublesi = b.sublesi.map(fmtBlock).filter((x) => x.senses.length);
    return o;
  };

  if (!head) return null;
  const out = {
    word,
    lafal,
    kelas,
    homograf,
    senses: head.senses.map(fmtSense).filter((s) => s.makna || s.submakna),
  };
  if (head.sublesi?.length) out.sublesi = head.sublesi.map(fmtBlock).filter((b) => b.senses.length);
  if (head.turunan?.length) out.turunan = head.turunan.map(fmtBlock).filter((b) => b.senses.length);
  return out;
}

/**
 * Search a word in KBBI.
 * @param {string} query - the word to look up
 * @returns {Promise<Array>} [meta, { data }] per scraper convention
 */
export async function search(query) {
  try {
    if (!query || typeof query !== 'string' || !query.trim()) {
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

    await delay(300 + Math.floor(Math.random() * 400));

    const { data: html, status } = await axios.get(BASE_URL + '/', {
      params: { w: query.trim() },
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
      timeout: 30000,
      httpsAgent: AGENT,
      validateStatus: () => true,
    });

    if (status !== 200) {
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

    const entry = parseEntry(html);

    if (!entry || !entry.senses.length) {
      return [
        {
          creator: 'Azén',
          status: 404,
          response: 'Not Found',
        },
        {
          data: [],
        },
      ];
    }

    return [
      {
        creator: 'Azén',
        status: 200,
        response: 'OK',
      },
      {
        data: [entry],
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
