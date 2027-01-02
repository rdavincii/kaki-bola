/**
 * KAKI BOLA — match controls. Owned by the Match Systems engineer (Gameplay).
 *
 * Turns the user's stick and buttons into the PlayerIntent of whichever player they
 * drive (sim.humanIntent), decides who that is in each control mode, and keeps the
 * on-screen buttons labelled for what they will do right now.
 *
 * The layout is the classic one of mobile football games: a stick on the left, and SPRINT,
 * PASS, SHOOT and a SKILL MOVE stick under the right thumb.
 *
 *   With the ball     Pass    tap = pass to the teammate the stick points at
 *                             swipe up = through ball into the space ahead of them
 *                             When it lights up WALL, a tap is a one-two with the wall
 *                     Shoot   hold to charge, release to shoot; the stick picks the corner
 *                             swipe up = chip shot, or a lob to a teammate when far from goal
 *                             swipe sideways = curve shot, swipe down = power shot (once learned)
 *                     Skill   draw a pattern and let go (src/data/moves.ts); a plain tap = the
 *                             favourite move. Every known move is there, each with its own cooldown
 *                             When the stick lights up NUTMEG, a tap (or up, then down) is that
 *                             held still = street stance; a pattern from there works as always
 *   Without the ball  Shoot   tackle
 *                     Pass    call for the ball ('player' mode) or switch player ('team' mode)
 *                     Skill   held = pressure: run at the ball without steering
 *   Sprint            held = sprint
 */
import type { ButtonConfig, ControlMode, GameContext, MatchHud, MoveId, SwipeDir } from '../core/contracts';
import { CAST } from '../data/cast';
import { MOVES, MOVE_IDS, isBasicMove, readPattern } from '../data/moves';
import type { MoveSide } from '../data/moves';
import { SKILLS } from '../data/skills';
import type { MatchSim, SimPlayer } from './sim';

export const CONTROLS = {
  /** Seconds of holding Shoot for a full-power shot. */
  CHARGE_TIME: 0.75,
  /** Power of a quick tap. */
  TAP_POWER: 0.38,
  /** The stick's sideways push that starts to pick a corner, and the push that picks it fully. */
  AIM_DEADZONE: 0.3,
  /** How far toward the post a full push aims, as a fraction of the goal's half width. */
  AIM_REACH: 0.74,
  /** Below this stick length the facing is used to choose a pass target. */
  PASS_STICK_MIN: 0.25,
  /** A press the player cannot act on yet (still locked in a kick) is kept this long. */
  BUFFER_TIME: 0.22,
  /** ...and a skill move a little longer, so one can be drawn while the last is still going. */
  MOVE_BUFFER_TIME: 0.6,
  /** Swipe up on Shoot: a chip from this close to goal, a lob to a teammate from further out. */
  CHIP_RANGE: 8.5,
  /** Pressure runs at the spot this far on the goal side of a ball an opponent has. */
  PRESS_GOAL_SIDE: 0.35,
  /** The NUTMEG offer stays up this long after the moment has gone, so it does not flicker. */
  LIT_TIME: 0.25,
  /** The same for WALL on the Pass button. */
  WALL_LIT_TIME: 0.15,
  /** The skill stick held still this long is the street stance. Patterns are longer, but the thumb is on its way by then. */
  STANCE_HOLD: 0.18,
  /** Still means pushed no further than this; a thumb that rests further out takes the longer time. */
  STANCE_STILL: 0.35,
  STANCE_HOLD_OUT: 0.4,
  /** Let go this soon and it was a tap after all. */
  STANCE_TAP: 0.28,
  /** How long the name of a move stays above the buttons. */
  NOTE_TIME: 1.3,
  /** 'team' mode: switch to a teammate only when they are this much nearer the ball, for this long. */
  SWITCH_MARGIN: 2.2,
  SWITCH_DELAY: 0.3,
  /** ...and not for this long after a manual switch. */
  SWITCH_HOLD: 1.6,
  /** Steps of the charge bar (fewer UI updates). */
  CHARGE_STEPS: 24,
} as const;

const NUTMEG = MOVE_IDS.indexOf('nutmeg');

export interface MatchControls {
  /** Index into world.players of the player the user drives right now. */
  readonly controlled: number;
  /** Index of the teammate a pass would go to right now, or -1. */
  readonly passTarget: number;
  /** Shot charge, 0..1. */
  readonly charge: number;
  /**
   * Read the input and write sim.humanIntent. Call once a frame before stepping the sim.
   * `live` is false while play is frozen (intro, goal, a modal on screen): input is ignored.
   */
  update(dt: number, live: boolean): void;
  /** Push the button labels again (the UI resets them when the HUD is shown). */
  refresh(): void;
  dispose(): void;
}

export function createMatchControls(ctx: GameContext, sim: MatchSim, mode: ControlMode): MatchControls {
  const world = sim.world;
  const players = world.players;
  const ball = world.ball;
  const pitch = world.pitch;
  const intent = sim.humanIntent;
  const input = ctx.input;

  const mine: SimPlayer[] = players.filter((p) => p.team === 0);
  const userIndex = Math.max(0, players.findIndex((p) => p.isUser));

  let controlled = userIndex;
  let passTarget = -1;
  let charging = false;
  let charge = 0;
  let shownCharge = -1;
  let actionAge = 0;
  let switchHold = 0;
  let nearerFor = 0;
  let buttonKey = -1;
  /** Pass is held with the ball: a release passes, a swipe up plays it through. */
  let passArmed = false;
  /** The skill stick went down while on the ball: its pattern counts. */
  let drawing = false;
  let drawn = -1;
  let noteFor = 0;
  let noteShown = false;
  /** The stick offers the nutmeg, and keeps offering it this much longer. */
  let lit = false;
  let litFor = 0;
  /** The Pass button offers the one-two with the wall. */
  let wallOn = false;
  let wallFor = 0;
  /** The skill stick is held still: the street stance, until it is let go. */
  let stance = false;
  let worn = false;
  let bufferTime: number = CONTROLS.BUFFER_TIME;
  const read: { side: MoveSide } = { side: 0 };

  // Reused action objects: a button press allocates nothing.
  const passAction: { type: 'pass'; targetId: string | null; style: 'ground' | 'through' | 'lob' | 'wall' } = {
    type: 'pass',
    targetId: null,
    style: 'ground',
  };
  const shootAction: { type: 'shoot'; power: number; aimZ: number; chip: boolean } = { type: 'shoot', power: 0, aimZ: 0, chip: false };
  const tackleAction: { type: 'tackle' } = { type: 'tackle' };
  const skillAction: { type: 'skill'; id: MoveId; side: MoveSide } = { type: 'skill', id: 'lanechange', side: 0 };
  const chargeHud: Partial<MatchHud> = { charge: 0 };

  sim.setHuman(controlled);

  function setControlled(index: number): void {
    if (index === controlled) return;
    controlled = index;
    sim.setHuman(index);
    intent.action = null;
    charging = false;
    charge = 0;
    nearerFor = 0;
    passArmed = false;
    drawing = false;
    stance = false;
    intent.stance = false;
  }

  function queue(action: NonNullable<typeof intent.action>, keep: number = CONTROLS.BUFFER_TIME): void {
    intent.action = action;
    actionAge = 0;
    bufferTime = keep;
  }

  function pass(style: 'ground' | 'through' | 'lob' | 'wall'): void {
    passAction.targetId = passTarget >= 0 ? players[passTarget].id : null;
    passAction.style = style;
    queue(passAction);
  }

  /* ---------------- skill moves ---------------- */

  function note(text: string, ok: boolean): void {
    noteShown = true;
    noteFor = CONTROLS.NOTE_TIME;
    ctx.ui.configureButtons({ skill: { note: { text, ok } } });
  }

  function clearNote(): void {
    if (!noteShown) return;
    noteShown = false;
    noteFor = 0;
    ctx.ui.configureButtons({ skill: { note: null } });
  }

  function knows(me: SimPlayer, id: MoveId): boolean {
    return isBasicMove(id) || me.skills.includes(id);
  }

  /** Say what stands in the way of a move, or its name. True when it can be done now. */
  function announce(me: SimPlayer, id: MoveId): boolean {
    const name = MOVES[id].name;
    if (!knows(me, id)) {
      const teacher = isBasicMove(id) ? undefined : CAST[SKILLS[id].teacherId]?.name;
      note(me.isUser && teacher ? `${name}: learn it from ${teacher}` : `${me.name} does not know the ${name}`, false);
      return false;
    }
    const wait = me.moveCooldown[MOVE_IDS.indexOf(id)];
    // A move that is nearly ready is let through: the press is kept until it is.
    if (wait > CONTROLS.MOVE_BUFFER_TIME) {
      note(`${name}: ready in ${Math.ceil(wait)}`, false);
      return false;
    }
    note(name, true);
    return true;
  }

  function doMove(me: SimPlayer, id: MoveId, side: MoveSide): boolean {
    if (!announce(me, id)) return false;
    skillAction.id = id;
    skillAction.side = side;
    queue(skillAction, CONTROLS.MOVE_BUFFER_TIME);
    return true;
  }

  /** The move of a pattern. Up, then down is a drag back for someone who has not learned the nutmeg. */
  function patternMove(me: SimPlayer): MoveId | null {
    const id = readPattern(input.skillPattern, read);
    return id === 'nutmeg' && !knows(me, id) ? 'dragback' : id;
  }

  /** A tap on the skill stick: the move it is lit for, the favourite stick move, or a hop away from the nearest opponent. */
  function tapMove(me: SimPlayer): void {
    if (lit) {
      doMove(me, 'nutmeg', 0);
      return;
    }
    for (const id of me.skills) {
      if (MOVES[id].on === 'stick' && !MOVES[id].prompted && me.moveCooldown[MOVE_IDS.indexOf(id)] <= 0) {
        doMove(me, id, 0);
        return;
      }
    }
    let side: MoveSide = 1;
    let nearest = Infinity;
    for (const q of players) {
      if (q.team === 0) continue;
      const dx = q.x - me.x;
      const dz = q.z - me.z;
      const d = hyp(dx, dz);
      if (d >= nearest) continue;
      nearest = d;
      // Right of the facing (x, z) is (-z, x).
      side = -dx * Math.cos(me.facing) + dz * Math.sin(me.facing) > 0 ? -1 : 1;
    }
    doMove(me, 'lanechange', side);
  }

  /** The skill stick is down and no pattern is drawn yet: resting there is the street stance. */
  function holdStill(me: SimPlayer, heldTime: number): void {
    if (!stance) {
      if (me.activeSkill !== null) return;
      if (heldTime < (input.skillPattern.push < CONTROLS.STANCE_STILL ? CONTROLS.STANCE_HOLD : CONTROLS.STANCE_HOLD_OUT)) return;
      stance = true;
      worn = false;
      note('Street stance', true);
    } else if (!worn && me.stance && me.shield <= 0) {
      worn = true;
      note('They have read it, move!', false);
    }
  }

  /** Pressure: where to run to close the ball down. */
  function pressTarget(): void {
    const me = players[controlled];
    let tx = ball.x + ball.vx * 0.2;
    let tz = ball.z + ball.vz * 0.2;
    if (ball.owner >= 0) {
      const ownX = -world.attackSign[0] * pitch.halfLength;
      const d = Math.max(0.5, hyp(ownX - tx, tz));
      tx += ((ownX - tx) / d) * CONTROLS.PRESS_GOAL_SIDE;
      tz += (-tz / d) * CONTROLS.PRESS_GOAL_SIDE;
    }
    const dx = tx - me.x;
    const dz = tz - me.z;
    const d = hyp(dx, dz);
    if (d < 0.05) {
      intent.moveX = 0;
      intent.moveZ = 0;
      return;
    }
    intent.moveX = dx / d;
    intent.moveZ = dz / d;
  }

  function reportCharge(): void {
    const q = Math.round(charge * CONTROLS.CHARGE_STEPS) / CONTROLS.CHARGE_STEPS;
    if (q === shownCharge) return;
    shownCharge = q;
    chargeHud.charge = q;
    ctx.ui.setMatchHud(chargeHud);
  }

  /** Distance from the ball (a quarter of a second ahead) to a player. */
  function ballDistance(p: SimPlayer): number {
    return hyp(ball.x + ball.vx * 0.25 - p.x, ball.z + ball.vz * 0.25 - p.z);
  }

  /** 'team' mode: on the ball, else the receiver of a pass in flight, else nearest the ball. */
  function chooseControlled(dt: number): void {
    if (mode !== 'team' || mine.length < 2) return;
    if (ball.owner >= 0 && players[ball.owner].team === 0) {
      setControlled(ball.owner);
      return;
    }
    if (ball.owner < 0 && ball.passTargetId !== null && ball.lastTouchTeam === 0) {
      for (let i = 0; i < mine.length; i++) {
        if (mine[i].id === ball.passTargetId) {
          setControlled(mine[i].index);
          return;
        }
      }
    }
    if (switchHold > 0) {
      switchHold -= dt;
      return;
    }
    let best = players[controlled];
    let bestD = ballDistance(best) - CONTROLS.SWITCH_MARGIN;
    for (let i = 0; i < mine.length; i++) {
      const d = ballDistance(mine[i]);
      if (d < bestD) {
        best = mine[i];
        bestD = d;
      }
    }
    if (best.index === controlled) {
      nearerFor = 0;
      return;
    }
    nearerFor += dt;
    if (nearerFor >= CONTROLS.SWITCH_DELAY) setControlled(best.index);
  }

  /** Pass pressed without the ball in 'team' mode: hand over to the next teammate nearest the ball. */
  function manualSwitch(): void {
    let best: SimPlayer | null = null;
    let bestD = Infinity;
    for (const p of mine) {
      if (p.index === controlled) continue;
      const d = ballDistance(p);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    if (best) {
      setControlled(best.index);
      switchHold = CONTROLS.SWITCH_HOLD;
    }
  }

  /** The teammate best matched to the stick (or to the facing when the stick is at rest). */
  function choosePassTarget(me: SimPlayer, sx: number, sz: number): number {
    const len = hyp(sx, sz);
    let dx: number;
    let dz: number;
    const aimed = len >= CONTROLS.PASS_STICK_MIN;
    if (aimed) {
      dx = sx / len;
      dz = sz / len;
    } else {
      dx = Math.sin(me.facing);
      dz = Math.cos(me.facing);
    }
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < mine.length; i++) {
      const p = mine[i];
      if (p === me) continue;
      const tx = p.x - me.x;
      const tz = p.z - me.z;
      const d = hyp(tx, tz);
      if (d < 0.5) continue;
      const cos = (tx * dx + tz * dz) / d;
      // Direction first. Distance and a marker in the lane only break near ties.
      let score = cos * (aimed ? 1 : 0.5) - d * 0.012;
      let lane = 9;
      for (let j = 0; j < players.length; j++) {
        const q = players[j];
        if (q.team === 0) continue;
        const t = clamp01(((q.x - me.x) * tx + (q.z - me.z) * tz) / (d * d));
        const off = hyp(q.x - (me.x + tx * t), q.z - (me.z + tz * t));
        if (off < lane) lane = off;
      }
      score += Math.min(lane, 2) * 0.08;
      if (score > bestScore) {
        bestScore = score;
        best = p.index;
      }
    }
    return best;
  }

  /** Where on the goal line a shot is aimed: the stick picks the side, with gentle help. */
  function chooseAim(me: SimPlayer, sz: number): number {
    const ghw = pitch.goalHalfWidth;
    if (Math.abs(sz) >= CONTROLS.AIM_DEADZONE) {
      const push = clamp01((Math.abs(sz) - CONTROLS.AIM_DEADZONE) / (0.85 - CONTROLS.AIM_DEADZONE));
      return Math.sign(sz) * (0.25 + 0.75 * push) * CONTROLS.AIM_REACH * ghw;
    }
    // No side asked for: pick the most open of three targets, the middle when in doubt.
    const goalX = world.attackSign[0] * pitch.halfLength;
    let bestZ = 0;
    let bestClear = -1;
    for (let k = 0; k < 3; k++) {
      const z = k === 0 ? 0 : (k === 1 ? -1 : 1) * ghw * 0.55;
      const tx = goalX - me.x;
      const tz = z - me.z;
      const len2 = tx * tx + tz * tz;
      let clear = 3;
      for (let j = 0; j < players.length; j++) {
        const q = players[j];
        if (q.team === 0) continue;
        const t = len2 > 0.01 ? ((q.x - me.x) * tx + (q.z - me.z) * tz) / len2 : 0;
        if (t <= 0.02 || t > 1) continue;
        const off = hyp(q.x - (me.x + tx * t), q.z - (me.z + tz * t));
        if (off < clear) clear = off;
      }
      if (k === 0) clear += 0.25;
      if (clear > bestClear) {
        bestClear = clear;
        bestZ = z;
      }
    }
    return bestZ;
  }

  /** A swipe on Shoot. False when that shot is not available: the charge goes on. */
  function swipeShot(me: SimPlayer, dir: SwipeDir, sz: number): boolean {
    if (dir === 'up') {
      const goalX = world.attackSign[0] * pitch.halfLength;
      if (passTarget >= 0 && hyp(goalX - me.x, me.z) > CONTROLS.CHIP_RANGE) {
        note('Lob', true);
        pass('lob');
      } else {
        note('Chip shot', true);
        shootAction.power = 0.5;
        shootAction.aimZ = chooseAim(me, sz);
        shootAction.chip = true;
        queue(shootAction);
      }
      return true;
    }
    return doMove(me, dir === 'down' ? 'powershot' : 'curveshot', 0);
  }

  function pushButtons(force: boolean): void {
    const me = players[controlled];
    const hasBall = me.hasBall;
    const key = (((controlled * 2 + (hasBall ? 1 : 0)) * 2 + (me.winded ? 1 : 0)) * 2 + (lit ? 1 : 0)) * 2 + (wallOn ? 1 : 0);
    if (!force && key === buttonKey) return;
    buttonKey = key;
    const cfg: ButtonConfig = {
      pass: {
        label: wallOn ? 'Wall' : hasBall ? 'Pass' : mode === 'player' ? 'Call' : 'Switch',
        visible: true,
        enabled: hasBall || mine.length > 1,
        lit: wallOn,
      },
      shoot: { label: hasBall ? 'Shoot' : 'Tackle', visible: true, enabled: true },
      skill: { label: lit ? 'Nutmeg' : hasBall ? 'Skill move' : 'Pressure', visible: true, enabled: true, stick: hasBall, lit },
      sprint: { label: 'Sprint', visible: true, enabled: !me.winded },
    };
    ctx.ui.configureButtons(cfg);
  }

  return {
    get controlled() {
      return controlled;
    },
    get passTarget() {
      return wallOn ? -1 : passTarget;
    },
    get charge() {
      return charge;
    },

    update(dt, live) {
      if (!live) {
        intent.moveX = 0;
        intent.moveZ = 0;
        intent.sprint = false;
        intent.action = null;
        charging = false;
        charge = 0;
        passArmed = false;
        drawing = false;
        lit = false;
        litFor = 0;
        wallOn = false;
        wallFor = 0;
        stance = false;
        intent.stance = false;
        passTarget = -1;
        clearNote();
        reportCharge();
        pushButtons(false);
        return;
      }

      chooseControlled(dt);
      const me = players[controlled];

      // Screen space to pitch space: the camera looks toward -Z, so stick up is -Z.
      const sx = input.moveX;
      const sz = -input.moveY;
      intent.moveX = sx;
      intent.moveZ = sz;
      intent.sprint = input.button('sprint').down;

      if (intent.action !== null) {
        actionAge += dt;
        if (actionAge > bufferTime) {
          // A nutmeg that found nobody in the way costs nothing; say why nothing happened.
          if (intent.action === skillAction && skillAction.id === 'nutmeg' && me.hasBall) note('Nobody to nutmeg', false);
          intent.action = null;
        }
      }

      if (me.hasBall && knows(me, 'nutmeg') && me.activeSkill === null && me.moveCooldown[NUTMEG] <= 0 && sim.nutmegTarget(controlled, sx, sz, false) >= 0) {
        litFor = CONTROLS.LIT_TIME;
      } else if (litFor > 0) litFor = me.hasBall ? litFor - dt : 0;
      lit = litFor > 0;

      if (me.hasBall && sim.wallPassOn(controlled, sx, sz)) wallFor = CONTROLS.WALL_LIT_TIME;
      else if (wallFor > 0) wallFor = me.hasBall ? wallFor - dt : 0;
      wallOn = wallFor > 0;

      passTarget = me.hasBall ? choosePassTarget(me, sx, sz) : -1;

      const passBtn = input.button('pass');
      const shoot = input.button('shoot');
      const skill = input.button('skill');

      if (!me.hasBall) passArmed = false;
      if (passBtn.pressed) {
        if (me.hasBall) {
          passArmed = true;
        } else if (mode === 'player') {
          sim.callForBall(controlled);
        } else {
          manualSwitch();
        }
      }
      if (passArmed) {
        if (passBtn.swipe === 'up') {
          pass('through');
          passArmed = false;
        } else if (!passBtn.pressed && (passBtn.released || !passBtn.down)) {
          pass(wallOn ? 'wall' : 'ground');
          passArmed = false;
        }
      }

      if (me.hasBall) {
        if (shoot.pressed) {
          charging = true;
          charge = 0;
        }
        if (charging) {
          charge = clamp01(shoot.heldTime / CONTROLS.CHARGE_TIME);
          if (shoot.swipe !== null && swipeShot(me, shoot.swipe, sz)) {
            charging = false;
            charge = 0;
          } else if (!shoot.pressed && (shoot.released || !shoot.down)) {
            // Released (a tap shorter than a frame reports its release on the next frame).
            shootAction.power = CONTROLS.TAP_POWER + (1 - CONTROLS.TAP_POWER) * charge;
            shootAction.aimZ = chooseAim(me, sz);
            shootAction.chip = false;
            queue(shootAction);
            charging = false;
            charge = 0;
          }
        }
      } else {
        // Lost the ball mid-charge: the shot is off. Without the ball, Shoot is a tackle.
        charging = false;
        charge = 0;
        if (shoot.pressed) queue(tackleAction);
      }

      if (skill.pressed) {
        drawing = me.hasBall;
        drawn = 0;
        stance = false;
      }
      if (drawing) {
        const pattern = input.skillPattern;
        if (!me.hasBall) {
          drawing = false;
        } else if (!skill.pressed && (skill.released || !skill.down)) {
          drawing = false;
          const id = patternMove(me);
          if (id !== null) doMove(me, id, read.side);
          // Letting go of the stance is not a tap, unless it was over before it began.
          else if (!stance || skill.heldTime < CONTROLS.STANCE_TAP) tapMove(me);
        } else if (pattern.count !== drawn) {
          // Name the move while it is being drawn.
          drawn = pattern.count;
          const id = patternMove(me);
          if (id !== null) announce(me, id);
        } else if (pattern.count === 0) {
          holdStill(me, skill.heldTime);
        }
      } else if (skill.down && !me.hasBall) {
        pressTarget();
      }
      stance = stance && drawing;
      intent.stance = stance;
      if (noteFor > 0 && !drawing) {
        noteFor -= dt;
        if (noteFor <= 0) clearNote();
      }

      reportCharge();
      pushButtons(false);
    },

    refresh() {
      shownCharge = -1;
      reportCharge();
      pushButtons(true);
    },

    dispose() {
      sim.setHuman(-1);
      intent.action = null;
      intent.stance = false;
      // Hand the buttons back as we found them, for whichever scene comes next.
      ctx.ui.configureButtons({
        pass: { label: 'Pass', visible: true, enabled: true, cooldown: 0, lit: false },
        shoot: { label: 'Shoot', visible: true, enabled: true, cooldown: 0 },
        skill: { label: 'Skill move', visible: true, enabled: true, cooldown: 0, stick: true, note: null, lit: false },
        sprint: { label: 'Sprint', visible: true, enabled: true, cooldown: 0 },
      });
      chargeHud.charge = 0;
      ctx.ui.setMatchHud(chargeHud);
    },
  };
}

/** Length of (x, z). Math.hypot allocates in V8; this runs every frame. */
function hyp(x: number, z: number): number {
  return Math.sqrt(x * x + z * z);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
