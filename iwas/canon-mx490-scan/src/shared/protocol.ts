// Transport-agnostic Canon PIXMA MX490 Wireless Scanner BJNP Protocol Client.
// Works identically over ChromeOS Isolated Web App Direct Sockets and Node.js sockets.

import {
  BJNP_CMD_TCP_REQ,
  BJNP_CMD_TCP_SEND,
  BJNP_CMD_UDP_CLOSE,
  BJNP_CMD_UDP_DISCOVER,
  BJNP_CMD_UDP_GET_ID,
  BJNP_CMD_UDP_GET_STATUS,
  BJNP_DEV_PRINT_CMD,
  BJNP_DEV_SCAN_CMD,
  BJNP_HEADER_LEN,
  BJNP_PORT_SCAN,
  BJNP_PORT_STATUS,
  Mx490ScanWasm,
  SCAN_CMD_ABORT_SESSION,
  SCAN_CMD_GET_STATUS,
  SCAN_CMD_START_SCAN,
  SCAN_CMD_START_SESSION,
} from "./wasm-core.ts";

export interface BjnpTcpConnection {
  write(data: Uint8Array): Promise<void>;
  read(minBytes: number, timeoutMs?: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface BjnpTransport {
  udpExchange(host: string, port: number, packet: Uint8Array, timeoutMs?: number): Promise<Uint8Array>;
  udpDiscover?(
    broadcastAddress: string,
    port: number,
    packet: Uint8Array,
    timeoutMs?: number
  ): Promise<Array<{ remoteAddress: string; data: Uint8Array }>>;
  tcpConnect(host: string, port: number, timeoutMs?: number): Promise<BjnpTcpConnection>;
}

export interface PacketLogEntry {
  ts: number;
  dir: "TX" | "RX" | "INFO" | "ERR";
  proto: "UDP" | "TCP" | "WASM";
  endpoint: string;
  summary: string;
  hex?: string;
}

export type PacketLogger = (entry: PacketLogEntry) => void;

export interface DiscoveredScanner {
  ip: string;
  mac: string;
  manufacturer: string;
  model: string;
  ieee1284Id: string;
  scanPortOpen: boolean;
}

export interface InkLevel {
  name: string;
  code: string;
  level: string;
}

export interface DeviceStatus {
  ip: string;
  ieee1284Id: string;
  manufacturer: string;
  model: string;
  rawStatusXml: string;
  state: string;
  inks: InkLevel[];
}

export interface ScanJobOptions {
  source: "flatbed" | "adf";
  dpi: 75 | 150 | 300 | 600;
  colorMode: "color" | "grayscale";
  paperSize: "letter" | "a4" | "photo4x6";
  brightness?: number;
  contrast?: number;
  cisLineShift?: number;
}

export interface ScanPageResult {
  width: number;
  height: number;
  dpi: number;
  colorMode: "color" | "grayscale";
  rgba: Uint8Array;
  bmp24: Uint8Array;
  rawBytesReceived: number;
  durationMs: number;
}

export interface ProbeReport {
  ip: string;
  udp8611Discover: { ok: boolean; detail: string };
  udp8611Id: { ok: boolean; detail: string };
  udp8611Status: { ok: boolean; detail: string };
  udp8612Discover: { ok: boolean; detail: string };
  tcp8612ScanSession: { ok: boolean; detail: string };
}

const textDecoder = new TextDecoder("utf-8", { fatal: false });
const textEncoder = new TextEncoder();

export function toHexPreview(bytes: Uint8Array, maxBytes = 28): string {
  const slice = bytes.subarray(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join(" ");
  return bytes.length > maxBytes ? `${hex} ... (${bytes.length} B)` : `${hex} (${bytes.length} B)`;
}

export function parseIeee1284Id(raw: Uint8Array): {
  rawString: string;
  manufacturer: string;
  model: string;
} {
  let start = 0;
  if (raw.length >= 2) {
    const maybeLen = (raw[0] << 8) | raw[1];
    if (maybeLen > 0 && maybeLen <= raw.length) start = 2;
  }
  const rawString = textDecoder.decode(raw.subarray(start)).replace(/\0+$/g, "").trim();
  const pairs = new Map<string, string>();
  for (const part of rawString.split(";")) {
    const idx = part.indexOf(":");
    if (idx > 0) {
      pairs.set(part.slice(0, idx).trim().toUpperCase(), part.slice(idx + 1).trim());
    }
  }
  return {
    rawString,
    manufacturer: pairs.get("MFG") || pairs.get("MANUFACTURER") || "Canon",
    model: pairs.get("MDL") || pairs.get("MODEL") || pairs.get("DES") || "Canon PIXMA",
  };
}

export function parseCanonStatus(rawPayload: Uint8Array): {
  rawText: string;
  state: string;
  inks: InkLevel[];
} {
  let start = 0;
  if (rawPayload.length >= 2) {
    const maybeLen = (rawPayload[0] << 8) | rawPayload[1];
    if (maybeLen > 0 && maybeLen <= rawPayload.length) start = 2;
  }
  const rawText = textDecoder.decode(rawPayload.subarray(start)).replace(/\0+$/g, "").trim();
  const inks: InkLevel[] = [];

  const cirMatch = rawText.match(/CIR:([^;]+)/i);
  if (cirMatch) {
    for (const item of cirMatch[1].split(",")) {
      const [code, val] = item.split("=").map((s) => s.trim());
      if (code && val) {
        const num = parseInt(val, 10);
        const normalizedLevel = Number.isFinite(num) ? String(num) : val;
        const name =
          code === "BK" || code === "PGBK"
            ? "Black (PG-245)"
            : code === "CL" || code === "C"
            ? "Color (CL-246)"
            : code;
        inks.push({ code, name, level: normalizedLevel });
      }
    }
  }

  let state = "Ready";
  if (/DBS:SC|SCANNING/i.test(rawText)) state = "Scanning";
  else if (/DBS:PR|DJS:WP|DeviceBusy|PRINTING/i.test(rawText)) state = "Busy";
  else if (/DBS:ER|ERROR|JAM|OUT/i.test(rawText)) state = "Attention Required";
  else if (/DBS:SL|SLEEP/i.test(rawText)) state = "Standby";
  else if (!rawText) state = "Online";

  return { rawText, state, inks };
}

export function buildCanonScanXml(operation: "StartJob" | "ModeShift" | "EndJob", jobId = "00000001"): Uint8Array {
  if (operation === "ModeShift") {
    const xml =
      `<?xml version="1.0" encoding="utf-8" ?>` +
      `<cmd xmlns:ivec="http://www.canon.com/ns/cmd/2008/07/common/" ` +
      `xmlns:vcn="http://www.canon.com/ns/cmd/2008/07/canon/">` +
      `<ivec:contents>` +
      `<ivec:operation>VendorCmd</ivec:operation>` +
      `<ivec:param_set servicetype="scan">` +
      `<ivec:jobID>${jobId}</ivec:jobID>` +
      `<vcn:ijoperation>ModeShift</vcn:ijoperation>` +
      `<vcn:ijmode>1</vcn:ijmode>` +
      `</ivec:param_set>` +
      `</ivec:contents>` +
      `</cmd>`;
    return textEncoder.encode(xml);
  }

  const bidiTag = operation === "StartJob" ? "<ivec:bidi>1</ivec:bidi>" : "";
  const xml =
    `<?xml version="1.0" encoding="utf-8" ?>` +
    `<cmd xmlns:ivec="http://www.canon.com/ns/cmd/2008/07/common/">` +
    `<ivec:contents>` +
    `<ivec:operation>${operation}</ivec:operation>` +
    `<ivec:param_set servicetype="scan">` +
    `<ivec:jobID>${jobId}</ivec:jobID>` +
    bidiTag +
    `</ivec:param_set>` +
    `</ivec:contents>` +
    `</cmd>`;
  return textEncoder.encode(xml);
}

export function getScanDimensionsPx(
  paperSize: "letter" | "a4" | "photo4x6",
  dpi: number
): { width: number; height: number } {
  const inches: Record<string, [number, number]> = {
    letter: [8.5, 11.0],
    a4: [8.27, 11.69],
    photo4x6: [4.0, 6.0],
  };
  const [wIn, hIn] = inches[paperSize] ?? inches.letter;
  // Width must be a multiple of 32 pixels for Canon PIXMA Gen 2-5 hardware
  const width = Math.floor((wIn * dpi) / 32) * 32;
  const height = Math.floor(hIn * dpi);
  return { width, height };
}

export class Mx490ScannerClient {
  private seqNo = 1;
  private readonly wasm: Mx490ScanWasm;
  private readonly transport: BjnpTransport;
  private readonly log: PacketLogger;

  constructor(wasm: Mx490ScanWasm, transport: BjnpTransport, logger?: PacketLogger) {
    this.wasm = wasm;
    this.transport = transport;
    this.log = logger ?? (() => {});
  }

  private nextSeq(): number {
    this.seqNo = (this.seqNo + 1) & 0xffff;
    if (this.seqNo === 0) this.seqNo = 1;
    return this.seqNo;
  }

  private async udpRpc(
    ip: string,
    port: number,
    devType: number,
    cmdCode: number,
    sessionId = 0,
    payload?: Uint8Array,
    timeoutMs = 2500
  ) {
    const seq = this.nextSeq();
    const pkt = this.wasm.buildBjnpPacket(devType, cmdCode, seq, sessionId, payload);
    this.log({
      ts: Date.now(),
      dir: "TX",
      proto: "UDP",
      endpoint: `${ip}:${port}`,
      summary: `BJNP cmd=0x${cmdCode.toString(16)} seq=${seq} sess=${sessionId}`,
      hex: toHexPreview(pkt),
    });

    const respBytes = await this.transport.udpExchange(ip, port, pkt, timeoutMs);
    this.log({
      ts: Date.now(),
      dir: "RX",
      proto: "UDP",
      endpoint: `${ip}:${port}`,
      summary: `BJNP reply (${respBytes.length} B)`,
      hex: toHexPreview(respBytes),
    });

    const parsed = this.wasm.parseBjnpPacket(respBytes);
    if (!parsed) throw new Error(`Invalid BJNP UDP response from ${ip}:${port}`);
    return parsed;
  }

  async discover(broadcastAddress = "255.255.255.255", timeoutMs = 2500): Promise<DiscoveredScanner[]> {
    const pkt = this.wasm.buildBjnpPacket(
      BJNP_DEV_SCAN_CMD,
      BJNP_CMD_UDP_DISCOVER,
      this.nextSeq(),
      0
    );
    this.log({
      ts: Date.now(),
      dir: "TX",
      proto: "UDP",
      endpoint: `${broadcastAddress}:${BJNP_PORT_SCAN}`,
      summary: "BJNP Scanner Discover",
      hex: toHexPreview(pkt),
    });

    const responses = this.transport.udpDiscover
      ? await this.transport.udpDiscover(broadcastAddress, BJNP_PORT_SCAN, pkt, timeoutMs)
      : [
          {
            remoteAddress: broadcastAddress,
            data: await this.transport.udpExchange(broadcastAddress, BJNP_PORT_SCAN, pkt, timeoutMs),
          },
        ];

    const byIp = new Map<string, DiscoveredScanner>();
    for (const r of responses) {
      const parsed = this.wasm.parseBjnpPacket(r.data);
      if (!parsed) continue;
      const disc = this.wasm.parseBjnpDiscoverPayload(parsed.payload);
      const ip = disc?.ip || r.remoteAddress;
      const mac = disc?.mac || "unknown";
      if (byIp.has(ip)) continue;

      let manufacturer = "Canon";
      let model = "PIXMA Scanner";
      let ieee1284Id = "";

      try {
        const idResp = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_GET_ID);
        const info = parseIeee1284Id(idResp.payload);
        manufacturer = info.manufacturer;
        model = info.model;
        ieee1284Id = info.rawString;
      } catch {
        // Device may only expose port 8612
      }

      byIp.set(ip, {
        ip,
        mac,
        manufacturer,
        model,
        ieee1284Id,
        scanPortOpen: true,
      });
    }

    return Array.from(byIp.values());
  }

  async getStatus(ip: string): Promise<DeviceStatus> {
    const idResp = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_GET_ID);
    const idInfo = parseIeee1284Id(idResp.payload);

    let statusInfo = { rawText: "", state: "Online", inks: [] as InkLevel[] };
    try {
      const stResp = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_GET_STATUS);
      statusInfo = parseCanonStatus(stResp.payload);
    } catch (err) {
      this.log({
        ts: Date.now(),
        dir: "ERR",
        proto: "UDP",
        endpoint: `${ip}:${BJNP_PORT_STATUS}`,
        summary: `Status warning: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    return {
      ip,
      ieee1284Id: idInfo.rawString,
      manufacturer: idInfo.manufacturer,
      model: idInfo.model,
      rawStatusXml: statusInfo.rawText,
      state: statusInfo.state,
      inks: statusInfo.inks,
    };
  }

  async probeHost(ip: string): Promise<ProbeReport> {
    const runCheck = async (fn: () => Promise<string>) => {
      try {
        return { ok: true, detail: await fn() };
      } catch (err) {
        return { ok: false, detail: err instanceof Error ? err.message : String(err) };
      }
    };

    const udp8611Discover = await runCheck(async () => {
      const r = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_DISCOVER, 0, undefined, 1500);
      const d = this.wasm.parseBjnpDiscoverPayload(r.payload);
      return d ? `MAC ${d.mac}, IP ${d.ip}` : `BJNP reply (${r.payloadLen} B)`;
    });

    const udp8611Id = await runCheck(async () => {
      const r = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_GET_ID, 0, undefined, 1500);
      const id = parseIeee1284Id(r.payload);
      return id.rawString || `${id.manufacturer} ${id.model}`;
    });

    const udp8611Status = await runCheck(async () => {
      const r = await this.udpRpc(ip, BJNP_PORT_STATUS, BJNP_DEV_PRINT_CMD, BJNP_CMD_UDP_GET_STATUS, 0, undefined, 1500);
      const st = parseCanonStatus(r.payload);
      return `${st.state}${st.inks.length ? ` (${st.inks.map((i) => `${i.code}=${i.level}%`).join(", ")})` : ""}`;
    });

    const udp8612Discover = await runCheck(async () => {
      const r = await this.udpRpc(ip, BJNP_PORT_SCAN, BJNP_DEV_SCAN_CMD, BJNP_CMD_UDP_DISCOVER, 0, undefined, 1500);
      const d = this.wasm.parseBjnpDiscoverPayload(r.payload);
      return d ? `Scanner MAC ${d.mac}` : `BJNP scan reply (${r.payloadLen} B)`;
    });

    const tcp8612ScanSession = await runCheck(async () => {
      let sessionId = 0;
      try {
        const jobPkt = this.wasm.buildBjnpJobDetails(BJNP_DEV_SCAN_CMD, this.nextSeq(), "chromebook", "chromeos", "Probe");
        const jobRespRaw = await this.transport.udpExchange(ip, BJNP_PORT_SCAN, jobPkt, 2000);
        const jobResp = this.wasm.parseBjnpPacket(jobRespRaw);
        sessionId = jobResp?.sessionId || 0;
        if (!sessionId) throw new Error(`Scanner busy (reply=${toHexPreview(jobRespRaw, 16)})`);
        const conn = await this.transport.tcpConnect(ip, BJNP_PORT_SCAN, 2000);
        await conn.close();
        return `TCP 8612 OPEN (session ${sessionId})`;
      } finally {
        if (sessionId > 0) {
          await this.udpRpc(ip, BJNP_PORT_SCAN, BJNP_DEV_SCAN_CMD, BJNP_CMD_UDP_CLOSE, sessionId, undefined, 1500).catch(() => {});
        }
      }
    });

    return {
      ip,
      udp8611Discover,
      udp8611Id,
      udp8611Status,
      udp8612Discover,
      tcp8612ScanSession,
    };
  }

  /**
   * Perform a wireless scan from the Canon PIXMA MX490 (Flatbed or ADF) over BJNP port 8612.
   * Implements Canon Generation 5 (PID 0x1787) protocol:
   *   StartJob XML -> ModeShift XML -> START_SESSION (0xdb20) -> 3x GAMMA_TABLE (0xee20)
   *   -> SCAN_PARAM (0xd820) -> START_SCAN (0xd920) -> STATUS_3 warmup (0xda20, len=8)
   *   -> READ_IMAGE (0xd420) loop -> ABORT_SESSION (0xef20) -> EndJob XML -> UDP CLOSE.
   */
  async scanPage(
    ip: string,
    options: ScanJobOptions,
    onProgress?: (pct: number, stage: string) => void
  ): Promise<ScanPageResult> {
    const t0 = performance.now();
    const { width, height } = getScanDimensionsPx(options.paperSize, options.dpi);
    const bpp = options.colorMode === "color" ? 3 : 1;
    const expectedRawBytes = width * height * bpp;

    onProgress?.(5, "Opening BJNP scanner session (port 8612)...");
    const jobDetPkt = this.wasm.buildBjnpJobDetails(
      BJNP_DEV_SCAN_CMD,
      this.nextSeq(),
      "chromebook",
      "chromeos",
      "MX490 Wireless Scan"
    );
    const jobDetRespRaw = await this.transport.udpExchange(ip, BJNP_PORT_SCAN, jobDetPkt, 3000);
    const jobDetResp = this.wasm.parseBjnpPacket(jobDetRespRaw);
    if (!jobDetResp || jobDetResp.sessionId === 0) {
      throw new Error(
        `Scanner busy or rejected BJNP session (${toHexPreview(jobDetRespRaw, 20)}). If stuck, press Stop on the scanner.`
      );
    }
    const sessionId = jobDetResp.sessionId;

    const conn = await this.transport.tcpConnect(ip, BJNP_PORT_SCAN, 5000);
    const chunks: Uint8Array[] = [];
    let totalReceived = 0;

    let tcpBuf: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    const readExact = async (n: number, timeoutMs = 15000): Promise<Uint8Array> => {
      const deadline = Date.now() + timeoutMs;
      while (tcpBuf.length < n) {
        const rem = Math.max(250, deadline - Date.now());
        const chunk = await conn.read(n - tcpBuf.length, rem);
        if (chunk.length === 0) {
          throw new Error(`BJNP scan TCP EOF waiting for ${n} bytes (have ${tcpBuf.length})`);
        }
        const merged = new Uint8Array(tcpBuf.length + chunk.length);
        merged.set(tcpBuf, 0);
        merged.set(chunk, tcpBuf.length);
        tcpBuf = merged;
      }
      const out = tcpBuf.subarray(0, n);
      tcpBuf = tcpBuf.subarray(n);
      return out;
    };

    const readBjnpFrame = async (timeoutMs = 15000) => {
      const hdrBytes = await readExact(BJNP_HEADER_LEN, timeoutMs);
      const hdr = this.wasm.parseBjnpPacket(hdrBytes);
      if (!hdr) throw new Error(`Invalid BJNP scan frame header: ${toHexPreview(hdrBytes, 16)}`);
      const payload = hdr.payloadLen > 0 ? await readExact(hdr.payloadLen, timeoutMs) : new Uint8Array(0);
      return { ...hdr, payload };
    };

    const bjnpSend = async (payload: Uint8Array, label: string): Promise<void> => {
      const txPkt = this.wasm.buildBjnpPacket(
        BJNP_DEV_SCAN_CMD,
        BJNP_CMD_TCP_SEND,
        this.nextSeq(),
        sessionId,
        payload
      );
      this.log({
        ts: Date.now(),
        dir: "TX",
        proto: "TCP",
        endpoint: `${ip}:${BJNP_PORT_SCAN}`,
        summary: `SCAN ${label} (${payload.length} B)`,
        hex: toHexPreview(payload, 20),
      });
      await conn.write(txPkt);
      await readBjnpFrame(10000);
    };

    const bjnpRecv = async (label: string, timeoutMs = 15000): Promise<Uint8Array> => {
      const reqPkt = this.wasm.buildBjnpPacket(
        BJNP_DEV_SCAN_CMD,
        BJNP_CMD_TCP_REQ,
        this.nextSeq(),
        sessionId
      );
      await conn.write(reqPkt);
      const frame = await readBjnpFrame(timeoutMs);
      this.log({
        ts: Date.now(),
        dir: "RX",
        proto: "TCP",
        endpoint: `${ip}:${BJNP_PORT_SCAN}`,
        summary: `SCAN ${label} reply (${frame.payload.length} B)`,
        hex: toHexPreview(frame.payload, 20),
      });
      return frame.payload;
    };

    const sendScanCmd = async (cmdPayload: Uint8Array, label: string): Promise<Uint8Array> => {
      await bjnpSend(cmdPayload, label);
      return bjnpRecv(label);
    };

    let xmlStarted = false;
    let sessionStarted = false;

    try {
      onProgress?.(8, "Sending StartJob + ModeShift...");
      await sendScanCmd(buildCanonScanXml("StartJob"), "XML_START_1");
      xmlStarted = true;
      await sendScanCmd(buildCanonScanXml("ModeShift"), "XML_MODESHIFT");

      onProgress?.(14, "Initializing CIS scanner session...");
      await sendScanCmd(this.wasm.buildScanSimpleCmd(SCAN_CMD_START_SESSION), "START_SESSION");
      sessionStarted = true;

      onProgress?.(18, "Uploading gamma LUTs...");
      const gammaPkt = this.wasm.buildScanGammaTable();
      for (let g = 0; g < 3; g++) {
        await sendScanCmd(gammaPkt, `GAMMA_${g + 1}`);
      }

      onProgress?.(22, `Configuring ${options.dpi} DPI ${options.colorMode} (${width}×${height})...`);
      const paramCmd = this.wasm.buildScanParams({
        source: options.source,
        dpi: options.dpi,
        x: 0,
        y: 0,
        width,
        height,
        colorMode: options.colorMode,
      });
      const paramReply = await sendScanCmd(paramCmd, "SCAN_PARAM");
      if (paramReply.length >= 2 && (paramReply[0] !== 0x06 || paramReply[1] !== 0x06)) {
        throw new Error(`Scanner rejected scan parameters (${toHexPreview(paramReply, 8)})`);
      }

      await sendScanCmd(this.wasm.buildScanSimpleCmd(SCAN_CMD_START_SCAN), "START_SCAN");

      onProgress?.(25, "Calibrating CIS sensor bar...");
      const statusCmd = this.wasm.buildScanSimpleCmd(SCAN_CMD_GET_STATUS);
      statusCmd[15] = 8; // Gen-3/5 query_status_3 response length = 8 bytes
      for (let attempt = 0; attempt < 40; attempt++) {
        const stReply = await sendScanCmd(statusCmd, `STATUS_3#${attempt}`);
        if (stReply.length >= 9 && stReply[0] === 0x06 && stReply[1] === 0x06) {
          const cal = stReply[8];
          if ((cal & 0x01) === 1 || (cal & 0x02) === 2) break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      await new Promise((r) => setTimeout(r, 500));

      const readBlockSize = 65536;
      let lastBlockFlag = 0;
      let blockIdx = 0;

      while (totalReceived < expectedRawBytes) {
        const reqLen = (lastBlockFlag & 0x20) === 0 ? readBlockSize : 32;
        const readCmd = this.wasm.buildScanReadImage(reqLen);
        await bjnpSend(readCmd, `READ_IMAGE#${blockIdx}`);

        const firstFrame = await bjnpRecv(`READ_IMAGE#${blockIdx}`, 20000);
        if (firstFrame.length < 16 || firstFrame[0] !== 0x06 || firstFrame[1] !== 0x06) break;

        const dv = new DataView(firstFrame.buffer, firstFrame.byteOffset, firstFrame.byteLength);
        lastBlockFlag = firstFrame[8] & 0x38;
        const blockSize = dv.getUint32(12, false);

        const blockParts: Uint8Array[] = [firstFrame.subarray(16)];
        let gotInBlock = firstFrame.length - 16;
        while (gotInBlock < blockSize) {
          const more = await bjnpRecv(`READ_IMAGE#${blockIdx}_CONT`, 20000);
          if (more.length === 0) break;
          blockParts.push(more);
          gotInBlock += more.length;
        }

        if (gotInBlock > 0) {
          for (const part of blockParts) {
            chunks.push(part);
            totalReceived += part.length;
          }
        } else if (blockSize === 0) {
          await new Promise((r) => setTimeout(r, 50));
        }

        blockIdx++;
        const pct = 28 + Math.min(64, Math.round((totalReceived / expectedRawBytes) * 64));
        onProgress?.(
          pct,
          `Scanning... ${Math.round(totalReceived / 1024)} / ${Math.round(expectedRawBytes / 1024)} KB`
        );

        if ((lastBlockFlag & 0x28) === 0x28) break;
      }
    } finally {
      onProgress?.(93, "Closing scanner session...");
      try {
        if (sessionStarted) {
          await sendScanCmd(this.wasm.buildScanSimpleCmd(SCAN_CMD_ABORT_SESSION), "ABORT_SESSION");
        }
        if (xmlStarted) {
          await sendScanCmd(buildCanonScanXml("EndJob"), "XML_END_JOB");
        }
      } catch {
        // Best-effort clean shutdown
      }
      await conn.close();
      try {
        await this.udpRpc(ip, BJNP_PORT_SCAN, BJNP_DEV_SCAN_CMD, BJNP_CMD_UDP_CLOSE, sessionId);
      } catch {
        // Ignore cleanup close error
      }
    }

    onProgress?.(96, "Decoding scan strips in WASM...");
    const mergedRaw = new Uint8Array(totalReceived);
    let pos = 0;
    for (const c of chunks) {
      mergedRaw.set(c, pos);
      pos += c.length;
    }

    const rgba = this.wasm.decodeScanRawToRgba(
      mergedRaw,
      width,
      height,
      options.colorMode,
      options.cisLineShift ?? 0,
      {
        brightness: options.brightness ?? 0,
        contrast: options.contrast ?? 0,
      }
    );
    const bmp24 = this.wasm.encodeRgbaToBmp24(rgba, width, height);

    onProgress?.(100, "Scan complete!");
    return {
      width,
      height,
      dpi: options.dpi,
      colorMode: options.colorMode,
      rgba,
      bmp24,
      rawBytesReceived: totalReceived,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
    };
  }
}
