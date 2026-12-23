import type { SubtitleCue } from './subtitles.ts';
import { formatLanguageName } from './opensubtitles.ts';

export interface MkvByteReader {
  getSize(): Promise<number>;
  readRange(start: number, length: number): Promise<Uint8Array>;
}

export function createUrlByteReader(url: string): MkvByteReader {
  let cachedSize: number | null = null;
  return {
    async getSize(): Promise<number> {
      if (cachedSize !== null) return cachedSize;
      const res = await fetch(url, { headers: { Range: 'bytes=0-0' } });
      const cr = res.headers.get('content-range');
      const match = cr && /\/(\d+)$/.exec(cr);
      if (match) {
        cachedSize = Number(match[1]);
        return cachedSize;
      }
      const cl = res.headers.get('content-length');
      cachedSize = cl ? Number(cl) : 0;
      return cachedSize;
    },
    async readRange(start: number, length: number): Promise<Uint8Array> {
      if (length <= 0) return new Uint8Array(0);
      const end = start + length - 1;
      const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
      if (!res.ok && res.status !== 206) {
        throw new Error(`Range read failed (HTTP ${res.status})`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

export function createBlobByteReader(blob: Blob): MkvByteReader {
  return {
    async getSize(): Promise<number> {
      return blob.size;
    },
    async readRange(start: number, length: number): Promise<Uint8Array> {
      if (length <= 0 || start >= blob.size) return new Uint8Array(0);
      const slice = blob.slice(start, Math.min(blob.size, start + length));
      return new Uint8Array(await slice.arrayBuffer());
    },
  };
}

export interface EmbeddedMkvSubtitleTrack {
  trackNumber: number;
  codecId: string;
  language: string;
  langName: string;
  name: string | null;
  label: string;
  isDefault: boolean;
}

export interface MkvCuePoint {
  timeSec: number;
  clusterFileOffset: number;
}

export interface MkvSubtitleProbe {
  fileSize: number;
  segmentDataOffset: number;
  timestampScaleNs: number;
  tracks: EmbeddedMkvSubtitleTrack[];
  cuesOffset: number | null;
  firstClusterOffset: number | null;
}

// EBML Element IDs (Matroska spec)
const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_SEEK_HEAD = 0x114d9b74;
const ID_SEEK = 0x4dbb;
const ID_SEEK_ID = 0x53ab;
const ID_SEEK_POSITION = 0x53ac;
const ID_INFO = 0x1549a966;
const ID_TIMESTAMP_SCALE = 0x2ad7b1;
const ID_TRACKS = 0x1654ae6b;
const ID_TRACK_ENTRY = 0xae;
const ID_TRACK_NUMBER = 0xd7;
const ID_TRACK_TYPE = 0x83;
const ID_FLAG_DEFAULT = 0x88;
const ID_TRACK_NAME = 0x536e;
const ID_LANGUAGE = 0x22b59c;
const ID_LANGUAGE_BCP47 = 0x22b59d;
const ID_CODEC_ID = 0x86;
const ID_CUES = 0x1c53bb6b;
const ID_CUE_POINT = 0xbb;
const ID_CUE_TIME = 0xb3;
const ID_CUE_TRACK_POSITIONS = 0xb7;
const ID_CUE_CLUSTER_POSITION = 0xf1;
const ID_CLUSTER = 0x1f43b675;
const ID_CLUSTER_TIMESTAMP = 0xe7;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_BLOCK = 0xa1;
const ID_BLOCK_DURATION = 0x9b;

const TEXT_SUBTITLE_CODECS = new Set([
  'S_TEXT/UTF8',
  'S_TEXT/ASS',
  'S_TEXT/SSA',
  'S_TEXT/WEBVTT',
]);

const textDecoder = new TextDecoder('utf-8');

interface VintResult {
  value: number;
  length: number;
  unknown: boolean;
}

function readElementId(buf: Uint8Array, pos: number): { id: number; length: number } | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while ((first & mask) === 0 && length < 4) {
    mask >>= 1;
    length++;
  }
  if (pos + length > buf.length) return null;
  let id = 0;
  for (let i = 0; i < length; i++) {
    id = id * 256 + buf[pos + i];
  }
  return { id, length };
}

function readVint(buf: Uint8Array, pos: number): VintResult | null {
  if (pos >= buf.length) return null;
  const first = buf[pos];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while ((first & mask) === 0 && length < 8) {
    mask >>= 1;
    length++;
  }
  if (pos + length > buf.length) return null;

  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < length; i++) {
    const b = buf[pos + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  return { value, length, unknown: allOnes };
}

function readUint(buf: Uint8Array, start: number, len: number): number {
  let val = 0;
  for (let i = 0; i < len && start + i < buf.length; i++) {
    val = val * 256 + buf[start + i];
  }
  return val;
}

function readUtf8(buf: Uint8Array, start: number, len: number): string {
  const end = Math.min(buf.length, start + len);
  // Strip trailing NUL bytes
  let trimEnd = end;
  while (trimEnd > start && buf[trimEnd - 1] === 0) trimEnd--;
  return textDecoder.decode(buf.subarray(start, trimEnd));
}

function cleanEmbeddedSubtitleText(raw: string, codecId: string): string {
  let text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (codecId === 'S_TEXT/ASS' || codecId === 'S_TEXT/SSA') {
    // Matroska ASS block format: ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text
    let commaCount = 0;
    let splitIdx = -1;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === ',') {
        commaCount++;
        if (commaCount === 8) {
          splitIdx = i + 1;
          break;
        }
      }
    }
    if (splitIdx >= 0) {
      text = text.slice(splitIdx);
    }
    text = text.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' ');
  }

  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export { cleanEmbeddedSubtitleText };

function parseSeekHead(
  buf: Uint8Array,
  start: number,
  end: number,
  segmentDataOffset: number,
): { cuesOffset: number | null; tracksOffset: number | null } {
  let cuesOffset: number | null = null;
  let tracksOffset: number | null = null;
  let pos = start;
  while (pos < end) {
    const elId = readElementId(buf, pos);
    if (!elId) break;
    pos += elId.length;
    const sz = readVint(buf, pos);
    if (!sz || sz.unknown) break;
    pos += sz.length;
    const elEnd = Math.min(end, pos + sz.value);

    if (elId.id === ID_SEEK) {
      let seekId: number | null = null;
      let seekPos: number | null = null;
      let p = pos;
      while (p < elEnd) {
        const cid = readElementId(buf, p);
        if (!cid) break;
        p += cid.length;
        const csz = readVint(buf, p);
        if (!csz || csz.unknown) break;
        p += csz.length;
        if (cid.id === ID_SEEK_ID) {
          seekId = readUint(buf, p, csz.value);
        } else if (cid.id === ID_SEEK_POSITION) {
          seekPos = readUint(buf, p, csz.value);
        }
        p += csz.value;
      }
      if (seekId === ID_CUES && seekPos !== null) {
        cuesOffset = segmentDataOffset + seekPos;
      } else if (seekId === ID_TRACKS && seekPos !== null) {
        tracksOffset = segmentDataOffset + seekPos;
      }
    }
    pos = elEnd;
  }
  return { cuesOffset, tracksOffset };
}

function parseTracksElement(buf: Uint8Array, start: number, end: number): EmbeddedMkvSubtitleTrack[] {
  const tracks: EmbeddedMkvSubtitleTrack[] = [];
  let pos = start;
  while (pos < end) {
    const elId = readElementId(buf, pos);
    if (!elId) break;
    pos += elId.length;
    const sz = readVint(buf, pos);
    if (!sz || sz.unknown) break;
    pos += sz.length;
    const elEnd = Math.min(end, pos + sz.value);

    if (elId.id === ID_TRACK_ENTRY) {
      let trackNumber = 0;
      let trackType = 0;
      let codecId = '';
      let language = 'eng';
      let name: string | null = null;
      let isDefault = true;

      let p = pos;
      while (p < elEnd) {
        const cid = readElementId(buf, p);
        if (!cid) break;
        p += cid.length;
        const csz = readVint(buf, p);
        if (!csz || csz.unknown) break;
        p += csz.length;

        if (cid.id === ID_TRACK_NUMBER) {
          trackNumber = readUint(buf, p, csz.value);
        } else if (cid.id === ID_TRACK_TYPE) {
          trackType = readUint(buf, p, csz.value);
        } else if (cid.id === ID_CODEC_ID) {
          codecId = readUtf8(buf, p, csz.value);
        } else if (cid.id === ID_LANGUAGE) {
          language = readUtf8(buf, p, csz.value).toLowerCase() || 'und';
        } else if (cid.id === ID_LANGUAGE_BCP47) {
          const bcp = readUtf8(buf, p, csz.value).split('-')[0].toLowerCase();
          if (bcp) language = bcp;
        } else if (cid.id === ID_TRACK_NAME) {
          name = readUtf8(buf, p, csz.value) || null;
        } else if (cid.id === ID_FLAG_DEFAULT) {
          isDefault = readUint(buf, p, csz.value) !== 0;
        }
        p += csz.value;
      }

      if (trackType === 0x11 && trackNumber > 0 && TEXT_SUBTITLE_CODECS.has(codecId)) {
        const langName = formatLanguageName(language);
        const codecShort = codecId.replace('S_TEXT/', '');
        const label = name ? `${langName} — ${name} [MKV ${codecShort}]` : `${langName} [MKV ${codecShort}]`;
        tracks.push({
          trackNumber,
          codecId,
          language,
          langName,
          name,
          label,
          isDefault,
        });
      }
    }
    pos = elEnd;
  }
  return tracks;
}

/**
 * Probes the first ~512 KB of a Matroska/MKV source to discover embedded text subtitle tracks
 * and segment metadata without downloading the file.
 */
export async function probeMkvSubtitles(reader: MkvByteReader): Promise<MkvSubtitleProbe | null> {
  const fileSize = await reader.getSize();
  if (fileSize < 32) return null;

  const headLen = Math.min(fileSize, 512 * 1024);
  const buf = await reader.readRange(0, headLen);

  // Verify EBML header magic bytes (0x1A 0x45 0xDF 0xA3)
  const firstId = readElementId(buf, 0);
  if (!firstId || firstId.id !== ID_EBML) return null;
  const ebmlSz = readVint(buf, firstId.length);
  if (!ebmlSz || ebmlSz.unknown) return null;

  let pos = firstId.length + ebmlSz.length + ebmlSz.value;
  if (pos >= buf.length) return null;

  const segId = readElementId(buf, pos);
  if (!segId || segId.id !== ID_SEGMENT) return null;
  pos += segId.length;
  const segSz = readVint(buf, pos);
  if (!segSz) return null;
  pos += segSz.length;

  const segmentDataOffset = pos;
  let timestampScaleNs = 1_000_000;
  let tracks: EmbeddedMkvSubtitleTrack[] = [];
  let cuesOffset: number | null = null;
  let tracksOffset: number | null = null;
  let firstClusterOffset: number | null = null;

  while (pos < buf.length) {
    const elId = readElementId(buf, pos);
    if (!elId) break;
    const elStart = pos;
    pos += elId.length;
    const sz = readVint(buf, pos);
    if (!sz) break;
    pos += sz.length;

    if (elId.id === ID_CLUSTER) {
      firstClusterOffset = elStart;
      break;
    }

    if (sz.unknown) break;
    const elEnd = pos + sz.value;
    if (elEnd > buf.length) break;

    if (elId.id === ID_SEEK_HEAD) {
      const sh = parseSeekHead(buf, pos, elEnd, segmentDataOffset);
      if (sh.cuesOffset !== null) cuesOffset = sh.cuesOffset;
      if (sh.tracksOffset !== null) tracksOffset = sh.tracksOffset;
    } else if (elId.id === ID_INFO) {
      let p = pos;
      while (p < elEnd) {
        const cid = readElementId(buf, p);
        if (!cid) break;
        p += cid.length;
        const csz = readVint(buf, p);
        if (!csz || csz.unknown) break;
        p += csz.length;
        if (cid.id === ID_TIMESTAMP_SCALE) {
          timestampScaleNs = readUint(buf, p, csz.value) || 1_000_000;
        }
        p += csz.value;
      }
    } else if (elId.id === ID_TRACKS) {
      tracks = parseTracksElement(buf, pos, elEnd);
    }

    pos = elEnd;
  }

  // Some muxers place Tracks at the end of the file (referenced by SeekHead)
  if (tracks.length === 0 && tracksOffset !== null && tracksOffset < fileSize) {
    try {
      const tailBuf = await reader.readRange(tracksOffset, Math.min(256 * 1024, fileSize - tracksOffset));
      const tid = readElementId(tailBuf, 0);
      if (tid && tid.id === ID_TRACKS) {
        const tsz = readVint(tailBuf, tid.length);
        if (tsz && !tsz.unknown) {
          const start = tid.length + tsz.length;
          tracks = parseTracksElement(tailBuf, start, Math.min(tailBuf.length, start + tsz.value));
        }
      }
    } catch {
      // Ignore optional tail tracks probe errors
    }
  }

  return {
    fileSize,
    segmentDataOffset,
    timestampScaleNs,
    tracks,
    cuesOffset,
    firstClusterOffset,
  };
}

/**
 * Parses Matroska Cues table so we can jump straight to the byte offset for any timestamp.
 */
export async function loadMkvCues(
  reader: MkvByteReader,
  probe: MkvSubtitleProbe,
): Promise<MkvCuePoint[]> {
  if (probe.cuesOffset === null || probe.cuesOffset >= probe.fileSize) return [];
  const len = Math.min(512 * 1024, probe.fileSize - probe.cuesOffset);
  const buf = await reader.readRange(probe.cuesOffset, len);
  const cid = readElementId(buf, 0);
  if (!cid || cid.id !== ID_CUES) return [];
  const csz = readVint(buf, cid.length);
  if (!csz || csz.unknown) return [];

  const scaleSec = probe.timestampScaleNs / 1e9;
  const end = Math.min(buf.length, cid.length + csz.length + csz.value);
  let pos = cid.length + csz.length;
  const points: MkvCuePoint[] = [];

  while (pos < end) {
    const eid = readElementId(buf, pos);
    if (!eid) break;
    pos += eid.length;
    const esz = readVint(buf, pos);
    if (!esz || esz.unknown) break;
    pos += esz.length;
    const elEnd = Math.min(end, pos + esz.value);

    if (eid.id === ID_CUE_POINT) {
      let cueTime: number | null = null;
      let clusterPos: number | null = null;
      let p = pos;
      while (p < elEnd) {
        const subId = readElementId(buf, p);
        if (!subId) break;
        p += subId.length;
        const subSz = readVint(buf, p);
        if (!subSz || subSz.unknown) break;
        p += subSz.length;
        const subEnd = Math.min(elEnd, p + subSz.value);

        if (subId.id === ID_CUE_TIME) {
          cueTime = readUint(buf, p, subSz.value) * scaleSec;
        } else if (subId.id === ID_CUE_TRACK_POSITIONS && clusterPos === null) {
          let tp = p;
          while (tp < subEnd) {
            const tpid = readElementId(buf, tp);
            if (!tpid) break;
            tp += tpid.length;
            const tpsz = readVint(buf, tp);
            if (!tpsz || tpsz.unknown) break;
            tp += tpsz.length;
            if (tpid.id === ID_CUE_CLUSTER_POSITION) {
              clusterPos = probe.segmentDataOffset + readUint(buf, tp, tpsz.value);
            }
            tp += tpsz.value;
          }
        }
        p = subEnd;
      }

      if (cueTime !== null && clusterPos !== null) {
        points.push({ timeSec: cueTime, clusterFileOffset: clusterPos });
      }
    }
    pos = elEnd;
  }

  points.sort((a, b) => a.timeSec - b.timeSec);
  return points;
}

function parseBlockSubtitle(
  buf: Uint8Array,
  start: number,
  len: number,
  targetTrackNumber: number,
  clusterTimeSec: number,
  scaleSec: number,
  durationSec: number | null,
  codecId: string,
): SubtitleCue | null {
  const trackVint = readVint(buf, start);
  if (!trackVint || trackVint.value !== targetTrackNumber) return null;
  const headerLen = trackVint.length + 3; // trackVint + int16 relTime + uint8 flags
  if (len <= headerLen) return null;

  const relPos = start + trackVint.length;
  let relTime = (buf[relPos] << 8) | buf[relPos + 1];
  if (relTime >= 0x8000) relTime -= 0x10000;

  const payload = buf.subarray(start + headerLen, start + len);
  const rawText = textDecoder.decode(payload);
  const text = cleanEmbeddedSubtitleText(rawText, codecId);
  if (!text) return null;

  const cueStart = Math.max(0, clusterTimeSec + relTime * scaleSec);
  const cueEnd = cueStart + (durationSec && durationSec > 0 ? durationSec : 3.5);
  return { start: cueStart, end: cueEnd, text };
}

/**
 * Scans a raw byte slice containing one or more Matroska Clusters and extracts all subtitle cues
 * belonging to `track.trackNumber`.
 */
export function extractCuesFromBuffer(
  buf: Uint8Array,
  track: EmbeddedMkvSubtitleTrack,
  timestampScaleNs: number,
): SubtitleCue[] {
  const scaleSec = timestampScaleNs / 1e9;
  const cues: SubtitleCue[] = [];
  let pos = 0;

  // Locate first Cluster magic bytes (0x1F 0x43 0xB6 0x75)
  while (pos + 4 < buf.length) {
    if (
      buf[pos] === 0x1f &&
      buf[pos + 1] === 0x43 &&
      buf[pos + 2] === 0xb6 &&
      buf[pos + 3] === 0x75
    ) {
      break;
    }
    pos++;
  }

  while (pos + 4 < buf.length) {
    const cid = readElementId(buf, pos);
    if (!cid) break;
    pos += cid.length;
    const csz = readVint(buf, pos);
    if (!csz) break;
    pos += csz.length;

    if (cid.id !== ID_CLUSTER) {
      if (csz.unknown) break;
      pos += csz.value;
      continue;
    }

    const clusterEnd = csz.unknown ? buf.length : Math.min(buf.length, pos + csz.value);
    let clusterTimeSec = 0;
    let p = pos;

    while (p < clusterEnd) {
      const eid = readElementId(buf, p);
      if (!eid) break;
      // Stop if we hit the start of the next Cluster (for unknown-size clusters)
      if (eid.id === ID_CLUSTER) break;
      p += eid.length;
      const esz = readVint(buf, p);
      if (!esz || esz.unknown) break;
      p += esz.length;
      const elEnd = Math.min(clusterEnd, p + esz.value);

      if (eid.id === ID_CLUSTER_TIMESTAMP) {
        clusterTimeSec = readUint(buf, p, esz.value) * scaleSec;
      } else if (eid.id === ID_SIMPLE_BLOCK) {
        const cue = parseBlockSubtitle(
          buf,
          p,
          elEnd - p,
          track.trackNumber,
          clusterTimeSec,
          scaleSec,
          null,
          track.codecId,
        );
        if (cue) cues.push(cue);
      } else if (eid.id === ID_BLOCK_GROUP) {
        let blockStart = -1;
        let blockLen = 0;
        let blockDurationSec: number | null = null;
        let gp = p;
        while (gp < elEnd) {
          const gid = readElementId(buf, gp);
          if (!gid) break;
          gp += gid.length;
          const gsz = readVint(buf, gp);
          if (!gsz || gsz.unknown) break;
          gp += gsz.length;
          if (gid.id === ID_BLOCK) {
            blockStart = gp;
            blockLen = Math.min(gsz.value, elEnd - gp);
          } else if (gid.id === ID_BLOCK_DURATION) {
            blockDurationSec = readUint(buf, gp, gsz.value) * scaleSec;
          }
          gp += gsz.value;
        }
        if (blockStart >= 0 && blockLen > 0) {
          const cue = parseBlockSubtitle(
            buf,
            blockStart,
            blockLen,
            track.trackNumber,
            clusterTimeSec,
            scaleSec,
            blockDurationSec,
            track.codecId,
          );
          if (cue) cues.push(cue);
        }
      }

      p = elEnd;
    }

    pos = p;
  }

  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/**
 * Extracts embedded MKV subtitles:
 * - For files <= 32 MB (or local small files): reads and parses all clusters in one shot.
 * - For large remote MKV movies: uses Matroska Cues to read a ~16 MB cluster window starting near `aroundTimeSec`.
 */
export async function extractMkvSubtitleWindow(
  reader: MkvByteReader,
  probe: MkvSubtitleProbe,
  cuePoints: MkvCuePoint[],
  track: EmbeddedMkvSubtitleTrack,
  aroundTimeSec = 0,
): Promise<{ cues: SubtitleCue[]; fullFile: boolean; windowEndTimeSec: number }> {
  const FULL_SCAN_LIMIT = 32 * 1024 * 1024;
  const WINDOW_BYTES = 16 * 1024 * 1024;

  const startBase = probe.firstClusterOffset ?? probe.segmentDataOffset;
  if (probe.fileSize - startBase <= FULL_SCAN_LIMIT) {
    const buf = await reader.readRange(startBase, probe.fileSize - startBase);
    const cues = extractCuesFromBuffer(buf, track, probe.timestampScaleNs);
    return { cues, fullFile: true, windowEndTimeSec: Infinity };
  }

  // Locate the nearest CuePoint at or before `aroundTimeSec - 2`
  let byteStart = startBase;
  let windowEndTimeSec = aroundTimeSec + 60;
  if (cuePoints.length > 0) {
    let idx = 0;
    const target = Math.max(0, aroundTimeSec - 2);
    for (let i = 0; i < cuePoints.length; i++) {
      if (cuePoints[i].timeSec <= target) {
        idx = i;
      } else {
        break;
      }
    }
    byteStart = cuePoints[idx].clusterFileOffset;
    const endByteTarget = byteStart + WINDOW_BYTES;
    for (let i = idx; i < cuePoints.length; i++) {
      if (cuePoints[i].clusterFileOffset <= endByteTarget) {
        windowEndTimeSec = cuePoints[i].timeSec;
      } else {
        break;
      }
    }
  }

  const length = Math.min(WINDOW_BYTES, probe.fileSize - byteStart);
  const buf = await reader.readRange(byteStart, length);
  const cues = extractCuesFromBuffer(buf, track, probe.timestampScaleNs);
  if (cues.length > 0) {
    windowEndTimeSec = Math.max(windowEndTimeSec, cues[cues.length - 1].end);
  }
  return { cues, fullFile: false, windowEndTimeSec };
}
