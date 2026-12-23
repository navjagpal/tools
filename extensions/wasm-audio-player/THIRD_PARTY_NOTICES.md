# Third-Party Licenses & Notices

This extension bundles the following open-source libraries. Full license texts
(`MPL-2.0.txt` and `LGPL-2.1.txt`) are included in the distributed `dist/licenses/`
folder at build time.

---

## 1. Mediabunny (`mediabunny`)

- **Author:** Vanilagy and contributors
- **Repository:** https://github.com/Vanilagy/mediabunny
- **License:** Mozilla Public License 2.0 (MPL-2.0)
- **Usage:** Unmodified container demuxing (Matroska/MKV, MP4, WebM) and WebCodecs / Web Audio sinks.

## 2. Mediabunny Audio Decoder Extensions

- **Packages:** `@mediabunny/ac3`, `@mediabunny/dts`, `@mediabunny/truehd`
- **Author:** Vanilagy and contributors
- **Repository:** https://github.com/Vanilagy/mediabunny
- **Wrapper License:** Mozilla Public License 2.0 (MPL-2.0)
- **Bundled FFmpeg WASM License:** GNU Lesser General Public License v2.1 or later (LGPL-2.1-or-later)

Each package ships a self-hosted Web Worker (`dist/workers/mediabunny-*.worker.js`) containing an LGPL-2.1-or-later WebAssembly build of FFmpeg's `libavcodec` / `libavutil` (`ac3`, `eac3`, `dca`, `truehd` — built with no GPL, v3, or nonfree components).

- **Upstream FFmpeg source & build provenance:** Documented in each package's `README.md` inside `node_modules/@mediabunny/{ac3,dts,truehd}/README.md` (FFmpeg commit `60a2818f76dcd1fee3155b1791304af104a0fc1b`, Emscripten 4.0.21).
- **Relinking / modification:** Because this extension is open source and ships the standalone worker bundles in `dist/workers/`, users may replace or rebuild any worker bundle using the upstream Emscripten build instructions and `npm run build`.

---

## Trademark Notice

This is an independent, unofficial open-source project. "Stremio" is a trademark of Smart Code OOD. This extension is not affiliated with, endorsed by, or sponsored by Stremio or Smart Code OOD.
