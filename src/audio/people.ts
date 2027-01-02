/**
 * Audio department: human voices, for the supporters in the match bed and the crowd cheer.
 *
 * A voice is a buzzing source (a sawtooth, like vocal folds) heard through two narrow bands,
 * the formants, that slide from one vowel to the next like a mouth does. There is no noise
 * in it, so a group of these reads as people and not as static.
 */
import { hz, rand, vFilter, vGain, vNoise, vOsc, type Voice } from './synth';

/** First and second formant, Hz, at the start and the end of the sound. */
type Mouth = readonly [f1a: number, f2a: number, f1b: number, f2b: number];

const OI: Mouth = [560, 950, 380, 2050];
const HEY: Mouth = [640, 1650, 430, 2250];
const AH: Mouth = [620, 1050, 820, 1300];
const YEAH: Mouth = [420, 2150, 780, 1500];
const WOO: Mouth = [430, 900, 520, 1050];
/** Lips rounding: it opens a little like "oh" and closes to "oo". */
const OOH: Mouth = [470, 900, 370, 760];

const SHOUTS: readonly Mouth[] = [OI, HEY, AH];
const CHEERS: readonly Mouth[] = [YEAH, WOO];

/** Makes up for what the formant bands take away. */
const MOUTH_GAIN = 2.8;

/** The mouth: whatever is connected to the returned node comes out as that vowel. */
function mouth(v: Voice, m: Mouth, t: number, slide: number, dest: AudioNode): GainNode {
  const input = vGain(v, MOUTH_GAIN);
  for (let i = 0; i < 2; i++) {
    const f = vFilter(v, 'bandpass', m[i], i === 0 ? 4 : 6);
    f.frequency.setValueAtTime(hz(v, m[i]), t);
    f.frequency.linearRampToValueAtTime(hz(v, m[i + 2]), t + slide);
    input.connect(f);
    if (i === 0) {
      f.connect(dest);
    } else {
      const upper = vGain(v, 1.7);
      f.connect(upper);
      upper.connect(dest);
    }
  }
  return input;
}

/** One short call, "oi" or "hey" or "ah". Which mouth is up to the caller, so it can vary it. */
export function shout(v: Voice, which: number, at: number, dur: number, f: number, level: number): void {
  const t = v.t + at;
  const into = mouth(v, SHOUTS[which % SHOUTS.length], t + dur * 0.2, dur * 0.5, v.out);
  const g = vGain(v);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + 0.035);
  g.gain.linearRampToValueAtTime(level * 0.75, t + dur * 0.55);
  g.gain.linearRampToValueAtTime(0, t + dur);
  const o = vOsc(v, 'sawtooth', f, t, t + dur + 0.02);
  o.frequency.setValueAtTime(hz(v, f * 0.88), t);
  o.frequency.linearRampToValueAtTime(hz(v, f * 1.14), t + dur * 0.3);
  o.frequency.linearRampToValueAtTime(hz(v, f * 0.92), t + dur);
  o.connect(g);
  g.connect(into);
}

/**
 * A few people going up together: half of them "yeah", half of them "woo". Each joins at
 * its own moment, swoops up to its own pitch, wavers there and falls away in its own time.
 */
export function cheer(v: Voice, people: number, at: number, dur: number, level: number, dest: AudioNode = v.out): void {
  const t = v.t + at;
  const mouths = [mouth(v, CHEERS[0], t, 0.35, dest), mouth(v, CHEERS[1], t, 0.5, dest)];
  // Spread the pitches over the whole range, so the group never lands on one note.
  const each = level / Math.sqrt(people);
  for (let i = 0; i < people; i++) {
    const f = 215 * Math.pow(2.1, (i + rand(0.15, 0.85)) / people);
    const start = t + (i === 0 ? 0 : rand(0.02, 0.2 + dur * 0.12));
    const len = dur * rand(0.62, 0.9);
    const end = start + len;
    const g = vGain(v);
    const o = vOsc(v, 'sawtooth', f, start, end + 0.02);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(each, start + rand(0.06, 0.12));
    o.frequency.setValueAtTime(hz(v, f * 0.78), start);
    o.frequency.linearRampToValueAtTime(hz(v, f * 1.12), start + rand(0.14, 0.22));
    for (let s = start + 0.3; s < end - len * 0.45; s += rand(0.08, 0.14)) {
      o.frequency.linearRampToValueAtTime(hz(v, f * rand(1.0, 1.1)), s);
      g.gain.linearRampToValueAtTime(each * rand(0.7, 1), s);
    }
    g.gain.linearRampToValueAtTime(each * 0.25, end - len * 0.15);
    g.gain.linearRampToValueAtTime(0, end);
    o.frequency.linearRampToValueAtTime(hz(v, f * 0.82), end);
    o.connect(g);
    g.connect(mouths[i % 2]);
  }
}

/**
 * "Ooh!": the few people at the side of the court, impressed. All of them make the same
 * sound and mean the same thing, so unlike a cheer they move as one: up together, a moment
 * at the top, and down again. Only the pitch of each voice and a few hundredths of a second
 * tell them apart. The pitches lie about a tone and a half apart: closer together, two voices
 * growl against each other.
 */
export function ooh(v: Voice, people: number, at: number, dur: number, level: number, dest: AudioNode = v.out): void {
  const t = v.t + at;
  const into = mouth(v, OOH, t, dur * 0.6, dest);
  const each = level / Math.sqrt(people);
  const key = rand(0.95, 1.05);
  for (let i = 0; i < people; i++) {
    // From a grown man at the back to a kid at the fence.
    const f = 158 * key * Math.pow(2.25, (i + rand(-0.12, 0.12)) / Math.max(1, people - 1));
    const start = t + (i === 0 ? 0 : rand(0.01, 0.06));
    const end = t + dur - rand(0, 0.05);
    const len = end - start;
    const top = start + len * rand(0.36, 0.44);
    const g = vGain(v);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(each * 0.75, start + 0.07);
    g.gain.linearRampToValueAtTime(each, top);
    g.gain.linearRampToValueAtTime(each * 0.6, start + len * 0.68);
    g.gain.linearRampToValueAtTime(each * 0.15, start + len * 0.9);
    g.gain.linearRampToValueAtTime(0, end);
    const o = vOsc(v, 'sawtooth', f, start, end + 0.02);
    o.frequency.setValueAtTime(hz(v, f * 0.84), start);
    o.frequency.linearRampToValueAtTime(hz(v, f * 1.16), top);
    o.frequency.linearRampToValueAtTime(hz(v, f * 1.1), start + len * 0.55);
    o.frequency.linearRampToValueAtTime(hz(v, f * 0.8), end);
    o.connect(g);
    g.connect(into);
  }
}

/** Hand claps at the given moments: a very short, woody crack each, never a wash. */
export function claps(v: Voice, hits: readonly number[], level: number, dest: AudioNode = v.out): void {
  const body = rand(1050, 1450);
  const f = vFilter(v, 'bandpass', body, 2.4);
  const g = vGain(v);
  const last = hits[hits.length - 1];
  g.gain.setValueAtTime(0, v.t);
  for (const at of hits) {
    const t = v.t + at;
    const peak = level * rand(0.7, 1);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(peak * 0.03, t + 0.032);
    g.gain.linearRampToValueAtTime(0, t + 0.036);
  }
  const s = vNoise(v, v.t, v.t + last + 0.05);
  s.connect(f);
  f.connect(g);
  g.connect(dest);
}
