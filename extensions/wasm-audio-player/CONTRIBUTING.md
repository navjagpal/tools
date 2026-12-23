# Contributing

Contributions, bug reports, and device compatibility reports (especially ChromeOS models, hardware HEVC/AV1 behavior, and audio codec edge cases) are welcome!

## Local Development

```bash
npm install
npm run typecheck
npm test            # fast Node unit tests
npm run build       # minified production build -> dist/
npm run watch       # dev watch build with sourcemaps
```

Load `dist/` via `chrome://extensions` → **Developer mode** → **Load unpacked**.

## End-to-End Tests

The E2E suite ([tests/e2e.mjs](./tests/e2e.mjs)) generates real MKV files (E-AC-3 5.1, dual AC-3, DTS 5.1, TrueHD 5.1, AAC 2.0) with `ffmpeg`, serves them over a local CORS-less HTTP Range server, and verifies real decoding inside Chromium with the MV3 extension loaded.

Prerequisites:
- `ffmpeg` on `PATH`
- Playwright's Chromium binary: `npx playwright-core install chromium`

Run:
```bash
npm run test:e2e
```

## Packaging

```bash
npm run package
```

Creates `dist/wasm-audio-player-extension.zip` using POSIX forward-slash paths (required for ChromeOS / Linux / Chrome Web Store uploads) and bundles `LICENSE`, `THIRD_PARTY_NOTICES.md`, and `licenses/{MPL-2.0,LGPL-2.1}.txt`.

## Guidelines

- Keep all media decoding 100% client-side — no external proxy servers or telemetry.
- Ensure `npm run typecheck`, `npm test`, and `npm run test:e2e` pass before opening a PR.
- Keep Chrome Manifest V3 CSP compliance strict (no `eval`, no `blob:` workers, no remotely hosted code).
