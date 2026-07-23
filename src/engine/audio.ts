/**
 * Tiny Web Audio synth. Generates all sound effects procedurally so the
 * bundle ships with zero audio assets. Lazily creates the AudioContext on
 * first use (after a user gesture, per browser autoplay policy).
 */
export type WaveType = OscillatorType;

export interface ToneOptions {
  freq: number;
  /** Target frequency for a glide (portamento). */
  toFreq?: number;
  duration?: number;
  type?: WaveType;
  volume?: number;
  attack?: number;
  release?: number;
  /** Detune in cents. */
  detune?: number;
  /** Start offset in seconds from now (for scheduling melodies). */
  delay?: number;
}

const STORAGE_KEY = 'arcadia.muted';

export class AudioBus {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private _muted = false;
  private _volume = 0.6;

  constructor() {
    try {
      this._muted = localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      /* ignore storage errors */
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  /** Must be called from a user gesture the first time to unlock audio. */
  resume(): void {
    this.ensure();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    try {
      localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : this._volume, this.ctx.currentTime, 0.01);
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this._muted);
    return this._muted;
  }

  setVolume(v: number): void {
    this._volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && !this._muted) {
      this.master.gain.setTargetAtTime(this._volume, this.ctx.currentTime, 0.01);
    }
  }

  private ensure(): void {
    if (this.ctx) return;
    const Ctor =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this._muted ? 0 : this._volume;
    this.master.connect(this.ctx.destination);
  }

  /** Play a single tone, optionally gliding from `freq` to `toFreq`. */
  tone(opts: ToneOptions): void {
    this.ensure();
    if (!this.ctx || !this.master || this._muted) return;
    const {
      freq,
      toFreq,
      duration = 0.15,
      type = 'square',
      volume = 0.5,
      attack = 0.005,
      release = 0.06,
      detune = 0,
      delay = 0,
    } = opts;
    const t = this.ctx.currentTime + delay;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.detune.value = detune;
    if (toFreq && toFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, toFreq), t + duration);
    }

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration + release);

    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + release + 0.02);
  }

  /** Short filtered-noise burst — good for hits, explosions, whooshes. */
  noise(opts: { duration?: number; volume?: number; cutoff?: number; sweep?: number } = {}): void {
    this.ensure();
    if (!this.ctx || !this.master || this._muted) return;
    const { duration = 0.25, volume = 0.4, cutoff = 1200, sweep = 0.3 } = opts;
    const t = this.ctx.currentTime;
    const frames = Math.floor(this.ctx.sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, frames, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, cutoff * sweep), t + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + duration);
  }

  // --- Named SFX presets used across games -------------------------------

  blip(freq = 660): void {
    this.tone({ freq, duration: 0.06, type: 'square', volume: 0.25 });
  }

  bounce(): void {
    this.tone({ freq: 220, toFreq: 440, duration: 0.08, type: 'triangle', volume: 0.3 });
  }

  pickup(): void {
    this.tone({ freq: 520, toFreq: 880, duration: 0.12, type: 'square', volume: 0.3 });
  }

  score(): void {
    this.tone({ freq: 440, toFreq: 880, duration: 0.18, type: 'sawtooth', volume: 0.3 });
    this.tone({ freq: 660, toFreq: 1320, duration: 0.22, type: 'triangle', volume: 0.2, attack: 0.02 });
  }

  explosion(): void {
    this.noise({ duration: 0.4, volume: 0.5, cutoff: 900, sweep: 0.15 });
    this.tone({ freq: 120, toFreq: 40, duration: 0.35, type: 'sawtooth', volume: 0.3 });
  }

  shoot(): void {
    this.tone({ freq: 900, toFreq: 200, duration: 0.12, type: 'square', volume: 0.22 });
  }

  fail(): void {
    this.tone({ freq: 300, toFreq: 120, duration: 0.3, type: 'sawtooth', volume: 0.3 });
  }

  win(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) =>
      this.tone({ freq: f, duration: 0.14, type: 'triangle', volume: 0.28, delay: i * 0.09 }),
    );
  }
}

/** Shared bus for the whole app. */
export const audioBus = new AudioBus();
