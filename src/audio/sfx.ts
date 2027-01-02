/**
 * Audio department: one recipe per SfxId.
 *
 * Written for phone speakers: the energy sits between about 200 Hz and 3 kHz, nothing
 * relies on bass a phone cannot play, and tails are short. `SFX` is a Record over SfxId,
 * so the compiler refuses to build when a sound is missing.
 *
 * Reading a recipe:
 *   tone(v, wave, f0, f1, at, dur, peak, attack)            struck tone, 40 dB down at `dur`
 *   note(v, wave, f0, f1, at, attack, hold, release, peak)  held tone
 *   hiss(v, band, f0, f1, q, at, dur, level, attack)        struck noise burst
 *   wash(v, band, f0, f1, q, at, attack, hold, release, level)  held noise
 * Times are seconds, frequencies are Hz before the caller's pitch.
 */
import type { SfxId } from '../core/contracts';
import { cheer, claps, ooh } from './people';
import {
  hiss,
  hz,
  noiseGain,
  note,
  rand,
  swell,
  tone,
  vFilter,
  vGain,
  vLfo,
  vNoise,
  vOsc,
  wash,
  type Voice,
} from './synth';

export interface SfxDef {
  /** Minimum seconds between two plays of this sound. A burst cannot stack into noise. */
  readonly gap: number;
  /** When every voice is busy: 1 is dropped first, 3 is only replaced by another 3. */
  readonly prio: 1 | 2 | 3;
  /** Random pitch spread (and a little level spread) per play, as a fraction. 0 = identical. */
  readonly vary: number;
  build(v: Voice): void;
}

/* Note frequencies, Hz. */
const G3 = 196.0;
const C4 = 261.63;
const G4 = 392.0;
const C5 = 523.25;
const D5 = 587.33;
const E5 = 659.25;
const FS5 = 739.99;
const G5 = 783.99;
const A5 = 880.0;
const B5 = 987.77;
const C6 = 1046.5;
const E6 = 1318.5;
const GS6 = 1661.2;
const G6 = 1568.0;
const B6 = 1975.5;
const C7 = 2093.0;
const E7 = 2637.0;

const GOAL_NOTES = [C5, E5, G5, C6];
const FANFARE_RUN = [G4, C5, E5, G5];
const FANFARE_CHORD = [C5, E5, G5, C6];
const SUCCESS_NOTES = [D5, FS5, A5];
const BANK_NOTES = [G5, C6, E6, G6, C7];
const SPARKLE_NOTES = [E6, GS6, B6, E7];
/** When one person claps during a cheer, seconds. Filled in anew for each person. */
const CHEER_CLAPS = [0, 0, 0, 0, 0];

/**
 * One blast of a referee's pea whistle: two close tones near 2.4 kHz that beat against
 * each other, a 31 Hz warble in pitch and level from the pea, and a little breath.
 */
function blast(v: Voice, at: number, dur: number, peak: number, sag: boolean): void {
  const t = v.t + at;
  const release = 0.05;
  const amp = vGain(v);
  const stop = swell(amp.gain, t, 0.012, Math.max(0, dur - 0.012 - release), release, peak);

  const low = vOsc(v, 'sine', 2340, t, stop);
  const high = vOsc(v, 'sine', 2515, t, stop);
  if (sag) {
    // A long blast droops at the end as the referee runs out of breath.
    low.frequency.setValueAtTime(hz(v, 2340), t + dur - 0.22);
    low.frequency.linearRampToValueAtTime(hz(v, 2340) * 0.94, t + dur);
    high.frequency.setValueAtTime(hz(v, 2515), t + dur - 0.22);
    high.frequency.linearRampToValueAtTime(hz(v, 2515) * 0.94, t + dur);
  }

  const pea = vLfo(v, 31, t, stop);
  const bend = vGain(v, 80 * v.pitch);
  pea.connect(bend);
  bend.connect(low.frequency);
  bend.connect(high.frequency);

  const body = vGain(v, 0.7);
  const flutter = vGain(v, 0.3);
  pea.connect(flutter);
  flutter.connect(body.gain);
  const highMix = vGain(v, 0.55);
  low.connect(body);
  high.connect(highMix);
  highMix.connect(body);
  body.connect(amp);

  const breath = vNoise(v, t, stop);
  const breathBand = vFilter(v, 'bandpass', 2400, 3);
  const breathGain = vGain(v, noiseGain(0.12, 'bandpass', hz(v, 2400), 3, v.ac.sampleRate));
  breath.connect(breathBand);
  breathBand.connect(breathGain);
  breathGain.connect(amp);

  amp.connect(v.out);
}

export const SFX: Record<SfxId, SfxDef> = {
  /* ---------------- ball and body ---------------- */

  /** Leather thump: a falling triangle body, a short knock, a slap of mid noise. */
  kick: {
    gap: 0.04,
    prio: 2,
    vary: 0.03,
    build(v) {
      tone(v, 'triangle', 290, 140, 0, 0.13, 0.36, 0.002);
      tone(v, 'sine', 520, 260, 0, 0.06, 0.24, 0.001);
      hiss(v, 'bandpass', 1300, 750, 0.9, 0, 0.05, 0.11, 0.001);
    },
  },

  /** The same idea, lighter, higher and shorter: a side-foot tap. */
  pass: {
    gap: 0.04,
    prio: 2,
    vary: 0.03,
    build(v) {
      tone(v, 'triangle', 380, 230, 0, 0.07, 0.26, 0.002);
      tone(v, 'sine', 640, 400, 0, 0.03, 0.1, 0.001);
      hiss(v, 'bandpass', 1600, 1000, 1.0, 0, 0.03, 0.06, 0.001);
    },
  },

  /** Hollow "tok" of a ball on concrete. */
  bounce: {
    gap: 0.06,
    prio: 1,
    vary: 0.08,
    build(v) {
      tone(v, 'sine', 420, 210, 0, 0.09, 0.28, 0.002);
      tone(v, 'triangle', 240, 150, 0, 0.06, 0.15, 0.002);
      hiss(v, 'lowpass', 1400, 1400, 0, 0, 0.02, 0.045, 0.001);
    },
  },

  /**
   * A ball kept in the air: a small round "pup" from the top of the foot. It comes twice a
   * second for as long as somebody keeps the ball up, so it is soft, without any slap of noise.
   */
  juggle: {
    gap: 0.12,
    prio: 1,
    vary: 0.07,
    build(v) {
      tone(v, 'sine', 370, 255, 0, 0.085, 0.11, 0.005);
      tone(v, 'sine', 690, 500, 0, 0.035, 0.025, 0.004);
    },
  },

  /** Metal goal frame: a strike, then ringing partials that are not in tune with each other. */
  post: {
    gap: 0.06,
    prio: 2,
    vary: 0.02,
    build(v) {
      hiss(v, 'bandpass', 2400, 2400, 2.5, 0, 0.02, 0.06, 0.001);
      tone(v, 'triangle', 415, 415, 0, 0.2, 0.07, 0.002);
      tone(v, 'sine', 830, 830, 0, 0.42, 0.15, 0.002);
      tone(v, 'sine', 841, 841, 0, 0.42, 0.08, 0.002);
      tone(v, 'sine', 1353, 1353, 0, 0.34, 0.11, 0.002);
      tone(v, 'sine', 2117, 2117, 0, 0.24, 0.07, 0.002);
      tone(v, 'sine', 2905, 2905, 0, 0.14, 0.035, 0.002);
    },
  },

  /** A boot scraping the court, some grit, and the bump of two bodies. */
  tackle: {
    gap: 0.06,
    prio: 2,
    vary: 0.05,
    build(v) {
      hiss(v, 'bandpass', 1100, 380, 0.8, 0, 0.17, 0.1, 0.012);
      hiss(v, 'bandpass', 2300, 1500, 1.5, 0.01, 0.07, 0.03, 0.008);
      tone(v, 'triangle', 240, 150, 0.015, 0.08, 0.28, 0.003);
    },
  },

  /** Swish: a band of noise sweeping upward, with a faint rising shine. */
  skill: {
    gap: 0.08,
    prio: 2,
    vary: 0.04,
    build(v) {
      wash(v, 'bandpass', 650, 2500, 2.2, 0, 0.07, 0.02, 0.13, 0.1);
      note(v, 'sine', 620, 1240, 0.02, 0.05, 0.02, 0.1, 0.045);
    },
  },

  /** Soft footfall: a small thud, and just enough grit to say shoe. Heard all the time, so no hiss. */
  step: {
    gap: 0.09,
    prio: 1,
    vary: 0.12,
    build(v) {
      tone(v, 'sine', 430, 250, 0, 0.05, 0.1, 0.003);
      tone(v, 'triangle', 250, 175, 0, 0.04, 0.06, 0.003);
      hiss(v, 'bandpass', 560, 420, 1.6, 0, 0.03, 0.026, 0.003);
    },
  },

  /* ---------------- match moments ---------------- */

  /** One firm blast. */
  whistle: {
    gap: 0.25,
    prio: 3,
    vary: 0,
    build(v) {
      blast(v, 0, 0.34, 0.14, false);
    },
  },

  /** Full time: two short blasts and a long one that sags. */
  whistle_end: {
    gap: 1.0,
    prio: 3,
    vary: 0,
    build(v) {
      blast(v, 0, 0.2, 0.14, false);
      blast(v, 0.3, 0.2, 0.14, false);
      blast(v, 0.6, 0.85, 0.15, true);
    },
  },

  /** Joyful sting: a quick rising C major run that lands on a bright chord. */
  goal: {
    gap: 0.3,
    prio: 3,
    vary: 0,
    build(v) {
      for (let i = 0; i < GOAL_NOTES.length; i++) {
        const f = GOAL_NOTES[i];
        const last = i === GOAL_NOTES.length - 1;
        tone(v, 'triangle', f, f, i * 0.075, last ? 0.5 : 0.2, 0.2, 0.005);
        tone(v, 'sine', f * 2, f * 2, i * 0.075, last ? 0.35 : 0.12, 0.045, 0.005);
      }
      tone(v, 'triangle', G5, G5, 0.225, 0.45, 0.09, 0.005);
      tone(v, 'triangle', E6, E6, 0.225, 0.45, 0.09, 0.005);
    },
  },

  /** Deflated: a soft brassy note, then a second one that slides down and gives up. */
  concede: {
    gap: 0.3,
    prio: 3,
    vary: 0,
    build(v) {
      const soft = vFilter(v, 'lowpass', 1100, 0);
      soft.connect(v.out);
      note(v, 'sawtooth', 311.1, 293.7, 0, 0.02, 0.14, 0.08, 0.16, soft);
      note(v, 'sawtooth', 261.6, 185, 0.26, 0.02, 0.2, 0.3, 0.17, soft);
    },
  },

  /**
   * A small crowd going up: eight separate voices, "yeah" and "woo", that join, waver and
   * fall away one by one, with a few of them clapping. Every pitch is drawn anew each time.
   */
  crowd_cheer: {
    gap: 0.5,
    prio: 3,
    vary: 0,
    build(v) {
      cheer(v, 8, 0, 1.75, 0.115);
      for (let person = 0; person < 2; person++) {
        const beat = rand(0.17, 0.23);
        const start = rand(0.3, 0.45);
        for (let i = 0; i < CHEER_CLAPS.length; i++) CHEER_CLAPS[i] = start + i * beat + rand(-0.015, 0.015);
        claps(v, CHEER_CLAPS, 0.26);
      }
    },
  },

  /** Somebody was beaten one-on-one: the five people round the court go "ooh!". No noise in it. */
  beat: {
    gap: 0.6,
    prio: 2,
    vary: 0,
    build(v) {
      ooh(v, 5, 0, 0.66, 0.074);
    },
  },

  /* ---------------- rewards ---------------- */

  /** Bright two-note pickup: B5 then E6. */
  collect: {
    gap: 0.05,
    prio: 2,
    vary: 0,
    build(v) {
      tone(v, 'triangle', B5, B5, 0, 0.09, 0.2, 0.003);
      tone(v, 'triangle', E6, E6, 0.07, 0.3, 0.21, 0.003);
      tone(v, 'sine', E7, E7, 0.07, 0.2, 0.045, 0.003);
    },
  },

  /**
   * Panna Rules, the bank is paid out: five quick notes climbing C major like coins into a tin.
   * It goes off with the goal sting, so it keeps to the same chord, an octave higher.
   */
  bank: {
    gap: 0.3,
    prio: 2,
    vary: 0,
    build(v) {
      for (let i = 0; i < BANK_NOTES.length; i++) {
        const f = BANK_NOTES[i];
        const last = i === BANK_NOTES.length - 1;
        tone(v, 'triangle', f, f, i * 0.06, last ? 0.34 : 0.12, 0.17 - i * 0.008, 0.003);
      }
      tone(v, 'sine', C6, C6, 0.24, 0.3, 0.05, 0.004);
    },
  },

  /** A tiny tick for an XP counter. */
  xp: {
    gap: 0.05,
    prio: 1,
    vary: 0.05,
    build(v) {
      tone(v, 'sine', 1245, 1245, 0, 0.04, 0.13, 0.002);
      tone(v, 'triangle', 1868, 1868, 0, 0.025, 0.04, 0.002);
    },
  },

  /** Fanfare: four rising brassy notes, then a held C major chord with a bell on top. */
  levelup: {
    gap: 0.5,
    prio: 3,
    vary: 0,
    build(v) {
      const brass = vFilter(v, 'lowpass', 2400, 0);
      brass.connect(v.out);
      for (let i = 0; i < FANFARE_RUN.length; i++) {
        const f = FANFARE_RUN[i];
        note(v, 'square', f, f, i * 0.09, 0.008, 0.045, 0.05, 0.07, brass);
        tone(v, 'triangle', f * 2, f * 2, i * 0.09, 0.1, 0.06, 0.004);
      }
      for (let i = 0; i < FANFARE_CHORD.length; i++) {
        const f = FANFARE_CHORD[i];
        note(v, 'square', f, f, 0.38, 0.01, 0.28, 0.45, 0.05, brass);
      }
      tone(v, 'triangle', C6, C6, 0.38, 0.7, 0.12, 0.005);
      tone(v, 'sine', C6 * 2, C6 * 2, 0.38, 0.5, 0.035, 0.005);
    },
  },

  /** Three rising notes, D major, landing softly. Shorter and plainer than the goal sting. */
  success: {
    gap: 0.1,
    prio: 2,
    vary: 0,
    build(v) {
      for (let i = 0; i < SUCCESS_NOTES.length; i++) {
        const f = SUCCESS_NOTES[i];
        const last = i === SUCCESS_NOTES.length - 1;
        tone(v, 'triangle', f, f, i * 0.08, last ? 0.36 : 0.14, 0.18, 0.004);
      }
      tone(v, 'sine', A5 * 2, A5 * 2, 0.16, 0.25, 0.04, 0.004);
    },
  },

  /** "Buh-buhh": two low notes stepping down, each drooping a little. */
  fail: {
    gap: 0.1,
    prio: 2,
    vary: 0,
    build(v) {
      const soft = vFilter(v, 'lowpass', 1300, 0);
      soft.connect(v.out);
      note(v, 'sawtooth', C4, C4 * 0.97, 0, 0.01, 0.07, 0.06, 0.11, soft);
      note(v, 'sawtooth', G3, G3 * 0.94, 0.15, 0.01, 0.12, 0.12, 0.11, soft);
      tone(v, 'triangle', C4 * 2, C4 * 1.94, 0, 0.13, 0.12, 0.005);
      tone(v, 'triangle', G3 * 2, G3 * 1.88, 0.15, 0.24, 0.12, 0.005);
    },
  },

  /** Sparkle: four quick high bell notes, E major, with a faint twinkle after. */
  perfect: {
    gap: 0.08,
    prio: 2,
    vary: 0,
    build(v) {
      for (let i = 0; i < SPARKLE_NOTES.length; i++) {
        const f = SPARKLE_NOTES[i];
        tone(v, 'sine', f, f, i * 0.05, 0.22, 0.13 - i * 0.013, 0.003);
      }
      tone(v, 'sine', B6, B6, 0.25, 0.15, 0.04, 0.003);
      tone(v, 'sine', E7, E7, 0.3, 0.18, 0.04, 0.003);
    },
  },

  /* ---------------- interface ---------------- */

  /** Crisp tick. */
  ui_tap: {
    gap: 0.03,
    prio: 1,
    vary: 0,
    build(v) {
      tone(v, 'triangle', 1050, 820, 0, 0.035, 0.16, 0.001);
      hiss(v, 'bandpass', 3000, 3000, 1.5, 0, 0.008, 0.02, 0.0005);
    },
  },

  /** Two notes going up a fifth. */
  ui_confirm: {
    gap: 0.03,
    prio: 2,
    vary: 0,
    build(v) {
      tone(v, 'triangle', E5, E5, 0, 0.07, 0.16, 0.003);
      tone(v, 'triangle', B5, B5, 0.06, 0.13, 0.18, 0.003);
      tone(v, 'sine', B5 * 2, B5 * 2, 0.06, 0.08, 0.03, 0.003);
    },
  },

  /** Two notes going down a fifth, a touch softer. */
  ui_back: {
    gap: 0.03,
    prio: 2,
    vary: 0,
    build(v) {
      tone(v, 'triangle', D5, D5, 0, 0.07, 0.15, 0.003);
      tone(v, 'triangle', G4, G4, 0.06, 0.12, 0.15, 0.003);
    },
  },

  /** Soft blip for dialogue text. The pitch wanders so a line of text sounds like chatter. */
  dialogue: {
    gap: 0.055,
    prio: 1,
    vary: 0.09,
    build(v) {
      tone(v, 'sine', 540, 500, 0, 0.04, 0.095, 0.006);
      tone(v, 'triangle', 1080, 1000, 0, 0.025, 0.022, 0.004);
    },
  },
};
