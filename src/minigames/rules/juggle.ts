/**
 * Rules of the juggling minigame ("Timang"). Pure: no three.js, no DOM.
 * The scene draws this state; scripts/minigames/calibrate.ts plays it headless.
 *
 * The game is played in a vertical plane. x is left/right (metres), y is height.
 * The ball rises and falls under gravity. A kick only connects while the ball is
 * falling inside the reach zone. How close the ball is to the sweet height and
 * to the player's feet decides how clean the touch is:
 *   perfect  - straight back up, drifting gently toward the player
 *   good     - a little sideways drift
 *   scrappy  - a low, fast, wide ball that must be chased
 * A swing at thin air costs a short lock-out and leaves the player off balance,
 * so mashing the button is worse than waiting.
 */
import { type Rng, attributeBonus, clamp, lerp } from './common';

export type JugglePhase = 'ready' | 'play' | 'dropped';
export type TouchTier = 'perfect' | 'good' | 'scrappy';
export type JuggleEventType = 'serve' | 'touch' | 'whiff' | 'drop' | 'bounce';

export interface JuggleEvent {
  type: JuggleEventType;
  /** Touch only. */
  tier: TouchTier;
  /** Touch only: 0 (dead centre) to 1 (barely reached it). */
  err: number;
  /** Touch only: the ball was above the sweet height (kicked early) rather than below it. */
  early: boolean;
  /** Touch: the miss was mostly about position, not timing. Whiff: the ball was out of reach sideways. */
  offside: boolean;
  /** Ball position when it happened. */
  x: number;
  y: number;
  /** Touch count after the event. */
  count: number;
  perfectStreak: number;
}

export interface JuggleConfig {
  /** Ball centre height when the ball rests on the ground. */
  groundY: number;
  /** Best height to meet the ball (instep, foot lifted). */
  sweetY: number;
  /** Highest point the player can reach (thigh). */
  reachTop: number;
  /** Furthest sideways the player can reach. */
  reachX: number;
  /** How much a sideways miss counts compared with a timing miss. */
  posWeight: number;
  /** Ball height while it waits at the player's feet before the serve. */
  holdY: number;
  moveSpeed: number;
  moveAccel: number;
  /** The player cannot step further than this from the centre. */
  bound: number;

  gravity: number;
  /** Extra gravity, as a fraction, once the ramp is complete. The tempo rises with it. */
  gravityRamp: number;
  /** Touches until the tempo ramp is complete. Drift keeps growing after it. */
  rampTouches: number;

  /** Height a clean touch sends the ball to. */
  apex: number;
  /** Height lost by the worst touch. */
  apexLoss: number;
  apexJitter: number;
  /** A touch always lifts the ball at least this far. */
  minRise: number;

  /** Error radius of a perfect touch at the first touch and once the ramp is complete. */
  perfectStart: number;
  perfectEnd: number;
  /** Error above which a touch is scrappy. */
  goodLimit: number;

  /** Perfect touch: how strongly the ball is pulled back toward the player. */
  recentre: number;
  /** Other touches: sideways speed per metre the ball was off the foot. */
  offsetPush: number;
  /** Sideways speed of the worst touch at the first touch and at the end of the ramp. */
  driftStart: number;
  driftEnd: number;
  driftPow: number;
  /** Random sideways speed every touch gets at the first touch and at the end of the ramp. */
  wobbleStart: number;
  wobbleEnd: number;
  /** Beyond this distance from the centre, drift prefers to come back. */
  edgeBias: number;

  /** Presses are ignored for this long after a touch. */
  kickLock: number;
  /** Presses are ignored for this long after a swing at thin air. */
  whiffLock: number;
  /** Error added to the next touch by each swing at thin air. */
  offBalanceStep: number;
  /** The ball can be met while it is still rising this slowly. */
  kickableRise: number;
}

export const JUGGLE_CONFIG: JuggleConfig = {
  groundY: 0.18,
  sweetY: 0.7,
  reachTop: 1.4,
  reachX: 0.55,
  posWeight: 0.85,
  holdY: 0.18,
  moveSpeed: 2.7,
  moveAccel: 14,
  bound: 4,

  gravity: 5.2,
  gravityRamp: 0.9,
  rampTouches: 20,

  apex: 1.9,
  apexLoss: 0.6,
  apexJitter: 0.3,
  minRise: 0.5,

  perfectStart: 0.24,
  perfectEnd: 0.12,
  goodLimit: 0.62,

  recentre: 0.7,
  offsetPush: 1.0,
  driftStart: 1.5,
  driftEnd: 3.2,
  driftPow: 1.6,
  wobbleStart: 0.06,
  wobbleEnd: 0.9,
  edgeBias: 2.2,

  kickLock: 0.22,
  whiffLock: 0.5,
  offBalanceStep: 0.4,
  kickableRise: 0.6,
};

export interface JuggleOptions {
  /** The player's effective dribbling attribute (1..99). */
  dribbling: number;
  rng: Rng;
  config?: Partial<JuggleConfig>;
}

const MAX_EVENTS = 6;

function blankEvent(): JuggleEvent {
  return {
    type: 'serve',
    tier: 'good',
    err: 0,
    early: false,
    offside: false,
    x: 0,
    y: 0,
    count: 0,
    perfectStreak: 0,
  };
}

export class JuggleGame {
  readonly cfg: JuggleConfig;
  /** 0 for a new player, 1 at the dribbling cap. */
  readonly skill: number;
  /** Touches until the tempo ramp is complete for this player. Better dribblers get a slower ramp. */
  readonly rampTouches: number;
  private readonly rng: Rng;

  phase: JugglePhase = 'ready';
  playerX = 0;
  playerV = 0;
  ballX = 0;
  ballY = 0;
  ballVX = 0;
  ballVY = 0;

  /** The score: consecutive touches. */
  count = 0;
  perfectStreak = 0;
  bestPerfectStreak = 0;
  perfects = 0;
  /** Seconds until the next press is accepted. */
  lockout = 0;
  /** Error carried into the next touch by swings at thin air. */
  offBalance = 0;
  /** Seconds since the ball was last touched. */
  airTime = 0;
  /** Bounces since the drop. */
  bounces = 0;

  /** Filled by update(). Only the first `eventCount` entries are valid this frame. */
  readonly events: JuggleEvent[] = [];
  eventCount = 0;

  constructor(opts: JuggleOptions) {
    this.cfg = { ...JUGGLE_CONFIG, ...(opts.config ?? {}) };
    this.skill = attributeBonus(opts.dribbling);
    this.rampTouches = this.cfg.rampTouches * (1 + 0.5 * this.skill);
    this.rng = opts.rng;
    for (let i = 0; i < MAX_EVENTS; i++) this.events.push(blankEvent());
    this.reset();
  }

  reset(): void {
    this.phase = 'ready';
    this.playerX = 0;
    this.playerV = 0;
    this.ballX = 0;
    this.ballY = this.cfg.holdY;
    this.ballVX = 0;
    this.ballVY = 0;
    this.count = 0;
    this.perfectStreak = 0;
    this.bestPerfectStreak = 0;
    this.perfects = 0;
    this.lockout = 0;
    this.offBalance = 0;
    this.airTime = 0;
    this.bounces = 0;
    this.eventCount = 0;
  }

  /** 0 at the first touch, 1 once the tempo ramp is complete. */
  get ramp(): number {
    const n = this.count < this.rampTouches ? this.count : this.rampTouches;
    return n / this.rampTouches;
  }

  get gravity(): number {
    return this.cfg.gravity * (1 + this.cfg.gravityRamp * this.ramp);
  }

  /** Error radius of a perfect touch right now. Dribbling widens it a little. */
  get perfectRadius(): number {
    return lerp(this.cfg.perfectStart, this.cfg.perfectEnd, this.ramp) * (1 + 0.25 * this.skill);
  }

  /** True when a press right now would connect. */
  kickable(): boolean {
    const c = this.cfg;
    if (this.phase !== 'play') return false;
    if (this.ballY > c.reachTop || this.ballVY > c.kickableRise) return false;
    const dx = this.ballX - this.playerX;
    return dx <= c.reachX && dx >= -c.reachX;
  }

  /** Seconds until the falling ball reaches height `y`. Negative when it is already past it. */
  timeToHeight(y: number): number {
    const g = this.gravity;
    const disc = this.ballVY * this.ballVY + 2 * g * (this.ballY - y);
    if (disc < 0) return -1;
    return (this.ballVY + Math.sqrt(disc)) / g;
  }

  /** Seconds until the falling ball is at the sweet height. Negative when it is already past it. */
  timeToSweet(): number {
    return this.timeToHeight(this.cfg.sweetY);
  }

  /** Where the ball will be, sideways, when it comes down to the sweet height. */
  landingX(): number {
    const t = this.timeToSweet();
    return this.ballX + this.ballVX * (t > 0 ? t : 0);
  }

  /**
   * Advance the game.
   * @param moveX stick, -1 (left) to 1 (right)
   * @param kickPressed the kick button went down this frame
   */
  update(dt: number, moveX: number, kickPressed: boolean): void {
    this.eventCount = 0;
    const c = this.cfg;
    if (this.lockout > 0) this.lockout -= dt;

    const want = this.phase === 'dropped' ? 0 : clamp(moveX, -1, 1) * c.moveSpeed;
    this.playerV += (want - this.playerV) * (1 - Math.exp(-c.moveAccel * dt));
    this.playerX += this.playerV * dt;
    if (this.playerX > c.bound) {
      this.playerX = c.bound;
      if (this.playerV > 0) this.playerV = 0;
    } else if (this.playerX < -c.bound) {
      this.playerX = -c.bound;
      if (this.playerV < 0) this.playerV = 0;
    }

    if (this.phase === 'ready') {
      this.ballX = this.playerX;
      this.ballY = c.holdY;
      if (kickPressed) this.serve();
      return;
    }

    if (this.phase === 'play') {
      this.airTime += dt;
      if (kickPressed && this.lockout <= 0) {
        if (this.kickable()) this.touch();
        else this.whiff();
      }
      this.ballVY -= this.gravity * dt;
      this.ballX += this.ballVX * dt;
      this.ballY += this.ballVY * dt;
      if (this.ballY <= c.groundY && this.ballVY < 0) {
        this.phase = 'dropped';
        this.perfectStreak = 0;
        this.emit('drop');
        this.bounce();
      }
      return;
    }

    // Dropped: let the ball bounce away and settle.
    this.ballVY -= c.gravity * dt;
    this.ballX += this.ballVX * dt;
    this.ballY += this.ballVY * dt;
    if (this.ballY <= c.groundY) this.bounce();
  }

  private bounce(): void {
    const c = this.cfg;
    this.ballY = c.groundY;
    if (this.ballVY < -1) {
      this.ballVY = -this.ballVY * 0.5;
      this.ballVX *= 0.75;
      this.bounces++;
      if (this.bounces > 1) this.emit('bounce');
    } else {
      this.ballVY = 0;
      this.ballVX *= 0.94;
    }
  }

  private emit(type: JuggleEventType): JuggleEvent {
    const i = this.eventCount < MAX_EVENTS ? this.eventCount++ : MAX_EVENTS - 1;
    const e = this.events[i];
    e.type = type;
    e.x = this.ballX;
    e.y = this.ballY;
    e.count = this.count;
    e.perfectStreak = this.perfectStreak;
    return e;
  }

  private serve(): void {
    const c = this.cfg;
    this.phase = 'play';
    this.ballVX = 0;
    this.ballVY = Math.sqrt(2 * this.gravity * (c.apex - this.ballY));
    this.lockout = c.kickLock;
    this.airTime = 0;
    this.emit('serve');
  }

  private whiff(): void {
    const c = this.cfg;
    this.lockout = c.whiffLock;
    this.offBalance += c.offBalanceStep;
    const e = this.emit('whiff');
    // Right moment, wrong place: the ball was low enough but too far to the side.
    e.offside = this.ballY <= c.reachTop && this.ballVY <= c.kickableRise && Math.abs(this.ballX - this.playerX) > c.reachX;
  }

  private touch(): void {
    const c = this.cfg;
    const rng = this.rng;
    const dx = this.ballX - this.playerX;
    const y = this.ballY;

    const early = y >= c.sweetY;
    const et = early ? (y - c.sweetY) / (c.reachTop - c.sweetY) : (c.sweetY - y) / (c.sweetY - c.groundY);
    const ex = (Math.abs(dx) / c.reachX) * c.posWeight;
    // Dribbling forgives a little of the miss.
    let err = Math.sqrt(et * et + ex * ex) * (1 - 0.15 * this.skill) + this.offBalance;
    if (err > 1) err = 1;

    const perfectR = this.perfectRadius;
    const tier: TouchTier = err <= perfectR ? 'perfect' : err <= c.goodLimit ? 'good' : 'scrappy';

    // Growing difficulty. Gravity and the perfect window stop at the end of the ramp;
    // drift and wobble keep creeping up so no run lasts for ever.
    const open = this.count / this.rampTouches;
    const steady = 1 - 0.35 * this.skill;
    const wobble = (rng() * 2 - 1) * lerp(c.wobbleStart, c.wobbleEnd, open) * steady;

    this.count++;
    const g = this.gravity;

    let apex: number;
    if (tier === 'perfect') {
      apex = c.apex;
      this.ballVX = -dx * c.recentre + wobble * 0.5;
      this.perfectStreak++;
      this.perfects++;
      if (this.perfectStreak > this.bestPerfectStreak) this.bestPerfectStreak = this.perfectStreak;
    } else {
      const e = (err - perfectR) / (1 - perfectR);
      apex = c.apex - c.apexLoss * e * e + (rng() * 2 - 1) * c.apexJitter * e;
      let dir = rng() < 0.5 ? -1 : 1;
      if (this.playerX > c.edgeBias && rng() < 0.8) dir = -1;
      else if (this.playerX < -c.edgeBias && rng() < 0.8) dir = 1;
      const drift = lerp(c.driftStart, c.driftEnd, open) * Math.pow(e, c.driftPow) * steady;
      this.ballVX = dx * c.offsetPush + dir * drift + wobble;
      this.perfectStreak = 0;
    }
    if (apex < y + c.minRise) apex = y + c.minRise;
    this.ballVY = Math.sqrt(2 * g * (apex - y));

    this.lockout = c.kickLock;
    this.offBalance = 0;
    this.airTime = 0;

    const ev = this.emit('touch');
    ev.tier = tier;
    ev.err = err;
    ev.early = early;
    ev.offside = ex > et;
  }
}
