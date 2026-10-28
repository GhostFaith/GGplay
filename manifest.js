'use strict';

const pkg = require('./package.json');

const manifest = {
  id: 'community.ggplay.streams',
  version: pkg.version,
  name: 'GGplay',
  description: 'GGplay: High-speed direct HTTP & HLS streams for movies and series with 4K UHD and 1080p support.',
  logo: 'https://ggplay-gf.vercel.app/logo.png',
  resources: [
    'stream'
  ],
  types: [
    'movie',
    'series'
  ],
  idPrefixes: [
    'tt'
  ],
  catalogs: [],
  behaviorHints: {
    configurable: false,
    configurationRequired: false
  }
};

module.exports = manifest;
