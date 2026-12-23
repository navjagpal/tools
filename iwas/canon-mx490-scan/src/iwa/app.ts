// Standalone UI controller for Canon PIXMA MX490 Wireless Scanner ChromeOS IWA
// Strictly Trusted-Types-compliant (zero innerHTML usage).

import { loadMx490Wasm, type Mx490ScanWasm } from "../shared/wasm-core.ts";
import {
  Mx490ScannerClient,
  type PacketLogEntry,
  type ScanPageResult,
} from "../shared/protocol.ts";
import {
  DirectSocketsTransport,
  isDirectSocketsSupported,
  MockMx490Transport,
} from "./direct-sockets-transport.ts";

interface SavedScanPage {
  id: number;
  label: string;
  result: ScanPageResult;
}

let wasm: Mx490ScanWasm;
let client: Mx490ScannerClient;
let demoMode = false;
let scanCounter = 0;
let activeScanId: number | null = null;
const scannedPages: SavedScanPage[] = [];
const logs: PacketLogEntry[] = [];

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts?: { className?: string; text?: string },
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts?.className) node.className = opts.className;
  if (opts?.text !== undefined) node.textContent = opts.text;
  for (const child of children) node.append(child);
  return node;
}

function appendLog(entry: PacketLogEntry): void {
  logs.push(entry);
  if (logs.length > 250) logs.shift();
  renderLogs();
}

function renderLogs(): void {
  const box = $<HTMLPreElement>("packet-log");
  box.textContent = logs
    .map((l) => {
      const t = new Date(l.ts).toISOString().slice(11, 23);
      return `[${t}] ${l.dir.padEnd(4)} ${l.proto.padEnd(4)} ${l.endpoint} — ${l.summary}${l.hex ? `\n    ${l.hex}` : ""}`;
    })
    .join("\n");
  box.scrollTop = box.scrollHeight;
}

function getScannerIp(): string {
  return $<HTMLInputElement>("scanner-ip").value.trim();
}

function setBanner(msg: string, kind: "info" | "ok" | "warn" | "err" = "info"): void {
  const b = $<HTMLDivElement>("status-banner");
  b.textContent = msg;
  b.className = `banner banner-${kind}`;
}

function rebuildClient(): void {
  const transport = demoMode
    ? new MockMx490Transport(wasm, getScannerIp() || "192.0.2.49")
    : new DirectSocketsTransport(getScannerIp, (msg) =>
        appendLog({ ts: Date.now(), dir: "INFO", proto: "UDP", endpoint: "discover", summary: msg })
      );
  client = new Mx490ScannerClient(wasm, transport, appendLog);
}

function drawRgbaToCanvas(canvas: HTMLCanvasElement, rgba: Uint8Array, width: number, height: number): void {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const copy = new Uint8ClampedArray(rgba.length);
  copy.set(rgba);
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
}

function getActivePage(): SavedScanPage | null {
  if (activeScanId === null) return null;
  return scannedPages.find((p) => p.id === activeScanId) ?? null;
}

function renderScanTray(): void {
  const tray = $<HTMLDivElement>("scan-tray");
  if (scannedPages.length === 0) {
    tray.replaceChildren(el("p", { className: "muted", text: "Scanned pages appear here so you can review or save each page." }));
    $<HTMLButtonElement>("btn-download-png").disabled = true;
    $<HTMLButtonElement>("btn-download-bmp").disabled = true;
    $<HTMLButtonElement>("btn-clear-tray").disabled = true;
    return;
  }

  $<HTMLButtonElement>("btn-clear-tray").disabled = false;
  const items = scannedPages.map((page) => {
    const isSelected = page.id === activeScanId;
    const selectBtn = el("button", {
      className: `tray-item${isSelected ? " active" : ""}`,
      text: `${page.label} (${page.result.width}×${page.result.height} @ ${page.result.dpi} DPI)`,
    });
    selectBtn.addEventListener("click", () => selectScanPage(page.id));
    return selectBtn;
  });
  tray.replaceChildren(...items);
}

function selectScanPage(id: number): void {
  activeScanId = id;
  const page = getActivePage();
  if (!page) return;
  drawRgbaToCanvas($<HTMLCanvasElement>("scan-preview"), page.result.rgba, page.result.width, page.result.height);
  $<HTMLSpanElement>("scan-meta").textContent =
    `${page.label} — ${page.result.width}×${page.result.height} px @ ${page.result.dpi} DPI (${Math.round(page.result.rawBytesReceived / 1024)} KB in ${Math.round(page.result.durationMs)} ms)`;
  $<HTMLButtonElement>("btn-download-png").disabled = false;
  $<HTMLButtonElement>("btn-download-bmp").disabled = false;
  renderScanTray();
}

async function handleDiscover(): Promise<void> {
  if (!client) return;
  setBanner("Scanning local Wi-Fi for Canon MX490 (BJNP UDP 8612)...", "info");
  try {
    const devices = await client.discover("255.255.255.255", 2500);
    const list = $<HTMLDivElement>("discovered-list");
    if (devices.length === 0) {
      list.replaceChildren(
        el("p", {
          className: "muted",
          text: "No BJNP scanners responded. Enter your scanner's IP above (check Setup → Device Settings → LAN Settings on the MX490 LCD).",
        })
      );
      setBanner("No scanners responded — enter your MX490 IP address directly.", "warn");
      return;
    }

    const cards = devices.map((d) => {
      const btn = el("button", { className: "btn btn-sm", text: "Use Scanner" });
      btn.addEventListener("click", () => {
        $<HTMLInputElement>("scanner-ip").value = d.ip;
        localStorage.setItem("mx490_scan_ip", d.ip);
        void handleStatus();
      });

      return el(
        "div",
        { className: "device-card" },
        el(
          "div",
          undefined,
          el("strong", { text: `${d.manufacturer} ${d.model}` }),
          el("div", { className: "muted", text: `${d.ip} • MAC ${d.mac} • BJNP Scan (8612): OK` })
        ),
        btn
      );
    });
    list.replaceChildren(...cards);

    $<HTMLInputElement>("scanner-ip").value = devices[0].ip;
    localStorage.setItem("mx490_scan_ip", devices[0].ip);
    setBanner(`Found ${devices[0].manufacturer} ${devices[0].model} at ${devices[0].ip}`, "ok");
    await handleStatus();
  } catch (err) {
    setBanner(`Discovery failed: ${err instanceof Error ? err.message : String(err)}`, "err");
  }
}

async function handleStatus(): Promise<void> {
  if (!client) return;
  const ip = getScannerIp();
  if (!ip) {
    setBanner("Click Discover LAN or enter your Canon MX490 IP address first.", "warn");
    return;
  }
  localStorage.setItem("mx490_scan_ip", ip);
  setBanner(`Connecting to ${ip} via BJNP...`, "info");

  try {
    const st = await client.getStatus(ip);
    $<HTMLDivElement>("device-summary").replaceChildren(
      el("div", { className: "kv" }, el("span", { text: "Model" }), el("strong", { text: `${st.manufacturer} ${st.model}` })),
      el("div", { className: "kv" }, el("span", { text: "IP Address" }), el("code", { text: st.ip })),
      el("div", { className: "kv" }, el("span", { text: "State" }), el("span", { className: "pill pill-ok", text: st.state })),
      el("div", { className: "kv" }, el("span", { text: "IEEE 1284 ID" }), el("code", { className: "wrap", text: st.ieee1284Id || "—" }))
    );

    const inkContainer = $<HTMLDivElement>("ink-levels");
    if (st.inks.length === 0) {
      inkContainer.replaceChildren(el("p", { className: "muted", text: "No ink telemetry reported." }));
    } else {
      const inkNodes = st.inks.map((ink) => {
        const num = parseInt(ink.level, 10);
        const pct = Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 50;
        const fill = el("div", { className: "ink-fill" });
        fill.style.width = `${pct}%`;
        fill.style.background = ink.code.includes("BK")
          ? "#222"
          : "linear-gradient(90deg,#00aeef,#ec008c,#f2c800)";

        return el(
          "div",
          { className: "ink-row" },
          el(
            "div",
            { className: "ink-label" },
            el("span", { text: ink.name }),
            el("span", { text: `${ink.level}${Number.isFinite(num) ? "%" : ""}` })
          ),
          el("div", { className: "ink-bar" }, fill)
        );
      });
      inkContainer.replaceChildren(...inkNodes);
    }
    setBanner(`Connected to ${st.manufacturer} ${st.model} at ${ip} (${st.state})`, "ok");
  } catch (err) {
    setBanner(`Connection error: ${err instanceof Error ? err.message : String(err)}`, "err");
  }
}

async function handleScan(): Promise<void> {
  if (!client) return;
  const ip = getScannerIp();
  if (!ip) {
    setBanner("Click Discover LAN or enter your Canon MX490 IP address first.", "warn");
    return;
  }

  const scanBtn = $<HTMLButtonElement>("btn-scan-now");
  scanBtn.disabled = true;

  const source = $<HTMLSelectElement>("scan-source").value as "flatbed" | "adf";
  const dpi = parseInt($<HTMLSelectElement>("scan-dpi").value, 10) as 75 | 150 | 300 | 600;
  const colorMode = $<HTMLSelectElement>("scan-color").value as "color" | "grayscale";
  const paperSize = $<HTMLSelectElement>("scan-paper").value as "letter" | "a4" | "photo4x6";
  const brightness = parseInt($<HTMLInputElement>("scan-brightness").value, 10);
  const contrast = parseInt($<HTMLInputElement>("scan-contrast").value, 10);

  const progress = $<HTMLProgressElement>("scan-progress");
  const statusEl = $<HTMLDivElement>("scan-status");

  try {
    const result = await client.scanPage(
      ip,
      { source, dpi, colorMode, paperSize, brightness, contrast },
      (pct, stage) => {
        progress.value = pct;
        statusEl.textContent = stage;
      }
    );

    const id = ++scanCounter;
    scannedPages.push({ id, label: `Page ${id}`, result });
    selectScanPage(id);
    setBanner(`Scanned Page ${id} from ${source.toUpperCase()} (${result.width}×${result.height} @ ${result.dpi} DPI)`, "ok");
  } catch (err) {
    setBanner(`Scan failed: ${err instanceof Error ? err.message : String(err)}`, "err");
  } finally {
    scanBtn.disabled = false;
  }
}

async function handleProbe(): Promise<void> {
  if (!client) return;
  const ip = getScannerIp();
  if (!ip) {
    setBanner("Enter your Canon MX490 IP address first.", "warn");
    return;
  }
  setBanner(`Probing BJNP endpoints on ${ip}...`, "info");
  const report = await client.probeHost(ip);
  const rows: Array<[string, { ok: boolean; detail: string }]> = [
    ["UDP 8611 — BJNP Device Discover", report.udp8611Discover],
    ["UDP 8611 — IEEE 1284 Device ID", report.udp8611Id],
    ["UDP 8611 — Device & Ink Status", report.udp8611Status],
    ["UDP 8612 — BJNP Scanner Discover", report.udp8612Discover],
    ["TCP 8612 — Scanner Session Handshake", report.tcp8612ScanSession],
  ];

  const probeNodes = rows.map(([name, r]) =>
    el(
      "div",
      { className: "probe-row" },
      el("span", { text: name }),
      el("span", { className: `pill ${r.ok ? "pill-ok" : "pill-err"}`, text: r.ok ? "PASS" : "FAIL" }),
      el("code", { text: r.detail })
    )
  );
  $<HTMLDivElement>("probe-results").replaceChildren(...probeNodes);
  setBanner(`Probe completed for ${ip}`, "ok");
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function bindUiListeners(): void {
  document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $(btn.dataset.tab!).classList.add("active");
    });
  });

  $<HTMLInputElement>("demo-toggle").addEventListener("change", (e) => {
    demoMode = (e.target as HTMLInputElement).checked;
    if (demoMode && !getScannerIp()) {
      $<HTMLInputElement>("scanner-ip").value = "192.0.2.49";
    }
    rebuildClient();
    setBanner(demoMode ? "Switched to Virtual MX490 Demo Mode." : "Switched to Live Wi-Fi Direct Sockets Mode.", "info");
  });

  $<HTMLButtonElement>("btn-discover").addEventListener("click", () => void handleDiscover());
  $<HTMLButtonElement>("btn-status").addEventListener("click", () => void handleStatus());
  $<HTMLButtonElement>("btn-scan-now").addEventListener("click", () => void handleScan());
  $<HTMLButtonElement>("btn-probe").addEventListener("click", () => void handleProbe());

  $<HTMLButtonElement>("btn-download-png").addEventListener("click", () => {
    const page = getActivePage();
    if (!page) return;
    $<HTMLCanvasElement>("scan-preview").toBlob((blob) => {
      if (blob) downloadBlob(blob, `mx490-scan-p${page.id}-${Date.now()}.png`);
    }, "image/png");
  });

  $<HTMLButtonElement>("btn-download-bmp").addEventListener("click", () => {
    const page = getActivePage();
    if (!page) return;
    downloadBlob(
      new Blob([page.result.bmp24 as BlobPart], { type: "image/bmp" }),
      `mx490-scan-p${page.id}-${Date.now()}.bmp`
    );
  });

  $<HTMLButtonElement>("btn-clear-tray").addEventListener("click", () => {
    scannedPages.length = 0;
    activeScanId = null;
    const canvas = $<HTMLCanvasElement>("scan-preview");
    canvas.width = 0;
    canvas.height = 0;
    $<HTMLSpanElement>("scan-meta").textContent = "No scan captured yet";
    renderScanTray();
  });

  $<HTMLButtonElement>("btn-copy-log").addEventListener("click", () => {
    void navigator.clipboard.writeText($<HTMLPreElement>("packet-log").textContent || "");
    setBanner("Copied packet log to clipboard.", "ok");
  });
}

async function main(): Promise<void> {
  bindUiListeners();
  renderScanTray();

  try {
    const savedIp = localStorage.getItem("mx490_scan_ip") || "";
    if (savedIp) $<HTMLInputElement>("scanner-ip").value = savedIp;

    wasm = await loadMx490Wasm("./mx490-scan.wasm");
    $<HTMLSpanElement>("wasm-pill").textContent = `WASM v${wasm.getVersion()}`;

    const socketsReady = isDirectSocketsSupported();
    demoMode = !socketsReady;
    $<HTMLInputElement>("demo-toggle").checked = demoMode;
    if (!socketsReady) {
      if (!getScannerIp()) $<HTMLInputElement>("scanner-ip").value = "192.0.2.49";
      setBanner(
        "Direct Sockets API not detected — running in Virtual MX490 Demo Mode. Install as a ChromeOS IWA (.swbn) for live Wi-Fi scanning.",
        "warn"
      );
    } else {
      setBanner(
        savedIp
          ? `Direct Sockets ready. Click Start Wireless Scan or Discover LAN.`
          : "Direct Sockets ready. Click Discover LAN to find your Canon MX490 automatically.",
        "ok"
      );
    }

    rebuildClient();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setBanner(`Startup error: ${msg}`, "err");
    appendLog({ ts: Date.now(), dir: "ERR", proto: "WASM", endpoint: "startup", summary: msg });
  }
}

void main();
