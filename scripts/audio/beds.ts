/**
 * Throwaway measurement of the background beds, old design against new, and of every effect.
 *   npx tsx scripts/audio/beds.ts [seconds]     default 30 per bed and design
 *   npx tsx scripts/audio/beds.ts cards         every card of every bed on its own
 *   npx tsx scripts/audio/beds.ts effects       spectral flatness of every effect
 *   npx tsx scripts/audio/beds.ts wav <folder>  writes WAV files to listen to
 *
 * Beds are measured after AMBIENCE_GAIN, so the numbers compare with the effects bus.
 * Levels are taken in frames of 1024 samples (21 ms). Flatness: about 0.5 is noise, near 0
 * is tone (see noisiness).
 */
import { writeFileSync } from 'node:fs';
import type { AmbienceId, SfxId } from '../../src/core/contracts';
import * as neu from '../../src/audio/ambience';
import * as old from './ambience-old';
import { createAudio } from '../../src/audio';
import { SFX } from '../../src/audio/sfx';
import { makeNoiseBuffer } from '../../src/audio/synth';
import { MCtx, SR, fft, installPage, makeGame, render, tickMicrotasks } from './webaudio';

const AMBIENCE_GAIN = 0.65;
const FRAME = 1024;
const WINDOW = 4096;
/** Near silence: -60 dB. */
const QUIET = 0.001;
const IDS: AmbienceId[] = ['town', 'match', 'menu'];

function quantile(sorted: readonly number[], q: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
}

/**
 * How much the sound in one window is noise rather than tone: about 0.5 for any noise, near
 * 0 for tones. Plain flatness calls dull noise "tonal" only because its spectrum slopes, so
 * it is taken inside half-octave bands from 200 Hz to 9 kHz, each weighted by its energy.
 */
function noisiness(x: Float32Array, from: number): number {
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  for (let i = 0; i < WINDOW; i++) {
    re[i] = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
  }
  fft(re, im);
  let energy = 0;
  let weighted = 0;
  for (let lo = 200; lo < 9000; lo *= Math.SQRT2) {
    let logs = 0;
    let sum = 0;
    let n = 0;
    for (let k = Math.ceil((lo * WINDOW) / SR); k < (lo * Math.SQRT2 * WINDOW) / SR; k++) {
      const p = re[k] * re[k] + im[k] * im[k] + 1e-15;
      logs += Math.log(p);
      sum += p;
      n++;
    }
    energy += sum;
    weighted += sum * (Math.exp(logs / n) / (sum / n));
  }
  return weighted / energy;
}

interface Look {
  peak: number;
  rms: number;
  floor: number;
  loud: number;
  flat: number;
  flat90: number;
  events: number;
  longest: number;
}

function look(x: Float32Array): Look {
  const frames = Math.floor(x.length / FRAME);
  const level: number[] = [];
  const flats: number[] = [];
  let peak = 0;
  let sq = 0;
  let loud = 0;
  let events = 0;
  let quietRun = 99;
  let run = 0;
  let longest = 0;
  for (let f = 0; f < frames; f++) {
    let q = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) {
      q += x[i] * x[i];
      peak = Math.max(peak, Math.abs(x[i]));
    }
    sq += q;
    const r = Math.sqrt(q / FRAME);
    level.push(r);
    if (r > QUIET) {
      loud++;
      run++;
      longest = Math.max(longest, run);
      if (quietRun >= 10) events++;
      quietRun = 0;
      flats.push(noisiness(x, f * FRAME + FRAME / 2 - WINDOW / 2));
    } else {
      quietRun++;
      run = 0;
    }
  }
  const up = (a: number, b: number): number => a - b;
  level.sort(up);
  flats.sort(up);
  return {
    peak,
    rms: Math.sqrt(sq / (frames * FRAME)),
    floor: quantile(level, 0.1),
    loud: loud / frames,
    flat: quantile(flats, 0.5),
    flat90: quantile(flats, 0.9),
    events,
    longest: (longest * FRAME) / SR,
  };
}

const row = (name: string, l: Look): string =>
  `${name.padEnd(20)} above -60 dB ${(l.loud * 100).toFixed(0).padStart(3)} %  floor ${l.floor.toFixed(5)}  ` +
  `rms ${l.rms.toFixed(4)}  peak ${l.peak.toFixed(3)}  flatness ${l.flat.toFixed(3)} (90th pct ${l.flat90.toFixed(3)})  ` +
  `events ${String(l.events).padStart(2)}  longest unbroken ${l.longest.toFixed(1)} s`;

interface AnyBed {
  out: GainNode;
  tick: ((now: number) => void) | null;
}
type Maker = (id: AmbienceId, ac: AudioContext, noise: AudioBuffer, dest: AudioNode) => AnyBed;

/** Play a bed on a bare context, ticking it every 0.3 s as index.ts does. */
function bedAudio(make: Maker, id: AmbienceId, seconds: number): { x: Float32Array; ac: MCtx; most: number } {
  const ac = new MCtx();
  ac.state = 'running';
  const real = ac as unknown as AudioContext;
  const bus = ac.createGain();
  bus.gain.value = AMBIENCE_GAIN;
  const bed = make(id, real, makeNoiseBuffer(real), bus as unknown as AudioNode);
  bed.out.gain.value = 1;
  const x = new Float32Array(Math.round(seconds * SR));
  let at = 0;
  let most = 0;
  while (at < x.length) {
    bed.tick?.(ac.currentTime);
    const live = (bed as Partial<neu.Bed>).live;
    if (live) most = Math.max(most, live.reduce((n, v) => n + v.nodes.length, 0));
    const part = render(ac, bus, Math.min(0.3, (x.length - at) / SR));
    x.set(part, at);
    at += part.length;
  }
  return { x, ac, most };
}

function wav(path: string, x: Float32Array): void {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  writeFileSync(path, b);
}

async function effect(id: SfxId): Promise<Float32Array> {
  installPage(true);
  MCtx.all.length = 0;
  const audio = createAudio(makeGame().ctx);
  audio.unlock();
  await tickMicrotasks();
  const ac = MCtx.all[0];
  render(ac, ac.gains[1], 0.05);
  audio.play(id);
  return render(ac, ac.gains[1], 2.4);
}

async function main(): Promise<void> {
  installPage(true);
  const mode = process.argv[2] ?? '30';
  if (mode === 'effects') {
    for (const id of Object.keys(SFX) as SfxId[]) console.log(row(id, look(await effect(id))));
  } else if (mode === 'cards') {
    for (const id of IDS) {
      const { echo, lanes } = neu.BEDS[id];
      for (const lane of lanes) {
        for (const card of lane.cards) {
          const plan = { echo, lanes: [{ first: [0, 0], gap: [0.8, 0.8], cards: [card, { ...card }] }] } as const;
          const only = neu.BEDS as Record<AmbienceId, unknown>;
          const whole = only[id];
          only[id] = { ...plan, lanes: [{ ...plan.lanes[0], cards: plan.lanes[0].cards.map((c) => ({ ...c, rest: 0 })) }] };
          console.log(row(`${id} ${card.name}`, look(bedAudio(neu.createBed, id, 20).x)));
          only[id] = whole;
        }
      }
    }
  } else if (mode === 'wav') {
    const folder = process.argv[3];
    for (const id of IDS) {
      wav(`${folder}/${id}-old.wav`, bedAudio(old.createBed, id, 30).x);
      wav(`${folder}/${id}-new.wav`, bedAudio(neu.createBed, id, 60).x);
    }
    wav(`${folder}/crowd_cheer.wav`, await effect('crowd_cheer'));
  } else {
    const seconds = Number(mode);
    for (const id of IDS) {
      console.log(row(`${id} old`, look(bedAudio(old.createBed, id, seconds).x)));
      const { x, ac, most } = bedAudio(neu.createBed, id, seconds);
      console.log(row(`${id} new`, look(x)));
      console.log(
        `${''.padEnd(20)} most nodes in one-off sounds ${most}, pan ${ac.panMin.toFixed(2)} to ${ac.panMax.toFixed(2)}, ` +
          `frequencies ${Math.round(ac.fMin)} to ${Math.round(ac.fMax)} Hz`,
      );
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
