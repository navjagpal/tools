import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const fixturesDir = path.join(rootDir, '.test-fixtures');

const CHROME_OVERRIDE = process.env.CHROME_PATH || undefined;

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
}

function generateFixtures() {
  fs.mkdirSync(fixturesDir, { recursive: true });

  // 1. H.264 + E-AC-3 5.1 MKV (the #1 Debrid WEB-DL format that fails audio in Chrome)
  const eac3Path = path.join(fixturesDir, 'test-eac3-51.mkv');
  if (!fs.existsSync(eac3Path)) {
    console.log('Generating test-eac3-51.mkv (H.264 + E-AC-3 5.1)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a', 'eac3', '-ac', '6', '-b:a', '384k',
      eac3Path,
    ]);
  }

  // 2. H.264 + Dual AC-3 audio tracks (5.1 English + 2.0 French)
  const ac3DualPath = path.join(fixturesDir, 'test-ac3-dual.mkv');
  if (!fs.existsSync(ac3DualPath)) {
    console.log('Generating test-ac3-dual.mkv (H.264 + dual AC-3 tracks)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6',
      '-map', '0:v', '-map', '1:a', '-map', '2:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a:0', 'ac3', '-ac:a:0', '6', '-b:a:0', '384k',
      '-metadata:s:a:0', 'language=eng', '-metadata:s:a:0', 'title=English 5.1',
      '-c:a:1', 'ac3', '-ac:a:1', '2', '-b:a:1', '192k',
      '-metadata:s:a:1', 'language=fra', '-metadata:s:a:1', 'title=French Stereo',
      ac3DualPath,
    ]);
  }

  // 3. H.264 + DTS 5.1 MKV
  const dtsPath = path.join(fixturesDir, 'test-dts.mkv');
  if (!fs.existsSync(dtsPath)) {
    console.log('Generating test-dts.mkv (H.264 + DTS 5.1)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=523:sample_rate=48000:duration=5',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a', 'dca', '-strict', '-2', '-ac', '6', '-b:a', '768k',
      dtsPath,
    ]);
  }

  // 4. H.264 + TrueHD 5.1 MKV
  const truehdPath = path.join(fixturesDir, 'test-truehd.mkv');
  if (!fs.existsSync(truehdPath)) {
    console.log('Generating test-truehd.mkv (H.264 + TrueHD 5.1)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=5',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a', 'truehd', '-strict', '-2', '-ac', '6',
      truehdPath,
    ]);
  }

  // 5. H.264 + AAC 2.0 MKV (native WebCodecs baseline)
  const aacPath = path.join(fixturesDir, 'test-aac.mkv');
  if (!fs.existsSync(aacPath)) {
    console.log('Generating test-aac.mkv (H.264 + AAC 2.0)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=5',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a', 'aac', '-ac', '2', '-b:a', '128k',
      aacPath,
    ]);
  }

  // 6. SRT subtitle file
  const srtPath = path.join(fixturesDir, 'test-sub.srt');
  fs.writeFileSync(
    srtPath,
    `1\n00:00:00,000 --> 00:00:04,500\nHello from WASM Player subtitles!\n\n2\n00:00:04,500 --> 00:00:14,000\nSecond subtitle cue\n`,
    'utf8'
  );

  // 7. Embedded MKV subtitle fixture (14s H.264 + E-AC-3 5.1 + embedded English SRT track)
  const embeddedSubSrt = path.join(fixturesDir, 'embedded-en.srt');
  fs.writeFileSync(
    embeddedSubSrt,
    `1\n00:00:00,000 --> 00:00:14,000\nEmbedded MKV subtitle works!\n`,
    'utf8'
  );
  const embeddedMkvPath = path.join(fixturesDir, 'test-embedded-sub.mkv');
  if (!fs.existsSync(embeddedMkvPath)) {
    console.log('Generating test-embedded-sub.mkv (14s H.264 + E-AC-3 5.1 + embedded SRT)...');
    runFfmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=14',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=14',
      '-i', embeddedSubSrt,
      '-map', '0:v', '-map', '1:a', '-map', '2:s',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-g', '24',
      '-c:a', 'eac3', '-ac', '6', '-b:a', '384k',
      '-c:s', 'srt',
      '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=English Embedded',
      embeddedMkvPath,
    ]);
  }
}

/**
 * Serves fixture files with HTTP Range support (206) and INTENTIONALLY NO CORS headers,
 * matching real-world Debrid CDNs. Also supports /redirect/<file> (302) like Torrentio.
 */
function startFixtureServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/redirect/')) {
        const target = '/' + urlPath.slice('/redirect/'.length);
        res.writeHead(302, { Location: target });
        res.end();
        return;
      }

      if (urlPath.startsWith('/subtitles/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            subtitles: [
              {
                id: 'sub-fr-1',
                url: `http://127.0.0.1:${server.address().port}/test-sub.srt?lang=fr`,
                lang: 'fra',
                subtitleFileName: 'French.WEB-DL.srt',
              },
              {
                id: 'sub-en-generic',
                url: `http://127.0.0.1:${server.address().port}/test-sub.srt?lang=en1`,
                lang: 'eng',
                subtitleFileName: 'Generic.CAM.srt',
              },
              {
                id: 'sub-en-best',
                url: `http://127.0.0.1:${server.address().port}/test-sub.srt?lang=en2`,
                lang: 'eng',
                subtitleFileName: 'Game.of.Thrones.S01E01.1080p.AMZN.WEB-DL-NTb.srt',
              },
            ],
          })
        );
        return;
      }

      const filename = path.basename(urlPath);
      const filePath = path.join(fixturesDir, filename);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const stat = fs.statSync(filePath);
      const total = stat.size;
      const contentType = filename.endsWith('.srt') ? 'text/plain; charset=utf-8' : 'video/x-matroska';
      const range = req.headers.range;

      // Intentionally NO Access-Control-Allow-Origin header to prove extension host_permissions bypass CORS!
      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        if (!match) {
          res.writeHead(416);
          res.end();
          return;
        }
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': total,
          'Content-Type': contentType,
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          fs.createReadStream(filePath).pipe(res);
        }
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function waitForPlayback(page, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const snap = await page.evaluate(() => {
      const p = window.__WASM_PLAYER__;
      if (!p) return null;
      return {
        state: p.getState(),
        info: p.getMediaInfo(),
        telemetry: p.getTelemetry(),
        time: p.getCurrentTime(),
      };
    });
    if (snap?.state === 'error') {
      const errText = await page.locator('#error-message').textContent();
      throw new Error(`Player entered error state: ${errText}`);
    }
    if (snap && snap.state === 'playing' && snap.telemetry.audioBuffersDecoded >= 5 && snap.telemetry.videoFramesRendered >= 5) {
      return snap;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const finalSnap = await page.evaluate(() => ({
    state: window.__WASM_PLAYER__?.getState(),
    info: window.__WASM_PLAYER__?.getMediaInfo(),
    telemetry: window.__WASM_PLAYER__?.getTelemetry(),
    err: document.getElementById('error-message')?.textContent,
  }));
  throw new Error(`Timed out waiting for playback. Final state: ${JSON.stringify(finalSnap)}`);
}

async function checkCanvasHasNonBlackPixels(page) {
  return page.evaluate(() => {
    const c = document.getElementById('video-canvas');
    if (!c || c.width === 0 || c.height === 0) return false;
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(0, 0, Math.min(c.width, 160), Math.min(c.height, 90)).data;
    let nonZero = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 10 || data[i + 1] > 10 || data[i + 2] > 10) nonZero++;
    }
    return nonZero > 100;
  });
}

async function main() {
  if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
    throw new Error('dist/ not built. Run `npm run build` first.');
  }

  generateFixtures();
  const { server, port } = await startFixtureServer();
  const userDataDirGate = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-wasm-gate-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-wasm-e2e-'));
  const grantedDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stremio-wasm-granted-dist-'));

  console.log(`Browser: ${CHROME_OVERRIDE || 'Playwright Chrome for Testing'}`);
  console.log(`Fixture server: http://127.0.0.1:${port}`);

  let gateContext;
  let context;
  try {
    // ------------------------------------------------------------------
    // TEST 0: Unmodified production dist/ — verify optional_host_permissions gate
    // ------------------------------------------------------------------
    console.log('\n[Test 0] Unmodified production manifest — optional host permission gate...');
    gateContext = await chromium.launchPersistentContext(userDataDirGate, {
      ...(CHROME_OVERRIDE ? { executablePath: CHROME_OVERRIDE } : { channel: 'chromium' }),
      headless: true,
      args: [
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--autoplay-policy=no-user-gesture-required',
        '--no-sandbox',
      ],
    });
    let [gateSw] = gateContext.serviceWorkers();
    if (!gateSw) {
      gateSw = await gateContext.waitForEvent('serviceworker', { timeout: 10000 });
    }
    const gateExtId = new URL(gateSw.url()).hostname;
    const gatePage = await gateContext.newPage();
    const eac3Url = `http://127.0.0.1:${port}/redirect/test-eac3-51.mkv`;
    await gatePage.goto(`chrome-extension://${gateExtId}/player.html?src=${encodeURIComponent(eac3Url)}&title=Test+DDP+5.1`);
    await gatePage.waitForSelector('#permission-box:not(.hidden)', { timeout: 8000 });
    const hostBtnText = (await gatePage.locator('#perm-grant-host-btn').textContent())?.trim();
    assert(hostBtnText?.includes('127.0.0.1'), `Expected host button to mention 127.0.0.1, got "${hostBtnText}"`);
    await gatePage.goto(`chrome-extension://${gateExtId}/popup.html`);
    await gatePage.waitForSelector('#opt-all-hosts');
    const allHostsInitial = await gatePage.locator('#opt-all-hosts').isChecked();
    assert(allHostsInitial === false, 'Expected #opt-all-hosts to be unchecked at install time');
    await gateContext.close();
    gateContext = null;
    console.log(`  PASS: Permission gate displayed ("${hostBtnText}") and popup #opt-all-hosts starts unchecked`);

    // Create a temp copy of dist/ with http://127.0.0.1/* granted (simulating user clicking Allow in Chrome's native dialog)
    fs.cpSync(distDir, grantedDistDir, { recursive: true });
    const manifestPath = path.join(grantedDistDir, 'manifest.json');
    const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifestJson.host_permissions = [...(manifestJson.host_permissions || []), 'http://127.0.0.1/*'];
    fs.writeFileSync(manifestPath, JSON.stringify(manifestJson, null, 2));

    context = await chromium.launchPersistentContext(userDataDir, {
      ...(CHROME_OVERRIDE ? { executablePath: CHROME_OVERRIDE } : { channel: 'chromium' }),
      headless: true,
      args: [
        `--disable-extensions-except=${grantedDistDir}`,
        `--load-extension=${grantedDistDir}`,
        '--autoplay-policy=no-user-gesture-required',
        '--no-sandbox',
      ],
    });

    // Get MV3 extension ID from service worker
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    }
    const extId = new URL(sw.url()).hostname;
    console.log(`Loaded MV3 Extension ID (post-grant playback suite): ${extId}`);

    const baseExtUrl = `chrome-extension://${extId}`;
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`console.error: ${msg.text()}`);
    });

    // ------------------------------------------------------------------
    // TEST 1: E-AC-3 5.1 MKV over 302 redirect + NO CORS headers + Seek
    // ------------------------------------------------------------------
    console.log('\n[Test 1] E-AC-3 5.1 MKV (CORS-less 302 redirect + HTTP Range + Seeking)...');
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(eac3Url)}&title=Test+DDP+5.1`);
    const snap1 = await waitForPlayback(page);

    assert(snap1.info.video?.codec === 'avc', `Expected avc video, got ${snap1.info.video?.codec}`);
    assert(snap1.info.audioTracks[0]?.codec === 'eac3', `Expected eac3 audio, got ${snap1.info.audioTracks[0]?.codec}`);
    assert(snap1.info.audioTracks[0]?.channels === 6, `Expected 6ch, got ${snap1.info.audioTracks[0]?.channels}`);
    assert(snap1.info.audioTracks[0]?.isWasm === true, 'Expected isWasm === true for eac3');
    assert(snap1.telemetry.audioPeakRms > 0.05, `Expected non-silent E-AC-3 audio RMS > 0.05, got ${snap1.telemetry.audioPeakRms}`);
    assert(await checkCanvasHasNonBlackPixels(page), 'Expected rendered video pixels on canvas');

    const pillText1 = await page.locator('#codec-pill').textContent();
    assert(pillText1?.includes('E-AC-3 5.1 (WASM)'), `Unexpected codec pill: ${pillText1}`);

    // Test seeking to t = 3.2s
    await page.evaluate(() => window.__WASM_PLAYER__.seek(3.2));
    await new Promise((r) => setTimeout(r, 700));
    const afterSeekTime = await page.evaluate(() => window.__WASM_PLAYER__.getCurrentTime());
    assert(afterSeekTime >= 3.2 && afterSeekTime <= 5.5, `Expected time near 3.2s after seek, got ${afterSeekTime}`);
    console.log(`  PASS: E-AC-3 5.1 WASM decoded (RMS=${snap1.telemetry.audioPeakRms.toFixed(3)}, frames=${snap1.telemetry.videoFramesRendered}, seek->${afterSeekTime.toFixed(2)}s, pill="${pillText1}")`);

    // ------------------------------------------------------------------
    // TEST 2: Dual AC-3 tracks + Live Audio Track Switching
    // ------------------------------------------------------------------
    console.log('\n[Test 2] Dual AC-3 MKV (5.1 English + 2.0 French) + live track switch...');
    const ac3Url = `http://127.0.0.1:${port}/test-ac3-dual.mkv`;
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(ac3Url)}&title=Dual+AC3`);
    const snap2 = await waitForPlayback(page);

    assert(snap2.info.audioTracks.length === 2, `Expected 2 audio tracks, got ${snap2.info.audioTracks.length}`);
    assert(snap2.info.audioTracks[0].codec === 'ac3' && snap2.info.audioTracks[0].isWasm, 'Expected track 0 to be WASM AC-3');
    assert(snap2.telemetry.audioPeakRms > 0.05, `Expected non-silent AC-3 audio, got RMS=${snap2.telemetry.audioPeakRms}`);

    await page.selectOption('#audio-track-select', '1');
    await new Promise((r) => setTimeout(r, 700));
    const snap2After = await page.evaluate(() => ({
      info: window.__WASM_PLAYER__.getMediaInfo(),
      state: window.__WASM_PLAYER__.getState(),
      pill: document.getElementById('codec-pill')?.textContent,
    }));
    assert(snap2After.info.activeAudioIndex === 1, `Expected activeAudioIndex=1, got ${snap2After.info.activeAudioIndex}`);
    assert(snap2After.state === 'playing', `Expected playing after track switch, got ${snap2After.state}`);
    assert(snap2After.pill?.includes('AC-3 2.0 (WASM)'), `Expected pill updated to 2.0, got ${snap2After.pill}`);
    console.log(`  PASS: AC-3 5.1 -> live switched to French AC-3 2.0 (pill="${snap2After.pill}")`);

    // ------------------------------------------------------------------
    // TEST 3: DTS 5.1 MKV
    // ------------------------------------------------------------------
    console.log('\n[Test 3] DTS 5.1 MKV (WASM @mediabunny/dts)...');
    const dtsUrl = `http://127.0.0.1:${port}/test-dts.mkv`;
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(dtsUrl)}&title=DTS+Test`);
    const snap3 = await waitForPlayback(page);

    assert(snap3.info.audioTracks[0]?.codec === 'dts', `Expected dts audio, got ${snap3.info.audioTracks[0]?.codec}`);
    assert(snap3.info.audioTracks[0]?.isWasm === true, 'Expected isWasm === true for dts');
    assert(snap3.telemetry.audioPeakRms > 0.05, `Expected non-silent DTS audio, got RMS=${snap3.telemetry.audioPeakRms}`);
    assert(await checkCanvasHasNonBlackPixels(page), 'Expected rendered video pixels for DTS MKV');
    console.log(`  PASS: DTS 5.1 WASM decoded (RMS=${snap3.telemetry.audioPeakRms.toFixed(3)}, frames=${snap3.telemetry.videoFramesRendered})`);

    // ------------------------------------------------------------------
    // TEST 4: TrueHD 5.1 MKV
    // ------------------------------------------------------------------
    console.log('\n[Test 4] TrueHD 5.1 MKV (WASM @mediabunny/truehd)...');
    const truehdUrl = `http://127.0.0.1:${port}/test-truehd.mkv`;
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(truehdUrl)}&title=TrueHD+Test`);
    const snapTrueHd = await waitForPlayback(page);

    assert(snapTrueHd.info.audioTracks[0]?.codec === 'truehd', `Expected truehd audio, got ${snapTrueHd.info.audioTracks[0]?.codec}`);
    assert(snapTrueHd.info.audioTracks[0]?.isWasm === true, 'Expected isWasm === true for truehd');
    assert(snapTrueHd.telemetry.audioPeakRms > 0.05, `Expected non-silent TrueHD audio, got RMS=${snapTrueHd.telemetry.audioPeakRms}`);
    assert(await checkCanvasHasNonBlackPixels(page), 'Expected rendered video pixels for TrueHD MKV');
    console.log(`  PASS: TrueHD 5.1 WASM decoded (RMS=${snapTrueHd.telemetry.audioPeakRms.toFixed(3)}, frames=${snapTrueHd.telemetry.videoFramesRendered})`);

    // ------------------------------------------------------------------
    // TEST 5: Native AAC 2.0 MKV + External SRT Subtitles
    // ------------------------------------------------------------------
    console.log('\n[Test 5] AAC 2.0 MKV (native WebCodecs) + SRT subtitles...');
    const aacUrl = `http://127.0.0.1:${port}/test-aac.mkv`;
    const subUrl = `http://127.0.0.1:${port}/test-sub.srt`;
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(aacUrl)}&sub=${encodeURIComponent(subUrl)}&title=AAC+Subs`);
    const snap4 = await waitForPlayback(page);

    assert(snap4.info.audioTracks[0]?.codec === 'aac', `Expected aac, got ${snap4.info.audioTracks[0]?.codec}`);
    assert(snap4.info.audioTracks[0]?.isWasm === false, 'Expected isWasm === false for AAC');
    assert(snap4.telemetry.audioPeakRms > 0.05, `Expected non-silent AAC audio, got RMS=${snap4.telemetry.audioPeakRms}`);
    const subText = (await page.locator('#subtitle-overlay').textContent())?.trim();
    assert(subText === 'Hello from WASM Player subtitles!', `Expected subtitle text, got "${subText}"`);
    console.log(`  PASS: Native AAC + SRT subtitle rendered ("${subText}")`);

    // ------------------------------------------------------------------
    // TEST 6: Extension Popup + Settings Persistence
    // ------------------------------------------------------------------
    console.log('\n[Test 6] Extension Popup & chrome.storage.sync persistence...');
    await page.goto(`${baseExtUrl}/popup.html`);
    await page.waitForSelector('#opt-auto-silent');
    const initialChecked = await page.locator('#opt-auto-silent').isChecked();
    assert(initialChecked === true, 'Expected default autoLaunchOnSilentAudio === true');
    await page.locator('#opt-auto-always').check();
    await page.reload();
    await page.waitForSelector('#opt-auto-always');
    const persisted = await page.locator('#opt-auto-always').isChecked();
    assert(persisted === true, 'Expected autoLaunchAlways setting to persist');
    // Reset autoLaunchAlways to false for Test 7 manual banner click verification
    await page.locator('#opt-auto-always').uncheck();
    await page.locator('#opt-auto-silent').uncheck();
    console.log('  PASS: Popup UI & storage persistence verified');

    // ------------------------------------------------------------------
    // TEST 7: Stremio Web content script -> Banner -> Background -> Player Tab
    // ------------------------------------------------------------------
    console.log('\n[Test 7] Stremio Web content script injection & handoff to WASM Player...');
    const stremioPage = await context.newPage();
    await stremioPage.route('https://web.stremio.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html><head><title>Stremio - Dune Test</title></head><body>
          <video id="stremio-vid" src="${eac3Url}" controls muted autoplay></video>
        </body></html>`,
      });
    });

    const streamPayload = Buffer.from(JSON.stringify({ url: eac3Url, title: 'Dune Test (DDP 5.1)' })).toString('base64');
    await stremioPage.goto(
      `https://web.stremio.com/#/player/${encodeURIComponent(streamPayload)}/https%3A%2F%2Ftorrentio.strem.fun/https%3A%2F%2Fv3-cinemeta.strem.io/series/tt0944947/tt0944947%3A1%3A1`
    );
    await stremioPage.waitForSelector('#stremio-wasm-banner.swp-visible', { timeout: 8000 });

    // Clicking "Open Player" sends OPEN_PLAYER -> background.js opens a new player.html tab
    const newPagePromise = context.waitForEvent('page', { timeout: 10000 });
    await stremioPage.locator('#stremio-wasm-banner .swp-open-btn').click();
    const handoffPage = await newPagePromise;
    await handoffPage.waitForLoadState('domcontentloaded');
    const handoffUrl = new URL(handoffPage.url());
    assert(handoffUrl.searchParams.get('mediaType') === 'series', `Expected mediaType=series, got ${handoffUrl.searchParams.get('mediaType')}`);
    assert(handoffUrl.searchParams.get('videoId') === 'tt0944947:1:1', `Expected videoId=tt0944947:1:1, got ${handoffUrl.searchParams.get('videoId')}`);
    const snap7 = await waitForPlayback(handoffPage);
    assert(snap7.info.audioTracks[0]?.codec === 'eac3' && snap7.info.audioTracks[0]?.isWasm, 'Expected E-AC-3 WASM handoff');
    assert(snap7.telemetry.audioPeakRms > 0.05, 'Expected non-silent audio after Stremio handoff');
    await handoffPage.close();
    await stremioPage.close();
    console.log('  PASS: Stremio Web banner -> mediaType/videoId handoff -> WASM E-AC-3 playback verified');

    // ------------------------------------------------------------------
    // TEST 8: OpenSubtitles v3 Picker + Release Matching + Next Ep Button
    // ------------------------------------------------------------------
    console.log('\n[Test 8] OpenSubtitles v3 picker (Best Match ranking + Next Ep + Auto-select)...');
    const subAddon = `http://127.0.0.1:${port}`;
    const seriesTitle = 'Game.of.Thrones.S01E01.1080p.AMZN.WEB-DL-NTb.mkv';
    await page.goto(
      `${baseExtUrl}/player.html?src=${encodeURIComponent(eac3Url)}&title=${encodeURIComponent(seriesTitle)}&mediaType=series&videoId=${encodeURIComponent('tt0944947:1:1')}&subAddon=${encodeURIComponent(subAddon)}`
    );
    await waitForPlayback(page);

    // Verify Next Episode button
    const nextEpVisible = await page.locator('#next-ep-btn').isVisible();
    assert(nextEpVisible, 'Expected #next-ep-btn to be visible for series episode');
    const nextEpText = (await page.locator('#next-ep-btn').textContent())?.trim();
    assert(nextEpText === 'Next: S01E02', `Expected "Next: S01E02", got "${nextEpText}"`);

    await page.waitForFunction(
      () => (document.getElementById('sub-btn-label')?.textContent || '').includes('(3)'),
      undefined,
      { timeout: 8000 }
    );
    await page.locator('#sub-btn').click();
    await page.waitForSelector('#sub-menu:not(.hidden)');
    const firstLang = await page.locator('#sub-lang-select').inputValue();
    assert(firstLang === 'English', `Expected English prioritized first, got ${firstLang}`);
    // First track under English should be the Best Match release
    const bestTrackBtn = page.locator('#sub-track-list .sub-track-item', { hasText: 'Best match' }).first();
    assert(await bestTrackBtn.isVisible(), 'Expected Best match badge on top-ranked release subtitle');
    await bestTrackBtn.click();
    await page.waitForFunction(
      () => (document.getElementById('subtitle-overlay')?.textContent || '').includes('Hello from WASM Player subtitles!'),
      undefined,
      { timeout: 5000 }
    );
    console.log('  PASS: Next Ep button, Best Match subtitle ranking, and live rendering verified');

    // ------------------------------------------------------------------
    // TEST 9: Embedded MKV Subtitles + Night Mode + Stats for Nerds + Styling + Resume
    // ------------------------------------------------------------------
    console.log('\n[Test 9] Embedded MKV subtitles, Night Mode, Stats for Nerds, Styling & Resume...');
    const embeddedUrl = `http://127.0.0.1:${port}/test-embedded-sub.mkv`;
    // Pre-seed watch progress in chrome.storage.local to test resume toast on load
    await page.evaluate(async () => {
      await chrome.storage.local.set({
        watchProgressMap: {
          'id:tt7654321': { time: 10.5, duration: 14, title: 'Resume Test', updatedAt: Date.now() },
        },
      });
    });

    await page.goto(
      `${baseExtUrl}/player.html?src=${encodeURIComponent(embeddedUrl)}&videoId=tt7654321&title=Embedded+MKV+Test`
    );
    await waitForPlayback(page);

    // Verify resume toast appeared and position resumed near 10.5s
    await page.waitForSelector('#resume-toast:not(.hidden)', { timeout: 5000 });
    const resumedTime = await page.evaluate(() => window.__WASM_PLAYER__.getCurrentTime());
    assert(resumedTime >= 10.0, `Expected resumed time >= 10.0s, got ${resumedTime}`);

    // Click Start over -> jumps back near 0
    await page.locator('#resume-restart-btn').click();
    await new Promise((r) => setTimeout(r, 500));
    const restartedTime = await page.evaluate(() => window.__WASM_PLAYER__.getCurrentTime());
    assert(restartedTime < 4.0, `Expected time reset near 0 after Start over, got ${restartedTime}`);

    // Verify embedded MKV subtitle track discovered and selectable
    await page.waitForFunction(
      () => (window.__WASM_PLAYER__?.getEmbeddedTracks()?.length || 0) >= 1,
      undefined,
      { timeout: 6000 }
    );
    await page.locator('#sub-btn').click();
    await page.waitForSelector('#sub-menu:not(.hidden)');
    await page.locator('#sub-track-list .sub-track-item', { hasText: 'English Embedded' }).click();
    await page.waitForFunction(
      () => (document.getElementById('subtitle-overlay')?.textContent || '').includes('Embedded MKV subtitle works!'),
      undefined,
      { timeout: 6000 }
    );

    // Verify subtitle styling buttons
    await page.locator('[data-sub-color="yellow"]').click();
    await page.locator('[data-sub-pos="high"]').click();
    const subClasses = await page.locator('#subtitle-overlay').getAttribute('class');
    assert(subClasses?.includes('color-yellow') && subClasses?.includes('pos-high'), `Unexpected sub classes: ${subClasses}`);

    // Close menu, toggle Night Mode & Stats for Nerds
    await page.keyboard.press('Escape');
    await page.locator('#night-btn').click();
    assert(await page.evaluate(() => window.__WASM_PLAYER__.isNightMode()) === true, 'Expected Night Mode ON');

    await page.locator('#stats-btn').click();
    await page.waitForSelector('#stats-overlay:not(.hidden)');
    const statsText = await page.locator('#stats-body').textContent();
    assert(statsText?.includes('E-AC-3 5.1') && statsText?.includes('Night: ON'), `Unexpected stats text:\n${statsText}`);
    console.log('  PASS: Resume toast, embedded MKV SRT extraction, Night Mode, styling, and Stats for Nerds all verified');

    // ------------------------------------------------------------------
    // TEST 10: Offline Save (Original Quality + Bundled Subtitles) & OPFS Playback
    // ------------------------------------------------------------------
    console.log('\n[Test 10] Offline Save (Original Quality + Bundled Subtitles) & OPFS Playback...');
    await page.goto(
      `${baseExtUrl}/player.html?src=${encodeURIComponent(eac3Url)}&sub=${encodeURIComponent(subUrl)}&title=Flight+Movie+DDP51`
    );
    await waitForPlayback(page);
    await page.locator('#save-offline-btn').click();
    await page.waitForSelector('#save-modal:not(.hidden)');
    await page.locator('#save-start-btn').click();
    await page.waitForSelector('#save-open-lib-btn:not(.hidden)', { timeout: 20000 });
    await page.locator('#save-open-lib-btn').click();
    await page.waitForSelector('#library-modal:not(.hidden)');

    const savedRow = page.locator('.library-item', { hasText: 'Flight Movie DDP51' }).first();
    assert(await savedRow.isVisible(), 'Expected saved movie in Offline Library');
    assert((await savedRow.textContent())?.includes('Subs'), 'Expected Subs badge on offline item');

    // Play straight from OPFS (no network needed!)
    await savedRow.locator('button', { hasText: 'Play' }).click();
    await page.waitForFunction(
      () => (document.getElementById('media-title')?.textContent || '').includes('[Offline]'),
      undefined,
      { timeout: 10000 }
    );
    const snap10 = await waitForPlayback(page);
    assert(snap10.info.audioTracks[0]?.codec === 'eac3' && snap10.info.audioTracks[0]?.isWasm, 'Expected E-AC-3 WASM from OPFS');
    assert(snap10.telemetry.audioPeakRms > 0.05, 'Expected non-silent audio from OPFS');
    const offSubText = (await page.locator('#subtitle-overlay').textContent())?.trim();
    assert(offSubText === 'Hello from WASM Player subtitles!', `Expected bundled offline sub, got "${offSubText}"`);
    console.log('  PASS: Original Quality saved to OPFS with bundled subs and played back offline');

    // ------------------------------------------------------------------
    // TEST 11: Offline Save (Compact 720p Re-encode: E-AC-3 5.1 -> Stereo MP4/WebM) & Delete
    // ------------------------------------------------------------------
    console.log('\n[Test 11] Offline Compact 720p Re-encode (E-AC-3 5.1 MKV -> Stereo Compact) & Delete...');
    await page.goto(`${baseExtUrl}/player.html?src=${encodeURIComponent(eac3Url)}&title=Compact+Encode+Test`);
    await waitForPlayback(page);
    await page.locator('#save-offline-btn').click();
    await page.waitForSelector('#save-modal:not(.hidden)');
    await page.locator('input[name="save-mode"][value="compact-720p"]').check();
    await page.locator('#save-start-btn').click();
    await page.waitForSelector('#save-open-lib-btn:not(.hidden)', { timeout: 45000 });
    await page.locator('#save-open-lib-btn').click();
    await page.waitForSelector('#library-modal:not(.hidden)');

    const compactRow = page.locator('.library-item', { hasText: 'Compact Encode Test' }).first();
    assert(await compactRow.isVisible(), 'Expected compact re-encoded item in Offline Library');
    await compactRow.locator('button', { hasText: 'Play' }).click();
    await page.waitForFunction(
      () => (document.getElementById('media-title')?.textContent || '').includes('Compact Encode Test [Offline]'),
      undefined,
      { timeout: 10000 }
    );
    const snap11 = await waitForPlayback(page);
    assert(snap11.info.audioTracks[0]?.channels === 2, `Expected stereo (2ch) after compact re-encode, got ${snap11.info.audioTracks[0]?.channels}`);
    assert(snap11.telemetry.audioPeakRms > 0.05, `Expected non-silent re-encoded audio, got RMS=${snap11.telemetry.audioPeakRms}`);
    assert(await checkCanvasHasNonBlackPixels(page), 'Expected rendered video pixels from compact re-encoded file');

    // Verify Delete removes item from Offline Library
    await page.locator('#offline-lib-btn').click();
    await page.waitForSelector('#library-modal:not(.hidden)');
    const beforeCount = await page.locator('.library-item').count();
    await page.locator('.library-item', { hasText: 'Compact Encode Test' }).locator('button', { hasText: 'Delete' }).click();
    await page.waitForFunction(
      (expected) => document.querySelectorAll('.library-item').length === expected,
      beforeCount - 1,
      { timeout: 5000 }
    );
    console.log(`  PASS: Compact 720p re-encode succeeded (${snap11.info.format}, ${snap11.info.audioTracks[0].codec} 2.0, RMS=${snap11.telemetry.audioPeakRms.toFixed(3)}) and Delete verified`);

    assert(consoleErrors.length === 0, `Unexpected browser errors:\n${consoleErrors.join('\n')}`);
    console.log('\nALL 12 REAL-CHROME E2E TESTS (0–11) PASSED WITH ZERO ERRORS!');
  } finally {
    if (gateContext) await gateContext.close();
    if (context) await context.close();
    server.close();
    fs.rmSync(userDataDirGate, { recursive: true, force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(grantedDistDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nE2E TEST FAILED:', err);
  process.exit(1);
});
