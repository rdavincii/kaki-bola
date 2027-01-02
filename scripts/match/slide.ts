/**
 * Measures foot sliding: how fast the foot that is on the ground moves over the ground.
 * A planted foot should stand still, so the ideal is 0 m/s. Uses the real rigs, the real
 * match view and the real simulation, with scripted input for the user's player.
 *
 * Usage: npx tsx scripts/match/slide.ts
 */
import * as THREE from 'three';
import type { ArtApi, GameContext, MatchSetup, TeamMember } from '../../src/core/contracts';
import { RECRUITS, attrs } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { createArt } from '../../src/art/index';
import { createMatchSim, pitchFor } from '../../src/match/sim';
import type { MatchSim } from '../../src/match/sim';
import { createMatchView } from '../../src/match/view';
import type { MoveId } from '../../src/core/contracts';

const DT = 1 / 60;
/** A foot this close to the ground counts as standing on it. */
const CONTACT = 0.03;
const B_FOOT_L = 9;
const B_FOOT_R = 12;
/** Middle of the sole in foot space. */
const SOLE = new THREE.Vector3(0, -0.075, 0.05);

function member(id: string, isPlayer: boolean): TeamMember {
  const r = RECRUITS[id];
  return { id: isPlayer ? 'player' : id, name: r.name, look: r.look, position: r.position, attributes: isPlayer ? attrs(52, 54, 46, 52, 40, 48) : r.attributes, isPlayer, skills: ['stepover', 'roulette', 'rainbow'] };
}

const fixture = FIXTURES.match_otai;
const setup: MatchSetup = {
  fixtureId: 'match_otai',
  title: fixture.title,
  kind: fixture.kind,
  venue: 'kampungCourt',
  sky: fixture.sky,
  teamSize: 3,
  home: { name: 'Home', color: 0xe23d28, members: [member('adi', true), member('meiling', false), member('kavi', false)] },
  away: { ...fixture.opponent, members: fixture.opponent.members.slice(0, 3) },
  difficulty: fixture.difficulty,
  targetGoals: 5,
  timeLimit: 240,
  controlMode: 'player',
};

interface Foot {
  x: number;
  z: number;
  down: boolean;
}

interface Scenario {
  name: string;
  seconds: number;
  /** Seconds at the start that are not measured. */
  settle: number;
  ball: boolean;
  drive(sim: MatchSim, t: number, frame: number): void;
}

const stick = (sim: MatchSim, x: number, z: number, sprint = false): void => {
  sim.humanIntent.moveX = x;
  sim.humanIntent.moveZ = z;
  sim.humanIntent.sprint = sprint;
  sim.humanIntent.stance = false;
};
/** Run up and down the court so nobody reaches a wall. */
const shuttle = (t: number, leg: number): number => (Math.floor(t / leg) % 2 === 0 ? 1 : -1);
const skill = (id: MoveId, every = 2.4) => (sim: MatchSim, t: number, frame: number): void => {
  stick(sim, shuttle(t, 1.6), 0);
  const me = sim.world.players[0];
  if (frame % Math.round(every * 60) === 60 && me.hasBall) {
    me.moveCooldown.fill(0);
    me.skillCooldown = 0;
    sim.humanIntent.action = { type: 'skill', id, side: 1 };
  }
};

const SCENARIOS: Scenario[] = [
  { name: 'walk (stick 30%)', seconds: 8, settle: 0.5, ball: false, drive: (s, t) => stick(s, 0.3 * shuttle(t, 2), 0) },
  { name: 'jog', seconds: 8, settle: 0.5, ball: false, drive: (s, t) => stick(s, shuttle(t, 1.6), 0) },
  { name: 'sprint', seconds: 8, settle: 0.5, ball: false, drive: (s, t) => stick(s, shuttle(t, 1.4), 0, true) },
  { name: 'zigzag', seconds: 8, settle: 0.5, ball: false, drive: (s, t) => stick(s, shuttle(t, 0.5) * 0.7, shuttle(t + 0.25, 0.5) * 0.7) },
  { name: 'jog with ball', seconds: 8, settle: 0.5, ball: true, drive: (s, t) => stick(s, shuttle(t, 1.6), 0) },
  {
    name: 'jog + Call',
    seconds: 8,
    settle: 0.5,
    ball: false,
    drive(s, t, frame) {
      stick(s, shuttle(t, 1.6), 0);
      if (frame % 110 === 20) s.callForBall(0);
    },
  },
  { name: 'step-over', seconds: 12, settle: 1, ball: true, drive: skill('stepover') },
  { name: 'feint', seconds: 12, settle: 1, ball: true, drive: skill('feint') },
  { name: 'lane change', seconds: 12, settle: 1, ball: true, drive: skill('lanechange') },
  { name: 'roulette', seconds: 12, settle: 1, ball: true, drive: skill('roulette') },
  {
    name: 'street stance',
    seconds: 12,
    settle: 0.8,
    ball: true,
    drive(s, t) {
      // Round in a circle, so it rolls the ball ahead, back and to both sides.
      stick(s, Math.cos(t * 1.3), Math.sin(t * 1.3));
      s.humanIntent.stance = true;
    },
  },
  {
    name: 'stance, in and out',
    seconds: 12,
    settle: 0.5,
    ball: true,
    drive(s, t) {
      stick(s, shuttle(t, 1.6), 0);
      s.humanIntent.stance = t % 1.1 > 0.55;
    },
  },
];

function run(sc: Scenario): string {
  const sim = createMatchSim({
    pitch: pitchFor(setup.venue, 3),
    teamSize: 3,
    home: setup.home,
    away: setup.away,
    targetGoals: 99,
    timeLimit: 999,
  });
  const ctx = {
    engine: { aspect: 16 / 9, quality: 'low', width: 1600, height: 900, time: 0 },
    events: { on: () => () => undefined, emit: () => undefined },
    state: {},
  } as unknown as GameContext;
  (ctx as { art: ArtApi }).art = createArt(ctx);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const view = createMatchView(ctx, scene, camera, setup, sim, { home: 0xe23d28, away: 0x2d6cdf });
  sim.setHuman(0);
  const w = sim.world;
  sim.start();
  for (let i = 0; i < 400 && w.phase !== 'play'; i++) sim.step();

  let skinned: THREE.SkinnedMesh | null = null;
  const characters: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o.name === 'character') characters.push(o);
  });
  characters[0].traverse((o) => {
    if (o.name === 'character-body') skinned = o as THREE.SkinnedMesh;
  });
  const bones = (skinned as unknown as THREE.SkinnedMesh).skeleton.bones;
  const feet: [THREE.Bone, Foot][] = [
    [bones[B_FOOT_L], { x: 0, z: 0, down: false }],
    [bones[B_FOOT_R], { x: 0, z: 0, down: false }],
  ];
  const v = new THREE.Vector3();
  const me = w.players[0];
  let slide = 0, contact = 0, moving = 0, dist = 0, worst = 0;
  const frames = Math.round(sc.seconds / DT);
  for (let frame = 0; frame < frames; frame++) {
    const t = frame * DT;
    // Only the user's player matters here: the others are parked out of the way.
    for (let i = 1; i < w.players.length; i++) {
      const p = w.players[i];
      p.x = (i % 2 ? 1 : -1) * (w.pitch.halfLength - 0.5);
      p.z = (i < 3 ? 1 : -1) * (w.pitch.halfWidth - 0.5);
      p.vx = p.vz = 0;
      p.stun = 1;
    }
    if (sc.ball && !me.hasBall) {
      w.ball.x = me.x + Math.sin(me.facing) * 0.4;
      w.ball.z = me.z + Math.cos(me.facing) * 0.4;
      w.ball.y = 0.11;
      w.ball.vx = w.ball.vy = w.ball.vz = 0;
    } else if (!sc.ball) {
      if (me.hasBall) {
        me.hasBall = false;
        w.ball.owner = -1;
        w.ball.ownerId = null;
      }
      me.noTouch = 1;
      w.ball.x = 0;
      w.ball.z = w.pitch.halfWidth - 0.3;
      w.ball.vx = w.ball.vy = w.ball.vz = 0;
    }
    sc.drive(sim, t, frame);
    view.snapshot();
    sim.step();
    for (let i = 0; i < sim.eventCount; i++) view.onEvent(sim.events[i]);
    sim.clearEvents();
    view.update(DT, 1, 0, -1);
    scene.updateMatrixWorld(true);
    const speed = Math.hypot(me.vx, me.vz);
    let best = Infinity;
    for (const [bone, foot] of feet) {
      v.copy(SOLE).applyMatrix4(bone.matrixWorld);
      const down = v.y < CONTACT;
      if (down && foot.down) best = Math.min(best, Math.hypot(v.x - foot.x, v.z - foot.z) / DT);
      foot.x = v.x;
      foot.z = v.z;
      foot.down = down;
    }
    if (t < sc.settle || speed < 0.6) continue;
    moving++;
    dist += speed * DT;
    if (best < Infinity) {
      contact++;
      slide += best;
      if (best > worst) worst = best;
    }
  }
  view.dispose();
  const avg = contact ? slide / contact : 0;
  return `${sc.name.padEnd(18)} body ${(dist / (moving * DT)).toFixed(1)} m/s   planted foot slides ${avg.toFixed(2)} m/s (worst ${worst.toFixed(1)})   on the ground ${Math.round((contact / Math.max(1, moving)) * 100)}% of the time`;
}

const only = process.argv[2];
for (const sc of SCENARIOS) if (!only || sc.name.includes(only)) console.log(run(sc));
