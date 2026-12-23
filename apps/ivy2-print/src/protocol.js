/**
 * Canon IVY 2 / Zoemini 2 Bluetooth RFCOMM protocol over Chrome's Web Serial API.
 *
 * Protocol commands, framing, and error codes ported from dtgreene/ivy2 (MIT License).
 */

export const UUID_CANON_CUSTOM = '00000000-deca-fade-deca-deafdecacaff';
export const UUID_SPP = '00001101-0000-1000-8000-00805f9b34fb';

export const START_CODE = 17167; // 0x430F

export const COMMAND_START_SESSION = 0;
export const COMMAND_GET_STATUS = 257;
export const COMMAND_SETTING_ACCESSORY = 259;
export const COMMAND_PRINT_READY = 769;
export const COMMAND_REBOOT = 65535;

export const ACK_START_SESSION = 0;
export const ACK_GET_STATUS = 257;
export const ACK_SETTING_ACCESSORY = 259;
export const ACK_PRINT_READY = 769;
export const ACK_PRINT_DATA_RECEIVED = 770;
export const ACK_REBOOT = 65535;

export const QUEUE_STATUS_READY = 0;
export const QUEUE_STATUS_PREPARING = 1;
export const QUEUE_STATUS_PRINTING = 4;
export const QUEUE_STATUS_PAPER_JAM = 16;

export const PRINT_BATTERY_MIN = 30;
export const PRINT_DATA_CHUNK = 990;
export const CHUNK_DELAY_MS = 20;

export const PRINTER_ERRORS = {
  17: 'The printer is busy',
  18: 'The printer is too hot',
  19: 'The printer is too cold',
  20: 'The battery is too low',
  21: 'The cover is open',
  22: 'There is no paper',
  23: 'Wrong smart sheet',
  33: 'Print data error',
  34: 'The cover is open',
  35: 'There is no paper',
  36: 'Wrong smart sheet',
  37: 'Camera write error',
};

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

export function buildBaseMessage(command, flag1 = false, flag2 = false) {
  const buf = new Uint8Array(34);
  const view = new DataView(buf.buffer);
  view.setUint16(0, START_CODE, false);
  view.setInt16(2, flag1 ? -1 : 1, false);
  view.setInt8(4, flag1 ? -1 : 32);
  view.setUint16(5, command, false);
  view.setUint8(7, flag2 ? 1 : 0);
  return buf;
}

export function buildStartSessionMessage() {
  return buildBaseMessage(COMMAND_START_SESSION, true, false);
}

export function buildGetStatusMessage() {
  return buildBaseMessage(COMMAND_GET_STATUS, false, false);
}

export function buildGetSettingMessage() {
  return buildBaseMessage(COMMAND_SETTING_ACCESSORY, false, false);
}

export function buildSetSettingMessage(autoPowerOff, colorId) {
  const buf = buildBaseMessage(COMMAND_SETTING_ACCESSORY, false, true);
  buf[8] = autoPowerOff & 0xff;
  buf[9] = colorId & 0xff;
  return buf;
}

export function buildGetPrintReadyMessage(length, flag = false) {
  const buf = buildBaseMessage(COMMAND_PRINT_READY, false, false);
  const view = new DataView(buf.buffer);
  view.setUint32(8, length >>> 0, false);
  buf[12] = 1;
  buf[13] = flag ? 2 : 1;
  return buf;
}

export function buildRebootMessage() {
  const buf = buildBaseMessage(COMMAND_REBOOT, false, true);
  buf[8] = 1;
  return buf;
}

export function parseIncomingMessage(data) {
  if (data.length < 8) {
    throw new Error(`Incoming message too short (${data.length} bytes): ${toHex(data)}`);
  }
  const payload = data.subarray(8);
  const ack = ((data[5] & 0xff) << 8) | (data[6] & 0xff);
  const error = data[7] & 0xff;
  return { data, payload, ack, error };
}

export function parseStartSessionResponse(msg) {
  const { data } = msg;
  if (data.length < 13) {
    throw new Error(`StartSession response too short (${data.length} bytes): ${toHex(data)}`);
  }
  const batteryLevel = (((data[9] & 0xff) << 8) | (data[10] & 0xff)) & 0x7f;
  const mtu = ((data[11] & 0xff) << 8) | (data[12] & 0xff);
  return { batteryLevel, mtu };
}

export function parseStatusResponse(msg) {
  const { payload } = msg;
  const i = ((payload[0] & 0xff) << 8) | (payload[1] & 0xff);
  const errorCode = payload[2] & 0xff;
  const batteryLevel = i & 0x7f;
  const isCharging = ((i >> 7) & 1) === 1;
  const queueStatus = payload[3] & 0xff;
  const queueFlags = ((payload[4] & 0xff) << 8) | (payload[5] & 0xff);
  const progress = payload.length > 6 ? payload[6] & 0xff : 0;

  return {
    errorCode,
    batteryLevel,
    isCharging,
    queueStatus,
    queueFlags,
    progress,
    isCoverOpen: (queueFlags & 1) !== 0,
    isNoPaper: (queueFlags & 2) !== 0,
    isWrongPaper: (queueFlags & 4) !== 0,
    isScanningSmartSheet: (queueFlags & 8) !== 0,
    isWrongSmartSheet: (queueFlags & 16) !== 0,
  };
}

export function parseSettingResponse(msg) {
  const { payload } = msg;
  const autoPowerOff = payload[0] & 0xff;
  const firmwareVersion = `${payload[1]}.${payload[2]}.${payload[3]}`;
  const tmdVersion = payload[5] & 0xff;
  const photosPrinted = ((payload[6] & 0xff) << 8) | (payload[7] & 0xff);
  const colorId = payload[8] & 0xff;

  return {
    autoPowerOff,
    firmwareVersion,
    tmdVersion,
    photosPrinted,
    colorId,
  };
}

export function parsePrintReadyResponse(msg) {
  const { payload } = msg;
  return {
    queueStatus: payload[2] & 0xff,
    errorCode: payload[3] & 0xff,
  };
}

export function describeErrorCode(errorCode) {
  if (!errorCode) return null;
  const desc = PRINTER_ERRORS[errorCode] || 'Unknown printer error';
  return `${desc} (error code ${errorCode})`;
}

export function describeQueueStatus(queueStatus) {
  switch (queueStatus) {
    case QUEUE_STATUS_READY:
      return 'Ready';
    case QUEUE_STATUS_PREPARING:
      return 'Preparing';
    case QUEUE_STATUS_PRINTING:
      return 'Printing';
    case QUEUE_STATUS_PAPER_JAM:
      return 'Paper Jam';
    default:
      return `Unknown (${queueStatus})`;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function concatUint8Arrays(chunks) {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Web Serial client for Canon IVY 2 over Bluetooth Classic RFCOMM.
 */
export class Ivy2WebClient {
  constructor({ onLog = () => {}, onDisconnect = () => {} } = {}) {
    this.onLog = onLog;
    this.onDisconnect = onDisconnect;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.readLoopPromise = null;
    this.isOpen = false;
    this.session = null;

    // Inbound frame assembly
    this._rxChunks = [];
    this._rxLength = 0;
    this._rxSettleTimer = null;
    this._frameQueue = [];
    this._frameWaiters = [];

    // Serialize command/response transactions
    this._txChain = Promise.resolve();
    this._boundPortDisconnect = () => {
      this.onLog('warn', 'Serial port disconnected by OS/printer.');
      this._handleUnexpectedClose();
    };
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  async requestAndConnect({
    serviceUuids = [UUID_CANON_CUSTOM, UUID_SPP],
    filterToBluetooth = false,
    baudRate = 115200,
  } = {}) {
    if (!Ivy2WebClient.isSupported()) {
      throw new Error(
        'Web Serial API is not available. Use Chrome/Edge/ChromeOS in a secure context (https://, http://localhost, or with chrome://flags/#unsafely-treat-insecure-origin-as-secure).'
      );
    }

    const cleanUuids = serviceUuids
      .map((u) => u.trim().toLowerCase())
      .filter(Boolean);

    const requestOptions = {};
    if (cleanUuids.length > 0) {
      requestOptions.allowedBluetoothServiceClassIds = cleanUuids;
      if (filterToBluetooth) {
        requestOptions.filters = cleanUuids.map((id) => ({
          bluetoothServiceClassId: id,
        }));
      }
    }

    this.onLog('info', `Requesting port with options: ${JSON.stringify(requestOptions)}`);
    const port = await navigator.serial.requestPort(requestOptions);
    await this.connectPort(port, { baudRate });
    return this.session;
  }

  async connectPort(port, { baudRate = 115200 } = {}) {
    await this.disconnect();

    this.port = port;
    const info = typeof port.getInfo === 'function' ? port.getInfo() : {};
    this.onLog('info', `Selected port info: ${JSON.stringify(info)}`);

    this.port.addEventListener('disconnect', this._boundPortDisconnect);
    await this.port.open({ baudRate });
    this.isOpen = true;
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this._startReadLoop();

    try {
      this.session = await this.startSession();
      this.onLog(
        'ok',
        `Session started — Battery: ${this.session.batteryLevel}%, MTU: ${this.session.mtu}`
      );
      return this.session;
    } catch (err) {
      this.onLog('error', `Session handshake failed: ${err.message}`);
      await this.disconnect();
      throw err;
    }
  }

  _startReadLoop() {
    this.readLoopPromise = (async () => {
      try {
        while (this.isOpen && this.reader) {
          const { value, done } = await this.reader.read();
          if (done) {
            this.onLog('warn', 'Reader stream closed.');
            break;
          }
          if (value && value.length > 0) {
            this._ingestBytes(value);
          }
        }
      } catch (err) {
        if (this.isOpen) {
          this.onLog('error', `Read loop error: ${err.message}`);
        }
      } finally {
        if (this.isOpen) {
          this._handleUnexpectedClose();
        }
      }
    })();
  }

  _ingestBytes(chunk) {
    this._rxChunks.push(new Uint8Array(chunk));
    this._rxLength += chunk.length;

    if (this._rxSettleTimer) {
      clearTimeout(this._rxSettleTimer);
      this._rxSettleTimer = null;
    }

    // Check if we already have a complete frame:
    // Standard IVY 2 frames start with 0x43 0x0F and are typically 34 bytes (byte[4] == 32 -> 32 + 2 = 34).
    if (this._rxLength >= 8) {
      const combined = concatUint8Arrays(this._rxChunks);
      const isCanonHeader = combined[0] === 0x43 && combined[1] === 0x0f;
      const declaredLen = combined[4];
      const expectedTotal =
        isCanonHeader && declaredLen > 0 && declaredLen < 0xff
          ? declaredLen + 2
          : 34;

      if (combined.length >= expectedTotal) {
        const frame = combined.subarray(0, expectedTotal);
        const remainder = combined.subarray(expectedTotal);
        this._rxChunks = remainder.length > 0 ? [remainder] : [];
        this._rxLength = remainder.length;
        this._emitFrame(frame);
        if (remainder.length > 0) {
          this._scheduleFlush();
        }
        return;
      }
    }

    // Otherwise wait briefly for remaining bytes of a fragmented/shorter packet (e.g. StartSession reply)
    this._scheduleFlush();
  }

  _scheduleFlush() {
    this._rxSettleTimer = setTimeout(() => {
      this._rxSettleTimer = null;
      if (this._rxLength === 0) return;
      const frame = concatUint8Arrays(this._rxChunks);
      this._rxChunks = [];
      this._rxLength = 0;
      this._emitFrame(frame);
    }, 80);
  }

  _emitFrame(frame) {
    this.onLog('rx', `RX (${frame.length}B): ${toHex(frame)}`);
    if (this._frameWaiters.length > 0) {
      const waiter = this._frameWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
    } else {
      this._frameQueue.push(frame);
    }
  }

  _waitForFrame(timeoutMs = 5000) {
    if (this._frameQueue.length > 0) {
      return Promise.resolve(this._frameQueue.shift());
    }
    return new Promise((resolve, reject) => {
      if (!this.isOpen) {
        reject(new Error('Printer is not connected'));
        return;
      }
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const idx = this._frameWaiters.indexOf(waiter);
        if (idx >= 0) this._frameWaiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for printer reply after ${timeoutMs}ms`));
      }, timeoutMs);
      this._frameWaiters.push(waiter);
    });
  }

  async _writeRaw(bytes, { log = true } = {}) {
    if (!this.isOpen || !this.writer) {
      throw new Error('Printer is not connected');
    }
    if (log) {
      this.onLog('tx', `TX (${bytes.length}B): ${toHex(bytes)}`);
    }
    await this.writer.write(bytes);
  }

  _enqueue(fn) {
    const next = this._txChain.then(fn, fn);
    this._txChain = next.catch(() => {});
    return next;
  }

  async _performCommand(messageBytes, expectedAck, timeoutMs = 5000) {
    return this._enqueue(async () => {
      this._frameQueue.length = 0;
      await this._writeRaw(messageBytes);
      const raw = await this._waitForFrame(timeoutMs);
      const msg = parseIncomingMessage(raw);
      if (msg.ack !== expectedAck) {
        throw new Error(`Invalid ACK: expected ${expectedAck}, got ${msg.ack}`);
      }
      return msg;
    });
  }

  async startSession() {
    const msg = await this._performCommand(
      buildStartSessionMessage(),
      ACK_START_SESSION,
      6000
    );
    return parseStartSessionResponse(msg);
  }

  async getStatus() {
    const msg = await this._performCommand(buildGetStatusMessage(), ACK_GET_STATUS);
    return parseStatusResponse(msg);
  }

  async getSetting() {
    const msg = await this._performCommand(
      buildGetSettingMessage(),
      ACK_SETTING_ACCESSORY
    );
    return parseSettingResponse(msg);
  }

  async setAutoPowerOff(minutes) {
    const current = await this.getSetting();
    await this._performCommand(
      buildSetSettingMessage(minutes, current.colorId),
      ACK_SETTING_ACCESSORY
    );
    return this.getSetting();
  }

  async reboot() {
    await this._performCommand(buildRebootMessage(), ACK_REBOOT);
  }

  /**
   * Sends a prepared JPEG (Uint8Array) to the printer and optionally polls print progress.
   */
  async printJpeg(jpegBytes, {
    waitForCompletion = true,
    transferTimeoutMs = 60000,
    printTimeoutMs = 120000,
    onProgress = () => {},
  } = {}) {
    return this._enqueue(async () => {
      onProgress({ phase: 'checking', percent: 0, message: 'Checking printer status...' });

      // 1. Check status
      this._frameQueue.length = 0;
      await this._writeRaw(buildGetStatusMessage());
      const statusMsg = parseIncomingMessage(await this._waitForFrame(5000));
      if (statusMsg.ack !== ACK_GET_STATUS) {
        throw new Error(`Unexpected ACK for GetStatus: ${statusMsg.ack}`);
      }
      const status = parseStatusResponse(statusMsg);

      if (status.batteryLevel < PRINT_BATTERY_MIN) {
        throw new Error(`Battery too low to print (${status.batteryLevel}%, minimum ${PRINT_BATTERY_MIN}%).`);
      }
      if (status.isCoverOpen) {
        throw new Error('The printer cover is open.');
      }
      if (status.isNoPaper) {
        throw new Error('There is no paper loaded in the printer.');
      }
      if (status.isWrongSmartSheet) {
        throw new Error('Wrong Smart Sheet detected.');
      }
      if (status.isWrongPaper) {
        this.onLog('warn', 'Printer reports wrong paper type (continuing like official app).');
      }

      // 2. Get settings (matches official app / dtgreene/ivy2 sequence)
      await this._writeRaw(buildGetSettingMessage());
      const settingMsg = parseIncomingMessage(await this._waitForFrame(5000));
      if (settingMsg.ack !== ACK_SETTING_ACCESSORY) {
        throw new Error(`Unexpected ACK for GetSetting: ${settingMsg.ack}`);
      }

      // 3. Get print ready
      onProgress({ phase: 'preparing', percent: 0, message: 'Preparing printer...' });
      await this._writeRaw(buildGetPrintReadyMessage(jpegBytes.length));
      const readyMsg = parseIncomingMessage(await this._waitForFrame(5000));
      if (readyMsg.ack !== ACK_PRINT_READY) {
        throw new Error(`Unexpected ACK for GetPrintReady: ${readyMsg.ack}`);
      }
      const ready = parsePrintReadyResponse(readyMsg);

      if (
        ready.queueStatus === QUEUE_STATUS_PREPARING ||
        ready.queueStatus === QUEUE_STATUS_PRINTING
      ) {
        throw new Error('The printer is already printing.');
      }
      if (ready.queueStatus === QUEUE_STATUS_PAPER_JAM) {
        throw new Error('Paper jam reported by printer.');
      }
      if (ready.errorCode !== 0) {
        throw new Error(describeErrorCode(ready.errorCode));
      }
      if (ready.queueStatus !== QUEUE_STATUS_READY) {
        throw new Error(`Printer not ready (queue status ${ready.queueStatus}).`);
      }

      // 4. Stream JPEG in 990-byte chunks with 20ms pacing
      const total = jpegBytes.length;
      this.onLog('info', `Uploading JPEG (${total} bytes) in ${PRINT_DATA_CHUNK}-byte chunks...`);
      let offset = 0;
      while (offset < total) {
        const end = Math.min(offset + PRINT_DATA_CHUNK, total);
        const chunk = jpegBytes.subarray(offset, end);
        await this._writeRaw(chunk, { log: false });
        offset = end;
        onProgress({
          phase: 'uploading',
          percent: Math.round((offset / total) * 100),
          bytesSent: offset,
          totalBytes: total,
          message: `Sending image... ${Math.round((offset / total) * 100)}% (${(offset / 1024).toFixed(1)} / ${(total / 1024).toFixed(1)} KB)`,
        });
        if (offset < total) {
          await sleep(CHUNK_DELAY_MS);
        }
      }

      // 5. Wait for ACK_PRINT_DATA_RECEIVED (770)
      onProgress({ phase: 'ack', percent: 100, message: 'Waiting for printer confirmation...' });
      const ackRaw = await this._waitForFrame(transferTimeoutMs);
      const ackMsg = parseIncomingMessage(ackRaw);
      if (ackMsg.ack !== ACK_PRINT_DATA_RECEIVED) {
        throw new Error(`Expected ACK ${ACK_PRINT_DATA_RECEIVED}, got ${ackMsg.ack}`);
      }
      if (ackMsg.error !== 0) {
        throw new Error(describeErrorCode(ackMsg.error));
      }

      this.onLog('ok', 'Data transfer confirmed! Printing started.');
      if (!waitForCompletion) {
        onProgress({ phase: 'done', percent: 100, message: 'Sent to printer!' });
        return;
      }

      // 6. Poll print progress
      const deadline = Date.now() + printTimeoutMs;
      let delayMs = 1000;
      while (Date.now() + delayMs < deadline) {
        await sleep(delayMs);
        delayMs = 3000;

        await this._writeRaw(buildGetStatusMessage());
        const pollMsg = parseIncomingMessage(await this._waitForFrame(5000));
        if (pollMsg.ack !== ACK_GET_STATUS) continue;
        const poll = parseStatusResponse(pollMsg);

        if (poll.queueStatus === QUEUE_STATUS_READY) {
          this.onLog('ok', 'Print complete!');
          onProgress({ phase: 'done', percent: 100, message: 'Print complete!' });
          return;
        }
        if (poll.queueStatus === QUEUE_STATUS_PAPER_JAM) {
          throw new Error('Paper jam occurred during printing.');
        }
        if (poll.errorCode !== 0) {
          throw new Error(describeErrorCode(poll.errorCode));
        }

        onProgress({
          phase: 'printing',
          percent: poll.progress,
          message: `${describeQueueStatus(poll.queueStatus)}... ${poll.progress}%`,
        });
      }

      throw new Error(`Print did not finish within ${Math.round(printTimeoutMs / 1000)}s.`);
    });
  }

  _handleUnexpectedClose() {
    this.isOpen = false;
    this.session = null;
    this._rejectAllWaiters(new Error('Connection closed'));
    this.onDisconnect();
  }

  _rejectAllWaiters(err) {
    while (this._frameWaiters.length > 0) {
      const waiter = this._frameWaiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  async disconnect() {
    this.isOpen = false;
    this.session = null;
    if (this._rxSettleTimer) {
      clearTimeout(this._rxSettleTimer);
      this._rxSettleTimer = null;
    }
    this._rxChunks = [];
    this._rxLength = 0;
    this._frameQueue = [];
    this._rejectAllWaiters(new Error('Disconnected'));

    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock();
      }
    } catch {}
    this.reader = null;

    try {
      if (this.writer) {
        await this.writer.close().catch(() => {});
        this.writer.releaseLock();
      }
    } catch {}
    this.writer = null;

    if (this.port) {
      try {
        this.port.removeEventListener('disconnect', this._boundPortDisconnect);
        await this.port.close().catch(() => {});
      } catch {}
    }
    this.port = null;
  }
}
