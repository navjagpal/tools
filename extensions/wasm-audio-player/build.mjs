import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
const publicDir = path.join(__dirname, 'public');
const workersDestDir = path.join(distDir, 'workers');
const licensesDestDir = path.join(distDir, 'licenses');
const watch = process.argv.includes('--watch');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyStaticAssets() {
  if (!watch) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
  fs.mkdirSync(distDir, { recursive: true });
  copyDir(publicDir, distDir);

  // Copy self-hosted MV3 codec worker bundles
  fs.mkdirSync(workersDestDir, { recursive: true });
  const workerFiles = [
    ['@mediabunny/ac3', 'mediabunny-ac3.worker.js'],
    ['@mediabunny/dts', 'mediabunny-dts.worker.js'],
    ['@mediabunny/truehd', 'mediabunny-truehd.worker.js'],
  ];

  for (const [pkg, filename] of workerFiles) {
    const src = path.join(__dirname, 'node_modules', ...pkg.split('/'), 'dist', 'bundles', filename);
    const dest = path.join(workersDestDir, filename);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing mediabunny worker bundle: ${src}`);
    }
    fs.copyFileSync(src, dest);
  }

  // Copy project & third-party license notices into dist/ for MPL-2.0 / LGPL-2.1 compliance
  for (const doc of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    const src = path.join(__dirname, doc);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(distDir, doc));
    }
  }
  fs.mkdirSync(licensesDestDir, { recursive: true });
  const mplSrc = path.join(__dirname, 'node_modules', 'mediabunny', 'LICENSE');
  const lgplSrc = path.join(__dirname, 'node_modules', '@mediabunny', 'ac3', 'licenses', 'ffmpeg', 'COPYING.LGPLv2.1');
  if (fs.existsSync(mplSrc)) fs.copyFileSync(mplSrc, path.join(licensesDestDir, 'MPL-2.0.txt'));
  if (fs.existsSync(lgplSrc)) fs.copyFileSync(lgplSrc, path.join(licensesDestDir, 'LGPL-2.1.txt'));
}

const commonOptions = {
  bundle: true,
  sourcemap: watch,
  minify: !watch,
  target: ['chrome120'],
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
};

const esmEntryPoints = [
  { in: path.join(__dirname, 'src', 'background.ts'), out: 'background' },
  { in: path.join(__dirname, 'src', 'player.ts'), out: 'player' },
  { in: path.join(__dirname, 'src', 'popup.ts'), out: 'popup' },
];

const contentEntryPoints = [
  { in: path.join(__dirname, 'src', 'content.ts'), out: 'content' },
];

async function run() {
  copyStaticAssets();

  if (watch) {
    const esmCtx = await esbuild.context({
      ...commonOptions,
      format: 'esm',
      entryPoints: esmEntryPoints,
      outdir: distDir,
    });
    const contentCtx = await esbuild.context({
      ...commonOptions,
      format: 'iife',
      entryPoints: contentEntryPoints,
      outdir: distDir,
    });
    await Promise.all([esmCtx.watch(), contentCtx.watch()]);
    console.log('Watching for changes...');
  } else {
    await Promise.all([
      esbuild.build({
        ...commonOptions,
        format: 'esm',
        entryPoints: esmEntryPoints,
        outdir: distDir,
      }),
      esbuild.build({
        ...commonOptions,
        format: 'iife',
        entryPoints: contentEntryPoints,
        outdir: distDir,
      }),
    ]);
    console.log('Extension built to dist/');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
