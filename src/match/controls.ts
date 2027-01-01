/**
 * KAKI BOLA — match controls. Owned by the Match Systems engineer (Gameplay).
 *
 * Turns the user's stick and buttons into the PlayerIntent of whichever player they
 * drive (sim.humanIntent), decides who that is in each control mode, and keeps the
 * on-screen buttons labelled for what they will do right now.
 *
 *   With the ball     Pass = pass to the teammate the stick points at
 *                     Shoot = hold to charge, release to shoot; the stick picks the corner
 *                     Skill = the driven player's first skill move
 *   Without the ball  Shoot = tackle
 *                     Pass = call for the ball ('player' mode) or switch player ('team' mode)
 *   Sprint            held = sprint
 */
import type { ButtonConfig, ControlMode, GameContext, MatchHud, SkillId } from '../core/contracts';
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
  /** 'team' mode: switch to a teammate only when they are this much nearer the ball, for this long. */
  SWITCH_MARGIN: 2.2,
  SWITCH_DELAY: 0.3,
  /** ...and not for this long after a manual switch. */
  SWITCH_HOLD: 1.6,
  /** Steps of the cooldown sweep and the charge bar (fewer UI updates). */
  COOLDOWN_STEPS: 24,
  CHARGE_STEPS: 24,
} as const;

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
  const anySkill = mode === 'player' ? players[userIndex].skills.length > 0 : mine.some((p) => p.skills.length > 0);

  let controlled = userIndex;
  let passTarget = -1;
  let charging = false;
  let charge = 0;
  let shownCharge = -1;
  let actionAge = 0;
  let switchHold = 0;
  let nearerFor = 0;
  let buttonKey = -1;

  // Reused action objects: a button press allocates nothing.
  const passAction: { type: 'pass'; targetId: string | null } = { type: 'pass', targetId: null };
  const shootAction: { type: 'shoot'; power: number; aimZ: number } = { type: 'shoot', power: 0, aimZ: 0 };
  const tackleAction: { type: 'tackle' } = { type: 'tackle' };
  const skillAction: { type: 'skill'; id: SkillId } = { type: 'skill', id: 'stepover' };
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
  }

  function queue(action: NonNullable<typeof intent.action>): void {
    intent.action = action;
    actionAge = 0;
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

  function pushButtons(force: boolean): void {
    const me = players[controlled];
    const hasBall = me.hasBall;
    const skillId: SkillId | null = me.skills.length > 0 ? me.skills[0] : null;
    const total = skillId ? SKILLS[skillId].cooldown : 1;
    const cooldown = skillId ? Math.ceil(clamp01(me.skillCooldown / total) * CONTROLS.COOLDOWN_STEPS) : 0;
    const skillReady = skillId !== null && hasBall && cooldown === 0;
    // The skill is fixed per player, so the player index stands for it in the key.
    const key = (((controlled * 2 + (hasBall ? 1 : 0)) * 64 + cooldown) * 2 + (skillReady ? 1 : 0)) * 2 + (me.winded ? 1 : 0);
    if (!force && key === buttonKey) return;
    buttonKey = key;
    const cfg: ButtonConfig = {
      pass: {
        label: hasBall ? 'Pass' : mode === 'player' ? 'Call' : 'Switch',
        visible: true,
        enabled: hasBall || mine.length > 1,
      },
      shoot: { label: hasBall ? 'Shoot' : 'Tackle', visible: true, enabled: true },
      skill: {
        label: skillId ? SKILLS[skillId].name : 'Skill',
        visible: anySkill,
        enabled: skillReady,
        cooldown: cooldown / CONTROLS.COOLDOWN_STEPS,
      },
      sprint: { label: 'Sprint', visible: true, enabled: !me.winded },
    };
    ctx.ui.configureButtons(cfg);
  }

  return {
    get controlled() {
      return controlled;
    },
    get passTarget() {
      return passTarget;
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
        passTarget = -1;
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
        if (actionAge > CONTROLS.BUFFER_TIME) intent.action = null;
      }

      passTarget = me.hasBall ? choosePassTarget(me, sx, sz) : -1;

      const pass = input.button('pass');
      const shoot = input.button('shoot');
      const skill = input.button('skill');

      if (pass.pressed) {
        if (me.hasBall) {
          passAction.targetId = passTarget >= 0 ? players[passTarget].id : null;
          queue(passAction);
        } else if (mode === 'player') {
          sim.callForBall(controlled);
        } else {
          manualSwitch();
        }
      }

      if (me.hasBall) {
        if (shoot.pressed) {
          charging = true;
          charge = 0;
        }
        if (charging) {
          charge = clamp01(shoot.heldTime / CONTROLS.CHARGE_TIME);
          // Released (a tap shorter than a frame reports its release on the next frame).
          if (!shoot.pressed && (shoot.released || !shoot.down)) {
            shootAction.power = CONTROLS.TAP_POWER + (1 - CONTROLS.TAP_POWER) * charge;
            shootAction.aimZ = chooseAim(me, sz);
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

      if (skill.pressed && me.hasBall && me.skills.length > 0) {
        skillAction.id = me.skills[0];
        queue(skillAction);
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
      // Hand the buttons back as we found them, for whichever scene comes next.
      ctx.ui.configureButtons({
        pass: { label: 'Pass', visible: true, enabled: true, cooldown: 0 },
        shoot: { label: 'Shoot', visible: true, enabled: true, cooldown: 0 },
        skill: { label: 'Skill', visible: true, enabled: true, cooldown: 0 },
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
