/**
 * KAKI BOLA — match AI. Owned by the AI engineer (Gameplay department).
 *
 * One brain drives every player of one team that the user is not driving: the opposition,
 * and the user's own teammates. It reads the MatchWorld and answers with one PlayerIntent
 * per player and tick. It never writes to the world.
 *
 * How a team thinks, once per tick (beginFrame):
 *   - Who has the ball, and if nobody: where it is going and who gets there first.
 *   - A posture, ATTACK or DEFEND, that only flips when possession really changes.
 *   - A job for every player:
 *       defending   one PRESSes the carrier, one COVERs the line from the ball to the goal
 *                   (there is no goalkeeper), the rest MARK a man.
 *       attacking   the deepest free player stays BACK behind the ball, the others look
 *                   for space ahead of it (FWD). A loose ball gets exactly one CHASEr.
 *
 * How a player thinks (decide): on the ball it weighs a shot, a pass, a skill move and a
 * dribble direction every THINK seconds; off the ball it does its job.
 *
 * Difficulty (0..1) never touches the physics. It changes how late a player reacts, how
 * often it re-thinks, how well it reads a passing lane or a shooting chance, how tight it
 * marks, how patient it is before a tackle, and how much it is drawn to the ball.
 *
 * A duel (one a side) has its own habits: the defender waits on a line and then holds one
 * rather than being walked into the goal, the attacker probes side to side for a few
 * seconds before taking the defender on, and only some spells open with a skill move.
 *
 * The user comes first: a call for the ball is honoured as soon as the lane is open, the
 * user's character is weighed as a target like anybody else plus a bonus, a loose ball the
 * user will reach first is left to them, and a user who is closing the carrier down is the
 * presser, so the teammates cover and mark behind them.
 *
 * Every number that shapes how the team plays lives in AI below. A pair is
 * [difficulty 0, difficulty 1]. Physical constants (ball speeds, tackle reach, pickup
 * radius) are read from the sim's TUNE. What stays inline are guards next to the code they
 * protect: arrival radii, wall margins, epsilons, and the spread of random jitter.
 *
 * Nothing here allocates per tick: intents, actions and scratch arrays are reused.
 */
import { BALL_RADIUS } from '../core/contracts';
import type { Position, SkillId } from '../core/contracts';
import { TUNE, juggleOdds, stanceOdds } from './sim';
import type { AiBrain, AiOptions, MBall, MPlayer, MatchWorld, PlayerIntent } from './types';

type Pair = readonly [number, number];
const pair = (lo: number, hi: number): Pair => [lo, hi];

/* ================================================================== */
/* TUNING — every number that shapes how the AI plays                  */
/* ================================================================== */

export const AI = {
  /* ---- reactions ---- */
  /** Seconds before a player answers a change of possession or a kick. */
  REACT: pair(0.5, 0.18),
  /** Share of REACT when it was their own side that kicked (they saw it coming). */
  REACT_OWN_KICK: 0.5,
  /** After reacting, a player cannot be caught napping again for this long. */
  REFRACTORY: 0.3,
  /** A loose ball this close wakes anybody up. */
  REFLEX_RADIUS: 1.7,
  /** Seconds between two decisions on the ball. */
  THINK: pair(0.4, 0.1),
  /** Seconds on the ball before a pass or a shot (the first touch). */
  FIRST_TOUCH: pair(0.5, 0.14),
  /** How often the personal positioning error is re-rolled, seconds. */
  NOISE_EVERY: 2.2,

  /* ---- loose balls ---- */
  /** A chasing player is assumed to run at this share of sprint speed. */
  CHASE_SPEED_FRAC: 0.92,
  CHASE_TURN_TIME: 0.06,
  /** Reach credited to a chaser (a little inside the sim's pickup radius). */
  CHASE_REACH: 0.55,
  /** The current chaser keeps the job unless a teammate is this much sooner, seconds. */
  CHASE_HYSTERESIS: 0.15,
  /** A side must be this much sooner to a loose ball before the posture flips, seconds. */
  POSTURE_MARGIN: 0.3,
  /** When the other side is this much sooner, our chaser closes the receiver down instead. */
  CONCEDE_MARGIN: 0.45,
  /** The user's character is left a loose ball it reaches this much sooner than a teammate... */
  HUMAN_MARGIN: 0.2,
  /** ...for at most this long. */
  HUMAN_WAIT: 1.3,
  /** A user this close to the carrier and closing on them is doing the pressing: their teammates cover and mark behind. */
  HUMAN_PRESS_DIST: 4,
  /** ...closing at least this fast (m/s), or already standing this close. */
  HUMAN_PRESS_SPEED: 1,
  HUMAN_PRESS_ON: 1.6,

  /* ---- shooting ---- */
  /** Chance of scoring a player wants before shooting. */
  SHOT_MIN: pair(0.2, 0.24),
  /** An attack that has gone this long without a shot gets impatient: the bar falls to SHOT_MIN_FLOOR of itself over ATTACK_SPAN seconds. */
  ATTACK_PATIENCE: pair(3, 6),
  ATTACK_SPAN: 6,
  SHOT_MIN_FLOOR: 0.4,
  /** Under pressure a chance this share of SHOT_MIN will do, inside SHOT_SNAP_RANGE metres. */
  SHOT_SNAP_FRAC: 0.55,
  SHOT_SNAP_RANGE: 11,
  /** A chance this good is always taken. */
  SHOT_GREAT: 0.8,
  /** With nobody within SHOT_CALM_DIST a player carries the ball closer instead, this often. */
  SHOT_CALM_DIST: 3.2,
  COMPOSURE: pair(0.15, 0.9),
  /** Closer than this there is nothing to wait for. */
  SHOT_CLOSE: 3.5,
  /** After this long on the ball a fair chance is taken anyway. */
  SHOT_HOLD_MAX: 3,
  /** Chance per decision of a hopeful punt from inside HOPEFUL_RANGE. */
  HOPEFUL: pair(0.1, 0),
  HOPEFUL_RANGE: 15,
  /** Extra power a wild shooter adds, and how far off the best corner they aim (share of the goal). */
  SHOT_POWER_NOISE: pair(0.5, 0.05),
  SHOT_AIM_NOISE: pair(0.5, 0.05),
  /** A shot is weighted to reach the line at SHOT_ARRIVE m/s, losing SHOT_DROP m/s per metre. */
  SHOT_ARRIVE: 9.5,
  SHOT_DROP: 0.55,
  /** Extra power when a defender stands close to the line of the shot. */
  SHOT_POWER_CROWD: 0.25,
  /** Body that blocks a shot: the sim's body plus ball, plus a margin. */
  BLOCK_MARGIN: 0.08,
  /** How much of a defender's possible step into the line the shooter allows for. */
  BLOCK_ANTICIPATE: pair(0, 0.5),
  BLOCK_MOVE_MAX: 0.7,
  /** The shooter's own guess of the chance is off by up to this much. */
  SHOT_MISJUDGE: pair(0.22, 0.03),
  /** Samples across the goal mouth and aims tried when rating a shot. */
  SHOT_SAMPLES: 9,
  /** Special shots: tried inside these ranges, when they beat the normal shot by SPECIAL_EDGE. */
  POWER_RANGE: 14,
  POWER_MIN_RANGE: 4.5,
  /** Nobody may be closer than this during the power shot's wind-up. */
  POWER_SAFE: pair(1.2, 2.3),
  CURVE_RANGE: 13,
  SPECIAL_EDGE: 0.12,
  SPECIAL_MIN: 0.5,
  /** A positional chance (for passes and runs): the goal angle that counts as a full chance. */
  THREAT_FULL_ANGLE: 0.3,

  /* ---- passing ---- */
  /** Clearance a passing lane needs, metres, after allowing for defenders stepping in. */
  PASS_CLEAR: pair(0.7, 0.9),
  /** Error in reading a lane, metres. */
  LANE_NOISE: pair(0.9, 0.1),
  /** How much of a defender's step toward the lane is allowed for (0 = sees a still picture). */
  LANE_ANTICIPATE: pair(0.15, 0.5),
  /** A defender is given this long before they move, and at most LANE_ANT_CAP seconds of movement. */
  LANE_REACT: 0.15,
  LANE_ANT_CAP: 0.38,
  /** Score a pass needs: unpressed, with a defender near, and with one about to tackle. */
  PASS_MIN: pair(0.5, 0.32),
  PASS_PRESSED_CUT: 0.2,
  PASS_MIN_THREATENED: pair(0.05, -0.25),
  /** A defender this close and closing (or facing the carrier) is about to tackle. */
  THREAT_DIST: 1.7,
  /** Seconds on the ball before an unforced pass. */
  PASS_HOLD: pair(0.3, 0.55),
  /** The bar drops by this much per second on the ball: hold it long enough and it gets moved on. */
  PASS_IMPATIENCE: 0.12,
  /** Room to run into raises the bar: up to W_DRIVE with DRIVE_ROOM metres clear ahead. */
  W_DRIVE: 0.45,
  DRIVE_ROOM_MIN: 2.5,
  DRIVE_ROOM: 6.5,
  /** Chance that a good pass is actually played when not under pressure (low levels hog it). */
  PASS_WILL: pair(0.5, 1),
  /** Only teammates inside this cone of the facing are seen (cosine). */
  VISION_COS: pair(0.1, -1),
  PASS_MIN_DIST: 2.4,
  /** Pass scoring weights. */
  W_PASS_ADVANCE: 0.9,
  W_PASS_SPACE: 0.3,
  W_PASS_THREAT: 1.1,
  W_PASS_LONG: 0.5,
  PASS_LONG_FROM: 13,
  /** A pass whose line runs on into our own goal mouth. */
  OWN_GOAL_PENALTY: 1.2,
  /** Straight back to whoever just passed to me. */
  RETURN_PENALTY: 0.25,
  /** Bonus for passing to the user's character, and the space it must have. */
  USER_BONUS: 0.3,
  USER_SPACE: 1.8,
  /** A teammate with a chance this much better than mine gets the ball instead of a shot. */
  SQUARE_IT: 0.25,
  /** A call for the ball: lane needed at once, and the lane accepted after CALL_FORCE_AFTER seconds. */
  CALL_CLEAR: 0.7,
  CALL_CLEAR_MIN: 0.25,
  CALL_FORCE_AFTER: 0.9,
  /** Dribble weight for opening the lane to a caller. */
  W_CALL_LANE: 0.8,

  /* ---- dribbling ---- */
  PRESSED_DIST: 2.4,
  CORNERED_DIST: 1.5,
  /** How far ahead a dribble direction is judged, and the radius inside which a defender counts. */
  DRIBBLE_LOOK: 2.3,
  DANGER_RADIUS: 3,
  W_DRIBBLE_GOAL: 1,
  W_DRIBBLE_DANGER: pair(0.5, 1.2),
  /** Taking a defender on (a skill move ready, a clear edge in dribbling, or the last man): danger counts this much. */
  TAKE_ON_DANGER: 0.55,
  TAKE_ON_EDGE: 14,
  W_DRIBBLE_WALL: 1.2,
  W_DRIBBLE_INERTIA: 0.22,
  DRIBBLE_NOISE: pair(0.4, 0.05),
  /** Least progress toward goal a direction must make when not pressed (low levels only go forward). */
  DRIBBLE_MIN_PROGRESS: pair(0.1, -1),
  /** Sprint with the ball only with this much room ahead, and this far from goal. */
  SPRINT_CLEAR: pair(2.2, 5),
  SPRINT_GOAL_DIST: 7,
  /** Cut inside instead of running at the goal line when this tight to it and this wide. */
  CUT_INSIDE_X: 4.5,
  CUT_INSIDE_Z: 0.9,
  /** Cornered inside the danger range of our own goal: chance per decision of just hoofing it. */
  CLEAR_WILL: pair(0.5, 0.15),
  /** Chance per decision that a skill move is used when the moment suits it. */
  SKILL_USE: pair(0.4, 0.95),
  STEPOVER_DIST: 2.3,
  ROULETTE_DIST: 1.9,
  ROULETTE_CLOSING: 1.2,
  /** A defender coming at the carrier this fast (m/s) is answered with a step-over or a roulette. */
  SKILL_ANSWER_SPEED: 1.5,
  RAINBOW_MIN: 1.2,
  RAINBOW_MAX: 2.7,
  RAINBOW_LAND_CLEAR: 2.2,

  /* ---- pressing and tackling ---- */
  /** Distance kept goal-side of the carrier while jockeying. */
  JOCKEY_DIST: pair(2.6, 1.7),
  /** Inside DANGER_RANGE of our goal (or DANGER_HALF_FRAC of the half, on a small court) the jockey closes in by up to this share. */
  DANGER_RANGE: 8,
  DANGER_HALF_FRAC: 0.55,
  JOCKEY_DANGER_SHRINK: 0.45,
  JOCKEY_GOAL_GAP: 0.9,
  JOCKEY_ARRIVE: 0.55,
  /** Where the carrier is judged to be: seconds ahead (or behind, for a slow reader). */
  PRESS_LEAD: pair(-0.2, 0.12),
  /** Sprint to close down only from further than this. */
  PRESS_SPRINT_DIST: pair(7, 2.6),
  /** Less than this goal-side of the ball counts as beaten: run back, this deep down the line. */
  BEATEN_MARGIN: 0.25,
  RECOVER_DEPTH: 2.6,
  /** The presser keeps the job unless a teammate is this much nearer, seconds. */
  PRESS_HYSTERESIS: 0.35,
  /** The covering player is only pulled out to press when this much nearer (less inside DANGER_RANGE). */
  COVER_HOLD: 0.9,
  COVER_HOLD_DANGER: 0.15,
  /** A tackle is considered inside this range of the ball. */
  TACKLE_LOOK: 3.4,
  TACKLE_STEP_RANGE: 2.7,
  /** The lunge homes on the ball only inside this cone of the facing (cosine). */
  TACKLE_FACE_COS: 0.32,
  /** Nobody lunges in the first moments of an engagement, unless our goal is in danger. */
  TACKLE_MIN_ENGAGE: pair(1.3, 0.3),
  /** Estimated chance of winning the ball a defender waits for, and the error in that estimate. */
  TACKLE_NEED: pair(0.54, 0.56),
  ODDS_NOISE: pair(0.22, 0.03),
  /** The bar drops when our goal is in danger, and after PATIENCE seconds of jockeying. */
  TACKLE_URGENT_CUT: 0.3,
  TACKLE_IMPATIENT_CUT: 0.16,
  PATIENCE: pair(1.6, 1.1),
  /**
   * The last man is the goalkeeper too: the bar rises by LAST_MAN_NEED (danger only brings it
   * down by LAST_MAN_URGENT_CUT), by LAST_MAN_WARY_NEED more against a carrier with a skill
   * move ready, and they wait LAST_MAN_PATIENCE times longer. Beaten inside the danger range
   * they have nothing to lose and LAST_DITCH_NEED will do.
   */
  LAST_MAN_NEED: 0.35,
  LAST_MAN_URGENT_CUT: 0.1,
  LAST_MAN_PATIENCE: 3,
  LAST_MAN_WARY_NEED: 0.1,
  /**
   * ...but a carrier who comes right at them is stood up: inside LAST_MAN_CLOSE metres the
   * bar is LAST_MAN_STAND_CUT lower instead (nothing better is coming), with the full extra
   * bar LAST_MAN_CLOSE_SPAN further out.
   */
  LAST_MAN_CLOSE: 1.5,
  LAST_MAN_CLOSE_SPAN: 1,
  LAST_MAN_STAND_CUT: 0,
  /** A defender on their own gives ground no deeper than this from our goal (or this share of the half), and then stands STAND_MIN off the ball. */
  HOLD_LINE: 5,
  HOLD_HALF_FRAC: 0.45,
  STAND_MIN: 1.1,
  LAST_DITCH_NEED: 0.3,
  /** Safety margin on the lunge's reach (negative: lunges that will not arrive). */
  TACKLE_MARGIN: pair(-0.15, 0.12),
  /** Rest after a lunge before the next, and the wait after a teammate's lunge. */
  TACKLE_REST: pair(2.4, 0.6),
  TACKLE_TEAM_GAP: 0.5,
  /** The covering player and the markers only lunge at a ball this close. */
  HELP_TACKLE_RANGE: 1.7,
  /** Chance that the presser dives in without measuring, from RASH_RANGE metres. */
  RASH: pair(0.25, 0),
  RASH_RANGE: pair(2.0, 2.7),
  /** Chance that a defender reads a step-over or roulette and holds off. */
  READ_SKILL: pair(0.25, 0.95),
  /**
   * A defender who reads the game also respects a skill move that is ready: they jockey from
   * SKILL_RESPECT_DIST (outside the step-over's reach) and want SKILL_RESPECT_NEED more to lunge.
   */
  SKILL_RESPECT_DIST: 2.85,
  SKILL_RESPECT_NEED: 0.08,
  /**
   * Against the street stance a defender comes up to STANCE_STAND metres from the ball and waits:
   * about this many seconds (give or take 30%) before they have a go, and again before the next.
   * EASE_STANCE_WAIT is added at ease 1.
   */
  STANCE_STAND: 1.6,
  STANCE_WAIT: pair(1.8, 1),
  EASE_STANCE_WAIT: 0.8,

  /**
   * One-on-one, close to a carrier who is not running, a defender may shut their legs: no way
   * through, but slow feet. SHUT_LEGS is the chance, drawn again every SHUT_EVERY seconds. Whoever
   * has just been nutmegged keeps them shut more often, whoever was lobbed opens them: SHUT_LEARNT
   * is that chance for MEMORY seconds (and 1 minus it after a lob).
   */
  SHUT_LEGS: pair(0.1, 0.55),
  SHUT_LEARNT: 0.85,
  SHUT_EVERY: 1.7,
  SHUT_RANGE: 2.5,
  SHUT_CARRIER_SPEED: 3.4,
  MEMORY: 12,
  /** Chance per look of flicking the ball up in front of shut legs. */
  FLICK_WILL: pair(0.1, 0.9),
  /**
   * Panna Rules. The shot a player waits for: pickier with an empty bank, less so with every point
   * in either bank. Defenders are worth taking on, and the AI nutmegs too, this often per look.
   */
  PANNA_BAR: 1.3,
  PANNA_BAR_OWN: 0.13,
  PANNA_BAR_THEIRS: 0.07,
  PANNA_BAR_MIN: 0.6,
  PANNA_DANGER: 0.65,
  PANNA_MEG: pair(0.1, 0.4),

  /* ---- covering and marking ---- */
  /** The cover stands this share of the way from our goal to the ball, between these limits. */
  COVER_FRAC: pair(0.26, 0.3),
  COVER_MIN: 1.7,
  COVER_MAX: pair(3, 3.4),
  /** ...but never closer to the ball than this, nor closer to the line than COVER_FLOOR. */
  COVER_BALL_GAP: 1.8,
  COVER_FLOOR: 0.9,
  COVER_SPRINT_DIST: 2.2,
  /** Share of the personal positioning error that applies to the cover (the goal-hanger is rarely far off the line). */
  COVER_SLIP: 0.6,
  /** Distance a marker keeps goal-side of their man, and how far they shade toward the ball. */
  MARK_DIST: pair(3.4, 1.8),
  MARK_LANE: pair(0, 0.9),
  /** A man further than this from our goal is only shadowed from the edge of the zone. */
  MARK_ZONE: 11,
  MARK_SPRINT_DIST: 3.5,
  /** Personal positioning error, metres. */
  POS_NOISE: pair(1.6, 0.15),
  /** Share of the way a defender drifts off their spot toward the ball. */
  BALL_WATCH: pair(0.3, 0),

  /* ---- support play ---- */
  /** Seconds between two looks for a better spot. */
  SPOT_EVERY: pair(0.7, 0.3),
  SPOT_NOISE: pair(0.5, 0.05),
  /** Share of the ball's movement a chosen spot follows between looks. */
  SPOT_FOLLOW: 0.5,
  /** Forward option: metres ahead of the ball that are tried, and the lanes (share of half width). */
  FWD_AHEAD: [-3, 2, 5.5, 9] as readonly number[],
  FWD_LANES: [-0.82, -0.42, 0, 0.42, 0.82] as readonly number[],
  /** The cut-back (first FWD_AHEAD entry) is only tried with the ball this close to their line. */
  CUTBACK_FROM: 7,
  /** Nearest a forward stands to their goal line. */
  SPOT_GOAL_GAP: 1.8,
  /** Back option: metres behind the ball, and sideways offsets. */
  BACK_BEHIND: [5, 8] as readonly number[],
  BACK_SIDE: [-5.5, -2.5, 0, 2.5, 5.5] as readonly number[],
  /** Furthest forward the back option goes: this far short of their line. */
  BACK_MAX_ADVANCE: 9,
  /** Low levels leave one player hanging back by their own goal: share of the way the back spot is pulled there, and how far out that is. */
  BACK_DEEP: pair(0.75, 0),
  BACK_DEEP_OUT: 3.5,
  W_SPOT_OPEN: 1,
  W_SPOT_SPACE: 0.6,
  W_SPOT_THREAT: 0.9,
  W_SPOT_CENTRAL: 0.35,
  /** Too close to the ball, too far from it, too close to a teammate, in the carrier's shooting line. */
  SPOT_NEAR: 3.5,
  SPOT_FAR: 12,
  SPOT_MATE_GAP: 5,
  SPOT_CORRIDOR: 1.5,
  W_SPOT_CORRIDOR: 0.9,
  W_SPOT_MATE: 0.7,
  W_SPOT_TRAVEL: 0.5,
  /** Bonus for the spot already held: players do not dither. */
  SPOT_STICK: 0.25,
  /** Low levels bunch up: share of the way a support spot is dragged toward the ball. */
  SWARM: pair(0.35, 0),
  SUPPORT_SPRINT_DIST: 6,

  /* ---- duels (1v1) ---- */
  /** Alone, the defender keeps this much more distance. */
  SOLO_JOCKEY_EXTRA: 0.3,
  /**
   * Alone, the defender is the goalkeeper too and waits for the carrier: no further out than
   * this share of the half. A ball won there is a long way from the other goal.
   */
  SOLO_LINE_FRAC: 0.58,
  /** Alone, diving in is rarer: share of RASH that applies. */
  SOLO_RASH: 0.5,
  /** The chance a duellist wants before shooting past a set defender: a block there is a counter-attack. */
  DUEL_SHOT_MIN: pair(0.28, 0.38),
  /**
   * In a duel a step-over or roulette is mostly an answer to a defender who steps in. Chance
   * per spell on the ball that the carrier also opens with one when taking the defender on.
   */
  SKILL_OPEN: pair(0.25, 0.6),
  /**
   * With nobody to pass to, a carrier facing a set defender probes for this long before
   * taking them on: it stays PROBE_RADIUS clear, works sideways and shoots if a lane opens.
   */
  PROBE_TIME: pair(5, 7),
  PROBE_SEE: 6.5,
  PROBE_RADIUS: 3.1,
  W_PROBE_KEEP: 4,
  W_PROBE_GOAL: 0.35,
  W_PROBE_SIDE: 0.45,
  W_PROBE_RETREAT: 0.8,

  /* ---- going easy on a newcomer (AiOptions.ease): each at ease 1, nothing at ease 0 ---- */
  /** Share of full running speed kept on the ball, and off it. No sprinting with the ball. */
  EASE_CARRY: 0.5,
  EASE_RUN: 0.7,
  /** Extra seconds on the ball before anything is done with it. */
  EASE_TOUCH: 0.7,
  /** No shot from further out than this, metres (the whole pitch at ease 0). */
  EASE_SHOT_RANGE: 4.2,
  /** Extra rest after a lunge, seconds, and how much surer of the ball a lunge must be. */
  EASE_TACKLE_REST: 2.2,
  EASE_TACKLE_NEED: 0.2,
  /** Defends this far to one side of the line from ball to goal, metres: the other side is open. */
  EASE_OPEN_SIDE: 1.8,

  /* ---- movement ---- */
  ARRIVE_STOP: 0.25,
  /** Once standing, a player who only has to be about there sets off again beyond this distance. */
  ARRIVE_RESUME: 0.6,
  /** Stop sprinting below this stamina; start again above SPRINT_RESUME. */
  SPRINT_STOP: 0.12,
  SPRINT_RESUME: 0.4,

  /* ---- smaller shape numbers ---- */
  /** A loose ball the user reaches within this margin of the other side is left to the user. */
  HUMAN_LEAVE_MARGIN: 0.5,
  /** The presser and the marker stand at most this share of the way from their man to our goal. */
  GOAL_SIDE_FRAC: 0.6,
  /** Seconds of head start per step of role depth when picking the cover (defenders first). */
  COVER_ROLE_BIAS: 0.35,
  /** Head start for the player who is the cover already. */
  COVER_STICK: 0.4,
  /** Below this urgency a presser must have jockeyed for TACKLE_MIN_ENGAGE before lunging. */
  TACKLE_ENGAGE_URGENCY: 0.5,
  /** Lane clearance and free space (m) at which a support spot scores full marks. */
  SPOT_OPEN_FULL: 1.6,
  SPOT_SPACE_FULL: 4.5,
  /** How much a striker, and everybody else, values a spot's shooting chance. */
  SPOT_THREAT_STRIKER: 1.25,
  SPOT_THREAT_OTHER: 0.85,
  /** A spot within this distance of the current one counts as the same spot. */
  SPOT_STICK_RADIUS: 1.6,
  /** Where a deep-lying back player drifts sideways: this share of the ball's z. */
  BACK_DEEP_SIDE: 0.25,
  /** Share of a player's shooting chance that depends on their shooting attribute. */
  THREAT_SHOOTING: 0.5,
  /** A defender inside THREAT_DIST threatens the carrier when closing this fast (m/s) or facing them this squarely (cos). */
  THREAT_CLOSING: 0.5,
  THREAT_FACING: 0.5,
  /** A defender ahead of the carrier (cos) and within this range (m) can be taken on. */
  TAKE_ON_AHEAD: 0.2,
  TAKE_ON_SEE: 6,
  /** Reaction-delay scale after a kick is released (a pass or a shot is easier to read than a turnover). */
  REACT_RELEASE: 0.7,

  /* ---- safety ---- */
  /** The ball staying inside STALL_RADIUS for STALL_TIME forces somebody to do something. */
  STALL_RADIUS: 0.6,
  STALL_TIME: 2.4,
} as const;

/* ================================================================== */
/* Helpers                                                             */
/* ================================================================== */

const T = TUNE;
const R = BALL_RADIUS;
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
/** Length of (x, z). Math.hypot is slow and allocates in V8. */
const hyp = (x: number, z: number): number => Math.sqrt(x * x + z * z);
const a01 = (v: number): number => clamp(v / 99, 0, 1);

const ROLE_DEPTH: Record<Position, number> = { defender: 0, playmaker: 1, striker: 2 };

const ATTACK = 0;
const DEFEND = 1;

const ROLE_IDLE = 0;
const ROLE_CHASE = 1;
const ROLE_PRESS = 2;
const ROLE_COVER = 3;
const ROLE_MARK = 4;
const ROLE_FWD = 5;
const ROLE_BACK = 6;

/** Dribble directions that are tried, all round the compass. */
const N_DIR = 12;
const DIR_X = new Float64Array(N_DIR);
const DIR_Z = new Float64Array(N_DIR);
for (let k = 0; k < N_DIR; k++) {
  DIR_X[k] = Math.sin((k / N_DIR) * TAU);
  DIR_Z[k] = Math.cos((k / N_DIR) * TAU);
}

/** Loose-ball prediction: samples and the time between them. */
const N_PRED = 26;
const PRED_DT = 0.1;
const PRED_SUB = 3;

const MAX_PLAYERS = 8;
/** Aims tried across the goal mouth, as a share of the usable half width. */
const AIMS = [0, -0.45, 0.45, -0.8, 0.8];

const FLICK_ACTION: { type: 'flick' } = { type: 'flick' };
const TACKLE_ACTION: { type: 'tackle' } = { type: 'tackle' };

/** Seeds for the brains' own random numbers. null = a fresh seed per brain. */
let seedSource: number | null = null;
/**
 * Make the AI's random numbers repeatable (test harnesses). Every brain created afterwards
 * takes the next seed in sequence. Pass null to go back to a fresh seed per brain.
 */
export function setAiSeed(seed: number | null): void {
  seedSource = seed === null ? null : seed >>> 0;
}

/** What a player remembers between ticks. */
interface Mem {
  p: MPlayer;
  /** Index into world.players. */
  index: number;
  readonly intent: PlayerIntent;
  readonly passAct: { type: 'pass'; targetId: string | null };
  readonly shootAct: { type: 'shoot'; power: number; aimZ: number };
  readonly skillAct: { type: 'skill'; id: SkillId };
  role: number;
  /** The man to mark (ROLE_MARK). */
  mark: MPlayer | null;
  /** Seconds left before the player answers the last change, and before they can be startled again. */
  lag: number;
  alert: number;
  /** Seconds until the next decision on the ball. */
  think: number;
  /** Seconds on the ball in this spell, and the first-touch delay drawn for it. */
  held: number;
  touchDelay: number;
  /** Dribble direction and whether to sprint with the ball. */
  dirX: number;
  dirZ: number;
  dribSprint: boolean;
  wasPressed: boolean;
  /** Stick position held through a power shot's wind-up (picks the side of the goal). */
  aimStick: number;
  /** Seconds left to probe a set defender before taking them on (duels). */
  probe: number;
  /** Will this spell on the ball open with a skill move, unprovoked? */
  opener: boolean;
  /** Last movement target, carried on with while reacting. */
  tx: number;
  tz: number;
  tSprint: boolean;
  /** Support spot, the ball position it was chosen for, and when to look again. */
  spotX: number;
  spotZ: number;
  spotRefX: number;
  spotRefZ: number;
  spotTimer: number;
  spotRole: number;
  /** Seconds engaged with the carrier, the patience drawn for this engagement, and its temper. */
  engage: number;
  patience: number;
  rash: boolean;
  rashRange: number;
  fooled: boolean;
  tackleCd: number;
  /** Seconds left of watching a street stance before a go at the ball, -1 = there is none. */
  stanceWait: number;
  /** Legs shut in front of a carrier, and seconds until that is decided again. */
  shut: boolean;
  shutTime: number;
  /** Nutmegged (1) or lobbed (-1) not long ago, and seconds until it is forgotten. */
  learnt: number;
  learntTime: number;
  /** Personal positioning error, -1..1 on two axes. */
  noiseX: number;
  noiseZ: number;
  noiseTimer: number;
  sprintOk: boolean;
  /** Seconds to reach a loose ball and the prediction sample where that happens. */
  eta: number;
  etaIdx: number;
}

function makeMem(p: MPlayer, index: number): Mem {
  // Floats start as non-integers so V8 gives the fields a double representation at once.
  const m: Mem = {
    p,
    index,
    intent: { moveX: 0.5, moveZ: 0.5, sprint: false, action: null },
    passAct: { type: 'pass', targetId: null },
    shootAct: { type: 'shoot', power: 0.5, aimZ: 0.5 },
    skillAct: { type: 'skill', id: 'stepover' },
    role: ROLE_IDLE,
    mark: null,
    lag: 0.5,
    alert: 0.5,
    think: 0.5,
    held: 0.5,
    touchDelay: 0.5,
    dirX: 0.5,
    dirZ: 0.5,
    dribSprint: false,
    wasPressed: false,
    aimStick: 0.5,
    probe: 0.5,
    opener: true,
    tx: 0.5,
    tz: 0.5,
    tSprint: false,
    spotX: 0.5,
    spotZ: 0.5,
    spotRefX: 0.5,
    spotRefZ: 0.5,
    spotTimer: 0.5,
    spotRole: -1,
    engage: 0.5,
    patience: 0.5,
    rash: false,
    rashRange: 0.5,
    fooled: false,
    tackleCd: 0.5,
    stanceWait: -1.5,
    shut: false,
    shutTime: 0.5,
    learnt: 0,
    learntTime: 0.5,
    noiseX: 0.5,
    noiseZ: 0.5,
    noiseTimer: 0.5,
    sprintOk: true,
    eta: 0.5,
    etaIdx: 0,
  };
  m.intent.moveX = 0;
  m.intent.moveZ = 0;
  return m;
}

/* ================================================================== */
/* The brain                                                           */
/* ================================================================== */

export function createAi(opts: AiOptions): AiBrain {
  const team = opts.team;
  const lvl = clamp(opts.difficulty === opts.difficulty ? opts.difficulty : 0.5, 0, 1);
  const at = (p: Pair): number => p[0] + (p[1] - p[0]) * lvl;
  const ease = clamp(opts.ease ?? 0, 0, 1);
  const carryPace = 1 - (1 - AI.EASE_CARRY) * ease;
  const runPace = 1 - (1 - AI.EASE_RUN) * ease;
  /** Distance to goal beyond which an eased side does not shoot. */
  const shotRange = ease > 0 ? AI.EASE_SHOT_RANGE + (1 - ease) * 12 : Infinity;

  /** The tuning pairs resolved for this brain's difficulty. */
  const K = {
    react: at(AI.REACT),
    think: at(AI.THINK),
    firstTouch: at(AI.FIRST_TOUCH) + AI.EASE_TOUCH * ease,
    shotMin: at(AI.SHOT_MIN),
    attackPatience: at(AI.ATTACK_PATIENCE),
    composure: at(AI.COMPOSURE),
    hopeful: at(AI.HOPEFUL),
    shotPowerNoise: at(AI.SHOT_POWER_NOISE),
    shotAimNoise: at(AI.SHOT_AIM_NOISE),
    blockAnticipate: at(AI.BLOCK_ANTICIPATE),
    shotMisjudge: at(AI.SHOT_MISJUDGE),
    powerSafe: at(AI.POWER_SAFE),
    passClear: at(AI.PASS_CLEAR),
    laneNoise: at(AI.LANE_NOISE),
    laneAnticipate: at(AI.LANE_ANTICIPATE),
    passMin: at(AI.PASS_MIN),
    passMinThreatened: at(AI.PASS_MIN_THREATENED),
    passHold: at(AI.PASS_HOLD),
    passWill: at(AI.PASS_WILL),
    visionCos: at(AI.VISION_COS),
    wDanger: at(AI.W_DRIBBLE_DANGER),
    dribNoise: at(AI.DRIBBLE_NOISE),
    dribMinProgress: at(AI.DRIBBLE_MIN_PROGRESS),
    sprintClear: at(AI.SPRINT_CLEAR),
    clearWill: at(AI.CLEAR_WILL),
    skillUse: at(AI.SKILL_USE),
    jockeyDist: at(AI.JOCKEY_DIST),
    pressLead: at(AI.PRESS_LEAD),
    pressSprintDist: at(AI.PRESS_SPRINT_DIST),
    tackleNeed: at(AI.TACKLE_NEED) + AI.EASE_TACKLE_NEED * ease,
    tackleMinEngage: at(AI.TACKLE_MIN_ENGAGE),
    oddsNoise: at(AI.ODDS_NOISE),
    patience: at(AI.PATIENCE),
    tackleMargin: at(AI.TACKLE_MARGIN),
    tackleRest: at(AI.TACKLE_REST) + AI.EASE_TACKLE_REST * ease,
    rash: at(AI.RASH) * (1 - ease),
    stanceWait: at(AI.STANCE_WAIT) + AI.EASE_STANCE_WAIT * ease,
    rashRange: at(AI.RASH_RANGE),
    readSkill: at(AI.READ_SKILL),
    shutLegs: at(AI.SHUT_LEGS) * (1 - ease),
    flickWill: at(AI.FLICK_WILL) * (1 - ease),
    pannaMeg: at(AI.PANNA_MEG),
    coverFrac: at(AI.COVER_FRAC),
    coverMax: at(AI.COVER_MAX),
    markDist: at(AI.MARK_DIST),
    markLane: at(AI.MARK_LANE),
    posNoise: at(AI.POS_NOISE),
    ballWatch: at(AI.BALL_WATCH),
    spotEvery: at(AI.SPOT_EVERY),
    spotNoise: at(AI.SPOT_NOISE),
    swarm: at(AI.SWARM),
    backDeep: at(AI.BACK_DEEP),
    probeTime: at(AI.PROBE_TIME),
    skillOpen: at(AI.SKILL_OPEN),
    duelShotMin: at(AI.DUEL_SHOT_MIN),
  };

  /* ---------------- random numbers ---------------- */

  const rngState = new Uint32Array(1);
  if (seedSource === null) {
    rngState[0] = Math.floor(Math.random() * 4294967296) >>> 0;
  } else {
    rngState[0] = (seedSource + team * 7919 + Math.round(lvl * 1000) * 31) >>> 0;
    seedSource = (seedSource + 0x9e3779b9) >>> 0;
  }
  function rand(): number {
    const a = (rngState[0] + 0x6d2b79f5) >>> 0;
    rngState[0] = a;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** -1..1, centre-weighted. */
  const tri = (): number => rand() + rand() - 1;

  /* ---------------- the world this brain is bound to ---------------- */

  let bound: MatchWorld | null = null;
  let players: MPlayer[] = [];
  let ball: MBall = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ownerId: null, lastTouchId: null, lastTouchTeam: null, passTargetId: null };
  const mates: MPlayer[] = [];
  const foes: MPlayer[] = [];
  const mems: Mem[] = [];
  /** Pitch numbers. They live in an object: V8 boxes floats written to captured variables. */
  const P = { hl: 14.5, hw: 8.5, ghw: 1.5, gh: 1.5, sign: 1, ownX: -14.5, oppX: 14.5, win: 0.5, danger: 7.5, hold: 4.5, teamSize: 3 };

  /** Team state for this tick. */
  const S = {
    dt: 0.5,
    /** Players on the pitch when the brain last looked who is there. */
    onPitch: 0,
    posture: ATTACK,
    owner: null as MPlayer | null,
    /** Where the ball is, or where a loose ball will first be reached. */
    refX: 0.5,
    refZ: 0.5,
    ourEta: 0.5,
    theirEta: 0.5,
    humanEta: 0.5,
    theirFirst: null as MPlayer | null,
    looseTime: 0.5,
    chaser: null as Mem | null,
    presser: null as Mem | null,
    cover: null as Mem | null,
    /** Only one of ours is defending: they press and cover at once. */
    solo: false,
    caller: null as MPlayer | null,
    callAge: 0.5,
    lastPasser: null as MPlayer | null,
    stallX: 0.5,
    stallZ: 0.5,
    stallT: 0.5,
    stalled: false,
    /** Seconds until another of ours may lunge. */
    teamLunge: 0.5,
    /** Seconds our side has had the ball without shooting. */
    attackTime: 0.5,
  };

  /** Scratch results of the helper functions (no floats are returned: V8 would box them). */
  const Q = {
    clear: 0.5,
    near: 0.5,
    threat: 0.5,
    odds: 0.5,
    /** Pass aim point after leading the receiver, and the pace of the pass. */
    aimX: 0.5,
    aimZ: 0.5,
    passSpeed: 0.5,
  };
  /** Result of rating a shot. */
  const SH = { p: 0.5, aimZ: 0.5, power: 0.5, dist: 0.5, crowd: 0.5 };
  /** Result of rating the special shots. */
  const SP = { powerP: 0.5, powerStick: 0.5, curveP: 0.5, curveStick: 0.5 };
  /** Result of rating the passes. */
  const PS = { best: null as MPlayer | null, score: 0.5, threat: 0.5 };
  /** The nearest defender to the carrier. */
  const PR = { dist: 0.5, foe: null as MPlayer | null, aheadCos: 0.5, facingMe: 0.5, closing: 0.5, coming: 0.5, room: 0.5 };

  const predX = new Float64Array(N_PRED);
  const predZ = new Float64Array(N_PRED);
  const predOk = new Uint8Array(N_PRED);
  /** predictBall's working state: x, y, z, vx, vy, vz. */
  const predState = new Float64Array(6);
  const etaT = new Float64Array(MAX_PLAYERS);
  const etaI = new Int32Array(MAX_PLAYERS);
  /** Shot blockers: direction and half width, as angles seen from the shooter. */
  const obAng = new Float64Array(MAX_PLAYERS);
  const obHalf = new Float64Array(MAX_PLAYERS);
  const OB = { n: 0 };

  function onPitch(world: MatchWorld): number {
    let count = 0;
    for (let i = 0; i < world.players.length; i++) if (!world.players[i].out) count++;
    return count;
  }

  function bind(world: MatchWorld): void {
    bound = world;
    players = world.players;
    ball = world.ball;
    mates.length = 0;
    foes.length = 0;
    mems.length = 0;
    S.onPitch = onPitch(world);
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      // Last Man Standing: they have walked off.
      if (p.out) continue;
      if (p.team === team) {
        mates.push(p);
        mems.push(makeMem(p, i));
      } else {
        foes.push(p);
      }
    }
    const pitch = world.pitch;
    P.hl = pitch.halfLength;
    P.hw = pitch.halfWidth;
    P.ghw = pitch.goalHalfWidth;
    P.gh = pitch.goalHeight;
    P.sign = world.attackSign[team];
    P.ownX = -P.sign * P.hl;
    P.oppX = P.sign * P.hl;
    // The ball's centre must pass this far inside the posts to miss them.
    P.win = Math.max(0.2, P.ghw - (R + T.POST_RADIUS + 0.03));
    P.teamSize = mates.length;
    P.danger = Math.min(AI.DANGER_RANGE, P.hl * AI.DANGER_HALF_FRAC);
    P.hold = Math.min(AI.HOLD_LINE, P.hl * AI.HOLD_HALF_FRAC);
    clearMemory();
  }

  function clearMemory(): void {
    let owner: MPlayer | null = null;
    for (let i = 0; i < players.length; i++) if (players[i].hasBall) owner = players[i];
    S.owner = owner;
    S.posture = owner !== null && owner.team !== team ? DEFEND : ATTACK;
    S.refX = ball.x;
    S.refZ = ball.z;
    S.ourEta = 0;
    S.theirEta = 0;
    S.humanEta = 99;
    S.theirFirst = null;
    S.looseTime = 0;
    S.chaser = null;
    S.presser = null;
    S.cover = null;
    S.solo = false;
    S.caller = null;
    S.callAge = 0;
    S.lastPasser = null;
    S.stallX = ball.x;
    S.stallZ = ball.z;
    S.stallT = 0;
    S.stalled = false;
    S.teamLunge = 0;
    S.attackTime = 0;
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      m.role = ROLE_IDLE;
      m.mark = null;
      // Everybody answers the whistle a little differently.
      m.lag = K.react * rand();
      m.alert = 0;
      m.think = 0;
      m.held = 0;
      m.touchDelay = K.firstTouch;
      m.dirX = P.sign;
      m.dirZ = 0;
      m.dribSprint = false;
      m.wasPressed = false;
      m.aimStick = 0;
      m.probe = 0;
      m.opener = true;
      m.tx = m.p.x;
      m.tz = m.p.z;
      m.tSprint = false;
      m.spotX = m.p.x;
      m.spotZ = m.p.z;
      m.spotRefX = ball.x;
      m.spotRefZ = ball.z;
      m.spotTimer = 0;
      m.spotRole = -1;
      m.engage = 0;
      m.patience = K.patience;
      m.rash = false;
      m.rashRange = K.rashRange;
      m.fooled = false;
      m.tackleCd = 0;
      m.noiseX = tri();
      m.noiseZ = tri();
      m.noiseTimer = AI.NOISE_EVERY * rand();
      m.sprintOk = true;
      m.eta = 0;
      m.etaIdx = 0;
    }
  }

  function memOf(p: MPlayer): Mem {
    for (let i = 0; i < mems.length; i++) if (mems[i].p === p) return mems[i];
    // A player this brain has never seen: the world changed under it.
    if (bound !== null) bind(bound);
    for (let i = 0; i < mems.length; i++) if (mems[i].p === p) return mems[i];
    const m = makeMem(p, players.indexOf(p));
    mems.push(m);
    return m;
  }

  /* ================================================================ */
  /* Reading the pitch                                                */
  /* ================================================================ */

  /** Distance from (x, z) to the nearest opponent who is on their feet. Result in Q.near. */
  function nearestFoe(x: number, z: number): void {
    let best = 99;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      const d = hyp(f.x - x, f.z - z);
      if (d < best) best = d;
    }
    Q.near = best;
  }

  /**
   * How open the line from A to B is for a ball at `speed`: the smallest gap to an opponent,
   * after allowing for the step they can take before the ball passes them. Result in Q.clear.
   */
  function laneClear(ax: number, az: number, bx: number, bz: number, speed: number): void {
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let best = 9;
    if (len2 > 0.0001) {
      const len = Math.sqrt(len2);
      for (let i = 0; i < foes.length; i++) {
        const f = foes[i];
        if (f.stun > 0.5) continue;
        let t = ((f.x - ax) * dx + (f.z - az) * dz) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const px = ax + dx * t - f.x;
        const pz = az + dz * t - f.z;
        let c = Math.sqrt(px * px + pz * pz);
        let tb = (t * len) / speed - AI.LANE_REACT;
        if (tb > AI.LANE_ANT_CAP) tb = AI.LANE_ANT_CAP;
        // The receiver is at the far end: a defender there has to get round them, not just arrive.
        if (tb > 0) c -= tb * f.maxSpeed * K.laneAnticipate * (1 - t * t);
        if (c < best) best = c;
      }
    }
    Q.clear = best;
  }

  /**
   * The lane of a pass from `me` to `r`, aimed the way the sim aims it (leading the receiver).
   * Results in Q.clear, Q.aimX, Q.aimZ, Q.passSpeed.
   */
  function passLane(me: MPlayer, r: MPlayer): void {
    const d = hyp(r.x - me.x, r.z - me.z);
    const top = T.PASS_SPEED_MAX + T.PASS_SPEED_PER_PASSING * a01(me.attrs.passing);
    const v0 = clamp(Math.sqrt(T.PASS_ARRIVE_SPEED * T.PASS_ARRIVE_SPEED + 2 * T.ROLL_DECEL * d) + T.ROLL_DRAG * d * 0.5, T.PASS_SPEED_MIN, top);
    const flight = d / Math.max(4, v0 - T.ROLL_DECEL * 0.5 * (d / v0));
    const ax = clamp(r.x + r.vx * flight * T.PASS_LEAD, -(P.hl - 0.7), P.hl - 0.7);
    const az = clamp(r.z + r.vz * flight * T.PASS_LEAD, -(P.hw - 0.7), P.hw - 0.7);
    const avg = Math.max(4, v0 - T.ROLL_DECEL * 0.5 * flight);
    laneClear(me.x, me.z, ax, az, avg);
    Q.aimX = ax;
    Q.aimZ = az;
    Q.passSpeed = v0;
  }

  /**
   * How good a place (x, z) is to shoot from, 0..1, by the angle the goal offers, the range
   * and whether somebody stands in the middle of it. Cheap: used for passes and runs.
   * Result in Q.threat.
   */
  function spotThreat(x: number, z: number): void {
    let dxg = (P.oppX - x) * P.sign;
    if (dxg < 0.3) dxg = 0.3;
    const ang = Math.atan2(P.win - z, dxg) - Math.atan2(-P.win - z, dxg);
    const d = hyp(dxg, z);
    let v = clamp(ang / AI.THREAT_FULL_ANGLE, 0, 1);
    if (d > T.SHOT_RANGE_FREE) v *= T.SHOT_RANGE_FREE / d;
    // Somebody on the line to the middle of the goal.
    const lx = P.oppX - x;
    const lz = -z;
    const len2 = lx * lx + lz * lz;
    if (len2 > 0.01) {
      for (let i = 0; i < foes.length; i++) {
        const f = foes[i];
        const t = ((f.x - x) * lx + (f.z - z) * lz) / len2;
        if (t < 0.04 || t > 1) continue;
        const off = hyp(x + lx * t - f.x, z + lz * t - f.z);
        if (off < 0.85) {
          v *= 0.35;
          break;
        }
      }
    }
    Q.threat = v;
  }

  /** Full speed of a shot by this player, m/s. */
  function shotSpeedOf(p: MPlayer): number {
    return T.SHOT_SPEED_BASE + T.SHOT_SPEED_PER_SHOOTING * a01(p.attrs.shooting);
  }

  /** Collect the bodies between (sx, sz) and the goal as angular intervals seen from there. */
  function gatherBlockers(sx: number, sz: number, shooter: MPlayer, speed: number): void {
    let n = 0;
    const dxg = (P.oppX - sx) * P.sign;
    const body = T.BODY_RADIUS + R + AI.BLOCK_MARGIN;
    for (let i = 0; i < players.length && n < MAX_PLAYERS; i++) {
      const q = players[i];
      if (q === shooter) continue;
      const qx = (q.x - sx) * P.sign;
      const qz = q.z - sz;
      if (qx < 0.2 || qx > dxg + 0.3) continue;
      const dq = hyp(qx, qz);
      let r = body;
      if (q.team !== team && q.stun <= 0.2) {
        const step = q.maxSpeed * (dq / speed) * K.blockAnticipate;
        r += step < AI.BLOCK_MOVE_MAX ? step : AI.BLOCK_MOVE_MAX;
      }
      obAng[n] = Math.atan2(qz, qx);
      obHalf[n] = Math.asin(r / dq < 0.999 ? r / dq : 0.999);
      n++;
    }
    OB.n = n;
  }

  /**
   * Chance that a shot aimed at angle a0 with scatter sigma goes in: the share of the error
   * distribution that lands between the posts and past every blocker.
   */
  function scoreShare(a0: number, sigma: number, lo: number, hi: number): number {
    // Only the part of the goal the shot can reach matters.
    let from = lo;
    let to = hi;
    if (sigma < 0.004) sigma = 0.004;
    if (from < a0 - sigma) from = a0 - sigma;
    if (to > a0 + sigma) to = a0 + sigma;
    if (to <= from) return 0;
    const n = AI.SHOT_SAMPLES;
    const step = (to - from) / n;
    let sum = 0;
    const count = OB.n;
    for (let i = 0; i < n; i++) {
      const a = from + (i + 0.5) * step;
      let blocked = false;
      for (let k = 0; k < count; k++) {
        const off = a - obAng[k];
        if (off < obHalf[k] && off > -obHalf[k]) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const e = (a - a0) / sigma;
      sum += 1 - (e < 0 ? -e : e);
    }
    return (sum * step) / sigma;
  }

  /**
   * Rate a normal shot by `p` from where they stand: the best aim, the power to use and the
   * chance of scoring. Results in SH.
   */
  function rateShot(p: MPlayer, sprinting: boolean): void {
    const sx = p.x;
    const sz = p.z;
    let dxg = (P.oppX - sx) * P.sign;
    if (dxg < 0.2) dxg = 0.2;
    const full = shotSpeedOf(p);
    gatherBlockers(sx, sz, p, full * 0.85);
    const lo = Math.atan2(-P.win - sz, dxg);
    const hi = Math.atan2(P.win - sz, dxg);
    const skill = 1 - a01(p.attrs.shooting);
    const fx = Math.sin(p.facing) * P.sign;
    const fz = Math.cos(p.facing);

    // A defender near the line of the shot: hit it harder.
    let crowd = 0;
    for (let k = 0; k < OB.n; k++) {
      const mid = (lo + hi) * 0.5;
      const off = Math.abs(obAng[k] - mid) - obHalf[k] - (hi - lo) * 0.5;
      if (off < 0.18) crowd = 1;
    }

    let bestP = -1;
    let bestAim = 0;
    let bestPower = 1;
    for (let i = 0; i < AIMS.length; i++) {
      const az = AIMS[i] * P.win;
      const dz = az - sz;
      const d = hyp(dxg, dz);
      let power = ((AI.SHOT_ARRIVE + AI.SHOT_DROP * d) / full - T.SHOT_MIN_FRAC) / (1 - T.SHOT_MIN_FRAC) + crowd * AI.SHOT_POWER_CROWD;
      power = clamp(power, 0.15, 1);
      const faceCos = (fx * dxg + fz * dz) / d;
      let sigma = T.SHOT_SCATTER * skill * (T.SHOT_SCATTER_SOFT + (T.SHOT_SCATTER_HARD - T.SHOT_SCATTER_SOFT) * power);
      sigma *= 1 + (1 - faceCos) * 0.5 * T.SHOT_TURN_PENALTY + (sprinting ? T.SHOT_SPRINT_PENALTY : 0);
      if (d > T.SHOT_RANGE_FREE) sigma *= 1 + (d - T.SHOT_RANGE_FREE) * T.SHOT_RANGE_PENALTY;
      const share = scoreShare(Math.atan2(dz, dxg), sigma, lo, hi);
      if (share > bestP) {
        bestP = share;
        bestAim = az;
        bestPower = power;
      }
    }
    SH.p = bestP < 0 ? 0 : bestP > 1 ? 1 : bestP;
    SH.aimZ = bestAim;
    SH.power = bestPower;
    SH.dist = hyp(dxg, sz);
    SH.crowd = crowd;
  }

  /** Rate the power shot and the curve shot for the carrier. Results in SP. */
  function rateSpecials(me: MPlayer, wantPower: boolean, wantCurve: boolean): void {
    SP.powerP = 0;
    SP.curveP = 0;
    const sx = me.x;
    const sz = me.z;
    let dxg = (P.oppX - sx) * P.sign;
    if (dxg < 0.2) dxg = 0.2;
    const skill = 1 - a01(me.attrs.shooting);

    if (wantPower) {
      // The sim aims it with the stick: stick z * goal half width * 0.6.
      const lo = Math.atan2(-P.win - sz, dxg);
      const hi = Math.atan2(P.win - sz, dxg);
      let best = -1;
      let bestStick = 0;
      for (let i = 0; i < 3; i++) {
        const stick = i === 0 ? 0 : i === 1 ? -1 : 1;
        const az = stick * P.ghw * 0.6;
        const dz = az - sz;
        const d = hyp(dxg, dz);
        let sigma = T.SHOT_SCATTER * skill * T.POWERSHOT_SCATTER_MULT;
        if (d > T.SHOT_RANGE_FREE) sigma *= 1 + (d - T.SHOT_RANGE_FREE) * T.POWERSHOT_RANGE_PENALTY;
        // It goes through one body, a little slower and a little off line; two stop it.
        let bodies = 0;
        const reach = T.BODY_RADIUS + R + 0.1;
        for (let k = 0; k < players.length; k++) {
          const q = players[k];
          if (q === me) continue;
          const t = ((q.x - sx) * (P.oppX - sx) + (q.z - sz) * dz) / (d * d);
          if (t < 0.03 || t > 1) continue;
          const off = hyp(sx + (P.oppX - sx) * t - q.x, sz + dz * t - q.z);
          if (off < reach) bodies += q.team === team ? 2 : 1;
        }
        OB.n = 0;
        let p = scoreShare(Math.atan2(dz, dxg), sigma, lo, hi);
        if (bodies === 1) p *= 0.55;
        else if (bodies > 1) p *= 0.1;
        if (p > best) {
          best = p;
          bestStick = stick;
        }
      }
      SP.powerP = best;
      SP.powerStick = bestStick;
    }

    if (wantCurve) {
      // Aimed just inside a post, with a sideways miss in metres; it bends round the direct line.
      const inset = Math.min(T.CURVESHOT_INSET, P.ghw * 0.4);
      let best = -1;
      let bestStick = 1;
      for (let i = 0; i < 2; i++) {
        const corner = i === 0 ? -1 : 1;
        const cz = corner * (P.ghw - inset);
        const range = hyp(dxg, cz - sz);
        let miss = T.CURVESHOT_SCATTER * skill;
        if (range > T.SHOT_RANGE_FREE) miss *= 1 + (range - T.SHOT_RANGE_FREE) * T.CURVESHOT_RANGE_PENALTY;
        // Room between the aim and the post, against the miss (triangular).
        const room = P.win - (P.ghw - inset);
        let p = 1;
        if (miss > room && miss > 0.001) {
          const over = 1 - room / miss;
          p = 1 - 0.5 * over * over;
        }
        // The flight: a bulge to the corner's side, or to the other side when that is crowded.
        const h = Math.min(range * T.CURVESHOT_BULGE, T.CURVESHOT_BULGE_MAX);
        const ux = (P.oppX - sx) / range;
        const uz = (cz - sz) / range;
        let nx = -uz;
        let nz = ux;
        if (nz * corner < 0) {
          nx = -nx;
          nz = -nz;
        }
        let clearA = 99;
        let clearB = 99;
        for (let k = 0; k < players.length; k++) {
          const q = players[k];
          if (q === me) continue;
          for (let s = 1; s <= 3; s++) {
            const f = s / 4;
            const bulge = 4 * h * f * (1 - f);
            const px = sx + ux * range * f;
            const pz = sz + uz * range * f;
            const a = hyp(q.x - (px + nx * bulge), q.z - (pz + nz * bulge));
            const b = hyp(q.x - (px - nx * bulge), q.z - (pz - nz * bulge));
            if (a < clearA) clearA = a;
            if (b < clearB) clearB = b;
          }
        }
        const clear = clearA < 1.1 && clearB > clearA + 0.3 ? clearB : clearA;
        if (clear < 0.75) p *= 0.1;
        else if (clear < 1.1) p *= 0.6;
        if (p > best) {
          best = p;
          bestStick = corner;
        }
      }
      SP.curveP = best;
      SP.curveStick = bestStick;
    }
  }

  /* ================================================================ */
  /* The loose ball                                                   */
  /* ================================================================ */

  /** Roll the ball forward N_PRED samples with the sim's physics (no curl, no bodies). */
  function predictBall(): void {
    // The ball's state lives in a typed array, not in locals: V8 keeps those numbers unboxed in every tier.
    const q = predState;
    q[0] = ball.x;
    q[1] = ball.y;
    q[2] = ball.z;
    q[3] = ball.vx;
    q[4] = ball.vy;
    q[5] = ball.vz;
    const h = PRED_DT / PRED_SUB;
    const limZ = P.hw - R;
    const limX = P.hl - R;
    let dead = false;
    for (let i = 0; i < N_PRED; i++) {
      predX[i] = q[0];
      predZ[i] = q[2];
      predOk[i] = !dead && q[1] <= T.PICKUP_HEIGHT ? 1 : 0;
      if (dead) continue;
      for (let s = 0; s < PRED_SUB; s++) {
        if (q[1] > R + 0.002 || q[4] > 0) {
          q[4] -= T.GRAVITY * h;
          const k = 1 - T.AIR_DRAG * h;
          q[3] *= k;
          q[5] *= k;
        } else {
          q[4] = 0;
          const sp = Math.sqrt(q[3] * q[3] + q[5] * q[5]);
          if (sp > 0) {
            const ns = Math.max(0, sp - (T.ROLL_DECEL + T.ROLL_DRAG * sp) * h);
            q[3] *= ns / sp;
            q[5] *= ns / sp;
          }
        }
        q[0] += q[3] * h;
        q[1] += q[4] * h;
        q[2] += q[5] * h;
        if (q[1] < R) {
          q[1] = R;
          if (q[4] < -T.BOUNCE_MIN_SPEED) {
            q[4] = -q[4] * T.BOUNCE_REST;
            q[3] *= T.BOUNCE_FRICTION;
            q[5] *= T.BOUNCE_FRICTION;
          } else {
            q[4] = 0;
          }
        }
        if (q[2] > limZ) {
          q[2] = limZ;
          if (q[5] > 0) {
            q[5] = -q[5] * T.WALL_REST;
            q[3] *= T.WALL_SLIDE;
          }
        } else if (q[2] < -limZ) {
          q[2] = -limZ;
          if (q[5] < 0) {
            q[5] = -q[5] * T.WALL_REST;
            q[3] *= T.WALL_SLIDE;
          }
        }
        if (q[0] > limX || q[0] < -limX) {
          if (q[2] < P.ghw - 0.1 && q[2] > -(P.ghw - 0.1) && q[1] < P.gh - 0.1) {
            // In the goal: nobody gets there after this.
            dead = true;
            break;
          }
          const sx = q[0] > 0 ? 1 : -1;
          q[0] = sx * limX;
          if (q[3] * sx > 0) {
            q[3] = -q[3] * T.WALL_REST;
            q[5] *= T.WALL_SLIDE;
          }
        }
      }
    }
  }

  /** When `p` can first be at the ball. Results in etaT[slot], etaI[slot]. */
  function eta(p: MPlayer, slot: number): void {
    const spd = (p.stamina > 0.12 ? p.sprintSpeed : p.maxSpeed) * AI.CHASE_SPEED_FRAC;
    const delay = p.stun + p.lock * 0.5 + AI.CHASE_TURN_TIME;
    let d = 0;
    let last = 0;
    for (let k = 0; k < N_PRED; k++) {
      if (predOk[k] === 0) continue;
      last = k;
      d = hyp(predX[k] - p.x, predZ[k] - p.z) - AI.CHASE_REACH;
      const t = (d > 0 ? d / spd : 0) + delay;
      if (t <= k * PRED_DT) {
        etaT[slot] = k * PRED_DT;
        etaI[slot] = k;
        return;
      }
    }
    d = hyp(predX[last] - p.x, predZ[last] - p.z) - AI.CHASE_REACH;
    etaT[slot] = Math.max(last * PRED_DT, (d > 0 ? d / spd : 0) + delay);
    etaI[slot] = last;
  }

  function readLooseBall(): void {
    predictBall();
    let our = 99;
    let their = 99;
    let hum = 99;
    let ourI = -1;
    let theirI = -1;
    S.theirFirst = null;
    const n = players.length < MAX_PLAYERS ? players.length : MAX_PLAYERS;
    for (let i = 0; i < n; i++) {
      const p = players[i];
      eta(p, i);
      const t = etaT[i];
      if (p.team === team) {
        if (p.human) hum = t;
        if (t < our) {
          our = t;
          ourI = i;
        }
      } else if (t < their) {
        their = t;
        theirI = i;
        S.theirFirst = p;
      }
    }
    S.ourEta = our;
    S.theirEta = their;
    S.humanEta = hum;
    const first = our <= their ? ourI : theirI;
    if (first >= 0) {
      S.refX = predX[etaI[first]];
      S.refZ = predZ[etaI[first]];
    } else {
      S.refX = ball.x;
      S.refZ = ball.z;
    }
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.index >= 0 && m.index < MAX_PLAYERS) {
        m.eta = etaT[m.index];
        m.etaIdx = etaI[m.index];
      }
    }
  }

  /* ================================================================ */
  /* Jobs                                                             */
  /* ================================================================ */

  /** Everybody takes a moment to answer a change. */
  function startle(ownKick: boolean, scale: number): void {
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.alert > 0 || m.lag > 0) continue;
      // Somebody on the floor has their stun to sit out already.
      if (m.p.stun > 0.15) {
        m.alert = AI.REFRACTORY;
        continue;
      }
      // The receiver of a pass is waiting for it.
      if (ownKick && ball.passTargetId === m.p.id) continue;
      m.lag = K.react * scale * (0.5 + rand()) * (ownKick ? AI.REACT_OWN_KICK : 1);
      m.alert = m.lag + AI.REFRACTORY;
    }
  }

  function pickChaser(): Mem | null {
    // A pass to one of ours: the receiver goes, nobody else.
    if (ball.passTargetId !== null && ball.lastTouchTeam === team) {
      for (let i = 0; i < mems.length; i++) {
        const m = mems[i];
        if (m.p.id !== ball.passTargetId) continue;
        if (!m.p.human) return m;
        if (S.humanEta < S.theirEta + AI.HUMAN_LEAVE_MARGIN && S.looseTime < AI.HUMAN_WAIT) return null;
      }
    }
    let best: Mem | null = null;
    let bestT = 999;
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.p.human) continue;
      const t = m.eta + m.p.stun - (m === S.chaser ? AI.CHASE_HYSTERESIS : 0);
      if (t < bestT) {
        bestT = t;
        best = m;
      }
    }
    // Leave it to the user when they are clearly first to it.
    if (best !== null && S.humanEta + AI.HUMAN_MARGIN < best.eta && S.humanEta < S.theirEta && S.looseTime < AI.HUMAN_WAIT) return null;
    return best;
  }

  function pickPresser(): Mem | null {
    // Time to the spot goal-side of the carrier.
    let gx = P.ownX - ball.x;
    let gz = -ball.z;
    const L = hyp(gx, gz) || 1;
    gx /= L;
    gz /= L;
    const jx = ball.x + gx * Math.min(K.jockeyDist, L * AI.GOAL_SIDE_FRAC);
    const jz = ball.z + gz * Math.min(K.jockeyDist, L * AI.GOAL_SIDE_FRAC);
    const hold = L < P.danger ? AI.COVER_HOLD_DANGER : AI.COVER_HOLD;
    let best: Mem | null = null;
    let bestT = 999;
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.p.human) continue;
      let t = hyp(jx - m.p.x, jz - m.p.z) / m.p.sprintSpeed + m.p.stun;
      if (m === S.presser) t -= AI.PRESS_HYSTERESIS;
      if (m === S.cover && mems.length > 1) t += hold;
      if (t < bestT) {
        bestT = t;
        best = m;
      }
    }
    return best;
  }

  function assignDefence(): void {
    let free = 0;
    for (let i = 0; i < mems.length; i++) if (!mems[i].p.human) free++;
    if (free === 0) return;

    let first: Mem | null = null;
    if (S.owner === null) {
      first = pickChaser();
      S.chaser = first;
      if (first !== null) first.role = S.theirFirst !== null && S.theirEta + AI.CONCEDE_MARGIN < first.eta ? ROLE_PRESS : ROLE_CHASE;
    } else {
      // A user who is on the carrier already is the presser: cover and mark behind them.
      let userOnIt = false;
      for (let i = 0; i < mates.length; i++) {
        const m = mates[i];
        if (!m.human || m.stun > 0) continue;
        const dx = ball.x - m.x;
        const dz = ball.z - m.z;
        const d = hyp(dx, dz);
        if (d < AI.HUMAN_PRESS_ON || (d < AI.HUMAN_PRESS_DIST && m.vx * dx + m.vz * dz > AI.HUMAN_PRESS_SPEED * d)) userOnIt = true;
      }
      first = userOnIt && free > 1 ? null : pickPresser();
      S.chaser = null;
      if (first !== null) first.role = ROLE_PRESS;
    }
    S.presser = first;
    if (first !== null) free--;
    S.solo = free === 0;
    if (free === 0) {
      S.cover = null;
      return;
    }

    // The cover: whoever gets to the line between the ball and our goal soonest; defenders first.
    let vx = S.refX - P.ownX;
    let vz = S.refZ;
    const L = hyp(vx, vz) || 1;
    vx /= L;
    vz /= L;
    const depth = clamp(L * K.coverFrac, AI.COVER_MIN, K.coverMax);
    const cx = P.ownX + vx * depth;
    const cz = vz * depth;
    let cover: Mem | null = null;
    let bestT = 999;
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.p.human || m.role !== ROLE_IDLE) continue;
      let t = hyp(cx - m.p.x, cz - m.p.z) / m.p.sprintSpeed + m.p.stun;
      t += (ROLE_DEPTH[m.p.role] - 1) * AI.COVER_ROLE_BIAS;
      if (m === S.cover) t -= AI.COVER_STICK;
      if (t < bestT) {
        bestT = t;
        cover = m;
      }
    }
    S.cover = cover;
    if (cover !== null) cover.role = ROLE_COVER;

    // Everybody else picks up a man: the most dangerous first.
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.p.human || m.role !== ROLE_IDLE) continue;
      let man: MPlayer | null = null;
      let worst = 999;
      for (let k = 0; k < foes.length; k++) {
        const f = foes[k];
        if (f === S.owner || (S.owner === null && f === S.theirFirst)) continue;
        let taken = false;
        for (let j = 0; j < mems.length; j++) if (mems[j].mark === f) taken = true;
        if (taken) continue;
        const d = hyp(f.x - P.ownX, f.z);
        if (d < worst) {
          worst = d;
          man = f;
        }
      }
      if (man !== null) {
        m.role = ROLE_MARK;
        m.mark = man;
      } else {
        m.role = ROLE_COVER;
      }
    }
  }

  function assignAttack(): void {
    let lead: MPlayer | null = S.owner;
    S.presser = null;
    S.cover = null;
    S.solo = false;
    if (S.owner === null) {
      const ch = pickChaser();
      S.chaser = ch;
      if (ch !== null) {
        ch.role = ROLE_CHASE;
        lead = ch.p;
      }
    } else {
      S.chaser = null;
    }

    let a: Mem | null = null;
    let b: Mem | null = null;
    let human: MPlayer | null = null;
    for (let i = 0; i < mems.length; i++) {
      const m = mems[i];
      if (m.p === S.owner) continue;
      if (m.p.human) {
        human = m.p;
        continue;
      }
      if (m.role !== ROLE_IDLE) continue;
      if (a === null) a = m;
      else if (b === null) b = m;
      else m.role = ROLE_FWD;
    }
    if (a === null) return;
    if (b !== null) {
      // Two free players: the deeper one by position stays behind the ball.
      const da = ROLE_DEPTH[a.p.role] * 4 + (a.p.x * P.sign) / P.hl;
      const db = ROLE_DEPTH[b.p.role] * 4 + (b.p.x * P.sign) / P.hl;
      if (da <= db) {
        a.role = ROLE_BACK;
        b.role = ROLE_FWD;
      } else {
        a.role = ROLE_FWD;
        b.role = ROLE_BACK;
      }
      return;
    }
    // One free player.
    if (human !== null && human !== lead) {
      // The user is the other option: go where they are not.
      a.role = (human.x - a.p.x) * P.sign > 0 ? ROLE_BACK : ROLE_FWD;
    } else if (lead !== null && lead !== a.p) {
      const deeper = ROLE_DEPTH[a.p.role] < ROLE_DEPTH[lead.role];
      a.role = deeper && (a.p.x - lead.x) * P.sign < 1 ? ROLE_BACK : ROLE_FWD;
    } else {
      a.role = ROLE_FWD;
    }
  }

  /* ================================================================ */
  /* Moving                                                           */
  /* ================================================================ */

  function moveTo(mem: Mem, x: number, z: number, sprint: boolean, arrive: number): void {
    const me = mem.p;
    const it = mem.intent;
    mem.tx = x;
    mem.tz = z;
    mem.tSprint = sprint;
    const dx = x - me.x;
    const dz = z - me.z;
    const d = hyp(dx, dz);
    // Standing and close enough: stay, instead of stopping and starting with every small change.
    const standing = arrive > 0.1 && me.vx * me.vx + me.vz * me.vz < 0.2;
    if (d < (standing ? AI.ARRIVE_RESUME : AI.ARRIVE_STOP)) {
      it.moveX = 0;
      it.moveZ = 0;
      it.sprint = false;
      return;
    }
    let k = 1 / d;
    if (d < arrive) k *= Math.max(0.3, d / arrive);
    it.moveX = dx * k;
    it.moveZ = dz * k;
    it.sprint = sprint && d > 1.5 && mem.sprintOk;
  }

  function chase(mem: Mem): void {
    const k = mem.etaIdx;
    let x = predX[k];
    let z = predZ[k];
    if (k <= 1) {
      x = ball.x + ball.vx * 0.08;
      z = ball.z + ball.vz * 0.08;
    }
    moveTo(mem, x, z, true, 0.1);
    // A race for the ball is worth the last of the legs.
    if (mem.p.stamina > 0.03) mem.intent.sprint = true;
  }

  /* ---------------- tackling ---------------- */

  /** Estimated chance of winning the ball with a lunge along (dirX, dirZ). Result in Q.odds. */
  function tackleOdds(me: MPlayer, c: MPlayer, dirX: number, dirZ: number): void {
    let ch = T.TACKLE_BASE + (T.TACKLE_ATTR_SWING * (me.attrs.defending - c.attrs.dribbling)) / 99;
    const approach = dirX * Math.sin(c.facing) + dirZ * Math.cos(c.facing);
    ch += approach < 0 ? -approach * T.TACKLE_FRONT_BONUS : -approach * T.TACKLE_BEHIND_PENALTY;
    const reach = hyp(ball.x - c.x, ball.z - c.z) - T.DRIBBLE_DIST;
    ch += clamp(reach / 0.6, 0, 1) * T.TACKLE_LOOSE_BONUS;
    if (c.lock > 0 || c.activeSkill === 'powershot') ch += T.TACKLE_BUSY_BONUS;
    ch += stanceOdds(c, ball, me.x, me.z) + juggleOdds(c, ball);
    if (me.jockey) ch += T.JOCKEY_TACKLE;
    Q.odds = clamp(ch, T.TACKLE_MIN, T.TACKLE_MAX);
  }

  /** Would a lunge started now get a foot to the ball? */
  function lungeReaches(me: MPlayer, margin: number): boolean {
    const bx = ball.x - me.x;
    const bz = ball.z - me.z;
    const bd = hyp(bx, bz);
    if (bd < 0.05) return true;
    const ux = bx / bd;
    const uz = bz / bd;
    const reach = T.TACKLE_REACH - margin;
    for (let k = 1; k <= 4; k++) {
      const t = (k * T.LUNGE_TIME) / 4;
      const foot = T.TACKLE_FOOT + T.LUNGE_SPEED * t;
      const px = bx + ball.vx * t - ux * foot;
      const pz = bz + ball.vz * t - uz * foot;
      if (px * px + pz * pz <= reach * reach) return true;
    }
    return false;
  }

  function lunge(mem: Mem): void {
    mem.intent.action = TACKLE_ACTION;
    mem.tackleCd = T.TACKLE_COOLDOWN + K.tackleRest * (0.7 + rand() * 0.6);
    mem.engage = 0;
    mem.stanceWait = -1;
    S.teamLunge = AI.TACKLE_TEAM_GAP;
  }

  /** Has this carrier a dribbling skill move ready to use? */
  function skillThreat(c: MPlayer): boolean {
    return c.skillCooldown <= 0 && c.skills.length > 0 && (c.skills.indexOf('stepover') >= 0 || c.skills.indexOf('roulette') >= 0);
  }

  /** Is nobody else of ours between the ball and our goal? */
  function lastMan(me: MPlayer): boolean {
    for (let i = 0; i < mates.length; i++) {
      const m = mates[i];
      if (m === me || m.stun > 0.3) continue;
      if ((m.x - ball.x) * P.sign < -1) return false;
    }
    return true;
  }

  /**
   * Think about a tackle on carrier c. `helper` is a player whose job is elsewhere (cover,
   * marker): they only lunge at a ball that comes to them. Returns 0 (nothing), 1 (lunging)
   * or 2 (stepping in to face the ball: movement is set).
   */
  function tryTackle(mem: Mem, c: MPlayer, urgency: number, helper: boolean): number {
    const me = mem.p;
    const it = mem.intent;
    const bx = ball.x - me.x;
    const bz = ball.z - me.z;
    const bd = hyp(bx, bz);
    if (bd > AI.TACKLE_LOOK) {
      mem.engage = 0;
      return 0;
    }
    if (mem.engage <= 0) {
      // A new engagement: draw its temper.
      mem.patience = K.patience * (0.6 + rand() * 0.8);
      mem.rash = !helper && rand() < K.rash * (S.solo ? AI.SOLO_RASH : 1);
      mem.rashRange = K.rashRange * (0.85 + rand() * 0.3);
      mem.fooled = rand() > K.readSkill;
    }
    mem.engage += S.dt;
    // A street stance: watch the foot for a while, then have a go whatever the odds.
    const go = c.stance && mem.stanceWait === 0;
    if (!c.stance) mem.stanceWait = -1;
    else if (mem.stanceWait < 0) mem.stanceWait = K.stanceWait * (0.7 + rand() * 0.6);
    else mem.stanceWait = Math.max(0, mem.stanceWait - S.dt);
    if (c.stance && !go && !S.stalled) return 0;
    if (mem.tackleCd > 0 || S.teamLunge > 0 || me.lock > 0 || bd < 0.05) return 0;
    if (helper && bd > AI.HELP_TACKLE_RANGE) return 0;
    if (mem.engage < K.tackleMinEngage && urgency < AI.TACKLE_ENGAGE_URGENCY && !S.stalled) return 0;

    const ux = bx / bd;
    const uz = bz / bd;
    const faceCos = Math.sin(me.facing) * ux + Math.cos(me.facing) * uz;
    const immune = c.activeSkill === 'stepover' || c.activeSkill === 'roulette';
    if (immune && !mem.fooled) return 0;

    // Diving in: no waiting, no measuring.
    if (mem.rash && bd < mem.rashRange) {
      if (faceCos > AI.TACKLE_FACE_COS) {
        lunge(mem);
        return 1;
      }
      it.moveX = ux;
      it.moveZ = uz;
      it.sprint = false;
      return 2;
    }

    if (!immune) {
      tackleOdds(me, c, ux, uz);
      let need = K.tackleNeed;
      let wait = mem.patience;
      const wary = !mem.fooled && skillThreat(c);
      if (wary) need += AI.SKILL_RESPECT_NEED;
      if (!helper && lastMan(me)) {
        // The goalkeeper too. How far goal-side of the ball am I?
        let gx = P.ownX - ball.x;
        let gz = -ball.z;
        const gl = hyp(gx, gz) || 1;
        gx /= gl;
        gz /= gl;
        const side = -(bx * gx + bz * gz);
        if (side < AI.BEATEN_MARGIN) {
          // Beaten: with the goal in reach there is nothing left to lose.
          if (urgency > 0 && need > AI.LAST_DITCH_NEED) need = AI.LAST_DITCH_NEED;
        } else {
          const far = clamp((bd - AI.LAST_MAN_CLOSE) / AI.LAST_MAN_CLOSE_SPAN, 0, 1);
          need += (AI.LAST_MAN_NEED - urgency * AI.LAST_MAN_URGENT_CUT) * far - AI.LAST_MAN_STAND_CUT * (1 - far);
          if (wary) need += AI.LAST_MAN_WARY_NEED;
          wait *= AI.LAST_MAN_PATIENCE;
        }
      } else {
        need -= urgency * AI.TACKLE_URGENT_CUT;
      }
      if (mem.engage > wait) need -= AI.TACKLE_IMPATIENT_CUT;
      if (S.stalled || go) need = 0;
      if (Q.odds + mem.noiseZ * K.oddsNoise < need) return 0;
    }

    if (faceCos > AI.TACKLE_FACE_COS && lungeReaches(me, K.tackleMargin)) {
      lunge(mem);
      return 1;
    }
    if (bd < AI.TACKLE_STEP_RANGE) {
      // Step in: turn to the ball and close the last metre.
      it.moveX = ux;
      it.moveZ = uz;
      it.sprint = false;
      mem.tx = ball.x;
      mem.tz = ball.z;
      mem.tSprint = false;
      return 2;
    }
    return 0;
  }

  /* ---------------- defending ---------------- */

  /** Close the carrier down, stay goal-side, pick the moment to tackle. */
  function press(mem: Mem): void {
    const me = mem.p;
    const it = mem.intent;
    const c = S.owner !== null && S.owner.team !== team ? S.owner : null;
    const solo = S.solo;
    let cx: number;
    let cz: number;
    if (c !== null) {
      cx = ball.x + c.vx * K.pressLead;
      cz = ball.z + c.vz * K.pressLead;
    } else {
      cx = S.refX;
      cz = S.refZ;
    }
    let gx = P.ownX - cx;
    let gz = -cz;
    const L = hyp(gx, gz) || 1;
    gx /= L;
    gz /= L;
    const danger = clamp(1 - L / P.danger, 0, 1);

    if (c !== null) {
      if (tryTackle(mem, c, danger, false) !== 0) return;
    } else {
      mem.engage = 0;
    }

    let stand = (K.jockeyDist + (solo ? AI.SOLO_JOCKEY_EXTRA : 0)) * (1 - danger * AI.JOCKEY_DANGER_SHRINK);
    if (c !== null && !mem.fooled && stand < AI.SKILL_RESPECT_DIST && skillThreat(c)) stand = AI.SKILL_RESPECT_DIST;
    // Alone, wait for them: the carrier has to come to the defender.
    if (solo && L - stand > P.hl * AI.SOLO_LINE_FRAC) stand = L - P.hl * AI.SOLO_LINE_FRAC;
    // ...and is not walked back into their own goal: they hold a line and stand the carrier up.
    if (solo && L - stand < P.hold) stand = Math.max(AI.STAND_MIN, L - P.hold);
    // A street stance is going nowhere fast: come up to it.
    if (c !== null && c.stance) stand = AI.STANCE_STAND;
    if (stand > L - AI.JOCKEY_GOAL_GAP) stand = Math.max(0.4, L - AI.JOCKEY_GOAL_GAP);
    let jx = cx + gx * stand;
    let jz = cz + gz * stand;
    if (ease > 0) {
      // Stay on the side they are on already, so the gap does not jump about.
      const across = (me.x - cx) * -gz + (me.z - cz) * gx;
      const off = (across < 0 ? -1 : 1) * AI.EASE_OPEN_SIDE * ease;
      jx -= gz * off;
      jz += gx * off;
    }
    // How far goal-side of the ball I am.
    const side = (me.x - cx) * gx + (me.z - cz) * gz;
    if (side < AI.BEATEN_MARGIN) {
      // Beaten: get back between the ball and the goal, further down the line.
      const back = Math.min(L * 0.8, stand + AI.RECOVER_DEPTH);
      moveTo(mem, cx + gx * back, cz + gz * back, true, 0.5);
      if (me.stamina > 0.03) it.sprint = true;
      return;
    }
    if (c !== null) it.jockey = shutLegs(mem, c);
    const dj = hyp(jx - me.x, jz - me.z);
    moveTo(mem, jx, jz, dj > K.pressSprintDist, AI.JOCKEY_ARRIVE);
  }

  /** One-on-one with a carrier who is not going anywhere: legs shut or not? */
  function shutLegs(mem: Mem, c: MPlayer): boolean {
    if (mem.shutTime <= 0) {
      mem.shutTime = AI.SHUT_EVERY * (0.6 + rand() * 0.8);
      let chance = K.shutLegs;
      if (chance > 0 && mem.learnt > 0) chance = AI.SHUT_LEARNT;
      else if (mem.learnt < 0) chance = Math.min(chance, 1 - AI.SHUT_LEARNT);
      mem.shut = rand() < chance;
    }
    if (!mem.shut) return false;
    const me = mem.p;
    return hyp(ball.x - me.x, ball.z - me.z) < AI.SHUT_RANGE && hyp(c.vx, c.vz) < AI.SHUT_CARRIER_SPEED;
  }

  /** Stand on the line from the ball to our goal. */
  function cover(mem: Mem): void {
    const me = mem.p;
    const c = S.owner !== null && S.owner.team !== team ? S.owner : null;
    const bx = S.refX;
    const bz = S.refZ;
    let vx = bx - P.ownX;
    let vz = bz;
    const L = hyp(vx, vz) || 1;
    vx /= L;
    vz /= L;
    const danger = clamp(1 - L / P.danger, 0, 1);
    if (c !== null && tryTackle(mem, c, danger, true) !== 0) return;

    let depth = clamp(L * K.coverFrac, AI.COVER_MIN, K.coverMax);
    if (depth > L - AI.COVER_BALL_GAP) depth = Math.max(AI.COVER_FLOOR, L - AI.COVER_BALL_GAP);
    const slip = mem.noiseX * K.posNoise * AI.COVER_SLIP;
    let x = P.ownX + vx * depth - vz * slip;
    let z = vz * depth + vx * slip;
    x += (bx - x) * K.ballWatch * 0.5;
    z += (bz - z) * K.ballWatch * 0.5;
    const lim = P.hl - 0.6;
    x = clamp(x, -lim, lim);
    const d = hyp(x - me.x, z - me.z);
    moveTo(mem, x, z, d > AI.COVER_SPRINT_DIST, 0.5);
  }

  /** Stay goal-side of a man, shading toward the ball. */
  function markMan(mem: Mem): void {
    const me = mem.p;
    const f = mem.mark;
    if (f === null) {
      cover(mem);
      return;
    }
    const c = S.owner !== null && S.owner.team !== team ? S.owner : null;
    if (c !== null && tryTackle(mem, c, 0, true) !== 0) return;

    let gx = P.ownX - f.x;
    let gz = -f.z;
    const L = hyp(gx, gz) || 1;
    gx /= L;
    gz /= L;
    let x: number;
    let z: number;
    if (L > AI.MARK_ZONE) {
      // Too far to matter: wait on the edge of the zone, on their line to goal.
      const keep = AI.MARK_ZONE - K.markDist;
      x = P.ownX - gx * keep;
      z = -gz * keep;
    } else {
      const gap = Math.min(K.markDist, L * 0.6);
      x = f.x + gx * gap;
      z = f.z + gz * gap;
    }
    // Shade toward the ball to threaten the pass.
    let lx = S.refX - f.x;
    let lz = S.refZ - f.z;
    const ll = hyp(lx, lz);
    if (ll > 0.5) {
      lx /= ll;
      lz /= ll;
      x += lx * K.markLane;
      z += lz * K.markLane;
    }
    x += mem.noiseX * K.posNoise;
    z += mem.noiseZ * K.posNoise;
    x += (S.refX - x) * K.ballWatch;
    z += (S.refZ - z) * K.ballWatch;
    x = clamp(x, -(P.hl - 0.6), P.hl - 0.6);
    z = clamp(z, -(P.hw - 0.6), P.hw - 0.6);
    const d = hyp(x - me.x, z - me.z);
    moveTo(mem, x, z, d > AI.MARK_SPRINT_DIST, 0.6);
  }

  /* ---------------- supporting ---------------- */

  /** Penalty for standing near another free teammate's spot. */
  function matePenalty(mem: Mem, x: number, z: number): number {
    let pen = 0;
    for (let i = 0; i < mems.length; i++) {
      const o = mems[i];
      if (o === mem || o.p === S.owner || o.role === ROLE_CHASE) continue;
      const ox = o.p.human || (o.role !== ROLE_FWD && o.role !== ROLE_BACK) ? o.p.x : o.spotX;
      const oz = o.p.human || (o.role !== ROLE_FWD && o.role !== ROLE_BACK) ? o.p.z : o.spotZ;
      const d = hyp(ox - x, oz - z);
      if (d < AI.SPOT_MATE_GAP) pen += 1 - d / AI.SPOT_MATE_GAP;
    }
    return pen;
  }

  function pickSpot(mem: Mem): void {
    const me = mem.p;
    const bx = S.refX;
    const bz = S.refZ;
    const sign = P.sign;
    const ballU = bx * sign;
    const forward = mem.role === ROLE_FWD;
    let best = -1e9;
    let bestX = mem.spotX;
    let bestZ = mem.spotZ;
    const rows = forward ? AI.FWD_AHEAD.length : AI.BACK_BEHIND.length;
    const cols = forward ? AI.FWD_LANES.length : AI.BACK_SIDE.length;
    // The carrier's line to goal: do not stand in it.
    const lx = P.oppX - bx;
    const lz = -bz;
    const ll2 = lx * lx + lz * lz;
    const striker = me.role === 'striker';

    for (let i = 0; i < rows; i++) {
      let u: number;
      if (forward) {
        if (i === 0 && ballU < P.hl - AI.CUTBACK_FROM) continue;
        u = clamp(ballU + AI.FWD_AHEAD[i], -P.hl + 3, P.hl - AI.SPOT_GOAL_GAP);
      } else {
        u = clamp(ballU - AI.BACK_BEHIND[i], -P.hl + 2.5, P.hl - AI.BACK_MAX_ADVANCE);
      }
      const x = u * sign;
      for (let j = 0; j < cols; j++) {
        const z = forward ? AI.FWD_LANES[j] * (P.hw - 1) : clamp(bz + AI.BACK_SIDE[j], -(P.hw - 1.4), P.hw - 1.4);
        const dcar = hyp(x - bx, z - bz);
        if (dcar < AI.SPOT_NEAR) continue;
        laneClear(bx, bz, x, z, 10);
        const open = clamp(Q.clear / AI.SPOT_OPEN_FULL, 0, 1);
        nearestFoe(x, z);
        const space = clamp(Q.near / AI.SPOT_SPACE_FULL, 0, 1);
        let score = AI.W_SPOT_OPEN * open + AI.W_SPOT_SPACE * space;
        if (forward) {
          spotThreat(x, z);
          score += AI.W_SPOT_THREAT * Q.threat * (striker ? AI.SPOT_THREAT_STRIKER : AI.SPOT_THREAT_OTHER);
          if (ll2 > 1) {
            const t = clamp(((x - bx) * lx + (z - bz) * lz) / ll2, 0, 1);
            const off = hyp(bx + lx * t - x, bz + lz * t - z);
            if (off < AI.SPOT_CORRIDOR) score -= AI.W_SPOT_CORRIDOR * (1 - off / AI.SPOT_CORRIDOR);
          }
        } else {
          // The safety man sits near the middle, between the ball and our goal.
          score -= (AI.W_SPOT_CENTRAL * Math.abs(z)) / P.hw;
        }
        if (dcar > AI.SPOT_FAR) score -= (dcar - AI.SPOT_FAR) / 6;
        score -= AI.W_SPOT_MATE * matePenalty(mem, x, z);
        score -= (AI.W_SPOT_TRAVEL * hyp(x - me.x, z - me.z)) / 20;
        if (hyp(x - mem.spotX, z - mem.spotZ) < AI.SPOT_STICK_RADIUS) score += AI.SPOT_STICK;
        score += tri() * K.spotNoise;
        if (score > best) {
          best = score;
          bestX = x;
          bestZ = z;
        }
      }
    }
    if (forward) {
      // Low levels bunch up round the ball.
      bestX += (bx - bestX) * K.swarm;
      bestZ += (bz - bestZ) * K.swarm;
    } else {
      // Low levels leave somebody hanging back by the goal.
      bestX += (P.ownX + sign * AI.BACK_DEEP_OUT - bestX) * K.backDeep;
      bestZ += (bz * AI.BACK_DEEP_SIDE - bestZ) * K.backDeep;
    }
    mem.spotX = bestX;
    mem.spotZ = bestZ;
    mem.spotRefX = bx;
    mem.spotRefZ = bz;
  }

  function support(mem: Mem): void {
    const me = mem.p;
    if (mem.spotTimer <= 0 || mem.spotRole !== mem.role) {
      pickSpot(mem);
      mem.spotTimer = K.spotEvery * (0.7 + rand() * 0.6);
      mem.spotRole = mem.role;
    }
    let x = mem.spotX + (S.refX - mem.spotRefX) * AI.SPOT_FOLLOW;
    let z = mem.spotZ + (S.refZ - mem.spotRefZ) * AI.SPOT_FOLLOW;
    x = clamp(x, -(P.hl - 1), P.hl - 1);
    z = clamp(z, -(P.hw - 0.8), P.hw - 0.8);
    const d = hyp(x - me.x, z - me.z);
    const ahead = (x - me.x) * P.sign > 0;
    moveTo(mem, x, z, d > AI.SUPPORT_SPRINT_DIST && (ahead || mem.role === ROLE_BACK), 1);
  }

  /* ================================================================ */
  /* On the ball                                                      */
  /* ================================================================ */

  function scanPressure(me: MPlayer): void {
    let best = 99;
    let bf: MPlayer | null = null;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      if (f.stun > 0.35) continue;
      const d = hyp(f.x - me.x, f.z - me.z);
      if (d < best) {
        best = d;
        bf = f;
      }
    }
    PR.dist = best;
    PR.foe = bf;
    PR.aheadCos = 0;
    PR.facingMe = 0;
    PR.closing = 0;
    PR.coming = 0;
    let gx = P.oppX - me.x;
    let gz = -me.z;
    const gl = hyp(gx, gz) || 1;
    gx /= gl;
    gz /= gl;
    // Room to run into: the nearest defender in the cone toward goal.
    let room = gl;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      if (f.stun > 0.35) continue;
      const fx = f.x - me.x;
      const fz = f.z - me.z;
      const d = hyp(fx, fz);
      if (d < room && fx * gx + fz * gz > d * 0.45) room = d;
    }
    PR.room = room;
    if (bf !== null && best > 0.01) {
      const ux = (bf.x - me.x) / best;
      const uz = (bf.z - me.z) / best;
      // Is the defender between me and the goal I attack?
      PR.aheadCos = ux * gx + uz * gz;
      PR.facingMe = -(Math.sin(bf.facing) * ux + Math.cos(bf.facing) * uz);
      PR.closing = -((bf.vx - me.vx) * ux + (bf.vz - me.vz) * uz);
      // The defender's own speed toward me.
      PR.coming = -(bf.vx * ux + bf.vz * uz);
    }
  }

  function skillReady(me: MPlayer, id: SkillId): boolean {
    return me.skillCooldown <= 0 && me.activeSkill === null && me.skills.indexOf(id) >= 0;
  }

  /** Rate every pass. Results in PS. */
  function ratePasses(mem: Mem, pressed: boolean): void {
    const me = mem.p;
    PS.best = null;
    PS.score = -99;
    PS.threat = 0;
    if (mates.length < 2) return;
    spotThreat(me.x, me.z);
    const myThreat = Q.threat * (1 - AI.THREAT_SHOOTING + AI.THREAT_SHOOTING * a01(me.attrs.shooting));
    const fx = Math.sin(me.facing);
    const fz = Math.cos(me.facing);
    for (let i = 0; i < mates.length; i++) {
      const r = mates[i];
      if (r === me || r.stun > 0.3) continue;
      const dx = r.x - me.x;
      const dz = r.z - me.z;
      const d = hyp(dx, dz);
      if (d < AI.PASS_MIN_DIST) continue;
      // Low levels only see what is in front of them.
      if (!pressed && (dx * fx + dz * fz) / d < K.visionCos) continue;
      passLane(me, r);
      const clear = Q.clear + tri() * K.laneNoise;
      if (clear < K.passClear) continue;
      const ax = Q.aimX;
      const az = Q.aimZ;
      nearestFoe(ax, az);
      const space = Q.near;
      spotThreat(ax, az);
      const threat = Q.threat * (1 - AI.THREAT_SHOOTING + AI.THREAT_SHOOTING * a01(r.attrs.shooting));
      let score = (AI.W_PASS_ADVANCE * (ax - me.x) * P.sign) / P.hl;
      score += AI.W_PASS_SPACE * clamp(space / 4, 0, 1);
      score += AI.W_PASS_THREAT * (threat - myThreat);
      if (d > AI.PASS_LONG_FROM) score -= (AI.W_PASS_LONG * (d - AI.PASS_LONG_FROM)) / 6;
      if (r === S.lastPasser && mem.held < 1) score -= AI.RETURN_PENALTY;
      if (r.isUser && space > AI.USER_SPACE) score += AI.USER_BONUS;
      // A pass that runs on into our own goal if it is missed.
      const px = ax - me.x;
      if (px * P.sign < -0.5) {
        const t = (P.ownX - me.x) / px;
        const zHit = me.z + (az - me.z) * t;
        if (Math.abs(zHit) < P.ghw + 0.9 && (t - 1) * d < 10) score -= AI.OWN_GOAL_PENALTY;
      }
      if (score > PS.score) {
        PS.score = score;
        PS.best = r;
        PS.threat = threat;
      }
    }
  }

  function orderPass(mem: Mem, r: MPlayer): void {
    mem.passAct.targetId = r.id;
    mem.intent.action = mem.passAct;
    mem.think = T.PASS_LOCK + 0.05;
  }

  function orderShot(mem: Mem, power: number, aimZ: number): void {
    mem.shootAct.power = clamp(power, 0, 1);
    mem.shootAct.aimZ = aimZ;
    mem.intent.action = mem.shootAct;
    mem.think = T.SHOT_LOCK + 0.05;
    S.attackTime = 0;
  }

  /**
   * Decide whether to pass or shoot now. Returns true when the decision takes this tick
   * (an action was ordered, or the player is setting itself for one).
   */
  function decideKick(mem: Mem, caller: MPlayer | null, pressed: boolean): boolean {
    const me = mem.p;
    const it = mem.intent;

    // 1. The user is calling for it.
    if (caller !== null) {
      passLane(me, caller);
      if (Q.clear >= AI.CALL_CLEAR || (S.callAge > AI.CALL_FORCE_AFTER && Q.clear >= AI.CALL_CLEAR_MIN)) {
        orderPass(mem, caller);
        return true;
      }
    }

    // 2. A shot.
    const sprinting = hyp(me.vx, me.vz) > me.maxSpeed * 1.04;
    rateShot(me, sprinting);
    const guess = clamp(SH.p + tri() * K.shotMisjudge, 0, 1);
    const dist = SH.dist;
    ratePasses(mem, pressed);

    let shoot = false;
    const duel = mates.length === 1;
    // In a duel a lane past a set defender will not stay open: take it.
    const set = duel && PR.foe !== null && PR.aheadCos > 0.25;
    let bar = set ? K.duelShotMin : K.shotMin;
    if (bound !== null && bound.rules === 'panna') {
      const bank = bound.bank;
      bar *= Math.max(AI.PANNA_BAR_MIN, AI.PANNA_BAR - bank[team] * AI.PANNA_BAR_OWN - bank[team === 0 ? 1 : 0] * AI.PANNA_BAR_THEIRS);
    }
    if (!duel && S.attackTime > K.attackPatience) bar *= clamp(1 - ((S.attackTime - K.attackPatience) / AI.ATTACK_SPAN) * (1 - AI.SHOT_MIN_FLOOR), AI.SHOT_MIN_FLOOR, 1);
    if (guess >= bar) {
      const calm = !set && PR.dist > AI.SHOT_CALM_DIST && dist > AI.SHOT_CLOSE && guess < AI.SHOT_GREAT && mem.held < AI.SHOT_HOLD_MAX;
      shoot = !(calm && rand() < K.composure);
    } else if (pressed && guess >= bar * AI.SHOT_SNAP_FRAC && dist < AI.SHOT_SNAP_RANGE) {
      shoot = true;
    } else if (dist < AI.HOPEFUL_RANGE && K.hopeful > 0 && rand() < K.hopeful && Math.sin(me.facing) * P.sign > 0.3) {
      shoot = true;
    }
    if (dist > shotRange) shoot = false;
    // A teammate with a much better chance gets it instead.
    if (shoot && PS.best !== null && PS.threat > guess + AI.SQUARE_IT && rand() < K.passWill) shoot = false;

    // Special shots, when they beat the normal one.
    const canPower = dist < AI.POWER_RANGE && dist > AI.POWER_MIN_RANGE && PR.dist > K.powerSafe && skillReady(me, 'powershot');
    const canCurve = dist < AI.CURVE_RANGE && skillReady(me, 'curveshot');
    if ((canPower || canCurve) && rand() < K.skillUse) {
      rateSpecials(me, canPower, canCurve);
      const edge = Math.max(AI.SPECIAL_MIN, guess + AI.SPECIAL_EDGE);
      if (canCurve && SP.curveP >= edge && SP.curveP >= SP.powerP) {
        mem.skillAct.id = 'curveshot';
        it.action = mem.skillAct;
        // The sim reads the stick for the corner.
        it.moveX = 0;
        it.moveZ = SP.curveStick;
        mem.dirX = 0;
        mem.dirZ = SP.curveStick;
        mem.think = T.SHOT_LOCK + 0.05;
        return true;
      }
      if (canPower && SP.powerP >= edge) {
        mem.skillAct.id = 'powershot';
        it.action = mem.skillAct;
        mem.aimStick = SP.powerStick;
        mem.think = T.POWERSHOT_WINDUP + T.SHOT_LOCK;
        return true;
      }
    }

    if (shoot) {
      // A composed player stops sprinting first: a sprinting shot sprays.
      if (sprinting && mem.dribSprint && rand() < K.composure) {
        mem.dribSprint = false;
        mem.think = 0;
        return true;
      }
      const power = SH.power + rand() * K.shotPowerNoise;
      const aim = SH.aimZ + tri() * K.shotAimNoise * P.ghw;
      orderShot(mem, power, aim);
      return true;
    }

    // 3. A pass.
    if (PS.best !== null) {
      const threatened = PR.dist < AI.THREAT_DIST && (PR.closing > AI.THREAT_CLOSING || PR.facingMe > AI.THREAT_FACING);
      let need = threatened ? K.passMinThreatened : pressed ? K.passMin - AI.PASS_PRESSED_CUT : K.passMin;
      need -= mem.held * AI.PASS_IMPATIENCE;
      // Room to run into: only a pass that really improves things is worth more than carrying it.
      if (!threatened) need += AI.W_DRIVE * clamp((PR.room - AI.DRIVE_ROOM_MIN) / (AI.DRIVE_ROOM - AI.DRIVE_ROOM_MIN), 0, 1);
      if (S.stalled) need = -99;
      const ready = threatened || S.stalled || (mem.held >= K.passHold && rand() < K.passWill);
      if (ready && PS.score >= need) {
        orderPass(mem, PS.best);
        return true;
      }
    }

    // 4. Cornered in front of our own goal, or the game has stopped moving: get rid of it.
    const ownPart = hyp(me.x - P.ownX, me.z) < P.danger;
    if (S.stalled || (PR.dist < AI.CORNERED_DIST && PR.closing > 0 && ownPart && rand() < K.clearWill && mates.length > 1)) {
      if (Math.sin(me.facing) * P.sign > -0.2) {
        orderShot(mem, 1, tri() * P.ghw);
        return true;
      }
    }
    return false;
  }

  /** A dribbling skill move, when the moment suits it. Returns true when one was ordered. */
  function trySkill(mem: Mem): boolean {
    const me = mem.p;
    const it = mem.intent;
    if (me.skillCooldown > 0 || me.activeSkill !== null || me.lock > 0) return false;
    const f = PR.foe;
    if (f === null) return false;
    const d = PR.dist;
    if (f.jockey && d > 1 && d < T.AIR_RANGE - 0.2 && PR.aheadCos > 0.3 && rand() < K.flickWill) {
      // Shut legs: over the head, then. The stick does the rest, see onBall().
      it.action = FLICK_ACTION;
      mem.think = T.AIR_READY;
      return true;
    }
    if (me.skills.length === 0) return false;
    if (bound !== null && bound.rules === 'panna' && !f.jockey && d < T.MEG_FIRE && PR.aheadCos > 0.2 && me.skills.indexOf('nutmeg') >= 0 && rand() < K.pannaMeg) {
      // Costs nothing when the legs turn out not to be there.
      mem.skillAct.id = 'nutmeg';
      it.action = mem.skillAct;
      mem.think = 0.1;
      return true;
    }
    if (d > AI.RAINBOW_MAX + 0.5) return false;
    if (rand() > K.skillUse) return false;

    // An answer to a defender stepping in, or (when this spell opens with one) a way past a set one.
    const duel = mates.length === 1;
    const answer = PR.coming > AI.SKILL_ANSWER_SPEED;
    const open = mem.opener && (!duel || mem.probe <= 0);
    if (d < AI.ROULETTE_DIST && (answer || (open && PR.closing > AI.ROULETTE_CLOSING)) && me.skills.indexOf('roulette') >= 0) {
      mem.skillAct.id = 'roulette';
      it.action = mem.skillAct;
      mem.think = 0.12;
      return true;
    }
    if ((answer || open) && d < AI.STEPOVER_DIST && d > 0.9 && PR.facingMe > T.STEPOVER_FACING_COS + 0.1 && PR.aheadCos > 0.1 && me.skills.indexOf('stepover') >= 0) {
      mem.skillAct.id = 'stepover';
      it.action = mem.skillAct;
      mem.think = 0.05;
      return true;
    }
    if (d > AI.RAINBOW_MIN && d < AI.RAINBOW_MAX && me.skills.indexOf('rainbow') >= 0) {
      // Over a defender who stands in the way of the run, into room beyond them.
      const ux = (f.x - me.x) / d;
      const uz = (f.z - me.z) / d;
      const dirCos = ux * mem.dirX + uz * mem.dirZ;
      if (dirCos > 0.8 && PR.aheadCos > 0.3) {
        const flight = (2 * T.RAINBOW_VY) / T.GRAVITY;
        const dist = Math.max(T.RAINBOW_DIST, hyp(me.vx, me.vz) * flight * 0.95);
        const lx = me.x + mem.dirX * dist;
        const lz = me.z + mem.dirZ * dist;
        if (Math.abs(lx) < P.hl - 1 && Math.abs(lz) < P.hw - 1) {
          let room = 99;
          for (let i = 0; i < foes.length; i++) {
            const o = foes[i];
            if (o === f) continue;
            const od = hyp(o.x - lx, o.z - lz);
            if (od < room) room = od;
          }
          if (room > AI.RAINBOW_LAND_CLEAR) {
            mem.skillAct.id = 'rainbow';
            it.action = mem.skillAct;
            mem.think = 0.3;
            return true;
          }
        }
      }
    }
    return false;
  }

  /** Is this opponent the only one left between the ball and their goal? */
  function foeIsLastMan(f: MPlayer): boolean {
    for (let i = 0; i < foes.length; i++) {
      const o = foes[i];
      if (o === f || o.stun > 0.3) continue;
      if ((o.x - ball.x) * P.sign > 1) return false;
    }
    return true;
  }

  /** Pick the direction to carry the ball. */
  function chooseDribble(mem: Mem, caller: MPlayer | null, pressed: boolean): void {
    const me = mem.p;
    const sign = P.sign;
    const dxg = (P.oppX - me.x) * sign;
    // Where to: the goal, or the front of it when the angle is too tight.
    let tx = P.oppX;
    let tz = clamp(me.z, -P.ghw * 0.5, P.ghw * 0.5);
    if (dxg < AI.CUT_INSIDE_X && Math.abs(me.z) > P.ghw + AI.CUT_INSIDE_Z) {
      tx = P.oppX - sign * 3.2;
      tz = 0;
    }
    let gx = tx - me.x;
    let gz = tz - me.z;
    const gl = hyp(gx, gz) || 1;
    gx /= gl;
    gz /= gl;

    // Worth taking the nearest defender on?
    let wDanger = K.wDanger;
    if (bound !== null && bound.rules === 'panna') wDanger *= AI.PANNA_DANGER;
    let radius: number = AI.DANGER_RADIUS;
    const nf = PR.foe;
    let probing = false;
    if (mates.length === 1 && nf !== null && PR.aheadCos > 0.25 && PR.dist < AI.PROBE_SEE && mem.probe > 0 && !S.stalled) {
      // A duel, and the defender is set: probe.
      probing = true;
      mem.probe -= K.think;
      radius = AI.PROBE_RADIUS;
    } else if (nf !== null && PR.aheadCos > AI.TAKE_ON_AHEAD && PR.dist < AI.TAKE_ON_SEE) {
      const skillUp = me.skills.length > 0 && me.skillCooldown <= 0 && (me.skills.indexOf('stepover') >= 0 || me.skills.indexOf('roulette') >= 0 || me.skills.indexOf('rainbow') >= 0);
      if (skillUp || me.attrs.dribbling - nf.attrs.defending >= AI.TAKE_ON_EDGE || foeIsLastMan(nf)) wDanger *= AI.TAKE_ON_DANGER;
    }

    const look = AI.DRIBBLE_LOOK;
    let best = -1e9;
    let bx = gx;
    let bz = gz;
    let bestProg = 1;
    for (let k = 0; k <= N_DIR; k++) {
      const ux = k === N_DIR ? gx : DIR_X[k];
      const uz = k === N_DIR ? gz : DIR_Z[k];
      const prog = ux * gx + uz * gz;
      if (!pressed && caller === null && prog < K.dribMinProgress) continue;
      const px = me.x + ux * look;
      const pz = me.z + uz * look;
      let wall = 0;
      const ox = Math.abs(px) - (P.hl - 0.8);
      if (ox > 0 && !(Math.abs(pz) < P.ghw && px * sign > 0)) wall += ox;
      const oz = Math.abs(pz) - (P.hw - 0.8);
      if (oz > 0) wall += oz;
      let danger = 0;
      for (let i = 0; i < foes.length; i++) {
        const f = foes[i];
        if (f.stun > 0.3) continue;
        const fx = f.x + f.vx * 0.2 - me.x;
        const fz = f.z + f.vz * 0.2 - me.z;
        const t = clamp(fx * ux + fz * uz, 0, look);
        const dd = hyp(fx - ux * t, fz - uz * t);
        if (dd < radius) {
          const w = 1 - dd / radius;
          danger += w * w * (t > 0.01 ? 1 : 0.55);
        }
      }
      let score: number;
      if (probing && nf !== null) {
        // Stay out of reach and work across the defender, not back to our own goal.
        const nx = nf.x + nf.vx * 0.2 - me.x;
        const nz = nf.z + nf.vz * 0.2 - me.z;
        const t = clamp(nx * ux + nz * uz, 0, look);
        const keep = 1 - hyp(nx - ux * t, nz - uz * t) / radius;
        const side = Math.abs(ux * (nf.z - me.z) - uz * (nf.x - me.x)) / (PR.dist || 1);
        score = AI.W_PROBE_GOAL * prog + AI.W_PROBE_SIDE * side - AI.W_DRIBBLE_WALL * wall;
        if (keep > 0) score -= AI.W_PROBE_KEEP * keep;
        if (prog < -0.3) score += AI.W_PROBE_RETREAT * prog;
      } else {
        score = AI.W_DRIBBLE_GOAL * prog - wDanger * danger - AI.W_DRIBBLE_WALL * wall;
      }
      score += AI.W_DRIBBLE_INERTIA * (ux * mem.dirX + uz * mem.dirZ);
      score += tri() * K.dribNoise;
      if (caller !== null) {
        laneClear(px, pz, caller.x, caller.z, 10);
        score += AI.W_CALL_LANE * clamp(Q.clear, 0, 1.5);
      }
      if (score > best) {
        best = score;
        bx = ux;
        bz = uz;
        bestProg = prog;
      }
    }
    mem.dirX = bx;
    mem.dirZ = bz;

    // Sprint with it only into room.
    let room = 99;
    for (let i = 0; i < foes.length; i++) {
      const f = foes[i];
      const fx = f.x - me.x;
      const fz = f.z - me.z;
      if (fx * bx + fz * bz < -0.5) continue;
      const d = hyp(fx, fz);
      if (d < room) room = d;
    }
    mem.dribSprint = room > K.sprintClear && bestProg > 0.5 && dxg > AI.SPRINT_GOAL_DIST;
  }

  function onBall(mem: Mem): void {
    const me = mem.p;
    const it = mem.intent;
    if (mem.held <= 0) {
      // First tick of this spell on the ball.
      mem.touchDelay = K.firstTouch * (0.7 + rand() * 0.6);
      mem.think = 0;
      mem.dribSprint = false;
      mem.wasPressed = false;
      mem.dirX = Math.sin(me.facing);
      mem.dirZ = Math.cos(me.facing);
      mem.probe = K.probeTime * (0.6 + rand() * 0.8);
      mem.opener = mates.length > 1 || rand() < K.skillOpen;
    }
    mem.held += S.dt;

    if (me.activeSkill === 'powershot') {
      // Winding up: the stick picks the side of the goal.
      it.moveX = 0;
      it.moveZ = mem.aimStick;
      return;
    }

    if (mates.length === 1) {
      // A duellist who has just shot stands and looks for a moment: running on at the defender is how to get turned.
      mem.tx = me.x;
      mem.tz = me.z;
      mem.tSprint = false;
    }

    scanPressure(me);
    if (me.juggling) {
      // Push at whoever is in front: the ball goes over them. Nobody there: back to the ground with it.
      const f = PR.foe;
      const on = f !== null && PR.dist < T.AIR_RANGE + 0.8 && PR.aheadCos > 0;
      it.moveX = on && f !== null ? (f.x - me.x) / (PR.dist || 1) : mem.dirX;
      it.moveZ = on && f !== null ? (f.z - me.z) / (PR.dist || 1) : mem.dirZ;
      it.sprint = !on;
      return;
    }
    const pressed = PR.dist < AI.PRESSED_DIST;
    const pressEdge = pressed && !mem.wasPressed;
    mem.wasPressed = pressed;
    const caller = S.caller !== null && S.caller !== me ? S.caller : null;
    const callEdge = caller !== null && S.callAge <= S.dt * 1.5;

    it.moveX = mem.dirX;
    it.moveZ = mem.dirZ;
    if (mem.think <= 0 || pressEdge || callEdge || S.stalled) {
      mem.think = K.think * (0.7 + rand() * 0.6);
      const canKick = me.lock <= 0 && (mem.held >= mem.touchDelay || (caller !== null && mem.held > 0.1));
      if (canKick && decideKick(mem, caller, pressed)) return;
      if (!trySkill(mem)) chooseDribble(mem, caller, pressed);
      it.moveX = mem.dirX;
      it.moveZ = mem.dirZ;
    }
    it.sprint = mem.dribSprint && mem.sprintOk;
  }

  /** What this player does this tick, before any going easy. */
  function choose(world: MatchWorld, me: MPlayer): PlayerIntent {
    if (world !== bound) bind(world);
    const mem = memOf(me);
    const it = mem.intent;
    it.action = null;
    it.sprint = false;
    it.jockey = false;

    if (me.stun > 0) {
      if (mem.learntTime < AI.MEMORY - 1) {
        // What was that? They will not fall for the same one twice in a row.
        for (let i = 0; i < foes.length; i++) {
          const skill = foes[i].activeSkill;
          if ((skill !== 'nutmeg' && skill !== 'airbeat') || hyp(foes[i].x - me.x, foes[i].z - me.z) > 2) continue;
          mem.learnt = skill === 'nutmeg' ? 1 : -1;
          mem.learntTime = AI.MEMORY;
          mem.shutTime = 0;
        }
      }
      it.moveX = 0;
      it.moveZ = 0;
      mem.held = 0;
      mem.engage = 0;
      return it;
    }
    if (me.hasBall) {
      onBall(mem);
      return it;
    }
    mem.held = 0;

    if (me.activeSkill === 'rainbow' || me.activeSkill === 'airbeat' || me.activeSkill === 'nutmeg') {
      // Run through under the flick.
      moveTo(mem, ball.x + ball.vx * 0.3, ball.z + ball.vz * 0.3, true, 0.1);
      return it;
    }

    if (mem.lag > 0) {
      // Still reacting: carry on with what they were doing, unless the ball is at their feet.
      if (S.owner === null && ball.y < T.PICKUP_HEIGHT && hyp(ball.x - me.x, ball.z - me.z) < AI.REFLEX_RADIUS) {
        moveTo(mem, ball.x, ball.z, false, 0.1);
      } else {
        moveTo(mem, mem.tx, mem.tz, mem.tSprint, 0.8);
      }
      return it;
    }

    switch (mem.role) {
      case ROLE_CHASE:
        chase(mem);
        break;
      case ROLE_PRESS:
        press(mem);
        break;
      case ROLE_COVER:
        cover(mem);
        break;
      case ROLE_MARK:
        markMan(mem);
        break;
      case ROLE_FWD:
      case ROLE_BACK:
        support(mem);
        break;
      default:
        moveTo(mem, me.homeX, me.homeZ, false, 1);
    }
    return it;
  }

  /** An eased side never sprints with the ball and runs below its top speed. */
  function slowDown(me: MPlayer, it: PlayerIntent): PlayerIntent {
    const pace = me.hasBall ? carryPace : runPace;
    it.moveX *= pace;
    it.moveZ *= pace;
    if (me.hasBall || ease >= 0.5) it.sprint = false;
    return it;
  }

  /* ================================================================ */
  /* The AiBrain                                                      */
  /* ================================================================ */

  return {
    reset(world: MatchWorld): void {
      if (world !== bound || world.players !== players || onPitch(world) !== S.onPitch) bind(world);
      else clearMemory();
    },

    beginFrame(world: MatchWorld, dt: number): void {
      if (world !== bound || world.players !== players) bind(world);
      S.dt = dt;
      if (S.teamLunge > 0) S.teamLunge -= dt;

      for (let i = 0; i < mems.length; i++) {
        const m = mems[i];
        if (m.lag > 0) m.lag -= dt;
        if (m.alert > 0) m.alert -= dt;
        if (m.tackleCd > 0) m.tackleCd -= dt;
        m.shutTime -= dt;
        m.learntTime -= dt;
        if (m.learntTime <= 0) m.learnt = 0;
        m.think -= dt;
        m.spotTimer -= dt;
        m.noiseTimer -= dt;
        if (m.noiseTimer <= 0) {
          m.noiseX = tri();
          m.noiseZ = tri();
          m.noiseTimer = AI.NOISE_EVERY * (0.6 + rand() * 0.8);
        }
        const st = m.p.stamina;
        if (st < AI.SPRINT_STOP) m.sprintOk = false;
        else if (st > AI.SPRINT_RESUME) m.sprintOk = true;
        m.role = ROLE_IDLE;
        m.mark = null;
      }

      // Who has it.
      let owner: MPlayer | null = null;
      for (let i = 0; i < players.length; i++) {
        if (players[i].hasBall) {
          owner = players[i];
          break;
        }
      }
      const prev = S.owner;
      S.owner = owner;
      if (owner === null) {
        S.looseTime += dt;
        readLooseBall();
      } else {
        S.looseTime = 0;
        S.refX = ball.x;
        S.refZ = ball.z;
      }

      // Posture: it follows possession, and a loose ball only flips it when one side is clearly first.
      let posture = S.posture;
      if (owner !== null) posture = owner.team === team ? ATTACK : DEFEND;
      else if (ball.passTargetId !== null && ball.lastTouchTeam !== null) posture = ball.lastTouchTeam === team ? ATTACK : DEFEND;
      else if (S.ourEta + AI.POSTURE_MARGIN < S.theirEta) posture = ATTACK;
      else if (S.theirEta + AI.POSTURE_MARGIN < S.ourEta) posture = DEFEND;
      const flipped = posture !== S.posture;
      const released = prev !== null && owner === null;
      S.posture = posture;
      if (flipped) startle(false, 1);
      else if (released) startle(prev.team === team, AI.REACT_RELEASE);
      if (posture !== ATTACK || flipped) S.attackTime = 0;
      else S.attackTime += dt;
      if (released && prev.team === team) S.lastPasser = prev;

      // A call for the ball.
      let caller: MPlayer | null = null;
      if (world.callerId !== null) {
        for (let i = 0; i < mates.length; i++) if (mates[i].id === world.callerId) caller = mates[i];
      }
      if (caller !== S.caller) S.callAge = 0;
      else if (caller !== null) S.callAge += dt;
      S.caller = caller;

      // Has the game stopped moving?
      if (hyp(ball.x - S.stallX, ball.z - S.stallZ) > AI.STALL_RADIUS) {
        S.stallX = ball.x;
        S.stallZ = ball.z;
        S.stallT = 0;
      } else {
        S.stallT += dt;
      }
      S.stalled = S.stallT > AI.STALL_TIME;

      if (posture === ATTACK) assignAttack();
      else assignDefence();
    },

    decide(world: MatchWorld, me: MPlayer): PlayerIntent {
      const it = choose(world, me);
      return ease > 0 ? slowDown(me, it) : it;
    },
  };
}
