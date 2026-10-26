'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');

const ENC_DEC_ENC = 'https://enc-dec.app/api/enc-cinejoy';
const ENC_DEC_DEC = 'https://enc-dec.app/api/dec-cinejoy';
const WING_BASE = 'https://api.wing.st';
const REFERER = 'https://cinejoy.pk/';

const HEADERS = {
  'Accept': '*/*',
  'Origin': 'https://cinejoy.pk',
  'Referer': REFERER,
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36'
};

/**
 * Cinejoy HTTP Stream Provider
 * High-definition multi-CDN streams with 4K HEVC and 5.1 Surround sound support.
 * Works reliably from datacenter/Vercel IPs.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!tmdbId && !imdbId) {
    return [];
  }

  try {
    // 1. Fetch available streaming servers
    const srvRes = await axios.get(`${WING_BASE}/servers`, {
      headers: HEADERS,
      timeout: 3000,
      validateStatus: s => s < 500
    });

    const servers = (srvRes.data && srvRes.data.servers) || [];
    if (!servers.length) {
      return [];
    }

    // Prioritize 4K server (Lisbon) or first active server
    const chosen = servers.find(s => s['4k'] && s.status === 'ok') || servers.find(s => s.status === 'ok') || servers[0];
    const serverName = chosen.name;
    const is4kServer = Boolean(chosen['4k']);

    const isTv = type === 'series' || type === 'tv';
    const mediaType = isTv ? 'series' : 'movie';
    const encTitle = encodeURIComponent(title || 'Media');

    const wingUrl = isTv
      ? `${WING_BASE}/?title=${encTitle}&type=${mediaType}&year=${year || ''}&imdb=${imdbId || ''}&tmdb=${tmdbId || ''}&server=${encodeURIComponent(serverName)}&season=${season || 1}&episode=${episode || 1}`
      : `${WING_BASE}/?title=${encTitle}&type=${mediaType}&year=${year || ''}&imdb=${imdbId || ''}&tmdb=${tmdbId || ''}&server=${encodeURIComponent(serverName)}`;

    // 2. Encrypt parameters
    const encRes = await axios.get(`${ENC_DEC_ENC}?url=${encodeURIComponent(wingUrl)}`, {
      timeout: 4000,
      validateStatus: s => s < 500
    });

    if (!encRes.data || !encRes.data.result) {
      return [];
    }

    const { data: encData, state } = encRes.data.result;
    const bodyBuf = Buffer.from(encData, 'base64url');

    // 3. Post challenge payload to wing gateway
    const gRes = await axios.post(`${WING_BASE}/g`, bodyBuf, {
      headers: {
        ...HEADERS,
        'Content-Type': 'application/octet-stream'
      },
      responseType: 'arraybuffer',
      timeout: 4000,
      validateStatus: s => s < 500
    });

    if (gRes.status !== 200 || !gRes.data) {
      return [];
    }

    // 4. Decrypt stream manifest
    const b64res = Buffer.from(gRes.data).toString('base64url');
    const decRes = await axios.post(ENC_DEC_DEC, {
      text: b64res,
      state
    }, {
      timeout: 4000,
      validateStatus: s => s < 500
    });

    if (!decRes.data || !decRes.data.result || !decRes.data.result.data) {
      return [];
    }

    const streamList = decRes.data.result.data.stream;
    if (!Array.isArray(streamList)) {
      return [];
    }

    const results = [];
    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    for (const st of streamList) {
      if (!st || !st.playlist) continue;

      const signed = createSignedProxyParams(st.playlist, REFERER);
      const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;

      const titleDesc = is4kServer
        ? '🌟 4K Ultra HD / 1080p (HEVC • 5.1 DD+) [Cinejoy]\nDirect HLS Stream'
        : '🌐 1080p / 720p Multi-Quality [Cinejoy]\nDirect HLS Stream';

      const subs = [];
      if (Array.isArray(st.captions)) {
        for (const cap of st.captions) {
          if (cap && cap.url) {
            subs.push({
              id: String(cap.id || cap.lang || cap.language || 'sub'),
              lang: cap.lang || cap.language || 'English',
              url: cap.url
            });
          }
        }
      }

      results.push({
        name: 'GGplay',
        title: titleDesc,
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
  name: 'Cinejoy',
  getStreams
};
