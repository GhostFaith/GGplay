'use strict';

const { isValidMediaUrl, isSafeUrl } = require('../security');
const { formatSubtitleTrack } = require('../languages');

const vidlink = require('./vidlink');
const videasy = require('./videasy');
const cinejoy = require('./cinejoy');
const vixsrc = require('./vixsrc');
const vaplayer = require('./vaplayer');
const moviebox = require('./moviebox');
const directweb = require('./directweb');

// Registered HTTP stream providers (fast datacenter-resilient providers run concurrently)
const providers = [
  vidlink,
  videasy,
  cinejoy,
  vixsrc,
  vaplayer,
  moviebox,
  directweb
];

const PROVIDER_TIMEOUT_MS = 8000;

/**
 * Runs a provider with an isolated timeout.
 */
async function runProvider(provider, query) {
  const abortController = new AbortController();
  let timerId;

  try {
    const timerPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        abortController.abort();
        reject(new Error(`Timeout after ${PROVIDER_TIMEOUT_MS}ms`));
      }, PROVIDER_TIMEOUT_MS);
    });

    const result = await Promise.race([
      provider.getStreams({ ...query, signal: abortController.signal }),
      timerPromise
    ]);

    return Array.isArray(result) ? result : [];
  } catch (err) {
    abortController.abort();
    return [];
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

/**
 * Aggregates HTTP streams across all providers with 4K and quality sorting.
 */
async function aggregateStreams(query) {
  const results = await Promise.all(
    providers.map(provider => runProvider(provider, query))
  );

  const flatStreams = results.flat();
  const seenUrls = new Set();
  const uniqueStreams = [];

  for (const st of flatStreams) {
    if (!st || !st.url || typeof st.url !== 'string') continue;

    // Strict malware & protocol safety check
    if (!isValidMediaUrl(st.url)) {
      continue;
    }

    // Strict safety check: ABSOLUTELY NO TORRENTS
    if (st.infoHash || st.sources) {
      delete st.infoHash;
      delete st.sources;
    }

    // Validate, standardize (ISO 639-2), and proxy subtitles via /subtitles.vtt
    if (Array.isArray(st.subtitles) && st.subtitles.length > 0) {
      const formattedSubs = [];
      const seenSubs = new Set();

      for (const sub of st.subtitles) {
        if (!sub || !sub.url || typeof sub.url !== 'string') continue;
        const referer = sub.referer || (st.behaviorHints?.proxyHeaders?.request?.Referer) || '';
        const formatted = formatSubtitleTrack(sub, referer, query.serverUrl);
        if (formatted) {
          const key = `${formatted.lang}-${formatted.label}`;
          if (!seenSubs.has(key)) {
            seenSubs.add(key);
            formattedSubs.push(formatted);
          }
        }
      }

      if (formattedSubs.length > 0) {
        st.subtitles = formattedSubs;
      } else {
        delete st.subtitles;
      }
    }

    // Preserve quality badge on name (e.g. 🌐 1080p, 🌟 4K) or default to GGplay
    st.name = st.name || 'GGplay';

    // Attach bingeGroup so Stremio shows "Watch Next" & auto-plays next episode
    const sourceMatch = (st.title || '').match(/Source:\s*([^\n\r]+)/i);
    const providerSlug = (sourceMatch ? sourceMatch[1] : 'http').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const nameLower = st.name.toLowerCase();
    const qualitySlug = nameLower.includes('4k') ? '4k'
      : nameLower.includes('1080') ? '1080p'
      : nameLower.includes('720') ? '720p'
      : nameLower.includes('480') ? '480p'
      : 'auto';

    st.behaviorHints = {
      ...(st.behaviorHints || {}),
      bingeGroup: st.behaviorHints?.bingeGroup || `ggplay-${providerSlug}-${qualitySlug}`
    };

    if (!seenUrls.has(st.url)) {
      seenUrls.add(st.url);
      uniqueStreams.push(st);
    }
  }

  // Smart Quality + Speed Sorting Engine:
  // Prioritizes Top Quality (4K UHD & 1080p Full HD) combined with ultra-fast load speed
  uniqueStreams.sort((a, b) => {
    const getScore = (item) => {
      const text = `${item.name || ''} ${item.title || ''}`.toLowerCase();
      const isFast = text.includes('fast load') || text.includes('vidlink') || text.includes('vixsrc') || text.includes('nebula') || text.includes('directweb');
      const is4K = text.includes('4k') || text.includes('2160') || text.includes('uhd');
      const is1080 = text.includes('1080p') || text.includes('full hd');
      const isAuto = text.includes('auto') || text.includes('adaptive');
      const is720 = text.includes('720p');
      const isVideasy = text.includes('videasy');
      const isAtlanta = text.includes('atlanta'); // Heavy 200KB+ manifest

      let score = 50;

      if (is4K) {
        score = isFast ? 160 : 150;
      } else if (is1080) {
        score = isFast ? 135 : 105;
      } else if (is720) {
        score = isFast ? 100 : 75;
      } else if (isAuto) {
        score = isFast ? 95 : 70;
      } else if (text.includes('480p')) {
        score = 40;
      } else if (text.includes('360p')) {
        score = 25;
      }

      // Verified high-speed CDN bonus (sub-200ms segment response)
      if (text.includes('vixsrc') || text.includes('vidlink') || text.includes('nebula')) {
        score += 10;
      }

      // Videasy origin servers are shared and throttled (~190 KB/s)
      if (isVideasy) {
        score -= 10;
      }

      // Atlanta manifest is ~200KB and takes longer to parse
      if (isAtlanta) {
        score -= 20;
      }

      return score;
    };

    return getScore(b) - getScore(a);
  });

  return uniqueStreams;
}

module.exports = {
  aggregateStreams,
  providers
};
