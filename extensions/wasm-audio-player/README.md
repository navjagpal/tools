# WASM Audio Player for Stremio Web

An open-source, 100% client-side Manifest V3 Chrome Extension that plays **MKV / MP4** media streams with **AC-3 (Dolby Digital)**, **E-AC-3 (Dolby Digital Plus)**, **DTS**, and **Dolby TrueHD** audio locally in Chrome using WebAssembly — **no Android app, no Linux container, and no remote transcoding server required**.

Built for **[web.stremio.com](https://web.stremio.com)** on **Chromebooks (ChromeOS)** and desktop Chrome.

> **Unofficial project:** Not affiliated with or endorsed by Stremio / Smart Code OOD. Does not provide media content or stream P2P torrents — works with direct HTTPS streams and local files.

## Features

- **Local WASM audio decoding:** Decodes **AC-3**, **E-AC-3 (DD+)**, **DTS**, and **TrueHD** in self-hosted MV3 Web Workers with automatic 5.1/7.1 → stereo downmixing, **Night Mode (Dialogue Boost)**, and up to **200% volume boost**.
- **Hardware-accelerated video:** Demuxes MKV/MP4/WebM via HTTP Range requests (`mediabunny`) and feeds video directly to Chrome's WebCodecs hardware decoder (H.264, HEVC, VP9, AV1).
- **Minimal install-time permissions & zero-server CORS bypass:** Install-time host permissions are limited to `opensubtitles-v3.strem.io` and `*.strem.io`. Access to external stream hosts is requested on demand via Chrome **`optional_host_permissions`** (per host, or an optional revocable toggle in the popup for redirecting CDNs) — zero proxy servers or telemetry.
- **Seamless Stremio Web handoff:** Detects active direct streams on `web.stremio.com` / `app.strem.io`, flags silent audio or unsupported codecs automatically, hands off at your exact timestamp, and adds a **Next Episode** button for TV series.
- **Embedded MKV + OpenSubtitles v3 + Custom Addons:** Extracts embedded MKV text subtitles (`SRT` / `ASS` / `WebVTT`) directly from the stream, fetches online subtitles from OpenSubtitles v3 plus any user-configured Stremio subtitle addons, ranks best release-name matches at the top, supports auto-selecting your preferred language, sync offset (`-0.5s` / `+0.5s`), styling (size, position, background, color), and `.srt`/`.vtt` drag-and-drop.
- **Chromebook-ready UX:** Screen Wake Lock (prevents display sleep during playback), Media Session API (hardware media keys), automatic Resume Position + "Start over" toast, Picture-in-Picture, **Stats for Nerds** diagnostics overlay, Retry Stream error recovery, and live audio track switching.
- **Offline Library + Compact Re-encode:** Save streams directly to Chrome's Origin Private File System (OPFS) for 100% offline flight playback — either **Original Quality (Fast)** or **Compact 720p / 1080p MP4** (hardware WebCodecs video + WASM audio downmixed to stereo) with bundled subtitles and optional Export to Chromebook Files.

## Install in Dev Mode (Unpacked)

### Desktop Chrome (Windows / macOS / Linux)
```bash
npm install
npm run build
```
1. Open **`chrome://extensions`**.
2. Toggle **Developer mode** ON (top right).
3. Click **Load unpacked** and select the **`dist/`** folder.
4. Open **[web.stremio.com](https://web.stremio.com)** and play any direct HTTPS stream.

### Chromebook (ChromeOS)
Download `wasm-audio-player-extension.zip` from the latest [GitHub Release](https://github.com/navjagpal/tools/releases) (or build locally with `npm run package`), then:
1. Extract `wasm-audio-player-extension.zip` into a folder in the Chromebook **Files** app.
2. Open **`chrome://extensions`** → toggle **Developer mode** ON → **Load unpacked** → pick the extracted folder containing `manifest.json`.
3. Open **[web.stremio.com](https://web.stremio.com)** and click **Open Player** in the top-right pill (or let auto-launch take over if Chrome plays silently).

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` / `K` | Play / Pause |
| `←` / `→` | Seek -10s / +10s (`Shift` for ±30s) |
| `↑` / `↓` | Volume up / down |
| `M` | Mute / Unmute |
| `N` | Toggle Night Mode (Dialogue Boost) |
| `F` or Double-click | Toggle Fullscreen |
| `P` | Toggle Picture-in-Picture |
| `I` | Toggle Stats for Nerds diagnostics |
| `C` | Toggle Subtitles / open CC menu |
| `G` / `H` | Subtitle sync -0.5s / +0.5s |
| `Esc` | Close menus / Stats overlay |

## Architecture

```text
src/
├── background.ts           MV3 service worker (tab handoff, context menu, default settings)
├── content.ts              web.stremio.com stream/silent-audio detector & floating pill
├── player.ts               Player UI controller (controls, audio tracks, OpenSubtitles menu)
├── popup.ts                Extension toolbar popup (settings, active stream, URL launcher)
├── engine/
│   ├── wasm-player.ts      Mediabunny + @mediabunny/{ac3,dts,truehd} + Web Audio clock engine
│   ├── opensubtitles.ts    Stremio OpenSubtitles v3 API client & language grouping
│   └── subtitles.ts        SRT & WebVTT parser and offset cue lookup
└── shared/
    ├── types.ts            Cross-script message & settings types
    ├── stremio-hash.ts     Stremio Web #/player/ hash URL parser
    └── format.ts           Codec, channel, and timestamp formatters
```

## Development & Testing

```bash
npm run typecheck   # TypeScript strict check
npm test            # Fast Node unit tests (parsers, grouping, formatters)
npm run build       # Minified production build -> dist/
npm run watch       # Dev watch build with sourcemaps
npm run package     # Build + POSIX-path zip -> dist/wasm-audio-player-extension.zip
npm run test:e2e    # 11 real-Chrome MV3 E2E tests (requires ffmpeg + Playwright Chromium)
```

## Privacy & Licensing

- **Privacy:** 100% client-side, zero analytics, zero external servers. See [PRIVACY.md](./PRIVACY.md).
- **Project License:** [MIT](./LICENSE).
- **Third-Party Notices:** Bundles `mediabunny` (MPL-2.0) and `@mediabunny/{ac3,dts,truehd}` (MPL-2.0 wrapper + LGPL-2.1-or-later FFmpeg WASM decoders). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
- **Publishing:** See [STORE_LISTING.md](./STORE_LISTING.md) and [CONTRIBUTING.md](./CONTRIBUTING.md).
