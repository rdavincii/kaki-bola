/**
 * Compiles the character (src/art/body, written in Blood) to WebAssembly and writes
 * src/art/bodyModule.ts, which the game loads.
 *
 *   node scripts/art/body/build.mjs
 *
 * Needs Blood 0.0.27 (https://blood-lang.org) and the linker `wasm-ld`, which comes with LLVM.
 * Set BLOOD or BLOOD_WASM_LD when they are not where this script looks.
 *
 * The shade in corners takes a few seconds of ray casting, so it is worked out here, by the same
 * module, and stored as one byte per vertex.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceMark } from './source.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const source = join(root, 'src', 'art', 'body');
const target = join(root, 'src', 'art', 'bodyModule.ts');

const first = (...paths) => paths.find((p) => p && existsSync(p));
const blood = process.env.BLOOD ?? first(join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Blood', 'bin', 'blood.exe')) ?? 'blood';
const linker = process.env.BLOOD_WASM_LD ?? first(join(process.env.ProgramFiles ?? '', 'LLVM', 'bin', 'wasm-ld.exe'));

const folder = mkdtempSync(join(tmpdir(), 'kaki-body-'));
const file = join(folder, 'body.wasm');
const run = spawnSync(blood, ['build', 'body', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--opt', 'z', '--lto', 'full', '-o', file], {
  cwd: source,
  stdio: ['ignore', 'inherit', 'inherit'],
  // Plain WebAssembly without SIMD: it runs on every phone that runs the game.
  env: { ...process.env, BLOOD_CPU: '-mno-simd128', ...(linker ? { BLOOD_WASM_LD: linker } : {}) },
});
if (run.error) throw run.error;
if (run.status !== 0) process.exit(run.status ?? 1);
const wasm = readFileSync(file);
rmSync(folder, { recursive: true });

const e = new WebAssembly.Instance(new WebAssembly.Module(wasm), {}).exports;
e.__wasm_call_ctors?.();
const size = 1 << 17;
const at = e.blood_alloc(size, 16) >>> 0;
const bytes = (n) => {
  if (n > size) throw new Error(`${n} bytes do not fit`);
  return new Uint8Array(e.memory.buffer, at, n);
};
const pieces = new TextDecoder().decode(bytes(e.body_names(at, size))).split('\n')[1].trim().split(' ');

const started = performance.now();
const shade = [];
pieces.forEach((name, id) => {
  for (const level of [0, 1]) shade.push(Buffer.from(bytes(e.body_shade(id, level, at, size))));
});
const counts = Buffer.from(Uint16Array.from(shade, (s) => s.length).buffer);
const all = Buffer.concat([counts, ...shade]);

writeFileSync(target, `/* Written by scripts/art/body/build.mjs from the Blood source in src/art/body. Do not edit by hand. */
/* eslint-disable */
/** Which source this was built from. scripts/art/body.ts compares it with the files. */
export const BODY_SOURCE = '${sourceMark()}';
/** The compiled character builder. */
export const BODY_WASM =
  '${wasm.toString('base64')}';
/** Corner shade: how many vertices every piece has (u16), then a byte for each vertex. Detailed level first. */
export const BODY_SHADE =
  '${all.toString('base64')}';
`);
console.log(`module ${(wasm.length / 1024).toFixed(1)} KB, shade ${(all.length / 1024).toFixed(1)} KB for ${pieces.length} pieces in ${((performance.now() - started) / 1000).toFixed(1)} s`);
