/**
 * KAKI BOLA — style points of one match. Owned by the Match Systems engineer (Gameplay).
 * What counts and for how much: src/data/style.ts. This only keeps the sum, and makes the
 * same trick over and over worth less each time.
 */
import { STYLE, STYLE_REPEAT_TIME } from '../data/style';
import type { StyleId } from '../data/style';

export interface StyleCounter {
  readonly total: number;
  /** Count one at `clock` seconds. Returns the points it was worth. */
  add(id: StyleId, clock: number): number;
}

export function createStyleCounter(): StyleCounter {
  const last = new Map<StyleId, { at: number; share: number }>();
  let total = 0;
  return {
    get total() {
      return total;
    },
    add(id, clock) {
      const before = last.get(id);
      const share = before && clock - before.at < STYLE_REPEAT_TIME ? before.share / 2 : 1;
      last.set(id, { at: clock, share });
      const points = Math.round((STYLE[id].points * share) / 5) * 5;
      total += points;
      return points;
    },
  };
}
