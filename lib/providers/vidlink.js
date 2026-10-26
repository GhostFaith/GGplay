'use strict';

const axios = require('axios');
const { formatStreamCard } = require('../languages');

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
        const card = formatStreamCard({
          quality: '4k',
          isFastLoad: true,
          streamType: 'Direct HTTP Stream',
          audio: '🔊 Audio: English',
          subCount: subs.length,
          provider: 'Vidlink'
        });
        streams.push({
          name: card.name,
          title: card.title,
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
      const card = formatStreamCard({
        quality: '1080',
        isFastLoad: true,
        streamType: 'Direct HTTP Stream',
        audio: '🔊 Audio: English',
        subCount: subs.length,
        provider: 'Vidlink'
      });
      streams.push({
        name: card.name,
        title: card.title,
        url: qualities['1080'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check for 720p
    if (qualities['720'] && qualities['720'].url) {
      const card = formatStreamCard({
        quality: '720',
        isFastLoad: true,
        streamType: 'Direct HTTP Stream',
        audio: '🔊 Audio: English',
        subCount: subs.length,
        provider: 'Vidlink'
      });
      streams.push({
        name: card.name,
        title: card.title,
        url: qualities['720'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check for 480p
    if (qualities['480'] && qualities['480'].url) {
      const card = formatStreamCard({
        quality: '480',
        isFastLoad: false,
        streamType: 'Direct HTTP Stream',
        audio: '🔊 Audio: English',
        subCount: subs.length,
        provider: 'Vidlink'
      });
      streams.push({
        name: card.name,
        title: card.title,
        url: qualities['480'].url,
        subtitles: subs.length > 0 ? subs : undefined,
        behaviorHints: {
          notWebReady: false
        }
      });
    }

    // Check if playlist (HLS) was returned instead of file qualities
    if (streamData.playlist && typeof streamData.playlist === 'string') {
      const card = formatStreamCard({
        quality: 'auto',
        isFastLoad: true,
        streamType: 'Direct HLS Stream',
        audio: '🔊 Audio: English',
        subCount: subs.length,
        provider: 'Vidlink'
      });
      streams.push({
        name: card.name,
        title: card.title,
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
