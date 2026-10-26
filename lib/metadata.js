'use strict';

const axios = require('axios');
const cache = require('./cache');
const { sanitizeStremioInput } = require('./security');

const CINEMETA_URL = 'https://v3-cinemeta.strem.io/meta';

/**
 * Parses Stremio ID and content type with strict security sanitization.
 */
function parseStremioId(id, type) {
  return sanitizeStremioInput(id, type);
}

/**
 * Resolves title, year, and TMDB ID from IMDb ID.
 */
async function resolveMetadata(imdbId, type = 'movie') {
  const cacheKey = `meta:${imdbId}:${type}`;

  return await cache.getOrFetch(cacheKey, async () => {
    // 1. Try Cinemeta (Free, official Stremio metadata service, no API key needed)
    try {
      const cinemetaType = type === 'series' ? 'series' : 'movie';
      const resp = await axios.get(`${CINEMETA_URL}/${cinemetaType}/${imdbId}.json`, {
        timeout: 6000,
        headers: { 'User-Agent': 'GGplay-Stremio/2.0' }
      });

      if (resp.data && resp.data.meta) {
        const meta = resp.data.meta;
        return {
          imdbId,
          tmdbId: meta.moviedb_id || null,
          title: meta.name || '',
          year: meta.year ? parseInt(String(meta.year).substring(0, 4), 10) : null,
          type
        };
      }
    } catch (err) {
      console.warn(`[meta] Cinemeta lookup failed for ${imdbId}: ${err.message}`);
    }

    // 2. Optional: TMDB API Fallback if key is provided in .env
    const tmdbKey = process.env.TMDB_API_KEY;
    if (tmdbKey) {
      try {
        const tmdbUrl = `https://api.themoviedb.org/3/find/${imdbId}?external_source=imdb_id&api_key=${tmdbKey}`;
        const res = await axios.get(tmdbUrl, { timeout: 5000 });
        const match = res.data?.movie_results?.[0] || res.data?.tv_results?.[0];
        if (match) {
          return {
            imdbId,
            tmdbId: match.id,
            title: match.title || match.name || '',
            year: parseInt((match.release_date || match.first_air_date || '').split('-')[0], 10) || null,
            type
          };
        }
      } catch (err) {
        console.warn(`[meta] TMDB API lookup failed for ${imdbId}: ${err.message}`);
      }
    }

    // Fallback if metadata lookup fails
    return {
      imdbId,
      tmdbId: null,
      title: imdbId,
      year: null,
      type
    };
  }, 60 * 60 * 1000); // 1 hour cache
}

module.exports = {
  parseStremioId,
  resolveMetadata
};
