'use strict';

const axios = require('axios');
const { createSignedProxyParams } = require('../security');
const { formatStreamCard } = require('../languages');

const VAPLAYER_API = 'https://streamdata.vaplayer.ru/api.php';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  // Currently VAPlayer is optimized for movies
  if (type !== 'movie') {
    return [];
  }

  try {
    const url = `${VAPLAYER_API}?imdb=${imdbId}&type=movie`;
    const res = await axios.get(url, {
      headers: {
        'User-Agent': UA,
        'Referer': 'https://vaplayer.ru/'
      },
      timeout: 5000
    });

    if (!res.data || !res.data.data || !Array.isArray(res.data.data.stream_urls)) {
      return [];
    }

    const streamUrls = res.data.data.stream_urls;
    const movieTitle = title ? `${title}${year ? ` (${year})` : ''}` : res.data.data.title || 'Movie';
    const results = [];

    const baseProxy = `${serverUrl}/hls/manifest.m3u8`;

    streamUrls.forEach((streamUrl, idx) => {
      if (typeof streamUrl === 'string' && streamUrl.startsWith('http')) {
        const signed = createSignedProxyParams(streamUrl, 'https://vaplayer.ru/');
        const proxyUrl = `${baseProxy}?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
        const card = formatStreamCard({
          quality: '1080',
          isFastLoad: false,
          streamType: 'Direct HLS Stream',
          audio: '🔊 Audio: English',
          subCount: 0,
          provider: 'VAPlayer',
          server: `Server ${idx + 1}`
        });
        results.push({
          name: card.name,
          title: card.title,
          url: proxyUrl,
          behaviorHints: {
            notWebReady: false
          }
        });
      }
    });

    return results;
  } catch (err) {
    return [];
  }
}

module.exports = {
  name: 'VAPlayer',
  getStreams
};
