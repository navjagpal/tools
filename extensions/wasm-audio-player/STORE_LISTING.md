# Chrome Web Store Listing Draft

Ready-to-paste metadata when publishing to the Chrome Web Store.

## Basic Info
- **Name:** WASM Audio Player for Stremio Web
- **Short Name:** WASM Audio Player
- **Category:** Accessibility or Fun / Productivity (Tools)
- **Language:** English

## Summary (132 chars max)
Play MKV/MP4 streams with AC-3, E-AC-3, DTS, and TrueHD audio locally in Chrome via WebAssembly — built for Stremio Web & ChromeOS.

## Detailed Description
Chrome does not natively decode Dolby Digital (AC-3), Dolby Digital Plus (E-AC-3), DTS, or TrueHD audio tracks, which often causes direct HTTPS streams on Stremio Web to play with no sound — especially on Chromebooks and laptops without a companion desktop app.

WASM Audio Player for Stremio Web solves this 100% locally in your browser using WebAssembly:

- Local WASM audio decoding for AC-3, E-AC-3 (DD+), DTS, and Dolby TrueHD (with automatic 5.1/7.1 downmixing)
- Hardware-accelerated video playback via Chrome WebCodecs (H.264, HEVC, VP9, AV1)
- Seamless integration with web.stremio.com — detects silent audio or unsupported codecs and lets you switch to the WASM player at your exact timestamp
- Built-in subtitle picker (OpenSubtitles v3) with language filtering, timing offset (-/+0.5s), size controls, and local .srt/.vtt drag-and-drop
- Live multi-track audio switching, HTTP Range seeking, playback speed, fullscreen, and keyboard shortcuts
- 100% client-side, open source, zero tracking, and no external server required

Note: This is an unofficial open-source companion player for direct HTTPS media streams and local video files. It does not include or provide media content and does not stream peer-to-peer torrents.

## Single Purpose Description (CWS Review Form)
Decode unsupported audio codecs (AC-3, E-AC-3, DTS, TrueHD) and MKV/MP4 containers locally in Chrome via WebAssembly for user-initiated media streams from Stremio Web or local files.

## Permission Justifications (CWS Review Form)
- **`host_permissions` (`https://*/*`, `http://*/*`):** Required so the local `chrome-extension://` player page can fetch user-selected HTTPS media files using HTTP Range requests across arbitrary media CDN domains without CORS failures, and fetch user-selected subtitle files from `opensubtitles-v3.strem.io` / `subs*.strem.io`. No data is collected or transmitted to any developer server.
- **`storage`:** Saves user preferences locally (auto-launch toggles and player volume) via `chrome.storage.sync`.
- **`tabs`:** Opens or reuses the extension's local `player.html` tab when the user launches a stream.
- **`contextMenus`:** Adds a "Play in WASM Audio Player" right-click menu item for direct video links and media elements.
- **Remote code:** None. All JavaScript and WebAssembly codec workers are statically bundled inside the extension package.
