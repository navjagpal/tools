# Privacy Policy — WASM Audio Player for Stremio Web

**Effective date:** December 2026

WASM Audio Player for Stremio Web is a 100% client-side Chrome extension. **We do not collect, store, sell, or transmit any personal data, browsing history, or analytics.**

## What data the extension accesses locally

1. **Settings (`chrome.storage.sync`):** Stores only your local extension preferences (auto-launch toggles and default player volume) inside your Chrome profile.
2. **Active stream URL & media ID (transient, in memory):** When you click "Open Player" (or auto-launch on silent audio) on `web.stremio.com` / `app.strem.io`, the extension passes the active stream URL, title, timestamp, and optional IMDb media ID to its local `player.html` tab. Nothing is logged or sent to any developer-controlled server.
3. **Direct media & subtitle fetches (user-initiated):**
   - Your browser fetches the video stream directly from the stream URL you chose, using HTTP Range requests, so audio can be decoded locally via WebAssembly.
   - When an IMDb media ID is present from Stremio Web, the player fetches matching subtitle listings directly from Stremio's public OpenSubtitles v3 addon (`https://opensubtitles-v3.strem.io`) and downloads only the subtitle track you select.

## Third-party servers & tracking

- Zero analytics, crash reporting, ads, or telemetry SDKs.
- Zero developer-hosted backend servers.
- Source code is publicly auditable in this repository.

## Contact

Questions or privacy concerns can be filed as a GitHub Issue on the repository.
