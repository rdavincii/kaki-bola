/**
 * NOT USED BY THE GAME. The first design of the beds (looping noise), kept only so that
 * beds.ts can print old against new.
 *
 * Audio department: the three background beds.
 *
 * A bed is a handful of nodes that run for as long as the bed lives: looping noise through
 * filters, a few quiet oscillators, and slow sine LFOs that keep the level moving. Nothing
 * in it has a start or an end, so there is no loop point to hear. The sparse one-off sounds
 * (a bird, a car far away, somebody shouting) are fired from `tick`, which the audio module
 * calls a few times a second while sound is running.
 *
 * Beds sit well under the effects: about 0.03 to 0.04 RMS against effect peaks of 0.2 to 0.5.
 * `BUILD` is a Record over AmbienceId, so the compiler refuses to build when a bed is missing.
 */
import type { AmbienceId } from '../../src/core/contracts';
import { coarse, noiseGain, rand, type NoiseBand } from '../../src/audio/synth';

export interface Bed {
  readonly id: AmbienceId;
  /** Crossfade gain. Everything in the bed ends here. Starts at 0. */
  readonly out: GainNode;
  readonly nodes: AudioNode[];
  readonly sources: AudioScheduledSourceNode[];
  /** Fires the sparse one-off sounds. `now` is the context clock. null when there are none. */
  tick: ((now: number) => void) | null;
}

interface Kit {
  readonly ac: AudioContext;
  readonly noise: AudioBuffer;
  readonly bed: Bed;
}

/* ------------------------------------------------------------------ */
/* Nodes that live as long as the bed                                  */
/* ------------------------------------------------------------------ */

function gain(k: Kit, value: number): GainNode {
  const g = k.ac.createGain();
  g.gain.value = value;
  k.bed.nodes.push(g);
  return g;
}

function filter(k: Kit, type: NoiseBand, freq: number, q: number): BiquadFilterNode {
  const f = k.ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  coarse(f.frequency);
  k.bed.nodes.push(f);
  return f;
}

function osc(k: Kit, type: OscillatorType, freq: number): OscillatorNode {
  const o = k.ac.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  k.bed.nodes.push(o);
  k.bed.sources.push(o);
  o.start();
  return o;
}

/** A slow sine that moves `target` by plus and minus `depth` around its own value. */
function lfo(k: Kit, rate: number, depth: number, target: AudioParam): void {
  const o = osc(k, 'sine', rate);
  const g = gain(k, depth);
  o.connect(g);
  g.connect(target);
}

/**
 * The shared noise, looping twice at unrelated speeds and from random places. Two loops
 * that never line up hide the 2.9 second repeat of the buffer.
 */
function noiseLoop(k: Kit): GainNode {
  const mix = gain(k, 0.707);
  for (const rate of [1, 0.79]) {
    const s = k.ac.createBufferSource();
    s.buffer = k.noise;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(mix);
    s.start(0, Math.random() * Math.max(0, k.noise.duration - 0.1));
    k.bed.nodes.push(s);
    k.bed.sources.push(s);
  }
  return mix;
}

/** One band of the noise at the RMS `level`, sent to `dest`. Returns the parts to modulate. */
function band(
  k: Kit,
  src: AudioNode,
  type: NoiseBand,
  freq: number,
  q: number,
  level: number,
  dest: AudioNode,
): { filter: BiquadFilterNode; gain: GainNode; base: number } {
  const f = filter(k, type, freq, q);
  const base = level > 0 ? noiseGain(level, type, freq, q, k.ac.sampleRate) : 0;
  const g = gain(k, base);
  src.connect(f);
  f.connect(g);
  g.connect(dest);
  return { filter: f, gain: g, base };
}

/* ------------------------------------------------------------------ */
/* One-off sounds. Each frees its own nodes when it has ended.         */
/* ------------------------------------------------------------------ */

/** A short sine call that slides from f0 to f1: bird notes and voices in the distance. */
function call(k: Kit, type: OscillatorType, f0: number, f1: number, t: number, dur: number, peak: number): void {
  const o = k.ac.createOscillator();
  const g = k.ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + Math.min(0.015, dur * 0.3));
  g.gain.linearRampToValueAtTime(peak, t + dur * 0.6);
  g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(g);
  g.connect(k.bed.out);
  o.onended = () => {
    o.disconnect();
    g.disconnect();
  };
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** A small bird: two to five quick chirps around one pitch. */
function chirps(k: Kit, t: number): void {
  const base = rand(2100, 3000);
  const level = rand(0.012, 0.026);
  const count = 2 + Math.floor(Math.random() * 4);
  let at = t;
  for (let i = 0; i < count; i++) {
    const f = base * rand(0.93, 1.07);
    const up = Math.random() < 0.6;
    call(k, 'sine', f, up ? f * rand(1.15, 1.3) : f / rand(1.15, 1.3), at, rand(0.05, 0.09), level);
    at += rand(0.09, 0.15);
  }
}

/** The koel every Malaysian neighbourhood has: a rising "ku-OO", two or three times, far away. */
function koel(k: Kit, t: number): void {
  const base = rand(780, 860);
  const count = Math.random() < 0.5 ? 2 : 3;
  for (let i = 0; i < count; i++) {
    call(k, 'sine', base, base * 1.55, t + i * 0.78, 0.36, 0.011 + i * 0.004);
  }
}

/** Somebody calling out from the touchline: a short voiced "hey". */
function shout(k: Kit, t: number): void {
  const { ac } = k;
  const f = rand(180, 250);
  const dur = rand(0.18, 0.32);
  const o = ac.createOscillator();
  const vowel = ac.createBiquadFilter();
  const g = ac.createGain();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(f, t);
  o.frequency.linearRampToValueAtTime(f * 1.3, t + dur * 0.4);
  o.frequency.linearRampToValueAtTime(f * 1.05, t + dur);
  vowel.type = 'bandpass';
  vowel.frequency.value = rand(850, 1200);
  vowel.Q.value = 2.2;
  const peak = rand(0.08, 0.13);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.03);
  g.gain.linearRampToValueAtTime(peak * 0.7, t + dur * 0.6);
  g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(vowel);
  vowel.connect(g);
  g.connect(k.bed.out);
  o.onended = () => {
    o.disconnect();
    vowel.disconnect();
    g.disconnect();
  };
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** Two to five hand claps from one noise source. */
function claps(k: Kit, t: number): void {
  const { ac } = k;
  const s = ac.createBufferSource();
  const bp = ac.createBiquadFilter();
  const g = ac.createGain();
  s.buffer = k.noise;
  s.loop = true;
  bp.type = 'bandpass';
  bp.frequency.value = rand(1100, 1400);
  bp.Q.value = 1.1;
  const peak = noiseGain(rand(0.02, 0.032), 'bandpass', 1250, 1.1, ac.sampleRate);
  const count = 2 + Math.floor(Math.random() * 4);
  let at = t;
  g.gain.setValueAtTime(0, t);
  for (let i = 0; i < count; i++) {
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.002);
    g.gain.exponentialRampToValueAtTime(peak * 0.02, at + 0.05);
    g.gain.linearRampToValueAtTime(0, at + 0.06);
    at += rand(0.14, 0.2);
  }
  s.connect(bp);
  bp.connect(g);
  g.connect(k.bed.out);
  s.onended = () => {
    s.disconnect();
    bp.disconnect();
    g.disconnect();
  };
  s.start(t, Math.random() * Math.max(0, k.noise.duration - 0.1));
  s.stop(at + 0.1);
}

/* ------------------------------------------------------------------ */
/* The beds                                                            */
/* ------------------------------------------------------------------ */

const BUILD: Record<AmbienceId, (k: Kit) => void> = {
  /**
   * A quiet neighbourhood afternoon. Distant traffic is a soft band of noise around
   * 160 to 430 Hz that swells and sinks; leaves are a faint band near 2 kHz; now and then
   * a car passes far away, a small bird chirps or a koel calls.
   */
  town(k) {
    const { ac, bed } = k;
    const n = noiseLoop(k);

    const hum = band(k, n, 'lowpass', 430, 0, 0.032, bed.out);
    lfo(k, 0.047, hum.base * 0.35, hum.gain.gain);
    lfo(k, 0.131, hum.base * 0.2, hum.gain.gain);

    const leaves = band(k, n, 'bandpass', 2100, 0.8, 0.007, bed.out);
    lfo(k, 0.083, leaves.base * 0.5, leaves.gain.gain);

    // The passing car is the same noise through its own band, silent until tick opens it.
    const car = band(k, n, 'bandpass', 420, 1.1, 0, bed.out);

    let nextBird = ac.currentTime + rand(2.5, 6);
    let nextCar = ac.currentTime + rand(7, 15);
    bed.tick = (now) => {
      const t = now + 0.05;
      if (now >= nextBird) {
        nextBird = now + rand(5, 12);
        if (Math.random() < 0.3) koel(k, t);
        else chirps(k, t);
      }
      if (now >= nextCar) {
        const len = rand(5, 8);
        nextCar = now + len + rand(9, 24);
        const peak = noiseGain(rand(0.02, 0.034), 'bandpass', 450, 1.1, ac.sampleRate);
        car.gain.gain.setTargetAtTime(peak, t, len * 0.22);
        car.gain.gain.setTargetAtTime(0, t + len * 0.5, len * 0.16);
        car.filter.frequency.setValueAtTime(400, t);
        car.filter.frequency.linearRampToValueAtTime(560, t + len * 0.5);
        car.filter.frequency.linearRampToValueAtTime(330, t + len);
      }
    };
  },

  /**
   * A small street crowd. Three bands of noise sit where voices do (about 480, 940 and
   * 1650 Hz), each rising and falling on its own at talking speed, so it reads as murmur
   * rather than hiss. Now and then somebody shouts, a few people clap, or the murmur lifts.
   */
  match(k) {
    const { ac, bed } = k;
    const n = noiseLoop(k);
    const murmur = gain(k, 1);
    murmur.connect(bed.out);

    const voiceBand = (freq: number, q: number, level: number, fastA: number, fastB: number, slow: number): void => {
      const b = band(k, n, 'bandpass', freq, q, level, murmur);
      lfo(k, fastA, b.base * 0.22, b.gain.gain);
      lfo(k, fastB, b.base * 0.18, b.gain.gain);
      lfo(k, slow, b.base * 0.25, b.gain.gain);
      lfo(k, slow * 0.61, freq * 0.07, b.filter.frequency);
    };
    voiceBand(480, 2.5, 0.024, 2.3, 3.7, 0.29);
    voiceBand(940, 3.0, 0.019, 3.1, 4.9, 0.21);
    voiceBand(1650, 3.5, 0.009, 4.3, 6.1, 0.37);

    let next = ac.currentTime + rand(3, 7);
    bed.tick = (now) => {
      if (now < next) return;
      next = now + rand(4, 10);
      const t = now + 0.05;
      const pick = Math.random();
      if (pick < 0.4) {
        shout(k, t);
      } else if (pick < 0.7) {
        claps(k, t);
      } else {
        murmur.gain.setTargetAtTime(1.6, t, 0.25);
        murmur.gain.setTargetAtTime(1, t + 0.9, 0.5);
        shout(k, t + 0.3);
      }
    };
  },

  /**
   * Calm and warm, for the title and the character creator. Soft low air that breathes
   * slowly, under a barely-there open fifth (A3, E4, A4) that drifts in level. It is a
   * held colour, not a tune.
   */
  menu(k) {
    const { bed } = k;
    const n = noiseLoop(k);
    const air = band(k, n, 'lowpass', 700, 0, 0.016, bed.out);
    lfo(k, 0.07, air.base * 0.45, air.gain.gain);

    const warm = filter(k, 'lowpass', 900, 0);
    const pad = gain(k, 1);
    warm.connect(pad);
    pad.connect(bed.out);
    lfo(k, 0.09, 0.3, pad.gain);
    lfo(k, 0.053, 0.2, pad.gain);

    const padVoice = (type: OscillatorType, freq: number, level: number): void => {
      const o = osc(k, type, freq);
      const g = gain(k, level);
      o.connect(g);
      g.connect(warm);
    };
    padVoice('triangle', 220.0, 0.012);
    padVoice('triangle', 220.7, 0.009);
    padVoice('triangle', 329.6, 0.01);
    padVoice('sine', 440.4, 0.006);
  },
};

/** Build a bed, connected to `dest` and silent. The caller fades `bed.out` in. */
export function createBed(id: AmbienceId, ac: AudioContext, noise: AudioBuffer, dest: AudioNode): Bed {
  const out = ac.createGain();
  out.gain.value = 0;
  const bed: Bed = { id, out, nodes: [out], sources: [], tick: null };
  try {
    BUILD[id]({ ac, noise, bed });
    out.connect(dest);
  } catch (err) {
    killBed(bed);
    throw err;
  }
  return bed;
}

/** Stop and disconnect everything the bed owns. Safe to call twice. */
export function killBed(bed: Bed): void {
  bed.tick = null;
  for (const s of bed.sources) {
    try {
      s.stop();
    } catch {
      /* already stopped */
    }
  }
  for (const n of bed.nodes) {
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
  bed.nodes.length = 0;
  bed.sources.length = 0;
}
