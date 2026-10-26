'use strict';

const axios = require('axios');
const http = require('http');
const https = require('https');
const cache = require('./cache');
const { sanitizeStremioInput } = require('./security');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

const CINEMETA_URL = 'https://v3-cinemeta.strem.io/meta';

/**
 * Parses Stremio ID and content type with strict security sanitization.
 */
function parseStremioId(id, type) {
  return sanitizeStremioInput(id, type);
}

/**
 * Resolves title, year, and TMDB ID from IMDb ID with high resilience
 * and negative-caching prevention.
 */
async function resolveMetadata(imdbId, type = 'movie') {
  const cacheKey = `meta:${imdbId}:${type}`;

  // 1. Check existing valid cache
  const cached = cache.get(cacheKey);
  if (cached && cached.tmdbId) {
    return cached;
  }

  // 2. Fetch Cinemeta (Official Stremio metadata service, no API key needed)
  let cinemetaResult = null;
  try {
    const cinemetaType = type === 'series' ? 'series' : 'movie';
    const resp = await axios.get(`${CINEMETA_URL}/${cinemetaType}/${imdbId}.json`, {
      timeout: 5000,
      headers: { 'User-Agent': 'GGplay-Stremio/2.0' },
      httpAgent,
      httpsAgent
    });

    if (resp.data && resp.data.meta) {
      const meta = resp.data.meta;
      const year = meta.year
        ? parseInt(String(meta.year).substring(0, 4), 10)
        : (meta.releaseInfo ? parseInt(String(meta.releaseInfo).substring(0, 4), 10) : null);

      cinemetaResult = {
        imdbId,
        tmdbId: meta.moviedb_id || null,
        title: meta.name || '',
        year,
        type
      };

      // If Cinemeta has TMDB ID, cache for 1 hour and return immediately
      if (cinemetaResult.tmdbId) {
        cache.set(cacheKey, cinemetaResult, 60 * 60 * 1000);
        return cinemetaResult;
      }
    }
  } catch (err) {
    console.warn(`[meta] Cinemeta lookup failed for ${imdbId}: ${err.message}`);
  }

  // 3. Optional TMDB Fallback if Cinemeta had no TMDB ID or failed
  const tmdbKey = process.env.TMDB_API_KEY;
  if (tmdbKey) {
    try {
      const tmdbUrl = `https://api.themoviedb.org/3/find/${imdbId}?external_source=imdb_id&api_key=${tmdbKey}`;
      const res = await axios.get(tmdbUrl, {
        timeout: 4500,
        httpAgent,
        httpsAgent
      });
      const match = res.data?.movie_results?.[0] || res.data?.tv_results?.[0];
      if (match) {
        const tmdbResult = {
          imdbId,
          tmdbId: match.id,
          title: match.title || match.name || cinemetaResult?.title || '',
          year: parseInt((match.release_date || match.first_air_date || '').split('-')[0], 10) || cinemetaResult?.year || null,
          type
        };
        cache.set(cacheKey, tmdbResult, 60 * 60 * 1000);
        return tmdbResult;
      }
    } catch (err) {
      console.warn(`[meta] TMDB API lookup failed for ${imdbId}: ${err.message}`);
    }
  }

  // 4. Fallback if metadata completely failed or has no tmdbId
  const fallback = {
    imdbId,
    tmdbId: null,
    title: cinemetaResult?.title || imdbId,
    year: cinemetaResult?.year || null,
    type
  };

  // Important: Cache failures for at most 15 seconds to prevent cache pollution and lockouts
  cache.set(cacheKey, fallback, 15 * 1000);
  return fallback;
}

module.exports = {
  parseStremioId,
  resolveMetadata
};
