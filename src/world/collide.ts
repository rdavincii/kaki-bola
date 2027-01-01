/**
 * Static collision for the town: axis-aligned boxes and circles on the ground plane,
 * stored in a coarse grid. Used by the player, the loose football and the camera.
 * Pure maths, no three.js, so the layout check script can load it in Node.
 */

export interface Collider {
  /** true = circle, false = axis-aligned box. */
  circle: boolean;
  /** Bounds (for a circle: its bounding square). */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Circle centre and radius (unused for boxes). */
  cx: number;
  cz: number;
  r: number;
  /** Top of the obstacle in metres. A ball above this passes over it. */
  h: number;
  /** Solid and tall: the camera must stay on the near side of it. */
  cam: boolean;
}

/** Something upright and too thick to look past: a trunk, a gate pillar, a column. */
export interface Post {
  x: number;
  z: number;
  /** Radius at camera height. */
  r: number;
}

export interface Point2 {
  x: number;
  z: number;
}

const CELL = 6;
const HALF = 84;
const SIDE = Math.ceil((HALF * 2) / CELL);

function cellIndex(v: number): number {
  const i = Math.floor((v + HALF) / CELL);
  return i < 0 ? 0 : i >= SIDE ? SIDE - 1 : i;
}

export class ColliderWorld {
  readonly list: Collider[] = [];
  /** For the camera only: it steps in front of a post that stands between it and the player. */
  readonly posts: Post[] = [];
  private cells: Collider[][] = [];
  private camList: Collider[] = [];

  /** Normal of the last contact found by resolve(). */
  hitNx = 0;
  hitNz = 0;

  addBox(xa: number, za: number, xb: number, zb: number, h = 3, cam = h >= 2.4): void {
    const x0 = Math.min(xa, xb);
    const x1 = Math.max(xa, xb);
    const z0 = Math.min(za, zb);
    const z1 = Math.max(za, zb);
    this.list.push({ circle: false, x0, z0, x1, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, r: 0, h, cam });
  }

  addCircle(cx: number, cz: number, r: number, h = 3, cam = false): void {
    this.list.push({ circle: true, x0: cx - r, z0: cz - r, x1: cx + r, z1: cz + r, cx, cz, r, h, cam });
  }

  addPost(x: number, z: number, r: number): void {
    this.posts.push({ x, z, r });
  }

  /** Build the lookup grid. Call once after every collider has been added. */
  finalize(): void {
    this.cells = [];
    for (let i = 0; i < SIDE * SIDE; i++) this.cells.push([]);
    this.camList = [];
    for (const c of this.list) {
      if (c.cam) this.camList.push(c);
      const ix0 = cellIndex(c.x0);
      const ix1 = cellIndex(c.x1);
      const iz0 = cellIndex(c.z0);
      const iz1 = cellIndex(c.z1);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) this.cells[iz * SIDE + ix].push(c);
      }
    }
  }

  /**
   * Push a circle of radius r out of everything it overlaps, in place.
   * Obstacles whose top is at or below `y` are ignored (a ball in the air).
   * Returns true when something was touched; hitNx / hitNz hold the last contact normal.
   */
  resolve(p: Point2, r: number, y = 0): boolean {
    let any = false;
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      const ix0 = cellIndex(p.x - r);
      const ix1 = cellIndex(p.x + r);
      const iz0 = cellIndex(p.z - r);
      const iz1 = cellIndex(p.z + r);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const cell = this.cells[iz * SIDE + ix];
          for (let i = 0; i < cell.length; i++) {
            const c = cell[i];
            if (c.h <= y) continue;
            let nx = 0;
            let nz = 0;
            let push = 0;
            if (c.circle) {
              const dx = p.x - c.cx;
              const dz = p.z - c.cz;
              const rr = r + c.r;
              const d2 = dx * dx + dz * dz;
              if (d2 >= rr * rr) continue;
              const d = Math.sqrt(d2);
              if (d < 1e-5) {
                nx = 1;
                nz = 0;
              } else {
                nx = dx / d;
                nz = dz / d;
              }
              push = rr - d;
            } else {
              const qx = p.x < c.x0 ? c.x0 : p.x > c.x1 ? c.x1 : p.x;
              const qz = p.z < c.z0 ? c.z0 : p.z > c.z1 ? c.z1 : p.z;
              const dx = p.x - qx;
              const dz = p.z - qz;
              const d2 = dx * dx + dz * dz;
              if (d2 > 1e-10) {
                if (d2 >= r * r) continue;
                const d = Math.sqrt(d2);
                nx = dx / d;
                nz = dz / d;
                push = r - d;
              } else {
                // Centre is inside the box: leave through the nearest face.
                const l = p.x - c.x0;
                const rt = c.x1 - p.x;
                const t = p.z - c.z0;
                const b = c.z1 - p.z;
                let m = l;
                nx = -1;
                nz = 0;
                if (rt < m) {
                  m = rt;
                  nx = 1;
                  nz = 0;
                }
                if (t < m) {
                  m = t;
                  nx = 0;
                  nz = -1;
                }
                if (b < m) {
                  m = b;
                  nx = 0;
                  nz = 1;
                }
                push = m + r;
              }
            }
            p.x += nx * (push + 1e-4);
            p.z += nz * (push + 1e-4);
            this.hitNx = nx;
            this.hitNz = nz;
            moved = true;
            any = true;
          }
        }
      }
      if (!moved) break;
    }
    return any;
  }

  /** True when a point is inside (or within `pad` of) anything the camera may not enter. */
  blocksCamera(x: number, z: number, pad: number): boolean {
    const list = this.camList;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (x < c.x0 - pad || x > c.x1 + pad || z < c.z0 - pad || z > c.z1 + pad) continue;
      if (!c.circle) return true;
      const dx = x - c.cx;
      const dz = z - c.cz;
      const rr = c.r + pad;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  /** True when a circle at (x, z) touches any obstacle. */
  overlaps(x: number, z: number, r: number): boolean {
    const ix0 = cellIndex(x - r);
    const ix1 = cellIndex(x + r);
    const iz0 = cellIndex(z - r);
    const iz1 = cellIndex(z + r);
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const cell = this.cells[iz * SIDE + ix];
        for (let i = 0; i < cell.length; i++) {
          if (distanceTo(cell[i], x, z) < r) return true;
        }
      }
    }
    return false;
  }

  /**
   * Distance along a ground ray to the first camera-blocking obstacle, or maxDist.
   * (dx, dz) must be normalised. `pad` fattens every obstacle.
   */
  camRay(ox: number, oz: number, dx: number, dz: number, maxDist: number, pad: number): number {
    let best = maxDist;
    const list = this.camList;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.circle) {
        const fx = ox - c.cx;
        const fz = oz - c.cz;
        const rr = c.r + pad;
        const b = fx * dx + fz * dz;
        const cc = fx * fx + fz * fz - rr * rr;
        if (cc <= 0) return 0;
        const disc = b * b - cc;
        if (disc < 0) continue;
        const t = -b - Math.sqrt(disc);
        if (t >= 0 && t < best) best = t;
      } else {
        const x0 = c.x0 - pad;
        const x1 = c.x1 + pad;
        const z0 = c.z0 - pad;
        const z1 = c.z1 + pad;
        let tmin = 0;
        let tmax = best;
        if (Math.abs(dx) < 1e-8) {
          if (ox < x0 || ox > x1) continue;
        } else {
          let t1 = (x0 - ox) / dx;
          let t2 = (x1 - ox) / dx;
          if (t1 > t2) {
            const s = t1;
            t1 = t2;
            t2 = s;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
        if (Math.abs(dz) < 1e-8) {
          if (oz < z0 || oz > z1) continue;
        } else {
          let t1 = (z0 - oz) / dz;
          let t2 = (z1 - oz) / dz;
          if (t1 > t2) {
            const s = t1;
            t1 = t2;
            t2 = s;
          }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) continue;
        }
        if (tmin < best) best = tmin;
      }
    }
    return best;
  }
}

/** Distance from a point to the surface of a collider (0 when inside). */
export function distanceTo(c: Collider, x: number, z: number): number {
  if (c.circle) {
    const d = Math.hypot(x - c.cx, z - c.cz) - c.r;
    return d < 0 ? 0 : d;
  }
  const dx = x < c.x0 ? c.x0 - x : x > c.x1 ? x - c.x1 : 0;
  const dz = z < c.z0 ? c.z0 - z : z > c.z1 ? z - c.z1 : 0;
  return Math.hypot(dx, dz);
}
