import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  UrlSource,
  type InputAudioTrack,
  type InputVideoTrack,
  type WrappedAudioBuffer,
  type WrappedCanvas,
} from 'mediabunny';
import { registerAc3Decoder } from '@mediabunny/ac3';
import { registerDtsDecoder } from '@mediabunny/dts';
import { registerTrueHdDecoder } from '@mediabunny/truehd';
import { formatCodecLabel } from '../shared/format';

export class AutoplayBlockedError extends Error {
  constructor() {
    super('Browser blocked automatic audio playback until a user click.');
    this.name = 'AutoplayBlockedError';
  }
}

const WASM_AUDIO_CODECS = new Set(['ac3', 'eac3', 'dts', 'truehd']);

let decodersRegistered = false;

function resolveWorkerUrl(relativePath: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(relativePath);
  }
  return new URL(relativePath, window.location.href).toString();
}

export function ensureWasmDecodersRegistered(): void {
  if (decodersRegistered) return;
  decodersRegistered = true;

  const g = globalThis as unknown as Record<symbol, unknown>;
  g[Symbol.for('@mediabunny/ac3:workerUrl')] = resolveWorkerUrl('workers/mediabunny-ac3.worker.js');
  g[Symbol.for('@mediabunny/dts:workerUrl')] = resolveWorkerUrl('workers/mediabunny-dts.worker.js');
  g[Symbol.for('@mediabunny/truehd:workerUrl')] = resolveWorkerUrl('workers/mediabunny-truehd.worker.js');

  registerAc3Decoder();
  registerDtsDecoder();
  registerTrueHdDecoder();
}

export interface VideoTrackInfo {
  id: number;
  codec: string;
  width: number;
  height: number;
  canDecode: boolean;
}

export interface AudioTrackInfo {
  id: number;
  index: number;
  codec: string;
  language: string;
  name: string | null;
  channels: number;
  sampleRate: number;
  isWasm: boolean;
  canDecode: boolean;
}

export interface LoadedMediaInfo {
  format: string;
  duration: number;
  video: VideoTrackInfo | null;
  audioTracks: AudioTrackInfo[];
  activeAudioIndex: number;
}

export interface PlaybackTelemetry {
  audioBuffersDecoded: number;
  audioPeakRms: number;
  audioCurrentRms: number;
  videoFramesRendered: number;
  videoFramesDropped: number;
  bytesRead: number;
  readOps: number;
  audioCodec: string | null;
  videoCodec: string | null;
  isWasmAudio: boolean;
}

export type PlayerState = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended' | 'error';

export interface WasmPlayerCallbacks {
  onStateChange?: (state: PlayerState) => void;
  onLoaded?: (info: LoadedMediaInfo) => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onBuffering?: (buffering: boolean) => void;
  onAudioTrackChange?: (index: number, track: AudioTrackInfo) => void;
  onError?: (message: string, cause?: unknown) => void;
}

export { formatCodecLabel };

const AUDIO_SCHEDULE_AHEAD_SEC = 1.8;
const AUDIO_START_DELAY_SEC = 0.06;

export class WasmMediaPlayer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private callbacks: WasmPlayerCallbacks;

  private input: Input | null = null;
  private videoTrack: InputVideoTrack | null = null;
  private audioTracks: InputAudioTrack[] = [];
  private audioTrackInfos: AudioTrackInfo[] = [];
  private activeAudioIndex = -1;
  private canvasSink: CanvasSink | null = null;
  private audioSink: AudioBufferSink | null = null;

  private audioCtx: AudioContext | null = null;
  private vocalEqNode: BiquadFilterNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private makeupGainNode: GainNode | null = null;
  private gainNode: GainNode | null = null;
  private scheduledAudioNodes = new Set<AudioBufferSourceNode>();

  private state: PlayerState = 'idle';
  private duration = 0;
  private mediaInfo: LoadedMediaInfo | null = null;

  private pausedMediaTime = 0;
  private anchorMediaTime = 0;
  private anchorCtxTime = 0;
  private playbackRate = 1;
  private volume = 1;
  private muted = false;
  private nightMode = false;

  private generation = 0;
  private rafId: number | null = null;
  private videoIter: AsyncGenerator<WrappedCanvas, void, unknown> | null = null;
  private audioIter: AsyncGenerator<WrappedAudioBuffer, void, unknown> | null = null;
  private pendingVideoFrame: WrappedCanvas | null = null;
  private lastRenderedTimestamp = -1;
  private buffering = false;

  private telemetry: PlaybackTelemetry = {
    audioBuffersDecoded: 0,
    audioPeakRms: 0,
    audioCurrentRms: 0,
    videoFramesRendered: 0,
    videoFramesDropped: 0,
    bytesRead: 0,
    readOps: 0,
    audioCodec: null,
    videoCodec: null,
    isWasmAudio: false,
  };

  constructor(canvas: HTMLCanvasElement, callbacks: WasmPlayerCallbacks = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas context');
    }
    this.ctx = ctx;
    this.callbacks = callbacks;
    ensureWasmDecodersRegistered();
  }

  getState(): PlayerState {
    return this.state;
  }

  getDuration(): number {
    return this.duration;
  }

  getMediaInfo(): LoadedMediaInfo | null {
    return this.mediaInfo;
  }

  getTelemetry(): PlaybackTelemetry {
    return { ...this.telemetry };
  }

  getCurrentTime(): number {
    if (this.state === 'playing' && this.audioCtx) {
      const elapsed = Math.max(0, this.audioCtx.currentTime - this.anchorCtxTime);
      const t = this.anchorMediaTime + elapsed * this.playbackRate;
      return this.duration > 0 ? Math.min(t, this.duration) : t;
    }
    return this.pausedMediaTime;
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isNightMode(): boolean {
    return this.nightMode;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  private setState(next: PlayerState): void {
    if (this.state !== next) {
      this.state = next;
      this.callbacks.onStateChange?.(next);
    }
  }

  private setBuffering(next: boolean): void {
    if (this.buffering !== next) {
      this.buffering = next;
      this.callbacks.onBuffering?.(next);
    }
  }

  private applyAudioDynamics(): void {
    if (!this.audioCtx || !this.vocalEqNode || !this.compressorNode || !this.makeupGainNode) return;
    const now = this.audioCtx.currentTime;
    if (this.nightMode) {
      // Dialogue boost: lift vocal clarity band (~2.4 kHz), compress loud explosions, add makeup gain
      this.vocalEqNode.gain.setValueAtTime(4.5, now);
      this.compressorNode.threshold.setValueAtTime(-24, now);
      this.compressorNode.knee.setValueAtTime(20, now);
      this.compressorNode.ratio.setValueAtTime(8, now);
      this.compressorNode.attack.setValueAtTime(0.003, now);
      this.compressorNode.release.setValueAtTime(0.2, now);
      this.makeupGainNode.gain.setValueAtTime(1.55, now);
    } else {
      // Standard transparent limiter for safe 5.1 -> stereo downmix
      this.vocalEqNode.gain.setValueAtTime(0, now);
      this.compressorNode.threshold.setValueAtTime(-6, now);
      this.compressorNode.knee.setValueAtTime(12, now);
      this.compressorNode.ratio.setValueAtTime(4, now);
      this.compressorNode.attack.setValueAtTime(0.005, now);
      this.compressorNode.release.setValueAtTime(0.12, now);
      this.makeupGainNode.gain.setValueAtTime(1.0, now);
    }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext();

      this.vocalEqNode = this.audioCtx.createBiquadFilter();
      this.vocalEqNode.type = 'peaking';
      this.vocalEqNode.frequency.value = 2400;
      this.vocalEqNode.Q.value = 1.0;

      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.makeupGainNode = this.audioCtx.createGain();

      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;

      this.vocalEqNode.connect(this.compressorNode);
      this.compressorNode.connect(this.makeupGainNode);
      this.makeupGainNode.connect(this.gainNode);
      this.gainNode.connect(this.audioCtx.destination);

      this.applyAudioDynamics();
    }
    return this.audioCtx;
  }

  async loadUrl(url: string, startTime = 0): Promise<LoadedMediaInfo> {
    const source = new UrlSource(url, {
      maxCacheSize: 64 * 1024 * 1024,
      parallelism: 2,
    });
    return this.loadSource(source, startTime);
  }

  async loadFile(file: File | Blob, startTime = 0): Promise<LoadedMediaInfo> {
    const source = new BlobSource(file, {
      maxCacheSize: 16 * 1024 * 1024,
    });
    return this.loadSource(source, startTime);
  }

  private async loadSource(source: UrlSource | BlobSource, startTime: number): Promise<LoadedMediaInfo> {
    this.stopLoops();
    this.disposeInput();

    const loadGen = ++this.generation;
    this.setState('loading');
    this.setBuffering(true);
    this.resetTelemetry();

    try {
      source.on('read', ({ start, end }) => {
        if (loadGen === this.generation || this.input?.source === source) {
          this.telemetry.bytesRead += Math.max(0, end - start);
          this.telemetry.readOps++;
        }
      });

      const input = new Input({
        source,
        formats: ALL_FORMATS,
      });
      this.input = input;

      const format = await input.getFormat();
      if (loadGen !== this.generation) {
        input.dispose();
        throw new Error('Load cancelled');
      }

      const [videoTrack, audioTracks] = await Promise.all([
        input.getPrimaryVideoTrack(),
        input.getAudioTracks(),
      ]);

      if (loadGen !== this.generation) {
        input.dispose();
        throw new Error('Load cancelled');
      }

      // Metadata duration is fast (avoids scanning remote files); fall back to computeDuration
      let duration = await input.getDurationFromMetadata();
      if (duration === null || !Number.isFinite(duration) || duration <= 0) {
        duration = await input.computeDuration();
      }
      this.duration = Number.isFinite(duration) && duration > 0 ? duration : 0;

      let videoInfo: VideoTrackInfo | null = null;
      this.videoTrack = videoTrack;
      if (videoTrack) {
        const [vCodec, canDecodeVideo] = await Promise.all([
          videoTrack.getCodec(),
          videoTrack.canDecode(),
        ]);
        videoInfo = {
          id: videoTrack.id,
          codec: vCodec ?? 'unknown',
          width: videoTrack.displayWidth,
          height: videoTrack.displayHeight,
          canDecode: canDecodeVideo,
        };
        this.telemetry.videoCodec = vCodec ?? null;

        if (!canDecodeVideo) {
          throw new Error(
            `Video codec "${formatCodecLabel(vCodec)}" (${videoTrack.displayWidth}x${videoTrack.displayHeight}) is not supported by this browser's WebCodecs hardware decoder.`
          );
        }

        this.canvas.width = Math.max(1, videoTrack.displayWidth);
        this.canvas.height = Math.max(1, videoTrack.displayHeight);
        this.canvasSink = new CanvasSink(videoTrack, {
          poolSize: 4,
          decoderOptions: { hardwareAcceleration: 'prefer-hardware' },
        });
      }

      this.audioTracks = audioTracks;
      this.audioTrackInfos = [];
      for (let i = 0; i < audioTracks.length; i++) {
        const t = audioTracks[i];
        const [aCodec, lang, name, canDecodeAudio] = await Promise.all([
          t.getCodec(),
          t.getLanguageCode(),
          t.getName(),
          t.canDecode(),
        ]);
        const codecStr = aCodec ?? 'unknown';
        this.audioTrackInfos.push({
          id: t.id,
          index: i,
          codec: codecStr,
          language: lang || 'und',
          name: name ?? null,
          channels: t.numberOfChannels,
          sampleRate: t.sampleRate,
          isWasm: WASM_AUDIO_CODECS.has(codecStr),
          canDecode: canDecodeAudio,
        });
      }

      // Choose the best decodable audio track (prefer primary/default decodable track)
      const primaryAudio = await input.getPrimaryAudioTrack();
      let chosenIdx = -1;
      if (primaryAudio) {
        const pIdx = this.audioTrackInfos.findIndex((t) => t.id === primaryAudio.id && t.canDecode);
        if (pIdx >= 0) chosenIdx = pIdx;
      }
      if (chosenIdx < 0) {
        chosenIdx = this.audioTrackInfos.findIndex((t) => t.canDecode);
      }

      this.activeAudioIndex = chosenIdx;
      if (chosenIdx >= 0) {
        this.audioSink = new AudioBufferSink(this.audioTracks[chosenIdx]);
        this.telemetry.audioCodec = this.audioTrackInfos[chosenIdx].codec;
        this.telemetry.isWasmAudio = this.audioTrackInfos[chosenIdx].isWasm;
      } else {
        this.audioSink = null;
      }

      const clampedStart =
        this.duration > 0 ? Math.max(0, Math.min(startTime, this.duration - 0.1)) : Math.max(0, startTime);
      this.pausedMediaTime = clampedStart;
      this.anchorMediaTime = clampedStart;

      // Render initial preview frame right away
      if (this.canvasSink) {
        const preview = await this.canvasSink.getCanvas(clampedStart);
        if (preview && loadGen === this.generation) {
          this.drawWrappedCanvas(preview);
        }
      }

      const info: LoadedMediaInfo = {
        format: format.name,
        duration: this.duration,
        video: videoInfo,
        audioTracks: this.audioTrackInfos,
        activeAudioIndex: this.activeAudioIndex,
      };
      this.mediaInfo = info;

      this.setBuffering(false);
      this.setState('ready');
      this.callbacks.onLoaded?.(info);
      this.callbacks.onTimeUpdate?.(this.pausedMediaTime, this.duration);
      return info;
    } catch (err) {
      if (loadGen !== this.generation) {
        throw err;
      }
      this.setBuffering(false);
      this.setState('error');
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onError?.(msg, err);
      throw err;
    }
  }

  async play(): Promise<void> {
    if (!this.input || this.state === 'playing' || this.state === 'loading') return;

    if (this.state === 'ended') {
      this.pausedMediaTime = 0;
    }

    const audioCtx = this.ensureAudioContext();
    if (audioCtx.state === 'suspended') {
      // Chrome's resume() promise stays pending indefinitely if autoplay is blocked.
      // Race with a short timeout so the UI immediately shows "Click to Play with Sound".
      await Promise.race([audioCtx.resume().catch(() => {}), sleep(250)]);
      if ((audioCtx.state as AudioContextState) !== 'running') {
        throw new AutoplayBlockedError();
      }
    }

    const gen = ++this.generation;
    this.anchorMediaTime = this.pausedMediaTime;
    this.anchorCtxTime = audioCtx.currentTime + AUDIO_START_DELAY_SEC;
    this.lastRenderedTimestamp = -1;
    this.pendingVideoFrame = null;

    this.setState('playing');
    this.startAudioLoop(gen, this.anchorMediaTime);
    this.startVideoLoop(gen, this.anchorMediaTime);
    this.startRenderTick(gen);
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.pausedMediaTime = this.getCurrentTime();
    this.generation++;
    this.stopLoops();
    this.setBuffering(false);
    this.setState('paused');
    this.callbacks.onTimeUpdate?.(this.pausedMediaTime, this.duration);
  }

  async togglePlay(): Promise<void> {
    if (this.state === 'playing') {
      this.pause();
    } else {
      await this.play();
    }
  }

  async seek(targetTimeSec: number): Promise<void> {
    if (!this.input || this.state === 'loading') return;

    const clamped =
      this.duration > 0 ? Math.max(0, Math.min(targetTimeSec, this.duration - 0.05)) : Math.max(0, targetTimeSec);
    const wasPlaying = this.state === 'playing';

    this.generation++;
    this.stopLoops();
    this.pausedMediaTime = clamped;
    this.anchorMediaTime = clamped;
    this.callbacks.onTimeUpdate?.(clamped, this.duration);

    if (wasPlaying) {
      this.state = 'paused';
      await this.play();
    } else {
      // Show crisp seek preview frame while paused
      const seekGen = this.generation;
      if (this.canvasSink) {
        this.setBuffering(true);
        try {
          const frame = await this.canvasSink.getCanvas(clamped);
          if (frame && seekGen === this.generation) {
            this.drawWrappedCanvas(frame);
          }
        } catch {
          // Ignore cancelled seek preview
        } finally {
          if (seekGen === this.generation) {
            this.setBuffering(false);
          }
        }
      }
      if (this.state === 'ended') {
        this.setState('paused');
      }
    }
  }

  async selectAudioTrack(index: number): Promise<void> {
    if (index < 0 || index >= this.audioTracks.length) return;
    const info = this.audioTrackInfos[index];
    if (!info || !info.canDecode) return;
    if (index === this.activeAudioIndex) return;

    const wasPlaying = this.state === 'playing';
    const current = this.getCurrentTime();

    this.activeAudioIndex = index;
    this.audioSink = new AudioBufferSink(this.audioTracks[index]);
    this.telemetry.audioCodec = info.codec;
    this.telemetry.isWasmAudio = info.isWasm;
    if (this.mediaInfo) {
      this.mediaInfo.activeAudioIndex = index;
    }

    this.callbacks.onAudioTrackChange?.(index, info);

    if (wasPlaying) {
      await this.seek(current);
    }
  }

  setVolume(vol: number): void {
    // Allow boost up to 200% (2.0) for quiet 5.1 tracks on laptop speakers
    this.volume = Math.max(0, Math.min(2, vol));
    if (this.volume > 0 && this.muted) {
      this.muted = false;
    }
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setValueAtTime(this.muted ? 0 : this.volume, this.audioCtx.currentTime);
    }
  }

  setNightMode(enabled: boolean): void {
    this.nightMode = enabled;
    this.applyAudioDynamics();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setValueAtTime(this.muted ? 0 : this.volume, this.audioCtx.currentTime);
    }
  }

  async setPlaybackRate(rate: number): Promise<void> {
    const clamped = Math.max(0.25, Math.min(2.5, rate));
    if (clamped === this.playbackRate) return;
    const wasPlaying = this.state === 'playing';
    const current = this.getCurrentTime();
    this.playbackRate = clamped;
    if (wasPlaying) {
      await this.seek(current);
    }
  }

  dispose(): void {
    this.generation++;
    this.stopLoops();
    this.disposeInput();
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close().catch(() => {});
    }
    this.audioCtx = null;
    this.vocalEqNode = null;
    this.compressorNode = null;
    this.makeupGainNode = null;
    this.gainNode = null;
    this.setState('idle');
  }

  private resetTelemetry(): void {
    this.telemetry = {
      audioBuffersDecoded: 0,
      audioPeakRms: 0,
      audioCurrentRms: 0,
      videoFramesRendered: 0,
      videoFramesDropped: 0,
      bytesRead: 0,
      readOps: 0,
      audioCodec: null,
      videoCodec: null,
      isWasmAudio: false,
    };
  }

  private disposeInput(): void {
    if (this.input) {
      try {
        this.input.dispose();
      } catch {
        // Ignore
      }
      this.input = null;
    }
    this.videoTrack = null;
    this.audioTracks = [];
    this.audioTrackInfos = [];
    this.activeAudioIndex = -1;
    this.canvasSink = null;
    this.audioSink = null;
    this.mediaInfo = null;
  }

  private stopLoops(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    for (const node of this.scheduledAudioNodes) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // Node may already have finished
      }
    }
    this.scheduledAudioNodes.clear();

    if (this.videoIter) {
      void this.videoIter.return(undefined).catch(() => {});
      this.videoIter = null;
    }
    if (this.audioIter) {
      void this.audioIter.return(undefined).catch(() => {});
      this.audioIter = null;
    }
    this.pendingVideoFrame = null;
  }

  private drawWrappedCanvas(frame: WrappedCanvas): void {
    const src = frame.canvas;
    if (this.canvas.width !== src.width || this.canvas.height !== src.height) {
      this.canvas.width = src.width;
      this.canvas.height = src.height;
    }
    this.ctx.drawImage(src, 0, 0);
    this.lastRenderedTimestamp = frame.timestamp;
    this.telemetry.videoFramesRendered++;
  }

  private measureRms(buffer: AudioBuffer): number {
    if (buffer.numberOfChannels === 0 || buffer.length === 0) return 0;
    const step = Math.max(1, Math.floor(buffer.length / 256));
    let maxRms = 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const ch = buffer.getChannelData(c);
      let sum = 0;
      let count = 0;
      for (let i = 0; i < ch.length; i += step) {
        sum += ch[i] * ch[i];
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sum / count) : 0;
      if (rms > maxRms) maxRms = rms;
    }
    return maxRms;
  }

  private startAudioLoop(gen: number, startTime: number): void {
    if (!this.audioSink || !this.audioCtx || !this.vocalEqNode) return;

    const audioCtx = this.audioCtx;
    const dest = this.vocalEqNode;
    const iter = this.audioSink.buffers(startTime);
    this.audioIter = iter;
    let isFirstBuffer = true;
    this.setBuffering(true);

    (async () => {
      try {
        for await (const wrapped of iter) {
          if (gen !== this.generation) break;

          this.telemetry.audioBuffersDecoded++;
          const rms = this.measureRms(wrapped.buffer);
          this.telemetry.audioCurrentRms = rms;
          if (rms > this.telemetry.audioPeakRms) {
            this.telemetry.audioPeakRms = rms;
          }

          // Compute exact Web Audio start time relative to our playback anchor
          const deltaMedia = wrapped.timestamp - this.anchorMediaTime;
          let targetCtxTime = this.anchorCtxTime + deltaMedia / this.playbackRate;

          if (isFirstBuffer) {
            isFirstBuffer = false;
            this.setBuffering(false);
            const nowCheck = audioCtx.currentTime;
            // If network fetch or WASM worker cold-start delayed the first buffer,
            // shift the clock anchor forward so we never drop the opening audio/video.
            if (targetCtxTime < nowCheck + 0.02) {
              this.anchorCtxTime = nowCheck + AUDIO_START_DELAY_SEC - deltaMedia / this.playbackRate;
              targetCtxTime = this.anchorCtxTime + deltaMedia / this.playbackRate;
            }
          }

          // Backpressure: wait if we're already scheduled well ahead of the playback clock
          while (gen === this.generation && targetCtxTime - audioCtx.currentTime > AUDIO_SCHEDULE_AHEAD_SEC) {
            await sleep(80);
          }
          if (gen !== this.generation) break;

          const now = audioCtx.currentTime;
          const node = audioCtx.createBufferSource();
          node.buffer = wrapped.buffer;
          node.playbackRate.value = this.playbackRate;
          node.connect(dest);

          this.scheduledAudioNodes.add(node);
          node.onended = () => {
            this.scheduledAudioNodes.delete(node);
            try {
              node.disconnect();
            } catch {
              // Ignore
            }
          };

          if (targetCtxTime >= now) {
            node.start(targetCtxTime);
          } else {
            // Buffer started slightly in the past — start partway into the buffer if still relevant
            const offsetSec = (now - targetCtxTime) * this.playbackRate;
            if (offsetSec < wrapped.buffer.duration - 0.005) {
              node.start(now, offsetSec);
            } else {
              this.scheduledAudioNodes.delete(node);
              node.disconnect();
            }
          }
        }
      } catch (err) {
        if (gen !== this.generation) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.onError?.(`Audio decode error: ${msg}`, err);
      } finally {
        if (gen === this.generation && isFirstBuffer) {
          this.setBuffering(false);
        }
      }
    })();
  }

  private startVideoLoop(gen: number, startTime: number): void {
    if (!this.canvasSink) return;

    const iter = this.canvasSink.canvases(startTime);
    this.videoIter = iter;

    (async () => {
      try {
        for await (const frame of iter) {
          if (gen !== this.generation) break;

          // If this frame is already far behind the playback clock, drop it to keep A/V locked
          const current = this.getCurrentTime();
          if (frame.timestamp + Math.max(frame.duration, 0.04) < current - 0.08) {
            this.telemetry.videoFramesDropped++;
            continue;
          }

          // Wait until the rAF loop has consumed the previous pending frame
          while (gen === this.generation && this.pendingVideoFrame !== null) {
            await sleep(8);
          }
          if (gen !== this.generation) break;

          this.pendingVideoFrame = frame;
        }
      } catch (err) {
        if (gen !== this.generation) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.onError?.(`Video decode error: ${msg}`, err);
      }
    })();
  }

  private startRenderTick(gen: number): void {
    let lastUiUpdate = 0;

    const tick = (nowMs: number) => {
      if (gen !== this.generation || this.state !== 'playing') return;

      const current = this.getCurrentTime();

      if (this.pendingVideoFrame && this.pendingVideoFrame.timestamp <= current + 0.008) {
        const frame = this.pendingVideoFrame;
        this.pendingVideoFrame = null;
        if (frame.timestamp !== this.lastRenderedTimestamp) {
          this.drawWrappedCanvas(frame);
        }
      }

      if (nowMs - lastUiUpdate >= 100) {
        lastUiUpdate = nowMs;
        this.callbacks.onTimeUpdate?.(current, this.duration);
      }

      if (this.duration > 0 && current >= this.duration - 0.05) {
        this.pausedMediaTime = this.duration;
        this.generation++;
        this.stopLoops();
        this.setState('ended');
        this.callbacks.onTimeUpdate?.(this.duration, this.duration);
        return;
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
