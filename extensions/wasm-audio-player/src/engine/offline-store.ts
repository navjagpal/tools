import {
  ALL_FORMATS,
  BlobSource,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  StreamTarget,
  UrlSource,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type VideoCodec,
} from 'mediabunny';
import { ensureWasmDecodersRegistered } from './wasm-player';

export type OfflineSaveMode = 'original' | 'compact-720p' | 'compact-1080p';

export interface OfflineItem {
  id: string;
  title: string;
  fileName: string;
  subtitleFileName?: string;
  subtitleLabel?: string;
  mediaType?: 'movie' | 'series';
  videoId?: string;
  mode: OfflineSaveMode;
  sizeBytes: number;
  originalSizeBytes?: number;
  duration: number;
  codecSummary?: string;
  savedAt: number;
}

export interface OfflineSaveProgress {
  phase: 'preparing' | 'downloading' | 'transcoding' | 'finalizing';
  /** 0..1 when determinable, or null if unknown total size */
  fraction: number | null;
  bytesWritten: number;
  totalBytes?: number;
  processedSec?: number;
  durationSec?: number;
}

export interface SaveOfflineRequest {
  source: { type: 'url'; url: string } | { type: 'file'; file: File };
  title: string;
  mode: OfflineSaveMode;
  mediaType?: 'movie' | 'series';
  videoId?: string;
  durationHint?: number;
  subtitleSrtText?: string;
  subtitleLabel?: string;
  onProgress?: (p: OfflineSaveProgress) => void;
  signal?: AbortSignal;
}

export interface StorageSummary {
  offlineBytes: number;
  originUsageBytes: number;
  quotaBytes: number;
  persisted: boolean;
}

const INDEX_KEY = 'offlineLibraryIndex';
const OPFS_DIR_NAME = 'offline-media';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function sanitizeFileName(name: string, ext: string): string {
  const clean = name
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/[^a-zA-Z0-9._ -]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return `${clean || 'video'}${ext}`;
}

export function inferExtensionFromSource(urlOrName: string): string {
  const clean = urlOrName.split('?')[0].toLowerCase();
  if (clean.endsWith('.mp4') || clean.endsWith('.m4v')) return '.mp4';
  if (clean.endsWith('.webm')) return '.webm';
  if (clean.endsWith('.mov')) return '.mov';
  return '.mkv';
}

async function getOfflineDir(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage?.getDirectory) {
    throw new Error('Origin Private File System (OPFS) is not supported in this browser.');
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
}

async function readIndex(): Promise<OfflineItem[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
  const data = await chrome.storage.local.get([INDEX_KEY]);
  return Array.isArray(data[INDEX_KEY]) ? (data[INDEX_KEY] as OfflineItem[]) : [];
}

async function writeIndex(items: OfflineItem[]): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [INDEX_KEY]: items });
}

export async function listOfflineItems(): Promise<OfflineItem[]> {
  const items = await readIndex();
  return items.sort((a, b) => b.savedAt - a.savedAt);
}

export async function getOfflineItem(id: string): Promise<OfflineItem | null> {
  const items = await readIndex();
  return items.find((i) => i.id === id) ?? null;
}

export async function getOfflineVideoFile(item: OfflineItem): Promise<File> {
  const dir = await getOfflineDir();
  const fh = await dir.getFileHandle(item.fileName);
  return fh.getFile();
}

export async function getOfflineSubtitleText(item: OfflineItem): Promise<string | null> {
  if (!item.subtitleFileName) return null;
  try {
    const dir = await getOfflineDir();
    const fh = await dir.getFileHandle(item.subtitleFileName);
    const file = await fh.getFile();
    return await file.text();
  } catch {
    return null;
  }
}

export async function deleteOfflineItem(id: string): Promise<void> {
  const items = await readIndex();
  const target = items.find((i) => i.id === id);
  const next = items.filter((i) => i.id !== id);
  await writeIndex(next);

  if (target) {
    try {
      const dir = await getOfflineDir();
      await dir.removeEntry(target.fileName).catch(() => {});
      if (target.subtitleFileName) {
        await dir.removeEntry(target.subtitleFileName).catch(() => {});
      }
    } catch {
      // Ignore cleanup errors if file already gone
    }
  }
}

export async function getStorageSummary(): Promise<StorageSummary> {
  const items = await readIndex();
  const offlineBytes = items.reduce((sum, i) => sum + (i.sizeBytes || 0), 0);
  let originUsageBytes = offlineBytes;
  let quotaBytes = 0;
  let persisted = false;

  try {
    const est = await navigator.storage?.estimate?.();
    if (est) {
      originUsageBytes = est.usage ?? offlineBytes;
      quotaBytes = est.quota ?? 0;
    }
    persisted = Boolean(await navigator.storage?.persisted?.());
  } catch {
    // Ignore estimate errors
  }

  return { offlineBytes, originUsageBytes, quotaBytes, persisted };
}

/**
 * Exports a saved OPFS offline video directly into the user's Chromebook/desktop Downloads or chosen folder.
 */
export async function exportOfflineItemToDisk(item: OfflineItem): Promise<void> {
  const file = await getOfflineVideoFile(item);
  const ext = item.fileName.endsWith('.mp4')
    ? '.mp4'
    : item.fileName.endsWith('.webm')
      ? '.webm'
      : '.mkv';
  const suggestedName = sanitizeFileName(item.title, ext);

  const w = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandle>;
  };

  if (typeof w.showSaveFilePicker === 'function') {
    const handle = await w.showSaveFilePicker({
      suggestedName,
      types: [
        {
          description: 'Video file',
          accept: { 'video/*': [ext] },
        },
      ],
    });
    const writable = await handle.createWritable();
    await file.stream().pipeTo(writable);
    return;
  }

  // Fallback anchor download
  const blobUrl = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
}

/**
 * Saves a stream or local file into the extension's OPFS Offline Library,
 * either as a fast direct copy (`original`) or re-encoded compact MP4 (`compact-720p` / `compact-1080p`).
 */
export async function saveForOffline(req: SaveOfflineRequest): Promise<OfflineItem> {
  ensureWasmDecodersRegistered();
  // Ask Chrome to persist extension storage so saved movies aren't evicted
  await navigator.storage?.persist?.().catch(() => false);

  const dir = await getOfflineDir();
  const id = `off_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  let fileName = '';
  let sizeBytes = 0;
  let originalSizeBytes: number | undefined;
  let duration = req.durationHint ?? 0;
  let codecSummary = 'Original';

  const cleanupPartial = async () => {
    if (fileName) {
      await dir.removeEntry(fileName).catch(() => {});
    }
  };

  try {
    if (req.mode === 'original') {
      req.onProgress?.({ phase: 'preparing', fraction: null, bytesWritten: 0 });
      const ext =
        req.source.type === 'file'
          ? inferExtensionFromSource(req.source.file.name)
          : inferExtensionFromSource(req.source.url);
      fileName = `${id}${ext}`;

      const fh = await dir.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();

      try {
        if (req.source.type === 'file') {
          const total = req.source.file.size;
          originalSizeBytes = total;
          const reader = req.source.file.stream().getReader();
          while (true) {
            if (req.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const { done, value } = await reader.read();
            if (done) break;
            await writable.write(value);
            sizeBytes += value.byteLength;
            req.onProgress?.({
              phase: 'downloading',
              fraction: total > 0 ? Math.min(1, sizeBytes / total) : null,
              bytesWritten: sizeBytes,
              totalBytes: total,
            });
          }
        } else {
          const res = await fetch(req.source.url, { signal: req.signal });
          if (!res.ok) {
            throw new Error(`Download failed (HTTP ${res.status})`);
          }
          const cl = res.headers.get('content-length');
          const total = cl ? Number(cl) : 0;
          if (total > 0) originalSizeBytes = total;

          if (!res.body) {
            const buf = new Uint8Array(await res.arrayBuffer());
            await writable.write(buf);
            sizeBytes = buf.byteLength;
          } else {
            const reader = res.body.getReader();
            while (true) {
              if (req.signal?.aborted) {
                await reader.cancel().catch(() => {});
                throw new DOMException('Aborted', 'AbortError');
              }
              const { done, value } = await reader.read();
              if (done) break;
              await writable.write(value);
              sizeBytes += value.byteLength;
              req.onProgress?.({
                phase: 'downloading',
                fraction: total > 0 ? Math.min(1, sizeBytes / total) : null,
                bytesWritten: sizeBytes,
                totalBytes: total > 0 ? total : undefined,
              });
            }
          }
        }

        req.onProgress?.({ phase: 'finalizing', fraction: 1, bytesWritten: sizeBytes });
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    } else {
      // Compact re-encode via Mediabunny Conversion + WebCodecs hardware encoder + WASM audio decoder
      req.onProgress?.({ phase: 'preparing', fraction: 0, bytesWritten: 0 });

      const targetMaxHeight = req.mode === 'compact-720p' ? 720 : 1080;
      const targetQuality = req.mode === 'compact-720p' ? QUALITY_MEDIUM : QUALITY_HIGH;

      const mediaSource =
        req.source.type === 'file'
          ? new BlobSource(req.source.file, { maxCacheSize: 16 * 1024 * 1024 })
          : new UrlSource(req.source.url, { maxCacheSize: 32 * 1024 * 1024, parallelism: 2 });

      const input = new Input({ source: mediaSource, formats: ALL_FORMATS });

      try {
        const srcSize = await mediaSource.getSizeOrNull();
        if (srcSize && srcSize > 0) originalSizeBytes = srcSize;

        const metaDur = await input.getDurationFromMetadata();
        if (metaDur && Number.isFinite(metaDur) && metaDur > 0) {
          duration = metaDur;
        }

        const primaryVideo = await input.getPrimaryVideoTrack();
        const rawOutHeight = primaryVideo
          ? Math.min(targetMaxHeight, primaryVideo.displayHeight)
          : targetMaxHeight;
        const outHeight = Math.max(2, rawOutHeight - (rawOutHeight % 2));
        const rawOutWidth = primaryVideo
          ? Math.round((primaryVideo.displayWidth * outHeight) / primaryVideo.displayHeight)
          : 1280;
        const outWidth = Math.max(2, rawOutWidth - (rawOutWidth % 2));

        // Pick best browser-supported video + audio encoder codecs (prefer MP4 AVC+AAC, fall back cleanly to Opus/WebM)
        const encVideo = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], {
          width: outWidth,
          height: outHeight,
          bitrate: targetQuality,
        });
        const encAudio = await getFirstEncodableAudioCodec(['aac', 'opus'], {
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: req.mode === 'compact-720p' ? 128_000 : 160_000,
        });

        if (!encVideo) {
          throw new Error('This browser has no supported WebCodecs video encoder available.');
        }

        const useWebM = encVideo === 'vp9' || encVideo === 'vp8';
        const ext = useWebM ? '.webm' : '.mp4';
        fileName = `${id}${ext}`;
        codecSummary = `${outHeight}p ${encVideo.toUpperCase()}${encAudio ? ` + ${encAudio.toUpperCase()}` : ''}`;

        const fh = await dir.getFileHandle(fileName, { create: true });
        const writable = await fh.createWritable();

        let bytesWritten = 0;
        const target = new StreamTarget(writable, {
          chunked: true,
          chunkSize: 4 * 1024 * 1024,
        });
        target.on('write', ({ end }) => {
          if (end > bytesWritten) bytesWritten = end;
        });

        const outputFormat = useWebM
          ? new WebMOutputFormat()
          : new Mp4OutputFormat({ fastStart: false });

        const output = new Output({ format: outputFormat, target });

        const conversion = await Conversion.init({
          input,
          output,
          tracks: 'primary',
          showWarnings: false,
          video: {
            height: outHeight,
            codec: encVideo as VideoCodec,
            quality: targetQuality,
            hardwareAcceleration: 'prefer-hardware',
            forceTranscode: true,
          },
          audio: encAudio
            ? {
                codec: encAudio as AudioCodec,
                numberOfChannels: 2,
                sampleRate: 48000,
                bitrate: req.mode === 'compact-720p' ? 128_000 : 160_000,
                forceTranscode: true,
              }
            : { discard: true },
        });

        if (!conversion.isValid) {
          const reasons = conversion.discardedTracks.map((d) => `${d.track.type}: ${d.reason}`).join(', ');
          await writable.abort().catch(() => {});
          throw new Error(`Could not initialize re-encode (${reasons || 'unsupported codec'}).`);
        }

        const onAbort = () => {
          void conversion.cancel();
        };
        req.signal?.addEventListener('abort', onAbort, { once: true });

        conversion.onProgress = (progress, processedTime) => {
          req.onProgress?.({
            phase: 'transcoding',
            fraction: progress,
            bytesWritten,
            processedSec: processedTime,
            durationSec: duration > 0 ? duration : undefined,
          });
        };

        try {
          await conversion.execute();
        } finally {
          req.signal?.removeEventListener('abort', onAbort);
        }

        req.onProgress?.({ phase: 'finalizing', fraction: 1, bytesWritten });
        const finalFile = await fh.getFile();
        sizeBytes = finalFile.size;
      } finally {
        input.dispose();
      }
    }

    // Optionally save bundled subtitles alongside video in OPFS
    let subtitleFileName: string | undefined;
    if (req.subtitleSrtText && req.subtitleSrtText.trim().length > 0) {
      subtitleFileName = `${id}.srt`;
      const subFh = await dir.getFileHandle(subtitleFileName, { create: true });
      const subWritable = await subFh.createWritable();
      await subWritable.write(req.subtitleSrtText);
      await subWritable.close();
    }

    const item: OfflineItem = {
      id,
      title: req.title,
      fileName,
      subtitleFileName,
      subtitleLabel: subtitleFileName ? req.subtitleLabel || 'Saved Subtitles' : undefined,
      mediaType: req.mediaType,
      videoId: req.videoId,
      mode: req.mode,
      sizeBytes,
      originalSizeBytes,
      duration,
      codecSummary,
      savedAt: Date.now(),
    };

    const items = await readIndex();
    items.unshift(item);
    await writeIndex(items);
    return item;
  } catch (err) {
    await cleanupPartial();
    throw err;
  }
}
