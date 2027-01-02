/**
 * Reads a thumb pattern on a small stick: which of eight directions it went through, in
 * order, and how far it turned. It is fed by every pointer event, not once a frame, so a
 * quick flick is never missed. What a pattern means is decided in src/data/moves.ts.
 */

/** 0 up, then clockwise in steps of 45 degrees: 1 up-right, 2 right ... 7 up-left. */
export type Dir8 = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Push, as a fraction of the stick's travel, that counts as a direction. */
const PUSH = 0.55;
/** Back inside this, the thumb has passed through the centre. */
const CENTRE = 0.32;
/** A longer jump between two samples is a flick across the centre, not a turn along the rim. */
const MAX_TURN = (Math.PI * 3) / 4;
/** Extra angle needed to leave the current direction, so a thumb on a border does not flicker. */
const STICKY = Math.PI / 16;
const SECTOR = Math.PI / 4;
const TAU = Math.PI * 2;
const MAX_DIRS = 24;

export interface PatternView {
  /** Directions in order, `count` of them. */
  readonly dirs: readonly Dir8[];
  readonly count: number;
  /** Net turn along the rim in radians, clockwise positive. */
  readonly sweep: number;
  /** Furthest push from the centre so far, 1 = full travel. Small = the thumb rests on the stick. */
  readonly push: number;
}

export interface PatternReader extends PatternView {
  begin(): void;
  /** x right, y up, length 1 = full travel. */
  add(x: number, y: number): void;
}

function wrap(a: number): number {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export function createPatternReader(): PatternReader {
  const dirs: Dir8[] = new Array<Dir8>(MAX_DIRS).fill(0);
  let count = 0;
  let sweep = 0;
  let push = 0;
  let last = -1;
  let angle = Number.NaN;

  return {
    dirs,
    get count() {
      return count;
    },
    get sweep() {
      return sweep;
    },
    get push() {
      return push;
    },
    begin() {
      count = 0;
      sweep = 0;
      push = 0;
      last = -1;
      angle = Number.NaN;
    },
    add(x, y) {
      const len = Math.sqrt(x * x + y * y);
      if (len > push) push = len;
      if (!(len >= CENTRE)) {
        last = -1;
        angle = Number.NaN;
        return;
      }
      if (len < PUSH) return;
      const a = Math.atan2(x, y);
      if (angle === angle) {
        const turn = wrap(a - angle);
        if (Math.abs(turn) <= MAX_TURN) sweep += turn;
      }
      angle = a;
      if (last >= 0 && Math.abs(wrap(a - last * SECTOR)) < SECTOR / 2 + STICKY) return;
      const dir = ((Math.round(a / SECTOR) + 8) % 8) as Dir8;
      if (dir === last) return;
      last = dir;
      if (count < MAX_DIRS) dirs[count++] = dir;
      else dirs[MAX_DIRS - 1] = dir;
    },
  };
}
