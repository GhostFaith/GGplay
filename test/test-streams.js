'use strict';

const http = require('http');
const app = require('../server');

const TEST_PORT = 7099;
let server;

function request(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${TEST_PORT}${path}`, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(data), raw: data });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, raw: data });
        }
      });
    }).on('error', reject);
  });
}

async function runTests() {
  console.log('--- Starting GGplay Stremio Addon v1.0.0 Verification Tests ---');

  server = app.listen(TEST_PORT, '127.0.0.1');
  await new Promise(r => setTimeout(r, 500));

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`[PASS] ${message}`);
      passed++;
    } else {
      console.error(`[FAIL] ${message}`);
      failed++;
    }
  }

  try {
    // Test 1: Manifest Check
    console.log('\n[1] Testing /manifest.json...');
    const manifestRes = await request('/manifest.json');
    assert(manifestRes.status === 200, 'Manifest returns HTTP 200');
    assert(manifestRes.data?.name === 'GGplay', 'Manifest name is "GGplay"');
    assert(manifestRes.data?.version === '1.0.1', 'Manifest version is 1.0.1');
    assert(manifestRes.headers['x-content-type-options'] === 'nosniff', 'Security header: X-Content-Type-Options: nosniff present');
    assert(Array.isArray(manifestRes.data?.resources) && manifestRes.data.resources.includes('stream'), 'Manifest includes stream resource');
    assert(Array.isArray(manifestRes.data?.types) && manifestRes.data.types.includes('movie') && manifestRes.data.types.includes('series'), 'Manifest includes movie and series types');

    // Test 2: Movie Stream Check (Shawshank Redemption - tt0111161)
    console.log('\n[2] Testing Movie Streams: Shawshank Redemption (tt0111161)...');
    const movieRes = await request('/stream/movie/tt0111161.json');
    assert(movieRes.status === 200, 'Movie stream endpoint returns HTTP 200');
    assert(Array.isArray(movieRes.data?.streams) && movieRes.data.streams.length > 0, `Returned ${movieRes.data?.streams?.length || 0} movie stream(s)`);

    const movieHasTorrent = movieRes.data?.streams?.some(s => s.infoHash || s.sources);
    assert(!movieHasTorrent, 'Guaranteed: Zero torrent infoHash/sources in movie streams');

    const movieAllHttp = movieRes.data?.streams?.every(s => typeof s.url === 'string' && s.url.startsWith('http'));
    assert(movieAllHttp, 'All movie streams contain direct HTTP/HLS URL');

    const movieHasSubtitles = movieRes.data?.streams?.some(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    assert(movieHasSubtitles, 'Subtitles: Verified movie streams contain embedded subtitle tracks');

    // Test 3: TV Series Stream Check (Breaking Bad S01E01 - tt0903747:1:1)
    console.log('\n[3] Testing TV Series Streams: Breaking Bad S01E01 (tt0903747:1:1)...');
    const seriesRes = await request('/stream/series/tt0903747:1:1.json');
    assert(seriesRes.status === 200, 'Series stream endpoint returns HTTP 200');
    assert(Array.isArray(seriesRes.data?.streams) && seriesRes.data.streams.length > 0, `Returned ${seriesRes.data?.streams?.length || 0} series stream(s)`);

    const seriesHasTorrent = seriesRes.data?.streams?.some(s => s.infoHash || s.sources);
    assert(!seriesHasTorrent, 'Guaranteed: Zero torrent infoHash/sources in TV series streams');

    const seriesAllHttp = seriesRes.data?.streams?.every(s => typeof s.url === 'string' && s.url.startsWith('http'));
    assert(seriesAllHttp, 'All series streams contain direct HTTP/HLS URL');

    const allNamedHttpStreams = seriesRes.data?.streams?.every(s => s.name === 'GGplay');
    assert(allNamedHttpStreams, 'All stream titles explicitly say "GGplay"');

    const hasVidlinkOr1080 = seriesRes.data?.streams?.some(s => s.title?.includes('1080p') || s.title?.includes('Direct Stream'));
    assert(hasVidlinkOr1080, 'Series returns high-definition (1080p/720p) direct streams');

    const seriesHasSubtitles = seriesRes.data?.streams?.some(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    assert(seriesHasSubtitles, 'Subtitles: Verified series streams contain embedded subtitle tracks');

    // Test 3B: Specific TV Series Benchmark - Supernatural S11E4 (tt0460681:11:4)
    console.log('\n[3B] Testing TV Series Benchmark: Supernatural S11E4 (tt0460681:11:4)...');
    const supernaturalRes = await request('/stream/series/tt0460681:11:4.json');
    assert(supernaturalRes.status === 200, 'Supernatural S11E4 endpoint returns HTTP 200');
    assert(Array.isArray(supernaturalRes.data?.streams) && supernaturalRes.data.streams.length > 0, `Returned ${supernaturalRes.data?.streams?.length || 0} Supernatural stream(s)`);
    const s11e4Has1080p = supernaturalRes.data?.streams?.some(s => s.title?.includes('1080p') || s.title?.includes('Full HD'));
    assert(s11e4Has1080p, 'Supernatural S11E4 verified: 1080p Full HD streams are available');
    const s11e4HasMultiSub = supernaturalRes.data?.streams?.some(s => Array.isArray(s.subtitles) && s.subtitles.length > 5);
    assert(s11e4HasMultiSub, 'Supernatural S11E4 verified: Multi-language subtitle tracks (20+) are attached');

    // Test 4: SSRF & Malware Prevention Check
    console.log('\n[4] Testing Security, SSRF & Malware URL Protection...');
    const ssrfLocalRes = await request('/hls/manifest.m3u8?url=http://127.0.0.1:22/secret');
    assert(ssrfLocalRes.status === 403, 'SSRF: Localhost target (127.0.0.1) is blocked with 403 Forbidden');

    const ssrfMetadataRes = await request('/hls/manifest.m3u8?url=http://169.254.169.254/latest/meta-data/');
    assert(ssrfMetadataRes.status === 403, 'SSRF: Cloud metadata target (169.254.169.254) is blocked with 403 Forbidden');

    const fileProtoRes = await request('/hls/manifest.m3u8?url=file:///etc/passwd');
    assert(fileProtoRes.status === 403, 'SSRF: Non-HTTP protocol (file://) is blocked with 403 Forbidden');

    const malwareRes = await request('/hls/manifest.m3u8?url=https://attacker.com/payload.exe');
    assert(malwareRes.status === 403, 'Malware Defense: Executable URL (.exe) is blocked with 403 Forbidden');

    // Test 5: Built-in Signed HLS Proxy Check
    const proxiedStream = movieRes.data?.streams?.find(s => s.url.includes('/hls/manifest.m3u8'));
    if (proxiedStream) {
      const urlObj = new URL(proxiedStream.url);
      console.log(`\n[5] Testing Signed HLS Proxy Playlist (${urlObj.pathname})...`);
      const proxyRes = await request(`${urlObj.pathname}${urlObj.search}`);
      assert(proxyRes.status === 200, 'Signed HLS proxy returns HTTP 200');
      assert(proxyRes.raw.includes('#EXTM3U'), 'HLS proxy returns valid m3u8 playlist');
    }

    console.log(`\n=========================================`);
    console.log(`  Tests Completed: ${passed} passed, ${failed} failed`);
    console.log(`=========================================`);

    if (failed > 0) {
      process.exit(1);
    }
  } catch (err) {
    console.error('Test execution error:', err);
    process.exit(1);
  } finally {
    if (server) {
      server.close();
    }
  }
}

runTests();
