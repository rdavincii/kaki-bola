/**
 * Headless calibration of the two minigames.
 *   npx tsx scripts/minigames/calibrate.ts [runs]
 *
 * Plays the real rule modules with simulated players. A simulated player has a
 * timing error (seconds, standard deviation of when they press or release) and an
 * aim error (metres, standard deviation of where they put themselves or the reticle).
 */
import { JuggleGame } from '../../src/minigames/rules/juggle';
import { GOLD_SLOT, TARGET_DEFS, type Target, TargetsGame } from '../../src/minigames/rules/targets';
import { clamp, gauss, mulberry32 } from '../../src/minigames/rules/common';

const RUNS = Number(process.argv[2] ?? 3000);
const DT = 1 / 60;
/** Try other tuning without editing the rules: JUGGLE_CFG='{"gravity":6}' npx tsx ... (same for TARGETS_CFG). */
const JUGGLE_OVERRIDE = JSON.parse(process.env.JUGGLE_CFG ?? '{}') as Record<string, number>;
const TARGETS_OVERRIDE = JSON.parse(process.env.TARGETS_CFG ?? '{}') as Record<string, number>;
const ONLY = process.env.ONLY ?? '';

/* ------------------------------------------------------------------ */
/* Statistics                                                          */
/* ------------------------------------------------------------------ */

function pct(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

function summary(scores: number[], goals: number[]): string {
  const s = [...scores].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const parts = [
    `p10 ${pct(s, 0.1).toString().padStart(3)}`,
    `p25 ${pct(s, 0.25).toString().padStart(3)}`,
    `median ${pct(s, 0.5).toString().padStart(3)}`,
    `p75 ${pct(s, 0.75).toString().padStart(3)}`,
    `p90 ${pct(s, 0.9).toString().padStart(3)}`,
    `mean ${mean.toFixed(1).padStart(5)}`,
  ];
  for (const g of goals) {
    const ok = s.filter((v) => v >= g).length / s.length;
    parts.push(`>=${g}: ${(ok * 100).toFixed(0).padStart(3)}%`);
  }
  return parts.join('  ');
}

/* ------------------------------------------------------------------ */
/* Juggling                                                            */
/* ------------------------------------------------------------------ */

interface JuggleBot {
  name: string;
  /** Timing error, seconds. */
  sigmaT: number;
  /** Position error, metres. */
  sigmaX: number;
  /** Seconds before they start moving after a touch. */
  react: number;
  /** How much worse their timing gets when the ball comes back quickly. */
  rushed: number;
  /** Presses the button all the time instead of timing it. */
  spam?: boolean;
  /** Never touches the stick. */
  still?: boolean;
  dribbling?: number;
}

function playJuggle(bot: JuggleBot, seed: number): number {
  const game = new JuggleGame({ dribbling: bot.dribbling ?? 40, rng: mulberry32(seed), config: JUGGLE_OVERRIDE });
  const brain = mulberry32(seed ^ 0x5bd1e995);
  let t = 0;
  let seeAt = 0;
  let planned = false;
  let pressAt = Infinity;
  let idealAt = Infinity;
  let targetX = 0;
  let nextSpam = 0;

  game.update(DT, 0, true); // serve
  seeAt = bot.react * (0.8 + 0.4 * brain());

  while (game.phase === 'play' && t < 900) {
    t += DT;
    if (!planned && t >= seeAt) {
      const tts = game.timeToSweet();
      targetX = game.landingX() + gauss(brain) * bot.sigmaX;
      const rush = clamp((0.95 - tts) / 0.6, 0, 1);
      idealAt = t + tts;
      pressAt = idealAt + gauss(brain) * bot.sigmaT * (1 + bot.rushed * rush);
      planned = true;
    }

    let moveX = 0;
    if (planned && !bot.still) {
      const d = targetX - game.playerX;
      if (Math.abs(d) > 0.05) moveX = clamp(d / 0.25, -1, 1);
    }

    let kick = false;
    if (bot.spam) {
      if (t >= nextSpam) {
        kick = true;
        nextSpam = t + 0.13 + 0.07 * brain();
      }
    } else if (planned && t >= pressAt) {
      kick = true;
      pressAt = Infinity;
    }

    game.update(DT, moveX, kick);

    for (let i = 0; i < game.eventCount; i++) {
      const e = game.events[i];
      if (e.type === 'touch') {
        planned = false;
        seeAt = t + bot.react * (0.8 + 0.4 * brain());
      } else if (e.type === 'whiff' && !bot.spam) {
        // Swung too early: try again as soon as they can.
        pressAt = Math.max(t + game.cfg.whiffLock + 0.03, idealAt + gauss(brain) * bot.sigmaT * 1.5);
      }
    }
  }
  return game.count;
}

const JUGGLE_BOTS: JuggleBot[] = [
  { name: 'button masher', sigmaT: 0.07, sigmaX: 0.2, react: 0.32, rushed: 0.6, spam: true },
  { name: 'good timing, never steps', sigmaT: 0.032, sigmaX: 0.07, react: 0.2, rushed: 0.4, still: true },
  { name: 'first-time player', sigmaT: 0.07, sigmaX: 0.2, react: 0.32, rushed: 0.6 },
  { name: 'getting the hang', sigmaT: 0.05, sigmaX: 0.13, react: 0.26, rushed: 0.5 },
  { name: 'practised player', sigmaT: 0.032, sigmaX: 0.07, react: 0.2, rushed: 0.4 },
  { name: 'expert', sigmaT: 0.02, sigmaX: 0.04, react: 0.16, rushed: 0.3 },
  { name: 'first-timer, dribbling 99', sigmaT: 0.07, sigmaX: 0.2, react: 0.32, rushed: 0.6, dribbling: 99 },
  { name: 'practised, dribbling 99', sigmaT: 0.032, sigmaX: 0.07, react: 0.2, rushed: 0.4, dribbling: 99 },
];

/* ------------------------------------------------------------------ */
/* Target shooting                                                     */
/* ------------------------------------------------------------------ */

interface TargetsBot {
  name: string;
  /** Aim error, metres on the wall. */
  sigmaAim: number;
  /** Timing error of the release, seconds. */
  sigmaT: number;
  /** Extra aim error on a moving target, metres. */
  sigmaLead: number;
  /** Seconds they hesitate on the target before charging. */
  settle: number;
  /** Chance of a shot with no feel for the power at all. */
  blunder: number;
  /** 'size' goes for what is big and close. 'greedy' goes for the best expected score. */
  policy: 'size' | 'greedy' | 'mixed';
  shooting?: number;
}

interface TargetsRun {
  score: number;
  hits: number;
  shots: number;
  seconds: number;
}

function playTargets(bot: TargetsBot, seed: number): TargetsRun {
  const game = new TargetsGame({ shooting: bot.shooting ?? 40, rng: mulberry32(seed), config: TARGETS_OVERRIDE });
  const brain = mulberry32(seed ^ 0x2545f491);
  const c = game.cfg;
  const flightTime = Math.sqrt((2 * c.loft) / c.gravity);
  const at = { x: 0, y: 0 };

  let t = 0;
  let chosen: Target | null = null;
  let offX = 0;
  let offY = 0;
  let onTargetSince = -1;
  let settle = 0;
  let holding = false;
  let releaseAt = 0;
  let shots = 0;

  const pHit = (tg: Target): number => {
    const sx = Math.hypot(bot.sigmaAim, game.scatter, tg.speed > 0 ? bot.sigmaLead : 0);
    const sy = Math.hypot(bot.sigmaT * 3.6, game.scatter);
    const r = tg.radius + c.hitSlack;
    return (1 - Math.exp(-(r * r) / (2 * sx * sy))) * (1 - bot.blunder);
  };

  const choose = (): Target | null => {
    let best: Target | null = null;
    let bestW = -1;
    const greedy = bot.policy === 'greedy' || (bot.policy === 'mixed' && brain() < 0.5);
    for (const tg of game.targets) {
      if (!tg.active) continue;
      const dist = Math.hypot(tg.x - game.reticleX, tg.y - game.reticleY);
      let w: number;
      if (greedy) w = tg.value * pHit(tg) * (1 + 0.1 * brain());
      else w = ((tg.radius * tg.radius) / (1 + 0.25 * dist)) * (0.35 + brain());
      if (w > bestW) {
        bestW = w;
        best = tg;
      }
    }
    return best;
  };

  while (game.phase !== 'over' && t < 600) {
    t += DT;
    let stickX = 0;
    let stickY = 0;

    if (!holding && (!chosen || !chosen.active)) {
      chosen = choose();
      const lead = chosen && chosen.speed > 0 ? bot.sigmaLead : 0;
      offX = gauss(brain) * Math.hypot(bot.sigmaAim, lead);
      offY = gauss(brain) * bot.sigmaAim;
      onTargetSince = -1;
      settle = bot.settle * (0.7 + 0.6 * brain());
    }

    if (chosen) {
      // Where the target will be when the ball arrives.
      const chargeLeft = holding ? Math.max(0, releaseAt - game.chargeTime) : 0.65;
      game.targetAt(chosen, chargeLeft + flightTime, at);
      const wantX = clamp(at.x + offX, -c.aimHalfW, c.aimHalfW);
      const wantY = clamp(at.y + offY, c.aimMinY, c.aimMaxY);
      const dx = wantX - game.reticleX;
      const dy = wantY - game.reticleY;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.015) {
        const speed = Math.min(c.reticleSpeed, dist * 12);
        const mag = Math.pow(speed / c.reticleSpeed, 1 / c.stickCurve);
        stickX = (dx / dist) * mag;
        stickY = (dy / dist) * mag;
      }

      if (game.phase === 'aim' && !holding) {
        const tol = chosen.speed > 0 ? 0.15 : 0.05;
        if (dist < tol) {
          if (onTargetSince < 0) onTargetSince = t;
          if (t - onTargetSince >= settle) {
            let p = game.chargeFor(game.reticleX, game.reticleY, at.y);
            if (p > 0.97 || p < c.minCharge + 0.05) {
              offY = 0; // cannot reach it from here: put the reticle on the centre
              onTargetSince = -1;
            } else {
              if (brain() < bot.blunder) p = 0.2 + 0.8 * brain();
              releaseAt = Math.max(0.02, p * c.chargeUp + gauss(brain) * bot.sigmaT);
              holding = true;
            }
          }
        } else {
          onTargetSince = -1;
        }
      }
    }

    let down = false;
    if (holding) {
      if (game.phase === 'charge' && game.chargeTime >= releaseAt) {
        holding = false;
        chosen = null; // pick again for the next ball
      } else if (game.phase === 'wait' || game.phase === 'flight') {
        holding = false; // the shot clock took the ball
      } else {
        down = true;
      }
    }

    game.update(DT, stickX, stickY, down);
    for (let i = 0; i < game.eventCount; i++) if (game.events[i].type === 'shot') shots++;
  }
  return { score: game.score, hits: game.hits, shots, seconds: t };
}

const TARGETS_BOTS: TargetsBot[] = [
  { name: 'first-time player', sigmaAim: 0.22, sigmaT: 0.075, sigmaLead: 0.25, settle: 0.8, blunder: 0.15, policy: 'size' },
  { name: 'getting the hang', sigmaAim: 0.14, sigmaT: 0.05, sigmaLead: 0.16, settle: 0.5, blunder: 0.07, policy: 'mixed' },
  { name: 'practised player', sigmaAim: 0.08, sigmaT: 0.032, sigmaLead: 0.1, settle: 0.3, blunder: 0.03, policy: 'greedy' },
  { name: 'expert', sigmaAim: 0.05, sigmaT: 0.02, sigmaLead: 0.06, settle: 0.2, blunder: 0.01, policy: 'greedy' },
  { name: 'first-timer, shooting 99', sigmaAim: 0.22, sigmaT: 0.075, sigmaLead: 0.25, settle: 0.8, blunder: 0.15, policy: 'size', shooting: 99 },
  { name: 'practised, shooting 99', sigmaAim: 0.08, sigmaT: 0.032, sigmaLead: 0.1, settle: 0.3, blunder: 0.03, policy: 'greedy', shooting: 99 },
];

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

console.log(`Kaki Bola minigame calibration, ${RUNS} runs per player\n`);

if (ONLY !== 'targets') console.log('TIMANG (juggling). Score = consecutive touches. Story goals: 8, 10, 20.');
for (const bot of ONLY === 'targets' ? [] : JUGGLE_BOTS) {
  const scores: number[] = [];
  for (let i = 0; i < RUNS; i++) scores.push(playJuggle(bot, 1000 + i * 7919));
  console.log(`  ${bot.name.padEnd(26)} ${summary(scores, [8, 10, 20])}`);
}

if (ONLY !== 'juggle') console.log('\nSASAR (target shooting). Score = points from 12 balls. Story goals: 40, 60, 90.');
const maxValue = Math.max(...Object.values(TARGET_DEFS).map((d) => d.value));
for (const bot of ONLY === 'juggle' ? [] : TARGETS_BOTS) {
  const scores: number[] = [];
  let hits = 0;
  let shots = 0;
  let seconds = 0;
  for (let i = 0; i < RUNS; i++) {
    const run = playTargets(bot, 5000 + i * 104729);
    scores.push(run.score);
    hits += run.hits;
    shots += run.shots;
    seconds += run.seconds;
  }
  console.log(`  ${bot.name.padEnd(26)} ${summary(scores, [40, 60, 90])}`);
  console.log(
    `  ${''.padEnd(26)} hit rate ${((hits / Math.max(1, shots)) * 100).toFixed(0)}%  shots ${(shots / RUNS).toFixed(1)}  round ${(seconds / RUNS).toFixed(0)} s`,
  );
}
console.log(`\n  (gold slot ${GOLD_SLOT}, best single target value ${maxValue})`);
