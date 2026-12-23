# tools — Agent Guide

Public monorepo (`https://github.com/navjagpal/tools`) for small, self-contained browser utilities, Manifest V3 Chrome extensions, and Isolated Web Apps (IWAs) designed to run directly in Chrome/ChromeOS without installing native desktop or mobile software.

**Live catalog:** https://navjagpal.github.io/tools/

## How this repo differs from private `lab`
- **`lab` (`C:\Users\Nav\projects\lab`, private):** Exploratory incubator for prototypes, personal tools, private data workflows, and multi-service experiments.
- **`tools` (`C:\Users\Nav\projects\tools`, public, MIT):** Curated public home for small, zero-backend, general-purpose browser tools safe to share openly.
- **Standalone repos (e.g. `meshbook`):** Reserved for larger, flagship tools with heavy toolchains or dedicated Chrome Web Store pipelines.

## Directory Layout
- `index.html` + `assets/catalog.css` — Root catalog page listing all tools. Update when adding a tool.
- `apps/<name>/` — Static client-side web apps (zero backend, ideally zero build step). Auto-deployed to GitHub Pages at `/apps/<name>/`. Each app should include:
  - `manifest.webmanifest` with `"start_url": "./"` and `"scope": "./"` so ChromeOS installs it as an independent PWA.
  - `README.md` with usage & browser requirements.
  - `THIRD_PARTY_NOTICES.md` if porting or bundling external code.
  - `tests/*.test.mjs` (auto-run by `.github/workflows/pages.yml` via `node --test`).
- `extensions/<name>/` — Manifest V3 Chrome extensions.
- `iwas/<name>/` — Isolated Web Apps (`.swbn`).

## Hard Rules
- **Public repo hygiene:** Never commit personal IPs, credentials, API keys, private names, household notes, or personal photos.
- **Siloed tools:** Keep each tool self-contained under its own folder; no premature shared packages.
- **Git email:** Repo-local `user.email` is `15254853+navjagpal@users.noreply.github.com`.
- **Releases for extensions / IWAs:** Push a prefixed semver tag `<tool-folder-name>-vX.Y.Z` (e.g. `canon-mx490-scan-v0.1.0`) to trigger `.github/workflows/release.yml`, which zips the tool folder (plus any `dist/*.swbn` / `dist/*.zip`) into a GitHub Release.
- **Verify before pushing:** Run `node --test apps/*/tests/*.test.mjs` and confirm all links in `index.html` and `README.md` resolve cleanly.
