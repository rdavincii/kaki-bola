/**
 * The nutmeg, tried on a real AI defender and on one that stands still: how often a press in
 * the lit window comes off, who has the ball two seconds later, and how close the two bodies get.
 *   npx tsx scripts/match/nutmeg.ts
 */
import type { PlayerIntent } from '../../src/match/types';
import { attrs } from '../../src/data/cast';
import { createAi, setAiSeed } from '../../src/match/ai';
import { createMatchSim, pitchFor } from '../../src/match/sim';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}  ${info}`);
}

interface Tally {
  tries: number;
  fired: number;
  kept: number;
  lost: number;
  near: number;
  gap: number;
  regain: number;
  wait: number;
}

/** `still`: the defender is rooted. `stick`: the thumb keeps pushing forward, else it is at rest. */
function series(runs: number, still: boolean, stick: boolean, speed: number): Tally {
  const t: Tally = { tries: 0, fired: 0, kept: 0, lost: 0, near: 9, gap: 0, regain: 0, wait: 0 };
  for (let run = 0; run < runs; run++) {
    const one = (id: string, me: boolean) => ({ id, name: id, position: 'striker' as const, attributes: attrs(50, 50, 50, 50, 50, 50), isPlayer: me, skills: me ? (['nutmeg'] as const).slice() : [] });
    const sim = createMatchSim({ pitch: pitchFor('kampungCourt', 1), teamSize: 1, targetGoals: 9, timeLimit: 240, home: { name: 'A', members: [one('me', true)] }, away: { name: 'B', members: [one('x', false)] }, seed: run + 1 });
    if (!still) {
      setAiSeed(run + 1);
      sim.setBrain(1, createAi({ team: 1, difficulty: 0.6 }));
      setAiSeed(null);
    }
    const w = sim.world;
    const [me, foe] = w.players;
    sim.setHuman(0);
    sim.start();
    for (let i = 0; i < 400 && w.phase !== 'play'; i++) sim.step();
    w.ball.owner = -1;
    w.ball.ownerId = null;
    me.hasBall = foe.hasBall = false;
    me.noTouch = 0;
    me.x = -3;
    me.z = ((run % 7) - 3) * 0.5;
    me.facing = Math.PI / 2;
    me.vx = speed;
    me.vz = 0;
    // At rest the carrier goes nowhere, so the defender starts within reach.
    foe.x = stick ? 1.5 : -0.8;
    foe.z = me.z + ((run % 5) - 2) * 0.25;
    foe.facing = -Math.PI / 2;
    foe.vx = foe.vz = 0;
    w.ball.x = me.x + 0.4;
    w.ball.z = me.z;
    w.ball.vx = w.ball.vz = w.ball.vy = 0;
    const it: PlayerIntent = sim.humanIntent;
    it.moveX = stick ? 1 : 0;
    it.moveZ = 0;
    it.sprint = false;
    let pressed = -1;
    let fired = -1;
    let back = -1;
    let minGap = 9;
    for (let i = 0; i < 240; i++) {
      if (pressed < 0 && sim.nutmegTarget(0, it.moveX, it.moveZ, false) >= 0) {
        pressed = i;
        t.tries++;
        it.action = { type: 'skill', id: 'nutmeg', side: 0 };
      }
      if (pressed >= 0 && fired < 0 && i - pressed > 36) it.action = null;
      sim.step();
      for (let k = 0; k < sim.eventCount; k++) if (sim.events[k].type === 'nutmeg') fired = i;
      sim.clearEvents();
      if (fired >= 0) {
        minGap = Math.min(minGap, Math.hypot(me.x - foe.x, me.z - foe.z));
        if (back < 0 && w.ball.owner >= 0) {
          back = i;
          if (w.ball.owner === 0) {
            t.kept++;
            t.regain += (i - fired) / 60;
          } else t.lost++;
        }
        if (i - fired > 120) break;
      }
    }
    if (fired >= 0) {
      t.fired++;
      t.gap += minGap;
      t.near = Math.min(t.near, minGap);
      t.wait += (fired - pressed) / 60;
    }
  }
  return t;
}

const show = (t: Tally): string =>
  `lit ${t.tries}, fired ${t.fired} after ${(t.wait / Math.max(1, t.fired)).toFixed(2)} s, kept ${t.kept}, lost ${t.lost}, ball back in ${(t.regain / Math.max(1, t.kept)).toFixed(2)} s, bodies ${(t.gap / Math.max(1, t.fired)).toFixed(2)} m apart at the closest (least ${t.near.toFixed(2)})`;

for (const [name, still, stick, speed] of [
  ['defender stands, stick held', true, true, 4],
  ['defender stands, stick at rest', true, false, 2],
  ['AI defender, stick held', false, true, 4],
  ['AI defender, jogging slowly', false, true, 1.5],
] as [string, boolean, boolean, number][]) {
  const t = series(100, still, stick, speed);
  check(name, t.fired > 0 && t.kept >= t.fired * 0.7 && t.near > 0.35, show(t));
}
console.log(failed ? `\n${failed} FAILED` : '\nPASS');
process.exit(failed ? 1 : 0);
