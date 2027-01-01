/**
 * Audio department: the small synthesis kit every sound effect is built from.
 *
 * A "voice" is one play() call. A recipe adds oscillators and filtered noise to the voice
 * with the helpers below. Every source is scheduled to stop, and the voice frees all of
 * its nodes when the last source has ended, so nothing is left connected.
 *
 * Levels: a tone's `peak` is its gain at the top of the envelope. A noise `level` is the
 * RMS after the filter (the helper works out the make-up gain), so tone and noise numbers
 * can be compared directly. Roughly: noise level 0.1 sounds as loud as a tone peak of 0.14.
 */

export type NoiseBand = 'lowpass' | 'highpass' | 'bandpass';

/** Seconds of noise rendered once and shared by every sound and every bed. */
const NOISE_SECONDS = 2.9;
/** The band the shared noise is cut down to, Hz. */
const NOISE_LOW = 160;
const NOISE_HIGH = 4800;
/** Recipes never go below or above these, whatever pitch the caller asks for. */
const FREQ_MIN = 40;
const FREQ_MAX = 9000;
/** Ceiling on noise make-up gain, so a very narrow band cannot blow up. */
const MAKEUP_MAX = 24;

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

export interface Voice {
  readonly ac: AudioContext;
  /** The shared noise buffer. */
  readonly noise: AudioBuffer;
  /** Everything in the voice ends here. Carries the play() volume. */
  readonly out: GainNode;
  /** Start time on the context clock, seconds. */
  readonly t: number;
  /** Multiplier for every frequency in the recipe. */
  readonly pitch: number;
  /** 1 = may be dropped for anything, 3 = only replaced by another 3. */
  readonly prio: number;
  readonly nodes: AudioNode[];
  readonly sources: AudioScheduledSourceNode[];
  /** Sources that have not ended yet. The voice is released when this reaches zero. */
  live: number;
  release: () => void;
}

/**
 * One second-order Butterworth filter run over `data` in place, as if the data repeated
 * for ever: the filter is warmed up on the tail first, so the result still loops cleanly.
 */
function shapeLoop(data: Float32Array, sampleRate: number, type: 'lowpass' | 'highpass', freq: number): void {
  const w = (2 * Math.PI * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const b0 = (type === 'lowpass' ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const b1 = (type === 'lowpass' ? 1 - cos : -(1 + cos)) / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const n = data.length;
  for (let i = Math.max(0, n - 4096); i < n; i++) {
    const x = data[i];
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
  for (let i = 0; i < n; i++) {
    const x = data[i];
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
}

/**
 * The one noise buffer every sound and every bed shares. It is white noise cut down to
 * what a phone speaker can play (about 160 Hz to 4.8 kHz), so nothing built from it can
 * rumble or hiss, whatever filter a recipe puts after it. It loops without a seam.
 */
export function makeNoiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ac.sampleRate * NOISE_SECONDS));
  const buffer = ac.createBuffer(1, length, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  shapeLoop(data, ac.sampleRate, 'highpass', NOISE_LOW);
  shapeLoop(data, ac.sampleRate, 'lowpass', NOISE_HIGH);
  shapeLoop(data, ac.sampleRate, 'lowpass', NOISE_HIGH);
  return buffer;
}

/**
 * RMS of the shared noise after one biquad, from the filter's equivalent noise bandwidth
 * and the band the buffer itself covers. Low-pass and high-pass are assumed to run with
 * Q = 0 dB, which is how this module uses them.
 */
export function noiseRms(type: NoiseBand, freq: number, q: number, sampleRate: number): number {
  const nyquist = sampleRate / 2;
  let lo = NOISE_LOW;
  let hi = Math.min(NOISE_HIGH, nyquist);
  if (type === 'bandpass') {
    const half = ((Math.PI / 4) * freq) / Math.max(q, 0.1);
    lo = Math.max(lo, freq - half);
    hi = Math.min(hi, freq + half);
  } else if (type === 'lowpass') {
    hi = Math.min(hi, (Math.PI / 2) * freq);
  } else {
    lo = Math.max(lo, freq);
  }
  return 0.577 * Math.sqrt(Math.max(20, hi - lo) / nyquist);
}

/** Gain that brings filtered noise to the RMS `level`. */
export function noiseGain(level: number, type: NoiseBand, freq: number, q: number, sampleRate: number): number {
  return Math.min(MAKEUP_MAX, level / noiseRms(type, freq, q, sampleRate));
}

/**
 * Let a filter frequency be worked out once per 128-sample block instead of per sample.
 * A sweeping or wobbling filter then costs almost nothing; the steps are far too fine to hear.
 */
export function coarse(param: AudioParam): void {
  try {
    param.automationRate = 'k-rate';
  } catch {
    /* an engine that does not allow it keeps the default, which only costs a little more */
  }
}

/** A recipe frequency after the voice's pitch, kept inside what a phone can play. */
export function hz(v: Voice, freq: number): number {
  return clamp(freq * v.pitch, FREQ_MIN, FREQ_MAX);
}

/* ------------------------------------------------------------------ */
/* Envelopes. Both return the time the source may stop.                */
/* ------------------------------------------------------------------ */

/** Struck sound: quick linear attack, then an exponential decay that is 40 dB down at `dur`. */
export function perc(gain: AudioParam, t: number, attack: number, peak: number, dur: number): number {
  const a = Math.min(attack, dur * 0.5);
  gain.setValueAtTime(0, t);
  gain.linearRampToValueAtTime(peak, t + a);
  gain.exponentialRampToValueAtTime(Math.max(peak * 0.01, 1e-5), t + dur);
  gain.linearRampToValueAtTime(0, t + dur + 0.012);
  return t + dur + 0.03;
}

/** Held sound: attack, hold at the peak, release. */
export function swell(
  gain: AudioParam,
  t: number,
  attack: number,
  hold: number,
  release: number,
  peak: number,
): number {
  const tHold = t + attack;
  const tRelease = tHold + Math.max(0, hold);
  gain.setValueAtTime(0, t);
  gain.linearRampToValueAtTime(peak, tHold);
  gain.setValueAtTime(peak, tRelease);
  gain.exponentialRampToValueAtTime(Math.max(peak * 0.03, 1e-5), tRelease + release * 0.85);
  gain.linearRampToValueAtTime(0, tRelease + release);
  return tRelease + release + 0.02;
}

/* ------------------------------------------------------------------ */
/* Nodes that belong to a voice                                        */
/* ------------------------------------------------------------------ */

function own(v: Voice, source: AudioScheduledSourceNode): void {
  v.nodes.push(source);
  v.sources.push(source);
  v.live += 1;
  source.onended = () => {
    v.live -= 1;
    if (v.live <= 0) v.release();
  };
}

export function vGain(v: Voice, value = 0): GainNode {
  const g = v.ac.createGain();
  g.gain.value = value;
  v.nodes.push(g);
  return g;
}

export function vFilter(v: Voice, type: NoiseBand, freq: number, q: number): BiquadFilterNode {
  const f = v.ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = hz(v, freq);
  f.Q.value = q;
  coarse(f.frequency);
  v.nodes.push(f);
  return f;
}

/** An oscillator at a recipe frequency (the voice's pitch applies). */
export function vOsc(v: Voice, type: OscillatorType, freq: number, start: number, stop: number): OscillatorNode {
  const o = v.ac.createOscillator();
  o.type = type;
  o.frequency.value = hz(v, freq);
  own(v, o);
  o.start(start);
  o.stop(stop);
  return o;
}

/** A slow sine for wobble and tremolo. The voice's pitch does not apply. */
export function vLfo(v: Voice, rate: number, start: number, stop: number): OscillatorNode {
  const o = v.ac.createOscillator();
  o.type = 'sine';
  o.frequency.value = rate;
  own(v, o);
  o.start(start);
  o.stop(stop);
  return o;
}

/** The shared noise, looping, from a random place so that no two bursts are the same. */
export function vNoise(v: Voice, start: number, stop: number): AudioBufferSourceNode {
  const s = v.ac.createBufferSource();
  s.buffer = v.noise;
  s.loop = true;
  own(v, s);
  s.start(start, Math.random() * Math.max(0, v.noise.duration - 0.1));
  s.stop(stop);
  return s;
}

/* ------------------------------------------------------------------ */
/* Building blocks for recipes. `at` is seconds after the voice start. */
/* ------------------------------------------------------------------ */

/** A struck tone. When f1 differs from f0 the pitch slides there over the first half. */
export function tone(
  v: Voice,
  type: OscillatorType,
  f0: number,
  f1: number,
  at: number,
  dur: number,
  peak: number,
  attack = 0.004,
  dest: AudioNode = v.out,
): void {
  const t = v.t + at;
  const g = vGain(v);
  const stop = perc(g.gain, t, attack, peak, dur);
  const o = vOsc(v, type, f0, t, stop);
  if (f1 !== f0) {
    o.frequency.setValueAtTime(hz(v, f0), t);
    o.frequency.exponentialRampToValueAtTime(hz(v, f1), t + dur * 0.5);
  }
  o.connect(g);
  g.connect(dest);
}

/** A held tone. When f1 differs from f0 the pitch slides there across the whole note. */
export function note(
  v: Voice,
  type: OscillatorType,
  f0: number,
  f1: number,
  at: number,
  attack: number,
  hold: number,
  release: number,
  peak: number,
  dest: AudioNode = v.out,
): void {
  const t = v.t + at;
  const g = vGain(v);
  const stop = swell(g.gain, t, attack, hold, release, peak);
  const o = vOsc(v, type, f0, t, stop);
  if (f1 !== f0) {
    o.frequency.setValueAtTime(hz(v, f0), t);
    o.frequency.exponentialRampToValueAtTime(hz(v, f1), t + attack + hold + release);
  }
  o.connect(g);
  g.connect(dest);
}

/** A struck burst of filtered noise. The filter slides from f0 to f1 across the burst. */
export function hiss(
  v: Voice,
  type: NoiseBand,
  f0: number,
  f1: number,
  q: number,
  at: number,
  dur: number,
  level: number,
  attack = 0.002,
  dest: AudioNode = v.out,
): void {
  const t = v.t + at;
  const f = vFilter(v, type, f0, q);
  if (f1 !== f0) {
    f.frequency.setValueAtTime(hz(v, f0), t);
    f.frequency.exponentialRampToValueAtTime(hz(v, f1), t + dur);
  }
  const g = vGain(v);
  const peak = noiseGain(level, type, hz(v, Math.sqrt(f0 * f1)), q, v.ac.sampleRate);
  const stop = perc(g.gain, t, attack, peak, dur);
  const s = vNoise(v, t, stop);
  s.connect(f);
  f.connect(g);
  g.connect(dest);
}

/** A held wash of filtered noise. The filter slides from f0 to f1 across the whole wash. */
export function wash(
  v: Voice,
  type: NoiseBand,
  f0: number,
  f1: number,
  q: number,
  at: number,
  attack: number,
  hold: number,
  release: number,
  level: number,
  dest: AudioNode = v.out,
): void {
  const t = v.t + at;
  const f = vFilter(v, type, f0, q);
  if (f1 !== f0) {
    f.frequency.setValueAtTime(hz(v, f0), t);
    f.frequency.exponentialRampToValueAtTime(hz(v, f1), t + attack + hold + release);
  }
  const g = vGain(v);
  const peak = noiseGain(level, type, hz(v, Math.sqrt(f0 * f1)), q, v.ac.sampleRate);
  const stop = swell(g.gain, t, attack, hold, release, peak);
  const s = vNoise(v, t, stop);
  s.connect(f);
  f.connect(g);
  g.connect(dest);
}
