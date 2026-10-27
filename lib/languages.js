'use strict';

const { createSignedProxyParams } = require('./security');

// ISO 639-2 (3-letter) standard mapping for Stremio default subtitle matching
const ISO_639_2_MAP = {
  // English
  'en': 'eng', 'eng': 'eng', 'english': 'eng', 'en-us': 'eng', 'en-gb': 'eng',
  // Portuguese
  'pt': 'por', 'por': 'por', 'portuguese': 'por', 'português': 'por', 'pt-br': 'por', 'pt-pt': 'por',
  // Spanish
  'es': 'spa', 'spa': 'spa', 'spanish': 'spa', 'español': 'spa', 'es-419': 'spa', 'es-es': 'spa',
  // French
  'fr': 'fra', 'fra': 'fra', 'fre': 'fra', 'french': 'fra', 'français': 'fra',
  // German
  'de': 'deu', 'deu': 'deu', 'ger': 'deu', 'german': 'deu', 'deutsch': 'deu',
  // Italian
  'it': 'ita', 'ita': 'ita', 'italian': 'ita', 'italiano': 'ita',
  // Russian
  'ru': 'rus', 'rus': 'rus', 'russian': 'rus', 'русский': 'rus',
  // Japanese
  'ja': 'jpn', 'jpn': 'jpn', 'japanese': 'jpn', '日本語': 'jpn',
  // Korean
  'ko': 'kor', 'kor': 'kor', 'korean': 'kor', '한국어': 'kor',
  // Chinese
  'zh': 'chi', 'chi': 'chi', 'zho': 'chi', 'chinese': 'chi', '中文': 'chi', 'zh-cn': 'chi', 'zh-tw': 'chi',
  // Arabic
  'ar': 'ara', 'ara': 'ara', 'arabic': 'ara', 'العربية': 'ara',
  // Hindi
  'hi': 'hin', 'hin': 'hin', 'hindi': 'hin', 'हिन्दी': 'hin',
  // Turkish
  'tr': 'tur', 'tur': 'tur', 'turkish': 'tur', 'türkçe': 'tur',
  // Polish
  'pl': 'pol', 'pol': 'pol', 'polish': 'pol', 'polski': 'pol',
  // Dutch
  'nl': 'nld', 'nld': 'nld', 'dut': 'nld', 'dutch': 'nld', 'nederlands': 'nld',
  // Swedish
  'sv': 'swe', 'swe': 'swe', 'swedish': 'swe', 'svenska': 'swe',
  // Norwegian
  'no': 'nor', 'nor': 'nor', 'norwegian': 'nor', 'norsk': 'nor',
  // Danish
  'da': 'dan', 'dan': 'dan', 'danish': 'dan', 'dansk': 'dan',
  // Finnish
  'fi': 'fin', 'fin': 'fin', 'finnish': 'fin', 'suomi': 'fin',
  // Greek
  'el': 'ell', 'ell': 'ell', 'gre': 'ell', 'greek': 'ell', 'ελληνικά': 'ell',
  // Hebrew
  'he': 'heb', 'heb': 'heb', 'hebrew': 'heb', 'עברית': 'heb',
  // Romanian
  'ro': 'ron', 'ron': 'ron', 'rum': 'ron', 'romanian': 'ron', 'română': 'ron',
  // Hungarian
  'hu': 'hun', 'hun': 'hun', 'hungarian': 'hun', 'magyar': 'hun',
  // Czech
  'cs': 'ces', 'ces': 'ces', 'cze': 'ces', 'czech': 'ces', 'čeština': 'ces',
  // Ukrainian
  'uk': 'ukr', 'ukr': 'ukr', 'ukrainian': 'ukr', 'українська': 'ukr',
  // Vietnamese
  'vi': 'vie', 'vie': 'vie', 'vietnamese': 'vie', 'tiếng việt': 'vie',
  // Thai
  'th': 'tha', 'tha': 'tha', 'thai': 'tha', 'ไทย': 'tha',
  // Indonesian
  'id': 'ind', 'ind': 'ind', 'indonesian': 'ind', 'bahasa indonesia': 'ind',
  // Persian / Farsi
  'fa': 'fas', 'fas': 'fas', 'per': 'fas', 'persian': 'fas', 'farsi': 'fas',
  // Tagalog / Filipino
  'tl': 'tgl', 'tgl': 'tgl', 'filipino': 'tgl', 'tagalog': 'tgl',
  // Croatian
  'hr': 'hrv', 'hrv': 'hrv', 'croatian': 'hrv', 'hrvatski': 'hrv',
  // Serbian
  'sr': 'srp', 'srp': 'srp', 'serbian': 'srp', 'српски': 'srp',
  // Slovak
  'sk': 'slk', 'slk': 'slk', 'slo': 'slk', 'slovak': 'slk', 'slovenčina': 'slk',
  // Bulgarian
  'bg': 'bul', 'bul': 'bul', 'bulgarian': 'bul', 'български': 'bul'
};

const DEFAULT_LABELS = {
  'eng': 'English',
  'por': 'Português',
  'spa': 'Español',
  'fra': 'Français',
  'deu': 'Deutsch',
  'ita': 'Italiano',
  'rus': 'Русский',
  'jpn': '日本語',
  'kor': '한국어',
  'chi': '中文',
  'ara': 'العربية',
  'hin': 'हिन्दी',
  'tur': 'Türkçe',
  'pol': 'Polski',
  'nld': 'Nederlands',
  'swe': 'Svenska',
  'nor': 'Norsk',
  'dan': 'Dansk',
  'fin': 'Suomi',
  'ell': 'Ελληνικά',
  'heb': 'עברית',
  'ron': 'Română',
  'hun': 'Magyar',
  'ces': 'Čeština',
  'ukr': 'Українська',
  'vie': 'Tiếng Việt',
  'tha': 'ไทย',
  'ind': 'Indonesian',
  'fas': 'Persian',
  'tgl': 'Filipino',
  'hrv': 'Croatian',
  'srp': 'Serbian',
  'slk': 'Slovak',
  'bul': 'Bulgarian'
};

/**
 * Normalizes any language name or code to official ISO 639-2 format and clean display label.
 */
function normalizeLanguage(rawLang, rawLabel) {
  const cleanLang = (rawLang || '').toLowerCase().trim();
  const cleanLabel = (rawLabel || '').trim();

  // 1. Direct ISO 639-2 lookup from rawLang
  let isoCode = ISO_639_2_MAP[cleanLang];

  // 2. Fallback: check if rawLabel contains clues (e.g. "English [CC]", "Portuguese (Brazil)")
  if (!isoCode && cleanLabel) {
    const labelLower = cleanLabel.toLowerCase();
    for (const [key, code] of Object.entries(ISO_639_2_MAP)) {
      if (labelLower.startsWith(key) || labelLower.includes(key)) {
        isoCode = code;
        break;
      }
    }
  }

  // 3. Fallback: filename clues if rawLang is something like "sub_eng_2.vtt"
  if (!isoCode && cleanLang.includes('eng')) isoCode = 'eng';
  if (!isoCode && cleanLang.includes('spa')) isoCode = 'spa';
  if (!isoCode && cleanLang.includes('por')) isoCode = 'por';

  // Default to 'und' (undetermined) if unknown
  if (!isoCode) {
    isoCode = 'und';
  }

  // Determine display label
  let displayLabel = cleanLabel;
  if (!displayLabel || displayLabel.toLowerCase() === 'und' || displayLabel.length <= 3) {
    displayLabel = DEFAULT_LABELS[isoCode] || isoCode.toUpperCase();
  }

  // Special enhancements for regional subtitles
  if (cleanLabel.toLowerCase().includes('brazil') || cleanLabel.toLowerCase().includes('brasil') || cleanLang === 'pt-br') {
    displayLabel = 'Português (Brasil)';
    isoCode = 'por';
  } else if (cleanLabel.toLowerCase().includes('latin') || cleanLang === 'es-419') {
    displayLabel = 'Español (Latinoamérica)';
    isoCode = 'spa';
  }

  return {
    lang: isoCode,
    label: displayLabel
  };
}

/**
 * Formats and signs a subtitle track for Stremio, proxying through GGplay /subtitles.vtt
 * to defeat upstream hotlink protection, Referer requirements, and CORS issues.
 */
function formatSubtitleTrack({ url, lang, label, id }, referer = '', serverUrl = '') {
  if (!url || typeof url !== 'string' || !url.startsWith('http')) {
    return null;
  }

  const { lang: isoLang, label: cleanLabel } = normalizeLanguage(lang, label);

  // If serverUrl is provided and upstream requires referer or proxying, route via /subtitles.vtt
  let finalUrl = url;
  if (serverUrl) {
    const signed = createSignedProxyParams(url, referer);
    finalUrl = `${serverUrl}/subtitles.vtt?url=${encodeURIComponent(signed.url)}&referer=${encodeURIComponent(signed.referer || '')}&exp=${signed.exp}&sig=${signed.sig}`;
  }

  return {
    id: id || `sub_${isoLang}_${Math.random().toString(36).substring(2, 7)}`,
    url: finalUrl,
    lang: isoLang,
    label: cleanLabel
  };
}

/**
 * Extracts and normalizes audio tracks from an HLS master playlist (#EXT-X-MEDIA:TYPE=AUDIO).
 */
function parseAudioTracks(m3u8Text) {
  if (!m3u8Text || typeof m3u8Text !== 'string') return [];
  const audioTracks = [];
  const seenLangs = new Set();
  const lines = m3u8Text.split('\n');

  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=AUDIO')) {
      const nameMatch = line.match(/NAME=["']([^"']+)["']/i);
      const langMatch = line.match(/LANGUAGE=["']([^"']+)["']/i);
      const channelsMatch = line.match(/CHANNELS=["']?(\d+)["']?/i);

      const rawName = nameMatch ? nameMatch[1].trim() : '';
      const rawLang = langMatch ? langMatch[1].trim().toLowerCase() : '';
      const channels = channelsMatch ? channelsMatch[1] : '';

      let langCode = 'EN';
      let langLabel = 'English';
      let isSurround = channels === '6' || rawName.includes('5.1') || rawName.includes('DD+') || rawName.includes('Surround');

      const combined = `${rawName} ${rawLang}`.toLowerCase();
      if (/japan|jpn|ja\b/i.test(combined)) {
        langCode = 'JP';
        langLabel = 'Japanese';
      } else if (/english|eng|en\b/i.test(combined)) {
        langCode = 'EN';
        langLabel = 'English';
      } else if (/portuguese|português|por|pt\b/i.test(combined)) {
        langCode = 'PT';
        langLabel = 'Portuguese';
      } else if (/spanish|español|spa|es\b/i.test(combined)) {
        langCode = 'ES';
        langLabel = 'Spanish';
      } else if (/italian|italiano|ita|it\b/i.test(combined)) {
        langCode = 'IT';
        langLabel = 'Italian';
      } else if (/french|français|fra|fre|fr\b/i.test(combined)) {
        langCode = 'FR';
        langLabel = 'French';
      } else if (/german|deutsch|deu|ger|de\b/i.test(combined)) {
        langCode = 'DE';
        langLabel = 'German';
      } else if (/russian|русский|rus|ru\b/i.test(combined)) {
        langCode = 'RU';
        langLabel = 'Russian';
      } else if (/korean|한국어|kor|ko\b/i.test(combined)) {
        langCode = 'KO';
        langLabel = 'Korean';
      } else if (/hindi|hin|hi\b/i.test(combined)) {
        langCode = 'HI';
        langLabel = 'Hindi';
      } else if (/^track\s*\d*$/i.test(rawName) || !rawName || rawName.toLowerCase() === 'audio') {
        langCode = 'EN';
        langLabel = 'English';
      } else {
        langCode = rawLang && rawLang !== 'und' ? rawLang.toUpperCase().slice(0, 2) : 'EN';
        langLabel = rawName || 'English';
      }

      if (!seenLangs.has(langCode)) {
        seenLangs.add(langCode);
        audioTracks.push({
          code: langCode,
          label: langLabel,
          isSurround
        });
      } else if (isSurround) {
        const existing = audioTracks.find(t => t.code === langCode);
        if (existing) existing.isSurround = true;
      }
    }
  }

  return audioTracks;
}

/**
 * Formats structured audio tracks into a clean badge for Stremio.
 * Examples: "🎧 Dual Audio (EN/JP • 5.1)", "🔊 Audio: English (5.1)", "🔊 Audio: EN/IT"
 */
function formatAudioTag(audioTracks) {
  if (!audioTracks || audioTracks.length === 0) {
    return '';
  }

  const hasSurround = audioTracks.some(t => t.isSurround);
  const surroundTag = hasSurround ? ' • 5.1' : '';

  const codes = audioTracks.map(t => t.code);
  const hasJp = codes.includes('JP');
  const hasEn = codes.includes('EN');

  if (codes.length === 2 && hasEn && hasJp) {
    return `🎧 Dual Audio (EN/JP${surroundTag})`;
  }

  if (codes.length > 1) {
    return `🔊 Audio: ${codes.join('/')}${surroundTag}`;
  }

  if (codes.length === 1) {
    const t = audioTracks[0];
    const sur = t.isSurround ? ' (5.1)' : '';
    return `🔊 Audio: ${t.label}${sur}`;
  }

  return '';
}

/**
 * Formats stream name (left column) and title (right column) line-by-line
 * matching modern Stremio stream card layout.
 */
function formatStreamCard({
  quality = '1080',
  isFastLoad = false,
  streamType = 'Direct HLS Stream',
  audio = '',
  subCount = 0,
  provider = 'GGplay',
  server = ''
}) {
  const qStr = String(quality || '').toLowerCase();

  // 1. Left column: Addon Name and Quality badge
  let qBadge = '🌐 1080p';
  let qualityTitle = '🎞️ 1080p Full HD';

  if (qStr.includes('2160') || qStr.includes('4k')) {
    qBadge = '🌟 4K';
    qualityTitle = '🌟 4K Ultra HD (2160p)';
  } else if (qStr.includes('1080')) {
    qBadge = '🌐 1080p';
    qualityTitle = '🎞️ 1080p Full HD';
  } else if (qStr.includes('720')) {
    qBadge = '🌐 720p';
    qualityTitle = '🌐 720p HD';
  } else if (qStr.includes('480')) {
    qBadge = '🌐 480p';
    qualityTitle = '🌐 480p SD';
  } else if (qStr.includes('360')) {
    qBadge = '📱 360p';
    qualityTitle = '📱 360p SD';
  } else if (qStr.includes('auto')) {
    qBadge = '⚡ Auto';
    qualityTitle = '🌐 Auto Adaptive (1080p)';
  } else if (quality) {
    qBadge = `🌐 ${quality}`;
    qualityTitle = `🌐 ${quality}`;
  }

  const name = `GGplay\n${qBadge}`;

  // 2. Right column: line-by-line attributes
  const lines = [];

  // Line 1: Speed indicator (if fast load verified)
  if (isFastLoad) {
    lines.push('⚡ Fast Load');
  }

  // Line 2: Stream delivery type
  lines.push(streamType);

  // Line 3: Video quality / Codec
  lines.push(qualityTitle);

  // Line 4: Audio track
  if (audio) {
    lines.push(audio);
  } else {
    lines.push('🔊 Audio: English');
  }

  // Line 5: Subtitles
  if (subCount > 0) {
    if (subCount >= 5) {
      lines.push(`💬 Multi-Sub (${subCount}+ Languages)`);
    } else {
      lines.push('💬 Multi-Sub');
    }
  }

  // Line 6: Provider / Server tag (without GGplay)
  const provTag = server ? `🏷️ ${provider} (${server})` : `🏷️ ${provider}`;
  lines.push(provTag);

  return {
    name,
    title: lines.join('\n')
  };
}

module.exports = {
  ISO_639_2_MAP,
  normalizeLanguage,
  formatSubtitleTrack,
  parseAudioTracks,
  formatAudioTag,
  formatStreamCard
};
