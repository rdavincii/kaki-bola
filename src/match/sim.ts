/**
 * KAKI BOLA — match simulation. Owned by the Match Systems engineer (Gameplay).
 *
 * Pure logic: no three.js, no DOM, no GameContext. It owns a MatchWorld and advances
 * it on a fixed 1/60 s step from one PlayerIntent per player. It runs headless in Node
 * (see scripts/match/simulate.ts).
 *
 * Who drives whom: a player with `human = true` reads `sim.humanIntent` (written by
 * controls.ts). Every other player is asked from the AiBrain of its team. The sim calls
 * `brain.reset` at every kickoff, `brain.beginFrame` once per tick and `brain.decide`
 * once per non-human player, only during the 'play' phase.
 *
 * Everything the view needs to react to (kicks, bounces, tackles, goals, whistles) is
 * pushed to `sim.events`; the owner drains it with `clearEvents()` once per frame.
 *
 * All tuning numbers live in TUNE below.
 */
import { BALL_RADIUS } from '../core/contracts';
import type { Attributes, MatchRules, MoveId, Position, SkillId, VenueId } from '../core/contracts';
import { MOVES, MOVE_IDS, isBasicMove } from '../data/moves';
import { PANNA_POINTS } from '../data/rules';
import { SKILLS } from '../data/skills';
import type { AiBrain, MBall, MPlayer, MatchWorld, PitchDims, PlayerAction, PlayerIntent } from './types';

/* ================================================================== */
/* TUNING — every number that shapes how a match plays                 */
/* ================================================================== */

export const TUNE = {
  /* ---- time ---- */
  /** Fixed simulation step, seconds. */
  STEP: 1 / 60,
  /** Players stand set for this long, then the whistle goes. */
  KICKOFF_DELAY: 1.1,
  /** Celebration between a goal and the next kickoff. */
  GOAL_PAUSE: 2.6,
  /** How long a call for the ball stays up in world.callerId. */
  CALL_TIME: 2.2,

  /* ---- pitch (3-a-side; pitchFor() scales it down for duels and 2v2) ---- */
  GOAL_HALF_WIDTH: 1.0,
  GOAL_HEIGHT: 1.25,
  GOAL_DEPTH: 1.1,
  POST_RADIUS: 0.07,
  DUEL_LENGTH_SCALE: 0.7,
  DUEL_WIDTH_SCALE: 0.8,
  DUEL_GOAL_SCALE: 0.88,
  PAIR_LENGTH_SCALE: 0.86,
  PAIR_WIDTH_SCALE: 0.9,

  /* ---- player movement ---- */
  PLAYER_RADIUS: 0.34,
  /** Two players cannot stand closer than this. */
  PLAYER_MIN_SEP: 0.62,
  /** ...except past someone beaten by a roulette or a nutmeg. */
  SLIP_SEP: 0.45,
  /** Jog speed = SPEED_BASE + SPEED_PER_PACE * pace/99, m/s. */
  SPEED_BASE: 4.0,
  SPEED_PER_PACE: 2.4,
  SPRINT_MULT: 1.32,
  /**
   * Momentum. true: speed builds up and runs out over a few steps, a run bends into a turn, and
   * turning right round takes a planted foot. false: the old model, the same push in every direction.
   */
  MOMENTUM: true,
  /** Push from standing and at sprint speed, m/s^2; in between it falls in a straight line. */
  ACCEL_START: 30,
  ACCEL_END: 12,
  /** Slowing down with the stick at rest, or to a slower speed. */
  BRAKE: 24,
  /** A share of all of this is left with the ball at the feet. */
  PUSH_WITH_BALL: 0.82,
  /** Sideways hold of the boots, m/s^2: how tightly a run bends. With the ball at dribbling 0 and 99. */
  GRIP: 32,
  GRIP_BALL_MIN: 0.85,
  GRIP_BALL_MAX: 1,
  /** Share of the speed aimed for while the run is a quarter turn off the stick. */
  TURN_SCRUB: 0.7,
  /** Sharper than this (cosine) and faster than this, a turn is a plant: brake, then push off. */
  PLANT_COS: -0.5,
  PIVOT_SPEED: 1.5,
  PLANT_DECEL: 42,
  PLANT_TURN_RATE: 7,
  /** Skill moves reach their speed at this rate instead of at once. */
  SKILL_ACCEL: 80,
  /** The old model, and the push out of a roulette. */
  ACCEL: 30,
  ACCEL_WITH_BALL: 25,
  ROULETTE_EXIT_TIME: 0.12,
  ROULETTE_EXIT_ACCEL: 40,
  /** Facing turn rates, rad/s. */
  TURN_RATE: 16,
  TURN_WITH_BALL_MIN: 9,
  TURN_WITH_BALL_MAX: 14,
  IDLE_TURN_RATE: 7,
  MOVE_DEADZONE: 0.08,
  /** Top speed on the ball, as a fraction, at dribbling 0 and 99. */
  DRIBBLE_SPEED_MIN: 0.86,
  DRIBBLE_SPEED_MAX: 0.96,
  /** Movement while locked in a kick animation. */
  LOCK_MOVE: 0.5,
  STUN_DECEL: 18,
  IDLE_DECEL: 14,

  /* ---- stamina ---- */
  /** Seconds of sprint from full, at stamina 0 and 99. */
  SPRINT_SECONDS_MIN: 5.5,
  SPRINT_SECONDS_MAX: 11,
  /** Recovery per second while jogging and while standing. */
  STAMINA_REC_MOVE: 0.07,
  STAMINA_REC_IDLE: 0.13,
  /** An emptied player cannot sprint again until stamina is back to this. */
  WINDED_UNTIL: 0.25,
  KICKOFF_STAMINA_BONUS: 0.25,

  /* ---- ball physics ---- */
  GRAVITY: 18,
  /** Rolling: speed -= (ROLL_DECEL + ROLL_DRAG * speed) * dt. */
  ROLL_DECEL: 4.2,
  ROLL_DRAG: 0.22,
  AIR_DRAG: 0.12,
  BOUNCE_REST: 0.55,
  BOUNCE_FRICTION: 0.86,
  /** Below this downward speed the ball stops bouncing and rolls. */
  BOUNCE_MIN_SPEED: 1.3,
  WALL_REST: 0.68,
  WALL_SLIDE: 0.94,
  POST_REST: 0.62,
  /** The ball moves at most this far per physics substep. */
  BALL_SUBSTEP_DIST: 0.14,
  BALL_MAX_SUBSTEPS: 5,
  NET_DRAG: 9,

  /* ---- possession and dribbling ---- */
  /** Ball distance ahead of the carrier's centre when under close control. */
  DRIBBLE_DIST: 0.46,
  /** Extra reach of each touch at full run, at dribbling 0. */
  DRIBBLE_LOOSE_RUN: 0.35,
  /** Extra reach while sprinting; good dribblers cut it by DRIBBLE_SPRINT_CTRL. */
  DRIBBLE_LOOSE_SPRINT: 0.55,
  DRIBBLE_SPRINT_CTRL: 0.7,
  /** Metres run per touch: this much, and more for every m/s. The running rig puts a boot to each. */
  TOUCH_STRIDE: 0.47,
  TOUCH_STRIDE_PER_SPEED: 0.28,
  /** How fast the ball catches up with the feet after a turn, 1/s. */
  DRIBBLE_RATE_MIN: 11,
  DRIBBLE_RATE_MAX: 22,
  /** A loose ball within this distance can be taken. */
  PICKUP_RADIUS: 0.72,
  /** ...if it is no higher than this. */
  PICKUP_HEIGHT: 0.95,
  /** A ball faster than this (relative) cannot be trapped: it deflects off the body. */
  CONTROL_SPEED: 13,
  CONTROL_SPEED_PER_DRIBBLING: 6,
  /** The intended receiver of a pass controls a much faster ball. */
  RECEIVE_BONUS: 1.7,
  BODY_RADIUS: 0.45,
  BODY_HEIGHT: 1.6,
  BLOCK_REST: 0.32,
  BLOCK_KEEP: 0.8,
  /** The kicker cannot touch the ball again for this long. */
  KICK_NO_TOUCH: 0.3,
  /** Where the ball starts relative to the kicker, along the kick direction. */
  KICK_OFFSET: 0.5,

  /* ---- passing ---- */
  /** A pass is weighted to arrive at about this speed. */
  PASS_ARRIVE_SPEED: 6.5,
  PASS_SPEED_MIN: 8.5,
  /** Hardest pass = PASS_SPEED_MAX + PASS_SPEED_PER_PASSING * passing/99. */
  PASS_SPEED_MAX: 12.5,
  PASS_SPEED_PER_PASSING: 5.5,
  /** A pass with no target, along the facing. */
  PASS_FREE_SPEED: 11.5,
  /** How much of the receiver's run is led. */
  PASS_LEAD: 0.9,
  /** Largest aiming error in radians at passing 0 (none at 99). */
  PASS_SCATTER: 0.1,
  /** Extra error when passing behind the facing, up to this factor. */
  PASS_TURN_PENALTY: 0.8,
  PASS_LOCK: 0.16,
  /** A through ball is played this far ahead of the runner, and arrives this slow. */
  THROUGH_LEAD: 3.6,
  THROUGH_ARRIVE_SPEED: 4,
  /** A lob lands this far ahead of its target and clears heads by rising this high. */
  LOB_LEAD: 2.2,
  LOB_APEX: 2.1,
  LOB_SPEED_MAX: 12,
  /** Aiming error of a lob in metres at the landing spot, at passing 0. */
  LOB_SCATTER: 0.9,

  /* ---- wall pass: a one-two with the wall ---- */
  /**
   * On when the stick points within WALL_COS (40 degrees) of straight at a wall less than WALL_NEAR
   * metres away and no teammate stands within WALL_MATE_COS (45 degrees) of the stick.
   */
  WALL_NEAR: 3,
  WALL_COS: 0.766,
  WALL_MATE_COS: 0.707,
  /** Pace of the ball; from far out it takes more, up to WALL_PACE_MAX, to come back rolling at WALL_ARRIVE. */
  WALL_PACE: 9,
  WALL_PACE_MAX: 11.5,
  WALL_ARRIVE: 1.8,
  /** It comes back this far ahead along the wall, further for a runner at speed. In a corner less will do, down to the last. */
  WALL_AHEAD: 3,
  WALL_AHEAD_MAX: 4.2,
  WALL_AHEAD_MIN: 1.5,
  /** With an opponent in the way it comes back this far behind them, but never further away than WALL_BEHIND_MAX. */
  WALL_BEHIND: 1.5,
  WALL_BEHIND_MAX: 5,
  /** The passer runs past them at this distance. */
  WALL_WIDE: 0.85,
  /** ...and this share of the way from the wall to the passer, but at least so many metres off it. */
  WALL_OUT: 0.7,
  WALL_OUT_MIN: 0.55,
  /** The ball keeps at least this far from the goal mouth, post included. */
  WALL_GOAL_GAP: 0.35,
  /** Aiming error, as a share of an ordinary pass. */
  WALL_SCATTER: 0.5,
  /** The passer runs to meet it for this long at the most. */
  WALL_RUN_TIME: 1.7,

  /* ---- shooting ---- */
  /** Full-power shot speed = SHOT_SPEED_BASE + SHOT_SPEED_PER_SHOOTING * shooting/99. */
  SHOT_SPEED_BASE: 15,
  SHOT_SPEED_PER_SHOOTING: 7,
  /** Speed of a power-0 shot as a fraction of full. */
  SHOT_MIN_FRAC: 0.55,
  /** Largest aiming error in radians at shooting 0 and full power (none at 99). */
  SHOT_SCATTER: 0.3,
  /** Scatter multiplier at power 0 and power 1. */
  SHOT_SCATTER_SOFT: 0.6,
  SHOT_SCATTER_HARD: 1.25,
  /** Extra scatter when shooting against the facing, and when sprinting. */
  SHOT_TURN_PENALTY: 1.0,
  SHOT_SPRINT_PENALTY: 0.3,
  /**
   * Range: inside SHOT_RANGE_FREE metres of the target a shot is as accurate as the shooter;
   * every metre beyond adds this fraction of scatter. It is what makes a punt from halfway
   * a gamble and working the ball closer worth it.
   */
  SHOT_RANGE_FREE: 6,
  SHOT_RANGE_PENALTY: 0.12,
  /** Upward speed of a full-power shot. Shots stay under the bar. */
  SHOT_LOFT: 2.2,
  SHOT_LOCK: 0.26,
  /** A chip: rises this high, drops just behind the line, misses by this much at shooting 0. */
  CHIP_APEX: 2.7,
  CHIP_BEHIND: 0.25,
  /** Closer than CHIP_NEAR it lands this far in front of the line instead. */
  CHIP_NEAR: 3,
  CHIP_SHORT: 0.15,
  CHIP_SCATTER: 0.55,

  /* ---- tackling ---- */
  LUNGE_TIME: 0.2,
  LUNGE_SPEED: 8.5,
  /** Reach from the tackler's leading foot to the ball. */
  TACKLE_FOOT: 0.35,
  TACKLE_REACH: 0.8,
  /** The lunge homes on a ball within this range and this cone of the facing. */
  TACKLE_ASSIST_RANGE: 2.4,
  TACKLE_ASSIST_COS: 0.2,
  /** Chance = BASE + SWING * (defending - dribbling)/99 + position modifiers. */
  TACKLE_BASE: 0.52,
  TACKLE_ATTR_SWING: 0.55,
  TACKLE_FRONT_BONUS: 0.12,
  TACKLE_BEHIND_PENALTY: 0.25,
  /** Bonus when the ball is at the far end of a loose touch. */
  TACKLE_LOOSE_BONUS: 0.18,
  /** Bonus against a carrier winding up a power shot or locked in a kick. */
  TACKLE_BUSY_BONUS: 0.15,
  TACKLE_MIN: 0.08,
  TACKLE_MAX: 0.95,
  /** Chance the tackler comes away with the ball (otherwise it is poked loose). */
  TACKLE_CLEAN_BASE: 0.6,
  TACKLE_CLEAN_PER_DEFENDING: 0.3,
  TACKLE_POKE_SPEED: 5.5,
  /** Stun of a tackler beaten by the carrier, and of one who hit thin air. */
  TACKLE_FAIL_STUN: 0.7,
  TACKLE_WHIFF_STUN: 0.35,
  TACKLE_VICTIM_STUN: 0.4,
  TACKLE_COOLDOWN: 0.55,
  /** The winner of a tackle cannot be tackled straight back. */
  TACKLE_PROTECT: 0.4,

  /* ---- street stance (hold the SKILL MOVE stick still) ---- */
  /** Speed of the body while the sole rolls the ball, and the push it starts with, m/s^2. */
  STANCE_SPEED: 1.7,
  STANCE_ACCEL: 11,
  /** The body stands at this angle to the nearest opponent and turns along with them at this rate. */
  STANCE_TURN: 1.25,
  STANCE_TURN_RATE: 10,
  /** Somebody else must be this much nearer before it turns to them. */
  STANCE_KEEP: 0.6,
  /** Where the sole holds the ball: to the side away from the opponent, and ahead. It gets there at this rate, 1/s. */
  STANCE_BALL_SIDE: 0.2,
  STANCE_BALL_AHEAD: 0.26,
  STANCE_BALL_RATE: 16,
  /** Rolling, the ball runs ahead of the body by this many seconds of its speed: the sole reaches after it. */
  STANCE_BALL_LEAD: 0.07,
  /**
   * Added to the odds of a tackle against it while the shield is fresh, and once it is worn out.
   * The cost: a defender left to look at it reads the foot, so the shield fades between FRESH and
   * WORN seconds and then the ball is easier to take than off a standing carrier. It comes back at
   * RECOVER times that speed, so letting go for a moment does not renew it.
   */
  STANCE_SHIELD: -0.15,
  STANCE_SPENT: 0.15,
  STANCE_FRESH: 1.2,
  STANCE_WORN: 2.5,
  STANCE_RECOVER: 0.5,

  /**
   * Let go of the stance with the stick pushed: a burst that way, if it was held this long and the
   * shield was not worn out. Speed as a multiple of sprint speed.
   */
  BURST_HOLD: 0.22,
  BURST_TIME: 0.38,
  BURST_SPEED: 1.1,
  BURST_ACCEL: 42,

  /* ---- jockey: legs shut in front of a carrier ---- */
  /** Only this close to them. Top speed, push and how fast the body turns after the ball. */
  JOCKEY_RANGE: 3.6,
  JOCKEY_SPEED: 3.6,
  JOCKEY_ACCEL: 24,
  JOCKEY_TURN_RATE: 6.5,
  /** Added to the odds of a tackle that starts from it. */
  JOCKEY_TACKLE: 0.06,
  /** Feints and step-overs work this share as long on shut legs. */
  JOCKEY_STUN: 0.6,

  /* ---- the ball in the air: juggling, over the head, volleys ---- */
  /** Upward speed of the flick off the ground, and of every touch after it. */
  FLICK_VY: 5.6,
  JUGGLE_VY: 4.9,
  /** The boot meets the falling ball at this height. */
  JUGGLE_LOW: 0.42,
  /** Touches before it gets away and drops, at dribbling 0 and 99. */
  JUGGLE_TOUCHES_MIN: 3,
  JUGGLE_TOUCHES_MAX: 9,
  JUGGLE_SPEED: 2.7,
  JUGGLE_DIST: 0.4,
  JUGGLE_RATE: 14,
  /** Added to the odds of a tackle while the ball is above JUGGLE_HIGH, and below it. */
  JUGGLE_HIGH: 0.85,
  JUGGLE_HIGH_ODDS: -0.32,
  JUGGLE_LOW_ODDS: 0.14,
  /**
   * Over the head: this long after the flick at the earliest, for a defender between NEAR and RANGE
   * metres away within AIR_COS of the stick. The ball rises to AIR_APEX and lands AIR_BEYOND behind them.
   */
  AIR_READY: 0.2,
  AIR_NEAR: 0.6,
  AIR_RANGE: 2.2,
  AIR_COS: 0.78,
  AIR_APEX: 2.05,
  /** The runner meets it at about this height. */
  AIR_COLLECT: 0.5,
  AIR_BEYOND: 1.5,
  /** They stand this long; with the legs shut the feet are planted, and it takes longer. */
  AIR_STUN: 0.75,
  AIR_STUN_SHUT: 1.05,
  AIR_NO_TOUCH: 1,
  /** The FLICK UP tag lights for somebody with shut legs this close in front. */
  AIR_LIT: 3.2,
  /** Volley: pace and scatter against an ordinary shot, and the height it crosses the line at. */
  VOLLEY_SPEED: 1.12,
  VOLLEY_SCATTER: 1.15,
  VOLLEY_END: 0.6,
  /** With the goal this far behind (cosine) it is an overhead kick: from this height, and down on the back after it. */
  OVERHEAD_COS: -0.15,
  OVERHEAD_SCATTER: 1.3,
  OVERHEAD_Y: 1.35,
  OVERHEAD_DOWN: 0.85,

  /* ---- fake shot ---- */
  FAKE_TIME: 0.36,
  /** The swing is held this long before the body leaves. */
  FAKE_HOLD: 0.13,
  FAKE_SPEED: 0.95,
  FAKE_RANGE: 3.2,
  FAKE_STUN: 0.42,

  /* ---- beating somebody one-on-one ---- */
  /** They stood in the way: this much nearer the goal, this close, no further to the side than ahead, and facing the ball... */
  BEAT_AHEAD: 0.5,
  BEAT_NEAR: 1.9,
  BEAT_SIDE: 1,
  /** ...and within BEAT_TIME seconds are this far behind, still this close, with the ball kept. */
  BEAT_BEHIND: 0.5,
  BEAT_FAR: 2.2,
  BEAT_TIME: 1.1,
  /** Running past the same opponent counts again after this long. Through the legs and over the head always count. */
  BEAT_AGAIN: 5,
  /** A trick is the reason for it when it was this recent. */
  BEAT_TRICK: 1.6,
  /** A ball through the legs or over the head must be back at the feet within this time. */
  BEAT_COLLECT: 2.2,

  /* ---- skill moves (see src/data/skills.ts and src/data/moves.ts) ---- */
  /** The user may start another move this long after one ends; each move has its own cooldown. */
  CHAIN_GAP: 0.08,
  /** ...and may cut a step-over short after this long to go into the next move. */
  STEPOVER_CHAIN: 0.35,
  /** A step-over with a side leaves at this angle, and steers itself that way for this long. */
  STEPOVER_ANGLE: 0.7,
  STEPOVER_STEER: 0.3,
  /** Lane change: sideways speed for a moment, the run carries on. */
  LANE_TIME: 0.31,
  LANE_SPEED: 5.6,
  LANE_KEEP: 0.85,
  /** Drag back: straight back with the ball under the sole. */
  DRAG_TIME: 0.38,
  DRAG_SPEED: 4.6,
  /** Feint: a burst at this angle, and a moment's doubt for whoever watched it. */
  FEINT_TIME: 0.4,
  /** The weight goes the wrong way for this long first, at this speed. */
  FEINT_FAKE: 0.1,
  FEINT_FAKE_SPEED: 1.6,
  FEINT_ANGLE: 0.85,
  FEINT_BURST: 1.05,
  FEINT_RANGE: 2.2,
  FEINT_STUN: 0.3,
  /** A tackle during one of these three works this fraction as often. */
  DODGE_TACKLE_MULT: 0.3,
  STEPOVER_TIME: 0.8,
  /** Speed during the burst, as a multiple of sprint speed. */
  STEPOVER_BURST: 1.15,
  STEPOVER_RANGE: 2.6,
  STEPOVER_FACING_COS: 0.35,
  STEPOVER_STUN: 0.5,
  ROULETTE_TIME: 0.7,
  /** Speed through the spin and out of it, as a multiple of jog speed. */
  ROULETTE_SPEED: 0.8,
  ROULETTE_EXIT_SPEED: 1.0,
  ROULETTE_BALL_DIST: 0.3,
  ROULETTE_STUN_MULT: 1.8,
  /**
   * Nutmeg. The stick lights up when a defender is between NEAR and LIT metres in front (within
   * LIT_COS of where the carrier is heading) and not turned away. Pressed, it waits for the moment:
   * closer than FIRE, facing the carrier, and not running backward faster than MEG_RETREAT.
   */
  MEG_NEAR: 0.8,
  MEG_LIT: 3.6,
  MEG_LIT_COS: 0.77,
  MEG_LIT_FACING: 0,
  MEG_FIRE: 2.6,
  MEG_FIRE_FACING: 0.31,
  MEG_RETREAT: 2.5,
  /** Room needed behind the defender. */
  MEG_ROOM: 1.2,
  /** Speed of the ball: this much, and more for a defender further away. */
  MEG_SPEED: 5.4,
  MEG_SPEED_PER_M: 0.9,
  /** The defender stands this long, and cannot touch the ball this long. */
  MEG_STUN: 0.75,
  MEG_NO_TOUCH: 0.9,
  /** The carrier passes this far to the side, steered for this long at the most. */
  MEG_WIDE: 0.85,
  MEG_TIME: 1.1,
  MEG_PROTECT: 0.3,
  /** Upward launch speed of the flick: apex about 2 m, over any head. */
  RAINBOW_VY: 8.2,
  RAINBOW_DIST: 4.2,
  RAINBOW_LOCK: 0.22,
  POWERSHOT_WINDUP: 0.28,
  POWERSHOT_SPEED_MULT: 1.4,
  POWERSHOT_SCATTER_MULT: 0.6,
  /** The power shot's own range penalty (see SHOT_RANGE_PENALTY): it is the long-range option. */
  POWERSHOT_RANGE_PENALTY: 0.06,
  POWERSHOT_MOVE: 0.2,
  /** A blocker hit by a power shot: stun, shove speed, and how much pace the ball keeps. */
  POWERSHOT_KNOCK_STUN: 0.65,
  POWERSHOT_KNOCK_PUSH: 5,
  POWERSHOT_KEEP: 0.72,
  /** Pace of the curve shot as a fraction of a full shot. */
  CURVESHOT_SPEED_FRAC: 0.8,
  /** Sideways bulge of the curve as a fraction of the distance, capped. */
  CURVESHOT_BULGE: 0.12,
  CURVESHOT_BULGE_MAX: 2.2,
  /** How far inside the post it is aimed. */
  CURVESHOT_INSET: 0.35,
  /** Largest miss in metres at the target at shooting 0, and how it grows per metre past SHOT_RANGE_FREE. */
  CURVESHOT_SCATTER: 0.3,
  CURVESHOT_RANGE_PENALTY: 0.3,
  CURVESHOT_LOFT: 2.4,

  /* ---- formation anchors (homeX / homeZ) ---- */
  ANCHOR_FOLLOW_U: 0.35,
  ANCHOR_FOLLOW_Z: 0.35,
  ANCHOR_PUSH: 0.12,

  /* ---- safety net ---- */
  /** A loose ball slower than STUCK_SPEED for STUCK_TIME is dropped back into play. */
  STUCK_SPEED: 0.25,
  STUCK_TIME: 5,
  /** A pass made to the scorer within this many seconds of play counts as an assist. */
  ASSIST_WINDOW: 8,
  /** A shot deflected in off an opponent still belongs to a shooter this recent. */
  SCORER_WINDOW: 4,
} as const;

/* ================================================================== */
/* Types                                                               */
/* ================================================================== */

const VENUE_PITCH: Record<VenueId, { halfLength: number; halfWidth: number; wallHeight: number }> = {
  kampungCourt: { halfLength: 14, halfWidth: 8, wallHeight: 1.0 },
  rooftopCage: { halfLength: 13, halfWidth: 7.5, wallHeight: 3.0 },
  schoolField: { halfLength: 15, halfWidth: 8.5, wallHeight: 2.2 },
  rivalTurf: { halfLength: 14, halfWidth: 8, wallHeight: 3.2 },
  park: { halfLength: 14.5, halfWidth: 8.5, wallHeight: 0.9 },
};

/** Pitch size for a venue and a team size. Duels and 2v2 play on a smaller court. */
export function pitchFor(venue: VenueId, teamSize: number): PitchDims {
  const v = VENUE_PITCH[venue] ?? VENUE_PITCH.kampungCourt;
  const ls = teamSize <= 1 ? TUNE.DUEL_LENGTH_SCALE : teamSize === 2 ? TUNE.PAIR_LENGTH_SCALE : 1;
  const ws = teamSize <= 1 ? TUNE.DUEL_WIDTH_SCALE : teamSize === 2 ? TUNE.PAIR_WIDTH_SCALE : 1;
  const gs = teamSize <= 1 ? TUNE.DUEL_GOAL_SCALE : 1;
  return {
    halfLength: Math.round(v.halfLength * ls * 10) / 10,
    halfWidth: Math.round(v.halfWidth * ws * 10) / 10,
    goalHalfWidth: Math.round(TUNE.GOAL_HALF_WIDTH * gs * 100) / 100,
    goalHeight: TUNE.GOAL_HEIGHT,
    wallHeight: v.wallHeight,
  };
}

/** What the sim needs to know about a team member. A contracts TeamMember fits. */
export interface SimMember {
  id: string;
  name: string;
  position: Position;
  attributes: Attributes;
  isPlayer: boolean;
  skills: SkillId[];
}

export interface SimTeam {
  name: string;
  members: SimMember[];
}

export interface SimSetup {
  pitch: PitchDims;
  teamSize: number;
  targetGoals: number;
  /** Seconds. */
  timeLimit: number;
  /** Default 'goals'. */
  rules?: MatchRules;
  /** Team 0. Attacks toward +X. */
  home: SimTeam;
  /** Team 1. Attacks toward -X. */
  away: SimTeam;
  /** Seed for the sim's own random numbers (tackle outcomes, kick scatter). */
  seed?: number;
}

/** A player with the sim's working state. Everything beyond MPlayer is read-only for others. */
export interface SimPlayer extends MPlayer {
  /** Index into world.players. */
  readonly index: number;
  /** Sprinting this tick (the view picks the animation from it). */
  sprinting: boolean;
  /** Emptied the stamina bar; cannot sprint until it recovers a little. */
  winded: boolean;
  /** Braking hard to turn round (the view puts a foot down in front). */
  planting: boolean;
  /** Seconds left of activeSkill. */
  skillTime: number;
  /** Side of the move in progress: -1 left, +1 right, 0 straight. */
  skillSide: number;
  /** Forward speed kept through a lane change. */
  skillSpeed: number;
  /** Seconds until the user can do each move again, by its index in MOVE_IDS. */
  readonly moveCooldown: number[];
  /** Seconds left in a tackle lunge. */
  lungeTime: number;
  lungeDX: number;
  lungeDZ: number;
  /** The lunge already met the carrier (won or lost). */
  lungeHit: boolean;
  tackleCooldown: number;
  /** Seconds left ignoring the ball (just kicked it, or was knocked over). */
  noTouch: number;
  /** Seconds left immune to tackles after winning the ball in one. */
  protect: number;
  dribblePhase: number;
  /** Teammate who passed to this player, for assists. -1 none. */
  feeder: number;
  feedTime: number;
  /** Seconds left of the push out of a roulette. */
  exitPush: number;
  /** Who was nutmegged, or -1. */
  megVictim: number;
  /** Street stance: which foot is on the ball (+1 right, -1 left), who it is turned to, and seconds of shield used up. */
  stanceFoot: number;
  stanceFoe: number;
  stanceUsed: number;
  /** Formation shape: depth (-1 own line .. +1 theirs) and lane (-1 .. +1 of the half width). */
  baseU: number;
  baseLane: number;
  /** 1 / seconds of sprint. */
  readonly sprintDrain: number;
  /** Seconds in the stance this time, and left of the burst out of it. */
  stanceTime: number;
  burst: number;
  /** Juggling: touches left before the ball gets away, and seconds since the flick. */
  juggleLeft: number;
  juggleTime: number;
  /** The lunge under way started with the legs shut. */
  setTackle: boolean;
  /** One-on-one: the carrier this player last stood in the way of and when, and when they were last beaten (play clock). */
  facedBy: number;
  facedAt: number;
  beatenAt: number;
  /** The last trick and when; who it sent the ball past (-1 nobody), worth how much, and until when it can be collected. */
  trickId: MoveId | null;
  trickAt: number;
  trickOn: number;
  trickValue: number;
  trickUntil: number;
}

export interface SimBall extends MBall {
  /** Index of the owner in world.players, -1 when loose. */
  owner: number;
  /** Seconds of curl left (curve shot) and its sideways acceleration. */
  curlTime: number;
  curlAx: number;
  curlAz: number;
  /** A power shot in flight: it knocks back the first opponent it hits. */
  heavy: boolean;
  /** Index of the player whose rainbow flick is in the air, -1 otherwise. */
  lobBy: number;
  /** Resting in a goal net after a goal. */
  inNet: boolean;
}

export interface SimWorld extends MatchWorld {
  readonly players: SimPlayer[];
  readonly ball: SimBall;
}

export type SimEventType =
  /** Players were placed for a kickoff. team = the side kicking off. */
  | 'kickoff'
  /** Play starts (kickoff whistle). */
  | 'whistle'
  /** player kicked a pass. other = intended receiver or -1. value = pace 0..1. */
  | 'pass'
  /** player collected their own wall pass. other = the opponent it went round, or -1. value = seconds it was away. */
  | 'wallPass'
  /** player dropped into the street stance. other = the opponent they turn to. */
  | 'stance'
  /** player shot. value = power 0..1. skill = 'powershot' / 'curveshot' for special shots, trick for one out of the air. */
  | 'shot'
  /** player brought a loose ball under control. value = how hard it came, 0..1. */
  | 'trap'
  /** The ball deflected off player's body. value = impact 0..1. */
  | 'block'
  /** The ball bounced on the ground. value = impact 0..1. */
  | 'bounce'
  /** The ball hit a wall. value = impact 0..1. */
  | 'wall'
  /** The ball hit a post or the crossbar. value = impact 0..1. */
  | 'post'
  /** player started a tackle lunge. */
  | 'tackle'
  /** player won the ball from other. value = 1 clean, 0 poked loose. */
  | 'tackleWon'
  /** player missed. other = the carrier who beat them, or -1 for thin air. */
  | 'tackleMiss'
  /** player started a skill move. skill = which. */
  | 'skill'
  /** player put the ball through the legs of other. */
  | 'nutmeg'
  /** player scooped the ball over the head of other. */
  | 'airbeat'
  /** player touched the ball they are keeping up. value = touches so far. */
  | 'juggle'
  /** player burst out of the street stance. */
  | 'burst'
  /** player left other behind and kept the ball. value = 1, 2 over the head, 3 through the legs. skill = the trick that did it. */
  | 'beat'
  /** Last Man Standing: player's goal, or their side's, takes them off the pitch. */
  | 'out'
  /** player was wrong-footed (value 0) or knocked over (value 1). other = who did it. */
  | 'stun'
  /** player called for the ball. */
  | 'call'
  /** team scored. player = scorer or -1 (own goal). other = assist or -1. value = what it was worth. */
  | 'goal'
  /** Time ran out level: next goal wins. */
  | 'golden'
  /** The safety net dropped a stuck ball back into play. */
  | 'dropBall'
  /** Full time. team = winner, or -1 when the match was abandoned. */
  | 'end';

export interface SimEvent {
  type: SimEventType;
  /** Indices into world.players, or -1. */
  player: number;
  other: number;
  /** 0, 1 or -1. */
  team: number;
  value: number;
  skill: MoveId | null;
  trick: 'volley' | 'overhead' | null;
}

export interface TeamStats {
  shots: number;
  passes: number;
  passesCompleted: number;
  tackles: number;
  tacklesWon: number;
  blocks: number;
  interceptions: number;
  skills: number;
  /** Seconds on the ball. */
  possession: number;
}

export interface SimStats {
  /** Seconds of open play. */
  playTime: number;
  /** Seconds of open play with nobody on the ball. */
  looseTime: number;
  team: [TeamStats, TeamStats];
  /** Per player index. */
  goals: number[];
  assists: number[];
  /** Opponents left behind one-on-one, and how many of them through the legs. */
  beats: number[];
  pannas: number[];
  ownGoals: number;
  dropBalls: number;
}

export interface MatchSim {
  readonly world: SimWorld;
  /** Events since the last clearEvents(). Only the first eventCount entries are valid. */
  readonly events: readonly SimEvent[];
  readonly eventCount: number;
  clearEvents(): void;
  readonly stats: SimStats;
  /**
   * The intent of the human-driven player. controls.ts writes it. The sim sets
   * `action` back to null when it has carried the action out; an action it cannot
   * carry out yet (the player is locked) stays until the controls withdraw it.
   */
  readonly humanIntent: PlayerIntent;
  setBrain(team: 0 | 1, brain: AiBrain | null): void;
  /** Hand one player to the user (index into world.players), or -1 for nobody. */
  setHuman(index: number): void;
  /**
   * The opponent the player at `index` could nutmeg, as an index, or -1. moveX, moveZ: the stick.
   * now = true: this very moment. false: near enough to get ready.
   */
  nutmegTarget(index: number, moveX: number, moveZ: number, now: boolean): number;
  /** Would a pass by the player at `index` with this stick be a wall pass right now? */
  wallPassOn(index: number, moveX: number, moveZ: number): boolean;
  /** A defender stands in front of the player at `index` with shut legs: the moment to flick it up. */
  flickOn(index: number, moveX: number, moveZ: number): boolean;
  /** The player at `index` calls for the ball (world.callerId) for a short while. */
  callForBall(index: number): void;
  /** Leave the intro: place the first kickoff. */
  start(): void;
  /** Advance one fixed step of TUNE.STEP seconds. */
  step(): void;
  /** End the match now with no winner (forfeit). */
  abort(): void;
  /** 0 or 1, or -1 while undecided or level. */
  winner(): number;
}

/* ================================================================== */
/* Helpers                                                             */
/* ================================================================== */

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Length of (x, z). Math.hypot is slow and allocates in V8, so it is not used in the step. */
const hyp = (x: number, z: number): number => Math.sqrt(x * x + z * z);
/** An attribute as 0..1. */
const a01 = (v: number): number => clamp(v / 99, 0, 1);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function turnToward(from: number, to: number, maxStep: number): number {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  if (d > maxStep) d = maxStep;
  else if (d < -maxStep) d = -maxStep;
  return from + d;
}

/** Speed of a full-power shot for these attributes, m/s. */
export function fullShotSpeed(attrs: Attributes): number {
  return TUNE.SHOT_SPEED_BASE + TUNE.SHOT_SPEED_PER_SHOOTING * a01(attrs.shooting);
}

/** Speed of the hardest pass for these attributes, m/s. */
export function maxPassSpeed(attrs: Attributes): number {
  return TUNE.PASS_SPEED_MAX + TUNE.PASS_SPEED_PER_PASSING * a01(attrs.passing);
}

/** Fastest loose ball these attributes can bring under control, m/s (relative speed). */
export function controlSpeed(attrs: Attributes): number {
  return TUNE.CONTROL_SPEED + TUNE.CONTROL_SPEED_PER_DRIBBLING * a01(attrs.dribbling);
}

/**
 * What the street stance of carrier `c` adds to the odds of a tackle that comes from (x, z): less
 * than nothing while the shield is fresh and the body is in the way of the ball, more than nothing
 * once it is worn out. Somebody who comes from the ball's side meets no shield.
 */
export function stanceOdds(c: MPlayer, ball: MBall, x: number, z: number): number {
  if (!c.stance) return 0;
  const odds = lerp(TUNE.STANCE_SPENT, TUNE.STANCE_SHIELD, c.shield);
  const open = (x - c.x) * (ball.x - c.x) + (z - c.z) * (ball.z - c.z) > 0.35 * hyp(x - c.x, z - c.z) * hyp(ball.x - c.x, ball.z - c.z);
  return open && odds < 0 ? 0 : odds;
}

/** What a ball kept in the air adds to the odds of a tackle: hard to win up there, easy on its way to the boot. */
export function juggleOdds(c: MPlayer, ball: MBall): number {
  if (!c.juggling) return 0;
  return ball.y > TUNE.JUGGLE_HIGH ? TUNE.JUGGLE_HIGH_ODDS : TUNE.JUGGLE_LOW_ODDS;
}

const ROLE_DEPTH: Record<Position, number> = { defender: 0, playmaker: 1, striker: 2 };

/** Formation shape by team size, deepest player first: [depth u, lane]. */
const FORMATION: Record<number, number[][]> = {
  1: [[-0.3, 0]],
  2: [
    [-0.45, -0.2],
    [0.3, 0.25],
  ],
  3: [
    [-0.55, 0],
    [-0.08, -0.42],
    [0.4, 0.42],
  ],
};
/** Kickoff spots of the kicking side's other players, deepest first: [u, lane]. */
const KICK_SPOTS: Record<number, number[][]> = {
  1: [],
  2: [[-0.35, 0.3]],
  3: [
    [-0.5, 0.05],
    [-0.1, 0.5],
  ],
};
/** Kickoff spots of the defending side, deepest first: [u, lane]. All outside the centre circle. */
const DEFEND_SPOTS: Record<number, number[][]> = {
  1: [[-0.45, 0]],
  2: [
    [-0.55, 0],
    [-0.3, 0.1],
  ],
  3: [
    [-0.6, 0],
    [-0.38, -0.4],
    [-0.27, 0.15],
  ],
};

const KICK_NONE = 0;
const KICK_PASS = 1;
const KICK_SHOT = 2;
const KICK_WALL = 3;

const EVENT_CAPACITY = 64;

/** Fields of a player that hold fractions. */
const FLOATS = [
  'x', 'z', 'vx', 'vz', 'facing', 'stamina', 'stun', 'lock', 'skillCooldown', 'shield', 'homeX', 'homeZ', 'exitPush',
  'stanceUsed', 'stanceTime', 'skillTime', 'skillSpeed', 'lungeTime', 'lungeDX', 'lungeDZ', 'tackleCooldown', 'noTouch',
  'protect', 'dribblePhase', 'feedTime', 'baseU', 'baseLane', 'burst', 'juggleTime', 'facedAt', 'beatenAt', 'trickAt', 'trickUntil',
] as const;

/**
 * V8 stores a field that starts as a whole number as an integer, and rebuilds the object's shape when
 * the first fraction arrives, in the middle of a match. Let every one of them see a fraction at once.
 */
function settleFloats(p: SimPlayer): void {
  for (const key of FLOATS) {
    const v = p[key];
    p[key] = v + 0.5;
    p[key] = v;
  }
}
/** Where players who have left the pitch stand: out of reach of every distance check. */
const OUT_Z = 1000;
const FLICK = MOVE_IDS.indexOf('flickup');
const AIR = MOVE_IDS.indexOf('airbeat');
const FAKE = MOVE_IDS.indexOf('fakeshot');

function newTeamStats(): TeamStats {
  return {
    shots: 0,
    passes: 0,
    passesCompleted: 0,
    tackles: 0,
    tacklesWon: 0,
    blocks: 0,
    interceptions: 0,
    skills: 0,
    possession: 0,
  };
}

/* ================================================================== */
/* The simulation                                                      */
/* ================================================================== */

export function createMatchSim(setup: SimSetup): MatchSim {
  const T = TUNE;
  const R = BALL_RADIUS;
  const dt = T.STEP;

  const pitch: PitchDims = { ...setup.pitch };
  const hl = pitch.halfLength;
  const hw = pitch.halfWidth;
  const ghw = pitch.goalHalfWidth;
  const gh = pitch.goalHeight;
  const teamSize = Math.max(1, Math.min(3, setup.teamSize | 0));

  const rand = mulberry32(setup.seed ?? Math.floor(Math.random() * 4294967296));
  /** Bounded, centre-weighted random number in -1..1: texture, never a wild outlier. */
  const tri = (): number => rand() + rand() - 1;

  /* ---------------- players ---------------- */

  const players: SimPlayer[] = [];
  const usedIds = new Set<string>();

  function addTeam(team: 0 | 1, src: SimTeam): void {
    const members = src.members.slice(0, teamSize);
    members.forEach((m, slot) => {
      let id = m.id;
      while (usedIds.has(id)) id = `${id}#${team === 0 ? 'home' : 'away'}`;
      usedIds.add(id);
      const maxSpeed = T.SPEED_BASE + T.SPEED_PER_PACE * a01(m.attributes.pace);
      const sprintSeconds = lerp(T.SPRINT_SECONDS_MIN, T.SPRINT_SECONDS_MAX, a01(m.attributes.stamina));
      players.push({
        id,
        name: m.name,
        team,
        slot,
        role: m.position,
        attrs: m.attributes,
        skills: m.skills,
        isUser: team === 0 && m.isPlayer,
        human: false,
        x: 0,
        z: 0,
        vx: 0,
        vz: 0,
        facing: 0,
        stamina: 1,
        hasBall: false,
        stun: 0,
        lock: 0,
        skillCooldown: 0,
        activeSkill: null,
        stance: false,
        shield: 1,
        juggling: false,
        jockey: false,
        out: false,
        maxSpeed,
        sprintSpeed: maxSpeed * T.SPRINT_MULT,
        homeX: 0,
        homeZ: 0,
        index: players.length,
        sprinting: false,
        winded: false,
      planting: false,
        exitPush: 0,
        megVictim: -1,
        stanceFoot: 1,
        stanceFoe: -1,
        stanceUsed: 0,
        skillTime: 0,
        skillSide: 0,
        skillSpeed: 0,
        moveCooldown: new Array<number>(MOVE_IDS.length).fill(0),
        lungeTime: 0,
        lungeDX: 0,
        lungeDZ: 1,
        lungeHit: false,
        tackleCooldown: 0,
        noTouch: 0,
        protect: 0,
        dribblePhase: 0,
        feeder: -1,
        feedTime: 0,
        baseU: 0,
        baseLane: 0,
        sprintDrain: 1 / sprintSeconds,
        stanceTime: 0,
        burst: 0,
        juggleLeft: 0,
        juggleTime: 0,
        setTackle: false,
        facedBy: -1,
        facedAt: 0,
        beatenAt: -99,
        trickId: null,
        trickAt: -99,
        trickOn: -1,
        trickValue: 0,
        trickUntil: 0,
      });
      settleFloats(players[players.length - 1]);
    });
  }
  addTeam(0, setup.home);
  addTeam(1, setup.away);
  const n = players.length;

  /** Each team's players on the pitch from deepest to most forward. */
  const order: [SimPlayer[], SimPlayer[]] = [[], []];
  for (const t of [0, 1] as const) {
    order[t] = players
      .filter((p) => p.team === t)
      .sort((a, b) => ROLE_DEPTH[a.role] - ROLE_DEPTH[b.role] || b.slot - a.slot);
    shapeTeam(t);
  }

  /** Spread a side over the pitch: again when somebody has left it. */
  function shapeTeam(t: 0 | 1): void {
    const shape = FORMATION[order[t].length] ?? FORMATION[3];
    order[t].forEach((p, i) => {
      const spot = shape[Math.min(i, shape.length - 1)];
      p.baseU = spot[0];
      p.baseLane = spot[1] * (t === 0 ? 1 : -1);
    });
  }

  /* ---------------- world ---------------- */

  const ball: SimBall = {
    x: 0,
    y: R,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    ownerId: null,
    lastTouchId: null,
    lastTouchTeam: null,
    passTargetId: null,
    owner: -1,
    curlTime: 0,
    curlAx: 0,
    curlAz: 0,
    heavy: false,
    lobBy: -1,
    inNet: false,
  };

  const rules: MatchRules = setup.rules ?? 'goals';
  const world: SimWorld = {
    pitch,
    teamSize,
    targetGoals: rules === 'lastman' ? teamSize : Math.max(1, setup.targetGoals | 0),
    rules,
    bank: [0, 0],
    players,
    ball,
    score: [0, 0],
    attackSign: [1, -1],
    timeLeft: Math.max(0, setup.timeLimit),
    goldenGoal: false,
    phase: 'intro',
    callerId: null,
  };

  const stats: SimStats = {
    playTime: 0,
    looseTime: 0,
    team: [newTeamStats(), newTeamStats()],
    goals: new Array<number>(n).fill(0),
    assists: new Array<number>(n).fill(0),
    beats: new Array<number>(n).fill(0),
    pannas: new Array<number>(n).fill(0),
    ownGoals: 0,
    dropBalls: 0,
  };

  const events: SimEvent[] = [];
  for (let i = 0; i < EVENT_CAPACITY; i++) {
    events.push({ type: 'whistle', player: -1, other: -1, team: -1, value: 0, skill: null, trick: null });
  }
  let eventCount = 0;

  function emit(
    type: SimEventType,
    player: number,
    other: number,
    team: number,
    value: number,
    skill: MoveId | null = null,
    trick: 'volley' | 'overhead' | null = null,
  ): void {
    if (eventCount >= EVENT_CAPACITY) return;
    const e = events[eventCount++];
    e.type = type;
    e.player = player;
    e.other = other;
    e.team = team;
    e.value = value;
    e.skill = skill;
    e.trick = trick;
  }

  const brains: [AiBrain | null, AiBrain | null] = [null, null];
  const humanIntent: PlayerIntent = { moveX: 0, moveZ: 0, sprint: false, action: null };
  const idleIntent: PlayerIntent = { moveX: 0, moveZ: 0, sprint: false, action: null };
  const intents: PlayerIntent[] = new Array<PlayerIntent>(n).fill(idleIntent);

  /* ---------------- match state not in MatchWorld ---------------- */

  /**
   * Running timers. They live in an object, not in closure variables: V8 allocates a new
   * heap number on every write to a captured `let` that holds a float.
   */
  const timers = { phase: 0.5, call: 0.5, stuck: 0.5 };
  timers.phase = 0;
  timers.call = 0;
  timers.stuck = 0;
  let concededTeam: 0 | 1 = 0;
  let netSign = 1;
  let winnerTeam = -1;
  /** Last Man Standing: who walks off before the next kickoff, or -1. */
  let leaving = -1;
  /** Kind of the last kick and who made it, for pass and assist bookkeeping. */
  let lastKick = KICK_NONE;
  let lastKicker = -1;
  /** Last player of each team to touch the ball, and when (play clock). */
  const teamTouch = [-1, -1];
  const teamTouchTime = [0, 0];

  /** The last wall pass worked out: direction and pace of the kick, seconds to the wall and back, and where it comes back. */
  const wall = { dirX: 0.5, dirZ: 0.5, start: 0.5, speed: 0.5, hitAt: 0.5, backAt: 0.5, arrive: 0.5, x: 0.5, z: 0.5, alongX: 0.5, alongZ: 0.5 };
  /** The one under way: who made it, for how much longer they run to meet it, the stick at the kick, the opponent it goes round. */
  const wallRun = { by: -1, left: 0.5, hitIn: 0.5, backIn: 0.5, x: 0.5, z: 0.5, stickX: 0.5, stickZ: 0.5, alongX: 0.5, alongZ: 0.5, foe: -1 };

  /* ================================================================ */
  /* Ball ownership                                                   */
  /* ================================================================ */

  function markTouch(p: SimPlayer): void {
    ball.lastTouchId = p.id;
    ball.lastTouchTeam = p.team;
    teamTouch[p.team] = p.index;
    teamTouchTime[p.team] = stats.playTime;
  }

  function giveBall(p: SimPlayer): void {
    if (lastKick === KICK_WALL && lastKicker === p.index) {
      stats.team[p.team].passesCompleted++;
      const foe = wallRun.foe >= 0 ? players[wallRun.foe] : null;
      const round = foe !== null && (foe.x - p.x) * wallRun.alongX + (foe.z - p.z) * wallRun.alongZ < 0;
      emit('wallPass', p.index, round ? wallRun.foe : -1, p.team, T.WALL_RUN_TIME - wallRun.left);
      if (round && foe !== null) beat(p, foe, PANNA_POINTS.beat, null);
    }
    wallRun.by = -1;
    if (lastKicker >= 0 && lastKicker !== p.index) {
      const from = players[lastKicker];
      if (from.team === p.team) {
        if (lastKick === KICK_PASS) {
          stats.team[p.team].passesCompleted++;
          p.feeder = lastKicker;
          p.feedTime = stats.playTime;
        }
      } else {
        if (lastKick === KICK_PASS || lastKick === KICK_WALL) stats.team[p.team].interceptions++;
        p.feeder = -1;
      }
    }
    lastKick = KICK_NONE;
    lastKicker = -1;

    ball.owner = p.index;
    ball.ownerId = p.id;
    ball.passTargetId = null;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.lobBy = -1;
    // Taken out of the air it drops to the feet, see dribble().
    ball.vy = Math.min(0, ball.vy) * 0.3;
    p.hasBall = true;
    p.dribblePhase = 0;
    // Through the legs or over the head, and back at the feet: that is somebody beaten.
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.trickOn < 0) continue;
      const on = players[q.trickOn];
      q.trickOn = -1;
      if (q === p && stats.playTime < p.trickUntil) beat(p, on, p.trickValue, p.trickId);
    }
    if (p.activeSkill === 'nutmeg' || p.activeSkill === 'airbeat') {
      p.activeSkill = null;
      p.skillTime = 0;
      p.protect = T.MEG_PROTECT;
    }
    markTouch(p);
    if (world.callerId === p.id) {
      world.callerId = null;
      timers.call = 0;
    }
    timers.stuck = 0;
  }

  /** Somebody was left behind with the ball kept. Running past the same one counts again only after a while. */
  function beat(p: SimPlayer, victim: SimPlayer, value: number, trick: MoveId | null): void {
    if (value === PANNA_POINTS.beat && stats.playTime - victim.beatenAt < T.BEAT_AGAIN) return;
    victim.beatenAt = stats.playTime;
    victim.facedBy = -1;
    stats.beats[p.index]++;
    if (value === PANNA_POINTS.panna) stats.pannas[p.index]++;
    if (rules === 'panna') world.bank[p.team] += value;
    emit('beat', p.index, victim.index, p.team, value, trick);
  }

  /** Run past somebody who stood between the carrier and the goal: that counts without a trick too. */
  function watchBeats(p: SimPlayer): void {
    const s = world.attackSign[p.team];
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team || q.out) continue;
      const ahead = (q.x - p.x) * s;
      const d = hyp(q.x - p.x, q.z - p.z);
      const faces = -(Math.sin(q.facing) * (q.x - p.x) + Math.cos(q.facing) * (q.z - p.z)) > 0;
      if (ahead > T.BEAT_AHEAD && d < T.BEAT_NEAR && faces && Math.abs(q.z - p.z) < ahead * T.BEAT_SIDE) {
        q.facedBy = p.index;
        q.facedAt = stats.playTime;
      } else if (q.facedBy === p.index && ahead < -T.BEAT_BEHIND) {
        q.facedBy = -1;
        if (d < T.BEAT_FAR && stats.playTime - q.facedAt < T.BEAT_TIME) {
          beat(p, q, PANNA_POINTS.beat, stats.playTime - p.trickAt < T.BEAT_TRICK ? p.trickId : null);
        }
      }
    }
  }

  function noteTrick(p: SimPlayer, id: MoveId): void {
    p.trickId = id;
    p.trickAt = stats.playTime;
  }

  /** The trick sent the ball past this one: it counts once the ball is collected. */
  function trickPast(p: SimPlayer, victim: SimPlayer, value: number): void {
    p.trickOn = victim.index;
    p.trickValue = value;
    p.trickUntil = stats.playTime + T.BEAT_COLLECT;
  }

  function releaseBall(p: SimPlayer): void {
    p.hasBall = false;
    p.stance = false;
    p.juggling = false;
    p.burst = 0;
    if (ball.owner === p.index) {
      ball.owner = -1;
      ball.ownerId = null;
    }
    // A dribble skill ends with the ball. The rainbow flick carries on through its flight.
    if (p.activeSkill !== null && p.activeSkill !== 'rainbow' && p.activeSkill !== 'nutmeg' && p.activeSkill !== 'airbeat') {
      p.activeSkill = null;
      p.skillTime = 0;
    }
  }

  /** Put the ball in flight from p's feet. dir must be a unit vector. */
  function kickBall(p: SimPlayer, dirX: number, dirZ: number, speed: number, vy: number, kind: number): void {
    // Out of a keepy-up it is struck where it is, in the air.
    const from = p.juggling ? Math.max(R, ball.y) : R;
    releaseBall(p);
    const lim = hw - R - 0.01;
    const limX = hl - R - 0.01;
    ball.x = clamp(p.x + dirX * T.KICK_OFFSET, -limX, limX);
    ball.z = clamp(p.z + dirZ * T.KICK_OFFSET, -lim, lim);
    ball.y = from;
    ball.vx = dirX * speed;
    ball.vz = dirZ * speed;
    ball.vy = vy;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.lobBy = -1;
    ball.passTargetId = null;
    p.facing = Math.atan2(dirX, dirZ);
    p.noTouch = T.KICK_NO_TOUCH;
    markTouch(p);
    lastKick = kind;
    lastKicker = p.index;
    timers.stuck = 0;
    wallRun.by = -1;
  }

  /* ================================================================ */
  /* Actions                                                          */
  /* ================================================================ */

  function findPlayer(id: string | null): SimPlayer | null {
    if (id === null) return null;
    for (let i = 0; i < n; i++) if (players[i].id === id) return players[i];
    return null;
  }

  /** Upward speed for a flight that peaks `apex` above the ground. */
  function riseFor(apex: number): number {
    return Math.sqrt(2 * T.GRAVITY * (apex - R));
  }

  /** A lifted pass into the space ahead of a teammate, over anyone in between. */
  function doLob(p: SimPlayer, target: SimPlayer): void {
    let vy = riseFor(T.LOB_APEX);
    let flight = (2 * vy) / T.GRAVITY;
    const sign = world.attackSign[p.team];
    const wild = T.LOB_SCATTER * (1 - a01(p.attrs.passing));
    const tx = clamp(target.x + target.vx * flight * T.PASS_LEAD * 0.6 + sign * T.LOB_LEAD + tri() * wild, -(hl - 1), hl - 1);
    const tz = clamp(target.z + target.vz * flight * T.PASS_LEAD * 0.6 + tri() * wild, -(hw - 0.9), hw - 0.9);
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = Math.max(0.5, hyp(dx, dz));
    if (d / flight > T.LOB_SPEED_MAX) {
      flight = d / T.LOB_SPEED_MAX;
      vy = (flight * T.GRAVITY) / 2;
    }
    // Air drag takes a little off on the way.
    const speed = (Math.max(1, d - T.KICK_OFFSET) / flight) * (1 + T.AIR_DRAG * flight * 0.5);
    kickBall(p, dx / d, dz / d, speed, vy, KICK_PASS);
    ball.passTargetId = target.id;
    p.lock = T.PASS_LOCK;
    stats.team[p.team].passes++;
    emit('pass', p.index, target.index, p.team, 0.8);
  }

  /* ---------------- wall pass ---------------- */

  /**
   * Roll the ball of `wall` forward with the physics of the match: when it meets the wall, and when
   * it is back `out` metres off it. side: a side wall (z), else an end wall (x). False when it does
   * not come back, or would run into a goal or its frame, on the way or afterwards.
   */
  function rollWall(p: SimPlayer, side: boolean, out: number): boolean {
    const limX = hl - R;
    const limZ = hw - R;
    let x = p.x + wall.dirX * wall.start;
    let z = p.z + wall.dirZ * wall.start;
    let vx = wall.dirX * wall.speed;
    let vz = wall.dirZ * wall.speed;
    wall.hitAt = -1;
    wall.backAt = -1;
    for (let i = 1; i < 300; i++) {
      const sp = hyp(vx, vz);
      const ns = sp - (T.ROLL_DECEL + T.ROLL_DRAG * sp) * dt;
      if (ns <= 0) break;
      vx *= ns / sp;
      vz *= ns / sp;
      x += vx * dt;
      z += vz * dt;
      let hitSide = false;
      let hitEnd = false;
      if (Math.abs(z) > limZ) {
        z = z > 0 ? limZ : -limZ;
        vz *= -T.WALL_REST;
        vx *= T.WALL_SLIDE;
        hitSide = true;
      }
      if (Math.abs(x) > limX) {
        if (Math.abs(z) < ghw + R + T.POST_RADIUS + T.WALL_GOAL_GAP) return false;
        x = x > 0 ? limX : -limX;
        vx *= -T.WALL_REST;
        vz *= T.WALL_SLIDE;
        hitEnd = true;
      }
      if (wall.hitAt < 0) {
        // The other wall of a corner first: not the pass that was asked for.
        if (side ? hitEnd : hitSide) return false;
        if (side ? hitSide : hitEnd) wall.hitAt = i * dt;
      } else if (wall.backAt < 0 && (side ? limZ - Math.abs(z) : limX - Math.abs(x)) >= out) {
        wall.backAt = i * dt;
        wall.arrive = ns;
      }
    }
    return wall.backAt > 0;
  }

  /**
   * Work out a one-two with the wall the stick points at, into `wall`. The spot it should come back
   * to is mirrored in the wall, further away than it is by what the bounce takes off the ball, and
   * the ball is played straight at that mirror image. False when it is not on.
   */
  function solveWall(p: SimPlayer, moveX: number, moveZ: number): boolean {
    const len = hyp(moveX, moveZ);
    if (!(len > 0.25)) return false;
    const sx = moveX / len;
    const sz = moveZ / len;
    // The cones of two walls do not overlap: the stick picks one or none.
    const side = Math.abs(sz) >= T.WALL_COS;
    if (!side && Math.abs(sx) < T.WALL_COS) return false;
    const toward = (side ? sz : sx) > 0 ? 1 : -1;
    const off = (side ? hw : hl) - (side ? p.z : p.x) * toward;
    if (off > T.WALL_NEAR) return false;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team !== p.team || q === p) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      if (dx * sx + dz * sz > T.WALL_MATE_COS * hyp(dx, dz)) return false;
    }

    // Which way along the wall: as the stick leans, else as the run goes, else whichever works, forward first.
    const lean = side ? sx : sz;
    const run = side ? p.vx : p.vz;
    const sure = Math.abs(lean) > 0.17 ? lean : Math.abs(run) > 1 ? run : 0;
    const first = (sure !== 0 ? sure : side ? world.attackSign[p.team] : -p.z) >= 0 ? 1 : -1;
    for (let k = 0; k < (sure !== 0 ? 1 : 2); k++) if (aimWall(p, side, toward, off - R, k === 0 ? first : -first)) return true;
    return false;
  }

  /** One way along the wall: `gap` is how far the ball can go before it touches, `way` is +1 or -1 along x or z. */
  function aimWall(p: SimPlayer, side: boolean, toward: number, gap: number, way: number): boolean {
    const at = side ? p.x : p.z;
    const room = (side ? hl : hw) - R - T.PLAYER_RADIUS - at * way;
    if (room < T.WALL_AHEAD_MIN) return false;
    const out = Math.max(T.WALL_OUT_MIN, gap * T.WALL_OUT);
    const top = p.sprinting ? p.sprintSpeed : p.maxSpeed;
    const pace = clamp((side ? p.vx : p.vz) * way, 0, top);
    // Somebody in the way between here and there: it has to come back behind them.
    let least: number = T.WALL_AHEAD;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team) continue;
      const on = ((side ? q.x : q.z) - at) * way;
      const offQ = (side ? hw : hl) - (side ? q.z : q.x) * toward;
      if (on > 0.4 && on < T.WALL_BEHIND_MAX - T.WALL_BEHIND && offQ < gap + R + 1) least = Math.max(least, on + T.WALL_BEHIND);
    }
    let ahead = least;
    for (let k = 0; ; k++) {
      ahead = Math.min(ahead, room);
      // Straight to the mirror image: the wall keeps less of the speed into it than of the speed along it.
      const slope = ahead / (gap + (out * T.WALL_SLIDE) / T.WALL_REST);
      const into = 1 / Math.sqrt(1 + slope * slope);
      const along = slope * into * way;
      wall.dirX = side ? along : into * toward;
      wall.dirZ = side ? into * toward : along;
      // From the foot, but never through the wall.
      wall.start = Math.min(T.KICK_OFFSET, (gap / into) * 0.9);
      wall.speed = T.WALL_PACE;
      let back = rollWall(p, side, out);
      while ((!back || wall.arrive < T.WALL_ARRIVE) && wall.hitAt > 0 && wall.speed < T.WALL_PACE_MAX) {
        wall.speed = Math.min(T.WALL_PACE_MAX, wall.speed + 0.5);
        back = rollWall(p, side, out);
      }
      if (!back) return false;
      if (k === 2) break;
      // As far on as the run gets in that time, so that the two meet.
      ahead = clamp(top * wall.backAt - ((top - pace) * (top - pace)) / 40, least, Math.max(least, T.WALL_AHEAD_MAX));
    }
    wall.x = side ? at + ahead * way : toward * (hl - R - out);
    wall.z = side ? toward * (hw - R - out) : at + ahead * way;
    wall.alongX = side ? way : 0;
    wall.alongZ = side ? 0 : way;
    return true;
  }

  function doWallPass(p: SimPlayer, it: PlayerIntent): boolean {
    if (!solveWall(p, it.moveX, it.moveZ)) return false;
    const err = tri() * T.PASS_SCATTER * T.WALL_SCATTER * (1 - a01(p.attrs.passing));
    const c = Math.cos(err);
    const s = Math.sin(err);
    const dirX = wall.dirX * c + wall.dirZ * s;
    const dirZ = wall.dirZ * c - wall.dirX * s;
    kickBall(p, dirX, dirZ, wall.speed, 0, KICK_WALL);
    ball.x = p.x + dirX * wall.start;
    ball.z = p.z + dirZ * wall.start;
    // Meant for the passer: teammates leave it alone and the passer controls it at any pace.
    ball.passTargetId = p.id;
    p.lock = T.PASS_LOCK;

    const len = hyp(it.moveX, it.moveZ);
    wallRun.by = p.index;
    wallRun.left = T.WALL_RUN_TIME;
    wallRun.hitIn = wall.hitAt;
    wallRun.backIn = wall.backAt;
    wallRun.x = wall.x;
    wallRun.z = wall.z;
    wallRun.stickX = it.moveX / len;
    wallRun.stickZ = it.moveZ / len;
    wallRun.alongX = wall.alongX;
    wallRun.alongZ = wall.alongZ;
    // The nearest opponent ahead along the wall is the one it goes round.
    wallRun.foe = -1;
    let near = 4;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team) continue;
      const d = hyp(q.x - p.x, q.z - p.z);
      if (d < near && (q.x - p.x) * wall.alongX + (q.z - p.z) * wall.alongZ > 0.3) {
        near = d;
        wallRun.foe = i;
      }
    }
    stats.team[p.team].passes++;
    emit('pass', p.index, -1, p.team, clamp(wall.speed / 18, 0, 1));
    return true;
  }

  /**
   * The run on to a wall pass: to the spot it comes back to, and once it is off the wall to the
   * ball itself. Writes into `steer`, with the share of full speed in steer.pace; false = the stick
   * decides. The stick still points at the wall for a moment, so only a new direction takes over.
   */
  function steerWall(p: SimPlayer, mx: number, mz: number, len: number): boolean {
    wallRun.left -= dt;
    wallRun.hitIn -= dt;
    wallRun.backIn -= dt;
    if (wallRun.left <= 0 || ball.owner >= 0 || ball.passTargetId !== p.id) {
      wallRun.by = -1;
      return false;
    }
    let tx = wallRun.x;
    let tz = wallRun.z;
    let time = Math.max(0.1, wallRun.backIn);
    if (wallRun.hitIn < 0) {
      // Off the wall: the first place on its way that can be reached in time.
      const sp = hyp(ball.vx, ball.vz);
      for (let k = 0; k <= 10; k++) {
        time = k * 0.1;
        const roll = sp > 0.1 ? Math.max(0, 1 - ((T.ROLL_DECEL + T.ROLL_DRAG * sp) * time * 0.5) / sp) : 0;
        tx = ball.x + ball.vx * time * roll;
        tz = ball.z + ball.vz * time * roll;
        if (hyp(tx - p.x, tz - p.z) < 0.4 + p.maxSpeed * time) break;
      }
      time = Math.max(0.1, time);
    }
    const foe = wallRun.foe >= 0 ? players[wallRun.foe] : null;
    if (foe !== null) {
      const ax = wallRun.alongX;
      const az = wallRun.alongZ;
      const on = (foe.x - p.x) * ax + (foe.z - p.z) * az;
      if (on > -0.1 && on < 2.5 && (tx - p.x) * ax + (tz - p.z) * az > on) {
        // They are in the way: round them, between them and the wall only when they have left it open.
        const inX = ax !== 0 ? 0 : wallRun.x > 0 ? -1 : 1;
        const inZ = ax !== 0 ? (wallRun.z > 0 ? -1 : 1) : 0;
        const aside = (foe.x - p.x) * inX + (foe.z - p.z) * inZ;
        const way = aside > 0.5 ? -1 : 1;
        if (Math.abs(aside) < T.WALL_WIDE) {
          tx = foe.x + inX * way * T.WALL_WIDE + ax * 0.2;
          tz = foe.z + inZ * way * T.WALL_WIDE + az * 0.2;
        }
      }
    }
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = hyp(dx, dz);
    if (d < 0.05) return false;
    steer.x = dx / d;
    steer.z = dz / d;
    // In time for the ball, and flat out past an opponent.
    steer.pace = foe !== null ? 1 : clamp(d / time / p.maxSpeed, 0.35, 1);
    if (len > 0.5 && (mx * steer.x + mz * steer.z) / len < 0.2 && (mx * wallRun.stickX + mz * wallRun.stickZ) / len < 0.85) {
      wallRun.by = -1;
      return false;
    }
    return true;
  }

  function doPass(p: SimPlayer, targetId: string | null, style: 'ground' | 'through' | 'lob' = 'ground'): void {
    let dirX = Math.sin(p.facing);
    let dirZ = Math.cos(p.facing);
    let speed: number = T.PASS_FREE_SPEED;
    let target = findPlayer(targetId);
    if (target !== null && (target.team !== p.team || target === p)) target = null;
    if (target !== null && style === 'lob') {
      doLob(p, target);
      return;
    }

    if (target !== null && style === 'through') {
      // Into the space ahead: along their run if they have one, and toward the goal either way.
      const sign = world.attackSign[p.team];
      const run = hyp(target.vx, target.vz);
      let ux = run > 0.5 ? target.vx / run + sign : sign;
      let uz = run > 0.5 ? target.vz / run : 0;
      const ul = hyp(ux, uz);
      if (ul > 0.2) {
        ux /= ul;
        uz /= ul;
      } else {
        ux = sign;
        uz = 0;
      }
      const ax = clamp(target.x + ux * T.THROUGH_LEAD, -(hl - 1), hl - 1);
      const az = clamp(target.z + uz * T.THROUGH_LEAD, -(hw - 0.9), hw - 0.9);
      const dx = ax - p.x;
      const dz = az - p.z;
      const d = hyp(dx, dz);
      if (d > 0.01) {
        dirX = dx / d;
        dirZ = dz / d;
      }
      speed = clamp(
        Math.sqrt(T.THROUGH_ARRIVE_SPEED * T.THROUGH_ARRIVE_SPEED + 2 * T.ROLL_DECEL * d) + T.ROLL_DRAG * d * 0.5,
        T.PASS_SPEED_MIN,
        maxPassSpeed(p.attrs),
      );
    } else if (target !== null) {
      // Lead the receiver: aim where they will be when the ball gets there.
      let ax = target.x;
      let az = target.z;
      const top = maxPassSpeed(p.attrs);
      for (let k = 0; k < 2; k++) {
        const d = hyp(ax - p.x, az - p.z);
        const v0 = clamp(Math.sqrt(T.PASS_ARRIVE_SPEED * T.PASS_ARRIVE_SPEED + 2 * T.ROLL_DECEL * d) + T.ROLL_DRAG * d * 0.5, T.PASS_SPEED_MIN, top);
        const flight = d / Math.max(4, v0 - T.ROLL_DECEL * 0.5 * (d / v0));
        ax = clamp(target.x + target.vx * flight * T.PASS_LEAD, -(hl - 0.7), hl - 0.7);
        az = clamp(target.z + target.vz * flight * T.PASS_LEAD, -(hw - 0.7), hw - 0.7);
        speed = v0;
      }
      const dx = ax - p.x;
      const dz = az - p.z;
      const d = hyp(dx, dz);
      if (d > 0.01) {
        dirX = dx / d;
        dirZ = dz / d;
      }
    }

    // Attributes add texture: a small, bounded aiming error, worse when passing behind you.
    const faceCos = Math.sin(p.facing) * dirX + Math.cos(p.facing) * dirZ;
    const turn = (1 - faceCos) * 0.5;
    const err = tri() * T.PASS_SCATTER * (1 - a01(p.attrs.passing)) * (1 + turn * T.PASS_TURN_PENALTY);
    const c = Math.cos(err);
    const s = Math.sin(err);
    const rx = dirX * c + dirZ * s;
    const rz = dirZ * c - dirX * s;

    kickBall(p, rx, rz, speed, 0, KICK_PASS);
    ball.passTargetId = target !== null ? target.id : null;
    p.lock = T.PASS_LOCK;
    stats.team[p.team].passes++;
    emit('pass', p.index, target !== null ? target.index : -1, p.team, clamp(speed / 18, 0, 1));
  }

  function doShoot(p: SimPlayer, powerIn: number, aimZIn: number): void {
    const power = powerIn === powerIn ? clamp(powerIn, 0, 1) : 0.5;
    const aimZ = aimZIn === aimZIn ? clamp(aimZIn, -hw, hw) : 0;
    const goalX = world.attackSign[p.team] * hl;
    let dx = goalX - p.x;
    let dz = aimZ - p.z;
    const d = hyp(dx, dz);
    if (d < 0.01) {
      dx = world.attackSign[p.team];
      dz = 0;
    } else {
      dx /= d;
      dz /= d;
    }
    const speed = fullShotSpeed(p.attrs) * lerp(T.SHOT_MIN_FRAC, 1, power);

    const faceCos = Math.sin(p.facing) * dx + Math.cos(p.facing) * dz;
    const turn = (1 - faceCos) * 0.5;
    let sigma = T.SHOT_SCATTER * (1 - a01(p.attrs.shooting)) * lerp(T.SHOT_SCATTER_SOFT, T.SHOT_SCATTER_HARD, power);
    sigma *= 1 + turn * T.SHOT_TURN_PENALTY + (p.sprinting ? T.SHOT_SPRINT_PENALTY : 0);
    if (d > T.SHOT_RANGE_FREE) sigma *= 1 + (d - T.SHOT_RANGE_FREE) * T.SHOT_RANGE_PENALTY;
    const err = tri() * sigma;
    const c = Math.cos(err);
    const s = Math.sin(err);

    kickBall(p, dx * c + dz * s, dz * c - dx * s, speed, T.SHOT_LOFT * power, KICK_SHOT);
    p.lock = T.SHOT_LOCK;
    stats.team[p.team].shots++;
    emit('shot', p.index, -1, p.team, power);
  }

  /** Floated over whoever stands in the way, dropping in just behind the line. */
  function doChip(p: SimPlayer, aimZIn: number): void {
    const miss = tri() * T.CHIP_SCATTER * (1 - a01(p.attrs.shooting));
    const aimZ = (aimZIn === aimZIn ? clamp(aimZIn, -ghw * 0.6, ghw * 0.6) : 0) + miss;
    // From very close it drops too steeply to fit under the bar: land it in front and let it bounce in.
    const near = Math.abs(world.attackSign[p.team] * hl - p.x);
    const goalX = world.attackSign[p.team] * (hl + (near < T.CHIP_NEAR ? -T.CHIP_SHORT : Math.min(T.CHIP_BEHIND, near * 0.05)));
    const dx = goalX - p.x;
    const dz = aimZ - p.z;
    const d = Math.max(0.5, hyp(dx, dz));
    const vy = riseFor(T.CHIP_APEX);
    const flight = (2 * vy) / T.GRAVITY;
    // Air drag takes a little off on the way.
    const speed = (Math.max(0.5, d - T.KICK_OFFSET) / flight) * (1 + T.AIR_DRAG * flight * 0.5);
    kickBall(p, dx / d, dz / d, speed, vy, KICK_SHOT);
    p.lock = T.SHOT_LOCK;
    stats.team[p.team].shots++;
    emit('shot', p.index, -1, p.team, 0.5);
  }

  /** Struck out of the air. With the back to goal it goes over the own head: an overhead kick. */
  function doVolley(p: SimPlayer, powerIn: number, aimZIn: number): void {
    const power = powerIn === powerIn ? clamp(powerIn, 0, 1) : 0.5;
    const aimZ = aimZIn === aimZIn ? clamp(aimZIn, -hw, hw) : 0;
    let dx = world.attackSign[p.team] * hl - p.x;
    let dz = aimZ - p.z;
    const d = Math.max(0.01, hyp(dx, dz));
    dx /= d;
    dz /= d;
    const facing = p.facing;
    const over = Math.sin(facing) * dx + Math.cos(facing) * dz < T.OVERHEAD_COS;
    const speed = fullShotSpeed(p.attrs) * lerp(T.SHOT_MIN_FRAC + 0.15, 1, power) * T.VOLLEY_SPEED;
    let sigma = T.SHOT_SCATTER * (1 - a01(p.attrs.shooting)) * lerp(T.SHOT_SCATTER_SOFT, T.SHOT_SCATTER_HARD, power);
    sigma *= over ? T.OVERHEAD_SCATTER : T.VOLLEY_SCATTER;
    if (d > T.SHOT_RANGE_FREE) sigma *= 1 + (d - T.SHOT_RANGE_FREE) * T.SHOT_RANGE_PENALTY;
    const err = tri() * sigma;
    const c = Math.cos(err);
    const s = Math.sin(err);
    kickBall(p, dx * c + dz * s, dz * c - dx * s, speed, 0, KICK_SHOT);
    if (over) ball.y = T.OVERHEAD_Y;
    // Up or down just enough to cross the line under the bar.
    const t = Math.max(0.1, (d - T.KICK_OFFSET) / speed);
    ball.vy = clamp((T.VOLLEY_END - ball.y) / t + 0.5 * T.GRAVITY * t, -5, 4.5);
    if (over) {
      p.facing = facing;
      p.stun = T.OVERHEAD_DOWN;
      p.noTouch = T.OVERHEAD_DOWN;
    } else p.lock = T.SHOT_LOCK;
    stats.team[p.team].shots++;
    emit('shot', p.index, -1, p.team, power, null, over ? 'overhead' : 'volley');
  }

  /** Right of the facing (x, z) is (-z, x): which side of the body a direction is on. */
  function sideOf(p: SimPlayer, dx: number, dz: number): number {
    return -dx * Math.cos(p.facing) + dz * Math.sin(p.facing) >= 0 ? 1 : -1;
  }

  /** Wind up for a shot, stop over the ball and leave the way the stick points. */
  function doFake(p: SimPlayer, it: PlayerIntent): boolean {
    if (p.activeSkill !== null || p.skillCooldown > 0 || p.moveCooldown[FAKE] > 0) return false;
    p.moveCooldown[FAKE] = MOVES.fakeshot.cooldown;
    p.skillCooldown = T.CHAIN_GAP;
    endJuggle(p);
    const len = hyp(it.moveX, it.moveZ);
    if (len > 0.25) {
      p.lungeDX = it.moveX / len;
      p.lungeDZ = it.moveZ / len;
    } else {
      p.lungeDX = -Math.cos(p.facing);
      p.lungeDZ = Math.sin(p.facing);
    }
    p.skillSide = sideOf(p, p.lungeDX, p.lungeDZ);
    p.activeSkill = 'fakeshot';
    p.skillTime = T.FAKE_TIME;
    p.lock = T.FAKE_TIME;
    stats.team[p.team].skills++;
    noteTrick(p, 'fakeshot');
    emit('skill', p.index, -1, p.team, 0, 'fakeshot');
    wrongFoot(p, T.FAKE_RANGE, T.FAKE_STUN);
    return true;
  }

  /* ---------------- the ball in the air ---------------- */

  function doFlick(p: SimPlayer): boolean {
    if (!p.hasBall || p.juggling || p.activeSkill !== null || p.skillCooldown > 0 || p.moveCooldown[FLICK] > 0) return false;
    p.moveCooldown[FLICK] = MOVES.flickup.cooldown;
    p.juggling = true;
    p.juggleTime = 0;
    p.juggleLeft = Math.round(lerp(T.JUGGLE_TOUCHES_MIN, T.JUGGLE_TOUCHES_MAX, a01(p.attrs.dribbling)));
    ball.y = Math.max(ball.y, R + 0.02);
    ball.vy = T.FLICK_VY;
    stats.team[p.team].skills++;
    noteTrick(p, 'flickup');
    emit('skill', p.index, -1, p.team, 0, 'flickup');
    return true;
  }

  /** The ball is let down to the feet again. */
  function endJuggle(p: SimPlayer): void {
    if (!p.juggling) return;
    p.juggling = false;
    p.dribblePhase = 0;
    ball.vy = Math.min(ball.vy, -1.5);
  }

  /** The defender the stick points at, close enough for the ball to go over their head, or -1. */
  function airTarget(p: SimPlayer, moveX: number, moveZ: number): number {
    const len = hyp(moveX, moveZ);
    if (!(len > 0.4)) return -1;
    let best = -1;
    let bestD: number = T.AIR_RANGE;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team || q.out) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = hyp(dx, dz);
      if (d < T.AIR_NEAR || d >= bestD) continue;
      if ((dx * moveX + dz * moveZ) / (d * len) < T.AIR_COS) continue;
      // Somebody running away is not stood up by it, and it needs room behind them.
      if ((q.vx * dx + q.vz * dz) / d > T.MEG_RETREAT) continue;
      if (Math.abs(q.x + (dx / d) * 1) > hl - R || Math.abs(q.z + (dz / d) * 1) > hw - R) continue;
      best = i;
      bestD = d;
    }
    return best;
  }

  /** Juggling, and the stick is pushed at a defender: over their head it goes, and after it. */
  function tryAirBeat(p: SimPlayer, it: PlayerIntent): void {
    if (p.juggleTime < T.AIR_READY || p.lock > 0 || p.stun > 0 || p.moveCooldown[AIR] > 0) return;
    const hit = airTarget(p, it.moveX, it.moveZ);
    if (hit < 0) return;
    const victim = players[hit];
    p.moveCooldown[AIR] = MOVES.airbeat.cooldown;
    const dx = victim.x - p.x;
    const dz = victim.z - p.z;
    const d = Math.max(0.01, hyp(dx, dz));
    const ux = dx / d;
    const uz = dz / d;
    const y0 = Math.max(ball.y, R + 0.05);
    const vy = Math.sqrt(2 * T.GRAVITY * Math.max(0.3, T.AIR_APEX - y0));
    const flight = (vy + Math.sqrt(vy * vy + 2 * T.GRAVITY * (y0 - R))) / T.GRAVITY;
    // Not into the wall: it comes down in front of it.
    let dist = d + T.AIR_BEYOND;
    while (dist > d + 0.7 && (Math.abs(p.x + ux * dist) > hl - R - 0.2 || Math.abs(p.z + uz * dist) > hw - R - 0.2)) dist -= 0.1;
    releaseBall(p);
    ball.x = p.x + ux * 0.3;
    ball.z = p.z + uz * 0.3;
    ball.y = y0;
    ball.vx = (ux * (dist - 0.3)) / flight;
    ball.vz = (uz * (dist - 0.3)) / flight;
    ball.vy = vy;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.passTargetId = null;
    ball.lobBy = p.index;
    markTouch(p);
    lastKick = KICK_NONE;
    lastKicker = -1;
    timers.stuck = 0;
    p.facing = Math.atan2(ux, uz);
    p.noTouch = T.KICK_NO_TOUCH;
    p.activeSkill = 'airbeat';
    p.skillTime = T.MEG_TIME;
    // Round the side with more pitch.
    const open = -victim.z * ux + victim.x * uz * 0.3;
    p.skillSide = open === 0 ? (rand() < 0.5 ? -1 : 1) : open > 0 ? 1 : -1;
    p.megVictim = hit;
    victim.stun = Math.max(victim.stun, victim.jockey ? T.AIR_STUN_SHUT : T.AIR_STUN);
    victim.noTouch = T.AIR_NO_TOUCH;
    victim.jockey = false;
    victim.lungeTime = 0;
    victim.vx *= 0.3;
    victim.vz *= 0.3;
    stats.team[p.team].skills++;
    noteTrick(p, 'airbeat');
    trickPast(p, victim, PANNA_POINTS.air);
    emit('airbeat', p.index, hit, p.team, 0, 'airbeat');
  }

  function startTackle(p: SimPlayer): boolean {
    if (p.hasBall || p.tackleCooldown > 0) return false;
    let dirX = Math.sin(p.facing);
    let dirZ = Math.cos(p.facing);
    // The lunge homes on a ball that is close and roughly in front.
    const bx = ball.x - p.x;
    const bz = ball.z - p.z;
    const bd = hyp(bx, bz);
    if (bd < T.TACKLE_ASSIST_RANGE && bd > 0.05 && (bx * dirX + bz * dirZ) / bd > T.TACKLE_ASSIST_COS) {
      dirX = bx / bd;
      dirZ = bz / bd;
    }
    p.lungeDX = dirX;
    p.lungeDZ = dirZ;
    p.lungeTime = T.LUNGE_TIME;
    p.lungeHit = false;
    p.setTackle = p.jockey;
    p.jockey = false;
    p.lock = T.LUNGE_TIME;
    p.tackleCooldown = T.TACKLE_COOLDOWN;
    p.facing = Math.atan2(dirX, dirZ);
    stats.team[p.team].tackles++;
    emit('tackle', p.index, -1, p.team, 0);
    return true;
  }

  function resolveTackle(p: SimPlayer): void {
    if (ball.owner < 0) return;
    const o = players[ball.owner];
    if (o.team === p.team) return;
    const fx = p.x + p.lungeDX * T.TACKLE_FOOT;
    const fz = p.z + p.lungeDZ * T.TACKLE_FOOT;
    if (hyp(ball.x - fx, ball.z - fz) > T.TACKLE_REACH) return;
    // Someone who has just won the ball cannot be tackled straight back; the lunge may still connect later.
    if (o.protect > 0) return;

    p.lungeHit = true;
    p.lungeTime = 0;
    p.vx *= 0.3;
    p.vz *= 0.3;

    if (o.activeSkill === 'stepover' || o.activeSkill === 'roulette') {
      p.stun = T.TACKLE_FAIL_STUN * (o.activeSkill === 'roulette' ? T.ROULETTE_STUN_MULT : 1);
      emit('tackleMiss', p.index, o.index, p.team, 1);
      return;
    }

    let chance = T.TACKLE_BASE + (T.TACKLE_ATTR_SWING * (p.attrs.defending - o.attrs.dribbling)) / 99;
    // From the front is easier, from behind the carrier's body is in the way.
    const approach = p.lungeDX * Math.sin(o.facing) + p.lungeDZ * Math.cos(o.facing);
    chance += approach < 0 ? -approach * T.TACKLE_FRONT_BONUS : -approach * T.TACKLE_BEHIND_PENALTY;
    const reach = hyp(ball.x - o.x, ball.z - o.z) - T.DRIBBLE_DIST;
    chance += clamp(reach / 0.6, 0, 1) * T.TACKLE_LOOSE_BONUS;
    if (o.lock > 0 || o.activeSkill === 'powershot') chance += T.TACKLE_BUSY_BONUS;
    chance += stanceOdds(o, ball, p.x, p.z) + juggleOdds(o, ball);
    if (p.setTackle) chance += T.JOCKEY_TACKLE;
    if (o.activeSkill === 'lanechange' || o.activeSkill === 'dragback' || o.activeSkill === 'feint' || o.activeSkill === 'fakeshot' || o.burst > 0) chance *= T.DODGE_TACKLE_MULT;
    chance = clamp(chance, T.TACKLE_MIN, T.TACKLE_MAX);

    if (rand() >= chance) {
      p.stun = T.TACKLE_FAIL_STUN;
      emit('tackleMiss', p.index, o.index, p.team, 0);
      return;
    }

    releaseBall(o);
    o.stun = T.TACKLE_VICTIM_STUN;
    o.noTouch = T.TACKLE_VICTIM_STUN;
    o.feeder = -1;
    stats.team[p.team].tacklesWon++;
    const clean = rand() < T.TACKLE_CLEAN_BASE + T.TACKLE_CLEAN_PER_DEFENDING * a01(p.attrs.defending);
    if (clean) {
      lastKick = KICK_NONE;
      lastKicker = -1;
      giveBall(p);
      p.feeder = -1;
      p.protect = T.TACKLE_PROTECT;
    } else {
      // Poked loose: it squirts out ahead of the tackler.
      const side = tri() * 2;
      ball.vx = p.lungeDX * T.TACKLE_POKE_SPEED - p.lungeDZ * side;
      ball.vz = p.lungeDZ * T.TACKLE_POKE_SPEED + p.lungeDX * side;
      ball.vy = 0;
      ball.y = R;
      ball.passTargetId = null;
      markTouch(p);
      lastKick = KICK_NONE;
      lastKicker = -1;
      p.noTouch = 0.12;
    }
    emit('tackleWon', p.index, o.index, p.team, clean ? 1 : 0);
  }

  function fireCurveShot(p: SimPlayer, stickZ: number): void {
    const sign = world.attackSign[p.team];
    // The far corner, unless the stick asks for one.
    let corner = Math.abs(stickZ) > 0.3 ? Math.sign(stickZ) : p.z > 0.4 ? -1 : p.z < -0.4 ? 1 : rand() < 0.5 ? -1 : 1;
    if (corner === 0) corner = 1;
    const inset = Math.min(T.CURVESHOT_INSET, ghw * 0.4);
    const tx = sign * (hl + 0.25);
    const cornerZ = corner * (ghw - inset);
    const range = hyp(tx - p.x, cornerZ - p.z);
    let miss = T.CURVESHOT_SCATTER * (1 - a01(p.attrs.shooting));
    if (range > T.SHOT_RANGE_FREE) miss *= 1 + (range - T.SHOT_RANGE_FREE) * T.CURVESHOT_RANGE_PENALTY;
    const tz = cornerZ + tri() * miss;
    const reach = hyp(tx - p.x, tz - p.z);
    if (reach < 1.2) {
      doShoot(p, 0.8, tz);
      return;
    }
    // The curve is built from where the ball leaves the foot, so it lands where it was aimed.
    const sx = p.x + ((tx - p.x) / reach) * T.KICK_OFFSET;
    const sz = p.z + ((tz - p.z) / reach) * T.KICK_OFFSET;
    let cx = tx - sx;
    let cz = tz - sz;
    const d = hyp(cx, cz);
    cx /= d;
    cz /= d;
    const h = Math.min(d * T.CURVESHOT_BULGE, T.CURVESHOT_BULGE_MAX);
    // It starts wide on the side of the chosen corner, unless a defender stands there:
    // then it swerves round the other side.
    let nx = -cz;
    let nz = cx;
    if (nz * corner < 0) {
      nx = -nx;
      nz = -nz;
    }
    let clearA = 99;
    let clearB = 99;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team) continue;
      for (let k = 1; k <= 3; k++) {
        const s = k / 4;
        const bulge = 4 * h * s * (1 - s);
        const px = sx + cx * d * s;
        const pz = sz + cz * d * s;
        clearA = Math.min(clearA, hyp(q.x - (px + nx * bulge), q.z - (pz + nz * bulge)));
        clearB = Math.min(clearB, hyp(q.x - (px - nx * bulge), q.z - (pz - nz * bulge)));
      }
    }
    if (clearA < 1.1 && clearB > clearA + 0.3) {
      nx = -nx;
      nz = -nz;
    }
    const speed = fullShotSpeed(p.attrs) * T.CURVESHOT_SPEED_FRAC;
    const flight = d / speed;
    const side = (4 * h) / flight;
    const total = hyp(speed, side);
    kickBall(p, (cx * speed + nx * side) / total, (cz * speed + nz * side) / total, total, T.CURVESHOT_LOFT, KICK_SHOT);
    ball.x = sx;
    ball.z = sz;
    const acc = (8 * h) / (flight * flight);
    ball.curlAx = -nx * acc;
    ball.curlAz = -nz * acc;
    ball.curlTime = flight;
    p.facing = Math.atan2(cx, cz);
    p.lock = T.SHOT_LOCK;
    stats.team[p.team].shots++;
    emit('shot', p.index, -1, p.team, 0.8, 'curveshot');
  }

  function firePowerShot(p: SimPlayer, stickZ: number): void {
    const sign = world.attackSign[p.team];
    const aimZ = clamp(stickZ, -1, 1) * ghw * 0.6;
    let dx = sign * hl - p.x;
    let dz = aimZ - p.z;
    const d = hyp(dx, dz);
    if (d < 0.01) {
      dx = sign;
      dz = 0;
    } else {
      dx /= d;
      dz /= d;
    }
    let sigma = T.SHOT_SCATTER * (1 - a01(p.attrs.shooting)) * T.POWERSHOT_SCATTER_MULT;
    if (d > T.SHOT_RANGE_FREE) sigma *= 1 + (d - T.SHOT_RANGE_FREE) * T.POWERSHOT_RANGE_PENALTY;
    const err = tri() * sigma;
    const c = Math.cos(err);
    const s = Math.sin(err);
    kickBall(p, dx * c + dz * s, dz * c - dx * s, fullShotSpeed(p.attrs) * T.POWERSHOT_SPEED_MULT, 0.5, KICK_SHOT);
    ball.heavy = true;
    p.lock = T.SHOT_LOCK;
    stats.team[p.team].shots++;
    emit('shot', p.index, -1, p.team, 1, 'powershot');
  }

  /** Defenders within range who are facing the carrier buy the fake. */
  function wrongFoot(p: SimPlayer, range: number, stun: number): void {
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team || q.stun > 0) continue;
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      const d = hyp(dx, dz);
      if (d > range || d < 0.01) continue;
      if ((Math.sin(q.facing) * dx + Math.cos(q.facing) * dz) / d < T.STEPOVER_FACING_COS) continue;
      q.stun = q.jockey ? stun * T.JOCKEY_STUN : stun;
      q.jockey = false;
      q.lungeTime = 0;
      emit('stun', q.index, p.index, q.team, 0);
    }
  }

  function megTarget(p: SimPlayer, moveX: number, moveZ: number, now: boolean): number {
    const len = hyp(moveX, moveZ);
    const aimed = len > 0.25;
    const ax = aimed ? moveX / len : Math.sin(p.facing);
    const az = aimed ? moveZ / len : Math.cos(p.facing);
    let best = -1;
    let bestD: number = now ? T.MEG_FIRE : T.MEG_LIT;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const d = hyp(dx, dz);
      if (d < T.MEG_NEAR || d >= bestD) continue;
      const ux = dx / d;
      const uz = dz / d;
      // With the stick at rest the nearest one will do, wherever they stand.
      if (aimed && ux * ax + uz * az < T.MEG_LIT_COS) continue;
      if (-(ux * Math.sin(q.facing) + uz * Math.cos(q.facing)) < (now ? T.MEG_FIRE_FACING : T.MEG_LIT_FACING)) continue;
      // Legs shut: no way through. Over the head, then.
      if (q.jockey) continue;
      if (now && q.vx * ux + q.vz * uz > T.MEG_RETREAT) continue;
      if (Math.abs(q.x + ux * T.MEG_ROOM) > hl - R || Math.abs(q.z + uz * T.MEG_ROOM) > hw - R) continue;
      best = i;
      bestD = d;
    }
    return best;
  }

  function doNutmeg(p: SimPlayer, victim: SimPlayer, it: PlayerIntent): void {
    const dx = victim.x - p.x;
    const dz = victim.z - p.z;
    const d = Math.max(0.01, hyp(dx, dz));
    const ux = dx / d;
    const uz = dz / d;
    // Round the side the stick leans to, else the one with more room. Right of (x, z) is (-z, x).
    let lean = -it.moveX * uz + it.moveZ * ux;
    if (!(Math.abs(lean) > 0.25)) {
      lean = 0;
      for (let i = 0; i < n; i++) {
        const q = players[i];
        if (q.team === p.team || q === victim) continue;
        const qx = q.x - victim.x;
        const qz = q.z - victim.z;
        if (qx * qx + qz * qz < 16) lean -= -qx * uz + qz * ux;
      }
      if (Math.abs(victim.z) > hw - 1.6) lean = -victim.z * ux;
      if (lean === 0) lean = 1;
    }
    const speed = T.MEG_SPEED + T.MEG_SPEED_PER_M * d;
    releaseBall(p);
    p.facing = Math.atan2(ux, uz);
    ball.x = p.x + ux * 0.5;
    ball.z = p.z + uz * 0.5;
    ball.y = R;
    ball.vx = ux * speed;
    ball.vz = uz * speed;
    ball.vy = 0;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.passTargetId = null;
    markTouch(p);
    lastKick = KICK_NONE;
    lastKicker = -1;
    timers.stuck = 0;
    p.noTouch = T.KICK_NO_TOUCH;
    p.activeSkill = 'nutmeg';
    p.skillTime = T.MEG_TIME;
    p.skillSide = lean > 0 ? 1 : -1;
    p.megVictim = victim.index;
    noteTrick(p, 'nutmeg');
    trickPast(p, victim, PANNA_POINTS.panna);
    victim.stun = Math.max(victim.stun, T.MEG_STUN);
    victim.noTouch = T.MEG_NO_TOUCH;
    victim.lungeTime = 0;
    victim.vx *= 0.3;
    victim.vz *= 0.3;
    victim.facing = Math.atan2(-ux, -uz);
    emit('nutmeg', p.index, victim.index, p.team, 0, 'nutmeg');
  }

  /** The way round a nutmegged defender and on to the ball. Writes into `steer`; false = the stick decides. */
  const steer = { x: 0.5, z: 0.5, pace: 0.5 };
  function steerNutmeg(p: SimPlayer, mx: number, mz: number, len: number): boolean {
    const q = players[p.megVictim];
    const f = hyp(ball.vx, ball.vz);
    // Where the ball goes: along its own line.
    const ux = f > 0.1 ? ball.vx / f : Math.sin(p.facing);
    const uz = f > 0.1 ? ball.vz / f : Math.cos(p.facing);
    let tx: number;
    let tz: number;
    const past = (p.x - q.x) * ux + (p.z - q.z) * uz >= 0.1;
    if (p.activeSkill === 'airbeat' && past) {
      // Under the ball as it comes down, neither early nor late.
      const fall = (ball.vy + Math.sqrt(ball.vy * ball.vy + 2 * T.GRAVITY * Math.max(0, ball.y - T.AIR_COLLECT))) / T.GRAVITY;
      const dx = ball.x + ball.vx * fall - p.x;
      const dz = ball.z + ball.vz * fall - p.z;
      const k = 1 / Math.max(0.3, hyp(dx, dz), Math.max(fall, 0.08) * p.sprintSpeed);
      steer.x = dx * k;
      steer.z = dz * k;
      return true;
    }
    if (!past) {
      tx = q.x - uz * p.skillSide * T.MEG_WIDE + ux * 0.25;
      tz = q.z + ux * p.skillSide * T.MEG_WIDE + uz * 0.25;
    } else {
      tx = ball.x + ball.vx * 0.15;
      tz = ball.z + ball.vz * 0.15;
    }
    const dx = tx - p.x;
    const dz = tz - p.z;
    const d = hyp(dx, dz);
    if (d < 0.05) return false;
    // Past the defender, a stick that clearly asks for somewhere else is obeyed.
    if (len > 0.5 && (mx * dx + mz * dz) / (len * d) < 0.2 && p.skillTime < T.MEG_TIME - 0.35) return false;
    steer.x = dx / d;
    steer.z = dz / d;
    return true;
  }

  function doSkill(p: SimPlayer, id: MoveId, it: PlayerIntent, sideIn: number): boolean {
    if (!p.hasBall || p.skillCooldown > 0) return false;
    // The user strings moves together: a step-over may flow into the next one.
    const chain = p.human && p.activeSkill === 'stepover' && p.skillTime <= T.STEPOVER_TIME - T.STEPOVER_CHAIN;
    if (p.activeSkill !== null && !chain) return false;
    const def = MOVES[id];
    // The flick, the ball over the head and the fake shot have actions of their own.
    if (!def || def.on === 'flick' || id === 'fakeshot') return false;
    if (!isBasicMove(id) && p.skills.indexOf(id) < 0) return false;
    const slot = MOVE_IDS.indexOf(id);
    if (p.moveCooldown[slot] > 0) return false;
    const side = sideIn > 0 ? 1 : sideIn < 0 ? -1 : 0;
    // A nutmeg waits for its moment; until then the press is neither used nor spent.
    const victim = id === 'nutmeg' ? megTarget(p, it.moveX, it.moveZ, true) : -1;
    if (id === 'nutmeg' && victim < 0) return false;
    // One move at a time for the AI, as its difficulty was tuned. The user waits per move.
    if (p.human || isBasicMove(id)) {
      p.moveCooldown[slot] = def.cooldown;
      p.skillCooldown = T.CHAIN_GAP;
    } else {
      p.skillCooldown = SKILLS[id].cooldown;
    }
    leaveStance(p, it);
    p.skillSide = side;
    stats.team[p.team].skills++;
    if (id === 'nutmeg') {
      doNutmeg(p, players[victim], it);
      return true;
    }
    endJuggle(p);
    noteTrick(p, id);
    emit('skill', p.index, -1, p.team, 0, id);

    switch (id) {
      case 'lanechange': {
        // Right of the facing (x, z) is (-z, x).
        const s = side === 0 ? 1 : side;
        p.activeSkill = 'lanechange';
        p.skillTime = T.LANE_TIME;
        p.lock = T.LANE_TIME;
        p.skillSide = s;
        p.skillSpeed = Math.max(0, p.vx * Math.sin(p.facing) + p.vz * Math.cos(p.facing)) * T.LANE_KEEP;
        p.lungeDX = -Math.cos(p.facing) * s;
        p.lungeDZ = Math.sin(p.facing) * s;
        break;
      }
      case 'dragback': {
        p.activeSkill = 'dragback';
        p.skillTime = T.DRAG_TIME;
        p.lock = T.DRAG_TIME;
        break;
      }
      case 'feint': {
        const s = side === 0 ? 1 : side;
        p.activeSkill = 'feint';
        p.skillTime = T.FEINT_TIME;
        p.lock = T.FEINT_TIME;
        p.skillSide = s;
        p.lungeDX = Math.sin(p.facing - s * T.FEINT_ANGLE);
        p.lungeDZ = Math.cos(p.facing - s * T.FEINT_ANGLE);
        wrongFoot(p, T.FEINT_RANGE, T.FEINT_STUN);
        break;
      }
      case 'stepover': {
        p.activeSkill = 'stepover';
        p.skillTime = T.STEPOVER_TIME;
        if (side !== 0) {
          p.lungeDX = Math.sin(p.facing - side * T.STEPOVER_ANGLE);
          p.lungeDZ = Math.cos(p.facing - side * T.STEPOVER_ANGLE);
        }
        wrongFoot(p, T.STEPOVER_RANGE, T.STEPOVER_STUN);
        break;
      }
      case 'roulette': {
        p.activeSkill = 'roulette';
        p.skillTime = T.ROULETTE_TIME;
        p.lock = T.ROULETTE_TIME;
        // Carry on along the current run through the spin.
        const sp = hyp(p.vx, p.vz);
        if (sp > 0.5) {
          p.lungeDX = p.vx / sp;
          p.lungeDZ = p.vz / sp;
        } else {
          p.lungeDX = Math.sin(p.facing);
          p.lungeDZ = Math.cos(p.facing);
        }
        break;
      }
      case 'rainbow': {
        let dirX = Math.sin(p.facing);
        let dirZ = Math.cos(p.facing);
        const len = hyp(it.moveX, it.moveZ);
        if (len > 0.3 && len === len) {
          dirX = it.moveX / len;
          dirZ = it.moveZ / len;
        }
        const flight = (2 * T.RAINBOW_VY) / T.GRAVITY;
        const run = hyp(p.vx, p.vz);
        const dist = Math.max(T.RAINBOW_DIST, run * flight * 0.95);
        // Whoever stands under the flight is beaten by it, once it is collected.
        let under = -1;
        let underD = dist;
        for (let i = 0; i < n; i++) {
          const q = players[i];
          if (q.team === p.team || q.out) continue;
          const along = (q.x - p.x) * dirX + (q.z - p.z) * dirZ;
          if (along > 0.3 && along < underD && Math.abs((q.x - p.x) * dirZ - (q.z - p.z) * dirX) < 0.8) {
            under = i;
            underD = along;
          }
        }
        if (under >= 0) trickPast(p, players[under], PANNA_POINTS.air);
        releaseBall(p);
        ball.x = p.x + dirX * 0.3;
        ball.z = p.z + dirZ * 0.3;
        ball.y = R + 0.05;
        ball.vx = (dirX * dist) / flight;
        ball.vz = (dirZ * dist) / flight;
        ball.vy = T.RAINBOW_VY;
        ball.curlTime = 0;
        ball.heavy = false;
        ball.passTargetId = null;
        ball.lobBy = p.index;
        markTouch(p);
        lastKick = KICK_NONE;
        lastKicker = -1;
        p.facing = Math.atan2(dirX, dirZ);
        p.activeSkill = 'rainbow';
        p.skillTime = flight;
        p.lock = T.RAINBOW_LOCK;
        p.noTouch = T.KICK_NO_TOUCH;
        break;
      }
      case 'powershot': {
        p.activeSkill = 'powershot';
        p.skillTime = T.POWERSHOT_WINDUP;
        p.lock = T.POWERSHOT_WINDUP;
        break;
      }
      case 'curveshot': {
        fireCurveShot(p, it.moveZ === it.moveZ ? it.moveZ : 0);
        break;
      }
    }
    return true;
  }

  /* ---------------- street stance ---------------- */

  /** Turn to the nearest opponent, and stay with that one unless somebody else is clearly nearer. */
  function watchNearest(p: SimPlayer): void {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const q = players[i];
      if (q.team === p.team) continue;
      const d = hyp(q.x - p.x, q.z - p.z) - (i === p.stanceFoe ? T.STANCE_KEEP : 0);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    p.stanceFoe = best;
  }

  /** Heading of the body in the stance, with the ball under that foot (+1 right, -1 left). */
  function stanceYaw(p: SimPlayer, foot: number): number {
    const q = p.stanceFoe >= 0 ? players[p.stanceFoe] : null;
    return q !== null ? Math.atan2(q.x - p.x, q.z - p.z) - foot * T.STANCE_TURN : p.facing;
  }

  /** Start, keep up or end the stance, as the player asks and as the moment allows. */
  function holdStance(p: SimPlayer, it: PlayerIntent): void {
    const on = it.stance === true && p.hasBall && !p.juggling && p.stun <= 0 && p.lock <= 0 && p.activeSkill === null;
    if (!on) {
      if (p.stance && p.hasBall && p.stun <= 0 && p.activeSkill === null && hyp(it.moveX, it.moveZ) > 0.5 && p.stanceTime >= T.BURST_HOLD && p.shield > 0) {
        // Slow, slow, gone.
        p.burst = T.BURST_TIME;
        emit('burst', p.index, p.stanceFoe, p.team, 0);
      }
      p.stance = false;
      p.stanceTime = 0;
      if (p.stanceUsed > 0) p.stanceUsed = Math.max(0, p.stanceUsed - dt * T.STANCE_RECOVER);
    } else {
      if (!p.stance) p.stanceFoe = -1;
      watchNearest(p);
      if (!p.stance) {
        p.stance = true;
        // The foot that needs the smaller turn. Coming straight at them either will do: then the chest goes to the near touchline.
        const right = stanceYaw(p, 1);
        const left = stanceYaw(p, -1);
        const turnR = 1 - Math.cos(right - p.facing) - 0.3 * Math.cos(right);
        const turnL = 1 - Math.cos(left - p.facing) - 0.3 * Math.cos(left);
        p.stanceFoot = turnR <= turnL ? 1 : -1;
        emit('stance', p.index, p.stanceFoe, p.team, 0);
      }
      p.stanceUsed = Math.min(T.STANCE_WORN, p.stanceUsed + dt);
      p.stanceTime += dt;
    }
    p.shield = clamp((T.STANCE_WORN - p.stanceUsed) / (T.STANCE_WORN - T.STANCE_FRESH), 0, 1);
  }

  /** Shut the legs in front of a carrier, as the player asks and as the moment allows. */
  function holdJockey(p: SimPlayer, it: PlayerIntent): void {
    p.jockey = false;
    if (it.jockey !== true || p.hasBall || p.stun > 0 || p.lock > 0 || p.lungeTime > 0 || ball.owner < 0) return;
    const c = players[ball.owner];
    p.jockey = c.team !== p.team && hyp(c.x - p.x, c.z - p.z) < T.JOCKEY_RANGE;
  }

  /** An action out of the stance starts from the front: the way the stick points, or square to the opponent. */
  function leaveStance(p: SimPlayer, it: PlayerIntent): void {
    if (!p.stance) return;
    p.stance = false;
    p.stanceTime = 0;
    const q = p.stanceFoe >= 0 ? players[p.stanceFoe] : null;
    if (hyp(it.moveX, it.moveZ) > 0.25) p.facing = Math.atan2(it.moveX, it.moveZ);
    else if (q !== null) p.facing = Math.atan2(q.x - p.x, q.z - p.z);
  }

  function applyAction(p: SimPlayer, a: PlayerAction, it: PlayerIntent): boolean {
    if (p.stun > 0 || p.lock > 0) return false;
    switch (a.type) {
      case 'pass':
        if (!p.hasBall) return false;
        leaveStance(p, it);
        if (p.juggling) {
          // Out of the air there is one pass: lifted to a teammate.
          const mate = findPlayer(a.targetId);
          if (mate !== null && !mate.out) doLob(p, mate);
          else doPass(p, a.targetId);
        } else if (a.style === 'wall') {
          if (!doWallPass(p, it)) doPass(p, a.targetId);
        } else doPass(p, a.targetId, a.style);
        return true;
      case 'shoot':
        if (!p.hasBall) return false;
        leaveStance(p, it);
        if (a.fake) return doFake(p, it);
        if (a.chip) doChip(p, a.aimZ);
        else if (p.juggling) doVolley(p, a.power, a.aimZ);
        else doShoot(p, a.power, a.aimZ);
        return true;
      case 'flick':
        leaveStance(p, it);
        return doFlick(p);
      case 'tackle':
        return startTackle(p);
      case 'skill':
        return doSkill(p, a.id, it, a.side ?? 0);
    }
    return false;
  }

  /* ================================================================ */
  /* Players                                                          */
  /* ================================================================ */

  function slow(p: SimPlayer, amount: number): void {
    const sp = hyp(p.vx, p.vz);
    if (sp <= amount || sp === 0) {
      p.vx = 0;
      p.vz = 0;
    } else {
      const k = (sp - amount) / sp;
      p.vx *= k;
      p.vz *= k;
    }
  }

  function keepInside(p: SimPlayer): void {
    const lx = hl - T.PLAYER_RADIUS;
    const lz = hw - T.PLAYER_RADIUS;
    if (p.x > lx) {
      p.x = lx;
      if (p.vx > 0) p.vx = 0;
    } else if (p.x < -lx) {
      p.x = -lx;
      if (p.vx < 0) p.vx = 0;
    }
    if (p.z > lz) {
      p.z = lz;
      if (p.vz > 0) p.vz = 0;
    } else if (p.z < -lz) {
      p.z = -lz;
      if (p.vz < 0) p.vz = 0;
    }
  }

  function tickTimers(p: SimPlayer): void {
    if (p.lock > 0) p.lock = Math.max(0, p.lock - dt);
    if (p.skillCooldown > 0) p.skillCooldown = Math.max(0, p.skillCooldown - dt);
    if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    const cd = p.moveCooldown;
    for (let i = 0; i < cd.length; i++) if (cd[i] > 0) cd[i] = Math.max(0, cd[i] - dt);
    if (p.noTouch > 0) p.noTouch = Math.max(0, p.noTouch - dt);
    if (p.protect > 0) p.protect = Math.max(0, p.protect - dt);
    if (p.burst > 0) p.burst = Math.max(0, p.burst - dt);
    if (p.juggling) p.juggleTime += dt;
  }

  /** Bring the velocity toward (tx, tz) by at most `amount`. */
  function approach(p: SimPlayer, tx: number, tz: number, amount: number): void {
    const dx = tx - p.vx;
    const dz = tz - p.vz;
    const d = hyp(dx, dz);
    const k = d > amount ? amount / d : 1;
    p.vx += dx * k;
    p.vz += dz * k;
  }

  /** Velocity and facing for a run toward the unit stick direction (ux, uz) at speed `want`. */
  function run(p: SimPlayer, ux: number, uz: number, want: number): void {
    const v = hyp(p.vx, p.vz);
    const ctrl = a01(p.attrs.dribbling);
    const push = p.hasBall ? T.PUSH_WITH_BALL : 1;
    const turnRate = p.hasBall ? lerp(T.TURN_WITH_BALL_MIN, T.TURN_WITH_BALL_MAX, ctrl) : T.TURN_RATE;
    const heading = Math.atan2(ux, uz);
    const cos = v > 0.01 ? (p.vx * ux + p.vz * uz) / v : 1;
    const accel = lerp(T.ACCEL_START, T.ACCEL_END, clamp(v / p.sprintSpeed, 0, 1)) * push;

    if (v > T.PIVOT_SPEED && cos < T.PLANT_COS) {
      // Right round: the front foot goes down and takes the speed off before the push the other way.
      p.planting = true;
      slow(p, T.PLANT_DECEL * push * dt);
      p.facing = turnToward(p.facing, heading, T.PLANT_TURN_RATE * dt);
      return;
    }
    if (v < T.PIVOT_SPEED) {
      // Hardly moving: step off in any direction.
      approach(p, ux * want, uz * want, accel * dt);
    } else {
      // Carve: the run bends toward the stick, and gives up some speed while it does.
      const grip = T.GRIP * (p.hasBall ? lerp(T.GRIP_BALL_MIN, T.GRIP_BALL_MAX, ctrl) : 1);
      const way = turnToward(Math.atan2(p.vx, p.vz), heading, (grip / v) * dt);
      const aim = want * (1 - (1 - T.TURN_SCRUB) * clamp(1 - cos, 0, 1));
      const next = aim > v ? Math.min(aim, v + accel * dt) : Math.max(aim, v - T.BRAKE * push * dt);
      p.vx = Math.sin(way) * next;
      p.vz = Math.cos(way) * next;
    }
    p.facing = turnToward(p.facing, heading, turnRate * dt);
  }

  function movePlayer(p: SimPlayer, it: PlayerIntent): void {
    let mx = it.moveX;
    let mz = it.moveZ;
    if (mx !== mx || mz !== mz) {
      mx = 0;
      mz = 0;
    }
    let len = hyp(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
      len = 1;
    }
    if (len < T.MOVE_DEADZONE) {
      mx = 0;
      mz = 0;
      len = 0;
    }

    // Skill in progress.
    let rouletteExit = false;
    if (p.activeSkill !== null) {
      p.skillTime -= dt;
      if (p.skillTime <= 0) {
        const ended = p.activeSkill;
        p.activeSkill = null;
        p.skillTime = 0;
        if (ended === 'powershot' && p.hasBall && p.stun <= 0) {
          p.lock = 0;
          firePowerShot(p, mz);
        } else if (ended === 'roulette') {
          rouletteExit = true;
        }
      }
    }

    holdStance(p, it);
    holdJockey(p, it);
    if (p.juggling && it.sprint) endJuggle(p);
    let sprinting = false;
    p.planting = false;
    if (p.exitPush > 0) p.exitPush = Math.max(0, p.exitPush - dt);
    const ease = T.MOMENTUM ? T.SKILL_ACCEL * dt : Infinity;

    if (p.stun > 0) {
      p.stun = Math.max(0, p.stun - dt);
      p.lungeTime = 0;
      slow(p, T.STUN_DECEL * dt);
    } else if (p.lungeTime > 0) {
      p.lungeTime -= dt;
      p.vx = p.lungeDX * T.LUNGE_SPEED;
      p.vz = p.lungeDZ * T.LUNGE_SPEED;
      if (p.lungeTime <= 0) {
        p.lungeTime = 0;
        p.vx *= 0.35;
        p.vz *= 0.35;
        if (!p.lungeHit && !p.hasBall) {
          // Thin air: a moment to get back up.
          p.stun = T.TACKLE_WHIFF_STUN;
          emit('tackleMiss', p.index, -1, p.team, 0);
        }
      }
    } else if (p.activeSkill === 'roulette') {
      const sp = p.maxSpeed * T.ROULETTE_SPEED;
      approach(p, p.lungeDX * sp, p.lungeDZ * sp, ease);
    } else if (p.activeSkill === 'lanechange') {
      approach(p, Math.sin(p.facing) * p.skillSpeed + p.lungeDX * T.LANE_SPEED, Math.cos(p.facing) * p.skillSpeed + p.lungeDZ * T.LANE_SPEED, ease);
    } else if (p.activeSkill === 'dragback') {
      approach(p, -Math.sin(p.facing) * T.DRAG_SPEED, -Math.cos(p.facing) * T.DRAG_SPEED, ease);
    } else if (p.activeSkill === 'feint') {
      if (p.skillTime > T.FEINT_TIME - T.FEINT_FAKE) {
        // Sell it: the run keeps most of its pace and the weight goes to the wrong side.
        const s = -p.skillSide * T.FEINT_FAKE_SPEED;
        const keep = Math.max(0, p.vx * Math.sin(p.facing) + p.vz * Math.cos(p.facing));
        approach(p, Math.sin(p.facing) * keep - Math.cos(p.facing) * s, Math.cos(p.facing) * keep + Math.sin(p.facing) * s, ease);
      } else {
        const sp = p.sprintSpeed * T.FEINT_BURST;
        approach(p, p.lungeDX * sp, p.lungeDZ * sp, ease);
        p.facing = turnToward(p.facing, Math.atan2(p.lungeDX, p.lungeDZ), T.TURN_RATE * dt);
      }
    } else if (p.activeSkill === 'fakeshot') {
      if (p.skillTime > T.FAKE_TIME - T.FAKE_HOLD) slow(p, T.BRAKE * dt);
      else {
        const sp = p.sprintSpeed * T.FAKE_SPEED;
        approach(p, p.lungeDX * sp, p.lungeDZ * sp, ease);
        p.facing = turnToward(p.facing, Math.atan2(p.lungeDX, p.lungeDZ), T.TURN_RATE * dt);
      }
    } else if ((p.activeSkill === 'nutmeg' || p.activeSkill === 'airbeat') && steerNutmeg(p, mx, mz, len)) {
      const sp = p.sprintSpeed * 1.05;
      approach(p, steer.x * sp, steer.z * sp, (ease === Infinity ? 1 : 0.6) * T.SKILL_ACCEL * dt);
      p.facing = turnToward(p.facing, Math.atan2(steer.x, steer.z), T.TURN_RATE * dt);
      sprinting = true;
    } else if (p.stance) {
      // The sole rolls the ball where the stick points, the body creeps along and stays turned to the opponent.
      const fast = p.vx * p.vx + p.vz * p.vz > T.STANCE_SPEED * T.STANCE_SPEED * 1.2;
      approach(p, mx * T.STANCE_SPEED, mz * T.STANCE_SPEED, (fast ? T.BRAKE * T.PUSH_WITH_BALL : T.STANCE_ACCEL) * dt);
      p.facing = turnToward(p.facing, stanceYaw(p, p.stanceFoot), T.STANCE_TURN_RATE * dt);
    } else if (p.jockey) {
      // Short steps in any direction, the chest to the ball.
      approach(p, mx * T.JOCKEY_SPEED, mz * T.JOCKEY_SPEED, T.JOCKEY_ACCEL * dt);
      p.facing = turnToward(p.facing, Math.atan2(ball.x - p.x, ball.z - p.z), T.JOCKEY_TURN_RATE * dt);
    } else {
      const meeting = wallRun.by === p.index && steerWall(p, mx, mz, len);
      if (meeting) {
        mx = steer.x * steer.pace;
        mz = steer.z * steer.pace;
        len = steer.pace;
      }
      if (p.activeSkill === 'stepover' && p.skillSide !== 0 && p.skillTime > T.STEPOVER_TIME - T.STEPOVER_STEER) {
        // The side was part of the pattern: leave that way before the stick takes over again.
        mx = p.lungeDX;
        mz = p.lungeDZ;
        len = 1;
      }
      if (rouletteExit && len > 0) {
        // Out of the spin facing the stick, already moving that way.
        if (T.MOMENTUM) p.exitPush = T.ROULETTE_EXIT_TIME;
        else {
          const sp = p.maxSpeed * T.ROULETTE_EXIT_SPEED;
          p.vx = (mx / len) * sp;
          p.vz = (mz / len) * sp;
        }
        p.facing = Math.atan2(mx, mz);
      }
      const wantSprint = it.sprint && len > 0.5 && !p.winded && p.stamina > 0 && p.lock <= 0;
      let top = wantSprint ? p.sprintSpeed : p.maxSpeed;
      if (p.hasBall) top *= lerp(T.DRIBBLE_SPEED_MIN, T.DRIBBLE_SPEED_MAX, a01(p.attrs.dribbling));
      if (p.juggling) top = T.JUGGLE_SPEED;
      if (p.activeSkill === 'stepover') top = p.sprintSpeed * T.STEPOVER_BURST;
      else if (p.burst > 0) top = p.sprintSpeed * T.BURST_SPEED;
      else if (p.activeSkill === 'powershot') top *= T.POWERSHOT_MOVE;
      else if (p.lock > 0 && !meeting) top *= T.LOCK_MOVE;

      // The burst of a step-over and the way out of a spin push harder than a run does.
      const forced = p.burst > 0 ? T.BURST_ACCEL : p.exitPush > 0 ? T.ROULETTE_EXIT_ACCEL : p.activeSkill === 'stepover' || p.activeSkill === 'powershot' ? T.ACCEL_WITH_BALL : 0;
      const momentum = T.MOMENTUM && forced === 0;
      if (!momentum) approach(p, mx * top, mz * top, (forced > 0 ? forced : p.hasBall ? T.ACCEL_WITH_BALL : T.ACCEL) * dt);
      else if (len > 0) run(p, mx / len, mz / len, top * len);
      else slow(p, T.BRAKE * (p.hasBall ? T.PUSH_WITH_BALL : 1) * dt);

      if (len > 0) {
        if (momentum) {
          // run() has turned the body along with the speed.
        } else {
        const rate = p.hasBall ? lerp(T.TURN_WITH_BALL_MIN, T.TURN_WITH_BALL_MAX, a01(p.attrs.dribbling)) : T.TURN_RATE;
        p.facing = turnToward(p.facing, Math.atan2(mx, mz), rate * dt);
        }
      } else if (!p.hasBall) {
        // Standing without the ball: watch it.
        const bx = ball.x - p.x;
        const bz = ball.z - p.z;
        if (bx * bx + bz * bz > 0.25) p.facing = turnToward(p.facing, Math.atan2(bx, bz), T.IDLE_TURN_RATE * dt);
      }

      const speed = hyp(p.vx, p.vz);
      sprinting = wantSprint && speed > p.maxSpeed * 0.7;
    }

    // Stamina.
    if (sprinting) {
      p.stamina -= dt * p.sprintDrain;
      if (p.stamina <= 0) {
        p.stamina = 0;
        p.winded = true;
      }
    } else {
      const moving = p.vx * p.vx + p.vz * p.vz > 1;
      p.stamina = Math.min(1, p.stamina + dt * (moving ? T.STAMINA_REC_MOVE : T.STAMINA_REC_IDLE));
      if (p.winded && p.stamina >= T.WINDED_UNTIL) p.winded = false;
    }
    p.sprinting = sprinting;

    p.x += p.vx * dt;
    p.z += p.vz * dt;
    keepInside(p);
  }

  const beating = (p: SimPlayer): boolean => p.activeSkill === 'roulette' || p.activeSkill === 'nutmeg' || p.activeSkill === 'airbeat';

  function separatePlayers(): void {
    for (let i = 0; i < n; i++) {
      const a = players[i];
      if (a.out) continue;
      for (let j = i + 1; j < n; j++) {
        const b = players[j];
        if (b.out) continue;
        // A rainbow flick is run through: the flicker is not held up by the body in front.
        if ((a.activeSkill === 'rainbow' || b.activeSkill === 'rainbow') && a.team !== b.team) continue;
        // Beaten by a spin or a nutmeg: a shoulder's width is enough to get by.
        const slip = a.team !== b.team && ((beating(a) && b.stun > 0) || (beating(b) && a.stun > 0));
        const min = slip ? T.SLIP_SEP : T.PLAYER_MIN_SEP;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2);
        if (d < 1e-4) {
          dx = 1;
          dz = 0;
          d = 1;
        }
        const push = (min - Math.min(d, min)) * 0.5;
        dx /= d;
        dz /= d;
        a.x -= dx * push;
        a.z -= dz * push;
        b.x += dx * push;
        b.z += dz * push;
        keepInside(a);
        keepInside(b);
      }
    }
  }

  /** Formation anchors: the shape slides with the ball and pushes up in possession. */
  function updateAnchors(): void {
    for (let i = 0; i < n; i++) {
      const p = players[i];
      const s = world.attackSign[p.team];
      const ballU = (ball.x * s) / hl;
      const push = ball.lastTouchTeam === null ? 0 : ball.lastTouchTeam === p.team ? T.ANCHOR_PUSH : -T.ANCHOR_PUSH;
      const u = clamp(p.baseU + ballU * T.ANCHOR_FOLLOW_U + push, -0.86, 0.8);
      p.homeX = u * hl * s;
      p.homeZ = clamp(p.baseLane * hw + ball.z * T.ANCHOR_FOLLOW_Z, -(hw - 1), hw - 1);
    }
  }

  /* ================================================================ */
  /* Ball                                                             */
  /* ================================================================ */

  function inGoalMouth(z: number, y: number): boolean {
    return Math.abs(z) < ghw - T.POST_RADIUS - 0.02 && y < gh - T.POST_RADIUS;
  }

  /** The ball rises and falls in front of the one who keeps it up. */
  function keepUp(o: SimPlayer): void {
    const tx = o.x + Math.sin(o.facing) * T.JUGGLE_DIST;
    const tz = o.z + Math.cos(o.facing) * T.JUGGLE_DIST;
    const k = 1 - Math.exp(-T.JUGGLE_RATE * dt);
    const ox = ball.x;
    const oz = ball.z;
    const bx = ox + o.vx * dt;
    const bz = oz + o.vz * dt;
    ball.x = clamp(bx + (tx - bx) * k, -(hl - R), hl - R);
    ball.z = clamp(bz + (tz - bz) * k, -(hw - R), hw - R);
    ball.vx = (ball.x - ox) / dt;
    ball.vz = (ball.z - oz) / dt;
    ball.vy -= T.GRAVITY * dt;
    ball.y += ball.vy * dt;
    o.dribblePhase = clamp((T.JUGGLE_VY - ball.vy) / (2 * T.JUGGLE_VY), 0, 0.999);
    if (ball.vy < 0 && ball.y <= T.JUGGLE_LOW) {
      if (o.juggleLeft <= 0) {
        o.juggling = false;
        o.dribblePhase = 0;
        return;
      }
      o.juggleLeft--;
      o.dribblePhase = 0;
      ball.y = T.JUGGLE_LOW;
      ball.vy = T.JUGGLE_VY;
      emit('juggle', o.index, -1, o.team, 0);
    }
  }

  function dribble(o: SimPlayer): void {
    if (o.juggling) {
      keepUp(o);
      return;
    }
    const sp = hyp(o.vx, o.vz);
    const ctrl = a01(o.attrs.dribbling);
    let dist: number = T.DRIBBLE_DIST;
    let rate = lerp(T.DRIBBLE_RATE_MIN, T.DRIBBLE_RATE_MAX, ctrl);
    if (o.activeSkill === 'roulette') {
      dist = T.ROULETTE_BALL_DIST;
      rate = T.DRIBBLE_RATE_MAX;
    } else {
      // Each touch pushes the ball ahead and the feet catch it up: looser at pace, tighter with skill.
      let loose = T.DRIBBLE_LOOSE_RUN * (1 - ctrl) * Math.min(1, sp / o.sprintSpeed);
      if (o.sprinting) loose += T.DRIBBLE_LOOSE_SPRINT * (1 - ctrl * T.DRIBBLE_SPRINT_CTRL);
      o.dribblePhase += (sp * dt) / (T.TOUCH_STRIDE + T.TOUCH_STRIDE_PER_SPEED * sp);
      if (o.dribblePhase > 1) o.dribblePhase -= 1;
      // The boot sends it off at once, then the runner gains on it until the next touch.
      const u = o.dribblePhase;
      dist += loose * 6 * u * (1 - u) * (1 - u);
    }
    let tx = o.x + Math.sin(o.facing) * dist;
    let tz = o.z + Math.cos(o.facing) * dist;
    if (o.stance) {
      // Under the sole, on the side away from the opponent. Right of the facing (x, z) is (-z, x).
      const aside = o.stanceFoot * T.STANCE_BALL_SIDE;
      tx = o.x + Math.sin(o.facing) * T.STANCE_BALL_AHEAD - Math.cos(o.facing) * aside + o.vx * T.STANCE_BALL_LEAD;
      tz = o.z + Math.cos(o.facing) * T.STANCE_BALL_AHEAD + Math.sin(o.facing) * aside + o.vz * T.STANCE_BALL_LEAD;
      rate = T.STANCE_BALL_RATE;
    }
    const ox = ball.x;
    const oz = ball.z;
    let bx = ox + o.vx * dt;
    let bz = oz + o.vz * dt;
    const k = 1 - Math.exp(-rate * dt);
    bx += (tx - bx) * k;
    bz += (tz - bz) * k;

    // The carrier can walk the ball into the goal; everywhere else the walls hold it in.
    bz = clamp(bz, -(hw - R), hw - R);
    const limX = hl - R;
    if (Math.abs(bx) > limX && !inGoalMouth(bz, R)) bx = bx > 0 ? limX : -limX;

    ball.x = bx;
    ball.z = bz;
    ball.vx = (bx - ox) / dt;
    ball.vz = (bz - oz) / dt;
    if (ball.y > R) {
      // Still coming down to the feet.
      ball.vy -= T.GRAVITY * dt;
      ball.y += ball.vy * dt;
    }
    if (ball.y <= R) {
      ball.y = R;
      ball.vy = 0;
    }
  }

  function wallHit(speed: number): void {
    if (speed > 1.2) emit('wall', -1, -1, -1, clamp(speed / 16, 0, 1));
  }

  /** Circle-against-circle bounce in a 2D plane; returns the new velocity through out[]. */
  const bounceOut = [0, 0];
  function bounceOff(nx: number, ny: number, vx: number, vy: number, rest: number): boolean {
    const vn = vx * nx + vy * ny;
    if (vn >= 0) {
      bounceOut[0] = vx;
      bounceOut[1] = vy;
      return false;
    }
    bounceOut[0] = vx - (1 + rest) * vn * nx;
    bounceOut[1] = vy - (1 + rest) * vn * ny;
    return true;
  }

  function collideGoalFrame(s: number): void {
    const px = s * hl;
    const reach = R + T.POST_RADIUS;
    // Posts.
    if (ball.y < gh + T.POST_RADIUS) {
      for (let k = -1; k <= 1; k += 2) {
        const pz = k * ghw;
        const dx = ball.x - px;
        const dz = ball.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= reach * reach || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const nz = dz / d;
        ball.x = px + nx * reach;
        ball.z = pz + nz * reach;
        const impact = -(ball.vx * nx + ball.vz * nz);
        if (bounceOff(nx, nz, ball.vx, ball.vz, T.POST_REST)) {
          ball.vx = bounceOut[0];
          ball.vz = bounceOut[1];
          ball.curlTime = 0;
          if (impact > 1) emit('post', -1, -1, -1, clamp(impact / 16, 0, 1));
        }
      }
    }
    // Crossbar.
    if (Math.abs(ball.z) < ghw) {
      const dx = ball.x - px;
      const dy = ball.y - gh;
      const d2 = dx * dx + dy * dy;
      if (d2 < reach * reach && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        ball.x = px + nx * reach;
        ball.y = Math.max(R, gh + ny * reach);
        const impact = -(ball.vx * nx + ball.vy * ny);
        if (bounceOff(nx, ny, ball.vx, ball.vy, T.POST_REST)) {
          ball.vx = bounceOut[0];
          ball.vy = bounceOut[1];
          ball.curlTime = 0;
          if (impact > 1) emit('post', -1, -1, -1, clamp(impact / 16, 0, 1));
        }
      }
    }
  }

  function collideWalls(): void {
    const limZ = hw - R;
    if (ball.z > limZ) {
      ball.z = limZ;
      if (ball.vz > 0) {
        wallHit(ball.vz);
        ball.vz = -ball.vz * T.WALL_REST;
        ball.vx *= T.WALL_SLIDE;
        ball.curlTime = 0;
      }
    } else if (ball.z < -limZ) {
      ball.z = -limZ;
      if (ball.vz < 0) {
        wallHit(-ball.vz);
        ball.vz = -ball.vz * T.WALL_REST;
        ball.vx *= T.WALL_SLIDE;
        ball.curlTime = 0;
      }
    }

    const limX = hl - R;
    const ax = Math.abs(ball.x);
    if (ax > limX) {
      const s = ball.x > 0 ? 1 : -1;
      if (Math.abs(ball.z) < ghw + R + T.POST_RADIUS + 0.02) collideGoalFrame(s);
      if (Math.abs(ball.x) > limX && !inGoalMouth(ball.z, ball.y)) {
        ball.x = s * limX;
        if (ball.vx * s > 0) {
          wallHit(ball.vx * s);
          ball.vx = -ball.vx * T.WALL_REST;
          ball.vz *= T.WALL_SLIDE;
          ball.curlTime = 0;
        }
      }
    }
  }

  function integrateBall(h: number): void {
    const curling = ball.curlTime > 0;
    if (curling) {
      ball.vx += ball.curlAx * h;
      ball.vz += ball.curlAz * h;
      ball.curlTime -= h;
    }
    const airborne = ball.y > R + 0.002 || ball.vy > 0;
    if (airborne) {
      ball.vy -= T.GRAVITY * h;
      if (!curling) {
        const k = 1 - T.AIR_DRAG * h;
        ball.vx *= k;
        ball.vz *= k;
      }
    } else {
      ball.vy = 0;
      if (!curling) {
        const sp = hyp(ball.vx, ball.vz);
        if (sp > 0) {
          const ns = Math.max(0, sp - (T.ROLL_DECEL + T.ROLL_DRAG * sp) * h);
          ball.vx *= ns / sp;
          ball.vz *= ns / sp;
        }
      }
    }
    ball.x += ball.vx * h;
    ball.y += ball.vy * h;
    ball.z += ball.vz * h;
    if (ball.y < R) {
      ball.y = R;
      if (ball.vy < -T.BOUNCE_MIN_SPEED) {
        emit('bounce', -1, -1, -1, clamp(-ball.vy / 9, 0, 1));
        ball.vy = -ball.vy * T.BOUNCE_REST;
        ball.vx *= T.BOUNCE_FRICTION;
        ball.vz *= T.BOUNCE_FRICTION;
      } else {
        ball.vy = 0;
      }
      ball.lobBy = -1;
    }
    // A rainbow flick is anyone's once it has come back down to playing height.
    if (ball.lobBy >= 0 && ball.vy < 0 && ball.y < T.PICKUP_HEIGHT) ball.lobBy = -1;
  }

  function deflect(p: SimPlayer, dx: number, dz: number, d: number): void {
    let nx: number;
    let nz: number;
    if (d > 1e-4) {
      nx = dx / d;
      nz = dz / d;
    } else {
      const sp = hyp(ball.vx, ball.vz);
      nx = sp > 0 ? -ball.vx / sp : 1;
      nz = sp > 0 ? -ball.vz / sp : 0;
    }
    const rvx = ball.vx - p.vx;
    const rvz = ball.vz - p.vz;
    const vn = rvx * nx + rvz * nz;
    if (vn >= 0) return;

    if (ball.heavy && ball.lastTouchTeam !== p.team) {
      // Power shot: the blocker goes down and the ball carries on, a little slower and a little off line.
      const sp = hyp(ball.vx, ball.vz);
      const ux = sp > 0 ? ball.vx / sp : 0;
      const uz = sp > 0 ? ball.vz / sp : 0;
      p.stun = T.POWERSHOT_KNOCK_STUN;
      p.noTouch = T.POWERSHOT_KNOCK_STUN;
      p.lungeTime = 0;
      p.vx += ux * T.POWERSHOT_KNOCK_PUSH;
      p.vz += uz * T.POWERSHOT_KNOCK_PUSH;
      const off = tri() * 0.12;
      const c = Math.cos(off);
      const s = Math.sin(off);
      ball.vx = (ux * c + uz * s) * sp * T.POWERSHOT_KEEP;
      ball.vz = (uz * c - ux * s) * sp * T.POWERSHOT_KEEP;
      ball.heavy = false;
      stats.team[p.team].blocks++;
      emit('stun', p.index, lastKicker, p.team, 1);
      return;
    }

    const reach = T.BODY_RADIUS + R;
    ball.x = p.x + nx * reach;
    ball.z = p.z + nz * reach;
    const k = (1 + T.BLOCK_REST) * vn;
    ball.vx = (rvx - k * nx) * T.BLOCK_KEEP + p.vx;
    ball.vz = (rvz - k * nz) * T.BLOCK_KEEP + p.vz;
    ball.curlTime = 0;
    ball.passTargetId = null;
    ball.heavy = false;
    stats.team[p.team].blocks++;
    emit('block', p.index, -1, p.team, clamp(-vn / 16, 0, 1));
  }

  /** Loose ball against every player: the nearest who can control it takes it, bodies deflect it. */
  function touchPlayers(): void {
    if (ball.y > T.BODY_HEIGHT) return;
    let best = -1;
    let bestD = Infinity;
    let bestSpeed = 0;
    const pickR = T.PICKUP_RADIUS;
    const bodyR = T.BODY_RADIUS + R;
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (p.noTouch > 0) continue;
      if (ball.lobBy >= 0 && ball.lobBy !== i) continue;
      const dx = ball.x - p.x;
      const dz = ball.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > pickR * pickR) continue;
      const d = Math.sqrt(d2);

      if (p.stun <= 0 && ball.y <= T.PICKUP_HEIGHT) {
        const rvx = ball.vx - p.vx;
        const rvz = ball.vz - p.vz;
        const rs = Math.sqrt(rvx * rvx + rvz * rvz + ball.vy * ball.vy * 0.25);
        let ctrl = controlSpeed(p.attrs);
        if (ball.passTargetId === p.id) ctrl *= T.RECEIVE_BONUS;
        if (ball.heavy && ball.lastTouchTeam !== p.team) ctrl = 0;
        if (rs <= ctrl) {
          if (d < bestD) {
            best = i;
            bestD = d;
            bestSpeed = rs;
          }
          continue;
        }
      }
      if (d < bodyR && ball.lobBy !== i) deflect(p, dx, dz, d);
    }
    if (best >= 0) {
      const p = players[best];
      giveBall(p);
      emit('trap', best, -1, p.team, clamp(bestSpeed / 18, 0, 1));
    }
  }

  function stepNet(): void {
    // The ball dies in the net.
    ball.vy -= T.GRAVITY * dt;
    const k = Math.exp(-T.NET_DRAG * dt);
    ball.vx *= k;
    ball.vz *= k;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.z += ball.vz * dt;
    if (ball.y < R) {
      ball.y = R;
      ball.vy = ball.vy < -1.5 ? -ball.vy * 0.3 : 0;
    }
    if (ball.y > gh - R) {
      ball.y = gh - R;
      if (ball.vy > 0) ball.vy = -ball.vy * 0.2;
    }
    const back = hl + T.GOAL_DEPTH - R;
    const front = hl + R * 0.5;
    const xs = ball.x * netSign;
    if (xs > back) {
      ball.x = back * netSign;
      ball.vx = -ball.vx * 0.15;
    } else if (xs < front) {
      ball.x = front * netSign;
      if (ball.vx * netSign < 0) ball.vx = 0;
    }
    const side = ghw - R;
    if (ball.z > side) {
      ball.z = side;
      ball.vz = -ball.vz * 0.15;
    } else if (ball.z < -side) {
      ball.z = -side;
      ball.vz = -ball.vz * 0.15;
    }
  }

  function scoreGoal(team: 0 | 1): void {
    let worth = 1;
    if (rules === 'panna') {
      worth = PANNA_POINTS.goal + world.bank[team];
      world.bank[0] = 0;
      world.bank[1] = 0;
    }
    world.score[team] += worth;
    let scorer = -1;
    if (ball.lastTouchTeam === team || stats.playTime - teamTouchTime[team] <= T.SCORER_WINDOW) {
      scorer = teamTouch[team];
    }
    let assist = -1;
    if (scorer >= 0) {
      const sp = players[scorer];
      stats.goals[scorer]++;
      if (sp.feeder >= 0 && sp.feeder !== scorer && stats.playTime - sp.feedTime <= T.ASSIST_WINDOW) {
        assist = sp.feeder;
        stats.assists[assist]++;
      }
    } else {
      stats.ownGoals++;
    }
    if (ball.owner >= 0) releaseBall(players[ball.owner]);
    netSign = ball.x > 0 ? 1 : -1;
    ball.inNet = true;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.lobBy = -1;
    ball.passTargetId = null;
    concededTeam = team === 0 ? 1 : 0;
    world.callerId = null;
    timers.call = 0;
    world.phase = 'goal';
    timers.phase = T.GOAL_PAUSE;
    emit('goal', scorer, assist, team, worth);
    if (rules === 'lastman') {
      leaving = pickLeaver(team, scorer, assist);
      if (leaving >= 0) emit('out', leaving, -1, team, order[team].length - 1);
    }
  }

  /** The scorer walks off; the user never does before the last goal, so for them it is the one who set it up, or another. */
  function pickLeaver(team: 0 | 1, scorer: number, assist: number): number {
    const list = order[team];
    if (list.length === 1) return list[0].index;
    for (const i of [scorer, assist]) {
      if (i >= 0 && players[i].team === team && !players[i].isUser && !players[i].out) return i;
    }
    for (const p of list) if (!p.isUser) return p.index;
    return -1;
  }

  /** True when a goal was scored. */
  function checkGoal(): boolean {
    if (Math.abs(ball.x) <= hl) return false;
    if (Math.abs(ball.z) >= ghw || ball.y >= gh) return false;
    const plusTeam: 0 | 1 = world.attackSign[0] > 0 ? 0 : 1;
    scoreGoal(ball.x > 0 ? plusTeam : plusTeam === 0 ? 1 : 0);
    return true;
  }

  function dropBall(toCentre: boolean): void {
    if (ball.owner >= 0) releaseBall(players[ball.owner]);
    const x = toCentre || ball.x !== ball.x ? 0 : clamp(ball.x * 0.5, -(hl - 2), hl - 2);
    const z = toCentre || ball.z !== ball.z ? 0 : clamp(ball.z * 0.5, -(hw - 2), hw - 2);
    ball.x = x;
    ball.z = z;
    ball.y = 2.2;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.lobBy = -1;
    ball.passTargetId = null;
    ball.inNet = false;
    lastKick = KICK_NONE;
    lastKicker = -1;
    timers.stuck = 0;
    stats.dropBalls++;
    emit('dropBall', -1, -1, -1, 0);
  }

  function stepBall(): void {
    if (ball.owner >= 0) {
      dribble(players[ball.owner]);
      checkGoal();
      return;
    }
    const speed = Math.sqrt(ball.vx * ball.vx + ball.vy * ball.vy + ball.vz * ball.vz);
    const sub = clamp(Math.ceil((speed * dt) / T.BALL_SUBSTEP_DIST), 1, T.BALL_MAX_SUBSTEPS);
    const h = dt / sub;
    for (let k = 0; k < sub; k++) {
      integrateBall(h);
      collideWalls();
      if (checkGoal()) return;
      touchPlayers();
      if (ball.owner >= 0) return;
    }
  }

  /** The safety net: nothing may leave the ball or a player in a state the match cannot recover from. */
  function safetyNet(): void {
    const sum = ball.x + ball.y + ball.z + ball.vx + ball.vy + ball.vz;
    if (sum !== sum || Math.abs(sum) === Infinity) {
      dropBall(true);
    } else if (Math.abs(ball.x) > hl + 0.05 || Math.abs(ball.z) > hw + 0.05 || ball.y > 40 || ball.y < 0) {
      // Outside the walls and not a goal.
      dropBall(false);
    } else if (ball.owner < 0) {
      const sp2 = ball.vx * ball.vx + ball.vy * ball.vy + ball.vz * ball.vz;
      if (sp2 < T.STUCK_SPEED * T.STUCK_SPEED) {
        timers.stuck += dt;
        if (timers.stuck > T.STUCK_TIME) dropBall(false);
      } else {
        timers.stuck = 0;
      }
    } else {
      timers.stuck = 0;
    }
    for (let i = 0; i < n; i++) {
      const p = players[i];
      const s = p.x + p.z + p.vx + p.vz + p.facing;
      if (s !== s || Math.abs(s) === Infinity) {
        if (p.hasBall) releaseBall(p);
        p.x = p.homeX === p.homeX ? p.homeX : 0;
        p.z = p.homeZ === p.homeZ ? p.homeZ : 0;
        p.vx = 0;
        p.vz = 0;
        p.facing = 0;
      }
    }
  }

  /* ================================================================ */
  /* Phases                                                           */
  /* ================================================================ */

  function place(p: SimPlayer, u: number, lane: number): void {
    const s = world.attackSign[p.team];
    p.x = u * hl * s;
    p.z = lane * hw * (p.team === 0 ? 1 : -1);
    p.vx = 0;
    p.vz = 0;
    p.facing = Math.atan2(-p.x, -p.z || 0.0001);
    if (Math.abs(p.x) < 0.01 && Math.abs(p.z) < 0.01) p.facing = Math.atan2(s, 0);
  }

  function setupKickoff(kickTeam: 0 | 1): void {
    if (leaving >= 0) {
      const p = players[leaving];
      leaving = -1;
      if (p.hasBall) releaseBall(p);
      p.out = true;
      p.human = false;
      p.x = 0;
      p.z = OUT_Z + p.index * 10;
      p.vx = 0;
      p.vz = 0;
      order[p.team] = order[p.team].filter((q) => q !== p);
      shapeTeam(p.team);
    }
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (p.hasBall) releaseBall(p);
      p.stun = 0;
      p.lock = 0;
      p.lungeTime = 0;
      p.lungeHit = false;
      p.tackleCooldown = 0;
      p.noTouch = 0;
      p.protect = 0;
      p.activeSkill = null;
      p.skillTime = 0;
      p.stance = false;
      p.stanceUsed = 0;
      p.stanceTime = 0;
      p.shield = 1;
      p.burst = 0;
      p.juggling = false;
      p.jockey = false;
      p.facedBy = -1;
      p.trickOn = -1;
      p.sprinting = false;
      p.feeder = -1;
      p.stamina = Math.min(1, p.stamina + T.KICKOFF_STAMINA_BONUS);
      if (p.stamina >= T.WINDED_UNTIL) p.winded = false;
    }

    for (const t of [0, 1] as const) {
      const list = order[t];
      if (t === kickTeam) {
        // The user takes their side's kickoffs; otherwise the most forward player does.
        let kicker = list[list.length - 1];
        for (const p of list) if (p.isUser) kicker = p;
        const spots = KICK_SPOTS[list.length] ?? KICK_SPOTS[3];
        let k = 0;
        for (const p of list) {
          if (p === kicker) continue;
          const spot = spots[Math.min(k, spots.length - 1)];
          k++;
          place(p, spot[0], spot[1]);
        }
        const s = world.attackSign[t];
        kicker.x = -s * T.DRIBBLE_DIST;
        kicker.z = 0;
        kicker.vx = 0;
        kicker.vz = 0;
        kicker.facing = Math.atan2(s, 0);
      } else {
        const spots = DEFEND_SPOTS[list.length] ?? DEFEND_SPOTS[3];
        list.forEach((p, i) => {
          const spot = spots[Math.min(i, spots.length - 1)];
          // Never inside the centre circle, whatever the pitch size.
          const u = Math.min(spot[0], -3.2 / hl);
          place(p, u, spot[1]);
        });
      }
    }

    ball.x = 0;
    ball.y = R;
    ball.z = 0;
    ball.vx = 0;
    ball.vy = 0;
    ball.vz = 0;
    ball.inNet = false;
    ball.curlTime = 0;
    ball.heavy = false;
    ball.lobBy = -1;
    ball.passTargetId = null;
    ball.lastTouchId = null;
    ball.lastTouchTeam = null;
    ball.owner = -1;
    ball.ownerId = null;
    lastKick = KICK_NONE;
    lastKicker = -1;
    wallRun.by = -1;
    teamTouch[0] = -1;
    teamTouch[1] = -1;
    timers.stuck = 0;
    world.callerId = null;
    timers.call = 0;

    for (const p of order[kickTeam]) {
      if (Math.abs(p.x) < 1 && Math.abs(p.z) < 0.01) {
        giveBall(p);
        break;
      }
    }
    updateAnchors();
    world.phase = 'kickoff';
    timers.phase = T.KICKOFF_DELAY;
    if (brains[0]) brains[0].reset(world);
    if (brains[1]) brains[1].reset(world);
    emit('kickoff', -1, -1, kickTeam, 0);
  }

  function finish(): void {
    winnerTeam = world.score[0] > world.score[1] ? 0 : world.score[1] > world.score[0] ? 1 : -1;
    world.phase = 'ended';
    world.callerId = null;
    emit('end', -1, -1, winnerTeam, 0);
  }

  /** Goal celebration and full time: nobody is driven, everything coasts to a stop. */
  function stepCoast(): void {
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (p.out) continue;
      tickTimers(p);
      if (p.stun > 0) p.stun = Math.max(0, p.stun - dt);
      p.lungeTime = 0;
      p.sprinting = false;
      p.stance = false;
      p.jockey = false;
      p.burst = 0;
      endJuggle(p);
      if (p.activeSkill !== null) {
        p.activeSkill = null;
        p.skillTime = 0;
      }
      slow(p, T.IDLE_DECEL * dt);
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      keepInside(p);
    }
    separatePlayers();
    if (ball.inNet) {
      stepNet();
    } else if (ball.owner >= 0) {
      dribble(players[ball.owner]);
    } else {
      integrateBall(dt);
      collideWalls();
      // Keep it out of the goals once the whistle has gone.
      const lim = hl - R;
      if (Math.abs(ball.x) > lim) {
        ball.x = ball.x > 0 ? lim : -lim;
        ball.vx = -ball.vx * 0.3;
      }
    }
  }

  function stepPlay(): void {
    stats.playTime += dt;
    if (!world.goldenGoal) {
      world.timeLeft -= dt;
      if (world.timeLeft <= 0) {
        world.timeLeft = 0;
        if (world.score[0] !== world.score[1]) {
          finish();
          return;
        }
        world.goldenGoal = true;
        emit('golden', -1, -1, -1, 0);
      }
    }
    if (timers.call > 0) {
      timers.call -= dt;
      if (timers.call <= 0) world.callerId = null;
    }

    updateAnchors();

    // One intent per player.
    if (brains[0]) brains[0].beginFrame(world, dt);
    if (brains[1]) brains[1].beginFrame(world, dt);
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (p.out) {
        intents[i] = idleIntent;
      } else if (p.human) {
        intents[i] = humanIntent;
      } else {
        const brain = brains[p.team];
        intents[i] = brain ? brain.decide(world, p) : idleIntent;
      }
    }

    for (let i = 0; i < n; i++) {
      const p = players[i];
      tickTimers(p);
      const it = intents[i];
      if (it.action !== null && it.action !== undefined) {
        const done = applyAction(p, it.action, it);
        if (done && it === humanIntent) humanIntent.action = null;
      }
      if (p.juggling) tryAirBeat(p, it);
    }
    for (let i = 0; i < n; i++) if (!players[i].out) movePlayer(players[i], intents[i]);
    separatePlayers();
    for (let i = 0; i < n; i++) {
      const p = players[i];
      if (p.lungeTime > 0 && !p.lungeHit) resolveTackle(p);
    }

    stepBall();
    if (world.phase !== 'play') return;

    if (ball.owner >= 0) {
      stats.team[players[ball.owner].team].possession += dt;
      watchBeats(players[ball.owner]);
    } else stats.looseTime += dt;
    safetyNet();
  }

  function step(): void {
    switch (world.phase) {
      case 'intro':
        return;
      case 'kickoff':
        timers.phase -= dt;
        if (timers.phase <= 0) {
          world.phase = 'play';
          emit('whistle', -1, -1, -1, 0);
        }
        return;
      case 'play':
        stepPlay();
        return;
      case 'goal':
        stepCoast();
        timers.phase -= dt;
        if (timers.phase <= 0) {
          const s = world.score;
          const decided = s[0] >= world.targetGoals || s[1] >= world.targetGoals || world.goldenGoal || world.timeLeft <= 0;
          if (decided && s[0] !== s[1]) finish();
          else setupKickoff(concededTeam);
        }
        return;
      case 'ended':
        stepCoast();
        return;
    }
  }

  /* ---------------- initial layout: the first kickoff, frozen until start() ---------------- */

  setupKickoff(0);
  eventCount = 0;
  world.phase = 'intro';

  return {
    world,
    events,
    get eventCount() {
      return eventCount;
    },
    clearEvents() {
      eventCount = 0;
    },
    stats,
    humanIntent,

    setBrain(team, brain) {
      brains[team] = brain;
      if (brain) brain.reset(world);
    },

    setHuman(index) {
      for (let i = 0; i < n; i++) players[i].human = i === index;
    },

    nutmegTarget(index, moveX, moveZ, now) {
      const p = players[index];
      return p && p.hasBall ? megTarget(p, moveX, moveZ, now) : -1;
    },

    wallPassOn(index, moveX, moveZ) {
      const p = players[index];
      return p !== undefined && p.hasBall && solveWall(p, moveX, moveZ);
    },

    flickOn(index, moveX, moveZ) {
      const p = players[index];
      if (!p || !p.hasBall || p.juggling || p.activeSkill !== null || p.moveCooldown[FLICK] > 0 || p.moveCooldown[AIR] > 0) return false;
      const len = hyp(moveX, moveZ);
      const ax = len > 0.25 ? moveX / len : Math.sin(p.facing);
      const az = len > 0.25 ? moveZ / len : Math.cos(p.facing);
      for (let i = 0; i < n; i++) {
        const q = players[i];
        if (q.team === p.team || !q.jockey) continue;
        const d = hyp(q.x - p.x, q.z - p.z);
        if (d < T.AIR_LIT && ((q.x - p.x) * ax + (q.z - p.z) * az) / Math.max(0.01, d) > T.MEG_LIT_COS) return true;
      }
      return false;
    },

    callForBall(index) {
      const p = players[index];
      if (!p || p.out || world.phase !== 'play' || p.hasBall) return;
      world.callerId = p.id;
      timers.call = T.CALL_TIME;
      emit('call', index, -1, p.team, 0);
    },

    start() {
      if (world.phase !== 'intro') return;
      world.phase = 'kickoff';
      timers.phase = T.KICKOFF_DELAY;
      emit('kickoff', -1, -1, 0, 0);
    },

    step,

    abort() {
      if (world.phase === 'ended') return;
      winnerTeam = -1;
      world.phase = 'ended';
      world.callerId = null;
      emit('end', -1, -1, -1, 0);
    },

    winner() {
      return winnerTeam;
    },
  };
}
