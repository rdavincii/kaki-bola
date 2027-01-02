/**
 * The door to the character builder, a WebAssembly module written in Blood (src/art/body).
 * It builds every body part, outfit, hair style and accessory from numbers when the game asks.
 */
import { BODY_SHADE, BODY_WASM } from './bodyModule';

/** One piece at one level of detail. */
export interface Piece {
  vertices: number;
  /** STEPS to the metre. */
  position: Int16Array;
  normal: Int8Array;
  /** Direction the outline is pushed in. */
  hull: Int8Array;
  /** Colour slot, an index into `names.slots`. */
  slot: Uint8Array;
  /** Shade in corners, 255 in the open. */
  shade: Uint8Array;
  /** Strength of the outline, 200 is full. */
  edge: Uint8Array;
  bones: Uint8Array;
  weights: Uint8Array;
  index: Uint16Array;
}

export interface BodyNames {
  slots: string[];
  /** Pieces in the order of their numbers, and whether the right side is a mirrored copy. */
  pieces: { name: string; mirror: boolean }[];
  bones: string[];
  /** Ankle, knee, hip, hips, spine, shoulder, elbow, neck, eyes, then shoulder x and hip x, in metres. */
  joints: number[];
}

/** Whole numbers per metre in `Piece.position`. The same as STEPS in mesh.blood. */
export const STEPS = 16000;

interface Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?(): void;
  blood_alloc(size: number, align: number): number;
  body_names(at: number, size: number): number;
  body_part(id: number, level: number, at: number, size: number): number;
}

interface Body {
  names: BodyNames;
  /** Writes a piece into the scratch memory and returns a copy of it. */
  part(id: number, level: number): ArrayBuffer;
}

/** Scratch memory for one answer. The largest piece takes a fifth of it. */
const ROOM = 1 << 17;

let body: Body | null = null;
const pieces = new Map<string, Piece>();

function decode(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The only place that reads BODY_WASM: the bundler would paste a second copy into a second one. */
function moduleBytes(): Uint8Array<ArrayBuffer> {
  return decode(BODY_WASM);
}

function start(instance: WebAssembly.Instance): Body {
  const e = instance.exports as unknown as Exports;
  e.__wasm_call_ctors?.();
  const at = e.blood_alloc(ROOM, 16) >>> 0;
  if (at === 0) throw new Error('[art] no memory for the character builder');
  const take = (size: number): ArrayBuffer => {
    if (size > ROOM) throw new Error(`[art] the character builder wrote ${size} bytes`);
    // The memory may have moved while the piece was built, so it is looked up again.
    return e.memory.buffer.slice(at, at + size) as ArrayBuffer;
  };
  const lines = new TextDecoder().decode(take(e.body_names(at, ROOM))).split('\n').map((l) => l.trim().split(' '));
  return {
    names: {
      slots: lines[0],
      pieces: lines[1].map((p) => ({ name: p.replace('*', ''), mirror: p.endsWith('*') })),
      bones: lines[2],
      joints: lines[3].map((n) => Number(n) / 10000),
    },
    part: (id, level) => take(e.body_part(id, level, at, ROOM)),
  };
}

/** Compiles the builder in the background. Call it once before the first character is made. */
export async function loadBody(): Promise<void> {
  if (body) return;
  const { instance } = await WebAssembly.instantiate(moduleBytes());
  body ??= start(instance);
}

/** The builder. Without loadBody() it compiles on the spot, which some phones refuse. */
function ready(): Body {
  body ??= start(new WebAssembly.Instance(new WebAssembly.Module(moduleBytes())));
  return body;
}

export function bodyNames(): BodyNames {
  return ready().names;
}

/** Corner shade, and where each piece starts in it. */
let shade: Uint8Array | null = null;
const shadeAt: number[] = [];

/** The stored shade begins with the number of vertices of every piece (u16), then one byte for each. */
function shadeOf(id: number, level: number, vertices: number): Uint8Array {
  if (!shade) {
    const bytes = decode(BODY_SHADE);
    const count = bodyNames().pieces.length * 2;
    const sizes = new Uint16Array(bytes.buffer, 0, count);
    let at = count * 2;
    for (const n of sizes) {
      shadeAt.push(at);
      at += n;
    }
    shadeAt.push(at);
    shade = bytes;
  }
  const k = id * 2 + level;
  const own = shade.subarray(shadeAt[k], shadeAt[k + 1]);
  if (own.length !== vertices) throw new Error('[art] the corner shade does not fit the model: run scripts/art/body/build.mjs');
  return own;
}

/** A piece by name. Level 0 is the detailed one, level 1 the light one. */
export function piece(name: string, level: number): Piece {
  const key = `${name}|${level}`;
  const known = pieces.get(key);
  if (known) return known;
  const id = bodyNames().pieces.findIndex((p) => p.name === name);
  if (id < 0) throw new Error(`[art] the model has no part called ${name}`);
  const buffer = ready().part(id, level);
  const [n, count] = new Uint32Array(buffer, 0, 2);
  let at = 8;
  const next = (bytes: number): number => (at += bytes) - bytes;
  const p: Piece = {
    vertices: n,
    position: new Int16Array(buffer, next(n * 6), n * 3),
    normal: new Int8Array(buffer, next(n * 3), n * 3),
    hull: new Int8Array(buffer, next(n * 3), n * 3),
    slot: new Uint8Array(buffer, next(n), n),
    edge: new Uint8Array(buffer, next(n), n),
    bones: new Uint8Array(buffer, next(n * 4), n * 4),
    weights: new Uint8Array(buffer, next(n * 4), n * 4),
    index: new Uint16Array(buffer, next(0) + (at & 1), count),
    shade: shadeOf(id, level, n),
  };
  pieces.set(key, p);
  return p;
}
