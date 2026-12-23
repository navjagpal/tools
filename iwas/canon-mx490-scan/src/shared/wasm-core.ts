// Typed TypeScript bridge to build/mx490-scan.wasm

export const BJNP_HEADER_LEN = 16;
export const BJNP_PORT_STATUS = 8611;
export const BJNP_PORT_SCAN = 8612;

export const BJNP_DEV_PRINT_CMD = 0x01;
export const BJNP_DEV_SCAN_CMD = 0x02;
export const BJNP_DEV_PRINT_RESP = 0x81;
export const BJNP_DEV_SCAN_RESP = 0x82;

export const BJNP_CMD_UDP_DISCOVER = 0x01;
export const BJNP_CMD_UDP_JOB_DETAILS = 0x10;
export const BJNP_CMD_UDP_CLOSE = 0x11;
export const BJNP_CMD_UDP_GET_STATUS = 0x20;
export const BJNP_CMD_TCP_REQ = 0x20;
export const BJNP_CMD_TCP_SEND = 0x21;
export const BJNP_CMD_UDP_GET_ID = 0x30;
export const BJNP_CMD_UDP_POLL = 0x32;

export const SCAN_CMD_START_SESSION = 0xdb20;
export const SCAN_CMD_GAMMA = 0xee20;
export const SCAN_CMD_SCAN_PARAM = 0xd820;
export const SCAN_CMD_START_SCAN = 0xd920;
export const SCAN_CMD_GET_STATUS = 0xda20;
export const SCAN_CMD_READ_IMAGE = 0xd420;
export const SCAN_CMD_ABORT_SESSION = 0xef20;

export const SCAN_SOURCE_FLATBED = 0x01;
export const SCAN_SOURCE_ADF = 0x02;

export const SCAN_MODE_COLOR = 0x08;
export const SCAN_MODE_GRAYSCALE = 0x04;

export interface RawWasmExports {
  memory: WebAssembly.Memory;
  alloc(size: number): number;
  resetArena(): void;
  getCoreVersion(): number;

  bjnpBuildPacket(
    outPtr: number,
    devType: number,
    cmdCode: number,
    seqNo: number,
    sessionId: number,
    payloadPtr: number,
    payloadLen: number
  ): number;
  bjnpParseHeader(inPtr: number, inLen: number, outFieldsPtr: number): number;
  bjnpBuildJobDetailsPacket(
    outPtr: number,
    devType: number,
    seqNo: number,
    hostPtr: number,
    hostLen: number,
    userPtr: number,
    userLen: number,
    titlePtr: number,
    titleLen: number
  ): number;
  bjnpParseDiscoverPayload(payloadPtr: number, payloadLen: number, outMacIpPtr: number): number;

  scanComputeChecksum(ptr: number, len: number): number;
  scanBuildSimpleCmd(outPtr: number, cmdCode: number): number;
  scanBuildGammaTable(outPtr: number): number;
  scanBuildScanParams(
    outPtr: number,
    source: number,
    dpi: number,
    x: number,
    y: number,
    width: number,
    height: number,
    colorMode: number
  ): number;
  scanBuildReadImage(outPtr: number, maxChunkBytes: number): number;
  scanDecodeRawToRgba(
    rawPtr: number,
    rawLen: number,
    width: number,
    height: number,
    isColor: number,
    cisLineShift: number,
    outRgbaPtr: number
  ): number;
  scanAdjustRgba(rgbaPtr: number, pixelCount: number, brightness: number, contrast: number): void;
  encodeRgbaToBmp24(rgbaPtr: number, width: number, height: number, outPtr: number): number;
}

export interface ParsedBjnpPacket {
  devType: number;
  cmdCode: number;
  seqNo: number;
  sessionId: number;
  payloadLen: number;
  payload: Uint8Array;
}

export interface ScanParamOptions {
  source: "flatbed" | "adf";
  dpi: 75 | 150 | 300 | 600;
  x: number;
  y: number;
  width: number;
  height: number;
  colorMode: "color" | "grayscale";
}

const textEncoder = new TextEncoder();

export class Mx490ScanWasm {
  readonly raw: RawWasmExports;

  constructor(exports: RawWasmExports) {
    this.raw = exports;
  }

  private u8(): Uint8Array {
    return new Uint8Array(this.raw.memory.buffer);
  }

  private u32(): Uint32Array {
    return new Uint32Array(this.raw.memory.buffer);
  }

  private allocBytes(data: Uint8Array): number {
    if (data.length === 0) return 0;
    const ptr = this.raw.alloc(data.length);
    if (ptr === 0) throw new Error(`WASM OOM allocating ${data.length} bytes`);
    this.u8().set(data, ptr);
    return ptr;
  }

  private readCopy(ptr: number, len: number): Uint8Array {
    return this.u8().slice(ptr, ptr + len);
  }

  getVersion(): string {
    const v = this.raw.getCoreVersion();
    return `${(v >> 16) & 0xff}.${(v >> 8) & 0xff}.${v & 0xff}`;
  }

  buildBjnpPacket(
    devType: number,
    cmdCode: number,
    seqNo: number,
    sessionId: number,
    payload?: Uint8Array
  ): Uint8Array {
    this.raw.resetArena();
    const payloadLen = payload ? payload.length : 0;
    const payloadPtr = payload ? this.allocBytes(payload) : 0;
    const outPtr = this.raw.alloc(BJNP_HEADER_LEN + payloadLen);
    const total = this.raw.bjnpBuildPacket(
      outPtr,
      devType,
      cmdCode,
      seqNo & 0xffff,
      sessionId & 0xffff,
      payloadPtr,
      payloadLen
    );
    return this.readCopy(outPtr, total);
  }

  parseBjnpPacket(packet: Uint8Array): ParsedBjnpPacket | null {
    if (packet.length < BJNP_HEADER_LEN) return null;
    this.raw.resetArena();
    const inPtr = this.allocBytes(packet);
    const fieldsPtr = this.raw.alloc(20);
    if (this.raw.bjnpParseHeader(inPtr, packet.length, fieldsPtr) !== 1) return null;

    const u32 = this.u32();
    const idx = fieldsPtr >>> 2;
    const devType = u32[idx + 0];
    const cmdCode = u32[idx + 1];
    const seqNo = u32[idx + 2];
    const sessionId = u32[idx + 3];
    const payloadLen = u32[idx + 4];
    const payload = packet.slice(BJNP_HEADER_LEN, BJNP_HEADER_LEN + payloadLen);
    return { devType, cmdCode, seqNo, sessionId, payloadLen, payload };
  }

  buildBjnpJobDetails(
    devType: number,
    seqNo: number,
    hostname: string,
    username: string,
    jobTitle: string
  ): Uint8Array {
    this.raw.resetArena();
    const hostBytes = textEncoder.encode(hostname);
    const userBytes = textEncoder.encode(username);
    const titleBytes = textEncoder.encode(jobTitle);
    const hostPtr = this.allocBytes(hostBytes);
    const userPtr = this.allocBytes(userBytes);
    const titlePtr = this.allocBytes(titleBytes);
    const outPtr = this.raw.alloc(BJNP_HEADER_LEN + 392);

    const len = this.raw.bjnpBuildJobDetailsPacket(
      outPtr,
      devType,
      seqNo & 0xffff,
      hostPtr,
      hostBytes.length,
      userPtr,
      userBytes.length,
      titlePtr,
      titleBytes.length
    );
    return this.readCopy(outPtr, len);
  }

  parseBjnpDiscoverPayload(payload: Uint8Array): { mac: string; ip: string } | null {
    if (payload.length < 16) return null;
    this.raw.resetArena();
    const inPtr = this.allocBytes(payload);
    const outPtr = this.raw.alloc(16);
    if (this.raw.bjnpParseDiscoverPayload(inPtr, payload.length, outPtr) !== 1) return null;

    const bytes = this.readCopy(outPtr, 10);
    const mac = Array.from(bytes.slice(0, 6))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(":");
    const ip = `${bytes[6]}.${bytes[7]}.${bytes[8]}.${bytes[9]}`;
    return { mac, ip };
  }

  buildScanSimpleCmd(cmdCode: number): Uint8Array {
    this.raw.resetArena();
    const outPtr = this.raw.alloc(16);
    const len = this.raw.scanBuildSimpleCmd(outPtr, cmdCode);
    return this.readCopy(outPtr, len);
  }

  buildScanGammaTable(): Uint8Array {
    this.raw.resetArena();
    const outPtr = this.raw.alloc(2072);
    const len = this.raw.scanBuildGammaTable(outPtr);
    return this.readCopy(outPtr, len);
  }

  buildScanParams(opts: ScanParamOptions): Uint8Array {
    this.raw.resetArena();
    const outPtr = this.raw.alloc(72);
    const source = opts.source === "adf" ? SCAN_SOURCE_ADF : SCAN_SOURCE_FLATBED;
    const mode = opts.colorMode === "grayscale" ? SCAN_MODE_GRAYSCALE : SCAN_MODE_COLOR;
    const len = this.raw.scanBuildScanParams(
      outPtr,
      source,
      opts.dpi,
      opts.x,
      opts.y,
      opts.width,
      opts.height,
      mode
    );
    return this.readCopy(outPtr, len);
  }

  buildScanReadImage(maxChunkBytes = 65536): Uint8Array {
    this.raw.resetArena();
    const outPtr = this.raw.alloc(16);
    const len = this.raw.scanBuildReadImage(outPtr, maxChunkBytes);
    return this.readCopy(outPtr, len);
  }

  decodeScanRawToRgba(
    raw: Uint8Array,
    width: number,
    height: number,
    colorMode: "color" | "grayscale",
    cisLineShift = 0,
    adjust?: { brightness: number; contrast: number }
  ): Uint8Array {
    this.raw.resetArena();
    const rawPtr = this.allocBytes(raw);
    const outLen = width * height * 4;
    const outPtr = this.raw.alloc(outLen);
    this.raw.scanDecodeRawToRgba(
      rawPtr,
      raw.length,
      width,
      height,
      colorMode === "color" ? 1 : 0,
      cisLineShift,
      outPtr
    );

    if (adjust && (adjust.brightness !== 0 || adjust.contrast !== 0)) {
      this.raw.scanAdjustRgba(outPtr, width * height, adjust.brightness, adjust.contrast);
    }

    return this.readCopy(outPtr, outLen);
  }

  encodeRgbaToBmp24(rgba: Uint8Array, width: number, height: number): Uint8Array {
    this.raw.resetArena();
    const rgbaPtr = this.allocBytes(rgba);
    const rowBytes = (width * 3 + 3) & ~3;
    const outSize = 54 + rowBytes * height;
    const outPtr = this.raw.alloc(outSize);
    const written = this.raw.encodeRgbaToBmp24(rgbaPtr, width, height, outPtr);
    return this.readCopy(outPtr, written);
  }
}

export async function loadMx490Wasm(
  source: ArrayBuffer | Uint8Array | string | URL
): Promise<Mx490ScanWasm> {
  const imports: WebAssembly.Imports = {
    env: {
      abort(_msg: number, _file: number, line: number, col: number) {
        throw new Error(`mx490-scan.wasm abort at ${line}:${col}`);
      },
    },
  };

  let bytes: BufferSource;
  if (typeof source === "string" || source instanceof URL) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Failed to fetch WASM (${res.status}): ${source}`);
    bytes = await res.arrayBuffer();
  } else if (source instanceof Uint8Array) {
    bytes = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
  } else {
    bytes = source;
  }

  const { instance } = await WebAssembly.instantiate(bytes, imports);
  return new Mx490ScanWasm(instance.exports as unknown as RawWasmExports);
}
