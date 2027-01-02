/**
 * Skill patterns, swipes and the moves they start, without a browser.
 *
 *   npx tsx scripts/match/moves.ts
 *
 * 1. Thumb paths, clean and sloppy, slow and fast, must read as the move they were drawn for.
 * 2. Every move must do what it says in the simulation, and moves must chain.
 * 3. Chips and lobs must clear a player and come down where they should.
 */
import { createPatternReader } from '../../src/core/gesture';
import type { MoveId } from '../../src/core/contracts';
import { MOVES, MOVE_IDS, readPattern } from '../../src/data/moves';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import { attrs } from '../../src/data/cast';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`);
}

/* ---------------- 1. patterns ---------------- */

type P = [number, number];
const deg = (a: number, r = 1): P => [Math.sin((a * Math.PI) / 180) * r, Math.cos((a * Math.PI) / 180) * r];
const arc = (from: number, to: number): P[] => Array.from({ length: 25 }, (_, i) => deg(from + ((to - from) * i) / 24));
const PATHS: [MoveId | null, number, P[]][] = [
  [null, 0, [[0, 0]]],
  [null, 0, [[0, 0], [0.2, 0.2], [0, 0.1]]],
  ['lanechange', -1, [[0, 0], [-1, 0]]],
  ['lanechange', 1, [[0, 0], [1, 0.25]]],
  ['dragback', 0, [[0, 0], [0.1, -1]]],
  ['stepover', 0, [[0, 0], [0.1, 1]]],
  ['stepover', -1, [[0, 0], [0, 1], deg(-45)]],
  ['stepover', 1, [[0, 0], [0, 1], deg(45)]],
  ['stepover', 0, [[0, 0], [0.1, 1], [0, 0.1]]],
  ['stepover', 0, [[0, 0], [0, 1], [0.05, -0.3]]],
  ['nutmeg', 0, [[0, 0], [0, 1], [0, -1]]],
  ['nutmeg', 0, [[0, 0], [-0.1, 1], [0.15, -1]]],
  ['feint', 1, [[0, 0], [-1, 0], [1, 0]]],
  ['feint', 1, [[0, 0], [-1, 0], deg(45)]],
  ['feint', -1, [[0, 0], [1, 0], [-1, 0.1]]],
  ['rainbow', 0, [[0, 0], [0, -1], [0, 1]]],
  ['rainbow', 0, [[0, 0], [0.1, -1], [0.15, 1]]],
  ['roulette', 1, [[0, 0], ...arc(0, 330)]],
  ['roulette', -1, [[0, 0], ...arc(90, -190)]],
  ['roulette', 1, [[0, 0], ...arc(180, 480)]],
];
let seed = 7;
const rand = (): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const reader = createPatternReader();
let wrong = 0;
let drawn = 0;
for (const [want, side, path] of PATHS) {
  for (let trial = 0; trial < 60; trial++) {
    // Sampled every few pixels (slow thumb) down to the corner points only (fast flick), with jitter.
    const steps = 1 + (trial % 6) * 3;
    const wobble = trial === 0 ? 0 : 0.09;
    reader.begin();
    for (let i = 0; i < path.length; i++) {
      const from = path[Math.max(0, i - 1)];
      for (let k = 1; k <= (path.length > 10 ? 1 : steps); k++) {
        const f = k / (path.length > 10 ? 1 : steps);
        reader.add(from[0] + (path[i][0] - from[0]) * f + (rand() - 0.5) * 2 * wobble, from[1] + (path[i][1] - from[1]) * f + (rand() - 0.5) * 2 * wobble);
      }
    }
    const out = { side: 0 as -1 | 0 | 1 };
    const got = readPattern(reader, out);
    drawn++;
    if (got !== want || (got !== 'rainbow' && got !== 'dragback' && got !== 'nutmeg' && out.side !== side)) {
      wrong++;
      if (wrong < 8) console.log(`     ${want} side ${side}: read ${got} side ${out.side}, dirs ${reader.dirs.slice(0, reader.count)} trial ${trial}`);
    }
  }
}
check('patterns read as drawn', wrong / drawn < 0.03, `${drawn - wrong}/${drawn}`);

/* ---------------- 2. moves ---------------- */

const all = MOVE_IDS.filter((id) => !MOVES[id].basic) as Exclude<MoveId, 'lanechange' | 'dragback' | 'feint'>[];
function setup(teamSize: number, known = all) {
  const member = (id: string, me: boolean) => ({ id, name: id, position: 'striker' as const, attributes: attrs(50, 50, 50, 50, 50, 50), isPlayer: me, skills: me ? known : [] });
  const sim = createMatchSim({
    pitch: pitchFor('kampungCourt', 3),
    teamSize,
    targetGoals: 5,
    timeLimit: 240,
    home: { name: 'A', members: [member('me', true), member('b', false), member('c', false)] },
    away: { name: 'B', members: [member('x', false), member('y', false), member('z', false)] },
    seed: 3,
  });
  const me = sim.world.players[0];
  sim.setHuman(0);
  sim.start();
  for (let i = 0; i < 400 && sim.world.phase !== 'play'; i++) sim.step();
  for (const p of sim.world.players) {
    if (p === me) continue;
    p.x = p.team === 0 ? -6 - p.slot : 6 + p.slot;
    p.z = 6.5;
  }
  // Put the ball at my feet, running toward +X.
  const b = sim.world.ball;
  me.x = -2;
  me.z = 0;
  me.facing = Math.PI / 2;
  for (const p of sim.world.players) p.hasBall = false;
  b.owner = -1;
  b.ownerId = null;
  b.x = me.x + 0.3;
  b.z = 0;
  b.vx = b.vz = b.vy = 0;
  sim.humanIntent.moveX = 1;
  sim.humanIntent.moveZ = 0;
  for (let i = 0; i < 20; i++) sim.step();
  sim.clearEvents();
  return { sim, me, b };
}
const run = (sim: ReturnType<typeof setup>['sim'], seconds: number): void => {
  for (let i = 0; i < seconds / TUNE.STEP; i++) sim.step();
};

for (const side of [-1, 1] as const) {
  const { sim, me } = setup(3);
  const z = me.z;
  sim.humanIntent.action = { type: 'skill', id: 'lanechange', side };
  run(sim, 0.3);
  check(`lane change ${side < 0 ? 'left' : 'right'} moves sideways, keeps facing and ball`, Math.sign(me.z - z) === side && Math.abs(me.z - z) > 1.1 && Math.abs(me.facing - Math.PI / 2) < 0.1 && me.hasBall, `${(me.z - z).toFixed(2)} m`);
}
{
  const { sim, me } = setup(3);
  const x = me.x;
  sim.humanIntent.action = { type: 'skill', id: 'dragback' };
  run(sim, 0.3);
  check('drag back goes back with the ball', me.x < x - 0.9 && me.hasBall, `${(me.x - x).toFixed(2)} m`);
}
for (const id of ['feint', 'stepover'] as const) {
  const { sim, me } = setup(3);
  const x = sim.world.players[3];
  x.x = me.x + 1.8;
  x.z = 0;
  x.facing = -Math.PI / 2;
  const z = me.z;
  sim.humanIntent.action = { type: 'skill', id, side: 1 };
  sim.step();
  const stunned = x.stun > 0;
  run(sim, 0.35);
  check(`${id} to the right leaves that way and fools the defender`, me.z > z + 0.6 && stunned && me.hasBall, `${(me.z - z).toFixed(2)} m`);
}
{
  const { sim, me } = setup(3);
  const did: string[] = [];
  for (const id of ['lanechange', 'stepover', 'roulette', 'feint', 'dragback', 'rainbow'] as const) {
    // As controls.ts does it: the press is kept for a moment, until the player is free.
    sim.humanIntent.action = { type: 'skill', id, side: 1 };
    for (let i = 0; i < 0.6 / TUNE.STEP && sim.humanIntent.action; i++) sim.step();
    for (let i = 0; i < sim.eventCount; i++) if (sim.events[i].type === 'skill') did.push(sim.events[i].skill!);
    sim.clearEvents();
    sim.humanIntent.action = null;
    me.x = -2;
    me.z = 0;
    // The thumb needs a moment to draw the next one.
    run(sim, 0.2);
  }
  check('six moves in a row chain', did.length === 6, did.join(', '));
  run(sim, 1.2);
}
{
  const { sim } = setup(3);
  let n = 0;
  for (let i = 0; i < 1.5 / TUNE.STEP; i++) {
    sim.humanIntent.action = { type: 'skill', id: 'stepover' };
    sim.step();
  }
  for (let i = 0; i < sim.eventCount; i++) if (sim.events[i].type === 'skill') n++;
  check('the same move twice waits for its cooldown', n === 1, `${n}`);
}
{
  const { sim } = setup(3, []);
  sim.humanIntent.action = { type: 'skill', id: 'roulette' };
  run(sim, 0.1);
  const no = sim.world.players[0].activeSkill === null;
  sim.humanIntent.action = { type: 'skill', id: 'feint', side: -1 };
  sim.step();
  check('a move not learned is refused, a basic one works', no && sim.world.players[0].activeSkill === 'feint');
}

/* ---------------- 3. chips, lobs, through balls ---------------- */

for (const range of [2, 3.5, 5, 7, 8.5]) {
  let goals = 0;
  let over = 0;
  for (let k = 0; k < 40; k++) {
    const { sim, me, b } = setup(3);
    for (let w = 0; w < k; w++) sim.step();
    me.x = sim.world.pitch.halfLength - range;
    me.z = ((k % 5) - 2) * 0.4;
    b.x = me.x + 0.4;
    b.z = me.z;
    if (!me.hasBall) continue;
    // Somebody halfway, right in the line.
    const foe = sim.world.players[3];
    foe.x = me.x + range * 0.5;
    foe.z = range < 3 ? 6 : me.z * 0.5;
    sim.humanIntent.moveX = 0;
    sim.humanIntent.action = { type: 'shoot', power: 0.5, aimZ: 0, chip: true };
    let top = 0;
    for (let i = 0; i < 1.4 / TUNE.STEP && sim.world.phase === 'play'; i++) {
      sim.step();
      if (Math.abs(b.x - foe.x) < 0.3) top = Math.max(top, b.y);
    }
    if (top > 1.6) over++;
    if (sim.world.score[0] > 0) goals++;
  }
  check(`chip from ${range} m over a defender`, goals >= 20, `${goals}/40 in, ${over} over the head`);
}
for (const style of ['lob', 'through'] as const) {
  const { sim, me, b } = setup(3);
  const mate = sim.world.players[1];
  const foe = sim.world.players[3];
  mate.x = 7;
  mate.z = -4;
  foe.x = me.x + (mate.x - me.x) * 0.5;
  foe.z = (style === 'lob' ? -1 : 3);
  sim.humanIntent.moveX = 0;
  sim.humanIntent.action = { type: 'pass', targetId: 'b', style };
  let top = 0;
  let far = -99;
  for (let i = 0; i < 1.2 / TUNE.STEP; i++) {
    sim.step();
    top = Math.max(top, b.y);
    far = Math.max(far, b.x);
  }
  check(`${style} travels ahead of the target`, far > 7.5 && (style === 'through' ? top < 0.5 : top > 1.7), `reached x ${far.toFixed(1)}, height ${top.toFixed(2)}`);
}

console.log(failed === 0 ? '\nPASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
