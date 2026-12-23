export interface ParsedStremioHash {
  url?: string;
  title?: string;
  mediaType?: 'movie' | 'series';
  videoId?: string;
}

/**
 * Parses a Stremio Web `#/player/...` URL hash to extract the direct stream URL,
 * display title, media type (`movie` | `series`), and IMDb videoId (`tt1234567` or `tt1234567:S:E`).
 */
export function parseStremioHash(hash: string): ParsedStremioHash {
  try {
    if (!hash.startsWith('#/player/')) return {};
    const rawSegments = hash.slice('#/player/'.length).split('/').filter(Boolean);
    if (rawSegments.length === 0) return {};

    let url: string | undefined;
    let title: string | undefined;
    try {
      const decoded = decodeURIComponent(rawSegments[0]);
      const b64 = decoded.replace(/-/g, '+').replace(/_/g, '/');
      const jsonText = atob(b64);
      const obj = JSON.parse(jsonText) as {
        url?: string;
        title?: string;
        name?: string;
        behaviorHints?: { filename?: string };
      };
      if (typeof obj.url === 'string' && /^https?:\/\//i.test(obj.url)) {
        url = obj.url;
      }
      title = obj.behaviorHints?.filename || obj.title || obj.name;
    } catch {
      // First segment may not always be base64 JSON
    }

    let mediaType: 'movie' | 'series' | undefined;
    let videoId: string | undefined;
    for (const seg of rawSegments.slice(1)) {
      let decodedSeg = seg;
      try {
        decodedSeg = decodeURIComponent(seg);
      } catch {
        // Keep raw segment if malformed percent-encoding
      }
      if (decodedSeg === 'movie' || decodedSeg === 'series') {
        mediaType = decodedSeg;
      } else if (/^tt\d+(:\d+:\d+)?$/i.test(decodedSeg)) {
        // Take the last matching tt... segment so series gets "tt12345:S:E" instead of just "tt12345"
        videoId = decodedSeg;
      }
    }

    return { url, title, mediaType, videoId };
  } catch {
    return {};
  }
}

export interface NextEpisodeInfo {
  imdbId: string;
  season: number;
  episode: number;
  nextEpisode: number;
  label: string;
  stremioUrl: string;
}

/**
 * Given a series videoId like `tt0944947:1:2`, returns the next episode metadata
 * and direct Stremio Web detail link so the user can jump straight to picking streams.
 */
export function buildNextEpisodeInfo(
  mediaType: string | null | undefined,
  videoId: string | null | undefined,
): NextEpisodeInfo | null {
  if (mediaType !== 'series' || !videoId) return null;
  const match = /^(tt\d+):(\d+):(\d+)$/i.exec(videoId.trim());
  if (!match) return null;
  const imdbId = match[1];
  const season = Number(match[2]);
  const episode = Number(match[3]);
  if (!Number.isInteger(season) || !Number.isInteger(episode) || episode < 0) return null;
  const nextEpisode = episode + 1;
  const nextVideoId = `${imdbId}:${season}:${nextEpisode}`;
  const label = `Next: S${String(season).padStart(2, '0')}E${String(nextEpisode).padStart(2, '0')}`;
  const stremioUrl = `https://web.stremio.com/#/detail/series/${encodeURIComponent(imdbId)}/${encodeURIComponent(nextVideoId)}`;
  return { imdbId, season, episode, nextEpisode, label, stremioUrl };
}
