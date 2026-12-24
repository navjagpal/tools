import {
  AutoplayBlockedError,
  WasmMediaPlayer,
  formatCodecLabel,
  type AudioTrackInfo,
  type LoadedMediaInfo,
  type PlayerState,
} from './engine/wasm-player';
import { getActiveSubtitles, parseSubtitles, serializeSrt, type SubtitleCue } from './engine/subtitles';
import {
  deleteOfflineItem,
  exportOfflineItemToDisk,
  formatBytes,
  getOfflineItem,
  getOfflineSubtitleText,
  getOfflineVideoFile,
  getStorageSummary,
  listOfflineItems,
  saveForOffline,
  type OfflineItem,
  type OfflineSaveMode,
} from './engine/offline-store';
import {
  fetchOpenSubtitles,
  groupSubtitlesByLanguage,
  type RemoteSubtitleTrack,
} from './engine/opensubtitles';
import {
  createBlobByteReader,
  createUrlByteReader,
  extractMkvSubtitleWindow,
  loadMkvCues,
  probeMkvSubtitles,
  type EmbeddedMkvSubtitleTrack,
  type MkvByteReader,
  type MkvCuePoint,
  type MkvSubtitleProbe,
} from './engine/mkv-subtitles';
import {
  buildResumeKey,
  clearWatchProgress,
  getWatchProgress,
  saveWatchProgress,
} from './engine/resume';
import { formatChannels, formatTime } from './shared/format';
import { buildNextEpisodeInfo } from './shared/stremio-hash';
import {
  extractHostname,
  hasAllHostsPermission,
  hasOriginPermission,
  requestAllHostsPermission,
  requestOriginPermission,
} from './shared/permissions';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SUBTITLE_STYLE,
  type ExtensionSettings,
  type SubtitleStyleSettings,
} from './shared/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const stageEl = byId<HTMLDivElement>('stage');
const canvasEl = byId<HTMLCanvasElement>('video-canvas');
const subtitleEl = byId<HTMLDivElement>('subtitle-overlay');
const resumeToastEl = byId<HTMLDivElement>('resume-toast');
const resumeToastTextEl = byId<HTMLSpanElement>('resume-toast-text');
const resumeRestartBtn = byId<HTMLButtonElement>('resume-restart-btn');
const resumeDismissBtn = byId<HTMLButtonElement>('resume-dismiss-btn');

const statsOverlayEl = byId<HTMLElement>('stats-overlay');
const statsBodyEl = byId<HTMLPreElement>('stats-body');
const statsBtn = byId<HTMLButtonElement>('stats-btn');
const statsCopyBtn = byId<HTMLButtonElement>('stats-copy-btn');
const statsCloseBtn = byId<HTMLButtonElement>('stats-close-btn');

const spinnerEl = byId<HTMLDivElement>('spinner');
const spinnerTextEl = byId<HTMLDivElement>('spinner-text');
const centerPlayEl = byId<HTMLButtonElement>('center-play');
const centerPlayLabelEl = byId<HTMLSpanElement>('center-play-label');
const errorBoxEl = byId<HTMLDivElement>('error-box');
const errorMsgEl = byId<HTMLDivElement>('error-message');
const errorRetryStreamBtn = byId<HTMLButtonElement>('error-retry-stream');
const errorRetryBtn = byId<HTMLButtonElement>('error-retry');

const permissionBoxEl = byId<HTMLDivElement>('permission-box');
const permissionMsgEl = byId<HTMLDivElement>('permission-message');
const permGrantHostBtn = byId<HTMLButtonElement>('perm-grant-host-btn');
const permGrantAllBtn = byId<HTMLButtonElement>('perm-grant-all-btn');

const launcherEl = byId<HTMLDivElement>('launcher');
const urlFormEl = byId<HTMLFormElement>('url-form');
const urlInputEl = byId<HTMLInputElement>('url-input');
const dropZoneEl = byId<HTMLDivElement>('drop-zone');
const fileInputEl = byId<HTMLInputElement>('file-input');

const mediaTitleEl = byId<HTMLSpanElement>('media-title');
const codecPillEl = byId<HTMLSpanElement>('codec-pill');
const nextEpBtn = byId<HTMLAnchorElement>('next-ep-btn');
const saveOfflineBtn = byId<HTMLButtonElement>('save-offline-btn');
const offlineLibBtn = byId<HTMLButtonElement>('offline-lib-btn');
const launcherOfflineBtn = byId<HTMLButtonElement>('launcher-offline-btn');
const openNewBtn = byId<HTMLButtonElement>('open-new-btn');

const saveModalEl = byId<HTMLDivElement>('save-modal');
const saveModalCloseBtn = byId<HTMLButtonElement>('save-modal-close');
const saveModalTitleEl = byId<HTMLDivElement>('save-modal-title');
const saveOptionsGroupEl = byId<HTMLDivElement>('save-options-group');
const saveIncludeSubsEl = byId<HTMLInputElement>('save-include-subs');
const saveIncludeSubsLabelEl = byId<HTMLSpanElement>('save-include-subs-label');
const saveProgressWrapEl = byId<HTMLDivElement>('save-progress-wrap');
const saveProgressBarEl = byId<HTMLDivElement>('save-progress-bar');
const saveProgressTextEl = byId<HTMLDivElement>('save-progress-text');
const saveErrorTextEl = byId<HTMLDivElement>('save-error-text');
const saveStartBtn = byId<HTMLButtonElement>('save-start-btn');
const saveCancelBtn = byId<HTMLButtonElement>('save-cancel-btn');
const saveOpenLibBtn = byId<HTMLButtonElement>('save-open-lib-btn');

const libraryModalEl = byId<HTMLDivElement>('library-modal');
const libraryModalCloseBtn = byId<HTMLButtonElement>('library-modal-close');
const libraryStorageBarEl = byId<HTMLDivElement>('library-storage-bar');
const libraryListEl = byId<HTMLDivElement>('library-list');

const seekBarEl = byId<HTMLInputElement>('seek-bar');
const timeCurrentEl = byId<HTMLSpanElement>('time-current');
const timeDurationEl = byId<HTMLSpanElement>('time-duration');
const playBtn = byId<HTMLButtonElement>('play-btn');
const back10Btn = byId<HTMLButtonElement>('back-10-btn');
const fwd10Btn = byId<HTMLButtonElement>('fwd-10-btn');
const muteBtn = byId<HTMLButtonElement>('mute-btn');
const volumeBarEl = byId<HTMLInputElement>('volume-bar');
const volumePctEl = byId<HTMLSpanElement>('volume-pct');
const nightBtn = byId<HTMLButtonElement>('night-btn');
const audioSelectEl = byId<HTMLSelectElement>('audio-track-select');

const subBtn = byId<HTMLButtonElement>('sub-btn');
const subBtnLabelEl = byId<HTMLSpanElement>('sub-btn-label');
const subMenuEl = byId<HTMLDivElement>('sub-menu');
const subMenuStatusEl = byId<HTMLSpanElement>('sub-menu-status');
const subLangSelectEl = byId<HTMLSelectElement>('sub-lang-select');
const subTrackListEl = byId<HTMLDivElement>('sub-track-list');
const subOffsetMinusBtn = byId<HTMLButtonElement>('sub-offset-minus');
const subOffsetPlusBtn = byId<HTMLButtonElement>('sub-offset-plus');
const subOffsetValEl = byId<HTMLSpanElement>('sub-offset-val');
const subUploadBtn = byId<HTMLButtonElement>('sub-upload-btn');
const subFileInputEl = byId<HTMLInputElement>('sub-file-input');

const speedSelectEl = byId<HTMLSelectElement>('speed-select');
const pipBtn = byId<HTMLButtonElement>('pip-btn');
const fullscreenBtn = byId<HTMLButtonElement>('fullscreen-btn');
const fsIconEnterEl = document.getElementById('fs-icon-enter');
const fsIconExitEl = document.getElementById('fs-icon-exit');

// Persistent settings
let settings: ExtensionSettings = {
  ...DEFAULT_SETTINGS,
  subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
};

// Active source & resume tracking
let activeUrl: string | null = null;
let activeFile: File | null = null;
let activeOfflineId: string | null = null;
let activeMediaType: 'movie' | 'series' | undefined;
let activeVideoId: string | undefined;
let activeTitle = 'WASM Audio Player';
let activeResumeKey: string | null = null;
let lastProgressSavedAt = 0;
let resumeToastTimer: number | null = null;
let activeSaveAbort: AbortController | null = null;
let pendingPermissionRequest: {
  url: string;
  title?: string;
  startTime: number;
  autoPlay: boolean;
  videoId?: string;
} | null = null;

// Subtitle state
let subtitleCues: SubtitleCue[] = [];
let subtitlesEnabled = false;
let subtitleOffsetSec = 0;
let activeSubtitleId: string | null = null;
let activeSubtitleLabel = 'Off';
let groupedRemoteSubs: Array<{ langName: string; tracks: RemoteSubtitleTrack[] }> = [];
let selectedSubLang = '';

// Embedded MKV subtitle state
let mkvByteReader: MkvByteReader | null = null;
let mkvProbe: MkvSubtitleProbe | null = null;
let mkvCuePoints: MkvCuePoint[] = [];
let embeddedMkvTracks: EmbeddedMkvSubtitleTrack[] = [];
let activeEmbeddedTrack: EmbeddedMkvSubtitleTrack | null = null;
let embeddedFullScanned = false;
let embeddedWindowEndSec = 0;
let embeddedWindowLoading = false;

// UI & system APIs state
let isSeekingBar = false;
let idleTimer: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
let statsInterval: number | null = null;
let pipVideoEl: HTMLVideoElement | null = null;

function saveSyncSetting(patch: Partial<ExtensionSettings>): void {
  settings = { ...settings, ...patch };
  if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
    void chrome.storage.sync.set(patch);
  }
}

async function loadSyncSettings(): Promise<ExtensionSettings> {
  if (typeof chrome === 'undefined' || !chrome.storage?.sync) return settings;
  const items = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
  settings = {
    ...DEFAULT_SETTINGS,
    ...(items as Partial<ExtensionSettings>),
    subtitleStyle: {
      ...DEFAULT_SUBTITLE_STYLE,
      ...((items.subtitleStyle as Partial<SubtitleStyleSettings>) || {}),
    },
    customSubtitleAddons: Array.isArray(items.customSubtitleAddons)
      ? (items.customSubtitleAddons as string[])
      : [],
  };
  return settings;
}

function applySubtitleStyle(style: SubtitleStyleSettings): void {
  subtitleEl.classList.remove(
    'size-sm',
    'size-md',
    'size-lg',
    'pos-low',
    'pos-mid',
    'pos-high',
    'bg-dark',
    'bg-light',
    'bg-none',
    'color-white',
    'color-yellow',
  );
  subtitleEl.classList.add(
    `size-${style.size}`,
    `pos-${style.position}`,
    `bg-${style.background}`,
    `color-${style.color}`,
  );

  document.querySelectorAll<HTMLButtonElement>('.sub-size-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.subSize === style.size);
  });
  document.querySelectorAll<HTMLButtonElement>('.sub-pos-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.subPos === style.position);
  });
  document.querySelectorAll<HTMLButtonElement>('.sub-bg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.subBg === style.background);
  });
  document.querySelectorAll<HTMLButtonElement>('.sub-color-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.subColor === style.color);
  });
}

function updateVolumeUi(v: number, muted: boolean): void {
  volumeBarEl.value = String(v);
  const pct = muted ? 0 : Math.round(v * 100);
  volumePctEl.textContent = `${pct}%`;
  volumePctEl.classList.toggle('boosted', !muted && v > 1.01);
  muteBtn.textContent = muted || v === 0 ? 'Muted' : 'Vol';
}

function updateNightModeUi(enabled: boolean): void {
  nightBtn.classList.toggle('active', enabled);
  nightBtn.textContent = enabled ? 'Night ON' : 'Night';
}

// ============================================================
// Screen Wake Lock (prevents Chromebook sleep during <canvas> playback)
// ============================================================
async function requestWakeLock(): Promise<void> {
  if (!('wakeLock' in navigator) || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => {
      wakeLock = null;
    });
  } catch {
    // Non-fatal (e.g., tab not visible or battery saver restriction)
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!wakeLock) return;
  try {
    await wakeLock.release();
  } catch {
    // Ignore
  }
  wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && player.getState() === 'playing') {
    void requestWakeLock();
  }
});

// ============================================================
// Media Session API (hardware Play/Pause/Seek keys + ChromeOS widget)
// ============================================================
function updateMediaSessionMetadata(title: string): void {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: 'WASM Audio Player',
    });
  } catch {
    // Ignore
  }
}

function updateMediaSessionState(state: PlayerState): void {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.playbackState =
    state === 'playing' ? 'playing' : state === 'paused' ? 'paused' : 'none';
}

function updateMediaSessionPosition(position: number, duration: number): void {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') {
    return;
  }
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: player.getPlaybackRate(),
      position: Math.max(0, Math.min(position, duration)),
    });
  } catch {
    // Ignore invalid range during rapid seek
  }
}

function registerMediaSessionHandlers(): void {
  if (!('mediaSession' in navigator)) return;
  const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Action unsupported in this browser version
    }
  };
  safeSet('play', () => void player.play());
  safeSet('pause', () => player.pause());
  safeSet('seekbackward', (details) => {
    void player.seek(player.getCurrentTime() - (details.seekOffset ?? 10));
  });
  safeSet('seekforward', (details) => {
    void player.seek(player.getCurrentTime() + (details.seekOffset ?? 10));
  });
  safeSet('seekto', (details) => {
    if (typeof details.seekTime === 'number') {
      void player.seek(details.seekTime);
    }
  });
  safeSet('stop', () => player.pause());
}

// ============================================================
// Picture-in-Picture via canvas.captureStream()
// ============================================================
async function togglePictureInPicture(): Promise<void> {
  if (!document.pictureInPictureEnabled) return;

  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
    return;
  }

  if (typeof canvasEl.captureStream !== 'function') return;

  if (!pipVideoEl) {
    pipVideoEl = document.createElement('video');
    pipVideoEl.muted = true;
    pipVideoEl.playsInline = true;
    pipVideoEl.style.position = 'fixed';
    pipVideoEl.style.width = '1px';
    pipVideoEl.style.height = '1px';
    pipVideoEl.style.opacity = '0';
    pipVideoEl.style.pointerEvents = 'none';
    document.body.appendChild(pipVideoEl);

    pipVideoEl.addEventListener('enterpictureinpicture', () => {
      pipBtn.classList.add('active');
    });
    pipVideoEl.addEventListener('leavepictureinpicture', () => {
      pipBtn.classList.remove('active');
    });
  }

  if (!pipVideoEl.srcObject) {
    pipVideoEl.srcObject = canvasEl.captureStream(30);
  }
  await pipVideoEl.play();
  await pipVideoEl.requestPictureInPicture();
}

// ============================================================
// Resume Toast
// ============================================================
function showResumeToast(resumedSec: number): void {
  resumeToastTextEl.textContent = `Resumed from ${formatTime(resumedSec)}`;
  resumeToastEl.classList.remove('hidden');
  if (resumeToastTimer !== null) window.clearTimeout(resumeToastTimer);
  resumeToastTimer = window.setTimeout(() => {
    resumeToastEl.classList.add('hidden');
  }, 8000);
}

function hideResumeToast(): void {
  resumeToastEl.classList.add('hidden');
  if (resumeToastTimer !== null) {
    window.clearTimeout(resumeToastTimer);
    resumeToastTimer = null;
  }
}

// ============================================================
// Stats for Nerds & Sanitized Diagnostics
// ============================================================
function buildDiagnosticsObject(): Record<string, unknown> {
  const info = player.getMediaInfo();
  const tel = player.getTelemetry();
  const activeAudio = info && info.activeAudioIndex >= 0 ? info.audioTracks[info.activeAudioIndex] : null;
  return {
    state: player.getState(),
    container: info?.format ?? null,
    video: info?.video
      ? {
          codec: formatCodecLabel(info.video.codec),
          resolution: `${info.video.width}x${info.video.height}`,
          decoder: 'WebCodecs (HW preferred)',
        }
      : null,
    audio: activeAudio
      ? {
          codec: formatCodecLabel(activeAudio.codec),
          channels: formatChannels(activeAudio.channels),
          sampleRate: activeAudio.sampleRate,
          decoder: activeAudio.isWasm ? 'WASM Worker' : 'WebCodecs Native',
        }
      : null,
    playback: {
      currentTime: Number(player.getCurrentTime().toFixed(2)),
      duration: Number(player.getDuration().toFixed(2)),
      rate: player.getPlaybackRate(),
      volumePct: Math.round(player.getVolume() * 100),
      nightMode: player.isNightMode(),
      wakeLockActive: Boolean(wakeLock),
    },
    telemetry: {
      videoFramesRendered: tel.videoFramesRendered,
      videoFramesDropped: tel.videoFramesDropped,
      audioBuffersDecoded: tel.audioBuffersDecoded,
      audioCurrentRms: Number(tel.audioCurrentRms.toFixed(4)),
      audioPeakRms: Number(tel.audioPeakRms.toFixed(4)),
      dataReadMB: Number((tel.bytesRead / (1024 * 1024)).toFixed(2)),
      rangeReadOps: tel.readOps,
    },
    subtitles: {
      enabled: subtitlesEnabled,
      active: activeSubtitleLabel,
      offsetSec: subtitleOffsetSec,
      embeddedMkvTracks: embeddedMkvTracks.length,
      remoteTracks: groupedRemoteSubs.reduce((acc, g) => acc + g.tracks.length, 0),
    },
    userAgent: navigator.userAgent,
  };
}

function renderStatsOverlay(): void {
  const d = buildDiagnosticsObject();
  const info = player.getMediaInfo();
  const tel = player.getTelemetry();
  const activeAudio = info && info.activeAudioIndex >= 0 ? info.audioTracks[info.activeAudioIndex] : null;
  const mb = (tel.bytesRead / (1024 * 1024)).toFixed(2);
  const lines = [
    `State:      ${player.getState()} (${formatTime(player.getCurrentTime())} / ${formatTime(player.getDuration())})`,
    `Container:  ${info?.format ?? '—'}`,
    `Video:      ${info?.video ? `${formatCodecLabel(info.video.codec)} ${info.video.width}x${info.video.height} (WebCodecs)` : '—'}`,
    `Audio:      ${activeAudio ? `${formatCodecLabel(activeAudio.codec)} ${formatChannels(activeAudio.channels)} @ ${activeAudio.sampleRate}Hz (${activeAudio.isWasm ? 'WASM' : 'Native'})` : '—'}`,
    `Frames:     ${tel.videoFramesRendered} rendered / ${tel.videoFramesDropped} dropped`,
    `Audio RMS:  ${tel.audioCurrentRms.toFixed(3)} (peak ${tel.audioPeakRms.toFixed(3)}, ${tel.audioBuffersDecoded} bufs)`,
    `Range I/O:  ${mb} MB (${tel.readOps} reads)`,
    `Boost:      ${Math.round(player.getVolume() * 100)}% | Night: ${player.isNightMode() ? 'ON' : 'OFF'} | WakeLock: ${wakeLock ? 'ON' : 'OFF'}`,
    `Subtitles:  ${subtitlesEnabled ? `${activeSubtitleLabel} (${subtitleOffsetSec >= 0 ? '+' : ''}${subtitleOffsetSec.toFixed(1)}s)` : 'Off'}`,
  ];
  void d;
  statsBodyEl.textContent = lines.join('\n');
}

function toggleStatsOverlay(force?: boolean): void {
  const show = force !== undefined ? force : statsOverlayEl.classList.contains('hidden');
  statsOverlayEl.classList.toggle('hidden', !show);
  statsBtn.classList.toggle('active', show);
  if (show) {
    renderStatsOverlay();
    if (statsInterval === null) {
      statsInterval = window.setInterval(renderStatsOverlay, 500);
    }
  } else if (statsInterval !== null) {
    window.clearInterval(statsInterval);
    statsInterval = null;
  }
}

// ============================================================
// Codec Pill & Audio Tracks UI
// ============================================================
function updateCodecPill(info: LoadedMediaInfo | null): void {
  if (!info) {
    codecPillEl.classList.add('hidden');
    return;
  }

  const parts: string[] = [];
  if (info.video) {
    parts.push(`${formatCodecLabel(info.video.codec)} ${info.video.height}p`);
  }
  const activeAudio = info.audioTracks[info.activeAudioIndex];
  if (activeAudio) {
    const wasmTag = activeAudio.isWasm ? ' (WASM)' : '';
    parts.push(`${formatCodecLabel(activeAudio.codec)} ${formatChannels(activeAudio.channels)}${wasmTag}`);
    codecPillEl.classList.toggle('wasm-active', activeAudio.isWasm);
  } else {
    parts.push('No Audio');
    codecPillEl.classList.remove('wasm-active');
  }
  parts.push(info.format);

  codecPillEl.textContent = parts.join(' • ');
  codecPillEl.classList.remove('hidden');
}

function populateAudioTracks(tracks: AudioTrackInfo[], activeIndex: number): void {
  audioSelectEl.innerHTML = '';
  if (tracks.length === 0) {
    audioSelectEl.classList.add('hidden');
    return;
  }

  tracks.forEach((track, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    const labelParts: string[] = [];
    if (track.language && track.language !== 'und') labelParts.push(track.language.toUpperCase());
    if (track.name) labelParts.push(track.name);
    labelParts.push(`${formatCodecLabel(track.codec)} ${formatChannels(track.channels)}`);
    if (track.isWasm) labelParts.push('[WASM]');
    if (!track.canDecode) labelParts.push('(unsupported)');
    opt.textContent = labelParts.join(' · ');
    opt.disabled = !track.canDecode;
    if (idx === activeIndex) opt.selected = true;
    audioSelectEl.appendChild(opt);
  });

  audioSelectEl.classList.remove('hidden');
}

function showError(message: string): void {
  permissionBoxEl.classList.add('hidden');
  errorMsgEl.textContent = message;
  errorBoxEl.classList.remove('hidden');
  errorRetryStreamBtn.classList.toggle('hidden', !activeUrl && !activeFile);
  centerPlayEl.classList.add('hidden');
  spinnerEl.classList.add('hidden');
}

function clearError(): void {
  errorBoxEl.classList.add('hidden');
}

function showPermissionGate(
  req: { url: string; title?: string; startTime: number; autoPlay: boolean; videoId?: string },
  redirectFallback = false,
): void {
  pendingPermissionRequest = req;
  clearError();
  hideLauncher();
  centerPlayEl.classList.add('hidden');
  spinnerEl.classList.add('hidden');

  const host = extractHostname(req.url);
  if (redirectFallback) {
    permissionMsgEl.textContent =
      `This stream on ${host} redirected to another media CDN host without CORS headers. Grant "Allow All Stream Hosts" once so Chrome can follow cross-domain media redirects seamlessly.`;
    permGrantHostBtn.classList.add('hidden');
  } else {
    permissionMsgEl.textContent =
      `Chrome needs host permission to read HTTP Range chunks from ${host} for local WebAssembly audio decoding.`;
    permGrantHostBtn.textContent = `Allow This Host (${host})`;
    permGrantHostBtn.classList.remove('hidden');
  }
  permissionBoxEl.classList.remove('hidden');
}

function clearPermissionGate(): void {
  permissionBoxEl.classList.add('hidden');
  pendingPermissionRequest = null;
}

function showLauncher(): void {
  player.pause();
  clearError();
  clearPermissionGate();
  hideResumeToast();
  centerPlayEl.classList.add('hidden');
  launcherEl.classList.remove('hidden');
}

function hideLauncher(): void {
  launcherEl.classList.add('hidden');
}

function resetIdleTimer(): void {
  stageEl.classList.remove('controls-hidden');
  if (idleTimer !== null) {
    window.clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (player.getState() === 'playing' && subMenuEl.classList.contains('hidden') && saveModalEl.classList.contains('hidden') && libraryModalEl.classList.contains('hidden')) {
    idleTimer = window.setTimeout(() => {
      if (player.getState() === 'playing' && subMenuEl.classList.contains('hidden') && saveModalEl.classList.contains('hidden') && libraryModalEl.classList.contains('hidden')) {
        stageEl.classList.add('controls-hidden');
      }
    }, 3000);
  }
}

function updatePlayUi(state: PlayerState): void {
  updateMediaSessionState(state);
  if (state === 'playing') {
    playBtn.innerHTML = '&#10074;&#10074;';
    centerPlayEl.classList.add('hidden');
    void requestWakeLock();
    resetIdleTimer();
  } else {
    playBtn.innerHTML = '&#9658;';
    stageEl.classList.remove('controls-hidden');
    if (!activeSaveAbort) {
      void releaseWakeLock();
    }
    if (state === 'paused' || state === 'ended') {
      if (activeResumeKey) {
        void saveWatchProgress(activeResumeKey, player.getCurrentTime(), player.getDuration(), activeTitle);
      }
    }
    if (state === 'ready' || state === 'paused' || state === 'ended') {
      centerPlayLabelEl.textContent = state === 'ended' ? 'Replay' : 'Click to Play';
      centerPlayEl.classList.remove('hidden');
    }
  }
}

// ============================================================
// Subtitle Engine Integration (Embedded MKV + OpenSubtitles + Local)
// ============================================================
function updateSubButtonBadge(): void {
  const total =
    embeddedMkvTracks.length + groupedRemoteSubs.reduce((acc, g) => acc + g.tracks.length, 0);
  subBtnLabelEl.textContent = total > 0 ? `CC (${total})` : 'CC';
}

function refreshSubtitleDisplay(): void {
  if (subtitlesEnabled && subtitleCues.length > 0) {
    subtitleEl.textContent = getActiveSubtitles(subtitleCues, player.getCurrentTime(), subtitleOffsetSec);
  } else {
    subtitleEl.textContent = '';
  }
  subBtn.classList.toggle('active', subtitlesEnabled && subtitleCues.length > 0);
}

function updateOffsetLabel(): void {
  const sign = subtitleOffsetSec > 0 ? '+' : '';
  subOffsetValEl.textContent = `${sign}${subtitleOffsetSec.toFixed(1)}s`;
  refreshSubtitleDisplay();
}

function mergeCues(existing: SubtitleCue[], incoming: SubtitleCue[]): SubtitleCue[] {
  const map = new Map<string, SubtitleCue>();
  for (const c of existing) map.set(`${c.start.toFixed(2)}|${c.text}`, c);
  for (const c of incoming) map.set(`${c.start.toFixed(2)}|${c.text}`, c);
  return Array.from(map.values()).sort((a, b) => a.start - b.start);
}

async function ensureEmbeddedWindowAround(timeSec: number): Promise<void> {
  if (!activeEmbeddedTrack || !mkvByteReader || !mkvProbe) return;
  if (embeddedFullScanned || embeddedWindowLoading) return;
  if (timeSec < embeddedWindowEndSec - 15 && subtitleCues.length > 0) return;

  embeddedWindowLoading = true;
  try {
    const res = await extractMkvSubtitleWindow(
      mkvByteReader,
      mkvProbe,
      mkvCuePoints,
      activeEmbeddedTrack,
      timeSec,
    );
    embeddedFullScanned = res.fullFile;
    embeddedWindowEndSec = Math.max(embeddedWindowEndSec, res.windowEndTimeSec);
    subtitleCues = mergeCues(subtitleCues, res.cues);
    refreshSubtitleDisplay();
  } catch {
    // Non-fatal background window prefetch error
  } finally {
    embeddedWindowLoading = false;
  }
}

async function selectEmbeddedMkvTrack(track: EmbeddedMkvSubtitleTrack): Promise<void> {
  if (!mkvByteReader || !mkvProbe) return;
  subMenuStatusEl.textContent = 'Extracting MKV subs…';
  try {
    if (mkvCuePoints.length === 0 && mkvProbe.cuesOffset !== null) {
      mkvCuePoints = await loadMkvCues(mkvByteReader, mkvProbe);
    }
    const res = await extractMkvSubtitleWindow(
      mkvByteReader,
      mkvProbe,
      mkvCuePoints,
      track,
      player.getCurrentTime(),
    );
    activeEmbeddedTrack = track;
    embeddedFullScanned = res.fullFile;
    embeddedWindowEndSec = res.windowEndTimeSec;
    subtitleCues = res.cues;
    subtitlesEnabled = true;
    activeSubtitleId = `mkv:${track.trackNumber}`;
    activeSubtitleLabel = track.label;
    subMenuStatusEl.textContent = `${track.langName} (${res.cues.length} lines${res.fullFile ? '' : ', streaming'})`;
    refreshSubtitleDisplay();
    renderSubtitleTrackList();
  } catch (err) {
    subMenuStatusEl.textContent = `MKV sub error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function selectRemoteSubtitle(track: RemoteSubtitleTrack): Promise<void> {
  subMenuStatusEl.textContent = 'Loading…';
  try {
    const res = await fetch(track.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const parsed = parseSubtitles(text);
    if (parsed.length === 0) {
      throw new Error('No subtitle cues found in file');
    }
    activeEmbeddedTrack = null;
    subtitleCues = parsed;
    subtitlesEnabled = true;
    activeSubtitleId = track.id;
    activeSubtitleLabel = `${track.langName}: ${track.label}`;
    subMenuStatusEl.textContent = `${track.langName} (${parsed.length} lines)`;
    refreshSubtitleDisplay();
    renderSubtitleTrackList();
  } catch (err) {
    subMenuStatusEl.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function renderSubtitleTrackList(): void {
  subTrackListEl.innerHTML = '';

  const offBtn = document.createElement('button');
  offBtn.type = 'button';
  offBtn.className = `sub-track-item${!subtitlesEnabled ? ' active' : ''}`;
  offBtn.textContent = 'Off';
  offBtn.addEventListener('click', () => {
    subtitlesEnabled = false;
    activeSubtitleId = null;
    activeEmbeddedTrack = null;
    activeSubtitleLabel = 'Off';
    refreshSubtitleDisplay();
    renderSubtitleTrackList();
  });
  subTrackListEl.appendChild(offBtn);

  // Embedded MKV tracks section (synced directly to container!)
  if (embeddedMkvTracks.length > 0) {
    const hdr = document.createElement('div');
    hdr.className = 'sub-section-label';
    hdr.textContent = 'Embedded in MKV';
    subTrackListEl.appendChild(hdr);

    for (const track of embeddedMkvTracks) {
      const id = `mkv:${track.trackNumber}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sub-track-item${subtitlesEnabled && activeSubtitleId === id ? ' active' : ''}`;
      btn.title = track.label;

      const badge = document.createElement('span');
      badge.className = 'sub-badge sub-badge-mkv';
      badge.textContent = 'MKV';
      btn.appendChild(badge);
      btn.appendChild(document.createTextNode(track.label));

      btn.addEventListener('click', () => void selectEmbeddedMkvTrack(track));
      subTrackListEl.appendChild(btn);
    }
  }

  // Remote OpenSubtitles / Custom Addon tracks
  const group = groupedRemoteSubs.find((g) => g.langName === selectedSubLang);
  if (group) {
    const hdr = document.createElement('div');
    hdr.className = 'sub-section-label';
    hdr.textContent = `Online Subtitles — ${group.langName}`;
    subTrackListEl.appendChild(hdr);

    for (const track of group.tracks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sub-track-item${subtitlesEnabled && activeSubtitleId === track.id ? ' active' : ''}`;
      btn.title = `${track.label} (${track.source})`;

      if (track.bestMatch) {
        const badge = document.createElement('span');
        badge.className = 'sub-badge sub-badge-best';
        badge.textContent = 'Best match';
        btn.appendChild(badge);
      }
      btn.appendChild(document.createTextNode(track.label));

      btn.addEventListener('click', () => void selectRemoteSubtitle(track));
      subTrackListEl.appendChild(btn);
    }
  } else if (embeddedMkvTracks.length === 0 && groupedRemoteSubs.length === 0 && !subMenuStatusEl.textContent) {
    const empty = document.createElement('div');
    empty.className = 'sub-track-item';
    empty.style.color = '#9ca3af';
    empty.style.cursor = 'default';
    empty.textContent = 'Open from Stremio Web for OpenSubtitles, or load a .srt/.vtt file below.';
    subTrackListEl.appendChild(empty);
  }
}

async function probeEmbeddedTracks(reader: MkvByteReader): Promise<void> {
  mkvByteReader = reader;
  mkvProbe = null;
  mkvCuePoints = [];
  embeddedMkvTracks = [];
  activeEmbeddedTrack = null;
  embeddedFullScanned = false;
  embeddedWindowEndSec = 0;

  try {
    const probe = await probeMkvSubtitles(reader);
    if (!probe || probe.tracks.length === 0) return;
    mkvProbe = probe;
    embeddedMkvTracks = probe.tracks;
    updateSubButtonBadge();
    renderSubtitleTrackList();

    // Auto-select matching embedded track if user has a preferred subtitle language and nothing active yet
    if (!subtitlesEnabled && settings.preferredSubtitleLang && settings.preferredSubtitleLang !== 'Off') {
      const match = embeddedMkvTracks.find(
        (t) => t.langName.toLowerCase() === settings.preferredSubtitleLang.toLowerCase(),
      );
      if (match) {
        await selectEmbeddedMkvTrack(match);
      }
    }
  } catch {
    // Non-MKV or probe failure is non-fatal
  }
}

async function loadOpenSubtitlesCatalog(
  mediaType: 'movie' | 'series',
  videoId: string,
  overrideAddonUrl?: string,
): Promise<void> {
  subMenuStatusEl.textContent = 'Fetching subtitles…';
  try {
    const addonBaseUrls = overrideAddonUrl
      ? [overrideAddonUrl]
      : ['https://opensubtitles-v3.strem.io', ...settings.customSubtitleAddons];

    const tracks = await fetchOpenSubtitles(mediaType, videoId, {
      addonBaseUrls,
      mediaTitle: activeTitle,
    });
    groupedRemoteSubs = groupSubtitlesByLanguage(tracks, settings.preferredSubtitleLang);

    if (groupedRemoteSubs.length === 0) {
      subMenuStatusEl.textContent = embeddedMkvTracks.length > 0 ? `${embeddedMkvTracks.length} MKV tracks` : 'No online subtitles';
      subLangSelectEl.classList.add('hidden');
      updateSubButtonBadge();
      renderSubtitleTrackList();
      return;
    }

    subLangSelectEl.innerHTML = '';
    for (const group of groupedRemoteSubs) {
      const opt = document.createElement('option');
      opt.value = group.langName;
      opt.textContent = `${group.langName} (${group.tracks.length})`;
      subLangSelectEl.appendChild(opt);
    }
    selectedSubLang = groupedRemoteSubs[0].langName;
    subLangSelectEl.value = selectedSubLang;
    subLangSelectEl.classList.remove('hidden');

    updateSubButtonBadge();
    subMenuStatusEl.textContent = `${tracks.length} online tracks`;
    renderSubtitleTrackList();

    // Auto-select top-ranked track for preferredSubtitleLang if user configured one and none is active yet
    if (!subtitlesEnabled && settings.preferredSubtitleLang && settings.preferredSubtitleLang !== 'Off') {
      const prefGroup = groupedRemoteSubs.find(
        (g) => g.langName.toLowerCase() === settings.preferredSubtitleLang.toLowerCase(),
      );
      if (prefGroup && prefGroup.tracks.length > 0) {
        await selectRemoteSubtitle(prefGroup.tracks[0]);
      }
    }
  } catch {
    subMenuStatusEl.textContent =
      embeddedMkvTracks.length > 0 ? `${embeddedMkvTracks.length} MKV tracks` : 'Subtitles unavailable';
    renderSubtitleTrackList();
  }
}

async function loadSubtitleFile(file: File): Promise<void> {
  const text = await file.text();
  activeEmbeddedTrack = null;
  subtitleCues = parseSubtitles(text);
  subtitlesEnabled = subtitleCues.length > 0;
  activeSubtitleId = 'local';
  activeSubtitleLabel = file.name;
  subMenuStatusEl.textContent = `${file.name} (${subtitleCues.length} lines)`;
  refreshSubtitleDisplay();
  renderSubtitleTrackList();
}

async function loadSubtitleUrl(url: string): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const text = await res.text();
    activeEmbeddedTrack = null;
    subtitleCues = parseSubtitles(text);
    subtitlesEnabled = subtitleCues.length > 0;
    activeSubtitleId = 'url';
    activeSubtitleLabel = 'Loaded URL';
    subMenuStatusEl.textContent = `Loaded (${subtitleCues.length} lines)`;
    refreshSubtitleDisplay();
    renderSubtitleTrackList();
  } catch {
    // Non-fatal
  }
}

// ============================================================
// Core Player Instance
// ============================================================
const player = new WasmMediaPlayer(canvasEl, {
  onStateChange(state) {
    updatePlayUi(state);
  },
  onLoaded(info) {
    clearError();
    hideLauncher();
    updateCodecPill(info);
    populateAudioTracks(info.audioTracks, info.activeAudioIndex);
    seekBarEl.max = String(info.duration || 100);
    timeDurationEl.textContent = formatTime(info.duration);
    updateMediaSessionMetadata(activeTitle);
    updateMediaSessionPosition(player.getCurrentTime(), info.duration);
  },
  onAudioTrackChange() {
    updateCodecPill(player.getMediaInfo());
  },
  onTimeUpdate(currentTime, duration) {
    if (!isSeekingBar) {
      seekBarEl.value = String(currentTime);
    }
    timeCurrentEl.textContent = formatTime(currentTime);
    if (duration > 0) {
      timeDurationEl.textContent = formatTime(duration);
    }

    if (subtitlesEnabled && subtitleCues.length > 0) {
      subtitleEl.textContent = getActiveSubtitles(subtitleCues, currentTime, subtitleOffsetSec);
    } else {
      subtitleEl.textContent = '';
    }

    // Stream next embedded MKV subtitle window if needed
    if (activeEmbeddedTrack && !embeddedFullScanned) {
      void ensureEmbeddedWindowAround(currentTime);
    }

    // Periodically persist watch progress (~every 5s) + Media Session position
    const now = Date.now();
    if (now - lastProgressSavedAt >= 5000) {
      lastProgressSavedAt = now;
      updateMediaSessionPosition(currentTime, duration);
      if (activeResumeKey && player.getState() === 'playing') {
        void saveWatchProgress(activeResumeKey, currentTime, duration, activeTitle);
      }
    }
  },
  onBuffering(buffering) {
    spinnerEl.classList.toggle('hidden', !buffering);
    if (buffering) {
      spinnerTextEl.textContent = player.getState() === 'loading' ? 'Loading & probing stream…' : 'Buffering…';
    }
  },
  onError(message) {
    showError(message);
  },
});

registerMediaSessionHandlers();

async function openUrlStream(
  url: string,
  title?: string,
  startTime = 0,
  autoPlay = true,
  videoId?: string,
): Promise<void> {
  clearError();
  clearPermissionGate();
  hideLauncher();
  hideResumeToast();

  activeUrl = url;
  activeFile = null;
  activeOfflineId = null;
  activeTitle = title || decodeURIComponent(url.split('/').pop()?.split('?')[0] || 'Remote Stream');
  activeResumeKey = buildResumeKey({ videoId, url });
  saveOfflineBtn.classList.remove('hidden');

  mediaTitleEl.textContent = activeTitle;
  document.title = `${activeTitle} — WASM Audio Player`;

  // Check on-demand host permission before attempting cross-origin Range fetch
  const hasOrigin = await hasOriginPermission(url);
  if (!hasOrigin) {
    showPermissionGate({ url, title, startTime, autoPlay, videoId }, false);
    return;
  }

  // Check saved resume position if Stremio didn't pass an explicit startTime
  let effectiveStart = startTime;
  let resumedFromSaved = false;
  if (effectiveStart <= 0 && activeResumeKey) {
    const saved = await getWatchProgress(activeResumeKey);
    if (saved) {
      effectiveStart = saved.time;
      resumedFromSaved = true;
    }
  }

  try {
    await player.loadUrl(url, effectiveStart);

    // Probe embedded MKV subtitle tracks in the background (only reads first ~512 KB)
    void probeEmbeddedTracks(createUrlByteReader(url));

    if (resumedFromSaved && effectiveStart > 0) {
      showResumeToast(effectiveStart);
    }

    if (autoPlay) {
      try {
        await player.play();
      } catch (playErr) {
        if (playErr instanceof AutoplayBlockedError) {
          centerPlayLabelEl.textContent = 'Click to Play with Sound';
          centerPlayEl.classList.remove('hidden');
        } else {
          throw playErr;
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // If the URL redirected to another CDN origin without CORS headers and we only granted the initial host,
    // prompt for all-hosts permission instead of showing a cryptic fetch error.
    const looksLikeCorsFailure = /failed to fetch|cors|networkerror|load failed/i.test(msg);
    if (looksLikeCorsFailure && !(await hasAllHostsPermission())) {
      showPermissionGate({ url, title, startTime, autoPlay, videoId }, true);
      return;
    }
    showError(msg);
  }
}

async function openLocalFile(file: File): Promise<void> {
  clearError();
  hideLauncher();
  hideResumeToast();

  activeUrl = null;
  activeFile = file;
  activeOfflineId = null;
  activeTitle = file.name;
  activeResumeKey = buildResumeKey({ fileName: file.name });
  saveOfflineBtn.classList.remove('hidden');

  mediaTitleEl.textContent = file.name;
  document.title = `${file.name} — WASM Audio Player`;

  let effectiveStart = 0;
  let resumedFromSaved = false;
  if (activeResumeKey) {
    const saved = await getWatchProgress(activeResumeKey);
    if (saved) {
      effectiveStart = saved.time;
      resumedFromSaved = true;
    }
  }

  try {
    await player.loadFile(file, effectiveStart);
    void probeEmbeddedTracks(createBlobByteReader(file));

    if (resumedFromSaved && effectiveStart > 0) {
      showResumeToast(effectiveStart);
    }

    try {
      await player.play();
    } catch (playErr) {
      if (playErr instanceof AutoplayBlockedError) {
        centerPlayLabelEl.textContent = 'Click to Play with Sound';
        centerPlayEl.classList.remove('hidden');
      } else {
        throw playErr;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    showError(msg);
  }
}

async function seekWithSubtitles(targetSec: number): Promise<void> {
  await player.seek(targetSec);
  if (activeEmbeddedTrack && !embeddedFullScanned) {
    // Jump embedded MKV subtitle window to the new seek target
    embeddedWindowEndSec = 0;
    await ensureEmbeddedWindowAround(targetSec);
  }
}

// ============================================================
// Offline Library & Save Offline (OPFS + Optional Re-encode)
// ============================================================
async function refreshOfflineCounts(): Promise<void> {
  try {
    const items = await listOfflineItems();
    const label = items.length > 0 ? `Offline (${items.length})` : 'Offline';
    offlineLibBtn.textContent = label;
    launcherOfflineBtn.textContent =
      items.length > 0 ? `Open Offline Library (${items.length})` : 'Open Offline Library';
  } catch {
    // Ignore
  }
}

async function openOfflineItem(item: OfflineItem): Promise<void> {
  player.pause();
  libraryModalEl.classList.add('hidden');
  clearError();
  hideLauncher();
  hideResumeToast();

  try {
    const file = await getOfflineVideoFile(item);
    activeUrl = null;
    activeFile = file;
    activeOfflineId = item.id;
    activeMediaType = item.mediaType;
    activeVideoId = item.videoId;
    activeTitle = item.title;
    activeResumeKey = buildResumeKey({ videoId: item.videoId, fileName: item.fileName });
    saveOfflineBtn.classList.add('hidden');

    mediaTitleEl.textContent = `${item.title} [Offline]`;
    document.title = `${item.title} [Offline] — WASM Audio Player`;

    const next = buildNextEpisodeInfo(item.mediaType, item.videoId);
    if (next) {
      nextEpBtn.textContent = next.label;
      nextEpBtn.href = next.stremioUrl;
      nextEpBtn.classList.remove('hidden');
    } else {
      nextEpBtn.classList.add('hidden');
    }

    // Load bundled offline subtitles if saved alongside the video
    const savedSubText = await getOfflineSubtitleText(item);
    if (savedSubText) {
      activeEmbeddedTrack = null;
      subtitleCues = parseSubtitles(savedSubText);
      subtitlesEnabled = subtitleCues.length > 0;
      activeSubtitleId = 'offline-sub';
      activeSubtitleLabel = item.subtitleLabel || 'Offline Subtitles';
      subMenuStatusEl.textContent = `${activeSubtitleLabel} (${subtitleCues.length} lines)`;
      refreshSubtitleDisplay();
    } else {
      subtitleCues = [];
      subtitlesEnabled = false;
      activeSubtitleId = null;
      activeSubtitleLabel = 'Off';
      refreshSubtitleDisplay();
    }

    let effectiveStart = 0;
    let resumedFromSaved = false;
    if (activeResumeKey) {
      const saved = await getWatchProgress(activeResumeKey);
      if (saved) {
        effectiveStart = saved.time;
        resumedFromSaved = true;
      }
    }

    await player.loadFile(file, effectiveStart);
    void probeEmbeddedTracks(createBlobByteReader(file));

    if (resumedFromSaved && effectiveStart > 0) {
      showResumeToast(effectiveStart);
    }

    try {
      await player.play();
    } catch (playErr) {
      if (playErr instanceof AutoplayBlockedError) {
        centerPlayLabelEl.textContent = 'Click to Play with Sound';
        centerPlayEl.classList.remove('hidden');
      } else {
        throw playErr;
      }
    }
  } catch (err) {
    showError(`Failed to open offline video: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function openSaveModal(): void {
  if (!activeUrl && !activeFile) return;
  saveModalTitleEl.textContent = activeTitle;
  saveErrorTextEl.classList.add('hidden');
  saveOpenLibBtn.classList.add('hidden');

  const hasSubs = subtitleCues.length > 0;
  saveIncludeSubsEl.checked = hasSubs;
  saveIncludeSubsEl.disabled = !hasSubs;
  saveIncludeSubsLabelEl.textContent = hasSubs
    ? `Bundle active subtitles (${activeSubtitleLabel}, ${subtitleCues.length} lines)`
    : 'No subtitles loaded yet (select one in CC menu first to bundle offline)';

  if (!activeSaveAbort) {
    saveProgressWrapEl.classList.add('hidden');
    saveOptionsGroupEl.classList.remove('hidden');
    saveStartBtn.classList.remove('hidden');
    saveCancelBtn.classList.add('hidden');
  }

  saveModalEl.classList.remove('hidden');
  stageEl.classList.remove('controls-hidden');
}

function closeSaveModal(): void {
  saveModalEl.classList.add('hidden');
  resetIdleTimer();
}

async function startOfflineSave(explicitMode?: OfflineSaveMode): Promise<OfflineItem | null> {
  if (activeSaveAbort) return null;
  const source = activeUrl
    ? ({ type: 'url', url: activeUrl } as const)
    : activeFile
      ? ({ type: 'file', file: activeFile } as const)
      : null;
  if (!source) return null;

  const checkedRadio = document.querySelector<HTMLInputElement>('input[name="save-mode"]:checked');
  const mode: OfflineSaveMode = explicitMode || (checkedRadio?.value as OfflineSaveMode) || 'original';

  const abortCtrl = new AbortController();
  activeSaveAbort = abortCtrl;

  saveErrorTextEl.classList.add('hidden');
  saveOpenLibBtn.classList.add('hidden');
  saveOptionsGroupEl.classList.add('hidden');
  saveProgressWrapEl.classList.remove('hidden');
  saveProgressBarEl.style.width = '0%';
  saveProgressTextEl.textContent = mode === 'original' ? 'Starting download…' : 'Initializing hardware encoder…';
  saveStartBtn.classList.add('hidden');
  saveCancelBtn.classList.remove('hidden');
  saveOfflineBtn.classList.add('active');
  saveOfflineBtn.textContent = 'Saving…';

  // Keep Chromebook awake during long downloads / re-encodes
  void requestWakeLock();

  const subtitleSrtText =
    saveIncludeSubsEl.checked && subtitleCues.length > 0
      ? serializeSrt(subtitleCues, subtitleOffsetSec)
      : undefined;

  try {
    const item = await saveForOffline({
      source,
      title: activeTitle,
      mode,
      mediaType: activeMediaType,
      videoId: activeVideoId,
      durationHint: player.getDuration(),
      subtitleSrtText,
      subtitleLabel: subtitleSrtText ? activeSubtitleLabel : undefined,
      signal: abortCtrl.signal,
      onProgress(p) {
        const pct = p.fraction !== null ? Math.round(p.fraction * 100) : null;
        if (pct !== null) {
          saveProgressBarEl.style.width = `${pct}%`;
          saveOfflineBtn.textContent = `Saving ${pct}%`;
        }
        const parts: string[] = [];
        if (p.phase === 'downloading') parts.push('Downloading');
        else if (p.phase === 'transcoding') parts.push('Re-encoding');
        else if (p.phase === 'finalizing') parts.push('Finalizing');
        else parts.push('Preparing');

        if (pct !== null) parts.push(`${pct}%`);
        if (p.bytesWritten > 0) {
          parts.push(
            p.totalBytes
              ? `${formatBytes(p.bytesWritten)} / ${formatBytes(p.totalBytes)}`
              : `${formatBytes(p.bytesWritten)} written`,
          );
        }
        if (p.processedSec !== undefined && p.durationSec) {
          parts.push(`${formatTime(p.processedSec)} / ${formatTime(p.durationSec)}`);
        }
        saveProgressTextEl.textContent = parts.join(' • ');
      },
    });

    const savedPct =
      item.originalSizeBytes && item.originalSizeBytes > item.sizeBytes
        ? ` (saved ${Math.round((1 - item.sizeBytes / item.originalSizeBytes) * 100)}%)`
        : '';
    saveProgressBarEl.style.width = '100%';
    saveProgressTextEl.textContent = `Saved to Offline Library — ${formatBytes(item.sizeBytes)}${savedPct}`;
    saveCancelBtn.classList.add('hidden');
    saveOpenLibBtn.classList.remove('hidden');
    saveStartBtn.classList.remove('hidden');
    saveStartBtn.textContent = 'Save Again';
    await refreshOfflineCounts();
    return item;
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    const msg = aborted ? 'Save cancelled.' : err instanceof Error ? err.message : String(err);
    saveErrorTextEl.textContent = msg;
    saveErrorTextEl.classList.remove('hidden');
    saveOptionsGroupEl.classList.remove('hidden');
    saveStartBtn.classList.remove('hidden');
    saveStartBtn.textContent = 'Save to Offline Library';
    saveCancelBtn.classList.add('hidden');
    return null;
  } finally {
    activeSaveAbort = null;
    saveOfflineBtn.classList.remove('active');
    saveOfflineBtn.textContent = 'Save Offline';
    if (player.getState() !== 'playing') {
      void releaseWakeLock();
    }
  }
}

async function openOfflineLibrary(): Promise<void> {
  saveModalEl.classList.add('hidden');
  libraryModalEl.classList.remove('hidden');
  stageEl.classList.remove('controls-hidden');
  await renderOfflineLibrary();
}

async function renderOfflineLibrary(): Promise<void> {
  const [items, storage] = await Promise.all([listOfflineItems(), getStorageSummary()]);
  await refreshOfflineCounts();

  const avail = storage.quotaBytes > 0 ? Math.max(0, storage.quotaBytes - storage.originUsageBytes) : 0;
  libraryStorageBarEl.textContent =
    storage.quotaBytes > 0
      ? `Offline Library: ${formatBytes(storage.offlineBytes)} (${items.length} ${items.length === 1 ? 'video' : 'videos'}) • Available storage: ${formatBytes(avail)}`
      : `Offline Library: ${formatBytes(storage.offlineBytes)} (${items.length} ${items.length === 1 ? 'video' : 'videos'})`;

  libraryListEl.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'library-empty';
    empty.textContent =
      'No videos saved yet. Open any stream from Stremio Web and click "Save Offline" in the top bar to save it for flights or offline viewing.';
    libraryListEl.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'library-item';

    const info = document.createElement('div');
    info.className = 'library-item-info';

    const titleEl = document.createElement('div');
    titleEl.className = 'library-item-title';
    titleEl.textContent = item.title;
    titleEl.title = item.title;

    const meta = document.createElement('div');
    meta.className = 'library-item-meta';

    const modeBadge = document.createElement('span');
    modeBadge.className = `sub-badge ${item.mode === 'original' ? 'sub-badge-best' : 'sub-badge-mkv'}`;
    modeBadge.textContent =
      item.mode === 'original' ? 'Original' : item.codecSummary || item.mode;
    meta.appendChild(modeBadge);

    const savedNote =
      item.originalSizeBytes && item.originalSizeBytes > item.sizeBytes && item.mode !== 'original'
        ? ` (-${Math.round((1 - item.sizeBytes / item.originalSizeBytes) * 100)}%)`
        : '';
    meta.appendChild(document.createTextNode(`${formatBytes(item.sizeBytes)}${savedNote}`));

    if (item.duration > 0) {
      meta.appendChild(document.createTextNode(`• ${formatTime(item.duration)}`));
    }
    if (item.subtitleFileName) {
      const subBadge = document.createElement('span');
      subBadge.className = 'sub-badge sub-badge-mkv';
      subBadge.textContent = 'Subs';
      meta.appendChild(subBadge);
    }

    info.appendChild(titleEl);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'library-item-actions';

    const playItemBtn = document.createElement('button');
    playItemBtn.type = 'button';
    playItemBtn.className = 'mini-btn active';
    playItemBtn.textContent = 'Play';
    playItemBtn.addEventListener('click', () => void openOfflineItem(item));

    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'mini-btn';
    exportBtn.textContent = 'Export';
    exportBtn.title = 'Save a copy to Chromebook Downloads / Files';
    exportBtn.addEventListener('click', () => {
      void exportOfflineItemToDisk(item).catch(() => {});
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-btn mini-btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await deleteOfflineItem(item.id);
      if (activeOfflineId === item.id) {
        activeOfflineId = null;
      }
      await renderOfflineLibrary();
    });

    actions.appendChild(playItemBtn);
    actions.appendChild(exportBtn);
    actions.appendChild(delBtn);

    row.appendChild(info);
    row.appendChild(actions);
    libraryListEl.appendChild(row);
  }
}

// ============================================================
// UI Event Listeners
// ============================================================
playBtn.addEventListener('click', () => void player.togglePlay());
centerPlayEl.addEventListener('click', () => void player.play());
canvasEl.addEventListener('click', () => {
  if (player.getState() === 'playing' || player.getState() === 'paused' || player.getState() === 'ready') {
    void player.togglePlay();
  }
});
canvasEl.addEventListener('dblclick', () => toggleFullscreen());

back10Btn.addEventListener('click', () => void seekWithSubtitles(player.getCurrentTime() - 10));
fwd10Btn.addEventListener('click', () => void seekWithSubtitles(player.getCurrentTime() + 10));

seekBarEl.addEventListener('input', () => {
  isSeekingBar = true;
  timeCurrentEl.textContent = formatTime(Number(seekBarEl.value));
});
seekBarEl.addEventListener('change', () => {
  isSeekingBar = false;
  void seekWithSubtitles(Number(seekBarEl.value));
});

volumeBarEl.addEventListener('input', () => {
  const v = Number(volumeBarEl.value);
  player.setVolume(v);
  updateVolumeUi(v, player.isMuted());
  saveSyncSetting({ volume: v });
});
muteBtn.addEventListener('click', () => {
  const nextMuted = !player.isMuted();
  player.setMuted(nextMuted);
  updateVolumeUi(player.getVolume(), nextMuted);
});

nightBtn.addEventListener('click', () => {
  const next = !player.isNightMode();
  player.setNightMode(next);
  updateNightModeUi(next);
  saveSyncSetting({ nightMode: next });
});

audioSelectEl.addEventListener('change', () => {
  const idx = Number(audioSelectEl.value);
  if (Number.isInteger(idx)) {
    void player.selectAudioTrack(idx);
  }
});

speedSelectEl.addEventListener('change', () => {
  void player.setPlaybackRate(Number(speedSelectEl.value));
});

// Resume toast actions
resumeRestartBtn.addEventListener('click', () => {
  hideResumeToast();
  if (activeResumeKey) void clearWatchProgress(activeResumeKey);
  void seekWithSubtitles(0);
});
resumeDismissBtn.addEventListener('click', () => hideResumeToast());

// Stats overlay
statsBtn.addEventListener('click', () => toggleStatsOverlay());
statsCloseBtn.addEventListener('click', () => toggleStatsOverlay(false));
statsCopyBtn.addEventListener('click', () => {
  const json = JSON.stringify(buildDiagnosticsObject(), null, 2);
  void navigator.clipboard?.writeText(json).then(() => {
    statsCopyBtn.textContent = 'Copied!';
    window.setTimeout(() => {
      statsCopyBtn.textContent = 'Copy JSON';
    }, 1500);
  });
});

// Subtitles menu & styling
subBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = subMenuEl.classList.contains('hidden');
  subMenuEl.classList.toggle('hidden', !willOpen);
  if (willOpen) {
    renderSubtitleTrackList();
    stageEl.classList.remove('controls-hidden');
  } else {
    resetIdleTimer();
  }
});

subMenuEl.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('click', () => {
  if (!subMenuEl.classList.contains('hidden')) {
    subMenuEl.classList.add('hidden');
    resetIdleTimer();
  }
});

subLangSelectEl.addEventListener('change', () => {
  selectedSubLang = subLangSelectEl.value;
  renderSubtitleTrackList();
});

subOffsetMinusBtn.addEventListener('click', () => {
  subtitleOffsetSec = Math.round((subtitleOffsetSec - 0.5) * 10) / 10;
  updateOffsetLabel();
});
subOffsetPlusBtn.addEventListener('click', () => {
  subtitleOffsetSec = Math.round((subtitleOffsetSec + 0.5) * 10) / 10;
  updateOffsetLabel();
});

document.querySelectorAll<HTMLButtonElement>('.sub-size-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const size = (btn.dataset.subSize as SubtitleStyleSettings['size']) || 'md';
    const nextStyle = { ...settings.subtitleStyle, size };
    applySubtitleStyle(nextStyle);
    saveSyncSetting({ subtitleStyle: nextStyle });
  });
});
document.querySelectorAll<HTMLButtonElement>('.sub-pos-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const position = (btn.dataset.subPos as SubtitleStyleSettings['position']) || 'low';
    const nextStyle = { ...settings.subtitleStyle, position };
    applySubtitleStyle(nextStyle);
    saveSyncSetting({ subtitleStyle: nextStyle });
  });
});
document.querySelectorAll<HTMLButtonElement>('.sub-bg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const background = (btn.dataset.subBg as SubtitleStyleSettings['background']) || 'dark';
    const nextStyle = { ...settings.subtitleStyle, background };
    applySubtitleStyle(nextStyle);
    saveSyncSetting({ subtitleStyle: nextStyle });
  });
});
document.querySelectorAll<HTMLButtonElement>('.sub-color-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const color = (btn.dataset.subColor as SubtitleStyleSettings['color']) || 'white';
    const nextStyle = { ...settings.subtitleStyle, color };
    applySubtitleStyle(nextStyle);
    saveSyncSetting({ subtitleStyle: nextStyle });
  });
});

subUploadBtn.addEventListener('click', () => subFileInputEl.click());
subFileInputEl.addEventListener('change', () => {
  const f = subFileInputEl.files?.[0];
  if (f) void loadSubtitleFile(f);
});

// PiP & Fullscreen
if (!document.pictureInPictureEnabled) {
  pipBtn.classList.add('hidden');
}
pipBtn.addEventListener('click', () => {
  void togglePictureInPicture().catch(() => {});
});

function syncFullscreenIcon(): void {
  const isFs = Boolean(document.fullscreenElement);
  fsIconEnterEl?.classList.toggle('hidden', isFs);
  fsIconExitEl?.classList.toggle('hidden', !isFs);
}
document.addEventListener('fullscreenchange', syncFullscreenIcon);

function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen();
  } else {
    void stageEl.requestFullscreen();
  }
}
fullscreenBtn.addEventListener('click', () => toggleFullscreen());

// Launcher, Offline Library & Error Recovery
saveOfflineBtn.addEventListener('click', () => openSaveModal());
saveModalCloseBtn.addEventListener('click', () => closeSaveModal());
saveModalEl.addEventListener('click', (e) => {
  if (e.target === saveModalEl) closeSaveModal();
});
saveStartBtn.addEventListener('click', () => void startOfflineSave());
saveCancelBtn.addEventListener('click', () => activeSaveAbort?.abort());
saveOpenLibBtn.addEventListener('click', () => void openOfflineLibrary());

offlineLibBtn.addEventListener('click', () => void openOfflineLibrary());
launcherOfflineBtn.addEventListener('click', () => void openOfflineLibrary());
libraryModalCloseBtn.addEventListener('click', () => {
  libraryModalEl.classList.add('hidden');
  resetIdleTimer();
});
libraryModalEl.addEventListener('click', (e) => {
  if (e.target === libraryModalEl) {
    libraryModalEl.classList.add('hidden');
    resetIdleTimer();
  }
});

openNewBtn.addEventListener('click', () => showLauncher());
errorRetryBtn.addEventListener('click', () => showLauncher());

permGrantHostBtn.addEventListener('click', async () => {
  if (!pendingPermissionRequest) return;
  const req = pendingPermissionRequest;
  const granted = await requestOriginPermission(req.url);
  if (granted) {
    void openUrlStream(req.url, req.title, req.startTime, req.autoPlay, req.videoId);
  }
});

permGrantAllBtn.addEventListener('click', async () => {
  if (!pendingPermissionRequest) return;
  const req = pendingPermissionRequest;
  const granted = await requestAllHostsPermission();
  if (granted) {
    void openUrlStream(req.url, req.title, req.startTime, req.autoPlay, req.videoId);
  }
});
errorRetryStreamBtn.addEventListener('click', () => {
  const resumeAt = player.getCurrentTime();
  if (activeUrl) {
    void openUrlStream(activeUrl, activeTitle, resumeAt, true, initialVideoId || undefined);
  } else if (activeFile) {
    void openLocalFile(activeFile);
  }
});

urlFormEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const url = urlInputEl.value.trim();
  if (!url) return;
  void openUrlStream(url);
});

dropZoneEl.addEventListener('click', () => fileInputEl.click());
fileInputEl.addEventListener('change', () => {
  const f = fileInputEl.files?.[0];
  if (f) void openLocalFile(f);
});

stageEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZoneEl.classList.add('drag-over');
});
stageEl.addEventListener('dragleave', () => {
  dropZoneEl.classList.remove('drag-over');
});
stageEl.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZoneEl.classList.remove('drag-over');
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  if (/\.(srt|vtt)$/i.test(f.name)) {
    void loadSubtitleFile(f);
  } else {
    void openLocalFile(f);
  }
});

stageEl.addEventListener('mousemove', () => resetIdleTimer());

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  switch (e.key) {
    case ' ':
    case 'k':
    case 'K':
      e.preventDefault();
      void player.togglePlay();
      break;
    case 'ArrowLeft':
      e.preventDefault();
      void seekWithSubtitles(player.getCurrentTime() - (e.shiftKey ? 30 : 10));
      break;
    case 'ArrowRight':
      e.preventDefault();
      void seekWithSubtitles(player.getCurrentTime() + (e.shiftKey ? 30 : 10));
      break;
    case 'ArrowUp':
      e.preventDefault();
      player.setVolume(player.getVolume() + 0.1);
      updateVolumeUi(player.getVolume(), player.isMuted());
      saveSyncSetting({ volume: player.getVolume() });
      break;
    case 'ArrowDown':
      e.preventDefault();
      player.setVolume(player.getVolume() - 0.1);
      updateVolumeUi(player.getVolume(), player.isMuted());
      saveSyncSetting({ volume: player.getVolume() });
      break;
    case 'm':
    case 'M': {
      const nextMuted = !player.isMuted();
      player.setMuted(nextMuted);
      updateVolumeUi(player.getVolume(), nextMuted);
      break;
    }
    case 'n':
    case 'N': {
      const next = !player.isNightMode();
      player.setNightMode(next);
      updateNightModeUi(next);
      saveSyncSetting({ nightMode: next });
      break;
    }
    case 'f':
    case 'F':
      toggleFullscreen();
      break;
    case 'p':
    case 'P':
      void togglePictureInPicture().catch(() => {});
      break;
    case 'i':
    case 'I':
      toggleStatsOverlay();
      break;
    case 'c':
    case 'C':
      if (subtitleCues.length > 0) {
        subtitlesEnabled = !subtitlesEnabled;
        refreshSubtitleDisplay();
        renderSubtitleTrackList();
      } else {
        subMenuEl.classList.toggle('hidden');
        renderSubtitleTrackList();
      }
      break;
    case 'g':
    case 'G':
      subtitleOffsetSec = Math.round((subtitleOffsetSec - 0.5) * 10) / 10;
      updateOffsetLabel();
      break;
    case 'h':
    case 'H':
      subtitleOffsetSec = Math.round((subtitleOffsetSec + 0.5) * 10) / 10;
      updateOffsetLabel();
      break;
    case 'Escape':
      if (!saveModalEl.classList.contains('hidden')) {
        closeSaveModal();
      }
      if (!libraryModalEl.classList.contains('hidden')) {
        libraryModalEl.classList.add('hidden');
        resetIdleTimer();
      }
      if (!subMenuEl.classList.contains('hidden')) {
        subMenuEl.classList.add('hidden');
        resetIdleTimer();
      }
      if (!statsOverlayEl.classList.contains('hidden')) {
        toggleStatsOverlay(false);
      }
      break;
  }
});

// Expose debug/test handle for E2E verification
(window as unknown as Record<string, unknown>).__WASM_PLAYER__ = {
  getState: () => player.getState(),
  getMediaInfo: () => player.getMediaInfo(),
  getTelemetry: () => player.getTelemetry(),
  getCurrentTime: () => player.getCurrentTime(),
  isNightMode: () => player.isNightMode(),
  getEmbeddedTracks: () => embeddedMkvTracks,
  getDiagnostics: () => buildDiagnosticsObject(),
  listOfflineItems: () => listOfflineItems(),
  saveForOffline: (mode: OfflineSaveMode) => startOfflineSave(mode),
  openOfflineItemById: async (id: string) => {
    const item = await getOfflineItem(id);
    if (item) await openOfflineItem(item);
  },
  play: () => player.play(),
  pause: () => player.pause(),
  seek: (t: number) => seekWithSubtitles(t),
  selectAudioTrack: (i: number) => player.selectAudioTrack(i),
  openUrl: (u: string, title?: string, t?: number) => openUrlStream(u, title, t ?? 0, true),
};

window.addEventListener('beforeunload', () => {
  if (activeResumeKey && player.getCurrentTime() > 0) {
    void saveWatchProgress(activeResumeKey, player.getCurrentTime(), player.getDuration(), activeTitle);
  }
  activeSaveAbort?.abort();
  void releaseWakeLock();
  player.dispose();
});

// Boot from URL parameters (?src=...&title=...&t=...&sub=...&mediaType=...&videoId=...&offlineId=...&library=1)
const params = new URLSearchParams(window.location.search);
const initialSrc = params.get('src');
const initialTitle = params.get('title') || undefined;
const initialTime = Number(params.get('t') || '0') || 0;
const initialSub = params.get('sub');
const initialMediaType = params.get('mediaType');
const initialVideoId = params.get('videoId');
const initialSubAddon = params.get('subAddon') || undefined;
const initialOfflineId = params.get('offlineId');
const initialOpenLibrary = params.get('library') === '1';

if (initialMediaType === 'movie' || initialMediaType === 'series') {
  activeMediaType = initialMediaType;
}
if (initialVideoId) {
  activeVideoId = initialVideoId;
}

// Configure Next Episode link if playing a series episode
const nextEp = buildNextEpisodeInfo(initialMediaType, initialVideoId);
if (nextEp) {
  nextEpBtn.textContent = nextEp.label;
  nextEpBtn.href = nextEp.stremioUrl;
  nextEpBtn.classList.remove('hidden');
}

// Initialize settings then start playback
void (async () => {
  await loadSyncSettings();
  await refreshOfflineCounts();

  player.setVolume(settings.volume);
  updateVolumeUi(player.getVolume(), player.isMuted());

  player.setNightMode(settings.nightMode);
  updateNightModeUi(settings.nightMode);

  applySubtitleStyle(settings.subtitleStyle);

  if (initialSub) {
    await loadSubtitleUrl(initialSub);
  }

  if (initialOfflineId) {
    const item = await getOfflineItem(initialOfflineId);
    if (item) {
      await openOfflineItem(item);
      return;
    }
  }

  if (initialSrc) {
    await openUrlStream(initialSrc, initialTitle, initialTime, true, initialVideoId || undefined);
    if ((initialMediaType === 'movie' || initialMediaType === 'series') && initialVideoId) {
      void loadOpenSubtitlesCatalog(initialMediaType, initialVideoId, initialSubAddon);
    } else {
      renderSubtitleTrackList();
    }
  } else {
    showLauncher();
    if (initialOpenLibrary) {
      await openOfflineLibrary();
    }
  }
})();
