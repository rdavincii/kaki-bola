/**
 * Audio department: the three background beds.
 *
 * A bed is a place made of small separate sounds with silence between them. Nothing in it
 * runs all the time: no hum, no air, no murmur, so there is no noise floor. Each bed has one
 * or two lanes. A lane is a stack of cards (a bird, a bell, a few claps); it plays one,
 * waits, and draws another. It never draws the same card twice in a row, and a card that
 * would get tiresome rests for a while after it has been played.
 *
 * Distance is level, a low-pass and the share sent to a light two-sided echo. Every sound
 * has its own place between the speakers. What identifies a sound sits above 300 Hz, because
 * a phone speaker plays almost nothing below that.
 *
 * Cost: nine nodes stay alive per bed (the echo). Each sound is a `Voice` like an effect is:
 * it builds a handful of nodes when it starts and frees all of them when it ends. `tick`
 * only compares times until something is due.
 *
 * `BEDS` is a Record over AmbienceId, so the compiler refuses to build when a bed is missing.
 *
 * TO TURN THE BEDS: `LEVEL` for loudness, `SPACING` for how busy they are.
 */
import type { AmbienceId } from '../core/contracts';
import { cheer, claps, shout } from './people';
import { clamp, coarse, rand, swell, vFilter, vGain, vLfo, vOsc, type Voice } from './synth';

/** Loudness of each bed. 1 is as designed, 0.5 is half, 1.5 is half as much again. */
const LEVEL: Record<AmbienceId, number> = { town: 1, match: 1, menu: 1 };
/** Silence between sounds. 1 is as designed, 2 is twice as sparse, 0.5 is twice as busy. */
const SPACING: Record<AmbienceId, number> = { town: 1, match: 1, menu: 1 };
/** Sounds one bed may have in the air at once. Past this the next one is skipped. */
const MAX_LIVE = 5;

export interface Bed {
  readonly id: AmbienceId;
  /** Crossfade gain. Everything in the bed ends here. Starts at 0. */
  readonly out: GainNode;
  readonly nodes: AudioNode[];
  /** Sounds in the air now. Each removes itself when it ends. */
  readonly live: Voice[];
  /** Plays the next sound when it is due. `now` is the context clock. null once the bed is ending. */
  tick: ((now: number) => void) | null;
}

interface Kit {
  readonly ac: AudioContext;
  readonly noise: AudioBuffer;
  readonly bed: Bed;
  /** Dry sounds go here. Carries LEVEL. */
  readonly mix: GainNode;
  /** The share of a sound that comes back from the walls goes here. */
  readonly echo: GainNode;
}

interface Echo {
  /** Seconds to the first answer on the left and on the right. */
  readonly left: number;
  readonly right: number;
  /** How much of each answer bounces on to the other side. Well under 1. */
  readonly feedback: number;
  /** Low-pass on every bounce, Hz. */
  readonly tone: number;
}

interface Card {
  /** For the measuring script. */
  readonly name: string;
  /** How often it is drawn, against the others in its lane. */
  readonly weight: number;
  /** Seconds before it may be drawn again. */
  readonly rest: number;
  /** Schedule the sound at `t` and return how long it lasts, seconds. */
  play(k: Kit, t: number): number;
}

interface Lane {
  /** Seconds after the bed starts before the first sound. */
  readonly first: readonly [number, number];
  /** Silence after one sound has ended and before the next, seconds. */
  readonly gap: readonly [number, number];
  readonly cards: readonly Card[];
}

interface BedPlan {
  readonly echo: Echo;
  readonly lanes: readonly Lane[];
}

const int = (lo: number, hi: number): number => Math.floor(rand(lo, hi + 1));
const coin = (chance: number): boolean => Math.random() < chance;
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

/* ------------------------------------------------------------------ */
/* Placing a sound                                                     */
/* ------------------------------------------------------------------ */

interface Spot {
  /** -1 left to 1 right. */
  pan: number;
  /** Low-pass, Hz. Lower is farther away. */
  air: number;
  /** Share sent to the echo, 0 to 1. */
  send: number;
}

/** Somewhere off to one side, never dead centre where the game's own sounds are. */
function aside(near = 0.25, far = 0.9): number {
  return rand(near, far) * (coin(0.5) ? 1 : -1);
}

/** Start a sound at `t`. Build it into `voice.out`; it frees itself when its last source ends. */
function place(k: Kit, t: number, spot: Spot): { v: Voice; pan: AudioParam | null } {
  const { ac, bed } = k;
  const out = ac.createGain();
  const v: Voice = {
    ac,
    noise: k.noise,
    out,
    t,
    pitch: 1,
    prio: 1,
    nodes: [out],
    sources: [],
    live: 0,
    release: () => drop(bed, v),
  };
  bed.live.push(v);
  const air = vFilter(v, 'lowpass', spot.air, 0);
  out.connect(air);
  const send = vGain(v, spot.send);
  air.connect(send);
  send.connect(k.echo);
  if (typeof ac.createStereoPanner !== 'function') {
    air.connect(k.mix); // An old engine: the sound stays in the middle.
    return { v, pan: null };
  }
  const p = ac.createStereoPanner();
  p.pan.value = clamp(spot.pan, -1, 1);
  v.nodes.push(p);
  air.connect(p);
  p.connect(k.mix);
  return { v, pan: p.pan };
}

/** Unplug one sound and forget it. */
function drop(bed: Bed, v: Voice): void {
  const i = bed.live.indexOf(v);
  if (i >= 0) bed.live.splice(i, 1);
  for (const s of v.sources) {
    s.onended = null;
    try {
      s.stop();
    } catch {
      /* already stopped */
    }
  }
  for (const n of v.nodes) {
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
  v.nodes.length = 0;
  v.sources.length = 0;
}

/* ------------------------------------------------------------------ */
/* Two ways to make a sound: sing a line, strike a thing               */
/* ------------------------------------------------------------------ */

/** One sung note: start, length, pitch at the start and the end, level. */
type Sung = readonly [at: number, dur: number, f0: number, f1: number, level: number];

/** A whole phrase from a single oscillator: soft edges, and true silence between the notes. */
function sing(v: Voice, type: OscillatorType, notes: readonly Sung[]): number {
  const last = notes[notes.length - 1];
  const end = last[0] + last[1];
  const o = vOsc(v, type, notes[0][2], v.t, v.t + end + 0.02);
  const g = vGain(v);
  g.gain.setValueAtTime(0, v.t);
  for (const [at, dur, f0, f1, level] of notes) {
    const t = v.t + at;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.85);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.03, dur * 0.3));
    g.gain.linearRampToValueAtTime(level * 0.8, t + dur * 0.6);
    g.gain.linearRampToValueAtTime(0, t + dur);
  }
  o.connect(g);
  g.connect(v.out);
  return end;
}

/** One strike: when, how hard, and its pitch against the base. */
type Hit = readonly [at: number, level: number, pitch: number];
/** One partial of a struck thing: ratio to the base, level, seconds to fall 40 dB. */
type Partial = readonly [ratio: number, level: number, decay: number];

const BELL: readonly Partial[] = [[1, 0.55, 0.55], [1.008, 0.35, 0.5], [1.63, 0.35, 0.3], [2.41, 0.14, 0.14]];
const GLASS: readonly Partial[] = [[1, 0.65, 0.24], [1.47, 0.3, 0.15], [2.23, 0.14, 0.08]];
const WOK: readonly Partial[] = [[1, 0.5, 0.15], [1.83, 0.35, 0.12], [2.67, 0.2, 0.07]];
const BAMBOO: readonly Partial[] = [[1, 0.75, 0.24], [2.74, 0.2, 0.07]];
const KOMPANG: readonly Partial[] = [[1, 0.65, 0.17], [1.59, 0.32, 0.11], [2.3, 0.18, 0.06]];
const TIN: readonly Partial[] = [[1, 0.55, 0.1], [1.71, 0.32, 0.07], [2.43, 0.15, 0.045]];
const BALL: readonly Partial[] = [[1, 0.7, 0.1], [1.52, 0.3, 0.06]];
const RAIL: readonly Partial[] = [[1, 0.5, 0.42], [1.014, 0.3, 0.38], [1.71, 0.25, 0.25], [2.63, 0.12, 0.12]];
const PLUCK: readonly Partial[] = [[1, 0.8, 1.5], [2.002, 0.16, 0.6], [3.01, 0.05, 0.25]];

/** Strike a thing one or more times. Two nodes per partial, however many strikes. */
function strike(v: Voice, base: number, partials: readonly Partial[], hits: readonly Hit[], attack = 0.002): number {
  const last = hits[hits.length - 1];
  let longest = 0;
  for (const [ratio, share, decay] of partials) {
    const stop = v.t + last[0] + decay + 0.03;
    longest = Math.max(longest, last[0] + decay);
    const o = vOsc(v, 'sine', base * ratio, v.t, stop);
    const g = vGain(v);
    g.gain.setValueAtTime(0, v.t);
    let ringing = 0;
    for (let i = 0; i < hits.length; i++) {
      const [at, level, pitch] = hits[i];
      const t = v.t + at;
      const peak = level * share;
      const space = i + 1 < hits.length ? hits[i + 1][0] - at : Infinity;
      const until = Math.min(decay, space);
      o.frequency.setValueAtTime(base * ratio * pitch, t);
      g.gain.setValueAtTime(ringing, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      ringing = Math.max(1e-5, peak * Math.pow(0.01, until / decay));
      g.gain.exponentialRampToValueAtTime(ringing, t + Math.max(until, attack * 2));
      if (space > decay + 0.02) {
        // It has died away before the next strike: to true silence, not a faint held tone.
        g.gain.linearRampToValueAtTime(0, t + decay + 0.015);
        ringing = 0;
      }
    }
    o.connect(g);
    g.connect(v.out);
  }
  return longest;
}

/** A rhythm in beats turned into strikes, played by a person: never quite even. */
function rhythm(beats: readonly number[], beat: number, level: number): Hit[] {
  return beats.map((b, i) => [
    i === 0 ? 0 : b * beat + rand(-0.012, 0.012),
    level * (Number.isInteger(b) ? rand(0.8, 1) : rand(0.5, 0.7)),
    rand(0.985, 1.015),
  ]);
}

/* ------------------------------------------------------------------ */
/* Town                                                                */
/* ------------------------------------------------------------------ */

/** A sunbird in the hedge: a run of tiny falling "tswit" notes that hurries toward the end. */
const sunbird: Card = {
  name: 'sunbird',
  weight: 3,
  rest: 9,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(), air: 6500, send: 0.2 });
    const base = rand(3000, 3900);
    const level = rand(0.026, 0.044);
    const notes: Sung[] = [];
    let at = 0;
    let step = rand(0.13, 0.19);
    for (let i = int(3, 7); i > 0; i--) {
      const f = base * rand(0.96, 1.04);
      notes.push([at, rand(0.045, 0.065), f * 1.12, f * 0.86, level * rand(0.65, 1)]);
      at += step * rand(0.92, 1.08);
      step *= 0.94;
    }
    return sing(v, 'sine', notes);
  },
};

/** A bulbul: three to five round, bubbling notes that hop about, like a question. */
const bulbul: Card = {
  name: 'bulbul',
  weight: 4,
  rest: 8,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(), air: rand(3500, 6000), send: 0.3 });
    const base = rand(1550, 2150);
    const level = rand(0.03, 0.05);
    const notes: Sung[] = [];
    let at = 0;
    let hop = 1;
    for (let i = int(3, 5); i > 0; i--) {
      let next = pick([0.84, 1, 1.12, 1.26, 1.41]);
      if (next === hop) next *= 1.12;
      hop = next;
      const dur = rand(0.08, 0.15);
      const f = base * hop;
      notes.push([at, dur, f, f * (coin(0.6) ? rand(1.06, 1.18) : rand(0.84, 0.94)), level * rand(0.7, 1)]);
      at += dur + rand(0.03, 0.08);
    }
    return sing(v, 'sine', notes);
  },
};

/** A magpie robin: two or three long sliding whistles, sometimes with a short trill after. */
const robin: Card = {
  name: 'robin',
  weight: 3,
  rest: 16,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.3, 1), air: rand(3200, 5000), send: 0.4 });
    const base = rand(1900, 2600);
    const level = rand(0.026, 0.042);
    const notes: Sung[] = [];
    let at = 0;
    for (let i = int(2, 3); i > 0; i--) {
      const dur = rand(0.2, 0.42);
      const f = base * rand(0.86, 1.14);
      notes.push([at, dur, f, f * (coin(0.5) ? rand(1.08, 1.2) : rand(0.82, 0.93)), level * rand(0.8, 1)]);
      at += dur + rand(0.05, 0.14);
    }
    if (coin(0.5)) {
      const f = base * rand(1.05, 1.25);
      for (let i = int(4, 7); i > 0; i--) {
        notes.push([at, 0.05, f * (i % 2 ? 1 : 1.13), f * (i % 2 ? 1.04 : 1.08), level * 0.6]);
        at += 0.064;
      }
    }
    return sing(v, 'sine', notes);
  },
};

/** The merbok (zebra dove) in its cage under somebody's porch: a soft roll, then short coos. */
const merbok: Card = {
  name: 'merbok',
  weight: 3,
  rest: 18,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(), air: 2600, send: 0.25 });
    const f = rand(720, 900);
    const level = rand(0.04, 0.062);
    const notes: Sung[] = [];
    let at = 0;
    for (let i = 0; i < 4; i++) {
      notes.push([at, 0.05, f * 1.1, f * 1.16, level * (0.4 + i * 0.1)]);
      at += 0.058;
    }
    at += 0.05;
    for (let i = int(4, 7); i > 0; i--) {
      const dur = rand(0.085, 0.11);
      notes.push([at, dur, f * 1.05, f * 0.95, level * rand(0.75, 1)]);
      at += dur + rand(0.045, 0.07);
    }
    return sing(v, 'triangle', notes);
  },
};

/** The koel, streets away: "ko-EL", each call a little higher and nearer than the last. Rare. */
const koel: Card = {
  name: 'koel',
  weight: 2,
  rest: 75,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.4, 1), air: 2000, send: 0.5 });
    const base = rand(690, 790);
    const level = rand(0.034, 0.05);
    const notes: Sung[] = [];
    const count = int(3, 4);
    for (let i = 0; i < count; i++) {
      const f = base * (1 + i * 0.045);
      const loud = level * (0.45 + (0.55 * i) / (count - 1));
      const at = i * rand(0.92, 1);
      notes.push([at, 0.14, f, f * 1.05, loud * 0.6]);
      notes.push([at + 0.16, 0.34, f * 1.12, f * 1.56, loud]);
    }
    return sing(v, 'sine', notes);
  },
};

/** A bicycle bell at the corner: "kring", or "kring-kring". */
const bicycle: Card = {
  name: 'bicycle',
  weight: 3,
  rest: 28,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.2, 0.8), air: rand(3000, 4500), send: 0.3 });
    const level = rand(0.026, 0.04);
    const hits: Hit[] = [];
    let at = 0;
    for (let ring = int(1, 2); ring > 0; ring--) {
      const taps = int(5, 7);
      for (let i = 0; i < taps; i++) {
        hits.push([at, level * (0.6 + 0.4 * Math.sin(((i + 1) / (taps + 1)) * Math.PI)), 1]);
        at += rand(0.046, 0.056);
      }
      at += rand(0.2, 0.3);
    }
    return strike(v, rand(1950, 2350), BELL, hits);
  },
};

/** Somebody stirring teh tarik at the mamak stall: a spoon round a glass, then a tap on the rim. */
const stir: Card = {
  name: 'stir',
  weight: 3,
  rest: 20,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.15, 0.7), air: rand(4500, 6500), send: 0.15 });
    const level = rand(0.026, 0.042);
    const hits: Hit[] = [];
    const step = rand(0.13, 0.18);
    let at = 0;
    for (let i = int(5, 9); i > 0; i--) {
      hits.push([at, level * rand(0.35, 0.75), i % 2 ? 1 : rand(1.05, 1.09)]);
      at += step * rand(0.88, 1.12);
    }
    at += rand(0.1, 0.22);
    hits.push([at, level, 0.94], [at + rand(0.15, 0.2), level * 0.8, 0.94]);
    return strike(v, rand(2300, 2900), GLASS, hits);
  },
};

/** Glasses being put down or touching: one to three separate clinks. */
const clink: Card = {
  name: 'clink',
  weight: 2,
  rest: 12,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.15, 0.7), air: rand(4000, 6000), send: 0.2 });
    const level = rand(0.03, 0.046);
    const hits: Hit[] = [];
    let at = 0;
    for (let i = int(1, 3); i > 0; i--) {
      hits.push([at, level * rand(0.6, 1), rand(0.86, 1.16)]);
      at += rand(0.09, 0.4);
    }
    return strike(v, rand(2100, 2900), GLASS, hits);
  },
};

const WOK_BEATS = [[0, 1, 2], [0, 0.5, 1, 2], [0, 1, 1.5, 2, 3], [0, 0.5, 1, 1.5, 2.5]] as const;

/** The cook tapping the ladle on the wok. */
const wok: Card = {
  name: 'wok',
  weight: 2,
  rest: 26,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.3, 0.9), air: rand(2400, 3400), send: 0.3 });
    return strike(v, rand(980, 1300), WOK, rhythm(pick(WOK_BEATS), rand(0.2, 0.27), rand(0.026, 0.04)));
  },
};

/** Five bamboo tubes, a pentatonic scale. */
const CHIME = [1, 1.125, 1.25, 1.5, 1.667];

/** A bamboo chime on a porch when a little wind comes through. This is the wind: no hiss. */
const bamboo: Card = {
  name: 'bamboo',
  weight: 3,
  rest: 24,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(), air: 3000, send: 0.35 });
    const level = rand(0.034, 0.05);
    const count = int(4, 8);
    const hits: Hit[] = [];
    let at = 0;
    let tube = -1;
    for (let i = 0; i < count; i++) {
      tube = (tube + int(1, 4)) % CHIME.length;
      hits.push([at, level * (0.35 + 0.65 * Math.sin(((i + 0.7) / count) * Math.PI)), CHIME[tube]]);
      at += rand(0.11, 0.42);
    }
    return strike(v, rand(500, 600), BAMBOO, hits);
  },
};

/** Children on another court: a ball dropped and left to bounce itself out. */
const farBounce: Card = {
  name: 'farBounce',
  weight: 2,
  rest: 22,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.4, 1), air: 1700, send: 0.45 });
    const level = rand(0.045, 0.065);
    const hits: Hit[] = [];
    let at = 0;
    let gap = rand(0.42, 0.56);
    let loud = 1;
    for (let i = int(4, 6); i > 0; i--) {
      hits.push([at, level * loud, rand(0.97, 1.03)]);
      at += gap;
      gap *= rand(0.7, 0.78);
      loud *= 0.76;
    }
    return strike(v, rand(430, 510), BALL, hits, 0.003);
  },
};

/**
 * A kapcai (small motorbike) going by, once in a while. The engine has a pitch: it drops a
 * gear on the way in on some passes, and falls in pitch as it goes past. It rises out of
 * nothing, crosses from one side to the other, and is gone.
 */
const motorbike: Card = {
  name: 'motorbike',
  weight: 2,
  rest: 45,
  play(k, t) {
    const dur = rand(4.5, 6.5);
    const from = coin(0.5) ? 1 : -1;
    const { v, pan } = place(k, t, { pan: from * 0.95, air: 1900, send: 0.15 });
    const end = t + dur;
    const pass = t + dur * 0.5;
    if (pan) {
      pan.setValueAtTime(from * 0.95, t);
      pan.linearRampToValueAtTime(from * 0.6, pass - 0.7);
      pan.linearRampToValueAtTime(from * -0.6, pass + 0.7);
      pan.linearRampToValueAtTime(from * -0.95, end);
    }
    const f = rand(150, 185);
    const level = vGain(v);
    const peak = rand(0.042, 0.06);
    level.gain.setValueAtTime(0, t);
    for (let i = 1; i < 12; i++) {
      const x = (i / 12 - 0.5) * 7;
      const fade = Math.min(1, i / 3, (12 - i) / 3);
      level.gain.linearRampToValueAtTime((peak * fade) / (1 + x * x * 0.6), t + (dur * i) / 12);
    }
    level.gain.linearRampToValueAtTime(0, end);

    const pipe = vFilter(v, 'bandpass', 640, 1.1);
    const shift = coin(0.6);
    for (const detune of [1, 1.006]) {
      const o = vOsc(v, 'sawtooth', f, t, end + 0.02);
      const near = f * 1.05 * detune;
      if (shift) {
        o.frequency.setValueAtTime(near * 0.86, t);
        o.frequency.linearRampToValueAtTime(near * 1.14, pass - 1.25);
        o.frequency.linearRampToValueAtTime(near * 0.9, pass - 1.1);
        o.frequency.linearRampToValueAtTime(near, pass - 0.35);
      } else {
        o.frequency.setValueAtTime(near, t);
        o.frequency.setValueAtTime(near, pass - 0.35);
      }
      o.frequency.linearRampToValueAtTime(f * 0.94 * detune, pass + 0.45);
      o.frequency.linearRampToValueAtTime(f * 0.9 * detune, end);
      o.connect(pipe);
    }
    // The putter of a small single-cylinder engine.
    const body = vGain(v, 0.75);
    const putter = vLfo(v, rand(17, 21), t, end + 0.02);
    const depth = vGain(v, 0.25);
    putter.connect(depth);
    depth.connect(body.gain);
    pipe.connect(body);
    body.connect(level);
    level.connect(v.out);
    return dur;
  },
};

/* ------------------------------------------------------------------ */
/* Match                                                               */
/* ------------------------------------------------------------------ */

const CLAP_BEATS = [[0, 1, 2], [0, 1, 2, 2.5, 3], [0, 0.5, 1, 2, 3], [0, 1, 1.5, 2], [0, 0.5, 1, 1.5, 2, 3]] as const;
const DRUM_BEATS = [[0, 1, 1.5, 2], [0, 0.5, 1.5, 2], [0, 1, 1.5, 2, 3, 3.5, 4], [0, 0.5, 1, 2, 2.5, 3]] as const;
const TIN_BEATS = [[0, 1, 2], [0, 0.5, 1, 2], [0, 1, 2, 2.5, 3]] as const;

/** Two or three supporters clapping the same rhythm, not quite together. */
const clapping: Card = {
  name: 'clapping',
  weight: 3,
  rest: 6,
  play(k, t) {
    const beats = pick(CLAP_BEATS);
    const beat = rand(0.3, 0.4);
    const pan = aside(0.35, 0.95);
    const level = rand(0.17, 0.26);
    const { v } = place(k, t, { pan, air: rand(2400, 3200), send: 0.35 });
    for (let person = int(2, 3); person > 0; person--) {
      claps(v, beats.map((b) => 0.03 + b * beat + rand(-0.018, 0.018)), level * rand(0.7, 1));
    }
    return beats[beats.length - 1] * beat + 0.1;
  },
};

/** A kompang, the hand drum every wedding and every football crowd has: low "pung", sharp "pak". */
const kompang: Card = {
  name: 'kompang',
  weight: 2.5,
  rest: 9,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.35, 0.95), air: rand(1800, 2600), send: 0.35 });
    const hits = rhythm(pick(DRUM_BEATS), rand(0.3, 0.38), rand(0.07, 0.1));
    const played = hits.map((h, i): Hit => (i % 2 && coin(0.65) ? [h[0], h[1] * 0.75, h[2] * 1.7] : h));
    return strike(v, rand(340, 400), KOMPANG, played);
  },
};

/** Somebody tapping a tin or the railing. */
const tin: Card = {
  name: 'tin',
  weight: 2,
  rest: 9,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.3, 0.9), air: rand(2600, 3800), send: 0.3 });
    return strike(v, rand(880, 1250), TIN, rhythm(pick(TIN_BEATS), rand(0.24, 0.34), rand(0.045, 0.07)));
  },
};

/** One short call from the side, now and then answered by another voice. */
const calling: Card = {
  name: 'calling',
  weight: 3,
  rest: 5,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.35, 1), air: rand(1900, 2800), send: 0.4 });
    const which = int(0, 2);
    const f = coin(0.5) ? rand(185, 240) : rand(290, 370);
    const dur = rand(0.2, 0.34);
    shout(v, which, 0, dur, f, rand(0.05, 0.08));
    if (!coin(0.35)) return dur;
    const answer = dur + rand(0.2, 0.45);
    shout(v, which + int(1, 2), answer, 0.24, f * (f > 260 ? 0.72 : 1.45), rand(0.04, 0.06));
    return answer + 0.24;
  },
};

/** A few people enjoying something they saw. */
const smallCheer: Card = {
  name: 'smallCheer',
  weight: 1.5,
  rest: 20,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.2, 0.7), air: 2200, send: 0.4 });
    const dur = rand(0.9, 1.3);
    cheer(v, int(3, 5), 0, dur, rand(0.035, 0.05));
    return dur;
  },
};

/** Rubber soles on a hard court: one to three quick chirps. */
const squeak: Card = {
  name: 'squeak',
  weight: 3,
  rest: 4,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.3, 0.9), air: 3600, send: 0.3 });
    const level = rand(0.026, 0.042);
    const notes: Sung[] = [];
    let at = 0;
    for (let i = int(1, 3); i > 0; i--) {
      const f = rand(1350, 1950);
      const dur = rand(0.045, 0.08);
      notes.push([at, dur, f, f * rand(1.12, 1.3), level * rand(0.6, 1)]);
      at += dur + rand(0.05, 0.22);
    }
    return sing(v, 'triangle', notes);
  },
};

/** A kickabout on the next court: one to three touches of a ball, far off. */
const farTouches: Card = {
  name: 'farTouches',
  weight: 2,
  rest: 7,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.6, 1), air: 1300, send: 0.5 });
    const level = rand(0.05, 0.075);
    const hits: Hit[] = [];
    let at = 0;
    for (let i = int(1, 3); i > 0; i--) {
      hits.push([at, level * rand(0.6, 1), rand(0.9, 1.12)]);
      at += rand(0.35, 0.8);
    }
    return strike(v, rand(400, 480), BALL, hits, 0.003);
  },
};

/** A ball against the steel railing of the next court: a soft ring, and sometimes a smaller one. */
const railing: Card = {
  name: 'railing',
  weight: 1.5,
  rest: 14,
  play(k, t) {
    const { v } = place(k, t, { pan: aside(0.5, 1), air: 1800, send: 0.5 });
    const level = rand(0.04, 0.06);
    const hits: Hit[] = [[0, level, 1]];
    if (coin(0.4)) hits.push([rand(0.3, 0.6), level * 0.45, 1]);
    return strike(v, rand(560, 720), RAIL, hits);
  },
};

/* ------------------------------------------------------------------ */
/* Menu                                                                */
/* ------------------------------------------------------------------ */

/** D major pentatonic from D4 to A5, Hz. Any of these sound well together, in any order. */
const WARM = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.26, 739.99, 880];
/** Pad chords as places in WARM. Open and unresolved, so no order of them makes a tune. */
const CHORDS = [[0, 3, 6], [1, 3, 5], [2, 4, 6], [0, 4, 5], [1, 4, 7], [2, 3, 6]] as const;

/** One breath of a soft pad: three notes that swell for some seconds and sink back into silence. */
function padCard(chords: readonly (readonly number[])[]): Card {
  return {
    name: 'pad',
    weight: 1,
    rest: 0,
    play(k, t) {
      const { v } = place(k, t, { pan: 0, air: 1150, send: 0.3 });
      const rise = rand(1.8, 2.8);
      const hold = rand(0.6, 1.8);
      const fall = rand(2.6, 3.8);
      const level = rand(0.013, 0.017);
      for (const n of pick(chords)) {
        const g = vGain(v);
        const stop = swell(g.gain, t + rand(0, 0.5), rise, hold, fall, level);
        // Two oscillators a hair apart: the slow beat between them is the warmth.
        for (const spread of [0.9993, 1.0007]) {
          const o = vOsc(v, 'triangle', WARM[n] * spread, t, stop);
          o.connect(g);
        }
        g.connect(v.out);
      }
      return rise + hold + fall;
    },
  };
}

/** One to three plucked notes, like a thumb piano in the next room. */
function pluckCard(notes: readonly number[], count: number): Card {
  return {
    name: 'pluck',
    weight: 1,
    rest: 0,
    play(k, t) {
      const { v } = place(k, t, { pan: aside(0.15, 0.65), air: 3200, send: 0.45 });
      const level = rand(0.026, 0.042);
      const hits: Hit[] = [];
      let at = 0;
      let i = int(0, notes.length - 1);
      const base = WARM[notes[i]];
      for (let n = 0; n < count; n++) {
        hits.push([at, level * rand(0.65, 1), WARM[notes[i]] / base]);
        at += rand(0.28, 0.75);
        i = (i + int(1, notes.length - 1)) % notes.length;
      }
      return strike(v, base, PLUCK, hits, 0.005);
    },
  };
}

/* ------------------------------------------------------------------ */
/* The beds                                                            */
/* ------------------------------------------------------------------ */

export const BEDS: Record<AmbienceId, BedPlan> = {
  /** A quiet neighbourhood by day: birds in one lane, people and things in the other. */
  town: {
    echo: { left: 0.17, right: 0.236, feedback: 0.22, tone: 1900 },
    lanes: [
      { first: [0.6, 1.5], gap: [1.6, 5], cards: [sunbird, bulbul, robin, merbok, koel] },
      { first: [2.2, 4], gap: [2.5, 7], cards: [bicycle, stir, clink, wok, bamboo, farBounce, motorbike] },
    ],
  },

  /** A handful of supporters round a street court, and another game going on next door. */
  match: {
    echo: { left: 0.121, right: 0.187, feedback: 0.24, tone: 1700 },
    lanes: [
      { first: [0.8, 1.8], gap: [1.3, 4], cards: [clapping, kompang, tin, calling, smallCheer] },
      { first: [2, 4], gap: [2, 5.5], cards: [squeak, farTouches, railing] },
    ],
  },

  /** Calm and warm, for the title and the character creator: a pad that breathes, a few plucks. */
  menu: {
    echo: { left: 0.37, right: 0.53, feedback: 0.36, tone: 1500 },
    lanes: [
      { first: [0.1, 0.3], gap: [0.3, 2], cards: [padCard(CHORDS.slice(0, 3)), padCard(CHORDS.slice(3))] },
      {
        first: [1.8, 3],
        gap: [1.2, 4],
        cards: [pluckCard([3, 5, 6, 8], 1), pluckCard([4, 5, 7, 8], 2), pluckCard([2, 3, 4, 6, 8], 3)],
      },
    ],
  },
};

/** Turn a lane into a function that plays the next card when it is due. */
function runLane(k: Kit, lane: Lane, spacing: number): (now: number) => void {
  const { cards } = lane;
  const ready = cards.map(() => 0);
  let last = -1;
  let next = k.ac.currentTime + rand(lane.first[0], lane.first[1]);
  return (now) => {
    if (now < next) return;
    let total = 0;
    for (let i = 0; i < cards.length; i++) if (i !== last && now >= ready[i]) total += cards[i].weight;
    let draw = Math.random() * total;
    let chosen = -1;
    for (let i = 0; i < cards.length && draw >= 0; i++) {
      if (i === last || now < ready[i]) continue;
      chosen = i;
      draw -= cards[i].weight;
    }
    const gap = rand(lane.gap[0], lane.gap[1]) * spacing;
    if (chosen < 0 || k.bed.live.length >= MAX_LIVE) {
      next = now + gap;
      return;
    }
    // Set before playing, so that a card that throws is not tried again on every tick.
    next = now + gap;
    last = chosen;
    const before = k.bed.live.length;
    let lasts = 0;
    try {
      lasts = cards[chosen].play(k, now + 0.05);
    } catch {
      // Half a sound has no source that would end and free it, so free it here.
      while (k.bed.live.length > before) drop(k.bed, k.bed.live[k.bed.live.length - 1]);
    }
    next = now + lasts + gap;
    ready[chosen] = now + lasts + cards[chosen].rest * spacing;
  };
}

/** Two delays that answer each other from the left and the right, darker with every bounce. */
function buildEcho(ac: AudioContext, bed: Bed, plan: Echo, dest: AudioNode): GainNode {
  const input = ac.createGain();
  bed.nodes.push(input);
  const side = (time: number, pan: number): { delay: DelayNode; cross: GainNode } => {
    const delay = ac.createDelay(1);
    delay.delayTime.value = time;
    const dark = ac.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = plan.tone;
    dark.Q.value = 0;
    coarse(dark.frequency);
    const cross = ac.createGain();
    cross.gain.value = plan.feedback;
    bed.nodes.push(delay, dark, cross);
    input.connect(delay);
    delay.connect(dark);
    dark.connect(cross);
    if (typeof ac.createStereoPanner === 'function') {
      const p = ac.createStereoPanner();
      p.pan.value = pan;
      bed.nodes.push(p);
      dark.connect(p);
      p.connect(dest);
    } else {
      dark.connect(dest);
    }
    return { delay, cross };
  };
  const left = side(plan.left, -0.75);
  const right = side(plan.right, 0.75);
  left.cross.connect(right.delay);
  right.cross.connect(left.delay);
  return input;
}

/** Build a bed, connected to `dest` and silent. The caller fades `bed.out` in. */
export function createBed(id: AmbienceId, ac: AudioContext, noise: AudioBuffer, dest: AudioNode): Bed {
  const out = ac.createGain();
  out.gain.value = 0;
  const bed: Bed = { id, out, nodes: [out], live: [], tick: null };
  try {
    const mix = ac.createGain();
    mix.gain.value = LEVEL[id];
    bed.nodes.push(mix);
    mix.connect(out);
    const plan = BEDS[id];
    const kit: Kit = { ac, noise, bed, mix, echo: buildEcho(ac, bed, plan.echo, mix) };
    const lanes = plan.lanes.map((lane) => runLane(kit, lane, SPACING[id]));
    bed.tick = (now) => {
      for (let i = 0; i < lanes.length; i++) lanes[i](now);
    };
    out.connect(dest);
  } catch (err) {
    killBed(bed);
    throw err;
  }
  return bed;
}

/** Cut the sounds in the air and keep the bed. The next ones come when they are due. */
export function hushBed(bed: Bed): void {
  while (bed.live.length > 0) drop(bed, bed.live[bed.live.length - 1]);
}

/** Stop and disconnect everything the bed owns. Safe to call twice. */
export function killBed(bed: Bed): void {
  bed.tick = null;
  hushBed(bed);
  for (const n of bed.nodes) {
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
  bed.nodes.length = 0;
}
