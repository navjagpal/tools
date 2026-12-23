// Entry point for Canon PIXMA MX490 Scanner AssemblyScript WebAssembly core.

export {
  BJNP_HEADER_LEN,
  BJNP_DEV_PRINT_CMD,
  BJNP_DEV_SCAN_CMD,
  BJNP_DEV_PRINT_RESP,
  BJNP_DEV_SCAN_RESP,
  BJNP_CMD_UDP_DISCOVER,
  BJNP_CMD_UDP_JOB_DETAILS,
  BJNP_CMD_UDP_CLOSE,
  BJNP_CMD_UDP_GET_STATUS,
  BJNP_CMD_TCP_REQ,
  BJNP_CMD_TCP_SEND,
  BJNP_CMD_UDP_GET_ID,
  BJNP_CMD_UDP_POLL,
  bjnpBuildPacket,
  bjnpParseHeader,
  bjnpBuildJobDetailsPacket,
  bjnpParseDiscoverPayload,
} from "./bjnp";

export {
  SCAN_CMD_START_SESSION,
  SCAN_CMD_SELECT_SOURCE,
  SCAN_CMD_GAMMA,
  SCAN_CMD_SCAN_PARAM,
  SCAN_CMD_START_SCAN,
  SCAN_CMD_GET_STATUS,
  SCAN_CMD_READ_IMAGE,
  SCAN_CMD_ABORT_SESSION,
  SCAN_SOURCE_FLATBED,
  SCAN_SOURCE_ADF,
  SCAN_MODE_COLOR,
  SCAN_MODE_GRAYSCALE,
  scanComputeChecksum,
  scanBuildSimpleCmd,
  scanBuildGammaTable,
  scanBuildScanParams,
  scanBuildReadImage,
  scanDecodeRawToRgba,
  scanAdjustRgba,
  encodeRgbaToBmp24,
} from "./scan";

let arenaBase: usize = 0;
let arenaOffset: usize = 0;
let arenaCapacity: usize = 0;

export function alloc(size: i32): usize {
  if (size <= 0) return 0;
  const aligned: usize = (<usize>size + 7) & ~(<usize>7);

  if (arenaBase == 0) {
    // Reserve strictly after all top-level AssemblyScript heap allocations
    const mark = heap.alloc(16);
    arenaBase = (mark + 15) & ~(<usize>15);
    arenaOffset = arenaBase;
    arenaCapacity = <usize>memory.size() << 16;
  }

  const neededEnd = arenaOffset + aligned;
  if (neededEnd > arenaCapacity) {
    const extraBytes = neededEnd - arenaCapacity;
    const extraPages = <i32>((extraBytes + 65535) >> 16) + 16;
    if (memory.grow(extraPages) < 0) return 0;
    arenaCapacity = <usize>memory.size() << 16;
  }

  const ptr = arenaOffset;
  arenaOffset = neededEnd;
  return ptr;
}

export function resetArena(): void {
  if (arenaBase != 0) {
    arenaOffset = arenaBase;
  }
}

export function getCoreVersion(): i32 {
  return 0x000100; // v0.1.0
}
