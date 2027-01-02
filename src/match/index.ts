/**
 * KAKI BOLA — the match scene. Owned by the Match Systems engineer (Gameplay).
 *
 * Three layers, one file each:
 *   sim.ts       the pure simulation (no three.js, no DOM): the product.
 *   view.ts      draws it (venues.ts builds the five courts).
 *   controls.ts  the user's stick and buttons to a PlayerIntent.
 * This file is the match flow that ties them together: intro, kickoff, play, goal
 * celebrations, full time, the HUD and the sounds, and the one call to ctx.finishMatch.
 * The AI brains come from ./ai (owned by the AI engineer).
 */
import * as THREE from 'three';
import type { GameContext, GameScene, MatchHud, MatchResult, MatchSetup, SfxId } from '../core/contracts';
import { clamp } from '../core/gfx';
import { rulesGoal } from '../data/rules';
import { STYLE } from '../data/style';
import type { StyleId } from '../data/style';
import { createAi } from './ai';
import { createMatchControls } from './controls';
import type { MatchControls } from './controls';
import { TUNE, createMatchSim, pitchFor } from './sim';
import type { MatchSim, SimEvent } from './sim';
import { createStyleCounter } from './style';
import type { StyleCounter } from './style';
import { VIEW, createMatchView } from './view';
import type { KitColors, MatchView } from './view';

/** Timing of the match flow around the simulation. */
const FLOW = {
  /** If main's 'scene:entered' never arrives, start the intro anyway after this long. */
  ENTER_WAIT: 1.5,
  /** Banner and camera sweep before the first kickoff. */
  INTRO_TIME: 2.6,
  /** From the final whistle to the result screen. */
  END_DELAY: 2.6,
  /** Most sim steps in one frame (dt is clamped to 0.05 s by main). */
  MAX_STEPS: 4,
  /** How long the opening control hint stays up, in seconds of play. */
  HINT_TIME: 6,
  /** The controls are explained at the start of this many first matches. */
  TEACH_MATCHES: 3,
  /** Shortest gap between two bounce sounds. */
  BOUNCE_GAP: 0.07,
  /** The user's teammates play a little above the opposition's level, within these bounds. */
  MATE_AI_BONUS: 0.1,
  MATE_AI_MIN: 0.3,
  MATE_AI_MAX: 0.7,
  /** Kits closer than this (RGB distance) clash: the away side changes. */
  KIT_CLASH: 110,
  /** A goal this soon after beating somebody is its reward. */
  FANCY_GOAL: 4,
} as const;

/** One after the other at the start of a new player's first matches: these in the very first one... */
const BASICS = [
  'Hold SHOOT for power, let go to shoot. Swipe up on it for a chip',
  'SKILL MOVE: push it left, right or down, then let go',
  'No ball? Hold PRESSURE to chase, tap TACKLE when you are close',
];
/** ...and these two before them from the second on, when the thumb knows where the buttons are. */
const STREET = [
  'PASS lights up WALL? Tap it: a one-two with the wall',
  'Hold SKILL MOVE still for the street stance, then roll the ball',
  ...BASICS,
];

/** ...and the one-on-one game in the third. */
const ONE_ON_ONE = [
  'Swipe up on SPRINT to flick it up, then push at a defender',
  'Hold PRESSURE close to them: legs shut, nobody nutmegs you',
  'Near goal, pull back and tap SHOOT: a fake shot',
  ...STREET.slice(0, 2),
];

const AWAY_ALTERNATES = [0xf5f5f5, 0x26263a, 0xffc21a, 0xe23d28, 0x3aa7e0];

function colorDistance(a: number, b: number): number {
  const dr = ((a >> 16) & 255) - ((b >> 16) & 255);
  const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
  const db = (a & 255) - (b & 255);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Team colours on the pitch: the away side changes kit when the two would be hard to tell apart. */
function pickKits(home: number, away: number): KitColors {
  if (colorDistance(home, away) >= FLOW.KIT_CLASH) return { home, away };
  let best = AWAY_ALTERNATES[0];
  let bestD = -1;
  for (const alt of AWAY_ALTERNATES) {
    const d = colorDistance(home, alt);
    if (d > bestD) {
      bestD = d;
      best = alt;
    }
  }
  return { home, away: best };
}

/** A statistic of the user's whole side. */
function sumOf(stat: readonly number[], players: readonly { team: 0 | 1; index: number }[]): number {
  let sum = 0;
  for (const p of players) if (p.team === 0) sum += stat[p.index] ?? 0;
  return sum;
}

type Stage = 'waiting' | 'intro' | 'live' | 'over' | 'done';

export function createMatchScene(ctx: GameContext): GameScene<MatchSetup> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW.FOV, 16 / 9, 1, 420);

  /* Everything below is built in enter() and released in exit(). */
  let setup: MatchSetup | null = null;
  let sim: MatchSim | null = null;
  let view: MatchView | null = null;
  let controls: MatchControls | null = null;
  let kits: KitColors = { home: 0, away: 0 };
  let offForfeit: (() => void) | null = null;
  let offEntered: (() => void) | null = null;

  let stage: Stage = 'done';
  let finished = false;
  let userIndex = 0;
  /**
   * Running clocks. They live in an object, not in closure variables: V8 allocates a new
   * heap number on every write to a captured `let` that holds a float.
   */
  const t = { stage: 0.5, wait: 0.5, acc: 0.5, clock: 0.5, lastBounce: -0.5, hint: 0.5, beat: -99.5 };
  /** What the user's last opponent was beaten with (at t.beat): 1, 2 over the head, 3 through the legs. */
  let beatValue = 0;
  let style: StyleCounter = createStyleCounter();

  /* What the HUD currently shows, so it is only told about changes. */
  let shownSeconds = -1;
  let shownStamina = -1;
  let shownControlled = -1;
  let shownGolden = false;
  let shownHint: string | null = null;
  const timePatch: Partial<MatchHud> = { timeLeft: 0 };
  const staminaPatch: Partial<MatchHud> = { stamina: 1 };
  const namePatch: Partial<MatchHud> = { controlledName: '' };
  const goldenPatch: Partial<MatchHud> = { goldenGoal: false };
  const scorePatch: Partial<MatchHud> = { homeScore: 0, awayScore: 0 };
  const hintPatch: Partial<MatchHud> = { hint: null };
  const stylePatch: Partial<MatchHud> = { style: 0 };
  const bankPatch: Partial<MatchHud> = { homeBank: null, awayBank: null };
  const leftPatch: Partial<MatchHud> = { homeLeft: null, awayLeft: null };
  let shownBank = -1;
  /** Which control lesson is on screen, -1 when there are none (left). */
  let lesson = -1;
  let lessons: readonly string[] = BASICS;
  const sfxOpts = { volume: 1, pitch: 1 };

  function sfx(id: SfxId, volume = 1, pitch = 1): void {
    sfxOpts.volume = volume;
    sfxOpts.pitch = pitch;
    ctx.audio.play(id, sfxOpts);
  }

  function banner(title: string, sub: string, seconds: number): void {
    ctx.ui.banner(title, sub, seconds).catch(() => undefined);
  }

  function setHint(text: string | null): void {
    if (text === shownHint) return;
    shownHint = text;
    hintPatch.hint = text;
    ctx.ui.setMatchHud(hintPatch);
  }

  function pushFullHud(): void {
    if (!sim || !setup || !controls) return;
    const w = sim.world;
    const me = w.players[controls.controlled];
    shownSeconds = Math.ceil(w.timeLeft);
    shownStamina = Math.round(me.stamina * 40) / 40;
    shownControlled = controls.controlled;
    shownGolden = w.goldenGoal;
    ctx.ui.setMatchHud({
      homeName: setup.home.name,
      awayName: setup.away.name,
      homeColor: kits.home,
      awayColor: kits.away,
      homeScore: w.score[0],
      awayScore: w.score[1],
      timeLeft: shownSeconds,
      goldenGoal: shownGolden,
      stamina: shownStamina,
      charge: 0,
      controlledName: me.name,
      hint: shownHint,
      style: style.total,
      homeBank: w.rules === 'panna' ? w.bank[0] : null,
      awayBank: w.rules === 'panna' ? w.bank[1] : null,
      homeLeft: w.rules === 'lastman' ? w.targetGoals - w.score[0] : null,
      awayLeft: w.rules === 'lastman' ? w.targetGoals - w.score[1] : null,
    });
    shownBank = w.bank[0] * 1000 + w.bank[1];
  }

  /** Was it the user's own doing? With the whole team in hand everything their side does is. */
  function byUser(e: SimEvent): boolean {
    return e.team === 0 && (e.player === userIndex || (controls !== null && setup?.controlMode === 'team' && setup.teamSize > 1));
  }

  /** Count a trick, and say so. */
  function stylish(id: StyleId): void {
    const points = style.add(id, t.clock);
    if (points <= 0) return;
    ctx.ui.styleCall(STYLE[id].call, points, STYLE[id].size);
    stylePatch.style = style.total;
    ctx.ui.setMatchHud(stylePatch);
  }

  /** Tell the HUD only what changed since the last frame. */
  function syncHud(): void {
    if (!sim || !controls) return;
    const w = sim.world;
    const seconds = Math.ceil(w.timeLeft);
    if (seconds !== shownSeconds) {
      shownSeconds = seconds;
      timePatch.timeLeft = seconds;
      ctx.ui.setMatchHud(timePatch);
    }
    const me = w.players[controls.controlled];
    const stamina = Math.round(me.stamina * 40) / 40;
    if (stamina !== shownStamina) {
      shownStamina = stamina;
      staminaPatch.stamina = stamina;
      ctx.ui.setMatchHud(staminaPatch);
    }
    if (controls.controlled !== shownControlled) {
      shownControlled = controls.controlled;
      namePatch.controlledName = me.name;
      ctx.ui.setMatchHud(namePatch);
    }
    if (w.goldenGoal !== shownGolden) {
      shownGolden = w.goldenGoal;
      goldenPatch.goldenGoal = shownGolden;
      ctx.ui.setMatchHud(goldenPatch);
    }
    if (w.rules === 'panna') {
      const bank = w.bank[0] * 1000 + w.bank[1];
      if (bank !== shownBank) {
        shownBank = bank;
        bankPatch.homeBank = w.bank[0];
        bankPatch.awayBank = w.bank[1];
        ctx.ui.setMatchHud(bankPatch);
      }
    }
  }

  function beginIntro(): void {
    if (stage !== 'waiting' || !setup || !view || !controls) return;
    stage = 'intro';
    t.stage = 0;
    view.playIntro();
    shownHint = setup.rules === 'panna' || setup.rules === 'lastman' ? rulesGoal(setup.rules, sim?.world.targetGoals ?? setup.targetGoals) : `First to ${setup.targetGoals} wins`;
    pushFullHud();
    controls.refresh();
    const versus = setup.teamSize === 1 ? `${setup.home.name} vs ${setup.away.name}` : `${setup.home.name}  vs  ${setup.away.name}`;
    banner(setup.title, versus, FLOW.INTRO_TIME - 0.4);
  }

  function finish(forfeited: boolean): void {
    if (finished || !sim || !setup) return;
    finished = true;
    stage = 'done';
    const w = sim.world;
    const result: MatchResult = {
      fixtureId: setup.fixtureId,
      kind: setup.kind,
      won: !forfeited && w.score[0] > w.score[1],
      forfeited,
      goalsFor: w.score[0],
      goalsAgainst: w.score[1],
      playerGoals: sim.stats.goals[userIndex] ?? 0,
      playerAssists: sim.stats.assists[userIndex] ?? 0,
      rules: w.rules,
      style: style.total,
      beats: setup.controlMode === 'team' ? sumOf(sim.stats.beats, w.players) : (sim.stats.beats[userIndex] ?? 0),
      pannas: setup.controlMode === 'team' ? sumOf(sim.stats.pannas, w.players) : (sim.stats.pannas[userIndex] ?? 0),
      duration: Math.round(sim.stats.playTime),
    };
    ctx.finishMatch(result).catch((err) => console.error('[match] finishMatch failed', err));
  }

  function onForfeit(): void {
    if (!sim || finished) return;
    // After the final whistle the score stands: a forfeit can no longer throw the match away.
    if (stage === 'over') {
      finish(false);
      return;
    }
    sim.abort();
    finish(true);
  }

  function onGoal(e: SimEvent): void {
    if (!sim || !setup) return;
    const w = sim.world;
    scorePatch.homeScore = w.score[0];
    scorePatch.awayScore = w.score[1];
    ctx.ui.setMatchHud(scorePatch);
    const scorer = e.player >= 0 ? w.players[e.player].name : 'Own goal';
    const assist = e.other >= 0 ? ` · assist ${w.players[e.other].name}` : '';
    const line = `${w.score[0]} - ${w.score[1]}`;
    const fancy = byUser(e) && t.clock - t.beat < FLOW.FANCY_GOAL;
    const how = fancy && beatValue === 3 ? ' · after a nutmeg' : '';
    // Panna Rules: what the goal paid out.
    const paid = w.rules === 'panna' ? ` · +${e.value}` : '';
    if (w.rules === 'lastman') {
      leftPatch.homeLeft = w.targetGoals - w.score[0];
      leftPatch.awayLeft = w.targetGoals - w.score[1];
      ctx.ui.setMatchHud(leftPatch);
    }
    if (e.team === 0) {
      sfx('goal');
      sfx('crowd_cheer');
      if (e.value > 1) sfx('bank');
      if (fancy) stylish('fancyGoal');
      banner('GOAL!', `${scorer}${assist}${how}${paid}  ·  ${line}`, 2.0);
    } else {
      sfx('concede');
      banner(`${setup.away.name} score`, `${scorer}${paid}  ·  ${line}`, 2.0);
    }
  }

  function onSimEvent(e: SimEvent): void {
    if (!sim || !setup) return;
    switch (e.type) {
      case 'whistle':
        sfx('whistle');
        if (lesson >= 0) {
          setHint(lessons[lesson]);
        } else if (t.hint === 0 && setup.teamSize > 1) {
          setHint(setup.controlMode === 'team' ? 'You control whoever is on the ball' : 'No ball? Tap Pass to call for it');
        } else if (!sim.world.goldenGoal) {
          setHint(null);
        }
        break;
      case 'pass':
        sfx('pass', 0.6 + e.value * 0.4);
        break;
      case 'shot':
        sfx('kick', 0.7 + e.value * 0.3, e.skill === 'powershot' ? 0.78 : e.skill === 'curveshot' ? 1.12 : 1);
        if (e.trick !== null && byUser(e)) {
          stylish(e.trick);
          t.beat = t.clock;
          beatValue = 0;
        }
        break;
      case 'trap':
        if (e.value > 0.35) sfx('pass', 0.3 + e.value * 0.3, 1.3);
        break;
      case 'block':
        sfx('bounce', 0.5 + e.value * 0.5, 0.85);
        break;
      case 'bounce':
      case 'wall':
        if (t.clock - t.lastBounce >= FLOW.BOUNCE_GAP) {
          t.lastBounce = t.clock;
          sfx('bounce', 0.25 + e.value * 0.65, e.type === 'wall' ? 0.8 : 1);
        }
        break;
      case 'post':
        sfx('post', 0.6 + e.value * 0.4);
        break;
      case 'tackle':
        sfx('tackle', 0.45);
        break;
      case 'tackleWon':
        sfx('tackle', 1, 1.15);
        break;
      case 'skill':
        sfx('skill');
        if (e.skill !== null && byUser(e)) stylish(e.skill);
        break;
      case 'nutmeg':
      case 'airbeat':
        // The cheer waits until the ball is collected behind them: see 'beat'.
        sfx('skill');
        break;
      case 'burst':
        sfx('skill', 0.5, 1.25);
        break;
      case 'juggle':
        sfx('juggle', 0.7);
        break;
      case 'beat':
        sfx('beat', e.value >= 3 ? 1 : e.value === 2 ? 0.85 : 0.55);
        if (e.value >= 3) sfx('crowd_cheer', 0.6, 1.1);
        if (byUser(e)) {
          stylish(e.value >= 3 ? 'panna' : e.value === 2 ? 'air' : 'beat');
          t.beat = t.clock;
          beatValue = e.value;
        }
        break;
      case 'out':
        if (e.value > 0) setHint(`${sim.world.players[e.player].name} walks off: ${e.value} to go`);
        break;
      case 'wallPass':
        // Only one that went round somebody is worth a cheer.
        if (e.other < 0) break;
        if (byUser(e)) stylish('onetwo');
        break;
      case 'stun':
        if (e.value >= 1) sfx('tackle', 0.9, 0.7);
        break;
      case 'goal':
        onGoal(e);
        break;
      case 'golden':
        sfx('whistle', 0.9, 1.1);
        banner('GOLDEN GOAL', 'Next goal wins', 1.8);
        setHint('Golden goal: next goal wins');
        break;
      case 'dropBall':
        sfx('whistle', 0.5, 1.25);
        break;
      case 'end': {
        if (finished) break;
        stage = 'over';
        t.stage = 0;
        const w = sim.world;
        sfx('whistle_end');
        if (e.team === 0) sfx('crowd_cheer');
        setHint(null);
        banner('FULL TIME', `${setup.home.name} ${w.score[0]} - ${w.score[1]} ${setup.away.name}`, FLOW.END_DELAY - 0.3);
        break;
      }
      default:
        break;
    }
  }

  function teardown(): void {
    offForfeit?.();
    offEntered?.();
    offForfeit = null;
    offEntered = null;
    controls?.dispose();
    view?.dispose();
    controls = null;
    view = null;
    sim = null;
    setup = null;
    stage = 'done';
  }

  return {
    id: 'match',
    scene,
    camera,

    enter(params: MatchSetup): void {
      teardown();
      setup = params;
      const teamSize = params.teamSize;
      sim = createMatchSim({
        pitch: pitchFor(params.venue, teamSize),
        teamSize,
        targetGoals: params.targetGoals,
        rules: params.rules,
        timeLimit: params.timeLimit,
        home: params.home,
        away: params.away,
      });
      // Browser playtests stage their scenes with it (scripts/qa/browser-harness.js).
      if (typeof window !== 'undefined' && import.meta.env && import.meta.env.DEV) (window as unknown as Record<string, unknown>).__kbMatch = sim;
      const mateLevel = clamp(params.difficulty + FLOW.MATE_AI_BONUS, FLOW.MATE_AI_MIN, FLOW.MATE_AI_MAX);
      sim.setBrain(0, createAi({ team: 0, difficulty: mateLevel }));
      sim.setBrain(1, createAi({ team: 1, difficulty: clamp(params.difficulty, 0, 1), ease: params.ease }));

      kits = pickKits(params.home.color, params.away.color);
      view = createMatchView(ctx, scene, camera, params, sim, kits);
      // A duel has nobody to switch to: it always plays as 'player'.
      controls = createMatchControls(ctx, sim, teamSize === 1 ? 'player' : params.controlMode);

      userIndex = Math.max(0, sim.world.players.findIndex((p) => p.isUser));
      stage = 'waiting';
      t.stage = 0;
      t.wait = 0;
      t.acc = 0;
      finished = false;
      t.clock = 0;
      t.lastBounce = -1;
      t.beat = -99;
      beatValue = 0;
      style = createStyleCounter();
      shownBank = -1;
      t.hint = 0;
      lesson = ctx.state.stats.matches < FLOW.TEACH_MATCHES ? 0 : -1;
      lessons = ctx.state.stats.matches === 0 ? BASICS : ctx.state.stats.matches === 1 ? STREET : ONE_ON_ONE;
      shownSeconds = -1;
      shownStamina = -1;
      shownControlled = -1;
      shownGolden = false;
      shownHint = null;

      offForfeit = ctx.events.on('match:forfeit', onForfeit);
      offEntered = ctx.events.on('scene:entered', (e) => {
        if (e.id === 'match') beginIntro();
      });

      // Pose everything for the frames drawn during the fade-in.
      view.update(0, 1, controls.controlled, -1);
    },

    exit(): void {
      teardown();
    },

    update(dt: number): void {
      if (!sim || !view || !controls || !setup) return;
      t.clock += dt;
      const blocking = ctx.ui.isBlocking();

      if (stage === 'waiting') {
        t.wait += dt;
        if (t.wait >= FLOW.ENTER_WAIT) beginIntro();
      }
      if (!blocking) {
        if (stage === 'intro') {
          t.stage += dt;
          if (t.stage >= FLOW.INTRO_TIME) {
            stage = 'live';
            sim.start();
          }
        } else if (stage === 'over') {
          t.stage += dt;
          if (t.stage >= FLOW.END_DELAY) finish(false);
        }
      }

      const running = !blocking && (stage === 'live' || stage === 'over');
      const inPlay = running && stage === 'live' && sim.world.phase === 'play';
      controls.update(dt, inPlay);

      if (running) {
        t.acc += dt;
        let steps = 0;
        while (t.acc >= TUNE.STEP && steps < FLOW.MAX_STEPS) {
          view.snapshot();
          sim.step();
          t.acc -= TUNE.STEP;
          steps++;
        }
        if (t.acc > TUNE.STEP) t.acc = TUNE.STEP;
        const count = sim.eventCount;
        for (let i = 0; i < count; i++) {
          const e = sim.events[i];
          view.onEvent(e);
          onSimEvent(e);
        }
        sim.clearEvents();

        if (inPlay && shownHint !== null && !sim.world.goldenGoal) {
          t.hint += dt;
          if (t.hint >= FLOW.HINT_TIME) {
            if (lesson >= 0 && ++lesson < lessons.length) {
              t.hint = 0;
              setHint(lessons[lesson]);
            } else {
              lesson = -1;
              setHint(null);
            }
          }
        }
      }

      view.update(dt, t.acc / TUNE.STEP, controls.controlled, controls.passTarget);
      if (stage !== 'waiting') syncHud();
    },
  };
}
