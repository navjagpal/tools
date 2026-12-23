// Canon PIXMA Generation 3-5 (MX490 series, PID 0x1787) Scanner Engine in AssemblyScript WASM.
// Implements checksummed MP150 command packets, gamma LUT builder, raw scan strip decoding,
// in-place brightness/contrast adjustment, and 24-bit BMP image encoding.

export const SCAN_CMD_START_SESSION: u16 = 0xdb20;
export const SCAN_CMD_SELECT_SOURCE: u16 = 0xdd20;
export const SCAN_CMD_GAMMA: u16 = 0xee20;
export const SCAN_CMD_SCAN_PARAM: u16 = 0xd820;
export const SCAN_CMD_START_SCAN: u16 = 0xd920;
export const SCAN_CMD_GET_STATUS: u16 = 0xda20;
export const SCAN_CMD_READ_IMAGE: u16 = 0xd420;
export const SCAN_CMD_ABORT_SESSION: u16 = 0xef20;

export const SCAN_SOURCE_FLATBED: u8 = 0x01;
export const SCAN_SOURCE_ADF: u8 = 0x02;

export const SCAN_MODE_COLOR: u8 = 0x08;     // 24-bit RGB
export const SCAN_MODE_GRAYSCALE: u8 = 0x04; // 8-bit Gray

@inline
function writeU16BE(ptr: usize, val: u16): void {
  store<u8>(ptr, <u8>((val >> 8) & 0xff));
  store<u8>(ptr + 1, <u8>(val & 0xff));
}

@inline
function writeU32BE(ptr: usize, val: u32): void {
  store<u8>(ptr, <u8>((val >> 24) & 0xff));
  store<u8>(ptr + 1, <u8>((val >> 16) & 0xff));
  store<u8>(ptr + 2, <u8>((val >> 8) & 0xff));
  store<u8>(ptr + 3, <u8>(val & 0xff));
}

@inline
function writeU16LE(ptr: usize, val: u16): void {
  store<u8>(ptr, <u8>(val & 0xff));
  store<u8>(ptr + 1, <u8>((val >> 8) & 0xff));
}

@inline
function writeU32LE(ptr: usize, val: u32): void {
  store<u8>(ptr, <u8>(val & 0xff));
  store<u8>(ptr + 1, <u8>((val >> 8) & 0xff));
  store<u8>(ptr + 2, <u8>((val >> 16) & 0xff));
  store<u8>(ptr + 3, <u8>((val >> 24) & 0xff));
}

/**
 * Canon scanner two's-complement checksum: sum(bytes) + checksum == 0 (mod 256).
 */
export function scanComputeChecksum(ptr: usize, len: i32): u8 {
  let sum: i32 = 0;
  for (let i: i32 = 0; i < len; i++) {
    sum += <i32>load<u8>(ptr + <usize>i);
  }
  return <u8>((-sum) & 0xff);
}

/**
 * Build a 16-byte header-only command packet (START_SESSION, START_SCAN, GET_STATUS, ABORT).
 */
export function scanBuildSimpleCmd(outPtr: usize, cmdCode: u16): i32 {
  memory.fill(outPtr, 0, 16);
  writeU16BE(outPtr + 0, cmdCode);
  return 16;
}

/**
 * Build GAMMA_TABLE (0xee20) packet (16-byte header + 2056-byte body = 2072 bytes).
 * Contains 1024 uint16_le entries for gamma=2.2 correction + trailing Canon checksum.
 */
export function scanBuildGammaTable(outPtr: usize): i32 {
  const bodyLen: u16 = 1024 * 2 + 8; // 0x0808 = 2056
  const totalLen: i32 = 16 + <i32>bodyLen; // 2072
  memory.fill(outPtr, 0, <usize>totalLen);

  writeU16BE(outPtr + 0, SCAN_CMD_GAMMA);
  writeU16BE(outPtr + 14, bodyLen);

  const b = outPtr + 16;
  store<u8>(b + 0, 0x10);
  writeU16BE(b + 2, 0x0804);

  const invGamma: f64 = 1.0 / 2.2;
  for (let i: i32 = 0; i < 1024; i++) {
    const norm = <f64>i / 1023.0;
    let val = <i32>Math.round(Math.pow(norm, invGamma) * 65535.0);
    if (val < 0) val = 0;
    if (val > 65535) val = 65535;
    writeU16LE(b + 4 + <usize>(i * 2), <u16>val);
  }

  store<u8>(b + <usize>(bodyLen - 1), scanComputeChecksum(b, <i32>bodyLen - 1));
  return totalLen;
}

/**
 * Build SCAN_PARAM (0xd820) packet for Gen 3-5 PIXMA (16-byte header + 56-byte body = 72 bytes).
 * `width` must be a multiple of 32 pixels for Canon Gen 2-5 scanners.
 * `source`: 1 = Flatbed, 2 = ADF.
 * `colorMode`: 0x08 = 24-bit Color RGB, 0x04 = 8-bit Grayscale.
 */
export function scanBuildScanParams(
  outPtr: usize,
  source: u8,
  dpi: u16,
  x: u32,
  y: u32,
  width: u32,
  height: u32,
  colorMode: u8
): i32 {
  const bodyLen: u16 = 0x38; // 56 bytes
  memory.fill(outPtr, 0, 72);

  writeU16BE(outPtr + 0, SCAN_CMD_SCAN_PARAM);
  writeU16BE(outPtr + 14, bodyLen);

  const b = outPtr + 16;
  store<u8>(b + 0x00, source);
  store<u8>(b + 0x01, 0x01);
  store<u8>(b + 0x02, 0x01);
  writeU16BE(b + 0x08, dpi | 0x8000);
  writeU16BE(b + 0x0a, dpi | 0x8000);
  writeU32BE(b + 0x0c, x);
  writeU32BE(b + 0x10, y);
  writeU32BE(b + 0x14, width);
  writeU32BE(b + 0x18, height);
  store<u8>(b + 0x1c, colorMode);
  store<u8>(b + 0x1d, colorMode == SCAN_MODE_COLOR ? 24 : 8);
  store<u8>(b + 0x1f, 0x01);
  store<u8>(b + 0x20, 0xff);
  store<u8>(b + 0x21, 0x81);
  store<u8>(b + 0x23, 0x02);
  store<u8>(b + 0x24, 0x01);
  store<u8>(b + 0x30, 0x01);
  store<u8>(b + 0x37, scanComputeChecksum(b, 55));

  return 72;
}

/**
 * Build READ_IMAGE (0xd420) packet requesting `maxChunkBytes` + 8 header bytes.
 */
export function scanBuildReadImage(outPtr: usize, maxChunkBytes: u32): i32 {
  memory.fill(outPtr, 0, 16);
  writeU16BE(outPtr + 0, SCAN_CMD_READ_IMAGE);
  writeU32BE(outPtr + 12, maxChunkBytes + 8);
  return 16;
}

/**
 * Decode raw Canon CIS scan strips (24-bit RGB or 8-bit Grayscale) into RGBA8888 canvas pixels.
 * Supports optional CIS channel vertical shift alignment (`cisLineShift`).
 */
export function scanDecodeRawToRgba(
  rawPtr: usize,
  rawLen: i32,
  width: i32,
  height: i32,
  isColor: i32,
  cisLineShift: i32,
  outRgbaPtr: usize
): i32 {
  const bpp = isColor != 0 ? 3 : 1;
  const rowStride = width * bpp;
  const maxRows = rowStride > 0 ? rawLen / rowStride : 0;
  const rows = maxRows < height ? maxRows : height;

  // Fill white background in case ADF sheet is shorter than requested height
  memory.fill(outRgbaPtr, 0xff, <usize>(width * height * 4));

  for (let y: i32 = 0; y < rows; y++) {
    const dstRow = outRgbaPtr + <usize>(y * width * 4);
    if (isColor != 0) {
      const yR = y;
      const yG = y + cisLineShift < rows ? y + cisLineShift : y;
      const yB = y + cisLineShift * 2 < rows ? y + cisLineShift * 2 : y;

      const srcR = rawPtr + <usize>(yR * rowStride);
      const srcG = rawPtr + <usize>(yG * rowStride);
      const srcB = rawPtr + <usize>(yB * rowStride);

      for (let x: i32 = 0; x < width; x++) {
        const s = x * 3;
        const d = x * 4;
        store<u8>(dstRow + <usize>(d + 0), load<u8>(srcR + <usize>(s + 0)));
        store<u8>(dstRow + <usize>(d + 1), load<u8>(srcG + <usize>(s + 1)));
        store<u8>(dstRow + <usize>(d + 2), load<u8>(srcB + <usize>(s + 2)));
        store<u8>(dstRow + <usize>(d + 3), 0xff);
      }
    } else {
      const srcRow = rawPtr + <usize>(y * rowStride);
      for (let x: i32 = 0; x < width; x++) {
        const v = load<u8>(srcRow + <usize>x);
        const d = x * 4;
        store<u8>(dstRow + <usize>(d + 0), v);
        store<u8>(dstRow + <usize>(d + 1), v);
        store<u8>(dstRow + <usize>(d + 2), v);
        store<u8>(dstRow + <usize>(d + 3), 0xff);
      }
    }
  }

  return width * height * 4;
}

/**
 * In-place fast document brightness/contrast enhancement in WASM (-100..+100).
 */
export function scanAdjustRgba(
  rgbaPtr: usize,
  pixelCount: i32,
  brightness: i32,
  contrast: i32
): void {
  const bOffset: f32 = (<f32>brightness / <f32>100.0) * <f32>255.0;
  const cFactor: f32 = (<f32>259.0 * (<f32>contrast + <f32>255.0)) / (<f32>255.0 * (<f32>259.0 - <f32>contrast));

  for (let i: i32 = 0; i < pixelCount; i++) {
    const p = rgbaPtr + <usize>(i * 4);
    for (let ch: i32 = 0; ch < 3; ch++) {
      let v: f32 = (<f32>load<u8>(p + <usize>ch) - <f32>128.0) * cFactor + <f32>128.0 + bOffset;
      if (v < <f32>0.0) v = <f32>0.0;
      if (v > <f32>255.0) v = <f32>255.0;
      store<u8>(p + <usize>ch, <u8>v);
    }
  }
}

/**
 * Encode RGBA8888 pixels to a standard 24-bit uncompressed BMP file in WASM.
 */
export function encodeRgbaToBmp24(
  rgbaPtr: usize,
  width: i32,
  height: i32,
  outPtr: usize
): i32 {
  const rowBytes = (width * 3 + 3) & ~3;
  const pixelBytes = rowBytes * height;
  const fileSize = 54 + pixelBytes;

  store<u8>(outPtr + 0, 0x42); // 'B'
  store<u8>(outPtr + 1, 0x4d); // 'M'
  writeU32LE(outPtr + 2, <u32>fileSize);
  writeU32LE(outPtr + 6, 0);
  writeU32LE(outPtr + 10, 54);

  writeU32LE(outPtr + 14, 40);
  writeU32LE(outPtr + 18, <u32>width);
  writeU32LE(outPtr + 22, <u32>height);
  writeU16LE(outPtr + 26, 1);
  writeU16LE(outPtr + 28, 24);
  writeU32LE(outPtr + 30, 0);
  writeU32LE(outPtr + 34, <u32>pixelBytes);
  writeU32LE(outPtr + 38, 11811);
  writeU32LE(outPtr + 42, 11811);
  writeU32LE(outPtr + 46, 0);
  writeU32LE(outPtr + 50, 0);

  for (let y: i32 = 0; y < height; y++) {
    const srcRow = rgbaPtr + <usize>((height - 1 - y) * width * 4);
    const dstRow = outPtr + <usize>(54 + y * rowBytes);
    memory.fill(dstRow, 0, <usize>rowBytes);

    for (let x: i32 = 0; x < width; x++) {
      const s = x * 4;
      const d = x * 3;
      store<u8>(dstRow + <usize>(d + 0), load<u8>(srcRow + <usize>(s + 2))); // B
      store<u8>(dstRow + <usize>(d + 1), load<u8>(srcRow + <usize>(s + 1))); // G
      store<u8>(dstRow + <usize>(d + 2), load<u8>(srcRow + <usize>(s + 0))); // R
    }
  }

  return fileSize;
}
