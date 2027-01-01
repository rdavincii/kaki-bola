/**
 * Art department: characters, ball, goal, markers, pickups and the showcase scene.
 *
 * Everything is built in code from vertex-coloured low-poly geometry: no asset files.
 * Characters, the ball and pickups are cel shaded (cel.ts): anime figures in front of the
 * physically based surroundings. A character is one skinned mesh plus a blob shadow and a
 * ground ring (three draw calls), and on high quality an outline (a fourth).
 */
import type { ArtApi, GameContext, ShowcaseScene } from '../core/contracts';
import { createCharacterRig } from './character';
import { createBallRig, createGoalGroup, createMarkerRig, createPickupRig } from './props';
import { buildShowcaseScene } from './showcase';

export function createArt(ctx: GameContext): ArtApi {
  // Only the engine is read, and only for its quality setting (outlines, blob shadow
  // strength). The rigs read it every frame, so a change in the menu shows at once.
  const engine = ctx.engine;
  return {
    createCharacter: (look) => createCharacterRig(look, engine),
    createBall: () => createBallRig(engine),
    createMarker: (kind) => createMarkerRig(kind),
    createGoal: (width, height, depth, color) => createGoalGroup(width, height, depth, color),
    createPickup: (kind) => createPickupRig(kind, engine),
  };
}

export function createShowcaseScene(ctx: GameContext): ShowcaseScene {
  return buildShowcaseScene(ctx);
}
