/**
 * Image framing, preview rendering, and Canon IVY 2 print JPEG preparation.
 */

import {
  PRINT_START_WIDTH,
  PRINT_START_HEIGHT,
  PRINT_FINAL_WIDTH,
  PRINT_FINAL_HEIGHT,
  applyCanonMiniEffects,
} from './effects.js';

/**
 * Draws the source image onto a 2:3 canvas (width x height) honoring fit mode,
 * 90-degree rotation, zoom, pan offsets, and background border color.
 */
export function drawFramedImage(canvas, img, options = {}) {
  const {
    fitMode = 'cover', // 'cover' (auto-crop) | 'contain' (fit with border)
    rotationDeg = 0,   // 0, 90, 180, 270
    zoom = 1,          // >= 1
    panX = 0,          // -1..1 relative to overflow
    panY = 0,          // -1..1 relative to overflow
    background = '#ffffff',
  } = options;

  const cw = canvas.width;
  const ch = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = background;
  ctx.fillRect(0, 0, cw, ch);

  if (!img) return;

  const rad = ((rotationDeg % 360) * Math.PI) / 180;
  const swapped = Math.abs(rotationDeg % 180) === 90;
  const srcW = swapped ? img.naturalHeight : img.naturalWidth;
  const srcH = swapped ? img.naturalWidth : img.naturalHeight;

  const baseScale =
    fitMode === 'cover'
      ? Math.max(cw / srcW, ch / srcH)
      : Math.min(cw / srcW, ch / srcH);

  const scale = baseScale * zoom;
  const drawW = srcW * scale;
  const drawH = srcH * scale;

  const maxPanX = Math.max(0, (drawW - cw) / 2);
  const maxPanY = Math.max(0, (drawH - ch) / 2);
  const offsetX = panX * maxPanX;
  const offsetY = panY * maxPanY;

  ctx.save();
  ctx.translate(cw / 2 + offsetX, ch / 2 + offsetY);
  ctx.rotate(rad);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();
}

/**
 * Generates the exact 640x1616 rotated JPEG bytes expected by the Canon IVY 2.
 */
export async function preparePrintJpeg(img, options = {}) {
  const {
    quality = 0.9,
    effects = { tone: true, sharpen: true, dither: true },
  } = options;

  // Step 1: Render framed image at 1280x1920 (2:3 paper space)
  const stageCanvas = document.createElement('canvas');
  stageCanvas.width = PRINT_START_WIDTH;
  stageCanvas.height = PRINT_START_HEIGHT;
  drawFramedImage(stageCanvas, img, options);

  // Step 2: Scale to printer's rectangular pixel grid (640x1616)
  const printCanvas = document.createElement('canvas');
  printCanvas.width = PRINT_FINAL_WIDTH;
  printCanvas.height = PRINT_FINAL_HEIGHT;
  const pCtx = printCanvas.getContext('2d', { willReadFrequently: true });
  pCtx.imageSmoothingEnabled = true;
  pCtx.imageSmoothingQuality = 'high';
  pCtx.drawImage(stageCanvas, 0, 0, PRINT_FINAL_WIDTH, PRINT_FINAL_HEIGHT);

  // Step 3: Optional Canon Mini Print effects (tone -> sharpen -> dither)
  if (effects && (effects.tone || effects.sharpen || effects.dither)) {
    const imgData = pCtx.getImageData(0, 0, PRINT_FINAL_WIDTH, PRINT_FINAL_HEIGHT);
    applyCanonMiniEffects(imgData, effects);
    pCtx.putImageData(imgData, 0, 0);
  }

  // Step 4: Rotate 180 degrees (required by Canon IVY 2 firmware)
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = PRINT_FINAL_WIDTH;
  finalCanvas.height = PRINT_FINAL_HEIGHT;
  const fCtx = finalCanvas.getContext('2d');
  fCtx.translate(PRINT_FINAL_WIDTH, PRINT_FINAL_HEIGHT);
  fCtx.rotate(Math.PI);
  fCtx.drawImage(printCanvas, 0, 0);

  // Step 5: Encode as JPEG
  const blob = await new Promise((resolve, reject) => {
    finalCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode JPEG'))),
      'image/jpeg',
      quality
    );
  });

  const arrayBuffer = await blob.arrayBuffer();
  return {
    bytes: new Uint8Array(arrayBuffer),
    blob,
    width: PRINT_FINAL_WIDTH,
    height: PRINT_FINAL_HEIGHT,
  };
}
