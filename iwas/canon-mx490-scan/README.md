# Canon MX490 Wireless Scan (ChromeOS IWA)

Standalone Wi-Fi scanning **Isolated Web App (IWA)** for the **Canon PIXMA MX490** multifunction scanner on **ChromeOS** — powered by an **AssemblyScript WebAssembly** BJNP/Gen-5 protocol core and the Chrome **Direct Sockets API** (`UDPSocket` / `TCPSocket`).

- **Zero backend, zero drivers, zero Android/Linux container** — talks straight from ChromeOS to your Canon scanner over your local Wi-Fi network.
- **Zero runtime dependencies** — compact signed `.swbn` bundle (`mx490-scan.wasm` + UI).

## Why this exists

ChromeOS can already print to the Canon PIXMA MX490 over Wi-Fi using its built-in IPP/AirPrint discovery, **but ChromeOS cannot wirelessly scan from it**: the MX490 returns `404 Not Found` on `/eSCL/ScannerCapabilities` (Mopria/AirScan) and only exposes wireless scanning over Canon's proprietary **BJNP** protocol on UDP/TCP port `8612`.

Standard browser tabs cannot open raw UDP/TCP sockets to LAN devices, so this tool packages the Canon BJNP Gen-5 scanner stack as a ChromeOS **Isolated Web App (`.swbn`)** using Direct Sockets.

## Features

- **LAN Auto-Discovery & Direct IP Connect:** Automatically detects your Chromebook's active `/24` LAN subnet, probes the last-used scanner IP first, and sweeps UDP `8612` for Canon BJNP scanners.
- **Flatbed & ADF Scanning:** Supports **75 / 150 / 300 / 600 DPI**, **24-bit Color / 8-bit Grayscale**, **US Letter / A4 / 4" × 6"**, plus live WASM brightness & contrast adjustment.
- **Multi-Page Scan Tray:** Scan multiple sheets (Flatbed or ADF), preview and flip between pages, and export individual pages as **PNG** or **24-bit BMP**.
- **Device & Ink Telemetry:** Queries IEEE 1284 device ID and live **PG-245 (Black)** / **CL-246 (Color)** cartridge ink levels over BJNP UDP `8611`.
- **Built-in Demo Mode & Packet Log:** Test the full UI and WASM pipeline without physical hardware, or run a 5-step BJNP port `8611` / `8612` diagnostic probe.

## Supported Devices

- **Field-verified:** **Canon PIXMA MX490** (`USB PID 0x1787`, firmware `VER:4.050`) over Wi-Fi on ChromeOS.
- **Likely compatible:** Other Canon PIXMA Generation 4/5 BJNP multifunction scanners using the MP150 Gen-5 wire protocol on port `8612` (untested — PRs and test reports welcome!).

## Installing on ChromeOS

1. Download `canon-mx490-scan.swbn` from the [GitHub Releases](https://github.com/navjagpal/tools/releases) page (or build it locally below).
2. On your Chromebook, open `chrome://flags/#enable-isolated-web-app-dev-mode`, set it to **Enabled**, and restart ChromeOS.
   > **Multi-sign-in note:** ChromeOS only applies `chrome://flags` for the **device owner (primary profile)**, not secondary signed-in profiles.
3. Open `chrome://web-app-internals`.
4. Under **Isolated Web Apps → Install IWA from Signed Web Bundle**, click **Select file...** and choose `canon-mx490-scan.swbn`.
5. Open **Canon MX490 Wireless Scan** from the ChromeOS app launcher.
6. Click **Discover LAN** (or enter your scanner's LAN IP, e.g. `192.168.1.100`, and click **Connect**), place a document on the flatbed or ADF, and click **Scan Page**.

## Local Development & Building

Requires **Node.js 22+**.

```bash
cd iwas/canon-mx490-scan
npm install
npm run typecheck
npm test
npm run package
```

`npm run package` compiles `wasm/assembly/*.ts` → `build/mx490-scan.wasm`, bundles the IWA assets into `dist/iwa/`, and signs `dist/canon-mx490-scan.swbn` using an auto-generated local Ed25519 dev key (`.iwa-keys/ed25519-dev.pem`, gitignored) or the `IWA_SIGNING_KEY_PEM` environment variable.

## Node.js CLI (Desktop Testing)

You can also discover, probe, and scan directly from a laptop running Node 22+:

```bash
# Discover Canon BJNP scanners on your local Wi-Fi network
npm run cli -- discover

# Run 5-step BJNP diagnostic probe
npm run cli -- probe 192.168.1.100

# Scan a flatbed page at 150 DPI to a BMP file
npm run cli -- scan 192.168.1.100 --source flatbed --dpi 150 --out page1.bmp

# Run against the built-in virtual MX490 emulator (no hardware needed)
npm run cli -- scan 192.0.2.49 --mock --dpi 75 --out demo.bmp
```

## Troubleshooting

- **"Scanner busy or rejected BJNP session (`0x8502`)"**: If a previous scan was interrupted abruptly (e.g., Wi-Fi dropped mid-scan), press the physical **Stop** button on the Canon MX490 control panel (or power-cycle it) to clear its active scan session.
- **Discovery finds no scanners**: Make sure your Chromebook and Canon MX490 are on the same Wi-Fi subnet (not guest Wi-Fi / client isolation) and not routing LAN traffic through a full-tunnel VPN. You can always type the scanner's IP address directly (check **Setup → Device settings → LAN settings → Confirm LAN settings** on the MX490 LCD).
- **Direct Sockets unavailable**: Make sure you launched the installed **Isolated Web App** (`isolated-app://...`), not a regular `http://` or `file://` browser tab.

## License

MIT — see the repository [LICENSE](../../LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
