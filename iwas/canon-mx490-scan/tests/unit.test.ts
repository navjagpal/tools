import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dgram from "node:dgram";
import net from "node:net";
import { fileURLToPath } from "node:url";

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
  BJNP_HEADER_LEN,
  SCAN_CMD_ABORT_SESSION,
  SCAN_CMD_GAMMA,
  SCAN_CMD_GET_STATUS,
  SCAN_CMD_READ_IMAGE,
  SCAN_CMD_SCAN_PARAM,
  SCAN_CMD_START_SESSION,
  loadMx490Wasm,
  type Mx490ScanWasm,
} from "../src/shared/wasm-core.ts";
import {
  Mx490ScannerClient,
  buildCanonScanXml,
  getScanDimensionsPx,
  parseCanonStatus,
  parseIeee1284Id,
} from "../src/shared/protocol.ts";
import { NodeBjnpTransport } from "../src/shared/node-transport.ts";
import { MockMx490Transport } from "../src/iwa/direct-sockets-transport.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, "..", "build", "mx490-scan.wasm");

let wasm: Mx490ScanWasm;

test.before(async () => {
  const bytes = fs.readFileSync(WASM_PATH);
  wasm = await loadMx490Wasm(bytes);
});

test("WASM core loads and reports version 0.1.0", () => {
  assert.equal(wasm.getVersion(), "0.1.0");
});

test("BJNP packet build/parse round-trip, job details, and discover payload", () => {
  const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
  const pkt = wasm.buildBjnpPacket(BJNP_DEV_SCAN_CMD, BJNP_CMD_TCP_SEND, 0x1234, 0x5678, payload);
  assert.equal(pkt.length, BJNP_HEADER_LEN + payload.length);
  assert.equal(new TextDecoder().decode(pkt.subarray(0, 4)), "BJNP");

  const parsed = wasm.parseBjnpPacket(pkt);
  assert.ok(parsed);
  assert.equal(parsed.devType, BJNP_DEV_SCAN_CMD);
  assert.equal(parsed.cmdCode, BJNP_CMD_TCP_SEND);
  assert.equal(parsed.seqNo, 0x1234);
  assert.equal(parsed.sessionId, 0x5678);
  assert.equal(parsed.payloadLen, 4);
  assert.deepEqual(Array.from(parsed.payload), [0xde, 0xad, 0xbe, 0xef]);

  // Rejects bad magic or truncated buffer
  const badMagic = pkt.slice();
  badMagic[0] = 0x00;
  assert.equal(wasm.parseBjnpPacket(badMagic), null);
  assert.equal(wasm.parseBjnpPacket(new Uint8Array(8)), null);

  // 408-byte job details packet (16 header + 392 payload)
  const jobPkt = wasm.buildBjnpJobDetails(BJNP_DEV_SCAN_CMD, 42, "chromebook", "chromeos", "Scan Job");
  assert.equal(jobPkt.length, 408);
  const jobParsed = wasm.parseBjnpPacket(jobPkt);
  assert.ok(jobParsed);
  assert.equal(jobParsed.cmdCode, BJNP_CMD_UDP_JOB_DETAILS);
  assert.equal(jobParsed.payloadLen, 392);

  // Discover payload MAC + IP parsing (RFC 5737 test IP + locally administered MAC)
  const discPayload = new Uint8Array([
    0x00, 0x01, 0x08, 0x00, 0x06, 0x04,
    0x02, 0x00, 0x00, 0x49, 0x00, 0x00,
    192, 0, 2, 49,
  ]);
  const disc = wasm.parseBjnpDiscoverPayload(discPayload);
  assert.deepEqual(disc, { mac: "02:00:00:49:00:00", ip: "192.0.2.49" });
});

test("Canon Gen-5 scanner command builders produce valid lengths and checksums", () => {
  const start = wasm.buildScanSimpleCmd(SCAN_CMD_START_SESSION);
  assert.equal(start.length, 16);
  assert.equal((start[0] << 8) | start[1], SCAN_CMD_START_SESSION);

  const gamma = wasm.buildScanGammaTable();
  assert.equal(gamma.length, 2072);
  assert.equal((gamma[0] << 8) | gamma[1], SCAN_CMD_GAMMA);
  let gammaSum = 0;
  for (let i = 16; i < gamma.length; i++) gammaSum = (gammaSum + gamma[i]) & 0xff;
  assert.equal(gammaSum, 0, "Gamma table body checksum must sum to 0 mod 256");

  for (const source of ["flatbed", "adf"] as const) {
    const param = wasm.buildScanParams({
      source,
      dpi: 150,
      x: 0,
      y: 0,
      width: 1248,
      height: 1650,
      colorMode: source === "flatbed" ? "color" : "grayscale",
    });
    assert.equal(param.length, 72);
    assert.equal((param[0] << 8) | param[1], SCAN_CMD_SCAN_PARAM);
    assert.equal(param[16 + 0x00], source === "adf" ? 0x02 : 0x01);
    assert.equal((param[16 + 0x08] << 8) | param[16 + 0x09], 150 | 0x8000);
    let paramSum = 0;
    for (let i = 16; i < param.length; i++) paramSum = (paramSum + param[i]) & 0xff;
    assert.equal(paramSum, 0, `SCAN_PARAM (${source}) body checksum must sum to 0 mod 256`);
  }

  const readCmd = wasm.buildScanReadImage(65536);
  assert.equal(readCmd.length, 16);
  assert.equal((readCmd[0] << 8) | readCmd[1], SCAN_CMD_READ_IMAGE);
  const reqBytes = new DataView(readCmd.buffer, readCmd.byteOffset).getUint32(12, false);
  assert.equal(reqBytes, 65536 + 8);
});

test("Raw RGB/Grayscale strip decoding, adjustment, and 24-bit BMP encoding", () => {
  const w = 8;
  const h = 4;
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    rgb[i * 3 + 0] = 200;
    rgb[i * 3 + 1] = 100;
    rgb[i * 3 + 2] = 50;
  }

  const rgba = wasm.decodeScanRawToRgba(rgb, w, h, "color", 0);
  assert.equal(rgba.length, w * h * 4);
  assert.deepEqual(Array.from(rgba.subarray(0, 4)), [200, 100, 50, 255]);

  const adjusted = wasm.decodeScanRawToRgba(rgb, w, h, "color", 0, { brightness: 20, contrast: 10 });
  assert.ok(adjusted[0] > rgba[0], "Positive brightness should raise luminance");

  const gray = new Uint8Array(w * h).fill(128);
  const grayRgba = wasm.decodeScanRawToRgba(gray, w, h, "grayscale", 0);
  assert.deepEqual(Array.from(grayRgba.subarray(0, 4)), [128, 128, 128, 255]);

  const bmp = wasm.encodeRgbaToBmp24(rgba, w, h);
  assert.equal(bmp[0], 0x42); // 'B'
  assert.equal(bmp[1], 0x4d); // 'M'
  const dv = new DataView(bmp.buffer, bmp.byteOffset, bmp.byteLength);
  assert.equal(dv.getUint32(2, true), bmp.length);
  assert.equal(dv.getInt32(18, true), w);
  assert.equal(dv.getInt32(22, true), h);
  assert.equal(dv.getUint16(28, true), 24);
});

test("IEEE 1284 ID, Canon ink status, scan XML, and 32-px aligned scan dimensions", () => {
  const idText = "MFG:Canon;MDL:MX490 series;CLS:PRINTER;VER:4.050;";
  const idBytes = new TextEncoder().encode(idText);
  const prefixed = new Uint8Array(2 + idBytes.length);
  prefixed[0] = (idBytes.length >> 8) & 0xff;
  prefixed[1] = idBytes.length & 0xff;
  prefixed.set(idBytes, 2);

  const parsedId = parseIeee1284Id(prefixed);
  assert.equal(parsedId.manufacturer, "Canon");
  assert.equal(parsedId.model, "MX490 series");

  const statusText = new TextEncoder().encode("BST:00;DBS:NO;CIR:CL=70,BK=85;CHD:CL,BK;");
  const status = parseCanonStatus(statusText);
  assert.equal(status.state, "Ready");
  assert.equal(status.inks.length, 2);
  assert.equal(status.inks[0].code, "CL");
  assert.equal(status.inks[0].level, "70");
  assert.equal(status.inks[1].code, "BK");
  assert.equal(status.inks[1].level, "85");

  const startXml = new TextDecoder().decode(buildCanonScanXml("StartJob"));
  assert.match(startXml, /<ivec:operation>StartJob<\/ivec:operation>/);
  assert.match(startXml, /<ivec:bidi>1<\/ivec:bidi>/);

  const modeXml = new TextDecoder().decode(buildCanonScanXml("ModeShift"));
  assert.match(modeXml, /<vcn:ijoperation>ModeShift<\/vcn:ijoperation>/);

  const endXml = new TextDecoder().decode(buildCanonScanXml("EndJob"));
  assert.match(endXml, /<ivec:operation>EndJob<\/ivec:operation>/);
  assert.doesNotMatch(endXml, /ivec:bidi/);

  for (const paper of ["letter", "a4", "photo4x6"] as const) {
    for (const dpi of [75, 150, 300, 600]) {
      const dims = getScanDimensionsPx(paper, dpi);
      assert.equal(dims.width % 32, 0, `${paper}@${dpi} width (${dims.width}) must be a multiple of 32`);
      assert.ok(dims.width > 0 && dims.height > 0);
    }
  }
});

test("End-to-end MockMx490Transport discover, status, probe, and flatbed/ADF scan", async () => {
  const mock = new MockMx490Transport(wasm, "192.0.2.49");
  const client = new Mx490ScannerClient(wasm, mock);

  const devices = await client.discover();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].ip, "192.0.2.49");
  assert.equal(devices[0].mac, "02:00:00:49:00:00");
  assert.equal(devices[0].model, "MX490 series");

  const status = await client.getStatus("192.0.2.49");
  assert.equal(status.state, "Ready");
  assert.equal(status.inks.length, 2);

  const probe = await client.probeHost("192.0.2.49");
  assert.equal(probe.udp8611Discover.ok, true);
  assert.equal(probe.udp8612Discover.ok, true);
  assert.equal(probe.tcp8612ScanSession.ok, true);

  const colorScan = await client.scanPage("192.0.2.49", {
    source: "flatbed",
    dpi: 75,
    colorMode: "color",
    paperSize: "photo4x6",
  });
  assert.equal(colorScan.width % 32, 0);
  assert.equal(colorScan.width, 288);
  assert.equal(colorScan.height, 450);
  assert.equal(colorScan.rgba.length, 288 * 450 * 4);
  assert.equal(colorScan.bmp24[0], 0x42);
  assert.equal(colorScan.bmp24[1], 0x4d);

  const grayScan = await client.scanPage("192.0.2.49", {
    source: "adf",
    dpi: 75,
    colorMode: "grayscale",
    paperSize: "photo4x6",
  });
  assert.equal(grayScan.colorMode, "grayscale");
  assert.equal(grayScan.rawBytesReceived, grayScan.width * grayScan.height);
});

test("Real loopback UDP + TCP BJNP scan session over NodeBjnpTransport", async () => {
  const withLenPrefix = (text: string): Uint8Array => {
    const bytes = new TextEncoder().encode(text);
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  };

  const discoverPayload = new Uint8Array([
    0x00, 0x01, 0x08, 0x00, 0x06, 0x04,
    0x02, 0x00, 0x00, 0x49, 0x00, 0x00,
    127, 0, 0, 1,
  ]);

  let sessionClosed = false;
  let sawStartXml = false;
  let sawEndXml = false;
  let sawAbort = false;

  // Bind status UDP (8611), scan UDP (8612), and scan TCP (8612) on independent ephemeral ports
  const statusUdp = dgram.createSocket("udp4");
  const scanUdp = dgram.createSocket("udp4");

  statusUdp.on("message", (msg, rinfo) => {
    const req = wasm.parseBjnpPacket(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength));
    if (!req) return;
    let payload: Uint8Array | undefined;
    if (req.cmdCode === BJNP_CMD_UDP_DISCOVER) {
      payload = discoverPayload;
    } else if (req.cmdCode === BJNP_CMD_UDP_GET_ID) {
      payload = withLenPrefix("MFG:Canon;MDL:MX490 series;CLS:PRINTER;VER:4.050;");
    } else if (req.cmdCode === BJNP_CMD_UDP_GET_STATUS) {
      payload = withLenPrefix("BST:00;DBS:NO;CIR:CL=60,BK=90;");
    }
    const resp = wasm.buildBjnpPacket(BJNP_DEV_PRINT_RESP, req.cmdCode, req.seqNo, 0, payload);
    statusUdp.send(resp, rinfo.port, rinfo.address);
  });

  scanUdp.on("message", (msg, rinfo) => {
    const req = wasm.parseBjnpPacket(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength));
    if (!req) return;
    let sessionId = req.sessionId;
    let payload: Uint8Array | undefined;
    if (req.cmdCode === BJNP_CMD_UDP_DISCOVER) {
      payload = discoverPayload;
    } else if (req.cmdCode === BJNP_CMD_UDP_JOB_DETAILS) {
      sessionId = 77;
    } else if (req.cmdCode === BJNP_CMD_UDP_CLOSE) {
      sessionClosed = true;
    }
    const resp = wasm.buildBjnpPacket(BJNP_DEV_SCAN_RESP, req.cmdCode, req.seqNo, sessionId, payload);
    scanUdp.send(resp, rinfo.port, rinfo.address);
  });

  const scanTcp = net.createServer((socket) => {
    let rxBuf: Uint8Array = new Uint8Array(0);
    let lastReply: Uint8Array = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
    let rawImage = new Uint8Array(0);
    let cursor = 0;

    socket.on("data", (chunk: Buffer) => {
      const incoming = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const merged = new Uint8Array(rxBuf.length + incoming.length);
      merged.set(rxBuf, 0);
      merged.set(incoming, rxBuf.length);
      rxBuf = merged;

      while (rxBuf.length >= BJNP_HEADER_LEN) {
        const hdr = wasm.parseBjnpPacket(rxBuf.subarray(0, BJNP_HEADER_LEN));
        if (!hdr) break;
        const total = BJNP_HEADER_LEN + hdr.payloadLen;
        if (rxBuf.length < total) break;
        const frame = rxBuf.subarray(0, total);
        rxBuf = rxBuf.subarray(total);

        const pkt = wasm.parseBjnpPacket(frame);
        if (!pkt) continue;

        if (pkt.cmdCode === BJNP_CMD_TCP_SEND) {
          const p = pkt.payload;
          if (p[0] === 0x3c) {
            const xml = new TextDecoder().decode(p);
            if (xml.includes("StartJob")) sawStartXml = true;
            if (xml.includes("EndJob")) sawEndXml = true;
            lastReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
          } else if (p.length >= 2) {
            const cmd16 = (p[0] << 8) | p[1];
            if (cmd16 === SCAN_CMD_SCAN_PARAM && p.length >= 72) {
              const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
              const w = dv.getUint32(16 + 0x14, false);
              const h = dv.getUint32(16 + 0x18, false);
              const bpp = p[16 + 0x1c] === 0x08 ? 3 : 1;
              rawImage = new Uint8Array(w * h * bpp).fill(0xaa);
              cursor = 0;
              lastReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
            } else if (cmd16 === SCAN_CMD_GET_STATUS) {
              const st = new Uint8Array(16);
              st[0] = 0x06;
              st[1] = 0x06;
              st[8] = 0x02;
              lastReply = st;
            } else if (cmd16 === SCAN_CMD_READ_IMAGE && p.length >= 16) {
              const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
              const reqSize = Math.min(Math.max(0, (dv.getUint32(12, false) || 65544) - 8), 65536);
              const end = Math.min(cursor + reqSize, rawImage.length);
              const slice = rawImage.subarray(cursor, end);
              cursor = end;
              const resp = new Uint8Array(16 + slice.length);
              resp[0] = 0x06;
              resp[1] = 0x06;
              resp[8] = cursor >= rawImage.length ? 0x28 : 0x00;
              new DataView(resp.buffer).setUint32(12, slice.length, false);
              resp.set(slice, 16);
              lastReply = resp;
            } else if (cmd16 === SCAN_CMD_ABORT_SESSION) {
              sawAbort = true;
              lastReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
            } else {
              lastReply = new Uint8Array([0x06, 0x06, 0, 0, 0, 0, 0, 0]);
            }
          }
          socket.write(wasm.buildBjnpPacket(BJNP_DEV_SCAN_RESP, BJNP_CMD_TCP_SEND, pkt.seqNo, pkt.sessionId));
        } else if (pkt.cmdCode === BJNP_CMD_TCP_REQ) {
          socket.write(
            wasm.buildBjnpPacket(BJNP_DEV_SCAN_RESP, BJNP_CMD_TCP_REQ, pkt.seqNo, pkt.sessionId, lastReply)
          );
        }
      }
    });
  });

  await new Promise<void>((res) => statusUdp.bind(0, "127.0.0.1", res));
  await new Promise<void>((res) => scanUdp.bind(0, "127.0.0.1", res));
  await new Promise<void>((res) => scanTcp.listen(0, "127.0.0.1", res));

  const statusPort = (statusUdp.address() as { port: number }).port;
  const scanUdpPort = (scanUdp.address() as { port: number }).port;
  const scanTcpPort = (scanTcp.address() as { port: number }).port;

  try {
    const transport = new NodeBjnpTransport({
      statusUdp: statusPort,
      scanUdp: scanUdpPort,
      scanTcp: scanTcpPort,
    });
    const client = new Mx490ScannerClient(wasm, transport);

    const probe = await client.probeHost("127.0.0.1");
    assert.equal(probe.udp8611Id.ok, true);
    assert.equal(probe.udp8612Discover.ok, true);
    assert.equal(probe.tcp8612ScanSession.ok, true);

    const scan = await client.scanPage("127.0.0.1", {
      source: "flatbed",
      dpi: 75,
      colorMode: "grayscale",
      paperSize: "photo4x6",
    });

    assert.equal(scan.width, 288);
    assert.equal(scan.height, 450);
    assert.equal(scan.rawBytesReceived, 288 * 450);
    assert.equal(scan.rgba[0], 0xaa);
    assert.equal(sawStartXml, true, "Must send Gen-5 StartJob XML");
    assert.equal(sawAbort, true, "Must send ABORT_SESSION in finally");
    assert.equal(sawEndXml, true, "Must send EndJob XML in finally to avoid 0x8502 lockup");
    assert.equal(sessionClosed, true, "Must send UDP CLOSE in finally");
  } finally {
    statusUdp.close();
    scanUdp.close();
    await new Promise<void>((res) => scanTcp.close(() => res()));
  }
});
