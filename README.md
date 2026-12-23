# tools

A collection of small, self-contained browser utilities, Chrome extensions, and Isolated Web Apps — built to make hardware and everyday tasks work directly in Chrome (especially on Chromebooks) without installing native desktop or mobile software.

**Live catalog:** https://navjagpal.github.io/tools/

## Inventory

### Web Apps (`apps/`)
| Tool | Description | Browser APIs | Live Link |
| --- | --- | --- | --- |
| [**Canon IVY 2 Print**](apps/ivy2-print/) | Print 2" × 3" ZINK sticker photos directly to a Canon IVY 2 / Zoemini 2 mini photo printer | Web Serial (Bluetooth RFCOMM), Canvas, PWA | [Launch](https://navjagpal.github.io/tools/apps/ivy2-print/) |

### Chrome Extensions (`extensions/`)
*Coming soon — packaged MV3 extensions released via prefixed tags (`<tool>-vX.Y.Z`).*

### Isolated Web Apps (`iwas/`)
*Coming soon — packaged `.swbn` Isolated Web Apps (e.g. local network device utilities) released via prefixed tags (`<tool>-vX.Y.Z`).*

### Standalone Projects
Larger tools with dedicated build pipelines live in their own repositories:
* [**Meshbook**](https://github.com/navjagpal/meshbook) — Unofficial ChromeOS MV3 + Go WASM Tailscale/Headscale VPN client

---

## Repo Layout & Conventions
* **`apps/<name>/`** — Static client-side web apps (zero backend). Deployed automatically to GitHub Pages under `/apps/<name>/` on every push to `main`. Each app has its own `manifest.webmanifest` (`start_url: "./"`, `scope: "./"`) so ChromeOS/Chrome can install it as an independent PWA.
* **`extensions/<name>/`** — Manifest V3 Chrome extensions.
* **`iwas/<name>/`** — Isolated Web Apps (`.swbn`).
* **Per-tool releases:** Tag `<tool-folder-name>-vX.Y.Z` (for example `canon-mx490-scan-v0.1.0`) to trigger `.github/workflows/release.yml` and attach a zip / `.swbn` to a GitHub Release.
* **Licensing:** Repo default is MIT ([LICENSE](LICENSE)). Any tool that ports or bundles third-party code keeps a local `THIRD_PARTY_NOTICES.md`.

## Local Development
Serve the repo root with any static HTTP server (Chrome treats `http://localhost` as a secure context automatically):

```bash
python -m http.server 8080
```

Then open `http://localhost:8080` for the catalog, or `http://localhost:8080/apps/ivy2-print/` directly.

## Running Tests
```bash
node --test apps/*/tests/*.test.mjs
```
