// Packages and signs dist/iwa/ into dist/canon-mx490-scan.swbn for ChromeOS Isolated Web Apps.
// Uses IWA_SIGNING_KEY_PEM env var if provided (e.g., CI secret), otherwise creates a local dev Ed25519 key.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BundleBuilder } from "wbn";
import {
  IntegrityBlockSigner,
  NodeCryptoSigningStrategy,
  WebBundleId,
  parsePemKey,
} from "wbn-sign";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_IWA = path.join(ROOT, "dist", "iwa");
const KEY_DIR = path.join(ROOT, ".iwa-keys");
const KEY_FILE = path.join(KEY_DIR, "ed25519-dev.pem");
const OUT_SWBN = path.join(ROOT, "dist", "canon-mx490-scan.swbn");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
};

function getSigningKey() {
  if (process.env.IWA_SIGNING_KEY_PEM) {
    return parsePemKey(Buffer.from(process.env.IWA_SIGNING_KEY_PEM, "utf8"));
  }
  fs.mkdirSync(KEY_DIR, { recursive: true });
  if (!fs.existsSync(KEY_FILE)) {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" });
    fs.writeFileSync(KEY_FILE, pem, { mode: 0o600 });
    console.log(`Generated local Ed25519 dev signing key: ${KEY_FILE}`);
  }
  return parsePemKey(fs.readFileSync(KEY_FILE));
}

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else out.push({ full, rel: path.relative(base, full).split(path.sep).join("/") });
  }
  return out;
}

async function main() {
  if (!fs.existsSync(DIST_IWA)) {
    throw new Error("dist/iwa/ not found. Run `npm run build` first.");
  }

  const privateKey = getSigningKey();
  const webBundleId = new WebBundleId(privateKey);
  const origin = webBundleId.serializeWithIsolatedWebAppOrigin();

  const builder = new BundleBuilder();
  const files = walkFiles(DIST_IWA);

  const csp =
    "base-uri 'none'; default-src 'self'; object-src 'none'; " +
    "connect-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; " +
    "img-src 'self' blob: data:; style-src 'self';";

  for (const { full, rel } of files) {
    const ext = path.extname(rel).toLowerCase();
    const headers = {
      "Content-Type": MIME_MAP[ext] || "application/octet-stream",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": csp,
      "Permissions-Policy":
        "direct-sockets=(self), direct-sockets-private=(self), direct-sockets-multicast=(self), local-network=(self)",
    };

    const body = fs.readFileSync(full);
    builder.addExchange(`${origin}${rel}`, 200, headers, body);
    if (rel === "index.html") {
      builder.addExchange(origin, 200, headers, body);
    }
  }

  const unsignedBundle = builder.createBundle();
  const signer = new IntegrityBlockSigner(unsignedBundle, webBundleId.serialize(), [
    new NodeCryptoSigningStrategy(privateKey),
  ]);
  const { signedWebBundle } = await signer.sign();

  fs.writeFileSync(OUT_SWBN, signedWebBundle);
  console.log(`Signed IWA bundle: ${OUT_SWBN} (${(signedWebBundle.length / 1024).toFixed(1)} KB)`);
  console.log(`IWA Origin: ${origin}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
