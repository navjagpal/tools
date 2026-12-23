import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStartSessionMessage,
  buildGetStatusMessage,
  buildGetSettingMessage,
  buildSetSettingMessage,
  buildGetPrintReadyMessage,
  buildRebootMessage,
  parseIncomingMessage,
  parseStartSessionResponse,
  parseStatusResponse,
  parseSettingResponse,
  parsePrintReadyResponse,
  toHex,
} from '../src/protocol.js';
import { applyCanonMiniEffects } from '../src/effects.js';

test('StartSession message matches dtgreene/ivy2 exact bytes', () => {
  const msg = buildStartSessionMessage();
  assert.equal(msg.length, 34);
  // >HhbHB (17167, -1, -1, 0, 0) -> 43 0f ff ff ff 00 00 00 + 26 zero bytes
  assert.equal(toHex(msg.subarray(0, 8)), '43 0f ff ff ff 00 00 00');
  assert.ok(msg.subarray(8).every((b) => b === 0));
});

test('GetStatus message matches dtgreene/ivy2 exact bytes', () => {
  const msg = buildGetStatusMessage();
  assert.equal(msg.length, 34);
  // >HhbHB (17167, 1, 32, 257, 0) -> 43 0f 00 01 20 01 01 00
  assert.equal(toHex(msg.subarray(0, 8)), '43 0f 00 01 20 01 01 00');
});

test('SetSetting message packs autoPowerOff and colorId at offset 8', () => {
  const msg = buildSetSettingMessage(5, 2);
  assert.equal(toHex(msg.subarray(0, 10)), '43 0f 00 01 20 01 03 01 05 02');
});

test('GetPrintReady message packs big-endian uint32 length + 01 01', () => {
  const msg = buildGetPrintReadyMessage(0x00012345);
  assert.equal(toHex(msg.subarray(0, 14)), '43 0f 00 01 20 03 01 00 00 01 23 45 01 01');
});

test('Reboot message packs command 65535, flag2=1, byte8=1', () => {
  const msg = buildRebootMessage();
  assert.equal(toHex(msg.subarray(0, 9)), '43 0f 00 01 20 ff ff 01 01');
});

test('Response parsers decode battery, charging, flags, firmware, and print count', () => {
  // StartSession reply: battery=85 (0x55), mtu=990 (0x03DE)
  const startRaw = new Uint8Array(34);
  startRaw.set([0x43, 0x0f, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x55, 0x03, 0xde]);
  const startParsed = parseStartSessionResponse(parseIncomingMessage(startRaw));
  assert.deepEqual(startParsed, { batteryLevel: 85, mtu: 990 });

  // GetStatus reply: battery=72 (0x48) + charging bit (0x80) -> 0xC8; error=0; queue=4 (printing); flags=0x0003 (cover open + no paper); progress=64
  const statusRaw = new Uint8Array(34);
  statusRaw.set([0x43, 0x0f, 0x00, 0x01, 0x20, 0x01, 0x01, 0x00, 0x00, 0xc8, 0x00, 0x04, 0x00, 0x03, 64]);
  const statusParsed = parseStatusResponse(parseIncomingMessage(statusRaw));
  assert.equal(statusParsed.batteryLevel, 72);
  assert.equal(statusParsed.isCharging, true);
  assert.equal(statusParsed.queueStatus, 4);
  assert.equal(statusParsed.isCoverOpen, true);
  assert.equal(statusParsed.isNoPaper, true);
  assert.equal(statusParsed.isWrongPaper, false);
  assert.equal(statusParsed.progress, 64);

  // GetSetting reply: autoPowerOff=5, fw=1.2.3, tmd=7, prints=42, colorId=1
  const setRaw = new Uint8Array(34);
  setRaw.set([0x43, 0x0f, 0x00, 0x01, 0x20, 0x01, 0x03, 0x00, 5, 1, 2, 3, 0, 7, 0, 42, 1]);
  const setParsed = parseSettingResponse(parseIncomingMessage(setRaw));
  assert.deepEqual(setParsed, {
    autoPowerOff: 5,
    firmwareVersion: '1.2.3',
    tmdVersion: 7,
    photosPrinted: 42,
    colorId: 1,
  });

  // GetPrintReady reply: queue=0, error=0
  const readyRaw = new Uint8Array(34);
  readyRaw.set([0x43, 0x0f, 0x00, 0x01, 0x20, 0x03, 0x01, 0x00, 0, 0, 0, 0]);
  const readyParsed = parsePrintReadyResponse(parseIncomingMessage(readyRaw));
  assert.deepEqual(readyParsed, { queueStatus: 0, errorCode: 0 });
});

test('Canon Mini effects run cleanly on synthetic RGBA buffer', () => {
  const width = 16;
  const height = 16;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i * 7) % 256;
    data[i * 4 + 1] = (i * 13) % 256;
    data[i * 4 + 2] = (i * 29) % 256;
    data[i * 4 + 3] = 255;
  }
  const res = applyCanonMiniEffects({ data, width, height });
  assert.equal(res.data.length, width * height * 4);
});
