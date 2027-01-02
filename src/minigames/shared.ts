/** Helpers both minigame scenes use to talk to the rest of the game. */
import * as THREE from 'three';
import type { AttributeKey, CharacterLook, ClipOptions, GameContext, MinigameHud, MinigameKind, MinigameParams } from '../core/contracts';
import { profileToLook } from '../core/contracts';
import { PALETTE, mat } from '../core/gfx';
import { BASE_ATTRIBUTE } from './rules/common';

/** Used only when a minigame is opened before a character exists (debug entry). */
const FALLBACK_LOOK: CharacterLook = {
  skinTone: 0xc68642,
  hairStyle: 'short',
  hairColor: 0x1b1a2e,
  kitColor: PALETTE.sambal,
  shortsColor: 0x26263a,
  outfit: 'kit',
  accessory: 'none',
  build: 'normal',
  scale: 1,
};

export function playerLook(ctx: GameContext): CharacterLook {
  return ctx.state.profile ? profileToLook(ctx.state.profile) : FALLBACK_LOOK;
}

/** The player's effective attribute, or the raw one if progression is not ready. */
export function attributeOf(ctx: GameContext, key: AttributeKey): number {
  try {
    const value = ctx.progression.effectiveAttributes()[key];
    if (Number.isFinite(value)) return value;
  } catch {
    // Fall through to the saved attributes.
  }
  const raw = ctx.state.attributes?.[key];
  return Number.isFinite(raw) ? raw : BASE_ATTRIBUTE;
}

/** Fire-and-forget banner. */
export function banner(ctx: GameContext, title: string, sub?: string, seconds = 1.1): void {
  const shown: Promise<void> | undefined = ctx.ui.banner(title, sub, seconds);
  if (shown && typeof shown.catch === 'function') shown.catch(() => undefined);
}

/** Hand the result to main. */
export function reportResult(
  ctx: GameContext,
  kind: MinigameKind,
  params: MinigameParams,
  score: number,
  quit: boolean,
): void {
  const goal = params.goal ?? null;
  ctx
    .finishMinigame({
      kind,
      score,
      goal,
      challengeId: params.challengeId ?? null,
      passed: quit ? false : goal === null ? true : score >= goal,
      quit,
      best: false,
    })
    .catch((err: unknown) => console.error(`[minigames] could not finish ${kind}`, err));
}

/**
 * Keeps the minigame HUD current without churning the DOM: values are pushed
 * only when one of them changed, and always from the same object.
 */
export class HudSync {
  private readonly hud: MinigameHud;
  private dirty = true;

  constructor(
    private readonly ctx: GameContext,
    title: string,
    goal: number | null,
  ) {
    this.hud = { title, score: 0, goal, timeLeft: null, ballsLeft: null, combo: null, charge: 0, hint: null };
  }

  set<K extends keyof MinigameHud>(key: K, value: MinigameHud[K]): void {
    if (this.hud[key] === value) return;
    this.hud[key] = value;
    this.dirty = true;
  }

  /** Send everything again on the next flush. */
  touch(): void {
    this.dirty = true;
  }

  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.ctx.ui.setMinigameHud(this.hud);
  }
}

/** A soft dark disc for under the ball. Scale it to the radius you want. */
export function makeBlobShadow(): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(1, 18),
    mat(PALETTE.ink, { unlit: true, transparent: true, opacity: 0.3 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  return mesh;
}

/** Overshooting ease for things that pop in. u is 0..1. */
export function easeOutBack(u: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const v = u - 1;
  return 1 + c3 * v * v * v + c1 * v * v;
}

/** The ball leaves on the tick of the kick, so the boot must be there at once. */
export const KICK_NOW: ClipOptions = { contactIn: 0.04 };
