import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getActiveSubtitles, parseSubtitles, serializeSrt } from '../src/engine/subtitles.ts';
import {
  formatLanguageName,
  groupSubtitlesByLanguage,
  normalizeAddonBaseUrl,
  scoreSubtitleMatch,
} from '../src/engine/opensubtitles.ts';
import { cleanEmbeddedSubtitleText } from '../src/engine/mkv-subtitles.ts';
import { buildResumeKey, isResumablePosition } from '../src/engine/resume.ts';
import { buildNextEpisodeInfo, parseStremioHash } from '../src/shared/stremio-hash.ts';
import { formatChannels, formatCodecLabel, formatTime } from '../src/shared/format.ts';
import { extractHostname, originPatternFromUrl } from '../src/shared/permissions.ts';

describe('subtitles parser & lookup', () => {
  it('parses SRT with BOM, CRLF, HTML tags, and ASS override tags', () => {
    const srt =
      '\uFEFF1\r\n00:00:01,500 --> 00:00:04,250\r\n<i>{\\an8}Hello</i>\r\nWorld!\r\n\r\n2\r\n00:01:02,000 --> 00:01:05,000\r\nSecond cue\r\n';
    const cues = parseSubtitles(srt);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].start, 1.5);
    assert.equal(cues[0].end, 4.25);
    assert.equal(cues[0].text, 'Hello\nWorld!');
    assert.equal(cues[1].start, 62);
    assert.equal(cues[1].text, 'Second cue');
  });

  it('parses WebVTT with headers, NOTE blocks, and cue alignment settings', () => {
    const vtt = [
      'WEBVTT',
      '',
      'NOTE comment block',
      '',
      '00:02.000 --> 00:05.500 align:start position:10%',
      'Line one<br/>Line two',
    ].join('\n');
    const cues = parseSubtitles(vtt);
    assert.equal(cues.length, 1);
    assert.equal(cues[0].start, 2);
    assert.equal(cues[0].end, 5.5);
    assert.equal(cues[0].text, 'Line one\nLine two');
  });

  it('applies timing offset cleanly during active cue lookup', () => {
    const cues = parseSubtitles('1\n00:00:10,000 --> 00:00:12,000\nCue A\n');
    assert.equal(getActiveSubtitles(cues, 9.5, 0), '');
    assert.equal(getActiveSubtitles(cues, 9.5, 1.0), 'Cue A');
    assert.equal(getActiveSubtitles(cues, 10.5, -1.0), '');
  });

  it('round-trips cues through serializeSrt cleanly', () => {
    const cues = parseSubtitles('1\n00:00:01,500 --> 00:00:04,250\nLine 1\nLine 2\n');
    const serialized = serializeSrt(cues, 0.5);
    const reparsed = parseSubtitles(serialized);
    assert.equal(reparsed.length, 1);
    assert.equal(reparsed[0].start, 1.0);
    assert.equal(reparsed[0].end, 3.75);
    assert.equal(reparsed[0].text, 'Line 1\nLine 2');
  });
});

describe('Stremio Web hash parser', () => {
  it('extracts stream URL, filename title, movie type, and IMDb ID', () => {
    const stream = {
      url: 'https://cdn.example.com/movie.mkv',
      title: 'Fallback Title',
      behaviorHints: { filename: 'Dune.2021.1080p.DDP5.1.mkv' },
    };
    const b64 = Buffer.from(JSON.stringify(stream)).toString('base64');
    const hash = `#/player/${encodeURIComponent(b64)}/https%3A%2F%2Faddon/https%3A%2F%2Fmeta/movie/tt1160419/tt1160419`;

    const parsed = parseStremioHash(hash);
    assert.equal(parsed.url, 'https://cdn.example.com/movie.mkv');
    assert.equal(parsed.title, 'Dune.2021.1080p.DDP5.1.mkv');
    assert.equal(parsed.mediaType, 'movie');
    assert.equal(parsed.videoId, 'tt1160419');
  });

  it('extracts series season/episode videoId (last tt... segment)', () => {
    const b64 = Buffer.from(JSON.stringify({ url: 'https://cdn.example.com/s01e01.mkv', name: 'Ep 1' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const hash = `#/player/${b64}/addon/meta/series/tt0944947/tt0944947%3A1%3A1`;

    const parsed = parseStremioHash(hash);
    assert.equal(parsed.mediaType, 'series');
    assert.equal(parsed.videoId, 'tt0944947:1:1');
    assert.equal(parsed.title, 'Ep 1');
  });

  it('handles non-player routes and malformed hashes without throwing', () => {
    assert.deepEqual(parseStremioHash('#/detail/movie/tt1160419'), {});
    assert.deepEqual(parseStremioHash('#/player/%%%not-valid-base64/movie/tt0133093'), {
      url: undefined,
      title: undefined,
      mediaType: 'movie',
      videoId: 'tt0133093',
    });
  });
});

describe('OpenSubtitles language grouping', () => {
  it('maps ISO-639-2 codes and prioritizes English and French first', () => {
    assert.equal(formatLanguageName('eng'), 'English');
    assert.equal(formatLanguageName('fra'), 'French');
    assert.equal(formatLanguageName('xyz'), 'XYZ');

    const grouped = groupSubtitlesByLanguage([
      { id: '1', url: 'https://s/1', lang: 'spa', langName: 'Spanish', label: 'ES 1', source: 'os', matchScore: 0 },
      { id: '2', url: 'https://s/2', lang: 'deu', langName: 'German', label: 'DE 1', source: 'os', matchScore: 0 },
      { id: '3', url: 'https://s/3', lang: 'fra', langName: 'French', label: 'FR 1', source: 'os', matchScore: 0 },
      { id: '4', url: 'https://s/4', lang: 'eng', langName: 'English', label: 'EN 1', source: 'os', matchScore: 2 },
      { id: '5', url: 'https://s/5', lang: 'eng', langName: 'English', label: 'EN Best', source: 'os', matchScore: 10 },
    ]);

    assert.deepEqual(
      grouped.map((g) => g.langName),
      ['English', 'French', 'German', 'Spanish'],
    );
    assert.equal(grouped[0].tracks.length, 2);
    assert.equal(grouped[0].tracks[0].label, 'EN Best');
    assert.equal(grouped[0].tracks[0].bestMatch, true);
  });

  it('scores release-name matches accurately and normalizes custom addon URLs', () => {
    const title = 'Dune.Part.Two.2024.1080p.AMZN.WEB-DL.DDP5.1-NTb.mkv';
    const good = scoreSubtitleMatch('Dune.Part.Two.2024.1080p.AMZN.WEB-DL-NTb.srt', title);
    const poor = scoreSubtitleMatch('Dune.Part.Two.CAM.720p.srt', title);
    assert.ok(good > poor + 8, `Expected strong match score (${good}) > poor (${poor})`);

    assert.equal(
      normalizeAddonBaseUrl('https://subdl.example.com/addon/manifest.json'),
      'https://subdl.example.com/addon',
    );
    assert.equal(normalizeAddonBaseUrl('https://subdl.example.com/addon///'), 'https://subdl.example.com/addon');
    assert.equal(normalizeAddonBaseUrl('javascript:alert(1)'), null);
  });
});

describe('next episode, resume keys, and embedded ASS cleanup', () => {
  it('builds Next Episode Stremio links for series only', () => {
    const next = buildNextEpisodeInfo('series', 'tt0944947:1:2');
    assert.ok(next);
    assert.equal(next.label, 'Next: S01E03');
    assert.equal(
      next.stremioUrl,
      'https://web.stremio.com/#/detail/series/tt0944947/tt0944947%3A1%3A3',
    );
    assert.equal(buildNextEpisodeInfo('movie', 'tt0133093'), null);
  });

  it('builds stable resume keys and enforces resume bounds', () => {
    assert.equal(buildResumeKey({ videoId: 'TT0944947:1:1', url: 'https://cdn/a.mkv' }), 'id:tt0944947:1:1');
    assert.equal(buildResumeKey({ url: 'https://cdn.example.com/path/Movie.mkv?token=123' }), 'url:Movie.mkv');
    assert.equal(isResumablePosition(5, 3600), false);
    assert.equal(isResumablePosition(120, 3600), true);
    assert.equal(isResumablePosition(3500, 3600), false);
  });

  it('strips Matroska ASS 8-comma CSV prefix and override tags', () => {
    const assBlock = '12,0,Default,,0,0,0,,{\\an8}First line\\NSecond line';
    assert.equal(cleanEmbeddedSubtitleText(assBlock, 'S_TEXT/ASS'), 'First line\nSecond line');
    assert.equal(cleanEmbeddedSubtitleText('<i>Plain SRT</i>', 'S_TEXT/UTF8'), 'Plain SRT');
  });
});

describe('display formatters', () => {
  it('formats timestamps, channel layouts, and codec labels', () => {
    assert.equal(formatTime(0), '0:00');
    assert.equal(formatTime(65.9), '1:05');
    assert.equal(formatTime(3661), '1:01:01');
    assert.equal(formatTime(-5), '0:00');

    assert.equal(formatChannels(1), 'Mono');
    assert.equal(formatChannels(2), '2.0');
    assert.equal(formatChannels(6), '5.1');
    assert.equal(formatChannels(8), '7.1');

    assert.equal(formatCodecLabel('eac3'), 'E-AC-3');
    assert.equal(formatCodecLabel('avc'), 'H.264');
    assert.equal(formatCodecLabel(null), 'Unknown');
  });

  it('derives Chrome match-pattern origins for optional_host_permissions', () => {
    assert.equal(originPatternFromUrl('https://cdn42.example.com:8443/a/b.mkv?x=1'), 'https://cdn42.example.com/*');
    assert.equal(originPatternFromUrl('http://127.0.0.1:8080/movie.mkv'), 'http://127.0.0.1/*');
    assert.equal(originPatternFromUrl('file:///C:/movie.mkv'), null);
    assert.equal(originPatternFromUrl('not-a-url'), null);
    assert.equal(extractHostname('https://sub.cdn.example.com/movie.mkv'), 'sub.cdn.example.com');
  });
});
