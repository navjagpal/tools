import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;

      // Rounded rect SDF
      const dx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - r), 0);
      const dy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - r), 0);
      const dist = Math.hypot(dx, dy) - r;
      if (dist > 0.5) {
        buf[idx + 3] = 0;
        continue;
      }
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - dist));

      // Stremio-inspired deep violet -> electric cyan gradient
      const t = (nx * 0.65 + ny * 0.35);
      let cr = Math.round(123 * (1 - t) + 67 * t);
      let cg = Math.round(91 * (1 - t) + 56 * t);
      let cb = Math.round(245 * (1 - t) + 202 * t);

      // Subtle inner glow
      const glow = Math.max(0, 1 - Math.hypot(nx - 0.32, ny - 0.28) * 1.6);
      cr = Math.min(255, Math.round(cr + glow * 42));
      cg = Math.min(255, Math.round(cg + glow * 28));
      cb = Math.min(255, Math.round(cb + glow * 35));

      // White play triangle centered slightly left + cyan soundwave arc on right
      const px = nx - 0.33;
      const py = ny - 0.5;
      const triWidth = 0.28;
      const inTriangle = px >= 0 && px <= triWidth && Math.abs(py) <= (triWidth - px) * 0.78;

      // Two subtle audio wave arcs on the right side
      const wx = nx - 0.54;
      const wy = ny - 0.5;
      const wr = Math.hypot(wx, wy);
      const waveAngleOk = wx > 0.02 && Math.abs(Math.atan2(wy, wx)) < 0.72;
      const inWave1 = waveAngleOk && Math.abs(wr - 0.17) < 0.032;
      const inWave2 = waveAngleOk && Math.abs(wr - 0.27) < 0.032;

      if (inTriangle) {
        cr = 255;
        cg = 255;
        cb = 255;
      } else if (inWave1 || inWave2) {
        cr = 56;
        cg = 232;
        cb = 245;
      }

      buf[idx] = cr;
      buf[idx + 1] = cg;
      buf[idx + 2] = cb;
      buf[idx + 3] = Math.round(bgAlpha * 255);
    }
  }
  return encodePng(size, size, buf);
}

for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), renderIcon(size));
}
console.log('Generated icons in public/icons/');
