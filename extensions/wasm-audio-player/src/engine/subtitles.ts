export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return h * 3600 + m * 60 + s;
    }
  } else if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return m * 60 + s;
    }
  }
  return null;
}

function stripTags(text: string): string {
  // Strip ASS override tags { ... } and basic HTML tags except line breaks
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Parses SRT or WebVTT subtitle text into sorted SubtitleCue[].
 */
export function parseSubtitles(content: string): SubtitleCue[] {
  const normalized = content
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) {
      continue;
    }

    let timeLineIdx = 0;
    if (!lines[0].includes('-->')) {
      if (lines.length < 2 || !lines[1].includes('-->')) continue;
      timeLineIdx = 1;
    }

    const timeLine = lines[timeLineIdx];
    const [startRaw, rest] = timeLine.split('-->');
    if (!startRaw || !rest) continue;

    // WebVTT may include cue settings after the end timestamp (e.g. "00:01:02.000 align:start")
    const endRaw = rest.trim().split(/\s+/)[0];
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);
    if (start === null || end === null || end <= start) continue;

    const textLines = lines.slice(timeLineIdx + 1);
    const text = stripTags(textLines.join('\n'));
    if (!text) continue;

    cues.push({ start, end, text });
  }

  cues.sort((a, b) => a.start - b.start);
  return cues;
}

export function getActiveSubtitles(cues: SubtitleCue[], timeSec: number, offsetSec = 0): string {
  if (cues.length === 0) return '';
  const t = timeSec + offsetSec;
  const active: string[] = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (cue.start > t) break;
    if (cue.end >= t) {
      active.push(cue.text);
    }
  }
  return active.join('\n');
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const ms = Math.round((clamped % 1) * 1000);
  const totalSec = Math.floor(clamped) + (ms === 1000 ? 1 : 0);
  const finalMs = ms === 1000 ? 0 : ms;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(finalMs).padStart(3, '0')}`;
}

/**
 * Serializes SubtitleCue[] back to standard UTF-8 SRT text (e.g. for bundling alongside offline videos).
 */
export function serializeSrt(cues: SubtitleCue[], offsetSec = 0): string {
  return cues
    .map((cue, idx) => {
      const start = formatSrtTimestamp(cue.start - offsetSec);
      const end = formatSrtTimestamp(cue.end - offsetSec);
      return `${idx + 1}\n${start} --> ${end}\n${cue.text}\n`;
    })
    .join('\n');
}
