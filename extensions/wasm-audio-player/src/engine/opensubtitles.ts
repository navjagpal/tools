export interface RemoteSubtitleTrack {
  id: string;
  url: string;
  lang: string;
  langName: string;
  label: string;
  source: string;
  matchScore: number;
  bestMatch?: boolean;
}

const LANG_NAMES: Record<string, string> = {
  eng: 'English',
  en: 'English',
  fre: 'French',
  fra: 'French',
  fr: 'French',
  spa: 'Spanish',
  es: 'Spanish',
  deu: 'German',
  ger: 'German',
  ita: 'Italian',
  por: 'Portuguese',
  pob: 'Portuguese (BR)',
  dut: 'Dutch',
  nld: 'Dutch',
  pol: 'Polish',
  rus: 'Russian',
  ukr: 'Ukrainian',
  ara: 'Arabic',
  hin: 'Hindi',
  pan: 'Punjabi',
  urd: 'Urdu',
  tur: 'Turkish',
  jpn: 'Japanese',
  kor: 'Korean',
  zho: 'Chinese',
  chi: 'Chinese',
  swe: 'Swedish',
  nor: 'Norwegian',
  dan: 'Danish',
  fin: 'Finnish',
  ces: 'Czech',
  cze: 'Czech',
  hun: 'Hungarian',
  ron: 'Romanian',
  rum: 'Romanian',
  ell: 'Greek',
  gre: 'Greek',
  heb: 'Hebrew',
  vie: 'Vietnamese',
  tha: 'Thai',
  ind: 'Indonesian',
  hrv: 'Croatian',
  srp: 'Serbian',
  bul: 'Bulgarian',
};

export function formatLanguageName(code: string): string {
  const lower = (code || 'und').toLowerCase();
  return LANG_NAMES[lower] ?? lower.toUpperCase();
}

const HIGH_VALUE_TOKENS = new Set([
  'web-dl',
  'webdl',
  'webrip',
  'bluray',
  'bdrip',
  'brrip',
  'remux',
  'hdtv',
  'amzn',
  'nf',
  'netflix',
  'dsnp',
  'atvp',
  'hmax',
  'max',
  'hulu',
  '2160p',
  '1080p',
  '720p',
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'ddp5',
  'dd5',
  'atmos',
  'imax',
  'extended',
  'unrated',
  'directors',
  'proper',
  'repack',
]);

function tokenizeRelease(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .replace(/\.(mkv|mp4|srt|vtt|ass|sub|txt)$/i, '')
    .replace(/web[-.\s]?dl/g, 'web-dl')
    .replace(/[^a-z0-9-]+/g, ' ');
  const tokens = new Set<string>();
  for (const part of normalized.split(/\s+/)) {
    if (part.length >= 2) {
      tokens.add(part);
      // Also split hyphenated release group (e.g. "x264-ntb" -> "ntb")
      if (part.includes('-') && part !== 'web-dl') {
        for (const sub of part.split('-')) {
          if (sub.length >= 2) tokens.add(sub);
        }
      }
    }
  }
  return tokens;
}

/**
 * Scores how closely a subtitle's filename/release name matches the playing video's filename/title.
 * Higher score = more likely to be frame-accurately synced to this exact release.
 */
export function scoreSubtitleMatch(subLabel: string, mediaTitle: string): number {
  if (!subLabel || !mediaTitle) return 0;
  const subTokens = tokenizeRelease(subLabel);
  const mediaTokens = tokenizeRelease(mediaTitle);
  if (subTokens.size === 0 || mediaTokens.size === 0) return 0;

  let score = 0;
  for (const tok of subTokens) {
    if (mediaTokens.has(tok)) {
      score += HIGH_VALUE_TOKENS.has(tok) ? 3 : 1;
    }
  }

  // Bonus for matching release group suffix (e.g., "-NTb", "-FLUX", "-SPARKS")
  const mediaGroup = /-([a-z0-9]{2,12})(?:\.[a-z0-9]{2,4})?$/i.exec(mediaTitle.trim())?.[1]?.toLowerCase();
  if (mediaGroup && subTokens.has(mediaGroup)) {
    score += 5;
  }

  return score;
}

export function normalizeAddonBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return trimmed.replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
  } catch {
    return null;
  }
}

interface OpenSubtitlesApiItem {
  id?: string | number;
  url?: string;
  lang?: string;
  label?: string;
  subtitleFileName?: string;
  movieReleaseName?: string;
}

async function fetchFromSingleAddon(
  addonBaseUrl: string,
  mediaType: 'movie' | 'series',
  videoId: string,
  mediaTitle: string,
): Promise<RemoteSubtitleTrack[]> {
  const endpoint = `${addonBaseUrl}/subtitles/${mediaType}/${encodeURIComponent(videoId)}.json`;
  const res = await fetch(endpoint);
  if (!res.ok) {
    throw new Error(`Subtitle lookup failed (${addonBaseUrl}: HTTP ${res.status})`);
  }
  const data = (await res.json()) as { subtitles?: OpenSubtitlesApiItem[] };
  const raw = Array.isArray(data.subtitles) ? data.subtitles : [];
  const sourceHost = new URL(addonBaseUrl).hostname;

  const tracks: RemoteSubtitleTrack[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item?.url) continue;

    const lang = (item.lang || 'und').toLowerCase();
    const langName = formatLanguageName(lang);
    const label =
      item.subtitleFileName?.trim() ||
      item.movieReleaseName?.trim() ||
      item.label?.trim() ||
      `${langName} #${i + 1}`;

    const matchScore = scoreSubtitleMatch(
      `${item.subtitleFileName || ''} ${item.movieReleaseName || ''} ${item.label || ''}`,
      mediaTitle,
    );

    tracks.push({
      id: `${sourceHost}:${item.id ?? i}`,
      url: item.url,
      lang,
      langName,
      label,
      source: sourceHost,
      matchScore,
    });
  }
  return tracks;
}

/**
 * Fetches subtitles from the official Stremio OpenSubtitles v3 addon plus any user-configured
 * custom Stremio subtitle addons in parallel, deduplicating URLs and ranking best release matches first.
 */
export async function fetchOpenSubtitles(
  mediaType: 'movie' | 'series',
  videoId: string,
  opts: {
    addonBaseUrls?: string[];
    mediaTitle?: string;
  } = {},
): Promise<RemoteSubtitleTrack[]> {
  const rawBases =
    opts.addonBaseUrls && opts.addonBaseUrls.length > 0
      ? opts.addonBaseUrls
      : ['https://opensubtitles-v3.strem.io'];
  const bases = Array.from(
    new Set(rawBases.map(normalizeAddonBaseUrl).filter((u): u is string => u !== null)),
  );
  const mediaTitle = opts.mediaTitle || '';

  const settled = await Promise.allSettled(
    bases.map((base) => fetchFromSingleAddon(base, mediaType, videoId, mediaTitle)),
  );

  const merged: RemoteSubtitleTrack[] = [];
  const seenUrls = new Set<string>();
  let anySucceeded = false;

  for (const res of settled) {
    if (res.status === 'fulfilled') {
      anySucceeded = true;
      for (const track of res.value) {
        if (seenUrls.has(track.url)) continue;
        seenUrls.add(track.url);
        merged.push(track);
      }
    }
  }

  if (!anySucceeded && settled.length > 0) {
    throw new Error('All subtitle addons failed to respond');
  }

  return merged;
}

/**
 * Groups tracks by display language name (prioritizing preferred language, then English & French),
 * and sorts tracks within each language by release matchScore descending.
 */
export function groupSubtitlesByLanguage(
  tracks: RemoteSubtitleTrack[],
  preferredLang?: string,
): Array<{ langName: string; tracks: RemoteSubtitleTrack[] }> {
  const map = new Map<string, RemoteSubtitleTrack[]>();
  for (const t of tracks) {
    const list = map.get(t.langName) ?? [];
    list.push({ ...t, bestMatch: false });
    map.set(t.langName, list);
  }

  const priority: string[] = [];
  if (preferredLang && preferredLang !== 'Off') priority.push(preferredLang);
  if (!priority.includes('English')) priority.push('English');
  if (!priority.includes('French')) priority.push('French');

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      const pa = priority.indexOf(a);
      const pb = priority.indexOf(b);
      if (pa !== -1 || pb !== -1) {
        return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
      }
      return a.localeCompare(b);
    })
    .map(([langName, list]) => {
      list.sort((a, b) => b.matchScore - a.matchScore);
      if (list.length > 0 && list[0].matchScore >= 4) {
        list[0].bestMatch = true;
      }
      return { langName, tracks: list };
    });
}
