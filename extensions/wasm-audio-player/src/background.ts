import { DEFAULT_SETTINGS, type OpenPlayerMessage, type RuntimeMessage } from './shared/types';

const CONTEXT_MENU_ID = 'stremio-wasm-play';

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.sync.get(Object.keys(DEFAULT_SETTINGS));
  const toSet: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) {
      toSet[k] = v;
    }
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.sync.set(toSet);
  }

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'Play in WASM Audio Player',
      contexts: ['link', 'video', 'audio'],
    });
  });
});

async function openPlayerTab(msg: OpenPlayerMessage): Promise<void> {
  const playerUrl = new URL(chrome.runtime.getURL('player.html'));
  playerUrl.searchParams.set('src', msg.url);
  if (msg.title) playerUrl.searchParams.set('title', msg.title);
  if (typeof msg.startTime === 'number' && msg.startTime > 0) {
    playerUrl.searchParams.set('t', msg.startTime.toFixed(2));
  }
  if (msg.subtitleUrl) playerUrl.searchParams.set('sub', msg.subtitleUrl);
  if (msg.mediaType) playerUrl.searchParams.set('mediaType', msg.mediaType);
  if (msg.videoId) playerUrl.searchParams.set('videoId', msg.videoId);
  if (msg.reason) playerUrl.searchParams.set('reason', msg.reason);

  // Reuse an existing player tab if one is already open, otherwise create a new tab
  const playerPrefix = chrome.runtime.getURL('player.html');
  const existingTabs = await chrome.tabs.query({});
  const existing = existingTabs.find((tab) => tab.url?.startsWith(playerPrefix));

  if (existing?.id !== undefined) {
    await chrome.tabs.update(existing.id, { url: playerUrl.toString(), active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
  } else {
    await chrome.tabs.create({ url: playerUrl.toString(), active: true });
  }
}

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  const targetUrl = info.srcUrl || info.linkUrl;
  if (!targetUrl) return;
  void openPlayerTab({
    type: 'OPEN_PLAYER',
    url: targetUrl,
    reason: 'context-menu',
  });
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message.type === 'OPEN_PLAYER') {
    void openPlayerTab(message)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  return false;
});
