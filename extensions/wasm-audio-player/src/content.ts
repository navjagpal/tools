import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type OpenPlayerMessage,
  type StremioStatusResponse,
} from './shared/types';
import { parseStremioHash } from './shared/stremio-hash';

interface DetectedStream {
  url: string;
  title: string;
  mediaType?: 'movie' | 'series';
  videoId?: string;
  video: HTMLVideoElement | null;
  silentAudioDetected: boolean;
  codecErrorDetected: boolean;
  autoLaunched: boolean;
}

let currentStream: DetectedStream | null = null;
let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let bannerEl: HTMLDivElement | null = null;
let dismissedForUrl: string | null = null;
let silentCheckTimer: number | null = null;

function loadSettings(): void {
  chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (items) => {
    settings = {
      ...DEFAULT_SETTINGS,
      ...(items as Partial<ExtensionSettings>),
    };
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  for (const [k, change] of Object.entries(changes)) {
    if (k in settings) {
      (settings as unknown as Record<string, unknown>)[k] = change.newValue;
    }
  }
});

function parseStremioHashStream() {
  return parseStremioHash(window.location.hash);
}

function inferPageTitle(fallback?: string): string {
  const hashInfo = parseStremioHashStream();
  if (hashInfo.title) return hashInfo.title;
  const raw = document.title.replace(/^Stremio\s*[-–—:]\s*/i, '').trim();
  if (raw && raw.toLowerCase() !== 'stremio' && raw.toLowerCase() !== 'stremio web') {
    return raw;
  }
  return fallback || 'Stremio Stream';
}

function getActiveVideo(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll('video'));
  if (videos.length === 0) return null;
  // Prefer a video with a non-empty http(s) src
  return (
    videos.find((v) => /^https?:\/\//i.test(v.currentSrc || v.src)) ||
    videos[0]
  );
}

function getStreamUrl(video: HTMLVideoElement | null): string | null {
  const videoSrc = video?.currentSrc || video?.src || '';
  if (/^https?:\/\//i.test(videoSrc) && !videoSrc.startsWith('http://127.0.0.1:11470')) {
    return videoSrc;
  }
  const hashInfo = parseStremioHashStream();
  if (hashInfo.url) return hashInfo.url;
  return null;
}

function launchWasmPlayer(reason: OpenPlayerMessage['reason']): void {
  if (!currentStream) return;
  const video = currentStream.video;
  const startTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;

  if (video && !video.paused) {
    try {
      video.pause();
    } catch {
      // Ignore
    }
  }

  const msg: OpenPlayerMessage = {
    type: 'OPEN_PLAYER',
    url: currentStream.url,
    title: currentStream.title,
    startTime,
    mediaType: currentStream.mediaType,
    videoId: currentStream.videoId,
    reason,
  };
  chrome.runtime.sendMessage(msg);
}

function ensureBanner(): HTMLDivElement {
  if (bannerEl && document.body.contains(bannerEl)) return bannerEl;

  const el = document.createElement('div');
  el.id = 'stremio-wasm-banner';
  el.innerHTML = `
    <div class="swp-badge" aria-hidden="true">WASM</div>
    <div class="swp-copy">
      <div class="swp-title">Play with WASM Audio</div>
      <div class="swp-sub">AC-3 / E-AC-3 / DTS / TrueHD</div>
    </div>
    <button type="button" class="swp-open-btn">Open Player</button>
    <button type="button" class="swp-close-btn" title="Dismiss" aria-label="Dismiss">&times;</button>
  `;

  el.querySelector('.swp-open-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    launchWasmPlayer('manual');
  });

  el.querySelector('.swp-close-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentStream) {
      dismissedForUrl = currentStream.url;
    }
    hideBanner();
  });

  document.body.appendChild(el);
  bannerEl = el;
  return el;
}

function hideBanner(): void {
  if (bannerEl) {
    bannerEl.classList.remove('swp-visible', 'swp-alert');
  }
}

function renderBanner(): void {
  if (!currentStream || dismissedForUrl === currentStream.url) {
    hideBanner();
    return;
  }

  const el = ensureBanner();
  const titleEl = el.querySelector('.swp-title');
  const subEl = el.querySelector('.swp-sub');

  if (currentStream.codecErrorDetected) {
    el.classList.add('swp-alert');
    if (titleEl) titleEl.textContent = 'Unsupported codec detected';
    if (subEl) subEl.textContent = 'Play locally with WASM Player';
  } else if (currentStream.silentAudioDetected) {
    el.classList.add('swp-alert');
    if (titleEl) titleEl.textContent = 'No audio detected (AC-3 / DTS?)';
    if (subEl) subEl.textContent = 'Switch to WASM Player for sound';
  } else {
    el.classList.remove('swp-alert');
    if (titleEl) titleEl.textContent = 'WASM Audio Player';
    if (subEl) subEl.textContent = 'Local AC-3 / E-AC-3 / DTS / TrueHD';
  }

  el.classList.add('swp-visible');
}

function scheduleSilentAudioCheck(stream: DetectedStream): void {
  if (silentCheckTimer !== null) {
    window.clearInterval(silentCheckTimer);
    silentCheckTimer = null;
  }

  let checks = 0;
  silentCheckTimer = window.setInterval(() => {
    if (currentStream !== stream) {
      if (silentCheckTimer !== null) window.clearInterval(silentCheckTimer);
      silentCheckTimer = null;
      return;
    }

    const v = stream.video;
    if (!v) return;
    checks++;

    if (v.error) {
      stream.codecErrorDetected = true;
      renderBanner();
      if (settings.autoLaunchOnSilentAudio && !stream.autoLaunched) {
        stream.autoLaunched = true;
        launchWasmPlayer('codec-error');
      }
      if (silentCheckTimer !== null) window.clearInterval(silentCheckTimer);
      silentCheckTimer = null;
      return;
    }

    // Chrome exposes webkitAudioDecodedByteCount & webkitVideoDecodedByteCount on HTMLVideoElement.
    // If video is actively decoding frames for >=1.5s while decoded audio bytes stay 0, audio codec is unsupported.
    const vExt = v as HTMLVideoElement & {
      webkitAudioDecodedByteCount?: number;
      webkitVideoDecodedByteCount?: number;
      audioTracks?: { length: number };
    };

    const isActivelyPlaying = !v.paused && v.currentTime >= 1.5 && !v.muted && v.volume > 0;
    const videoBytes = vExt.webkitVideoDecodedByteCount ?? 0;
    const audioBytes = vExt.webkitAudioDecodedByteCount;

    if (isActivelyPlaying && videoBytes > 0 && audioBytes === 0) {
      stream.silentAudioDetected = true;
      renderBanner();
      if (settings.autoLaunchOnSilentAudio && !stream.autoLaunched) {
        stream.autoLaunched = true;
        launchWasmPlayer('silent-audio');
      }
      if (silentCheckTimer !== null) window.clearInterval(silentCheckTimer);
      silentCheckTimer = null;
      return;
    }

    if (audioBytes !== undefined && audioBytes > 0) {
      // Native browser audio is working fine; stop polling
      if (silentCheckTimer !== null) window.clearInterval(silentCheckTimer);
      silentCheckTimer = null;
      return;
    }

    if (checks > 40) {
      if (silentCheckTimer !== null) window.clearInterval(silentCheckTimer);
      silentCheckTimer = null;
    }
  }, 500);
}

function attachVideoListeners(video: HTMLVideoElement, stream: DetectedStream): void {
  const onError = () => {
    if (currentStream !== stream) return;
    stream.codecErrorDetected = true;
    renderBanner();
    if (settings.autoLaunchOnSilentAudio && !stream.autoLaunched) {
      stream.autoLaunched = true;
      launchWasmPlayer('codec-error');
    }
  };
  video.addEventListener('error', onError, { once: true });
}

function inspectPage(): void {
  const isPlayerRoute = window.location.hash.startsWith('#/player');
  const video = getActiveVideo();
  const url = getStreamUrl(video);

  if (!url && !isPlayerRoute) {
    currentStream = null;
    hideBanner();
    return;
  }

  if (!url) return;

  if (currentStream && currentStream.url === url) {
    if (video && currentStream.video !== video) {
      currentStream.video = video;
      attachVideoListeners(video, currentStream);
      scheduleSilentAudioCheck(currentStream);
    }
    return;
  }

  const hashInfo = parseStremioHashStream();
  const stream: DetectedStream = {
    url,
    title: inferPageTitle(),
    mediaType: hashInfo.mediaType,
    videoId: hashInfo.videoId,
    video,
    silentAudioDetected: false,
    codecErrorDetected: Boolean(video?.error),
    autoLaunched: false,
  };
  currentStream = stream;

  if (video) {
    attachVideoListeners(video, stream);
    scheduleSilentAudioCheck(stream);
  }

  renderBanner();

  if (settings.autoLaunchAlways && !stream.autoLaunched) {
    stream.autoLaunched = true;
    launchWasmPlayer('manual');
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'GET_STREMIO_STATUS') {
    inspectPage();
    const res: StremioStatusResponse = currentStream
      ? {
          active: true,
          url: currentStream.url,
          title: currentStream.title,
          currentTime: currentStream.video?.currentTime ?? 0,
          mediaType: currentStream.mediaType,
          videoId: currentStream.videoId,
          silentAudioDetected: currentStream.silentAudioDetected,
          codecErrorDetected: currentStream.codecErrorDetected,
        }
      : { active: false };
    sendResponse(res);
    return true;
  }
  return false;
});

loadSettings();

const observer = new MutationObserver(() => {
  inspectPage();
});
observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['src'],
});

window.addEventListener('hashchange', () => {
  dismissedForUrl = null;
  inspectPage();
});

inspectPage();
