/**
 * Gameplay: minigames. The two side activities in the park.
 *   'juggle'  - Timang: keep the ball up. Score = consecutive touches.
 *   'targets' - Sasar: hit the targets on the practice wall. Score = points from 12 balls.
 *
 * Each game keeps its rules in a pure module (rules/juggle.ts, rules/targets.ts)
 * that scripts/minigames/calibrate.ts plays headless to check the difficulty.
 */
export { createJuggleScene } from './juggleScene';
export { createTargetsScene } from './targetsScene';
