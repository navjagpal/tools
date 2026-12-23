// Bundles the standalone Canon MX490 Wireless Scan Isolated Web App into dist/iwa/

import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ROOT = import.meta.dirname;
const DIST_IWA = path.join(ROOT, "dist", "iwa");
const WASM_PATH = path.join(ROOT, "build", "mx490-scan.wasm");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Pure-Node RGBA PNG generator for crisp scanner icon assets (zero binary blobs in git).
 */
function generateScannerIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      const nx = x / size;
      const ny = y / size;

      const inFrame = nx > 0.16 && nx < 0.84 && ny > 0.14 && ny < 0.86;
      const inGlass = nx > 0.22 && nx < 0.78 && ny > 0.2 && ny < 0.8;
      const inScanBar = nx > 0.2 && nx < 0.8 && ny > 0.47 && ny < 0.53;
      const inGlow = nx > 0.22 && nx < 0.78 && ny > 0.43 && ny < 0.57;

      let r = 15, g = 23, b = 34;
      if (inScanBar) {
        r = 56; g = 189; b = 248; // bright cyan CIS scan beam
      } else if (inGlow) {
        r = 30; g = 88; b = 135;
      } else if (inGlass) {
        r = 232; g = 240; b = 248; // document glass
      } else if (inFrame) {
        r = 51; g = 65; b = 85; // scanner chassis
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function build() {
  if (!fs.existsSync(WASM_PATH)) {
    throw new Error(`Missing ${WASM_PATH}. Run "npm run build:wasm" first.`);
  }

  fs.rmSync(DIST_IWA, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST_IWA, ".well-known"), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(ROOT, "src", "iwa", "app.ts")],
    bundle: true,
    format: "esm",
    target: ["chrome125"],
    minify: true,
    outfile: path.join(DIST_IWA, "app.js"),
  });

  fs.copyFileSync(path.join(ROOT, "src", "iwa", "index.html"), path.join(DIST_IWA, "index.html"));
  fs.copyFileSync(path.join(ROOT, "src", "iwa", "styles.css"), path.join(DIST_IWA, "styles.css"));
  fs.copyFileSync(
    path.join(ROOT, "src", "iwa", "manifest.webmanifest"),
    path.join(DIST_IWA, ".well-known", "manifest.webmanifest")
  );
  fs.copyFileSync(WASM_PATH, path.join(DIST_IWA, "mx490-scan.wasm"));
  fs.writeFileSync(path.join(DIST_IWA, "icon-192.png"), generateScannerIconPng(192));
  fs.writeFileSync(path.join(DIST_IWA, "icon-512.png"), generateScannerIconPng(512));

  console.log("Built dist/iwa/ successfully.");
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
