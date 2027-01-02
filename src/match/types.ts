/**
 * KAKI BOLA — match simulation contract between the Match Systems engineer
 * (sim, view, controls) and the AI engineer (ai.ts).
 * Owned by the Technical Director. READ-ONLY for both.
 *
 * The simulation is intent-driven: every tick each player gets one PlayerIntent,
 * from the user's input (human = true) or from an AiBrain. The sim applies it.
 *
 * Pitch coordinates (local to the match scene, not the town):
 * - Origin at the centre spot. The length runs along X, the width along Z.
 * - Goals sit on the lines x = -halfLength and x = +halfLength, centred on z = 0.
 * - Team 0 is the user's team (home). Team t attacks toward x = attackSign[t] * halfLength.
 * - The match camera looks from +Z toward -Z, so on screen +X is right and -Z is up.
 * - facing = Math.atan2(dirX, dirZ), the same yaw convention as the rest of the game.
 * - The pitch is walled: the ball rebounds off every wall. There are no throw-ins.
 */
import type { Attributes, MatchRules, MoveId, Position, SkillId } from '../core/contracts';

export interface PitchDims {
  halfLength: number;
  halfWidth: number;
  goalHalfWidth: number;
  goalHeight: number;
  wallHeight: number;
}

export interface MPlayer {
  readonly id: string;
  readonly name: string;
  readonly team: 0 | 1;
  /** Index inside the team, 0-based. */
  readonly slot: number;
  readonly role: Position;
  readonly attrs: Attributes;
  readonly skills: SkillId[];
  /** The user's own character. */
  readonly isUser: boolean;
  /** Driven by the user's input this tick. The AI is not asked about this player. */
  human: boolean;

  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;

  /** 0..1. Sprinting drains it; at 0 the player cannot sprint. */
  stamina: number;
  hasBall: boolean;
  /** Seconds left unable to act (beaten by a tackle or a skill). */
  stun: number;
  /** Seconds left locked in a kick, tackle or skill animation. */
  lock: number;
  /** Seconds until the skill button works again. */
  skillCooldown: number;
  /** Skill in progress, if any. A player with an active dribble skill cannot be tackled. */
  activeSkill: MoveId | null;
  /** Street stance: low and side-on to the nearest opponent, one sole on the ball, rolling it slowly. */
  stance: boolean;
  /** What the stance still protects the ball, 1 fresh to 0 worn out. It recovers slowly outside the stance. */
  shield: number;
  /**
   * Keeping the ball up. Slower than a run. A tackle misses more often while the ball is high and
   * wins more often while it is low. Pushing the stick at a defender sends it over their head.
   */
  juggling: boolean;
  /** Defending with the legs shut: nobody puts the ball through them, but the feet are slow to turn. */
  jockey: boolean;
  /** Last Man Standing: scored and left. Stands far off the pitch, is never asked and never counts. */
  out: boolean;

  /** Top speeds in m/s, derived from pace. */
  readonly maxSpeed: number;
  readonly sprintSpeed: number;

  /** Formation anchor for this player right now, in pitch coordinates. The AI may use or ignore it. */
  homeX: number;
  homeZ: number;
}

export interface MBall {
  x: number;
  /** Height of the ball centre above the ground. */
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Player dribbling the ball, or null when it is loose or in flight. */
  ownerId: string | null;
  lastTouchId: string | null;
  lastTouchTeam: 0 | 1 | null;
  /** Set while a pass is travelling: the intended receiver. */
  passTargetId: string | null;
}

export type MatchPhase = 'intro' | 'kickoff' | 'play' | 'goal' | 'ended';

export interface MatchWorld {
  readonly pitch: PitchDims;
  readonly teamSize: number;
  readonly targetGoals: number;
  readonly rules: MatchRules;
  /** Panna Rules: points each side has in the bank, paid out by its next goal. */
  readonly bank: [number, number];
  readonly players: MPlayer[];
  readonly ball: MBall;
  /** [home, away]. */
  readonly score: [number, number];
  /** attackSign[team] is +1 or -1. */
  readonly attackSign: [number, number];
  timeLeft: number;
  goldenGoal: boolean;
  phase: MatchPhase;
  /**
   * In 'player' control mode the user can call for the ball. While set, this is the id of
   * the user's character; a teammate on the ball should pass to it when the lane is open.
   */
  callerId: string | null;
}

export type PlayerAction =
  /**
   * Pass to a teammate, or along the facing direction when targetId is null. Style: 'ground'
   * (default) to the feet, 'through' into the space ahead of them, 'lob' over the defence.
   * 'wall' is a one-two with the wall the stick points at; where that is not on, a 'ground' pass.
   */
  | { type: 'pass'; targetId: string | null; style?: 'ground' | 'through' | 'lob' | 'wall' }
  /**
   * power 0..1. aimZ is the target z on the goal line (within +/- goalHalfWidth to be on target).
   * chip: float it over whoever is in the way; power is ignored.
   * fake: only pretend, and leave the way the stick points; whoever watches buys it.
   * While juggling it is a volley, with the back to goal an overhead kick.
   */
  | { type: 'shoot'; power: number; aimZ: number; chip?: boolean; fake?: boolean }
  /** Flick the ball up and keep it there. */
  | { type: 'flick' }
  /** Lunge for the ball in the facing direction. Missing leaves the tackler briefly stunned. */
  | { type: 'tackle' }
  /**
   * Use a skill move. Ignored when it is on cooldown or the player lacks it. Everyone has the
   * basic moves. side: -1 to the player's left, +1 to their right, 0 or missing straight on.
   */
  | { type: 'skill'; id: MoveId; side?: -1 | 0 | 1 };

export interface PlayerIntent {
  /** Desired movement direction in pitch space. Length 0..1 scales the speed. */
  moveX: number;
  moveZ: number;
  sprint: boolean;
  /** Hold the street stance (with the ball). The movement then rolls the ball. Missing = no. */
  stance?: boolean;
  /** Hold the legs shut in front of a carrier (without the ball). Missing = no. */
  jockey?: boolean;
  /** Edge-triggered request for this tick, or null. The sim ignores impossible actions. */
  action: PlayerAction | null;
}

/**
 * One brain per team. The sim calls beginFrame once per tick, then decide once for
 * every player of that team that is not human. Only called during the 'play' phase.
 * A brain must never mutate the world or the players.
 */
export interface AiBrain {
  /** Called at every kickoff. */
  reset(world: MatchWorld): void;
  beginFrame(world: MatchWorld, dt: number): void;
  decide(world: MatchWorld, me: MPlayer): PlayerIntent;
}

export interface AiOptions {
  team: 0 | 1;
  /** 0 (beginner) to 1 (best). */
  difficulty: number;
  /**
   * 0 (default, plays to win) to 1 (goes easy on a newcomer). Difficulty is how well the side
   * reads the game; ease is how hard it punishes a mistake: it carries the ball slowly, takes
   * its time, only shoots from close, lunges less and does not race back.
   */
  ease?: number;
}
