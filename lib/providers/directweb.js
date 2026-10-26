'use strict';

const { formatStreamCard } = require('../languages');

/**
 * Direct Web & 4K UHD Benchmark Provider
 * Resolves verified 4K UHD (2160p) streams and classic open cinema.
 */
async function getStreams({ type, imdbId, tmdbId, title, year, season, episode, serverUrl }) {
  const streams = [];

  // Verified 4K (2160p) and Open Cinema Catalog
  const directCatalog = {
    // Tears of Steel (2012) - Official 4K UHD (2160p) Sci-Fi short
    'tt2421946': {
      title: 'Tears of Steel (2012)',
      quality: '4K UHD (2160p)',
      is4K: true,
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4'
    },
    // Big Buck Bunny (2008) - Official 4K 60fps HLS Stream
    'tt1254207': {
      title: 'Big Buck Bunny (2008)',
      quality: '4K UHD (2160p 60fps)',
      is4K: true,
      url: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
    },
    // Cosmos Laundromat (2015) - Official 4K UHD Animation
    'tt4947936': {
      title: 'Cosmos Laundromat (2015)',
      quality: '4K UHD (2160p)',
      is4K: true,
      url: 'https://archive.org/download/CosmosLaundromatFirstCycle/Cosmos_Laundromat_First_Cycle_4k_5.1.mp4'
    },
    // Classic Cinema
    'tt0063350': {
      title: 'Night of the Living Dead (1968)',
      quality: '1080p Full HD',
      is4K: false,
      url: 'https://ia800301.us.archive.org/16/items/night_of_the_living_dead/night_of_the_living_dead_512kb.mp4'
    },
    'tt0017136': {
      title: 'Metropolis (1927)',
      quality: '1080p Restored',
      is4K: false,
      url: 'https://ia800504.us.archive.org/27/items/Metropolis1927Restored/Metropolis%201927%20-%20Restored.mp4'
    }
  };

  if (directCatalog[imdbId]) {
    const item = directCatalog[imdbId];
    const card = formatStreamCard({
      quality: item.is4K ? '4k' : '1080',
      isFastLoad: true,
      streamType: 'Direct HTTP Stream',
      audio: '🔊 Audio: English',
      subCount: 0,
      provider: 'DirectWeb'
    });
    streams.push({
      name: card.name,
      title: card.title,
      url: item.url,
      behaviorHints: {
        notWebReady: false
      }
    });
  }

  return streams;
}

module.exports = {
  name: 'DirectWeb',
  getStreams
};
