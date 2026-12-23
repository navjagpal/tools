#!/usr/bin/env node
/**
 * Canon PIXMA MX490 Wireless Scanner CLI
 *
 * Usage:
 *   node --experimental-strip-types scripts/mx490-scan-cli.mjs discover [--mock]
 *   node --experimental-strip-types scripts/mx490-scan-cli.mjs probe <ip> [--mock]
 *   node --experimental-strip-types scripts/mx490-scan-cli.mjs status <ip> [--mock]
 *   node --experimental-strip-types scripts/mx490-scan-cli.mjs scan <ip> [options]
 *
 * Scan options:
 *   --source flatbed|adf        Scan source (default: flatbed)
 *   --dpi 75|150|300|600        Resolution in DPI (default: 150)
 *   --color | --gray            Color mode (default: color)
 *   --paper letter|a4|photo4x6  Page size (default: letter)
 *   --out <file.bmp>            Output BMP file path (default: scan.bmp)
 *   --mock                      Use built-in virtual MX490 emulator (no hardware needed)
 *   --verbose                   Log BJNP TX/RX packets
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadMx490Wasm } from "../src/shared/wasm-core.ts";
import { Mx490ScannerClient } from "../src/shared/protocol.ts";
import { NodeBjnpTransport } from "../src/shared/node-transport.ts";
import { MockMx490Transport } from "../src/iwa/direct-sockets-transport.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, "..", "build", "mx490-scan.wasm");

function usage() {
  console.log(`Canon MX490 Wireless Scanner CLI

Commands:
  discover [--mock] [--verbose]
  probe <ip> [--mock] [--verbose]
  status <ip> [--mock] [--verbose]
  scan <ip> [--source flatbed|adf] [--dpi 75|150|300|600] [--color|--gray] [--paper letter|a4|photo4x6] [--out scan.bmp] [--mock] [--verbose]

Examples:
  npm run cli -- discover
  npm run cli -- probe 192.168.1.100
  npm run cli -- scan 192.168.1.100 --source flatbed --dpi 150 --out page1.bmp
  npm run cli -- scan 192.0.2.49 --mock --dpi 75 --out demo.bmp
`);
}

function getFlagValue(args, flag, fallback) {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    usage();
    return;
  }

  if (!fs.existsSync(WASM_PATH)) {
    console.error("Missing build/mx490-scan.wasm — run `npm run build:wasm` first.");
    process.exit(1);
  }

  const useMock = args.includes("--mock");
  const verbose = args.includes("--verbose");
  const wasm = await loadMx490Wasm(fs.readFileSync(WASM_PATH));
  const transport = useMock ? new MockMx490Transport(wasm, "192.0.2.49") : new NodeBjnpTransport();

  const logger = verbose
    ? (e) => console.error(`[${e.dir} ${e.proto}] ${e.endpoint} — ${e.summary}${e.hex ? ` | ${e.hex}` : ""}`)
    : undefined;

  const client = new Mx490ScannerClient(wasm, transport, logger);

  if (cmd === "discover") {
    console.log("Scanning LAN for Canon BJNP scanners (UDP 8612)...");
    const devices = await client.discover();
    if (devices.length === 0) {
      console.log("No Canon BJNP scanners responded.");
      return;
    }
    for (const d of devices) {
      console.log(`- ${d.manufacturer} ${d.model} @ ${d.ip} (MAC ${d.mac})`);
      if (d.ieee1284Id) console.log(`  ID: ${d.ieee1284Id}`);
    }
    return;
  }

  const ip = args[1] && !args[1].startsWith("-") ? args[1] : useMock ? "192.0.2.49" : "";
  if (!ip) {
    console.error(`Missing scanner IP address for '${cmd}'.`);
    usage();
    process.exit(1);
  }

  if (cmd === "probe") {
    const report = await client.probeHost(ip);
    console.log(`BJNP Probe Report for ${report.ip}:`);
    for (const [label, res] of [
      ["UDP 8611 Discover", report.udp8611Discover],
      ["UDP 8611 IEEE 1284 ID", report.udp8611Id],
      ["UDP 8611 Status/Ink", report.udp8611Status],
      ["UDP 8612 Scan Discover", report.udp8612Discover],
      ["TCP 8612 Scan Session", report.tcp8612ScanSession],
    ]) {
      console.log(`  ${res.ok ? "OK  " : "FAIL"}  ${label}: ${res.detail}`);
    }
    return;
  }

  if (cmd === "status") {
    const st = await client.getStatus(ip);
    console.log(`${st.manufacturer} ${st.model} (${st.ip}) — ${st.state}`);
    if (st.inks.length > 0) {
      console.log("Ink levels:", st.inks.map((i) => `${i.name}: ${i.level}%`).join(" | "));
    }
    if (st.ieee1284Id) console.log(`IEEE 1284: ${st.ieee1284Id}`);
    return;
  }

  if (cmd === "scan") {
    const source = getFlagValue(args, "--source", "flatbed") === "adf" ? "adf" : "flatbed";
    const dpiRaw = Number(getFlagValue(args, "--dpi", "150"));
    const dpi = [75, 150, 300, 600].includes(dpiRaw) ? dpiRaw : 150;
    const colorMode = args.includes("--gray") ? "grayscale" : "color";
    const paperRaw = getFlagValue(args, "--paper", "letter");
    const paperSize = ["letter", "a4", "photo4x6"].includes(paperRaw) ? paperRaw : "letter";
    const outPath = path.resolve(process.cwd(), getFlagValue(args, "--out", "scan.bmp"));

    console.log(`Scanning ${source} (${paperSize}, ${dpi} DPI, ${colorMode}) from ${ip}...`);
    const result = await client.scanPage(
      ip,
      { source, dpi, colorMode, paperSize },
      (pct, stage) => console.log(`[${String(pct).padStart(3)}%] ${stage}`)
    );

    fs.writeFileSync(outPath, result.bmp24);
    console.log(
      `Saved ${outPath} (${result.width}x${result.height}, ${Math.round(result.bmp24.length / 1024)} KB) in ${(
        result.durationMs / 1000
      ).toFixed(2)}s`
    );
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error("Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
