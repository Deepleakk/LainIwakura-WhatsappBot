/**
 * Name: savetiktok-downloader
 * Creator: Azén
 * Description: Download TikTok video without watermark via savetiktok.id API
 * Date: 2026-10-09
 * Tools: axios
 * Library: Nodejs
 **/

import axios from 'axios';
import FormData from 'form-data';

const BASE_URL = 'https://savetiktok.id';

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

/**
 * Download TikTok video (no watermark) + audio
 * @param {string} url - TikTok video URL
 * @returns {Promise<Array>}
 */
export async function downloader(url) {
  try {
    if (!url || typeof url !== 'string') {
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

    const form = new FormData();
    form.append('url', url.trim());

    const { data, status } = await axios.post(
      `${BASE_URL}/api/downloader.php`,
      form,
      {
        headers: {
          ...form.getHeaders(),
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Origin: 'https://savetiktok.id',
          Referer: 'https://savetiktok.id/',
        },
        timeout: 30000,
      }
    );

    if (!data?.success) {
      return [
        {
          creator: 'Azén',
          status: 400,
          response: data?.message || 'Bad Request',
        },
        {
          data: [],
        },
      ];
    }

    const result = {
      title: data.title || null,
      author: data.author || null,
      duration: data.duration || null,
      cover: data.cover || null,
      music_title: data.music_title || null,
      video_nowm: data.video_nowm || null,
      audio: data.audio || null,
      filename_nowm: data.filename_nowm || null,
      filename_audio: data.filename_audio || null,
    };

    return [
      {
        creator: 'Azén',
        status,
        response: HTTP_STATUS[status] ?? 'Unknown',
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

