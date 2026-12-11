import type { RingToneId } from '../types';

const TARGET_SAMPLE_RATE = 16000;

export const RING_TONES: ReadonlyArray<{
  id: RingToneId;
  label: string;
  hint: string;
}> = [
  { id: 'pop', label: 'Pop', hint: 'Short soft pop' },
  { id: 'cbchime', label: 'Chime', hint: 'Two-note chime' },
  { id: 'ding', label: 'Ding', hint: 'Bright bell' },
  { id: 'bubble', label: 'Bubble', hint: 'Quick rising blips' },
  { id: 'ping', label: 'Ping', hint: 'Soft low ping' },
  { id: 'triple', label: 'Triple', hint: 'Three-note alert' },
  { id: 'whistle', label: 'Whistle', hint: 'Two sharp whistle blasts' },
  { id: 'bell', label: 'Bell', hint: 'Deep church bell' },
  { id: 'sparkle', label: 'Sparkle', hint: 'Bright twinkling arpeggio' },
  { id: 'alert', label: 'Alert', hint: 'Urgent two-tone alarm' },
  { id: 'melody', label: 'Melody', hint: 'Gentle four-note tune' },
  { id: 'knock', label: 'Knock', hint: 'Two firm knocks' },
  { id: 'chirp', label: 'Chirp', hint: 'Cheerful bird chirps' },
  { id: 'chime', label: 'Soft Chime', hint: 'Warm two-note bell' },
  { id: 'ripple', label: 'Water Ripple', hint: 'Gentle droplet flow' },
  { id: 'breeze', label: 'Air Breeze', hint: 'Calm airy triad' },
  { id: 'pulse', label: 'Light Ping', hint: 'Soft double tap' },
  { id: 'spark', label: 'Crystal Tap', hint: 'Light glassy chime' },
  { id: 'trill', label: 'Soft Doorbell', hint: 'Friendly twin tone' },
  { id: 'bird', label: 'Morning Bird', hint: 'Bird chirps' },
];

export function normalizeRingToneId(raw: unknown): RingToneId {
  if (
    raw === 'pop' ||
    raw === 'cbchime' ||
    raw === 'ding' ||
    raw === 'bubble' ||
    raw === 'ping' ||
    raw === 'triple' ||
    raw === 'whistle' ||
    raw === 'bell' ||
    raw === 'sparkle' ||
    raw === 'alert' ||
    raw === 'melody' ||
    raw === 'knock' ||
    raw === 'chirp' ||
    raw === 'chime' ||
    raw === 'ripple' ||
    raw === 'breeze' ||
    raw === 'pulse' ||
    raw === 'spark' ||
    raw === 'trill' ||
    raw === 'bird'
  ) {
    return raw;
  }
  return 'chime';
}

// Soft limiter: linear for normal voice, smoothly compresses peaks so a
// high sent-voice gain gets louder without hard-clipping crackle.
function softLimit(x: number): number {
  const ax = Math.abs(x);
  if (ax <= 0.75) return x;
  return Math.sign(x) * (0.75 + 0.25 * Math.tanh((ax - 0.75) / 0.25));
}

export function downsampleTo16kHz(
  input: Float32Array,
  inputSampleRate: number,
  gain = 1
): Int16Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = softLimit(input[i] * gain);
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    const avg = count > 0 ? sum / count : 0;
    const clamped = softLimit(avg * gain);
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}

export function int16ToBase64(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export function encodeWavBase64(chunks: Int16Array[], sampleRate = TARGET_SAMPLE_RATE): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;

  const dataLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + sliceSize));
  }
  return btoa(binary);
}

export function computeWaveformBars(chunks: Int16Array[], barCount = 28): number[] {
  let total = 0;
  for (const c of chunks) total += c.length;
  if (total === 0) return Array.from({ length: barCount }, () => 0.15);

  const merged = new Int16Array(total);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }

  const step = Math.max(1, Math.floor(merged.length / barCount));
  const bars: number[] = [];
  for (let b = 0; b < barCount; b++) {
    const start = b * step;
    const end = Math.min(merged.length, start + step);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const abs = Math.abs(merged[i]) / 32768;
      if (abs > peak) peak = abs;
    }
    bars.push(Math.max(0.1, Math.min(1, Number(peak.toFixed(2)))));
  }
  return bars;
}

export function createSilentLoopWavDataUri(): string {
  const sampleRate = 8000;
  const numSamples = sampleRate;
  const dataLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const sliceSize = 0x8000;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + sliceSize));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

export function createTestVoiceWavBase64(sampleRate = 16000): string {
  const durationSec = 1.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const samples = new Int16Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.sin(Math.min(1, t / 0.1) * Math.PI * 0.5) * Math.max(0, 1 - t / durationSec);
    const sample = (Math.sin(2 * Math.PI * 520 * t) * 0.6 + Math.sin(2 * Math.PI * 780 * t) * 0.4) * env * 24000;
    samples[i] = Math.max(-32768, Math.min(32767, Math.round(sample)));
  }
  return encodeWavBase64([samples], sampleRate);
}

export class VoiceAudioEngine {
  private ctx: AudioContext | null = null;
  private outputBoostNode: GainNode | null = null;
  private currentBoost = 3.0;
  private nextPlayTime = 0;
  private keepAliveAudio: HTMLAudioElement | null = null;
  private backgroundStandby = false;
  private idleSuspendTimer: number | null = null;
  private activePlaybackEl: HTMLAudioElement | null = null;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private progressTimer: number | null = null;

  private cancelIdleSuspend(): void {
    if (this.idleSuspendTimer !== null) {
      window.clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  public scheduleIdleSuspend(delayMs = 12000): void {
    this.cancelIdleSuspend();
    if (this.backgroundStandby || this.activeBufferSource || this.activePlaybackEl) {
      return;
    }
    this.idleSuspendTimer = window.setTimeout(() => {
      this.idleSuspendTimer = null;
      if (
        !this.backgroundStandby &&
        !this.activeBufferSource &&
        !this.activePlaybackEl &&
        this.ctx &&
        this.ctx.state === 'running'
      ) {
        void this.ctx.suspend();
      }
    }, delayMs);
  }

  public suspendIfIdle(): void {
    this.cancelIdleSuspend();
    if (
      !this.backgroundStandby &&
      !this.activeBufferSource &&
      !this.activePlaybackEl &&
      this.ctx &&
      this.ctx.state === 'running'
    ) {
      void this.ctx.suspend();
    }
  }

  public async unlockContext(): Promise<AudioContext> {
    this.cancelIdleSuspend();
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Loud speaker boost chain: Gain (configurable up to 3.5x) -> DynamicsCompressor limiter -> destination
      const gain = this.ctx.createGain();
      gain.gain.value = this.currentBoost;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 16;
      compressor.ratio.value = 10;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.1;

      gain.connect(compressor);
      compressor.connect(this.ctx.destination);
      this.outputBoostNode = gain;
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  public setLoudnessBoost(boostFactor: number): void {
    const clamped = Math.max(1, Math.min(3.5, boostFactor));
    this.currentBoost = clamped;
    if (this.outputBoostNode && this.ctx) {
      this.outputBoostNode.gain.setValueAtTime(clamped, this.ctx.currentTime);
    }
  }

  public async playLoudTestTone(): Promise<void> {
    try {
      const ctx = await this.unlockContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.connect(gain);
      gain.connect(this.outputBoostNode || ctx.destination);
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.12);
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.start(now);
      osc.stop(now + 0.34);
    } catch {
      // ignore test tone errors
    }
  }

  public isReady(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public async playRingBell(toneId: RingToneId = 'chime'): Promise<boolean> {
    try {
      const ctx = await this.unlockContext();
      if (ctx.state !== 'running') {
        throw new Error('AudioContext suspended');
      }
      const base = ctx.currentTime;
      const toneNotes: Record<
        RingToneId,
        Array<{ freq: number; freqEnd?: number; offset: number; dur: number; type?: OscillatorType; vol?: number }>
      > = {
        pop: [
          { freq: 1250, freqEnd: 950, offset: 0, dur: 0.15, type: 'sine', vol: 0.28 },
        ],
        cbchime: [
          { freq: 1046, offset: 0, dur: 0.3, type: 'sine', vol: 0.28 },
          { freq: 2093, offset: 0, dur: 0.25, type: 'sine', vol: 0.084 },
          { freq: 1568, offset: 0.22, dur: 0.42, type: 'sine', vol: 0.28 },
          { freq: 3136, offset: 0.22, dur: 0.3, type: 'sine', vol: 0.062 },
        ],
        ding: [
          { freq: 1318, offset: 0, dur: 0.6, type: 'sine', vol: 0.28 },
          { freq: 1976, offset: 0, dur: 0.45, type: 'sine', vol: 0.112 },
          { freq: 2637, offset: 0, dur: 0.35, type: 'sine', vol: 0.07 },
        ],
        bubble: [
          { freq: 880, offset: 0, dur: 0.12, type: 'sine', vol: 0.28 },
          { freq: 1175, offset: 0.08, dur: 0.12, type: 'sine', vol: 0.28 },
          { freq: 1568, offset: 0.16, dur: 0.16, type: 'sine', vol: 0.28 },
        ],
        ping: [
          { freq: 660, offset: 0, dur: 0.45, type: 'sine', vol: 0.28 },
          { freq: 1320, offset: 0, dur: 0.3, type: 'sine', vol: 0.084 },
        ],
        triple: [
          { freq: 523, offset: 0, dur: 0.14, type: 'sine', vol: 0.28 },
          { freq: 659, offset: 0.12, dur: 0.14, type: 'sine', vol: 0.28 },
          { freq: 784, offset: 0.24, dur: 0.22, type: 'sine', vol: 0.28 },
          { freq: 1568, offset: 0.24, dur: 0.18, type: 'sine', vol: 0.084 },
        ],
        whistle: [
          { freq: 1900, freqEnd: 2500, offset: 0, dur: 0.16, type: 'sine', vol: 0.28 },
          { freq: 1900, freqEnd: 2500, offset: 0.28, dur: 0.16, type: 'sine', vol: 0.28 },
        ],
        bell: [
          { freq: 660, offset: 0, dur: 0.9, type: 'sine', vol: 0.28 },
          { freq: 990, offset: 0, dur: 0.7, type: 'sine', vol: 0.14 },
          { freq: 1320, offset: 0, dur: 0.5, type: 'sine', vol: 0.098 },
          { freq: 1760, offset: 0, dur: 0.35, type: 'sine', vol: 0.056 },
        ],
        sparkle: [
          { freq: 1568, offset: 0, dur: 0.18, type: 'sine', vol: 0.28 },
          { freq: 1976, offset: 0.07, dur: 0.18, type: 'sine', vol: 0.28 },
          { freq: 2349, offset: 0.14, dur: 0.18, type: 'sine', vol: 0.28 },
          { freq: 3136, offset: 0.21, dur: 0.26, type: 'sine', vol: 0.28 },
        ],
        alert: [
          { freq: 880, offset: 0, dur: 0.12, type: 'triangle', vol: 0.28 },
          { freq: 1175, offset: 0.14, dur: 0.12, type: 'triangle', vol: 0.28 },
          { freq: 880, offset: 0.28, dur: 0.12, type: 'triangle', vol: 0.28 },
          { freq: 1175, offset: 0.42, dur: 0.2, type: 'triangle', vol: 0.28 },
        ],
        melody: [
          { freq: 523, offset: 0, dur: 0.3, type: 'sine', vol: 0.28 },
          { freq: 659, offset: 0.16, dur: 0.3, type: 'sine', vol: 0.28 },
          { freq: 784, offset: 0.32, dur: 0.3, type: 'sine', vol: 0.28 },
          { freq: 1046, offset: 0.48, dur: 0.45, type: 'sine', vol: 0.28 },
          { freq: 2093, offset: 0.48, dur: 0.3, type: 'sine', vol: 0.07 },
        ],
        knock: [
          { freq: 160, offset: 0, dur: 0.09, type: 'sine', vol: 0.308 },
          { freq: 150, offset: 0.2, dur: 0.09, type: 'sine', vol: 0.308 },
        ],
        chirp: [
          { freq: 2400, freqEnd: 3400, offset: 0, dur: 0.09, type: 'sine', vol: 0.28 },
          { freq: 2400, freqEnd: 3400, offset: 0.16, dur: 0.09, type: 'sine', vol: 0.28 },
          { freq: 2600, freqEnd: 3600, offset: 0.32, dur: 0.1, type: 'sine', vol: 0.28 },
        ],
        chime: [
          { freq: 659.25, offset: 0, dur: 0.24, type: 'sine', vol: 0.28 },
          { freq: 880, offset: 0.14, dur: 0.36, type: 'sine', vol: 0.32 },
        ],
        ripple: [
          { freq: 523.25, offset: 0, dur: 0.15, type: 'sine', vol: 0.24 },
          { freq: 659.25, offset: 0.09, dur: 0.17, type: 'sine', vol: 0.27 },
          { freq: 783.99, offset: 0.18, dur: 0.2, type: 'sine', vol: 0.29 },
          { freq: 1046.5, offset: 0.27, dur: 0.3, type: 'sine', vol: 0.31 },
        ],
        breeze: [
          { freq: 587.33, offset: 0, dur: 0.34, type: 'triangle', vol: 0.22 },
          { freq: 739.99, offset: 0.07, dur: 0.34, type: 'sine', vol: 0.24 },
          { freq: 880, offset: 0.14, dur: 0.4, type: 'sine', vol: 0.27 },
        ],
        pulse: [
          { freq: 784, offset: 0, dur: 0.14, type: 'sine', vol: 0.28 },
          { freq: 784, offset: 0.2, dur: 0.2, type: 'sine', vol: 0.32 },
        ],
        spark: [
          { freq: 1174.66, offset: 0, dur: 0.14, type: 'sine', vol: 0.24 },
          { freq: 1567.98, offset: 0.1, dur: 0.26, type: 'sine', vol: 0.28 },
        ],
        trill: [
          { freq: 783.99, offset: 0, dur: 0.16, type: 'triangle', vol: 0.25 },
          { freq: 659.25, offset: 0.16, dur: 0.26, type: 'triangle', vol: 0.28 },
          { freq: 783.99, offset: 0.44, dur: 0.16, type: 'triangle', vol: 0.25 },
          { freq: 659.25, offset: 0.6, dur: 0.28, type: 'triangle', vol: 0.28 },
        ],
        bird: [
          { freq: 2400, offset: 0, dur: 0.09, type: 'sine', vol: 0.22 },
          { freq: 1900, offset: 0.13, dur: 0.09, type: 'sine', vol: 0.22 },
          { freq: 2600, offset: 0.4, dur: 0.09, type: 'sine', vol: 0.23 },
          { freq: 2000, offset: 0.53, dur: 0.09, type: 'sine', vol: 0.22 },
          { freq: 2400, offset: 0.8, dur: 0.09, type: 'sine', vol: 0.22 },
          { freq: 1800, offset: 0.93, dur: 0.12, type: 'sine', vol: 0.22 },
          { freq: 2800, offset: 1.24, dur: 0.08, type: 'sine', vol: 0.23 },
          { freq: 2200, offset: 1.36, dur: 0.08, type: 'sine', vol: 0.22 },
          { freq: 1900, offset: 1.48, dur: 0.14, type: 'sine', vol: 0.22 },
        ],
      };

      const notes = toneNotes[normalizeRingToneId(toneId)];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type || 'sine';
        osc.frequency.setValueAtTime(n.freq, base + n.offset);
        if (n.freqEnd) {
          osc.frequency.exponentialRampToValueAtTime(n.freqEnd, base + n.offset + n.dur);
        }
        gain.gain.setValueAtTime(0.001, base + n.offset);
        gain.gain.linearRampToValueAtTime(n.vol ?? 0.2, base + n.offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, base + n.offset + n.dur);
        osc.connect(gain);
        gain.connect(this.outputBoostNode || ctx.destination);
        osc.start(base + n.offset);
        osc.stop(base + n.offset + n.dur + 0.03);
      }
      this.scheduleIdleSuspend();
      return true;
    } catch {
      try {
        const chime = new Audio('/chime.wav');
        chime.volume = 0.85;
        chime.setAttribute('playsinline', 'true');
        await chime.play();
        return true;
      } catch {
        return false;
      }
    }
  }

  /** Emergency tone: loud two-tone siren, repeated. Separate from the
   *  ring-tone picker on purpose — it must sound unlike anything else. */
  public async playEmergencyTone(): Promise<boolean> {
    try {
      const ctx = await this.unlockContext();
      if (ctx.state !== 'running') return false;
      const base = ctx.currentTime;
      for (let rep = 0; rep < 4; rep++) {
        const t0 = base + rep * 0.62;
        for (const [freq, off] of [
          [880, 0],
          [1318, 0.31],
        ] as const) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(freq, t0 + off);
          gain.gain.setValueAtTime(0.001, t0 + off);
          gain.gain.linearRampToValueAtTime(0.16, t0 + off + 0.02);
          gain.gain.setValueAtTime(0.16, t0 + off + 0.24);
          gain.gain.exponentialRampToValueAtTime(0.001, t0 + off + 0.31);
          osc.connect(gain);
          gain.connect(this.outputBoostNode || ctx.destination);
          osc.start(t0 + off);
          osc.stop(t0 + off + 0.33);
        }
      }
      this.scheduleIdleSuspend();
      return true;
    } catch {
      return false;
    }
  }

  public async enableBackgroundSession(label: string, keepLoop = false): Promise<boolean> {
    this.backgroundStandby = keepLoop;
    try {
      const ctx = await this.unlockContext();
      if (ctx.state !== 'running') {
        return false;
      }
    } catch {
      return false;
    }

    if (!keepLoop) {
      if (this.keepAliveAudio) {
        this.keepAliveAudio.pause();
      }
      this.scheduleIdleSuspend();
      return true;
    }

    if (!this.keepAliveAudio) {
      const el = new Audio(createSilentLoopWavDataUri());
      el.loop = true;
      el.volume = 0.01;
      el.setAttribute('playsinline', 'true');
      this.keepAliveAudio = el;
    }

    try {
      await this.keepAliveAudio.play();
    } catch {
      this.backgroundStandby = false;
      return false;
    }

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: `${label} · Live Speaker Ready`,
          artist: 'VoiceBeam Direct Voice',
          album: 'Background Audio Standby',
          artwork: [
            { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          ],
        });
        navigator.mediaSession.playbackState = 'playing';
      } catch {
        // ignore if unsupported
      }
    }

    return true;
  }

  public disableBackgroundSession(): void {
    this.backgroundStandby = false;
    if (this.keepAliveAudio) {
      this.keepAliveAudio.pause();
    }
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
      } catch {
        // ignore
      }
    }
    this.scheduleIdleSuspend(1500);
  }

  public async playCue(
    kind: 'tx-start' | 'tx-end' | 'rx-start' | 'rx-end' | 'alert' | 'ring-out'
  ): Promise<void> {
    try {
      const ctx = await this.unlockContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(kind === 'alert' ? this.outputBoostNode || ctx.destination : ctx.destination);

      if (kind === 'tx-start') {
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.exponentialRampToValueAtTime(920, now + 0.08);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.start(now);
        osc.stop(now + 0.12);
      } else if (kind === 'tx-end') {
        osc.frequency.setValueAtTime(740, now);
        osc.frequency.exponentialRampToValueAtTime(480, now + 0.09);
        gain.gain.setValueAtTime(0.09, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.start(now);
        osc.stop(now + 0.12);
      } else if (kind === 'rx-start') {
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1174, now + 0.07);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.19);
      } else if (kind === 'alert') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(784, now);
        osc.frequency.setValueAtTime(1046.5, now + 0.09);
        osc.frequency.setValueAtTime(1318.5, now + 0.18);
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc.start(now);
        osc.stop(now + 0.32);
      } else if (kind === 'ring-out') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(987.77, now);
        osc.frequency.setValueAtTime(1318.51, now + 0.1);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.26);
      } else {
        osc.frequency.setValueAtTime(520, now);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
        osc.start(now);
        osc.stop(now + 0.09);
      }
    } catch {
      // ignore cue failures
    }
  }

  public async playLivePcmChunk(pcmBase64: string, sampleRate = TARGET_SAMPLE_RATE): Promise<void> {
    const ctx = await this.unlockContext();
    const int16 = base64ToInt16(pcmBase64);
    if (int16.length === 0) return;

    const buffer = ctx.createBuffer(1, int16.length, sampleRate);
    const channelData = buffer.getChannelData(0);
    for (let i = 0; i < int16.length; i++) {
      channelData[i] = int16[i] / 32768;
    }

    const now = ctx.currentTime;
    // Jitter buffer: keep ~180ms of audio queued ahead so network timing
    // wobble (the old 35ms buffer) does not open audible gaps/crackle.
    // On underrun, re-buffer instead of playing immediately at the edge.
    if (this.nextPlayTime < now + 0.02) {
      this.nextPlayTime = now + 0.18;
    } else if (this.nextPlayTime > now + 0.9) {
      // Latency ran away (long stall then burst): drop this chunk to
      // pull playback back near real time instead of lagging seconds.
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // 4ms fades at chunk edges kill the click/crackle where separately
    // scheduled buffers butt against each other.
    const fade = ctx.createGain();
    const startAt = this.nextPlayTime;
    const fadeDur = Math.min(0.004, buffer.duration / 4);
    fade.gain.setValueAtTime(0, startAt);
    fade.gain.linearRampToValueAtTime(1, startAt + fadeDur);
    fade.gain.setValueAtTime(1, Math.max(startAt + fadeDur, startAt + buffer.duration - fadeDur));
    fade.gain.linearRampToValueAtTime(0, startAt + buffer.duration);
    source.connect(fade);
    fade.connect(this.outputBoostNode || ctx.destination);

    source.start(startAt);
    this.nextPlayTime += buffer.duration;
  }

  public resetLiveBuffer(): void {
    this.nextPlayTime = 0;
    this.scheduleIdleSuspend();
  }

  public async playAudioUrl(
    url: string,
    onProgress?: (progress: number) => void,
    onEnded?: () => void,
    onBlocked?: () => void
  ): Promise<boolean> {
    this.stopAudioPlayback();

    // Try Web Audio decoded loud-boost playback first for maximum speaker volume
    try {
      const ctx = await this.unlockContext();
      if (ctx.state !== 'running') {
        throw new Error('AudioContext suspended');
      }
      const res = await fetch(url, { credentials: 'same-origin' });
      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        // Makeup gain for faint clips: normalize peak toward 0.9, capped
        // at 4x so silence/noise is not blown up. The boost chain's
        // compressor still guards against distortion.
        let peak = 0;
        const ch = decoded.getChannelData(0);
        for (let i = 0; i < ch.length; i += 4) {
          const a = Math.abs(ch[i]);
          if (a > peak) peak = a;
        }
        const makeup = ctx.createGain();
        makeup.gain.value = peak > 0.02 ? Math.max(1, Math.min(4, 0.9 / peak)) : 1;
        src.connect(makeup);
        makeup.connect(this.outputBoostNode || ctx.destination);
        this.activeBufferSource = src;

        const startedAt = ctx.currentTime;
        const duration = Math.max(0.1, decoded.duration);

        this.progressTimer = window.setInterval(() => {
          const elapsed = ctx.currentTime - startedAt;
          onProgress?.(Math.min(1, elapsed / duration));
        }, 60);

        src.onended = () => {
          if (this.progressTimer) {
            window.clearInterval(this.progressTimer);
            this.progressTimer = null;
          }
          if (this.activeBufferSource === src) {
            this.activeBufferSource = null;
          }
          this.scheduleIdleSuspend();
          onEnded?.();
        };

        src.start();
        return true;
      }
    } catch {
      // Fallback to HTML5 Audio element
    }

    const audio = new Audio(url);
    audio.volume = 1.0;
    audio.setAttribute('playsinline', 'true');
    this.activePlaybackEl = audio;

    audio.addEventListener('timeupdate', () => {
      if (audio.duration && Number.isFinite(audio.duration)) {
        onProgress?.(Math.min(1, audio.currentTime / audio.duration));
      }
    });

    audio.addEventListener('ended', () => {
      if (this.activePlaybackEl === audio) {
        this.activePlaybackEl = null;
      }
      this.scheduleIdleSuspend();
      onEnded?.();
    });

    audio.addEventListener('error', () => {
      if (this.activePlaybackEl === audio) {
        this.activePlaybackEl = null;
      }
      this.scheduleIdleSuspend();
      onBlocked?.();
    });

    try {
      await audio.play();
      return true;
    } catch {
      if (this.activePlaybackEl === audio) {
        this.activePlaybackEl = null;
      }
      this.scheduleIdleSuspend();
      onBlocked?.();
      return false;
    }
  }

  public stopAudioPlayback(): void {
    if (this.progressTimer) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.activeBufferSource) {
      try {
        this.activeBufferSource.stop();
      } catch {
        // ignore if already stopped
      }
      this.activeBufferSource = null;
    }
    if (this.activePlaybackEl) {
      this.activePlaybackEl.pause();
      this.activePlaybackEl.currentTime = 0;
      this.activePlaybackEl = null;
    }
    this.scheduleIdleSuspend();
  }
}

export const voiceEngine = new VoiceAudioEngine();
