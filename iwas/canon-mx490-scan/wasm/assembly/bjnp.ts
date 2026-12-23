// Canon BJNP (BubbleJet Network Protocol) binary packet codec
//
// 16-byte Big-Endian BJNP Header:
//   [0..3]   "BJNP" magic (0x42, 0x4A, 0x4E, 0x50)
//   [4]      dev_type: 0x01=Printer cmd, 0x02=Scanner cmd, 0x81=Printer resp, 0x82=Scanner resp
//   [5]      cmd_code: 0x01=Discover, 0x10=JobDetails, 0x11=Close, 0x20=Status/Req, 0x21=Send, 0x30=GetID, 0x32=Poll
//   [6..7]   flags/status (uint16 BE, 0x0000 in requests)
//   [8..9]   seq_no (uint16 BE)
//   [10..11] session_id (uint16 BE)
//   [12..15] payload_len (uint32 BE)

export const BJNP_HEADER_LEN: i32 = 16;

export const BJNP_DEV_PRINT_CMD: u8 = 0x01;
export const BJNP_DEV_SCAN_CMD: u8 = 0x02;
export const BJNP_DEV_PRINT_RESP: u8 = 0x81;
export const BJNP_DEV_SCAN_RESP: u8 = 0x82;

export const BJNP_CMD_UDP_DISCOVER: u8 = 0x01;
export const BJNP_CMD_UDP_JOB_DETAILS: u8 = 0x10;
export const BJNP_CMD_UDP_CLOSE: u8 = 0x11;
export const BJNP_CMD_UDP_GET_STATUS: u8 = 0x20;
export const BJNP_CMD_TCP_REQ: u8 = 0x20;
export const BJNP_CMD_TCP_SEND: u8 = 0x21;
export const BJNP_CMD_UDP_GET_ID: u8 = 0x30;
export const BJNP_CMD_UDP_POLL: u8 = 0x32;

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
function readU16BE(ptr: usize): u16 {
  return (<u16>load<u8>(ptr) << 8) | <u16>load<u8>(ptr + 1);
}

@inline
function readU32BE(ptr: usize): u32 {
  return (
    (<u32>load<u8>(ptr) << 24) |
    (<u32>load<u8>(ptr + 1) << 16) |
    (<u32>load<u8>(ptr + 2) << 8) |
    <u32>load<u8>(ptr + 3)
  );
}

/**
 * Write a 16-byte BJNP header + optional payload into outPtr.
 * Returns total packet byte length (16 + payloadLen).
 */
export function bjnpBuildPacket(
  outPtr: usize,
  devType: u8,
  cmdCode: u8,
  seqNo: u16,
  sessionId: u16,
  payloadPtr: usize,
  payloadLen: u32
): i32 {
  store<u8>(outPtr + 0, 0x42); // 'B'
  store<u8>(outPtr + 1, 0x4a); // 'J'
  store<u8>(outPtr + 2, 0x4e); // 'N'
  store<u8>(outPtr + 3, 0x50); // 'P'
  store<u8>(outPtr + 4, devType);
  store<u8>(outPtr + 5, cmdCode);
  writeU16BE(outPtr + 6, 0);
  writeU16BE(outPtr + 8, seqNo);
  writeU16BE(outPtr + 10, sessionId);
  writeU32BE(outPtr + 12, payloadLen);

  if (payloadLen > 0 && payloadPtr != 0) {
    memory.copy(outPtr + <usize>BJNP_HEADER_LEN, payloadPtr, <usize>payloadLen);
  }
  return BJNP_HEADER_LEN + <i32>payloadLen;
}

/**
 * Validate and parse a 16-byte BJNP header at inPtr (with inLen bytes available).
 * Writes parsed fields into outFieldsPtr (5 x u32):
 *   [0] devType, [1] cmdCode, [2] seqNo, [3] sessionId, [4] payloadLen.
 * Returns 1 if valid BJNP packet, 0 if invalid/truncated.
 */
export function bjnpParseHeader(inPtr: usize, inLen: i32, outFieldsPtr: usize): i32 {
  if (inLen < BJNP_HEADER_LEN) return 0;
  if (
    load<u8>(inPtr + 0) != 0x42 ||
    load<u8>(inPtr + 1) != 0x4a ||
    load<u8>(inPtr + 2) != 0x4e ||
    load<u8>(inPtr + 3) != 0x50
  ) {
    return 0;
  }

  store<u32>(outFieldsPtr + 0, <u32>load<u8>(inPtr + 4));
  store<u32>(outFieldsPtr + 4, <u32>load<u8>(inPtr + 5));
  store<u32>(outFieldsPtr + 8, <u32>readU16BE(inPtr + 8));
  store<u32>(outFieldsPtr + 12, <u32>readU16BE(inPtr + 10));
  store<u32>(outFieldsPtr + 16, readU32BE(inPtr + 12));
  return 1;
}

/**
 * Build a 408-byte BJNP session/job details packet (16-byte header + 392-byte body):
 *   [0..7]     reserved zeros
 *   [8..71]    hostname (64 bytes, null-padded ASCII)
 *   [72..135]  username (64 bytes, null-padded ASCII)
 *   [136..391] job title (256 bytes, null-padded ASCII)
 */
export function bjnpBuildJobDetailsPacket(
  outPtr: usize,
  devType: u8,
  seqNo: u16,
  hostPtr: usize,
  hostLen: i32,
  userPtr: usize,
  userLen: i32,
  titlePtr: usize,
  titleLen: i32
): i32 {
  const payloadLen: u32 = 392;
  bjnpBuildPacket(outPtr, devType, BJNP_CMD_UDP_JOB_DETAILS, seqNo, 0, 0, payloadLen);

  const p = outPtr + <usize>BJNP_HEADER_LEN;
  memory.fill(p, 0, <usize>payloadLen);

  const hCopy = hostLen < 63 ? hostLen : 63;
  if (hCopy > 0 && hostPtr != 0) memory.copy(p + 8, hostPtr, <usize>hCopy);

  const uCopy = userLen < 63 ? userLen : 63;
  if (uCopy > 0 && userPtr != 0) memory.copy(p + 72, userPtr, <usize>uCopy);

  const tCopy = titleLen < 255 ? titleLen : 255;
  if (tCopy > 0 && titlePtr != 0) memory.copy(p + 136, titlePtr, <usize>tCopy);

  return BJNP_HEADER_LEN + <i32>payloadLen;
}

/**
 * Parse a BJNP discovery response payload (following the 16-byte header).
 * Writes 10 bytes to outMacIpPtr: [0..5]=MAC, [6..9]=IPv4.
 * Returns 1 on valid IPv4 discovery response, 0 otherwise.
 */
export function bjnpParseDiscoverPayload(
  payloadPtr: usize,
  payloadLen: i32,
  outMacIpPtr: usize
): i32 {
  if (payloadLen < 16) return 0;
  const macLen = load<u8>(payloadPtr + 4);
  const ipLen = load<u8>(payloadPtr + 5);
  if (macLen != 6 || ipLen != 4) return 0;

  memory.copy(outMacIpPtr, payloadPtr + 6, 6);
  memory.copy(outMacIpPtr + 6, payloadPtr + 12, 4);
  return 1;
}
