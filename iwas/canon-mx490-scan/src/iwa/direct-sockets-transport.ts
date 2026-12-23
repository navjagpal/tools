// ChromeOS Isolated Web App Direct Sockets transport + Mock MX490 Demo Transport

import {
  BJNP_CMD_TCP_REQ,
  BJNP_CMD_TCP_SEND,
  BJNP_CMD_UDP_CLOSE,
  BJNP_CMD_UDP_DISCOVER,
  BJNP_CMD_UDP_GET_ID,
  BJNP_CMD_UDP_GET_STATUS,
  BJNP_CMD_UDP_JOB_DETAILS,
  BJNP_DEV_PRINT_RESP,
  BJNP_DEV_SCAN_CMD,
  BJNP_DEV_SCAN_RESP,
  BJNP_PORT_SCAN,
  Mx490ScanWasm,
  SCAN_CMD_GET_STATUS,
  SCAN_CMD_READ_IMAGE,
  SCAN_CMD_SCAN_PARAM,
} from "../shared/wasm-core.ts";
import type { BjnpTcpConnection, BjnpTransport } from "../shared/protocol.ts";

export function isDirectSocketsSupported(): boolean {
  return typeof TCPSocket === "function" && typeof UDPSocket === "function";
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export class DirectSocketsTransport implements BjnpTransport {
  private readonly getSubnetHintIp?: () => string;
  private readonly onDiag?: (msg: string) => void;

  constructor(getSubnetHintIp?: () => string, onDiag?: (msg: string) => void) {
    this.getSubnetHintIp = getSubnetHintIp;
    this.onDiag = onDiag;
  }

  /**
   * Ask the OS routing table for the Chromebook's active LAN IPv4 address.
   * Opening a connected UDP socket populates `opened.localAddress` without sending any packet.
   */
  private async detectLocalLanPrefix(): Promise<string | null> {
    try {
      const probe = new UDPSocket({ remoteAddress: "1.1.1.1", remotePort: 53 });
      try {
        const info = await withTimeout(probe.opened, 1000, "local IP detect");
        const local = info.localAddress || "";
        const m = local.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/);
        if (m && !local.startsWith("127.") && !local.startsWith("169.254.")) {
          this.onDiag?.(`Detected LAN IP ${local} (sweeping ${m[1]}.0/24)`);
          return m[1];
        }
      } finally {
        await probe.close().catch(() => {});
      }
    } catch (err) {
      this.onDiag?.(`Auto-subnet detect skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
    return null;
  }

  async udpExchange(
    host: string,
    port: number,
    packet: Uint8Array,
    timeoutMs = 2500
  ): Promise<Uint8Array> {
    if (!isDirectSocketsSupported()) {
      throw new Error("Direct Sockets API unavailable. Install as a ChromeOS IWA (.swbn) or enable Demo Mode.");
    }

    const socket = new UDPSocket({ remoteAddress: host, remotePort: port });
    try {
      const { readable, writable } = await withTimeout(socket.opened, timeoutMs, `UDP open ${host}:${port}`);
      const writer = writable.getWriter();
      const reader = readable.getReader();

      try {
        await writer.write({ data: packet });
        const result = await withTimeout(reader.read(), timeoutMs, `UDP recv ${host}:${port}`);
        if (result.done || !result.value?.data) {
          throw new Error(`No UDP response from ${host}:${port}`);
        }
        return result.value.data;
      } finally {
        await reader.cancel().catch(() => {});
        try { writer.releaseLock(); } catch { /* ignore */ }
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
    } finally {
      await socket.close().catch(() => {});
    }
  }

  async udpDiscover(
    broadcastAddress: string,
    port: number,
    packet: Uint8Array,
    timeoutMs = 2500
  ): Promise<Array<{ remoteAddress: string; data: Uint8Array }>> {
    if (!isDirectSocketsSupported()) {
      throw new Error("Direct Sockets API unavailable. Install as a ChromeOS IWA (.swbn) or enable Demo Mode.");
    }

    const results: Array<{ remoteAddress: string; data: Uint8Array }> = [];
    const seen = new Set<string>();

    const detectedPrefix = await this.detectLocalLanPrefix();
    const hint = (this.getSubnetHintIp?.() || "").trim();
    const hm = hint.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/);
    const prefix = detectedPrefix || (hm ? hm[1] : "192.168.1");
    const hintIp = hm ? `${hm[1]}.${hm[2]}` : null;

    // 1. Fast path: probe last-known IP first
    if (hintIp) {
      try {
        this.onDiag?.(`Probing saved IP ${hintIp}:${port}...`);
        const data = await this.udpExchange(hintIp, port, packet, 1500);
        seen.add(hintIp);
        results.push({ remoteAddress: hintIp, data });
        this.onDiag?.(`Saved IP ${hintIp} responded!`);
        return results;
      } catch (err) {
        this.onDiag?.(
          `Saved IP ${hintIp} did not reply (${err instanceof Error ? err.message : String(err)}); sweeping ${prefix}.0/24...`
        );
      }
    }

    // 2. Single-socket /24 unicast + broadcast sweep
    try {
      const socket = new UDPSocket({ localAddress: "0.0.0.0" });
      try {
        const { readable, writable } = await withTimeout(socket.opened, 1500, "UDP bind 0.0.0.0");
        const writer = writable.getWriter();
        const reader = readable.getReader();

        const readerDone = (async () => {
          const deadline = Date.now() + Math.max(timeoutMs, 2200);
          while (Date.now() < deadline) {
            const remaining = Math.max(50, deadline - Date.now());
            try {
              const res = await withTimeout(reader.read(), remaining, "discover read");
              if (res.done) break;
              if (res.value?.data && res.value.data.length >= 16) {
                const addr = res.value.remoteAddress || `${prefix}.0`;
                if (!seen.has(addr)) {
                  seen.add(addr);
                  results.push({ remoteAddress: addr, data: res.value.data });
                  this.onDiag?.(`BJNP scanner reply from ${addr} (${res.value.data.length} B)`);
                }
              }
            } catch {
              break;
            }
          }
        })();

        try {
          for (const bcast of [broadcastAddress, `${prefix}.255`]) {
            await writer.write({ data: packet, remoteAddress: bcast, remotePort: port }).catch(() => {});
          }
          this.onDiag?.(`Sweeping ${prefix}.1–254 via single bound UDPSocket...`);
          for (let i = 1; i <= 254; i++) {
            await writer.write({ data: packet, remoteAddress: `${prefix}.${i}`, remotePort: port }).catch(() => {});
          }
          await readerDone;
        } finally {
          await reader.cancel().catch(() => {});
          try { writer.releaseLock(); } catch { /* ignore */ }
          try { reader.releaseLock(); } catch { /* ignore */ }
        }
      } finally {
        await socket.close().catch(() => {});
      }
    } catch (err) {
      this.onDiag?.(
        `Bound UDPSocket sweep failed (${err instanceof Error ? err.message : String(err)}); falling back to batched unicast...`
      );
    }

    if (results.length > 0) return results;

    // 3. Fallback: batched connected UDPSockets (16 concurrent, 900ms timeout)
    const candidates: string[] = [];
    for (let i = 1; i <= 254; i++) {
      const ip = `${prefix}.${i}`;
      if (ip !== hintIp) candidates.push(ip);
    }

    const BATCH = 16;
    for (let i = 0; i < candidates.length; i += BATCH) {
      const slice = candidates.slice(i, i + BATCH);
      await Promise.all(
        slice.map(async (ip) => {
          try {
            const data = await this.udpExchange(ip, port, packet, 900);
            if (!seen.has(ip)) {
              seen.add(ip);
              results.push({ remoteAddress: ip, data });
              this.onDiag?.(`Batched sweep found ${ip}`);
            }
          } catch {
            // Host did not reply
          }
        })
      );
      if (results.length > 0) break;
    }

    return results;
  }

  async tcpConnect(host: string, port: number, timeoutMs = 5000): Promise<BjnpTcpConnection> {
    if (!isDirectSocketsSupported()) {
      throw new Error("Direct Sockets API unavailable. Install as a ChromeOS IWA (.swbn) or enable Demo Mode.");
    }

    const socket = new TCPSocket(host, port, { noDelay: true });
    const { readable, writable } = await withTimeout(
      socket.opened,
      timeoutMs,
      `TCP connect ${host}:${port}`
    );
    const reader = readable.getReader();
    const writer = writable.getWriter();
    let buffer: Uint8Array<ArrayBufferLike> = new Uint8Array(0);

    return {
      async write(data: Uint8Array): Promise<void> {
        await writer.write(data);
      },

      async read(minBytes: number, readTimeoutMs = 10000): Promise<Uint8Array> {
        const deadline = Date.now() + readTimeoutMs;
        while (buffer.length < minBytes) {
          const remaining = Math.max(50, deadline - Date.now());
          const chunk = await withTimeout(reader.read(), remaining, `TCP read ${host}:${port}`);
          if (chunk.done) break;
          if (chunk.value && chunk.value.length > 0) {
            const merged = new Uint8Array(buffer.length + chunk.value.length);
            merged.set(buffer, 0);
            merged.set(chunk.value, buffer.length);
            buffer = merged;
          }
        }
        const out = buffer;
        buffer = new Uint8Array(0);
        return out;
      },

      async close(): Promise<void> {
        await reader.cancel().catch(() => {});
        try { reader.releaseLock(); } catch { /* ignore */ }
        try { writer.releaseLock(); } catch { /* ignore */ }
        await socket.close().catch(() => {});
      },
    };
  }
}

/**
 * Virtual Canon PIXMA MX490 Emulator for testing without physical hardware.
 * Uses RFC 5737 TEST-NET-1 IP (192.0.2.49) and locally administered MAC (02:00:00:49:00:00).
 */
export class MockMx490Transport implements BjnpTransport {
  private readonly wasm: Mx490ScanWasm;
  private readonly fakeIp: string;
  private sessionCounter = 10;

  constructor(wasm: Mx490ScanWasm, fakeIp = "192.0.2.49") {
    this.wasm = wasm;
    this.fakeIp = fakeIp;
  }

  private buildDiscoverPayload(): Uint8Array {
    const out = new Uint8Array(16);
    out.set([0x00, 0x01, 0x08, 0x00, 0x06, 0x04], 0);
    out.set([0x02, 0x00, 0x00, 0x49, 0x00, 0x00], 6);
    const parts = this.fakeIp.split(".").map((n) => parseInt(n, 10) & 0xff);
    out.set(parts.length === 4 ? parts : [192, 0, 2, 49], 12);
    return out;
  }

  private withLenPrefix(text: string): Uint8Array {
    const bytes = new TextEncoder().encode(text);
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  async udpExchange(_host: string, port: number, packet: Uint8Array): Promise<Uint8Array> {
    const req = this.wasm.parseBjnpPacket(packet);
    if (!req) throw new Error("Mock MX490 received invalid BJNP UDP packet");
    const respDev = port === BJNP_PORT_SCAN ? BJNP_DEV_SCAN_RESP : BJNP_DEV_PRINT_RESP;

    if (req.cmdCode === BJNP_CMD_UDP_DISCOVER) {
      return this.wasm.buildBjnpPacket(respDev, req.cmdCode, req.seqNo, 0, this.buildDiscoverPayload());
    }
    if (req.cmdCode === BJNP_CMD_UDP_GET_ID) {
      return this.wasm.buildBjnpPacket(
        respDev,
        req.cmdCode,
        req.seqNo,
        0,
        this.withLenPrefix("MFG:Canon;MDL:MX490 series;CLS:PRINTER;DES:Canon MX490 series;VER:4.050;")
      );
    }
    if (req.cmdCode === BJNP_CMD_UDP_GET_STATUS) {
      return this.wasm.buildBjnpPacket(
        respDev,
        req.cmdCode,
        req.seqNo,
        0,
        this.withLenPrefix("BST:00;DBS:NO;CIR:CL=70,BK=85;CHD:CL,BK;")
      );
    }
    if (req.cmdCode === BJNP_CMD_UDP_JOB_DETAILS) {
      return this.wasm.buildBjnpPacket(respDev, req.cmdCode, req.seqNo, this.sessionCounter++);
    }
    if (req.cmdCode === BJNP_CMD_UDP_CLOSE) {
      return this.wasm.buildBjnpPacket(respDev, req.cmdCode, req.seqNo, req.sessionId);
    }

    return this.wasm.buildBjnpPacket(respDev, req.cmdCode, req.seqNo, req.sessionId);
  }

  async udpDiscover(
    _broadcastAddress: string,
    port: number,
    packet: Uint8Array
  ): Promise<Array<{ remoteAddress: string; data: Uint8Array }>> {
    const data = await this.udpExchange(this.fakeIp, port, packet);
    return [{ remoteAddress: this.fakeIp, data }];
  }

  async tcpConnect(_host: string, _port: number): Promise<BjnpTcpConnection> {
    const wasm = this.wasm;
    const replyQueue: Uint8Array[] = [];
    let scanWidth = 608;
    let scanHeight = 825;
    let scanIsColor = true;
    let scanRawImage: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
    let scanCursor = 0;
    let lastScanReply: Uint8Array<ArrayBufferLike> = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);

    const generateSyntheticScan = (w: number, h: number, color: boolean): Uint8Array => {
      const bpp = color ? 3 : 1;
      const buf = new Uint8Array(w * h * bpp);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const border = x < 24 || x > w - 24 || y < 24 || y > h - 24;
          const stripe = ((y >> 5) & 1) === 0 && x > 60 && x < w - 60 && y > 90 && y < 220;
          const diag = Math.abs(x - y) < 6;
          if (color) {
            const idx = (y * w + x) * 3;
            if (border) {
              buf[idx] = 40; buf[idx + 1] = 110; buf[idx + 2] = 200;
            } else if (stripe) {
              buf[idx] = 220; buf[idx + 1] = 60; buf[idx + 2] = 80;
            } else if (diag) {
              buf[idx] = 25; buf[idx + 1] = 155; buf[idx + 2] = 95;
            } else {
              buf[idx] = 248; buf[idx + 1] = 246; buf[idx + 2] = 240;
            }
          } else {
            buf[y * w + x] = border ? 80 : stripe ? 130 : diag ? 50 : 246;
          }
        }
      }
      return buf;
    };

    return {
      async write(data: Uint8Array): Promise<void> {
        const pkt = wasm.parseBjnpPacket(data);
        if (!pkt) throw new Error("Mock MX490 TCP invalid BJNP packet");

        if (pkt.devType === BJNP_DEV_SCAN_CMD && pkt.cmdCode === BJNP_CMD_TCP_SEND) {
          const p = pkt.payload;
          if (p.length >= 2) {
            const cmd16 = (p[0] << 8) | p[1];
            if (cmd16 === SCAN_CMD_SCAN_PARAM && p.length >= 72) {
              const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
              scanWidth = dv.getUint32(16 + 0x14, false);
              scanHeight = dv.getUint32(16 + 0x18, false);
              scanIsColor = p[16 + 0x1c] === 0x08;
              scanRawImage = generateSyntheticScan(scanWidth, scanHeight, scanIsColor);
              scanCursor = 0;
              lastScanReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
            } else if (cmd16 === SCAN_CMD_GET_STATUS) {
              const st = new Uint8Array(16);
              st[0] = 0x06;
              st[1] = 0x06;
              st[8] = 0x02;
              lastScanReply = st;
            } else if (cmd16 === SCAN_CMD_READ_IMAGE && p.length >= 16) {
              const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
              const reqSize = Math.min(Math.max(0, (dv.getUint32(12, false) || 65544) - 8), 65536);
              const end = Math.min(scanCursor + reqSize, scanRawImage.length);
              const slice = scanRawImage.subarray(scanCursor, end);
              scanCursor = end;
              const isEof = scanCursor >= scanRawImage.length;

              const resp = new Uint8Array(16 + slice.length);
              resp[0] = 0x06;
              resp[1] = 0x06;
              resp[8] = isEof ? 0x28 : 0x00;
              new DataView(resp.buffer).setUint32(12, slice.length, false);
              resp.set(slice, 16);
              lastScanReply = resp;
            } else {
              lastScanReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
            }
          }
          replyQueue.push(
            wasm.buildBjnpPacket(BJNP_DEV_SCAN_RESP, BJNP_CMD_TCP_SEND, pkt.seqNo, pkt.sessionId)
          );
        } else if (pkt.devType === BJNP_DEV_SCAN_CMD && pkt.cmdCode === BJNP_CMD_TCP_REQ) {
          replyQueue.push(
            wasm.buildBjnpPacket(
              BJNP_DEV_SCAN_RESP,
              BJNP_CMD_TCP_REQ,
              pkt.seqNo,
              pkt.sessionId,
              lastScanReply
            )
          );
        }
      },

      async read(): Promise<Uint8Array> {
        return replyQueue.shift() ?? new Uint8Array(0);
      },

      async close(): Promise<void> {},
    };
  }
}
