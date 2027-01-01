/**
 * Throwaway self-test for src/audio. Run:  npx tsx scripts/audio/check.ts
 *
 * There is no Web Audio in Node, so this file carries a small software model of the parts
 * the audio module uses (gain, oscillator, biquad, looping buffer source, wave shaper,
 * parameter automation). It is strict where the real API is strict (negative times, an
 * exponential ramp to zero, stop before start) and it renders real samples, so each recipe
 * can be measured: peak, loudness, length and where its energy sits.
 *
 * The compressor is modelled as a wire. Levels printed here are before its make-up gain.
 */
import type { AmbienceId, GameContext, SfxId } from '../../src/core/contracts';
import { createAudio } from '../../src/audio';
import { SFX } from '../../src/audio/sfx';

/* ------------------------------------------------------------------ */
/* Fake wall clock and page                                            */
/* ------------------------------------------------------------------ */

class Clock {
  ms = 0;
  private seq = 1;
  private timers = new Map<number, { at: number; fn: () => void; every: number }>();
  setTimeout = (fn: () => void, ms = 0): number => {
    const id = this.seq++;
    this.timers.set(id, { at: this.ms + ms, fn, every: 0 });
    return id;
  };
  setInterval = (fn: () => void, ms: number): number => {
    const id = this.seq++;
    this.timers.set(id, { at: this.ms + ms, fn, every: ms });
    return id;
  };
  clear = (id: number): void => {
    this.timers.delete(id);
  };
  get pending(): number {
    return this.timers.size;
  }
  get intervals(): number {
    let n = 0;
    for (const t of this.timers.values()) if (t.every > 0) n++;
    return n;
  }
  advanceTo(ms: number): void {
    for (;;) {
      let pickId = -1;
      let pickAt = Infinity;
      for (const [id, t] of this.timers) {
        if (t.at <= ms && t.at < pickAt) {
          pickAt = t.at;
          pickId = id;
        }
      }
      if (pickId < 0) break;
      const t = this.timers.get(pickId)!;
      this.ms = Math.max(this.ms, t.at);
      if (t.every > 0) t.at += t.every;
      else this.timers.delete(pickId);
      t.fn();
    }
    this.ms = ms;
  }
}

const clock = new Clock();
const listeners = new Map<string, Array<(e?: unknown) => void>>();
function addListener(type: string, fn: (e?: unknown) => void): void {
  const list = listeners.get(type) ?? [];
  list.push(fn);
  listeners.set(type, list);
}
function fire(type: string): void {
  for (const fn of listeners.get(type) ?? []) fn({ type });
}

/* ------------------------------------------------------------------ */
/* Software Web Audio                                                  */
/* ------------------------------------------------------------------ */

let SR = 48000;

function checkTime(t: number, what: string): void {
  if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError(`${what}: time is not finite (${t})`);
  if (t < 0) throw new RangeError(`${what}: negative time (${t})`);
}
function checkValue(v: number, what: string): void {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${what}: value is not finite (${v})`);
}

type Ev = { k: 'set' | 'lin' | 'exp' | 'tgt'; v: number; t: number; tc: number };

class MParam {
  ins: MNode[] = [];
  events: Ev[] = [];
  private base: number;
  constructor(
    base: number,
    readonly name: string,
  ) {
    this.base = base;
  }
  get value(): number {
    return this.base;
  }
  set value(v: number) {
    checkValue(v, `${this.name}.value`);
    this.base = v;
  }
  private add(k: Ev['k'], v: number, t: number, tc: number): this {
    checkValue(v, `${this.name} ${k}`);
    checkTime(t, `${this.name} ${k}`);
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, { k, v, t, tc });
    return this;
  }
  setValueAtTime(v: number, t: number): this {
    return this.add('set', v, t, 0);
  }
  linearRampToValueAtTime(v: number, t: number): this {
    return this.add('lin', v, t, 0);
  }
  exponentialRampToValueAtTime(v: number, t: number): this {
    if (v === 0) throw new RangeError(`${this.name}: exponential ramp to 0`);
    return this.add('exp', v, t, 0);
  }
  setTargetAtTime(v: number, t: number, tc: number): this {
    checkValue(tc, `${this.name} timeConstant`);
    if (tc < 0) throw new RangeError(`${this.name}: negative time constant`);
    return this.add('tgt', v, t, tc);
  }
  cancelScheduledValues(t: number): this {
    checkTime(t, `${this.name} cancel`);
    this.events = this.events.filter((e) => e.t < t);
    return this;
  }
  auto(t: number): number {
    let v = this.base;
    let vt = 0;
    let tgt: { v: number; t: number; tc: number; from: number } | null = null;
    for (const e of this.events) {
      if (e.k === 'lin' || e.k === 'exp') {
        if (t >= e.t) {
          v = e.v;
          vt = e.t;
          tgt = null;
          continue;
        }
        if (t <= vt || e.t <= vt) return v;
        const f = (t - vt) / (e.t - vt);
        if (e.k === 'lin') return v + (e.v - v) * f;
        return v !== 0 && v * e.v > 0 ? v * Math.pow(e.v / v, f) : v;
      }
      if (e.t > t) break;
      if (e.k === 'set') {
        v = e.v;
        vt = e.t;
        tgt = null;
      } else {
        const from: number = tgt ? tgt.v + (tgt.from - tgt.v) * Math.exp(-(e.t - tgt.t) / tgt.tc) : v;
        tgt = { v: e.v, t: e.t, tc: e.tc, from };
        v = from;
        vt = e.t;
      }
    }
    if (tgt) return tgt.tc <= 0 ? tgt.v : tgt.v + (tgt.from - tgt.v) * Math.exp(-(t - tgt.t) / tgt.tc);
    return v;
  }
  at(n: number): number {
    let s = this.auto(n / SR);
    for (const i of this.ins) s += i.sample(n);
    return s;
  }
}

class MNode {
  ins: MNode[] = [];
  outs: Array<MNode | MParam> = [];
  private n = -1;
  private y = 0;
  constructor(readonly ctx: MCtx) {
    ctx.made++;
  }
  connect(dest: MNode | MParam): MNode | MParam {
    if (!(dest instanceof MNode) && !(dest instanceof MParam)) throw new TypeError('connect: not a node or param');
    dest.ins.push(this);
    this.outs.push(dest);
    this.ctx.connections++;
    return dest;
  }
  disconnect(): void {
    for (const d of this.outs) {
      const i = d.ins.indexOf(this);
      if (i >= 0) d.ins.splice(i, 1);
    }
    this.ctx.connections -= this.outs.length;
    this.outs = [];
  }
  sample(n: number): number {
    if (this.n !== n) {
      this.n = n;
      this.y = this.calc(n);
    }
    return this.y;
  }
  protected sum(n: number): number {
    let s = 0;
    for (const i of this.ins) s += i.sample(n);
    return s;
  }
  protected calc(n: number): number {
    return this.sum(n);
  }
}

class MGain extends MNode {
  gain = new MParam(1, 'gain');
  protected calc(n: number): number {
    return this.sum(n) * this.gain.at(n);
  }
}

class MSource extends MNode {
  onended: (() => void) | null = null;
  started = false;
  startAt = Infinity;
  stopAt = Infinity;
  start(when = 0, _offset = 0): void {
    if (this.started) throw new Error('InvalidStateError: start called twice');
    checkTime(when, 'start');
    this.started = true;
    this.startAt = Math.max(when, this.ctx.currentTime);
    this.ctx.sources.add(this);
  }
  stop(when = 0): void {
    if (!this.started) throw new Error('InvalidStateError: stop before start');
    checkTime(when, 'stop');
    this.stopAt = Math.max(when, this.ctx.currentTime);
  }
  protected active(n: number): boolean {
    const t = n / SR;
    return t >= this.startAt && t < this.stopAt;
  }
}

class MOsc extends MSource {
  type: OscillatorType = 'sine';
  frequency = new MParam(440, 'osc.frequency');
  detune = new MParam(0, 'osc.detune');
  private phase = 0;
  protected calc(n: number): number {
    if (!this.active(n)) return 0;
    const f = this.frequency.at(n);
    this.ctx.noteFreq(f, 'osc');
    const p = this.phase;
    this.phase = (p + f / SR) % 1;
    if (this.phase < 0) this.phase += 1;
    switch (this.type) {
      case 'sine':
        return Math.sin(2 * Math.PI * p);
      case 'triangle':
        return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      case 'square':
        return p < 0.5 ? 1 : -1;
      default:
        return 2 * p - 1;
    }
  }
}

class MBuffer {
  readonly data: Float32Array;
  readonly duration: number;
  constructor(
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = new Float32Array(length);
    this.duration = length / sampleRate;
  }
  getChannelData(): Float32Array {
    return this.data;
  }
}

class MBufferSource extends MSource {
  buffer: MBuffer | null = null;
  loop = false;
  playbackRate = new MParam(1, 'playbackRate');
  private pos = 0;
  start(when = 0, offset = 0): void {
    checkTime(offset, 'start offset');
    super.start(when, offset);
    this.pos = offset * SR;
  }
  protected calc(n: number): number {
    if (!this.active(n) || !this.buffer) return 0;
    const len = this.buffer.length;
    if (!this.loop && this.pos >= len) return 0;
    const y = this.buffer.data[Math.floor(this.pos) % len];
    this.pos += this.playbackRate.at(n);
    return y;
  }
}

class MBiquad extends MNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new MParam(350, 'biquad.frequency');
  Q = new MParam(1, 'biquad.Q');
  gain = new MParam(0, 'biquad.gain');
  private cf = -1;
  private cq = -1;
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private coef(f: number, q: number): void {
    this.cf = f;
    this.cq = q;
    const w = (2 * Math.PI * f) / SR;
    const cos = Math.cos(w);
    const sin = Math.sin(w);
    let b0: number;
    let b1: number;
    let b2: number;
    let alpha: number;
    if (this.type === 'bandpass') {
      alpha = sin / (2 * Math.max(q, 1e-4));
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    } else {
      // Web Audio low-pass and high-pass take Q in decibels.
      alpha = sin / (2 * Math.pow(10, q / 20));
      if (this.type === 'lowpass') {
        b0 = (1 - cos) / 2;
        b1 = 1 - cos;
        b2 = b0;
      } else if (this.type === 'highpass') {
        b0 = (1 + cos) / 2;
        b1 = -(1 + cos);
        b2 = b0;
      } else {
        throw new Error(`model has no ${this.type} filter`);
      }
    }
    const a0 = 1 + alpha;
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  protected calc(n: number): number {
    const x = this.sum(n);
    const fRaw = this.frequency.at(n);
    this.ctx.noteFreq(fRaw, 'filter');
    const f = Math.min(SR / 2 - 10, Math.max(10, fRaw));
    const q = this.Q.at(n);
    if (f !== this.cf || q !== this.cq) this.coef(f, q);
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class MCompressor extends MNode {
  threshold = new MParam(-24, 'threshold');
  knee = new MParam(30, 'knee');
  ratio = new MParam(12, 'ratio');
  attack = new MParam(0.003, 'attack');
  release = new MParam(0.25, 'release');
}

class MShaper extends MNode {
  curve: Float32Array | null = null;
  protected calc(n: number): number {
    const x = this.sum(n);
    const c = this.curve;
    if (!c) return x;
    const pos = ((Math.min(1, Math.max(-1, x)) + 1) / 2) * (c.length - 1);
    const i = Math.min(c.length - 2, Math.floor(pos));
    return c[i] + (c[i + 1] - c[i]) * (pos - i);
  }
}

class MCtx {
  static all: MCtx[] = [];
  static failNext = false;
  sampleRate = SR;
  currentTime = 0;
  frame = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  made = 0;
  connections = 0;
  sources = new Set<MSource>();
  gains: MGain[] = [];
  resumeCalls = 0;
  suspendCalls = 0;
  fMin = Infinity;
  fMax = 0;
  destination: MNode;
  constructor() {
    if (MCtx.failNext) throw new Error('NotSupportedError: no audio device');
    this.destination = new MNode(this);
    MCtx.all.push(this);
  }
  noteFreq(f: number, what: string): void {
    if (!Number.isFinite(f)) throw new Error(`${what}: frequency is not finite`);
    if (f < 35) return; // LFOs
    if (f < this.fMin) this.fMin = f;
    if (f > this.fMax) this.fMax = f;
  }
  createGain(): MGain {
    const g = new MGain(this);
    this.gains.push(g);
    return g;
  }
  createOscillator(): MOsc {
    return new MOsc(this);
  }
  createBiquadFilter(): MBiquad {
    return new MBiquad(this);
  }
  createBufferSource(): MBufferSource {
    return new MBufferSource(this);
  }
  createBuffer(_channels: number, length: number, sampleRate: number): MBuffer {
    return new MBuffer(length, sampleRate);
  }
  createDynamicsCompressor(): MCompressor {
    return new MCompressor(this);
  }
  createWaveShaper(): MShaper {
    return new MShaper(this);
  }
  resume(): Promise<void> {
    this.resumeCalls++;
    return Promise.resolve().then(() => {
      if (this.state !== 'closed') this.state = 'running';
    });
  }
  suspend(): Promise<void> {
    this.suspendCalls++;
    return Promise.resolve().then(() => {
      if (this.state !== 'closed') this.state = 'suspended';
    });
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  fireEnded(): void {
    for (const s of [...this.sources]) {
      if (this.currentTime >= s.stopAt) {
        this.sources.delete(s);
        s.onended?.();
      }
    }
  }
}

/** Run the audio clock (and the wall clock with it) and return what arrives at `tap`. */
function render(ctx: MCtx, tap: MNode, seconds: number): Float32Array {
  if (ctx.state !== 'running') throw new Error('render: context is not running');
  const total = Math.round(seconds * SR);
  const out = new Float32Array(total);
  const ms0 = clock.ms;
  for (let i = 0; i < total; i++) {
    const n = ctx.frame + i;
    if ((i & 127) === 0) {
      ctx.currentTime = n / SR;
      ctx.fireEnded();
      clock.advanceTo(ms0 + (i / SR) * 1000);
    }
    out[i] = tap.sample(n);
  }
  ctx.frame += total;
  ctx.currentTime = ctx.frame / SR;
  ctx.fireEnded();
  clock.advanceTo(ms0 + seconds * 1000);
  return out;
}

/* ------------------------------------------------------------------ */
/* Measuring                                                           */
/* ------------------------------------------------------------------ */

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

interface Stats {
  peak: number;
  loud: number;
  rms: number;
  length: number;
  f05: number;
  f50: number;
  f95: number;
  below150: number;
  above5k: number;
  finite: boolean;
}

function measure(x: Float32Array): Stats {
  let peak = 0;
  let finite = true;
  let sq = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (!Number.isFinite(a)) finite = false;
    if (a > peak) peak = a;
    sq += x[i] * x[i];
  }
  // Loudest 30 ms.
  const win = Math.round(0.03 * SR);
  let acc = 0;
  let loud = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (i >= win) acc -= x[i - win] * x[i - win];
    if (i >= win - 1 && acc / win > loud) loud = acc / win;
  }
  // Audible length: first to last sample within 30 dB of the peak.
  let first = 0;
  let last = 0;
  const floor = peak * 0.0316;
  for (let i = 0; i < x.length; i++) {
    if (Math.abs(x[i]) > floor) {
      first = i;
      break;
    }
  }
  for (let i = x.length - 1; i >= 0; i--) {
    if (Math.abs(x[i]) > floor) {
      last = i;
      break;
    }
  }
  let size = 1;
  while (size < x.length) size <<= 1;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < x.length; i++) re[i] = x[i];
  fft(re, im);
  const half = size / 2;
  let total = 0;
  const power = new Float64Array(half);
  for (let k = 1; k < half; k++) {
    power[k] = re[k] * re[k] + im[k] * im[k];
    total += power[k];
  }
  const hzPerBin = SR / size;
  let run = 0;
  let f05 = 0;
  let f50 = 0;
  let f95 = 0;
  let low = 0;
  let high = 0;
  for (let k = 1; k < half; k++) {
    const f = k * hzPerBin;
    const before = run;
    run += power[k];
    if (f < 150) low += power[k];
    if (f > 5000) high += power[k];
    if (before < total * 0.05 && run >= total * 0.05) f05 = f;
    if (before < total * 0.5 && run >= total * 0.5) f50 = f;
    if (before < total * 0.95 && run >= total * 0.95) f95 = f;
  }
  return {
    peak,
    loud: Math.sqrt(loud),
    rms: Math.sqrt(sq / Math.max(1, x.length)),
    length: (last - first) / SR,
    f05,
    f50,
    f95,
    below150: total > 0 ? low / total : 0,
    above5k: total > 0 ? high / total : 0,
    finite,
  };
}

/* ------------------------------------------------------------------ */
/* Test bench                                                          */
/* ------------------------------------------------------------------ */

let failures = 0;
function ok(cond: boolean, what: string): void {
  if (cond) return;
  failures++;
  console.log(`  FAIL  ${what}`);
}
const fmt = (v: number, d = 3): string => v.toFixed(d);
const hzs = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const tickMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function installPage(withAudio: boolean): { doc: { hidden: boolean } } {
  listeners.clear();
  const doc = { hidden: false, addEventListener: addListener };
  const win: Record<string, unknown> = {
    addEventListener: addListener,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clear,
    setInterval: clock.setInterval,
    clearInterval: clock.clear,
  };
  if (withAudio) win.AudioContext = MCtx;
  const g = globalThis as unknown as Record<string, unknown>;
  Object.defineProperty(g, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(g, 'document', { value: doc, configurable: true, writable: true });
  Object.defineProperty(g, 'performance', { value: { now: () => clock.ms }, configurable: true, writable: true });
  return { doc };
}

function makeGame(): { ctx: GameContext; emitSettings: () => void; settings: { sfx: boolean } } {
  const handlers: Array<() => void> = [];
  const settings = { sfx: true, quality: 'high', controlMode: 'player' };
  const ctx = {
    state: { settings },
    events: {
      on(type: string, fn: () => void) {
        if (type === 'settings:changed') handlers.push(fn);
        return () => {};
      },
      emit() {},
    },
  } as unknown as GameContext;
  return { ctx, emitSettings: () => handlers.forEach((h) => h()), settings };
}

const SFX_IDS = Object.keys(SFX) as SfxId[];
const BEDS: AmbienceId[] = ['town', 'match', 'menu'];

async function main(): Promise<void> {
  /* ---- 1. No Web Audio at all ---- */
  console.log('1. Web Audio missing');
  installPage(false);
  {
    const game = makeGame();
    const audio = createAudio(game.ctx);
    audio.unlock();
    audio.play('kick');
    audio.setAmbience('town');
    audio.setAmbience(null);
    game.emitSettings();
    ok(MCtx.all.length === 0, 'no context is created');
  }

  /* ---- 2. The constructor throws ---- */
  console.log('2. Web Audio fails to start');
  installPage(true);
  {
    const game = makeGame();
    const audio = createAudio(game.ctx);
    MCtx.failNext = true;
    const warn = console.warn;
    let warned = 0;
    console.warn = () => {
      warned++;
    };
    audio.unlock();
    audio.unlock();
    audio.play('goal');
    audio.setAmbience('match');
    console.warn = warn;
    MCtx.failNext = false;
    audio.unlock();
    ok(MCtx.all.length === 0, 'stays dead after a failed start');
    ok(warned === 1, `warns once (got ${warned})`);
  }

  /* ---- 3. Lifecycle ---- */
  console.log('3. Lifecycle');
  const page = installPage(true);
  const game = makeGame();
  const audio = createAudio(game.ctx);
  audio.play('kick');
  audio.setAmbience('menu');
  ok(MCtx.all.length === 0, 'play and setAmbience before unlock create nothing');
  ok(clock.intervals === 0, 'no timer runs before unlock');

  audio.unlock();
  ok(MCtx.all.length === 1, 'unlock creates the context');
  const ac = MCtx.all[0];
  const [master, sfxBus, ambBus] = ac.gains;
  ok(ac.resumeCalls === 1, 'unlock resumes the suspended context');
  audio.play('ui_tap'); // the tap that unlocked: accepted while the context starts
  const madeAfterTap = ac.made;
  audio.play('ui_tap');
  ok(ac.made === madeAfterTap, 'a second tap sound in the same instant is rate-limited');
  await tickMicrotasks();
  ok(ac.state === 'running', 'context is running');
  for (let i = 0; i < 50; i++) audio.unlock();
  ok(ac.resumeCalls === 1 && MCtx.all.length === 1, 'repeated unlock does nothing more');
  for (const type of ['touchend', 'pointerup', 'click']) fire(type);
  ok(ac.resumeCalls === 1, 'gesture listeners are quiet once running');
  {
    const x = render(ac, sfxBus, 0.3);
    ok(measure(x).peak > 0.05, 'the first tap is heard once the context starts');
  }

  /* ---- 4. Every effect ---- */
  console.log('4. Effects (measured at the effects bus, before master gain and limiter)');
  console.log(
    '   id            peak   loud30  length   5%     50%    95%   <150Hz  >5kHz  nodes',
  );
  const baseline = ac.connections;
  const rows: string[] = [];
  for (const id of SFX_IDS) {
    render(ac, sfxBus, 1.2);
    ok(ac.connections === baseline, `${id}: graph is back to baseline before play`);
    const made0 = ac.made;
    audio.play(id);
    const nodes = ac.made - made0;
    ok(nodes > 1, `${id}: builds a voice`);
    const x = render(ac, sfxBus, 2.6);
    const s = measure(x);
    ok(s.finite, `${id}: output is finite`);
    ok(s.peak > 0.02 && s.peak < 1, `${id}: peak ${fmt(s.peak)} is sensible`);
    ok(s.below150 < 0.1, `${id}: ${fmt(s.below150 * 100, 1)} % of energy under 150 Hz`);
    ok(s.above5k < 0.05, `${id}: ${fmt(s.above5k * 100, 1)} % of energy over 5 kHz`);
    ok(ac.connections === baseline, `${id}: every node is released (${ac.connections - baseline} left)`);
    const row =
      `   ${id.padEnd(12)} ${fmt(s.peak)}  ${fmt(s.loud)}   ${fmt(s.length, 2)} s  ` +
      `${hzs(s.f05).padStart(5)}  ${hzs(s.f50).padStart(5)}  ${hzs(s.f95).padStart(5)}  ` +
      `${fmt(s.below150 * 100, 1).padStart(5)}%  ${fmt(s.above5k * 100, 1).padStart(4)}%  ${String(nodes).padStart(4)}`;
    rows.push(row);
    console.log(row);
  }
  ok(rows.length === 22, `22 effects (got ${rows.length})`);

  /* ---- 5. Options ---- */
  console.log('5. volume and pitch');
  {
    render(ac, sfxBus, 1.2);
    audio.play('collect');
    const a = measure(render(ac, sfxBus, 1.2));
    audio.play('collect', { volume: 0.5 });
    const b = measure(render(ac, sfxBus, 1.2));
    ok(Math.abs(b.peak / a.peak - 0.5) < 0.05, `volume 0.5 halves the level (${fmt(b.peak / a.peak)})`);
    audio.play('collect', { pitch: 2 });
    const c = measure(render(ac, sfxBus, 1.2));
    ok(Math.abs(c.f50 / a.f50 - 2) < 0.15, `pitch 2 doubles the frequency (${fmt(c.f50 / a.f50)})`);
    const made0 = ac.made;
    audio.play('collect', { volume: 0 });
    ok(ac.made === made0, 'volume 0 builds nothing');
    render(ac, sfxBus, 0.2);
    ac.fMin = Infinity;
    ac.fMax = 0;
    for (const id of SFX_IDS) {
      for (const opts of [
        { pitch: 0.5 },
        { pitch: 2 },
        { pitch: 99, volume: 99 },
        { pitch: -3, volume: -1 },
        { pitch: Number.NaN, volume: Number.NaN },
        { pitch: Number.POSITIVE_INFINITY },
      ]) {
        audio.play(id, opts);
        const s = measure(render(ac, sfxBus, 1.3));
        ok(s.finite && s.peak < 1.6, `${id} with ${JSON.stringify(opts)}: peak ${fmt(s.peak)}`);
      }
    }
    render(ac, sfxBus, 2);
    ok(ac.connections === baseline, 'graph is back to baseline after the option sweep');
    console.log(`   frequency range used across pitch 0.5 to 2: ${hzs(ac.fMin)} to ${hzs(ac.fMax)} Hz`);
    ok(ac.fMin >= 40 && ac.fMax <= 9000, 'frequencies stay inside 40 Hz to 9 kHz');
  }

  /* ---- 6. Rate limits and the voice cap ---- */
  console.log('6. Rate limits and voice cap');
  {
    render(ac, sfxBus, 1.2);
    for (const id of ['step', 'dialogue', 'bounce', 'xp'] as SfxId[]) {
      // 2 seconds of a caller firing every 5 ms.
      let built = 0;
      const peaks = new Set<string>();
      for (let i = 0; i < 400; i++) {
        const made0 = ac.made;
        audio.play(id);
        if (ac.made > made0) {
          built++;
          const x = render(ac, sfxBus, 0.005);
          peaks.add(measure(x).rms.toExponential(6));
        } else {
          render(ac, sfxBus, 0.005);
        }
      }
      const perSecond = built / 2;
      console.log(`   ${id.padEnd(9)} 200 calls/s -> ${perSecond} sounds/s, ${peaks.size} distinct onsets`);
      ok(perSecond <= 1 / SFX[id].gap + 1, `${id}: limited to the gap`);
      ok(peaks.size > built * 0.8, `${id}: each play differs`);
      render(ac, sfxBus, 1.2);
    }
    // Everything at once.
    const feeding = (): number => ac.gains.filter((g) => g.outs.includes(sfxBus)).length;
    for (const id of SFX_IDS) audio.play(id);
    // Replaced voices take 50 ms to fade and unplug.
    const head = render(ac, master, 0.07);
    ok(feeding() <= 12, `at most 12 voices feed the bus (saw ${feeding()})`);
    console.log(`   all 22 at once -> ${feeding()} voices kept`);
    const pre = measure(Float32Array.from([...head, ...render(ac, master, 0.5)]));
    console.log(`   pile-up before the limiter: peak ${fmt(pre.peak)}`);
    // Same pile-up again, heard after the soft clipper.
    render(ac, sfxBus, 3);
    for (const id of SFX_IDS) audio.play(id, { volume: 1.5 });
    const post = measure(render(ac, ac.destination, 0.5));
    console.log(`   pile-up at volume 1.5 at the speakers (no compressor in this model): peak ${fmt(post.peak)}`);
    ok(post.peak < 0.99, 'output never reaches full scale');
    render(ac, sfxBus, 3);
    ok(ac.connections === baseline, 'graph is back to baseline after the pile-up');
    ok(feeding() === 0, 'no voice is left on the bus');
  }

  /* ---- 7. Ambience ---- */
  console.log('7. Ambience (measured at the ambience bus)');
  {
    ok(ambBus.ins.length === 1, 'the bed asked for before unlock is playing');
    ok(clock.intervals === 0, 'menu has no one-off sounds, so no ticker');
    for (const id of BEDS) {
      const made0 = ac.made;
      audio.setAmbience(id);
      audio.setAmbience(id);
      if (id !== 'menu') ok(ac.made > made0, `${id}: builds a bed`);
      const fade = render(ac, ambBus, 3);
      ok(ambBus.ins.length === 1, `${id}: the old bed is gone after the crossfade (${ambBus.ins.length} on the bus)`);
      ok(measure(fade).finite, `${id}: crossfade is finite`);
      const held = ac.connections;
      const madeBed = ac.made;
      const x = render(ac, ambBus, 60);
      const s = measure(x);
      // Level second by second.
      let lo = Infinity;
      let hi = 0;
      for (let sec = 0; sec + 1 <= 60; sec++) {
        let q = 0;
        for (let i = sec * SR; i < (sec + 1) * SR; i++) q += x[i] * x[i];
        const r = Math.sqrt(q / SR);
        lo = Math.min(lo, r);
        hi = Math.max(hi, r);
      }
      console.log(
        `   ${id.padEnd(6)} rms ${fmt(s.rms)} (per second ${fmt(lo)} to ${fmt(hi)})  peak ${fmt(s.peak)}  ` +
          `5% ${hzs(s.f05)}  50% ${hzs(s.f50)}  95% ${hzs(s.f95)}  <150Hz ${fmt(s.below150 * 100, 1)}%  ` +
          `>5kHz ${fmt(s.above5k * 100, 1)}%  one-off nodes in 60 s: ${ac.made - madeBed}`,
      );
      ok(s.finite, `${id}: finite`);
      ok(s.rms > 0.008 && s.rms < 0.08, `${id}: sits low in the mix (rms ${fmt(s.rms)})`);
      ok(s.peak < 0.4, `${id}: peak ${fmt(s.peak)}`);
      ok(lo > 0.003, `${id}: never drops to silence`);
      render(ac, ambBus, 3);
      ok(ac.connections <= held + 12, `${id}: one-off sounds are released (${ac.connections - held} over)`);
      ok(clock.intervals === (id === 'menu' ? 0 : 1), `${id}: ticker count is ${clock.intervals}`);
    }
    // Quick changes must not leave beds behind.
    for (let i = 0; i < 12; i++) {
      audio.setAmbience(BEDS[i % 3]);
      render(ac, ambBus, 0.1);
    }
    audio.setAmbience(null);
    render(ac, ambBus, 4);
    ok(ambBus.ins.length === 0, `setAmbience(null) leaves the bus empty (${ambBus.ins.length})`);
    ok(ac.connections === baseline - countBedBaseline, 'graph holds only the master chain');
    ok(clock.intervals === 0, 'ticker stops with no bed');
  }

  /* ---- 8. Settings ---- */
  console.log('8. Settings');
  {
    audio.setAmbience('town');
    render(ac, ambBus, 2);
    ok(ambBus.ins.length === 1, 'town is playing');
    game.settings.sfx = false;
    game.emitSettings();
    const x = render(ac, ac.destination, 0.2);
    let tail = 0;
    for (let i = Math.round(0.12 * SR); i < x.length; i++) tail = Math.max(tail, Math.abs(x[i]));
    ok(tail < 0.001, `silent within 120 ms of switching off (${tail.toExponential(1)})`);
    const made0 = ac.made;
    audio.play('goal');
    ok(ac.made === made0, 'play is ignored while sound is off');
    ok(clock.intervals === 0, 'ticker stops while sound is off');
    clock.advanceTo(clock.ms + 500);
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'the context rests while sound is off');
    audio.unlock();
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'a tap does not wake a muted game');
    clock.advanceTo(clock.ms + 3000);
    ok(ambBus.ins.length === 0, 'the bed is torn down while sound is off');

    game.settings.sfx = true;
    game.emitSettings();
    await tickMicrotasks();
    ok(ac.state === 'running', 'switching on wakes the context');
    ok(ambBus.ins.length === 1, 'the bed comes back at once');
    const y = measure(render(ac, ac.destination, 2));
    ok(y.rms > 0.005, `the bed is heard again (rms ${fmt(y.rms)})`);
    audio.play('goal');
    ok(measure(render(ac, ac.destination, 1)).peak > 0.1, 'effects are heard again');

    // The setting changed with no event: play() catches up on its own.
    game.settings.sfx = false;
    const made1 = ac.made;
    audio.play('kick');
    ok(ac.made === made1, 'play notices sfx = false without an event');
    game.settings.sfx = true;
    audio.unlock();
    await tickMicrotasks();
    render(ac, sfxBus, 1);
    audio.play('kick');
    ok(measure(render(ac, sfxBus, 0.5)).peak > 0.1, 'and notices sfx = true again');
  }

  /* ---- 9. Page hidden ---- */
  console.log('9. Page visibility');
  {
    audio.play('crowd_cheer');
    render(ac, sfxBus, 0.2);
    page.doc.hidden = true;
    fire('visibilitychange');
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'hidden page suspends the context');
    ok(clock.intervals === 0, 'ticker stops while hidden');
    const made0 = ac.made;
    audio.play('goal');
    audio.unlock();
    await tickMicrotasks();
    ok(ac.made === made0 && ac.state === 'suspended', 'nothing plays or wakes while hidden');
    clock.advanceTo(clock.ms + 60000);
    page.doc.hidden = false;
    fire('visibilitychange');
    await tickMicrotasks();
    ok(ac.state === 'running', 'returning resumes the context');
    const x = measure(render(ac, sfxBus, 0.5));
    ok(x.peak < 0.02, `the cheer cut off when the page hid does not come back (${fmt(x.peak)})`);
    ok(clock.intervals === 1, 'ticker restarts');
    ok(ambBus.ins.length === 1, 'the bed is still there');
  }

  /* ---- 10. Long session ---- */
  console.log('10. Long session');
  {
    render(ac, sfxBus, 3);
    const held = ac.connections;
    for (let i = 0; i < 3000; i++) {
      audio.play(SFX_IDS[i % SFX_IDS.length], { pitch: 0.8 + (i % 7) * 0.07 });
      if (i % 40 === 0) audio.setAmbience(BEDS[(i / 40) % 3]);
      render(ac, sfxBus, 0.02);
    }
    audio.setAmbience('town');
    render(ac, sfxBus, 5);
    ok(ac.connections <= held + 12, `no growth after 3000 plays and 75 bed changes (${ac.connections - held} over)`);
    ok(ac.sources.size < 40, `sources still scheduled: ${ac.sources.size}`);
    ok(clock.pending < 6, `timers pending: ${clock.pending}`);
  }

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

/** Connections the menu bed held when `baseline` was taken (it was playing during section 4). */
let countBedBaseline = 0;
{
  // Filled in lazily: section 7 needs it, and it is measured on a scratch context below.
  installPage(true);
  const game = makeGame();
  const audio = createAudio(game.ctx);
  audio.unlock();
  const ac = MCtx.all.pop()!;
  const bare = ac.connections;
  audio.setAmbience('menu');
  countBedBaseline = ac.connections - bare;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
