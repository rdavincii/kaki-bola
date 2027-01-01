/**
 * Software Web Audio for the audio scripts (check.ts, beds.ts). Not used by the game.
 *
 * There is no Web Audio in Node, so this is a small model of the parts the audio module
 * uses: gain, oscillator, biquad, looping buffer source, delay, stereo panner, wave shaper
 * and parameter automation. It is strict where the real API is strict (negative times, an
 * exponential ramp to zero, stop before start) and it renders real samples. Mono. The
 * compressor is modelled as a wire.
 */
import type { GameContext } from '../../src/core/contracts';

/* ------------------------------------------------------------------ */
/* Fake wall clock and page                                            */
/* ------------------------------------------------------------------ */

export class Clock {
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

export const clock = new Clock();
export const listeners = new Map<string, Array<(e?: unknown) => void>>();
export function addListener(type: string, fn: (e?: unknown) => void): void {
  const list = listeners.get(type) ?? [];
  list.push(fn);
  listeners.set(type, list);
}
export function fire(type: string): void {
  for (const fn of listeners.get(type) ?? []) fn({ type });
}

/* ------------------------------------------------------------------ */
/* Software Web Audio                                                  */
/* ------------------------------------------------------------------ */

export const SR = 48000;

export function checkTime(t: number, what: string): void {
  if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError(`${what}: time is not finite (${t})`);
  if (t < 0) throw new RangeError(`${what}: negative time (${t})`);
}
export function checkValue(v: number, what: string): void {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${what}: value is not finite (${v})`);
}

type Ev = { k: 'set' | 'lin' | 'exp' | 'tgt'; v: number; t: number; tc: number };

export class MParam {
  ins: MNode[] = [];
  events: Ev[] = [];
  private base: number;
  private cursor = 0;
  private v = 0;
  private vt = 0;
  private tgt: { v: number; t: number; tc: number; from: number } | null = null;
  private lastT = -1;
  constructor(
    base: number,
    readonly name: string,
  ) {
    this.base = base;
    this.v = base;
  }
  get value(): number {
    return this.base;
  }
  set value(v: number) {
    checkValue(v, `${this.name}.value`);
    this.base = v;
    this.rewind();
  }
  private add(k: Ev['k'], v: number, t: number, tc: number): this {
    checkValue(v, `${this.name} ${k}`);
    checkTime(t, `${this.name} ${k}`);
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, { k, v, t, tc });
    this.rewind();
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
    this.rewind();
    return this;
  }
  /**
   * The automation value at time `t`. Events already passed are folded into (v, vt, tgt), so
   * a long list of envelope points costs nothing once it is behind the playhead.
   */
  auto(t: number): number {
    if (this.events.length === 0) return this.base;
    if (t < this.lastT) this.rewind();
    this.lastT = t;
    while (this.cursor < this.events.length) {
      const e = this.events[this.cursor];
      if (e.k === 'lin' || e.k === 'exp') {
        if (t < e.t) {
          if (t <= this.vt || e.t <= this.vt) return this.v;
          const f = (t - this.vt) / (e.t - this.vt);
          if (e.k === 'lin') return this.v + (e.v - this.v) * f;
          return this.v !== 0 && this.v * e.v > 0 ? this.v * Math.pow(e.v / this.v, f) : this.v;
        }
        this.v = e.v;
        this.tgt = null;
      } else {
        if (e.t > t) break;
        const g = this.tgt;
        if (e.k === 'set') {
          this.v = e.v;
          this.tgt = null;
        } else {
          const from: number = g ? g.v + (g.from - g.v) * Math.exp(-(e.t - g.t) / g.tc) : this.v;
          this.tgt = { v: e.v, t: e.t, tc: e.tc, from };
          this.v = from;
        }
      }
      this.vt = e.t;
      this.cursor++;
    }
    const g = this.tgt;
    if (g) return g.tc <= 0 ? g.v : g.v + (g.from - g.v) * Math.exp(-(t - g.t) / g.tc);
    return this.v;
  }
  private rewind(): void {
    this.cursor = 0;
    this.v = this.base;
    this.vt = 0;
    this.tgt = null;
    this.lastT = -1;
  }
  at(n: number): number {
    let s = this.auto(n / SR);
    for (let i = 0; i < this.ins.length; i++) s += this.ins[i].sample(n);
    return s;
  }
}

export class MNode {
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
    for (let i = 0; i < this.ins.length; i++) s += this.ins[i].sample(n);
    return s;
  }
  protected calc(n: number): number {
    return this.sum(n);
  }
}

export class MGain extends MNode {
  gain = new MParam(1, 'gain');
  protected calc(n: number): number {
    return this.sum(n) * this.gain.at(n);
  }
}

/** Mono model: the sum of both speakers, level at the centre. It records how wide the pan goes. */
export class MPanner extends MNode {
  pan = new MParam(0, 'pan');
  protected calc(n: number): number {
    const p = this.pan.at(n);
    if (p < -1 || p > 1) throw new Error(`pan out of range (${p})`);
    if (p < this.ctx.panMin) this.ctx.panMin = p;
    if (p > this.ctx.panMax) this.ctx.panMax = p;
    const a = ((p + 1) * Math.PI) / 4;
    return (this.sum(n) * (Math.cos(a) + Math.sin(a))) / Math.SQRT2;
  }
}

/** A delay may close a loop, so it answers from its memory before it asks for its input. */
export class MDelay extends MNode {
  delayTime = new MParam(0, 'delayTime');
  private line: Float32Array;
  private seen = -1;
  private held = 0;
  constructor(ctx: MCtx, max: number) {
    super(ctx);
    this.line = new Float32Array(Math.ceil(max * SR) + 2);
  }
  sample(n: number): number {
    if (this.seen === n) return this.held;
    this.seen = n;
    const len = this.line.length;
    const back = Math.max(128, Math.round(this.delayTime.at(n) * SR));
    this.held = n >= back ? this.line[(n - back) % len] : 0;
    this.line[n % len] = this.sum(n);
    return this.held;
  }
}

export class MSource extends MNode {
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

export class MOsc extends MSource {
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

export class MBuffer {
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

export class MBufferSource extends MSource {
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

export class MBiquad extends MNode {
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

export class MCompressor extends MNode {
  threshold = new MParam(-24, 'threshold');
  knee = new MParam(30, 'knee');
  ratio = new MParam(12, 'ratio');
  attack = new MParam(0.003, 'attack');
  release = new MParam(0.25, 'release');
}

export class MShaper extends MNode {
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

export class MCtx {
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
  panMin = 0;
  panMax = 0;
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
  createStereoPanner(): MPanner {
    return new MPanner(this);
  }
  createDelay(max = 1): MDelay {
    return new MDelay(this, max);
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
export function render(ctx: MCtx, tap: MNode, seconds: number): Float32Array {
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

export function fft(re: Float64Array, im: Float64Array): void {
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

export interface Stats {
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

export function measure(x: Float32Array): Stats {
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

export const tickMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

export function installPage(withAudio: boolean): { doc: { hidden: boolean } } {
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

export function makeGame(): { ctx: GameContext; emitSettings: () => void; settings: { sfx: boolean } } {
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
