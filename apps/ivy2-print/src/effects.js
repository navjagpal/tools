/**
 * Optional Canon Mini Print-style image processing (tone, sharpen, dither).
 * Ported from dtgreene/ivy2/effects.py (MIT License) to browser ImageData.
 */

export const PRINT_START_WIDTH = 1280;
export const PRINT_START_HEIGHT = 1920;
export const PRINT_FINAL_WIDTH = 640;
export const PRINT_FINAL_HEIGHT = 1616;

const TONE_MIN_KEY = 0.014;
const TONE_MAX_KEY = 0.1;

const SHARPEN_AMOUNT = 8;
const SHARPEN_LIMIT = 42.5;

const DITHER_RED_MIN = 96;
const DITHER_BLUE_LEVELS = [0, 64, 128, 192, 255];

// Precompute sRGB -> linear LUT (256 entries)
const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB_TO_LINEAR[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function fromLinear(value) {
  const v = value <= 0 ? 0 : value >= 1 ? 1 : value;
  const srgb = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

function getLuminance(r, g, b) {
  return 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
}

function isGraphic(data) {
  const histogram = new Uint32Array(766);
  histogram.fill(1);
  for (let i = 0; i < data.length; i += 4) {
    histogram[data[i] + data[i + 1] + data[i + 2]]++;
  }
  let peaks = 0;
  for (let i = 10; i < 757; i++) {
    const neighborMax = histogram[i - 1] > histogram[i + 1] ? histogram[i - 1] : histogram[i + 1];
    if (histogram[i] > 50 * neighborMax) {
      peaks++;
    }
  }
  return peaks >= 1 && peaks <= 10;
}

/**
 * Adaptive log-luminance tone curve (preserves hue, skips flat graphics).
 */
export function applyTone(imageData) {
  const { data, width, height } = imageData;
  if (isGraphic(data)) return imageData;

  const pixelCount = width * height;
  let logTotal = 0;
  let darkest = 1;
  let brightest = 0;

  for (let i = 0; i < data.length; i += 4) {
    const lum = getLuminance(
      SRGB_TO_LINEAR[data[i]],
      SRGB_TO_LINEAR[data[i + 1]],
      SRGB_TO_LINEAR[data[i + 2]]
    );
    logTotal += Math.log(lum + 1.4e-45);
    if (lum < darkest) darkest = lum;
    if (lum > brightest) brightest = lum;
  }

  if (darkest === brightest || brightest <= 0) return imageData;

  const logAverage = logTotal / pixelCount;
  const logBrightest = Math.log(brightest);
  const key = (logBrightest - logAverage) / (logBrightest + 87.34);

  if (key < TONE_MIN_KEY || key > TONE_MAX_KEY) return imageData;

  const average = Math.exp(logAverage);
  const contrast = 0.3 + 0.7 * Math.pow(key, 1.4);
  const exp6 = Math.exp(6);

  const compress = (lum) => {
    const adaptation = 0.1 * lum + 0.9 * average;
    return lum / (lum + Math.pow(exp6 * adaptation, contrast));
  };

  const low = compress(darkest);
  const high = compress(brightest);
  const range = high - low;
  if (range <= 0) return imageData;

  for (let i = 0; i < data.length; i += 4) {
    const r = SRGB_TO_LINEAR[data[i]];
    const g = SRGB_TO_LINEAR[data[i + 1]];
    const b = SRGB_TO_LINEAR[data[i + 2]];
    const lum = getLuminance(r, g, b);
    if (lum === 0) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      continue;
    }
    const target = (compress(lum) - low) / range;
    const scale = target / lum;
    data[i] = fromLinear(r * scale);
    data[i + 1] = fromLinear(g * scale);
    data[i + 2] = fromLinear(b * scale);
  }

  return imageData;
}

/**
 * Aspect-compensated luminance-only sharpening with halo clamping.
 */
export function applySharpen(imageData) {
  const { data, width, height } = imageData;

  const rowStep =
    (PRINT_FINAL_WIDTH / PRINT_START_WIDTH) /
    (PRINT_FINAL_HEIGHT / PRINT_START_HEIGHT);

  const weights = [];
  let weightSum = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const w = Math.exp(-(dx * dx + (dy * rowStep) * (dy * rowStep)) / 2);
      weights.push(w);
      weightSum += w;
    }
  }

  const blurK = weights.map((w) => w / weightSum);
  const sharpK = blurK.map((w, idx) => (1 - SHARPEN_AMOUNT) * w + (idx === 4 ? SHARPEN_AMOUNT : 0));

  const n = width * height;
  const yBuf = new Float32Array(n);
  const cbBuf = new Float32Array(n);
  const crBuf = new Float32Array(n);

  // Convert RGB -> YCbCr (BT.601 full range, matching Pillow)
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    yBuf[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    cbBuf[p] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    crBuf[p] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  }

  // Convolve interior pixels, keep border pixels unchanged
  for (let row = 1; row < height - 1; row++) {
    const rowOff = row * width;
    for (let col = 1; col < width - 1; col++) {
      const p = rowOff + col;
      let blurred = 0;
      let sharpened = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const base = (row + dy) * width + (col - 1);
        for (let dx = 0; dx < 3; dx++) {
          const val = yBuf[base + dx];
          blurred += val * blurK[k];
          sharpened += val * sharpK[k];
          k++;
        }
      }
      const lo = Math.max(0, blurred - SHARPEN_LIMIT);
      const hi = Math.min(255, blurred + SHARPEN_LIMIT);
      const yOut = Math.max(lo, Math.min(hi, sharpened));

      const cb = cbBuf[p] - 128;
      const cr = crBuf[p] - 128;
      const i = p * 4;
      data[i] = Math.max(0, Math.min(255, Math.round(yOut + 1.402 * cr)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(yOut - 0.344136 * cb - 0.714136 * cr)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(yOut + 1.772 * cb)));
    }
  }

  return imageData;
}

function nearestRedLevel(v) {
  if (v >= DITHER_RED_MIN) {
    return v >= 255 ? 255 : Math.round(v);
  }
  return v < DITHER_RED_MIN / 2 ? 0 : DITHER_RED_MIN;
}

function nearestBlueLevel(v) {
  let best = 0;
  let bestDist = Math.abs(v - 0);
  for (let i = 1; i < DITHER_BLUE_LEVELS.length; i++) {
    const lvl = DITHER_BLUE_LEVELS[i];
    const dist = Math.abs(v - lvl);
    if (dist < bestDist) {
      bestDist = dist;
      best = lvl;
    }
  }
  return best;
}

function ditherChannelInPlace(data, width, height, channelOffset, quantizeFn, preserveThreshold = null) {
  const n = width * height;
  const buf = new Float32Array(n);
  const orig = preserveThreshold !== null ? new Uint8Array(n) : null;

  for (let p = 0, i = channelOffset; p < n; p++, i += 4) {
    buf[p] = data[i];
    if (orig) orig[p] = data[i];
  }

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const p = rowOff + x;
      const oldVal = buf[p];
      const newVal = quantizeFn(oldVal);
      buf[p] = newVal;
      const err = oldVal - newVal;

      if (x + 1 < width) buf[p + 1] += err * (7 / 16);
      if (y + 1 < height) {
        const nextRow = p + width;
        if (x > 0) buf[nextRow - 1] += err * (3 / 16);
        buf[nextRow] += err * (5 / 16);
        if (x + 1 < width) buf[nextRow + 1] += err * (1 / 16);
      }
    }
  }

  for (let p = 0, i = channelOffset; p < n; p++, i += 4) {
    if (orig && orig[p] >= preserveThreshold) {
      data[i] = orig[p];
    } else {
      data[i] = Math.max(0, Math.min(255, Math.round(buf[p])));
    }
  }
}

/**
 * Floyd-Steinberg dithering on red (0, 96..255) and blue (0, 64, 128, 192, 255) channels.
 */
export function applyDither(imageData) {
  const { data, width, height } = imageData;
  ditherChannelInPlace(data, width, height, 0, nearestRedLevel, DITHER_RED_MIN);
  ditherChannelInPlace(data, width, height, 2, nearestBlueLevel, null);
  return imageData;
}

export function applyCanonMiniEffects(imageData, { tone = true, sharpen = true, dither = true } = {}) {
  if (tone) applyTone(imageData);
  if (sharpen) applySharpen(imageData);
  if (dither) applyDither(imageData);
  return imageData;
}
