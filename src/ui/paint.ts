/**
 * UI department: concrete and paint, made in code once when the game starts.
 *
 * The interface is the wall behind the court. This draws the few pictures that CSS cannot: a tile
 * of concrete, and the shapes that paint leaves behind (worn stencil, a roller stroke that runs dry,
 * a cloud of spray). They are handed to the stylesheets as custom properties on the root:
 *
 *   --tx-wall    a tile of concrete, for backgrounds
 *   --tx-worn    a mask tile: solid, with specks missing
 *   --tx-roller  a mask for one wide stroke of a paint roller, stretched over its box
 *   --tx-cloud   a mask for a cloud of spray, stretched over its box
 *
 * Until they are ready, and where there is no canvas, everything shows in flat colour.
 */

type Noise = (x: number, y: number) => number;

/** A small random generator with a fixed start: the same wall on every phone. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Smooth noise from 0 to 1 that repeats after `w` by `h`, with cells of about `cx` by `cy`. */
function noise(rand: () => number, w: number, h: number, cx: number, cy: number): Noise {
  const nx = Math.max(1, Math.round(w / cx));
  const ny = Math.max(1, Math.round(h / cy));
  const grid = new Float32Array(nx * ny);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  return (x, y) => {
    const gx = (x / w) * nx;
    const gy = (y / h) * ny;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    let fx = gx - x0;
    let fy = gy - y0;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const ax = x0 % nx;
    const bx = (x0 + 1) % nx;
    const ay = (y0 % ny) * nx;
    const by = ((y0 + 1) % ny) * nx;
    const top = grid[ay + ax] + (grid[ay + bx] - grid[ay + ax]) * fx;
    const low = grid[by + ax] + (grid[by + bx] - grid[by + ax]) * fx;
    return top + (low - top) * fy;
  };
}

const step = (lo: number, hi: number, v: number): number => {
  const k = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return k * k * (3 - 2 * k);
};

interface Picture {
  name: string;
  w: number;
  h: number;
  /** Writes red, green, blue and alpha, 0 to 255, at index i. */
  draw(px: Uint8ClampedArray, i: number, x: number, y: number): void;
}

function mask(px: Uint8ClampedArray, i: number, alpha: number): void {
  px[i + 3] = alpha * 255;
}

function wall(): Picture {
  const size = 320;
  const rand = random(11);
  const broad = noise(rand, size, size, 110, 90);
  const mottle = noise(rand, size, size, 26, 22);
  const fine = noise(rand, size, size, 4, 4);
  const pits = noise(rand, size, size, 7, 7);
  return {
    name: 'wall',
    w: size,
    h: size,
    draw(px, i, x, y) {
      let v = 0.93 + (broad(x, y) - 0.5) * 0.13 + (mottle(x, y) - 0.5) * 0.09 + (fine(x, y) - 0.5) * 0.08 + (rand() - 0.5) * 0.05;
      v -= step(0.9, 0.97, pits(x, y)) * 0.2;
      px[i] = 190 * v;
      px[i + 1] = 185 * v;
      px[i + 2] = 175 * v;
      px[i + 3] = 255;
    },
  };
}

function worn(): Picture {
  const size = 256;
  const rand = random(23);
  const patch = noise(rand, size, size, 48, 40);
  const speck = noise(rand, size, size, 3.2, 3.2);
  const big = noise(rand, size, size, 9, 7);
  return {
    name: 'worn',
    w: size,
    h: size,
    draw(px, i, x, y) {
      const wear = step(0.35, 0.95, patch(x, y)) * 0.2;
      const hole = Math.max(step(0.9 - wear, 0.96 - wear * 0.6, speck(x, y)), step(0.88, 0.94, big(x, y)) * 0.8);
      mask(px, i, 1 - hole * 0.85);
    },
  };
}

function roller(): Picture {
  const w = 768;
  const h = 144;
  const rand = random(37);
  const edge = noise(rand, w, 8, 22, 8);
  const edge2 = noise(rand, w, 8, 60, 8);
  const ends = noise(rand, 8, h, 8, 5);
  const ends2 = noise(rand, 8, h, 8, 16);
  const streak = noise(rand, w, h, 150, 3);
  const grain = noise(rand, w, h, 5, 2.4);
  return {
    name: 'roller',
    w,
    h,
    draw(px, i, x, y) {
      const top = 2 + edge(x, 0) * 5 + edge2(x, 2) * 4;
      const low = h - 2 - edge(x, 5) * 5 - edge2(x, 6) * 4;
      const left = 4 + ends(0, y) * 16 + ends2(0, y) * 10;
      const right = w - 4 - ends(4, y) * 46 - ends2(4, y) * 40;
      let a = step(top - 1, top + 1, y) * step(low + 1, low - 1, y) * step(left - 2, left + 2, x) * step(right + 3, right - 3, x);
      // The roller runs dry towards the right.
      const dry = step(0.62, 1, x / w) * 0.55 + 0.04;
      a *= 1 - step(1 - dry, 1.06 - dry, streak(x, y) * 0.62 + grain(x, y) * 0.38) * 0.92;
      mask(px, i, a);
    },
  };
}

function cloud(): Picture {
  const w = 384;
  const h = 192;
  const rand = random(53);
  const lump = noise(rand, w, h, 70, 50);
  return {
    name: 'cloud',
    w,
    h,
    draw(px, i, x, y) {
      const dx = (x - w / 2) / (w / 2);
      const dy = (y - h / 2) / (h / 2);
      const d = 1 - Math.sqrt(dx * dx * 0.95 + dy * dy) + (lump(x, y) - 0.5) * 0.34;
      const core = step(0.12, 0.42, d);
      const dust = d > 0 && rand() < step(-0.02, 0.4, d) * 0.5 ? 0.85 : 0;
      mask(px, i, Math.max(core * 0.94, dust));
    },
  };
}

function render(root: HTMLElement, p: Picture): void {
  const canvas = document.createElement('canvas');
  canvas.width = p.w;
  canvas.height = p.h;
  const g = canvas.getContext('2d');
  if (!g) return;
  const image = g.createImageData(p.w, p.h);
  for (let y = 0, i = 0; y < p.h; y++) for (let x = 0; x < p.w; x++, i += 4) p.draw(image.data, i, x, y);
  g.putImageData(image, 0, 0);
  canvas.toBlob((blob) => {
    if (blob) root.style.setProperty(`--tx-${p.name}`, `url("${URL.createObjectURL(blob)}")`);
  });
}

/** Draw the pictures, one after the other so the first frames of the game are not held up. */
export function paintTextures(root: HTMLElement): void {
  const jobs = [wall, worn, roller, cloud];
  const next = (): void => {
    const job = jobs.shift();
    if (!job) return;
    try {
      render(root, job());
    } catch {
      return; // No canvas here: flat colour it is.
    }
    window.setTimeout(next, 0);
  };
  next();
}
