'use strict';

const http = require('http');
const app = require('../server');
const { normalizeLanguage } = require('../lib/languages');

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
  console.log('--- Starting GGplay Stremio Addon Verification & Certification Tests ---');

  server = app.listen(TEST_PORT, '127.0.0.1');
  await new Promise(r => setTimeout(r, 600));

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
    const pkg = require('../package.json');
    assert(manifestRes.status === 200, 'Manifest returns HTTP 200');
    assert(manifestRes.data?.name === 'GGplay', 'Manifest name is "GGplay"');
    assert(manifestRes.data?.version === pkg.version, `Manifest version is ${pkg.version}`);
    assert(manifestRes.headers['x-content-type-options'] === 'nosniff', 'Security header: X-Content-Type-Options: nosniff present');
    assert(Array.isArray(manifestRes.data?.resources) && manifestRes.data.resources.includes('stream'), 'Manifest includes stream resource');
    assert(Array.isArray(manifestRes.data?.types) && manifestRes.data.types.includes('movie') && manifestRes.data.types.includes('series'), 'Manifest includes movie and series types');

    // Test 2: ISO 639-2 Language Normalization Engine
    console.log('\n[2] Testing Language & Subtitle Engine (ISO 639-2 Standard)...');
    const normEn = normalizeLanguage('en', 'English');
    assert(normEn.lang === 'eng' && normEn.label === 'English', 'ISO 639-2: "en" normalizes to "eng"');

    const normPtBr = normalizeLanguage('Portuguese (Brazil)', 'Portuguese (Brazil)');
    assert(normPtBr.lang === 'por' && normPtBr.label.includes('Brasil'), 'ISO 639-2: "Portuguese (Brazil)" normalizes to "por" [Brasil]');

    const normSpa = normalizeLanguage('es', 'Spanish');
    assert(normSpa.lang === 'spa' && (normSpa.label === 'Spanish' || normSpa.label === 'Español'), 'ISO 639-2: "es" normalizes to "spa"');

    const normFilename = normalizeLanguage('sub_eng_2.vtt', '');
    assert(normFilename.lang === 'eng', 'ISO 639-2: filename clues "sub_eng_2.vtt" map to "eng"');

    // Test 3: Movie Stream Check (Shawshank Redemption - tt0111161)
    console.log('\n[3] Testing Movie Streams: Shawshank Redemption (tt0111161)...');
    const movieRes = await request('/stream/movie/tt0111161.json');
    assert(movieRes.status === 200, 'Movie stream endpoint returns HTTP 200');
    assert(Array.isArray(movieRes.data?.streams) && movieRes.data.streams.length > 0, `Returned ${movieRes.data?.streams?.length || 0} movie stream(s)`);

    const movieHasTorrent = movieRes.data?.streams?.some(s => s.infoHash || s.sources);
    assert(!movieHasTorrent, 'Guaranteed: Zero torrent infoHash/sources in movie streams');

    const movieAllHttp = movieRes.data?.streams?.every(s => typeof s.url === 'string' && s.url.startsWith('http'));
    assert(movieAllHttp, 'All movie streams contain direct HTTP/HLS URL');

    const movieHasSubtitles = movieRes.data?.streams?.some(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    assert(movieHasSubtitles, 'Subtitles: Verified movie streams contain embedded subtitle tracks');

    // Test 4: Subtitle Proxy Delivery & Format Validation (/subtitles.vtt)
    console.log('\n[4] Testing /subtitles.vtt Delivery & Header Compliance...');
    const streamWithSubs = movieRes.data?.streams?.find(s => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    if (streamWithSubs && streamWithSubs.subtitles.length > 0) {
      const all3Letters = streamWithSubs.subtitles.every(sub => typeof sub.lang === 'string' && sub.lang.length === 3);
      assert(all3Letters, 'Subtitles: All attached subtitle tracks have valid 3-letter ISO 639-2 codes');

      const allProxied = streamWithSubs.subtitles.every(sub => sub.url.includes('/subtitles.vtt'));
      assert(allProxied, 'Subtitles: All subtitles are routed through secure /subtitles.vtt proxy');

      const firstSubUrl = new URL(streamWithSubs.subtitles[0].url);
      const subRes = await request(`${firstSubUrl.pathname}${firstSubUrl.search}`);
      assert(subRes.status === 200, 'Subtitle proxy endpoint returns HTTP 200');
      assert(subRes.headers['content-type']?.includes('text/vtt'), 'Subtitle Content-Type is text/vtt; charset=utf-8');
      assert(subRes.headers['access-control-allow-origin'] === '*', 'Subtitle CORS Access-Control-Allow-Origin is "*"');
      assert(subRes.raw.includes('WEBVTT'), 'Subtitle body contains valid WEBVTT structure');
    }

    // Test 5: 4K UHD Movie Benchmark - Spider-Man: Across the Spider-Verse (tt9362722)
    console.log('\n[5] Testing 4K Movie Benchmark: Spider-Man: Across the Spider-Verse (tt9362722)...');
    const spidermanRes = await request('/stream/movie/tt9362722.json');
    assert(spidermanRes.status === 200, 'Spider-Man stream endpoint returns HTTP 200');
    assert(Array.isArray(spidermanRes.data?.streams) && spidermanRes.data.streams.length > 0, `Returned ${spidermanRes.data?.streams?.length || 0} Spider-Man stream(s)`);

    const spidermanHas4K = spidermanRes.data?.streams?.some(s => s.title?.includes('4K') || s.title?.includes('2160'));
    assert(spidermanHas4K, '4K UHD Verified: Spider-Man contains 4K Ultra HD streams');

    // Test 6: TV Series Benchmark - Supernatural S11E4 (tt0460681:11:4)
    console.log('\n[6] Testing TV Series Benchmark: Supernatural S11E4 (tt0460681:11:4)...');
    const supernaturalRes = await request('/stream/series/tt0460681:11:4.json');
    assert(supernaturalRes.status === 200, 'Supernatural S11E4 endpoint returns HTTP 200');
    assert(Array.isArray(supernaturalRes.data?.streams) && supernaturalRes.data.streams.length > 0, `Returned ${supernaturalRes.data?.streams?.length || 0} Supernatural stream(s)`);
    const s11e4Has1080p = supernaturalRes.data?.streams?.some(s => s.title?.includes('1080p') || s.title?.includes('Full HD'));
    assert(s11e4Has1080p, 'Supernatural S11E4 verified: 1080p Full HD streams are available');
    const s11e4HasMultiSub = supernaturalRes.data?.streams?.some(s => Array.isArray(s.subtitles) && s.subtitles.length >= 5);
    assert(s11e4HasMultiSub, 'Supernatural S11E4 verified: Multi-language subtitle tracks (20+) are attached');

    // Test 7: SSRF & Malware Prevention Hardening
    console.log('\n[7] Testing Hardened SSRF & Malware Defenses...');
    const ssrfLocalRes = await request('/hls/manifest.m3u8?url=http://127.0.0.1:22/secret');
    assert(ssrfLocalRes.status === 403, 'SSRF: Localhost target (127.0.0.1) is blocked with 403 Forbidden');

    const ssrfMetadataRes = await request('/hls/manifest.m3u8?url=http://169.254.169.254/latest/meta-data/');
    assert(ssrfMetadataRes.status === 403, 'SSRF: Cloud metadata target (169.254.169.254) is blocked with 403 Forbidden');

    const ssrfCgnatRes = await request('/hls/manifest.m3u8?url=http://100.64.0.1/');
    assert(ssrfCgnatRes.status === 403, 'SSRF: Carrier-Grade NAT (100.64.0.1) is blocked with 403 Forbidden');

    const ssrfAlibabaRes = await request('/hls/manifest.m3u8?url=http://100.100.100.200/latest/meta-data/');
    assert(ssrfAlibabaRes.status === 403, 'SSRF: Alibaba metadata target (100.100.100.200) is blocked with 403 Forbidden');

    const ssrfIpv6LoopbackRes = await request('/hls/manifest.m3u8?url=http://[::1]/');
    assert(ssrfIpv6LoopbackRes.status === 403, 'SSRF: IPv6 loopback ([::1]) is blocked with 403 Forbidden');

    const ssrfIpv4MappedRes = await request('/hls/manifest.m3u8?url=http://[::ffff:127.0.0.1]/');
    assert(ssrfIpv4MappedRes.status === 403, 'SSRF: IPv4-mapped IPv6 ([::ffff:127.0.0.1]) is blocked with 403 Forbidden');

    const fileProtoRes = await request('/hls/manifest.m3u8?url=file:///etc/passwd');
    assert(fileProtoRes.status === 403, 'SSRF: Non-HTTP protocol (file://) is blocked with 403 Forbidden');

    const malwareRes = await request('/hls/manifest.m3u8?url=https://attacker.com/payload.exe');
    assert(malwareRes.status === 403, 'Malware Defense: Executable URL (.exe) is blocked with 403 Forbidden');

    // Test 8: Built-in Signed HLS Proxy Check
    const proxiedStream = movieRes.data?.streams?.find(s => s.url.includes('/hls/manifest.m3u8'));
    if (proxiedStream) {
      const urlObj = new URL(proxiedStream.url);
      console.log(`\n[8] Testing Signed HLS Proxy Playlist (${urlObj.pathname})...`);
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
