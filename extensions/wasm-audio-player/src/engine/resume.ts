export interface WatchProgressEntry {
  time: number;
  duration: number;
  title?: string;
  updatedAt: number;
}

const STORAGE_KEY = 'watchProgressMap';
const MAX_ENTRIES = 100;
const MIN_RESUME_SEC = 10;
const COMPLETE_RATIO = 0.95;

/**
 * Produces a stable resume key:
 * - Prefers Stremio IMDb videoId (e.g. `tt0944947:1:1`) so resume survives CDN URL expiration/rotation.
 * - Falls back to filename/path for direct URLs or local files.
 */
export function buildResumeKey(opts: {
  videoId?: string;
  url?: string;
  fileName?: string;
}): string | null {
  if (opts.videoId) {
    return `id:${opts.videoId.toLowerCase()}`;
  }
  if (opts.fileName) {
    return `file:${opts.fileName}`;
  }
  if (opts.url) {
    try {
      const u = new URL(opts.url);
      const lastSeg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.pathname);
      return `url:${lastSeg}`;
    } catch {
      return `url:${opts.url.slice(0, 120)}`;
    }
  }
  return null;
}

export function isResumablePosition(time: number, duration: number): boolean {
  if (!Number.isFinite(time) || time < MIN_RESUME_SEC) return false;
  if (Number.isFinite(duration) && duration > 0 && time / duration >= COMPLETE_RATIO) {
    return false;
  }
  return true;
}

async function readMap(): Promise<Record<string, WatchProgressEntry>> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return {};
  const data = await chrome.storage.local.get([STORAGE_KEY]);
  const raw = data[STORAGE_KEY];
  return raw && typeof raw === 'object' ? (raw as Record<string, WatchProgressEntry>) : {};
}

async function writeMap(map: Record<string, WatchProgressEntry>): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const entries = Object.entries(map);
  if (entries.length > MAX_ENTRIES) {
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    const trimmed = Object.fromEntries(entries.slice(0, MAX_ENTRIES));
    await chrome.storage.local.set({ [STORAGE_KEY]: trimmed });
  } else {
    await chrome.storage.local.set({ [STORAGE_KEY]: map });
  }
}

export async function getWatchProgress(key: string): Promise<WatchProgressEntry | null> {
  const map = await readMap();
  const entry = map[key];
  if (!entry || !isResumablePosition(entry.time, entry.duration)) return null;
  return entry;
}

export async function saveWatchProgress(
  key: string,
  time: number,
  duration: number,
  title?: string,
): Promise<void> {
  const map = await readMap();
  if (Number.isFinite(duration) && duration > 0 && time / duration >= COMPLETE_RATIO) {
    // Finished watching — clear saved resume point
    if (key in map) {
      delete map[key];
      await writeMap(map);
    }
    return;
  }
  if (!Number.isFinite(time) || time < MIN_RESUME_SEC) return;

  map[key] = {
    time,
    duration,
    title,
    updatedAt: Date.now(),
  };
  await writeMap(map);
}

export async function clearWatchProgress(key: string): Promise<void> {
  const map = await readMap();
  if (key in map) {
    delete map[key];
    await writeMap(map);
  }
}
