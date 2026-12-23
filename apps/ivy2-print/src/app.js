import {
  Ivy2WebClient,
  UUID_CANON_CUSTOM,
  UUID_SPP,
  describeQueueStatus,
  describeErrorCode,
} from './protocol.js';
import { drawFramedImage, preparePrintJpeg } from './image.js';

const $ = (id) => document.getElementById(id);

const els = {
  connectionChip: $('connectionChip'),
  connectionChipText: $('connectionChipText'),
  statusDot: $('statusDot'),
  contextBadge: $('contextBadge'),
  reconnectBtn: $('reconnectBtn'),
  connectBtn: $('connectBtn'),
  disconnectBtn: $('disconnectBtn'),
  unsupportedBanner: $('unsupportedBanner'),
  unsupportedReason: $('unsupportedReason'),

  fileInput: $('fileInput'),
  chooseBtnText: $('chooseBtnText'),
  rotateBtn: $('rotateBtn'),
  resetCropBtn: $('resetCropBtn'),
  dropZone: $('dropZone'),
  previewCanvas: $('previewCanvas'),
  emptyState: $('emptyState'),
  stageCaption: $('stageCaption'),

  fitModeGroup: $('fitModeGroup'),
  borderColor: $('borderColor'),
  zoomSlider: $('zoomSlider'),
  zoomValue: $('zoomValue'),
  qualitySlider: $('qualitySlider'),
  qualityValue: $('qualityValue'),

  fxMaster: $('fxMaster'),
  fxTone: $('fxTone'),
  fxSharpen: $('fxSharpen'),
  fxDither: $('fxDither'),
  downloadJpegBtn: $('downloadJpegBtn'),

  printProgressWrap: $('printProgressWrap'),
  printProgressLabel: $('printProgressLabel'),
  printProgressPct: $('printProgressPct'),
  printProgressBar: $('printProgressBar'),
  printBtn: $('printBtn'),
  printBtnText: $('printBtnText'),

  ivyLedBar: $('ivyLedBar'),
  batteryFill: $('batteryFill'),
  refreshStatusBtn: $('refreshStatusBtn'),
  rebootBtn: $('rebootBtn'),
  statBattery: $('statBattery'),
  statQueue: $('statQueue'),
  statCover: $('statCover'),
  statPaper: $('statPaper'),
  statFirmware: $('statFirmware'),
  statPrints: $('statPrints'),
  sleepGroup: $('sleepGroup'),

  useCanonUuid: $('useCanonUuid'),
  useSppUuid: $('useSppUuid'),
  keepAlive: $('keepAlive'),
  filterBtOnly: $('filterBtOnly'),
  customUuid: $('customUuid'),

  logOutput: $('logOutput'),
  copyLogBtn: $('copyLogBtn'),
  clearLogBtn: $('clearLogBtn'),
};

const state = {
  connected: false,
  printing: false,
  savedPort: null,
  keepAliveTimer: null,
  img: null,
  fileName: '',
  fitMode: 'cover',
  rotationDeg: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  background: '#ffffff',
  quality: 0.9,
  dragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragOrigPanX: 0,
  dragOrigPanY: 0,
};

function appendLog(level, message) {
  const ts = new Date().toLocaleTimeString([], { hour12: false });
  const span = document.createElement('span');
  span.className = `log-${level}`;
  span.textContent = `[${ts}] [${level.toUpperCase()}] ${message}\n`;
  els.logOutput.appendChild(span);
  els.logOutput.scrollTop = els.logOutput.scrollHeight;
}

const client = new Ivy2WebClient({
  onLog: appendLog,
  onDisconnect: () => {
    setConnectedUI(false);
  },
});

function stopKeepAlive() {
  if (state.keepAliveTimer) {
    clearInterval(state.keepAliveTimer);
    state.keepAliveTimer = null;
  }
}

function syncKeepAlive() {
  stopKeepAlive();
  if (!state.connected || !els.keepAlive.checked) return;
  state.keepAliveTimer = setInterval(async () => {
    if (!state.connected || state.printing) return;
    try {
      const status = await client.getStatus();
      renderStatus(status);
    } catch {
      // Disconnect handler updates UI if dropped
    }
  }, 18000);
}

async function checkSavedPorts() {
  if (!Ivy2WebClient.isSupported() || !window.isSecureContext) return;
  try {
    const ports = await navigator.serial.getPorts();
    const sppPort =
      ports.find(
        (p) => p.getInfo?.().bluetoothServiceClassId?.toLowerCase() === UUID_SPP
      ) || ports[0];
    state.savedPort = sppPort || null;
    els.reconnectBtn.classList.toggle('hidden', state.connected || !state.savedPort);
  } catch {
    state.savedPort = null;
  }
}

function checkEnvironment() {
  const secure = window.isSecureContext;
  const serial = Ivy2WebClient.isSupported();

  if (secure && serial) {
    els.contextBadge.textContent = 'Web Serial Ready';
    els.contextBadge.className = 'diag-hint ok';
    checkSavedPorts();
    return;
  }

  els.contextBadge.textContent = 'Unavailable';
  els.contextBadge.className = 'diag-hint warn';
  els.connectBtn.disabled = true;
  els.unsupportedBanner.classList.remove('hidden');

  if (!secure) {
    els.unsupportedReason.textContent =
      `This origin (${window.location.origin}) is not a secure context. ` +
      `Open via https://, http://localhost, or add ${window.location.origin} to chrome://flags/#unsafely-treat-insecure-origin-as-secure.`;
  } else {
    els.unsupportedReason.textContent =
      'Use a desktop Chromium browser (Chrome, Edge, or ChromeOS) version 117+ with Bluetooth RFCOMM Web Serial support.';
  }
}

function updateLedBar() {
  els.ivyLedBar.className = 'ivy-led';
  if (state.printing) {
    els.ivyLedBar.classList.add('printing');
  } else if (state.connected) {
    els.ivyLedBar.classList.add('ready');
  }
}

function setSleepButtonsEnabled(enabled) {
  els.sleepGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.disabled = !enabled;
  });
}

function setConnectedUI(connected) {
  state.connected = connected;
  els.statusDot.classList.toggle('connected', connected);
  els.connectionChip.classList.toggle('connected', connected);
  els.connectionChipText.textContent = connected ? 'Connected' : 'Not connected';
  els.connectBtn.classList.toggle('hidden', connected);
  els.disconnectBtn.classList.toggle('hidden', !connected);
  els.reconnectBtn.classList.toggle('hidden', connected || !state.savedPort);
  els.refreshStatusBtn.disabled = !connected;
  els.rebootBtn.disabled = !connected;
  setSleepButtonsEnabled(connected);
  updateLedBar();
  updatePrintButtonState();

  if (connected) {
    syncKeepAlive();
  } else {
    stopKeepAlive();
    els.statBattery.textContent = '—';
    els.batteryFill.style.width = '0%';
    els.batteryFill.className = 'battery-fill';
    els.statQueue.textContent = 'Not connected';
    els.statQueue.className = 'device-state';
    els.statCover.textContent = '—';
    els.statCover.className = 'mini-val';
    els.statPaper.textContent = '—';
    els.statPaper.className = 'mini-val';
    els.statFirmware.textContent = '—';
    els.statPrints.textContent = '—';
    els.sleepGroup.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
  }
}

function updatePrintButtonState() {
  els.printBtn.disabled = !state.connected || !state.img || state.printing;
  if (state.printing) {
    els.printBtnText.textContent = 'Printing...';
  } else if (!state.connected) {
    els.printBtnText.textContent = 'Connect IVY 2 to Print';
  } else if (!state.img) {
    els.printBtnText.textContent = 'Choose a Photo to Print';
  } else {
    els.printBtnText.textContent = 'Print Sticker';
  }
}

function renderStatus(status) {
  const pct = Math.max(0, Math.min(100, status.batteryLevel));
  els.batteryFill.style.width = `${pct}%`;
  els.batteryFill.className =
    'battery-fill' + (pct < 30 ? ' err' : pct < 50 ? ' warn' : '');
  els.statBattery.textContent = `${pct}%${status.isCharging ? ' ⚡' : ''}`;

  const qText = status.errorCode
    ? describeErrorCode(status.errorCode)
    : describeQueueStatus(status.queueStatus);
  els.statQueue.textContent = qText;
  els.statQueue.className =
    'device-state ' + (status.errorCode || status.queueStatus === 16 ? 'err' : 'ok');

  els.statCover.textContent = status.isCoverOpen ? 'Open' : 'Closed';
  els.statCover.className = 'mini-val ' + (status.isCoverOpen ? 'err' : 'ok');

  let paperText = 'Ready';
  let paperClass = 'ok';
  if (status.isNoPaper) {
    paperText = 'Empty';
    paperClass = 'err';
  } else if (status.isWrongSmartSheet) {
    paperText = 'Wrong Sheet';
    paperClass = 'err';
  } else if (status.isWrongPaper) {
    paperText = 'Check Paper';
    paperClass = 'warn';
  } else if (status.isScanningSmartSheet) {
    paperText = 'Calibrating';
    paperClass = 'warn';
  }
  els.statPaper.textContent = paperText;
  els.statPaper.className = 'mini-val ' + paperClass;
}

function renderSettings(settings) {
  els.statFirmware.textContent = `${settings.firmwareVersion}`;
  els.statPrints.textContent = String(settings.photosPrinted);
  const val = String(settings.autoPowerOff);
  els.sleepGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.min === val);
  });
}

async function refreshPrinterInfo() {
  if (!state.connected) return;
  try {
    const status = await client.getStatus();
    renderStatus(status);
    const settings = await client.getSetting();
    renderSettings(settings);
  } catch (err) {
    appendLog('error', `Failed to read printer info: ${err.message}`);
  }
}

function getSelectedUuids() {
  const uuids = [];
  if (els.useSppUuid.checked) uuids.push(UUID_SPP);
  if (els.useCanonUuid.checked) uuids.push(UUID_CANON_CUSTOM);
  const extra = els.customUuid.value.trim();
  if (extra) uuids.push(extra);
  return uuids;
}

els.connectBtn.addEventListener('click', async () => {
  els.connectBtn.disabled = true;
  els.connectBtn.textContent = 'Connecting...';
  try {
    await client.requestAndConnect({
      serviceUuids: getSelectedUuids(),
      filterToBluetooth: els.filterBtOnly.checked,
    });
    state.savedPort = client.port;
    setConnectedUI(true);
    await refreshPrinterInfo();
  } catch (err) {
    if (err.name === 'NotFoundError') {
      appendLog('info', 'Port selection cancelled.');
    } else {
      appendLog('error', `Connect failed: ${err.message}`);
    }
    setConnectedUI(false);
  } finally {
    els.connectBtn.disabled = false;
    els.connectBtn.textContent = 'Connect IVY 2';
  }
});

els.reconnectBtn.addEventListener('click', async () => {
  if (!state.savedPort) return;
  els.reconnectBtn.disabled = true;
  els.reconnectBtn.textContent = 'Reconnecting...';
  try {
    await client.connectPort(state.savedPort);
    setConnectedUI(true);
    await refreshPrinterInfo();
  } catch (err) {
    appendLog('error', `Reconnect failed: ${err.message}`);
    setConnectedUI(false);
  } finally {
    els.reconnectBtn.disabled = false;
    els.reconnectBtn.textContent = 'Reconnect';
  }
});

els.disconnectBtn.addEventListener('click', async () => {
  await client.disconnect();
  setConnectedUI(false);
  appendLog('info', 'Disconnected.');
});

els.keepAlive.addEventListener('change', () => syncKeepAlive());
els.refreshStatusBtn.addEventListener('click', () => refreshPrinterInfo());

els.sleepGroup.addEventListener('click', async (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn || btn.disabled || !state.connected) return;
  const minutes = Number(btn.dataset.min);
  setSleepButtonsEnabled(false);
  try {
    const updated = await client.setAutoPowerOff(minutes);
    renderSettings(updated);
    appendLog('ok', `Auto sleep set to ${updated.autoPowerOff} min.`);
  } catch (err) {
    appendLog('error', `Failed to save auto sleep: ${err.message}`);
  } finally {
    setSleepButtonsEnabled(state.connected);
  }
});

els.rebootBtn.addEventListener('click', async () => {
  if (!confirm('Reboot the Canon IVY 2 printer?')) return;
  try {
    await client.reboot();
    appendLog('ok', 'Reboot command sent.');
    await client.disconnect();
    setConnectedUI(false);
  } catch (err) {
    appendLog('error', `Reboot failed: ${err.message}`);
  }
});

// Master Canon Color Tuning switch <-> individual checkboxes
els.fxMaster.addEventListener('change', () => {
  const on = els.fxMaster.checked;
  els.fxTone.checked = on;
  els.fxSharpen.checked = on;
  els.fxDither.checked = on;
});

function syncMasterSwitch() {
  els.fxMaster.checked = els.fxTone.checked || els.fxSharpen.checked || els.fxDither.checked;
}
els.fxTone.addEventListener('change', syncMasterSwitch);
els.fxSharpen.addEventListener('change', syncMasterSwitch);
els.fxDither.addEventListener('change', syncMasterSwitch);

// Photo framing & preview
function renderPreview() {
  drawFramedImage(els.previewCanvas, state.img, {
    fitMode: state.fitMode,
    rotationDeg: state.rotationDeg,
    zoom: state.zoom,
    panX: state.panX,
    panY: state.panY,
    background: state.background,
  });
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    state.img = img;
    state.fileName = file.name || 'photo.jpg';
    state.rotationDeg = 0;
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    els.zoomSlider.value = '1';
    els.zoomValue.textContent = '1.00×';
    els.zoomSlider.disabled = false;
    els.rotateBtn.disabled = false;
    els.resetCropBtn.disabled = false;
    els.downloadJpegBtn.disabled = false;
    els.chooseBtnText.textContent = 'Change Photo';
    els.emptyState.classList.add('hidden');
    els.dropZone.classList.add('has-image');
    els.stageCaption.classList.add('visible');
    updatePrintButtonState();
    renderPreview();
    appendLog('info', `Loaded "${state.fileName}" (${img.naturalWidth}×${img.naturalHeight}).`);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    appendLog('error', 'Could not decode the selected image.');
  };
  img.src = url;
}

els.fileInput.addEventListener('change', (e) => {
  if (e.target.files?.[0]) loadImageFile(e.target.files[0]);
});

// Click empty stage to pick a photo
els.dropZone.addEventListener('click', () => {
  if (!state.img) {
    els.fileInput.click();
  }
});

els.dropZone.addEventListener('keydown', (e) => {
  if (!state.img && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropZone.classList.add('drag-over');
});
els.dropZone.addEventListener('dragleave', () => {
  els.dropZone.classList.remove('drag-over');
});
els.dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.dropZone.classList.remove('drag-over');
  const file = e.dataTransfer?.files?.[0];
  if (file) loadImageFile(file);
});

window.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      loadImageFile(item.getAsFile());
      break;
    }
  }
});

els.dropZone.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  state.dragging = true;
  state.dragStartX = e.clientX;
  state.dragStartY = e.clientY;
  state.dragOrigPanX = state.panX;
  state.dragOrigPanY = state.panY;
  els.dropZone.classList.add('dragging');
  els.dropZone.setPointerCapture(e.pointerId);
});

els.dropZone.addEventListener('pointermove', (e) => {
  if (!state.dragging) return;
  const rect = els.dropZone.getBoundingClientRect();
  const dx = (e.clientX - state.dragStartX) / (rect.width * 0.5);
  const dy = (e.clientY - state.dragStartY) / (rect.height * 0.5);
  state.panX = Math.max(-1, Math.min(1, state.dragOrigPanX + dx));
  state.panY = Math.max(-1, Math.min(1, state.dragOrigPanY + dy));
  renderPreview();
});

const stopDrag = () => {
  state.dragging = false;
  els.dropZone.classList.remove('dragging');
};
els.dropZone.addEventListener('pointerup', stopDrag);
els.dropZone.addEventListener('pointercancel', stopDrag);

els.fitModeGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  state.fitMode = btn.dataset.fit;
  els.fitModeGroup.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderPreview();
});

function setActiveSwatch(colorHex) {
  document.querySelectorAll('.swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color.toLowerCase() === colorHex.toLowerCase());
  });
}

els.borderColor.addEventListener('input', (e) => {
  state.background = e.target.value;
  setActiveSwatch(state.background);
  renderPreview();
});

document.querySelectorAll('.swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.background = btn.dataset.color;
    els.borderColor.value = btn.dataset.color;
    setActiveSwatch(state.background);
    // Switch to Fit + Border automatically if user clicks a border swatch while unzoomed
    if (state.fitMode === 'cover' && state.img) {
      state.fitMode = 'contain';
      els.fitModeGroup.querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.fit === 'contain')
      );
    }
    renderPreview();
  });
});

els.zoomSlider.addEventListener('input', (e) => {
  state.zoom = parseFloat(e.target.value);
  els.zoomValue.textContent = `${state.zoom.toFixed(2)}×`;
  renderPreview();
});

els.qualitySlider.addEventListener('input', (e) => {
  state.quality = parseInt(e.target.value, 10) / 100;
  els.qualityValue.textContent = `${e.target.value}%`;
});

els.rotateBtn.addEventListener('click', () => {
  state.rotationDeg = (state.rotationDeg + 90) % 360;
  renderPreview();
});

els.resetCropBtn.addEventListener('click', () => {
  state.rotationDeg = 0;
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  els.zoomSlider.value = '1';
  els.zoomValue.textContent = '1.00×';
  renderPreview();
});

function getImagePipelineOptions() {
  return {
    fitMode: state.fitMode,
    rotationDeg: state.rotationDeg,
    zoom: state.zoom,
    panX: state.panX,
    panY: state.panY,
    background: state.background,
    quality: state.quality,
    effects: {
      tone: els.fxTone.checked,
      sharpen: els.fxSharpen.checked,
      dither: els.fxDither.checked,
    },
  };
}

els.downloadJpegBtn.addEventListener('click', async () => {
  if (!state.img) return;
  els.downloadJpegBtn.disabled = true;
  try {
    const t0 = performance.now();
    const { blob, bytes } = await preparePrintJpeg(state.img, getImagePipelineOptions());
    appendLog('info', `Prepared print JPEG (${(bytes.length / 1024).toFixed(1)} KB) in ${Math.round(performance.now() - t0)}ms.`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ivy2-print-payload.jpg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (err) {
    appendLog('error', `Failed to prepare JPEG: ${err.message}`);
  } finally {
    els.downloadJpegBtn.disabled = false;
  }
});

function setProgress(visible, label = '', pct = 0) {
  els.printProgressWrap.classList.toggle('hidden', !visible);
  els.printProgressLabel.textContent = label;
  els.printProgressPct.textContent = `${pct}%`;
  els.printProgressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

els.printBtn.addEventListener('click', async () => {
  if (!state.connected || !state.img || state.printing) return;

  state.printing = true;
  updateLedBar();
  updatePrintButtonState();
  setProgress(true, 'Preparing photo...', 0);

  try {
    const t0 = performance.now();
    const { bytes } = await preparePrintJpeg(state.img, getImagePipelineOptions());
    appendLog(
      'info',
      `Image encoded in ${Math.round(performance.now() - t0)}ms (${(bytes.length / 1024).toFixed(1)} KB).`
    );

    await client.printJpeg(bytes, {
      waitForCompletion: true,
      onProgress: ({ phase, message, percent }) => {
        const friendly =
          phase === 'done'
            ? 'Sticker printed!'
            : phase === 'uploading'
              ? 'Sending to your IVY 2...'
              : message;
        setProgress(true, friendly, percent ?? 0);
      },
    });

    await refreshPrinterInfo();
  } catch (err) {
    appendLog('error', `Print failed: ${err.message}`);
    setProgress(true, `Error: ${err.message}`, 0);
  } finally {
    state.printing = false;
    updateLedBar();
    updatePrintButtonState();
  }
});

els.clearLogBtn.addEventListener('click', () => {
  els.logOutput.textContent = '';
});

els.copyLogBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(els.logOutput.textContent);
    els.copyLogBtn.textContent = 'Copied!';
    setTimeout(() => (els.copyLogBtn.textContent = 'Copy'), 1200);
  } catch {
    appendLog('warn', 'Clipboard write failed.');
  }
});

checkEnvironment();
updatePrintButtonState();
renderPreview();
appendLog('info', 'Ready. Pair your Canon IVY 2 in Bluetooth settings, then click Connect IVY 2.');
