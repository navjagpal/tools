import {
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type OpenPlayerMessage,
  type StremioStatusResponse,
} from './shared/types';
import { normalizeAddonBaseUrl } from './engine/opensubtitles';
import {
  hasAllHostsPermission,
  requestAllHostsPermission,
  revokeAllHostsPermission,
} from './shared/permissions';

const stremioCard = document.getElementById('stremio-card') as HTMLDivElement;
const stremioStatusTitle = document.getElementById('stremio-status-title') as HTMLDivElement;
const stremioStatusSub = document.getElementById('stremio-status-sub') as HTMLDivElement;
const launchStremioBtn = document.getElementById('launch-stremio-btn') as HTMLButtonElement;

const optAutoSilent = document.getElementById('opt-auto-silent') as HTMLInputElement;
const optAutoAlways = document.getElementById('opt-auto-always') as HTMLInputElement;
const optNightMode = document.getElementById('opt-night-mode') as HTMLInputElement;
const optAllHosts = document.getElementById('opt-all-hosts') as HTMLInputElement;
const optSubLang = document.getElementById('opt-sub-lang') as HTMLSelectElement;
const optCustomAddons = document.getElementById('opt-custom-addons') as HTMLTextAreaElement;
const addonsSavedEl = document.getElementById('addons-saved') as HTMLSpanElement;

const urlForm = document.getElementById('popup-url-form') as HTMLFormElement;
const urlInput = document.getElementById('popup-url-input') as HTMLInputElement;
const openLocalBtn = document.getElementById('open-local-btn') as HTMLButtonElement;
const openOfflineBtn = document.getElementById('open-offline-btn') as HTMLButtonElement;

let activeStremioStream: StremioStatusResponse | null = null;
let addonsTimer: number | null = null;

// Load saved settings
chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS), (items) => {
  const s: ExtensionSettings = { ...DEFAULT_SETTINGS, ...(items as Partial<ExtensionSettings>) };
  optAutoSilent.checked = s.autoLaunchOnSilentAudio;
  optAutoAlways.checked = s.autoLaunchAlways;
  optNightMode.checked = Boolean(s.nightMode);
  optSubLang.value = s.preferredSubtitleLang || 'Off';
  optCustomAddons.value = Array.isArray(s.customSubtitleAddons) ? s.customSubtitleAddons.join('\n') : '';
});

optAutoSilent.addEventListener('change', () => {
  void chrome.storage.sync.set({ autoLaunchOnSilentAudio: optAutoSilent.checked });
});

optAutoAlways.addEventListener('change', () => {
  void chrome.storage.sync.set({ autoLaunchAlways: optAutoAlways.checked });
});

optNightMode.addEventListener('change', () => {
  void chrome.storage.sync.set({ nightMode: optNightMode.checked });
});

void hasAllHostsPermission().then((granted) => {
  optAllHosts.checked = granted;
});

optAllHosts.addEventListener('change', async () => {
  if (optAllHosts.checked) {
    const granted = await requestAllHostsPermission();
    optAllHosts.checked = granted;
  } else {
    await revokeAllHostsPermission();
    optAllHosts.checked = await hasAllHostsPermission();
  }
});

optSubLang.addEventListener('change', () => {
  void chrome.storage.sync.set({ preferredSubtitleLang: optSubLang.value });
});

optCustomAddons.addEventListener('input', () => {
  if (addonsTimer !== null) window.clearTimeout(addonsTimer);
  addonsTimer = window.setTimeout(() => {
    const urls = optCustomAddons.value
      .split(/\r?\n/)
      .map(normalizeAddonBaseUrl)
      .filter((u): u is string => u !== null);
    void chrome.storage.sync.set({ customSubtitleAddons: urls }).then(() => {
      addonsSavedEl.classList.remove('hidden');
      window.setTimeout(() => addonsSavedEl.classList.add('hidden'), 1500);
    });
  }, 350);
});

// Query active tab for Stremio Web stream status
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs[0];
  if (!tab?.id || !tab.url || !/https:\/\/(web\.stremio\.com|app\.strem\.io)\//i.test(tab.url)) {
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: 'GET_STREMIO_STATUS' }, (res: StremioStatusResponse | undefined) => {
    if (chrome.runtime.lastError || !res?.active || !res.url) return;
    activeStremioStream = res;
    stremioCard.classList.remove('hidden');

    if (res.codecErrorDetected) {
      stremioStatusTitle.textContent = 'Unsupported codec on Stremio Web';
    } else if (res.silentAudioDetected) {
      stremioStatusTitle.textContent = 'Silent audio detected (AC-3 / DTS?)';
    } else {
      stremioStatusTitle.textContent = res.title || 'Active Stremio Web stream';
    }
    stremioStatusSub.textContent = res.url.slice(0, 72) + (res.url.length > 72 ? '…' : '');
  });
});

launchStremioBtn.addEventListener('click', () => {
  if (!activeStremioStream?.url) return;
  const msg: OpenPlayerMessage = {
    type: 'OPEN_PLAYER',
    url: activeStremioStream.url,
    title: activeStremioStream.title,
    startTime: activeStremioStream.currentTime ?? 0,
    mediaType: activeStremioStream.mediaType,
    videoId: activeStremioStream.videoId,
    reason: 'popup',
  };
  chrome.runtime.sendMessage(msg, () => window.close());
});

urlForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return;
  const msg: OpenPlayerMessage = {
    type: 'OPEN_PLAYER',
    url,
    reason: 'popup',
  };
  chrome.runtime.sendMessage(msg, () => window.close());
});

openLocalBtn.addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('player.html'), active: true });
  window.close();
});

openOfflineBtn.addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('player.html?library=1'), active: true });
  window.close();
});

// Show saved count on Offline Library button
chrome.storage.local.get(['offlineLibraryIndex'], (data) => {
  const list = Array.isArray(data.offlineLibraryIndex) ? data.offlineLibraryIndex : [];
  if (list.length > 0) {
    openOfflineBtn.textContent = `Offline Library (${list.length})`;
  }
});
