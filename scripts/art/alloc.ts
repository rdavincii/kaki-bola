/** Throwaway: checks that the per-frame update paths do not allocate. Run: npx tsx --expose-gc scripts/art/alloc.ts */
import type { AnimState, GameContext, OneShot } from '../../src/core/contracts';
import { createArt, createShowcaseScene } from '../../src/art/index';

const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) throw new Error('run with --expose-gc');
const engine = { quality: 'low', aspect: 16 / 9, width: 1600, height: 900, time: 0, renderer: null, canvas: null };
const ctx = { engine } as unknown as GameContext;
const art = createArt(ctx);
const look = { skinTone: 0xdba670, hairStyle: 'curly' as const, hairColor: 0x1c1c22, kitColor: 0xe23d28, shortsColor: 0x22222c };

function measure(name: string, frames: number, fn: () => void): void {
  for (let i = 0; i < 30000; i++) fn(); // warm up the JIT
  gc!();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < frames; i++) fn();
  const grown = process.memoryUsage().heapUsed - before;
  console.log(`${name.padEnd(28)} ${(grown / frames).toFixed(2)} bytes per frame over ${frames} frames`);
}

let acc = 0.5;
const arr = new Float32Array(64);
measure('baseline: empty', 200000, () => {});
measure('baseline: float maths', 200000, () => {
  for (let i = 0; i < 64; i++) arr[i] = Math.sin(acc + i) * 0.5;
  acc += 0.013;
});
const rig = art.createCharacter(look);
rig.setRing(0xffc21a);
const states: AnimState[] = ['idle', 'walk', 'run', 'sprint', 'stance', 'jockey', 'keepup', 'talk', 'cheer', 'sad', 'sit', 'juggle'];
let n = 0;
/** Walks along and keeps a ball up, so that every layer and both feet have work. */
const where = new Float64Array(2);
const move = (): void => {
  where[0] += 0.02;
  where[1] += 0.029;
  if (where[1] >= 1) where[1] -= 1;
  rig.root.position.z = where[0];
  rig.setBall(0, 0.42 + 2.9 * where[1] * (1 - where[1]), where[0] + 0.34, 1, where[1]);
};
measure('baseline: walk, ball', 200000, move);
measure('rig.update, all states', 200000, () => {
  move();
  if (n++ % 240 === 0) rig.setState(states[(n / 240) % states.length | 0]);
  rig.update(1 / 60);
});
const shots: OneShot[] = ['kick', 'pass', 'tackle', 'stepover', 'roulette', 'rainbow', 'lanechange', 'dragback', 'feint', 'nutmeg', 'nutmegged', 'stumble', 'flickup', 'airbeat', 'lobbed', 'fakeshot', 'volley', 'overhead', 'celebrate', 'wave', 'fall'];
const done = (): void => {};
measure('rig.update, one-shots', 200000, () => {
  move();
  if (n++ % 120 === 0) rig.playOnce(shots[(n / 120) % shots.length | 0], done);
  rig.update(1 / 60);
});
for (const state of ['jockey', 'keepup'] as AnimState[]) {
  rig.setState(state);
  measure(`rig.update, ${state}`, 200000, () => {
    move();
    rig.update(1 / 60);
  });
}
const ball = art.createBall();
measure('ball.roll', 200000, () => ball.roll(0.03, 0.02));
const marker = art.createMarker('quest');
measure('marker.update', 200000, () => marker.update(1 / 60));
const pickup = art.createPickup('ball');
measure('pickup.update', 200000, () => pickup.update(1 / 60));
const sc = createShowcaseScene(ctx);
sc.enter({ look });
sc.camera.aspect = 16 / 9;
measure('showcase.update', 200000, () => sc.update(1 / 60));
sc.exit();
rig.dispose(); ball.dispose(); marker.dispose(); pickup.dispose();
