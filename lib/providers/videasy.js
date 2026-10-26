'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');

const ENC_DEC_API = 'https://enc-dec.app/api/dec-videasy';
const WECOLLEGE_BASE = 'https://api.wecollege.net';
const REFERER = 'https://vidy.st/';

const HEADERS = {
  'Accept': '*/*',
  'Origin': 'https://vidy.st',
  'Referer': REFERER,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
};

/**
 * Videasy HTTP Stream Provider
 * High performance, zero Cloudflare challenge issues on datacenter IPs.
 * Full support for Movies & TV Series with 4K UHD (2160p), 1080p, 720p, and 480p.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!tmdbId) {
    return [];
  }

  try {
    // 1. Fetch ephemeral seed
    const seedRes = await axios.get(`${WECOLLEGE_BASE}/seed?mediaId=${encodeURIComponent(String(tmdbId))}`, {
      headers: HEADERS,
      timeout: 4000,
      validateStatus: s => s < 500
    });

    const seed = seedRes.data && seedRes.data.seed;
    if (!seed) {
      return [];
    }

    // 2. Fetch encrypted sources from primary server (miami supports 4K)
    const encTitle = encodeURIComponent(encodeURIComponent(title || 'Media'));
    const isTv = type === 'series' || type === 'tv';
    const server = 'miami';
    const enc = '2';

    const sourceUrl = isTv
      ? `${WECOLLEGE_BASE}/${server}/sources?title=${encTitle}&mediaType=tv&year=${year || ''}&episodeId=${episode || 1}&seasonId=${season || 1}&tmdbId=${tmdbId}&imdbId=${imdbId || ''}&enc=${enc}&seed=${seed}`
      : `${WECOLLEGE_BASE}/${server}/sources?title=${encTitle}&mediaType=movie&year=${year || ''}&tmdbId=${tmdbId}&imdbId=${imdbId || ''}&enc=${enc}&seed=${seed}`;

    const sourceRes = await axios.get(sourceUrl, {
      headers: HEADERS,
      timeout: 5000,
      validateStatus: s => s < 500
    });

    if (!sourceRes.data || typeof sourceRes.data !== 'string') {
      return [];
    }

    // 3. Decrypt payload
    const decRes = await axios.post(ENC_DEC_API, {
      text: sourceRes.data,
      id: String(tmdbId),
      seed: seed
    }, {
      timeout: 5000,
      validateStatus: s => s < 500
    });

    if (!decRes.data || decRes.data.status !== 200 || !decRes.data.result) {
      return [];
    }

    const { sources, subtitles, playlist } = decRes.data.result;
    const results = [];
    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    // Process parsed subtitles if available
    const subs = [];
    if (Array.isArray(subtitles)) {
      for (const sub of subtitles) {
        if (sub && sub.url) {
          subs.push({
            id: sub.lang || sub.language || 'sub',
            lang: sub.lang || sub.language || 'eng',
            url: sub.url
          });
        }
      }
    }

    const subTag = subs.length > 0 ? ' • Multi-Sub' : '';

    // Process individual quality streams
    if (Array.isArray(sources)) {
      for (const s of sources) {
        if (!s || !s.url) continue;

        const signed = createSignedProxyParams(s.url, REFERER);
        const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
        const q = String(s.quality || '').toLowerCase();

        let titleStr = `🌐 ${s.quality || 'HD'} [Videasy]\nDirect HLS Stream${subTag}`;
        if (q.includes('2160') || q.includes('4k')) {
          titleStr = `🌟 4K Ultra HD (2160p) [Videasy]\nDirect HLS Stream${subTag}`;
        } else if (q.includes('1080')) {
          titleStr = `🌐 1080p Full HD [Videasy]\nDirect HLS Stream${subTag}`;
        } else if (q.includes('720')) {
          titleStr = `🌐 720p HD [Videasy]\nDirect HLS Stream${subTag}`;
        } else if (q.includes('480')) {
          titleStr = `🌐 480p SD [Videasy]\nDirect HLS Stream${subTag}`;
        }

        results.push({
          name: 'GGplay',
          title: titleStr,
          url: proxyUrl,
          subtitles: subs.length > 0 ? subs : undefined,
          behaviorHints: {
            notWebReady: false
          }
        });
      }
    }

    // Process auto-adaptive master playlist if available
    if (playlist && typeof playlist === 'string' && playlist.startsWith('http')) {
      const signed = createSignedProxyParams(playlist, REFERER);
      const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
      results.push({
        name: 'GGplay',
        title: `⚡ Auto Adaptive (HLS) [Videasy]\nMulti-Quality Stream${subTag}`,
        url: proxyUrl,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    return results;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'Videasy',
  getStreams
};
