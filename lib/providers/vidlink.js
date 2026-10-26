'use strict';

const axios = require('axios');

const VIDLINK_BASE = 'https://vidlink.pro';
const ENC_API = 'https://enc-dec.app/api/enc-vidlink';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const HEADERS = {
  'User-Agent': UA,
  'Referer': `${VIDLINK_BASE}/`,
  'Origin': VIDLINK_BASE
};

/**
 * Vidlink HTTP Stream Provider
 * Extremely fast and works seamlessly from Vercel / datacenter IPs.
 * Supports both TV Series and Movies with 4K and 1080p qualities.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  if (!tmdbId) {
    return [];
  }

  try {
    // 1. Encode TMDB ID
    const encRes = await axios.get(`${ENC_API}?text=${encodeURIComponent(String(tmdbId))}`, {
      timeout: 5000,
      validateStatus: s => s < 500
    });

    const encoded = encRes.data && encRes.data.result;
    if (!encoded) {
      return [];
    }

    // 2. Query Vidlink API
    const apiUrl = (type === 'series')
      ? `${VIDLINK_BASE}/api/b/tv/${encoded}/${season}/${episode}?multiLang=0`
      : `${VIDLINK_BASE}/api/b/movie/${encoded}?multiLang=0`;

    const apiRes = await axios.get(apiUrl, {
      headers: HEADERS,
      timeout: 6000,
      validateStatus: s => s < 500
    });

    if (apiRes.status !== 200 || !apiRes.data || !apiRes.data.stream) {
      return [];
    }

    const streamData = apiRes.data.stream;
    const qualities = streamData.qualities || {};
    const streams = [];

    // Parse and map subtitles if available
    const subs = [];
    if (Array.isArray(streamData.captions)) {
      for (const cap of streamData.captions) {
        if (cap && cap.url) {
          subs.push({
            id: String(cap.id || cap.language || 'sub'),
            lang: cap.language || 'English',
            label: cap.label || cap.language || 'English',
            url: cap.url,
            referer: `${VIDLINK_BASE}/`
          });
        }
      }
    }

    const subTag = subs.length > 0 ? ' • Multi-Sub' : '';

    // Check for 4K / 2160p
    if (qualities['4k'] || qualities['2160']) {
      const q = qualities['4k'] || qualities['2160'];
      if (q && q.url) {
        streams.push({
          name: 'GGplay',
          title: `⚡ Fast Load • 🌟 4K Ultra HD (2160p) [Vidlink]\n🔊 Audio: English • Direct Stream${subTag}`,
          url: q.url,
          subtitles: subs.length > 0 ? subs : undefined,
          behaviorHints: {
            notWebReady: false
          }
        });
      }
    }

    // Check for 1080p
    if (qualities['1080'] && qualities['1080'].url) {
      streams.push({
        name: 'GGplay',
        title: `⚡ Fast Load • 🌐 1080p Full HD [Vidlink]\n🔊 Audio: English • Direct Stream${subTag}`,
        url: qualities['1080'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check for 720p
    if (qualities['720'] && qualities['720'].url) {
      streams.push({
        name: 'GGplay',
        title: `⚡ Fast Load • 🌐 720p HD [Vidlink]\n🔊 Audio: English • Direct Stream${subTag}`,
        url: qualities['720'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check for 480p
    if (qualities['480'] && qualities['480'].url) {
      streams.push({
        name: 'GGplay',
        title: `🌐 480p SD [Vidlink]\n🔊 Audio: English • Direct Stream${subTag}`,
        url: qualities['480'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check if playlist (HLS) was returned instead of file qualities
    if (streamData.playlist && typeof streamData.playlist === 'string') {
      streams.push({
        name: 'GGplay',
        title: `🌐 Auto / 1080p Adaptive HLS [Vidlink]\n🔊 Audio: English • Direct Stream${subTag}`,
        url: streamData.playlist,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    return streams;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'Vidlink',
  getStreams
};
