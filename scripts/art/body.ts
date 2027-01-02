/**
 * Checks the character builder (src/art/body, Blood compiled to WebAssembly) against the game.
 * Usage: npx tsx scripts/art/body.ts
 */
import { bodyNames, loadBody, piece } from '../../src/art/bodyLoader';
import { BODY_SOURCE } from '../../src/art/bodyModule';
import { buildCharacterGeometry, partsFor, resolveLook } from '../../src/art/characterGeometry';
import * as S from '../../src/art/skeleton';
import type { Accessory, Build, HairStyle, Outfit } from '../../src/core/contracts';
import { sourceMark } from './body/source.mjs';

let failures = 0;
const check = (ok: boolean, what: string): void => {
  if (!ok) {
    failures++;
    console.error('FAIL', what);
  }
};

async function main(): Promise<void> {
  check(sourceMark() === BODY_SOURCE, 'src/art/bodyModule.ts is older than src/art/body: run node scripts/art/body/build.mjs');

  const began = performance.now();
  await loadBody();
  const names = bodyNames();
  check(names.bones.join() === S.MODEL_BONES.join(), 'the bones are not those of skeleton.ts');
  const d = S.BUILD_DIMS.normal;
  const joints = [S.Y_ANKLE, S.Y_KNEE, S.Y_HIP, S.Y_HIPS, S.Y_SPINE, S.Y_SHOULDER, S.Y_ELBOW, S.Y_NECK, S.Y_EYES, d.shoulderX, d.hipX];
  check(names.joints.length === joints.length, 'the list of joints has another length');
  joints.forEach((y, i) => check(Math.abs(y - names.joints[i]) < 0.0001, `joint ${i} is ${names.joints[i]} in Blood and ${y} in skeleton.ts`));

  let vertices = 0;
  for (const { name } of names.pieces) {
    for (const level of [0, 1]) {
      const p = piece(name, level);
      vertices += p.vertices;
      check(p.index.length > 0 && p.index.length % 3 === 0, `${name} ${level}: odd number of corners`);
      check(p.index.every((i) => i < p.vertices), `${name} ${level}: a triangle points past the vertices`);
      check(p.slot.every((s) => s < names.slots.length), `${name} ${level}: unknown colour slot`);
      for (let i = 0; i < p.vertices; i++) {
        const w = p.weights.subarray(i * 4, i * 4 + 4);
        if (w[0] + w[1] + w[2] + w[3] !== 255) check(false, `${name} ${level}: weights of vertex ${i} are ${w.join()}`);
      }
    }
    check(piece(name, 1).index.length < piece(name, 0).index.length, `${name}: the light one is not lighter`);
  }
  const built = performance.now() - began;

  // Every look the game can ask for has its pieces and colours.
  const hair: HairStyle[] = ['short', 'fade', 'spiky', 'curly', 'long', 'bald'];
  const outfits: Outfit[] = ['kit', 'casual', 'coach', 'elder'];
  const things: Accessory[] = ['none', 'cap', 'songkok', 'headband', 'glasses'];
  const builds: Build[] = ['slim', 'normal', 'stocky'];
  const used = new Set<string>();
  let most = 0;
  for (const hairStyle of hair) for (const outfit of outfits) for (const accessory of things) for (const build of builds) {
    const look = resolveLook({ skinTone: 0xdba670, hairStyle, hairColor: 0x1c1c22, kitColor: 0xe23d28, shortsColor: 0x26263a, outfit, accessory, build });
    partsFor(look).forEach((p) => used.add(p));
    for (const level of [0, 1] as const) {
      const g = buildCharacterGeometry(look, level);
      const at = g.getAttribute('position').array;
      check(at.every((x) => Number.isFinite(x) && Math.abs(x) < 2), `${hairStyle} ${outfit} ${accessory} ${build}: a vertex has flown off`);
      if (level === 0) most = Math.max(most, g.getIndex()!.count / 3);
      g.dispose();
    }
  }
  check(used.size === names.pieces.length, `nobody wears: ${names.pieces.filter((p) => !used.has(p.name)).map((p) => p.name).join()}`);
  check(most < 8500, `the heaviest look has ${most} triangles`);
  console.log(`${names.pieces.length} pieces, ${vertices} vertices, compiled and built in ${built.toFixed(0)} ms; heaviest look ${most} triangles`);
  console.log(failures ? `${failures} failures` : 'OK body');
  process.exit(failures ? 1 : 0);
}
void main();
