/**
 * Ball, goal, markers and pickups.
 */
import * as THREE from 'three';
import { BALL_RADIUS, type BallRig, type MarkerKind, type MarkerRig, type Quality } from '../core/contracts';
import { PALETTE, mat } from '../core/gfx';
import { MeshBuilder, shade } from './builder';
import { TUNING, glowGain } from './cel';
import {
  BALL_MAT,
  BLOB_MAT,
  GLOW_MAT,
  ICON_MAT,
  PROP_OUTLINE_MAT,
  blobGeometry,
  glowSpriteMaterial,
  netMaterial,
  pickupMaterial,
} from './materials';

/** Where the engine quality can be read from. null in tests: treated as low quality. */
interface QualitySource {
  readonly quality: Quality;
}

const TAU = Math.PI * 2;
const INK = PALETTE.ink;

/* ------------------------------------------------------------------ */
/* Ball                                                                */
/* ------------------------------------------------------------------ */

/** The 12 corners of an icosahedron: the centres of a football's pentagons. */
const PENTAGON_CENTRES: THREE.Vector3[] = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  const raw = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  return raw.map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
})();

/**
 * A football: an icosahedron with each edge cut in three and pushed out to a sphere.
 * The five small triangles round each corner make a pentagon, the rest make the hexagons,
 * which is exactly the classic 32-panel ball.
 */
function footballGeometry(radius: number, panel: number, pentagon: number, scuffed: boolean): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  geo.deleteAttribute('uv');
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const cPanel = new THREE.Color(panel);
  const cPent = new THREE.Color(pentagon);
  const cScuff = new THREE.Color(shade(panel, 0.72));
  const cScuff2 = new THREE.Color(shade(panel, 0.86));
  const v = new THREE.Vector3();
  for (let t = 0; t < pos.count; t += 3) {
    let isPentagon = false;
    for (let k = 0; k < 3 && !isPentagon; k++) {
      v.fromBufferAttribute(pos, t + k).normalize();
      for (const c of PENTAGON_CENTRES) {
        if (v.dot(c) > 0.9995) {
          isPentagon = true;
          break;
        }
      }
    }
    let c = isPentagon ? cPent : cPanel;
    if (scuffed && !isPentagon) {
      // Deterministic wear: the same patches on every old ball.
      const h = (t * 2654435761) % 97;
      if (h < 16) c = cScuff;
      else if (h < 40) c = cScuff2;
    }
    for (let k = 0; k < 3; k++) {
      colors[(t + k) * 3] = c.r;
      colors[(t + k) * 3 + 1] = c.g;
      colors[(t + k) * 3 + 2] = c.b;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  // Outline offsets: a sphere swells along its own normals.
  const normal = geo.getAttribute('normal') as THREE.BufferAttribute;
  const hull = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    hull[i * 4] = normal.getX(i);
    hull[i * 4 + 1] = normal.getY(i);
    hull[i * 4 + 2] = normal.getZ(i);
    hull[i * 4 + 3] = 1;
  }
  geo.setAttribute('aKbHull', new THREE.BufferAttribute(hull, 4));
  return geo;
}

let matchBallGeo: THREE.BufferGeometry | null = null;
let oldBallGeo: THREE.BufferGeometry | null = null;

const _axis = new THREE.Vector3();
const _quat = new THREE.Quaternion();

export function createBallRig(quality: QualitySource | null = null): BallRig {
  if (!matchBallGeo) matchBallGeo = footballGeometry(BALL_RADIUS, PALETTE.white, PALETTE.black, false);

  const root = new THREE.Group();
  root.name = 'ball';
  const mesh = new THREE.Mesh(matchBallGeo, BALL_MAT);
  mesh.castShadow = true;
  mesh.receiveShadow = TUNING.receiveShadow;
  mesh.rotation.set(0.4, 0.3, 0.2);
  root.add(mesh);

  // Dark line round the ball, so it reads on a pale court as well as on a dark one.
  const outline = new THREE.Mesh(matchBallGeo, PROP_OUTLINE_MAT);
  outline.name = 'ball-outline';
  outline.visible = false;
  mesh.add(outline);

  // Blob shadow that stays on the ground (y = 0) under the ball however high it flies.
  const shadowMat = BLOB_MAT.clone();
  const shadow = new THREE.Mesh(blobGeometry(), shadowMat);
  shadow.name = 'ball-shadow';
  shadow.matrixAutoUpdate = false;
  shadow.frustumCulled = false;
  shadow.renderOrder = 1;
  const placeShadow = (): void => {
    const e = root.matrixWorld.elements;
    const height = Math.max(0, e[13] - BALL_RADIUS);
    const s = BALL_RADIUS * (1.3 + height * 0.3);
    shadow.matrixWorld.makeScale(s, 1, s).setPosition(e[12], 0.022, e[14]);
    shadowMat.opacity = 0.5 / (1 + height * 0.8);
    // The rig has no update(): the quality setting is followed from here, once per frame.
    outline.visible = quality !== null && quality.quality === 'high' && TUNING.outline;
    mesh.receiveShadow = TUNING.receiveShadow;
  };
  // Placed in world space whenever the scene graph updates, and again just before drawing
  // in case something (getWorldPosition, Box3.setFromObject) recomputed the matrix in between.
  shadow.updateMatrixWorld = placeShadow;
  shadow.onBeforeRender = placeShadow;
  root.add(shadow);

  return {
    root,
    roll(dx: number, dz: number): void {
      const dist = Math.hypot(dx, dz);
      if (dist < 1e-6) return;
      // Axis = up x travel direction; angle = distance / radius.
      _axis.set(dz / dist, 0, -dx / dist);
      _quat.setFromAxisAngle(_axis, dist / BALL_RADIUS);
      mesh.quaternion.premultiply(_quat).normalize();
    },
    dispose(): void {
      root.removeFromParent();
      shadowMat.dispose();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Goal                                                                */
/* ------------------------------------------------------------------ */

const NET_CELL = 0.14;

/** Adds one flat net panel (a quad) with UVs that lay the net out as diamonds. */
function netQuad(
  positions: number[], normals: number[], uvs: number[],
  p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3,
): void {
  const a = new THREE.Vector3().subVectors(p1, p0).normalize();
  const n = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p3, p0)).normalize();
  const b = new THREE.Vector3().crossVectors(n, a).normalize();
  const k = 1 / (NET_CELL * Math.SQRT2);
  const d = new THREE.Vector3();
  for (const p of [p0, p1, p2, p0, p2, p3]) {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    d.subVectors(p, p0);
    const u = d.dot(a), v = d.dot(b);
    uvs.push((u + v) * k, (u - v) * k);
  }
}

export function createGoalGroup(width: number, height: number, depth: number, color: number = PALETTE.white): THREE.Group {
  const group = new THREE.Group();
  group.name = 'goal';
  const hw = width / 2;
  const t = Math.min(0.1, Math.max(0.06, height * 0.045));
  const thin = t * 0.7;
  const top = depth * 0.4;
  const low = thin / 2;

  // Frame. Mouth on the plane x = 0, facing +X. Net runs back toward -X.
  const f = new MeshBuilder();
  for (const s of [-1, 1]) {
    const z = s * hw;
    f.beam(0, 0, z, 0, height, z, t);
    f.beam(0, height, z, -top, height, z, thin);
    f.beam(-top, height, z, -depth, low, z, thin);
    f.beam(0, low, z, -depth, low, z, thin);
  }
  f.beam(0, height, -hw - t / 2, 0, height, hw + t / 2, t);
  f.beam(-top, height, -hw, -top, height, hw, thin);
  f.beam(-depth, low, -hw, -depth, low, hw, thin);
  const frame = new THREE.Mesh(f.build({ noColor: true }), mat(color, { surface: 'paint' }));
  frame.name = 'goal-frame';
  frame.castShadow = true;
  group.add(frame);

  // Net: four flat panels with a tiling texture. Eight triangles.
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const inset = t * 0.2;
  const h = height - inset;
  netQuad(positions, normals, uvs, V(0, h, -hw), V(0, h, hw), V(-top, h, hw), V(-top, h, -hw));
  netQuad(positions, normals, uvs, V(-top, h, -hw), V(-top, h, hw), V(-depth, low, hw), V(-depth, low, -hw));
  for (const s of [-1, 1]) {
    const z = s * (hw - inset);
    netQuad(positions, normals, uvs, V(0, 0, z), V(0, h, z), V(-top, h, z), V(-depth, 0, z));
  }
  const netGeo = new THREE.BufferGeometry();
  netGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  netGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  netGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const net = new THREE.Mesh(netGeo, netMaterial());
  net.name = 'goal-net';
  net.renderOrder = 1;
  group.add(net);

  return group;
}

/* ------------------------------------------------------------------ */
/* Markers                                                             */
/* ------------------------------------------------------------------ */

const MARKER_COLOR: Record<MarkerKind, number> = {
  talk: PALETTE.cream,
  quest: PALETTE.kunyit,
  match: PALETTE.sambal,
  skill: PALETTE.ungu,
  recruit: PALETTE.pandan,
  minigame: PALETTE.langit,
};

const markerGeos = new Map<MarkerKind, THREE.BufferGeometry>();

/**
 * Icon geometry: origin at the point it floats above, the icon between y = 0 and about 0.7.
 * Each part gets a dark inverted-hull outline so it stays readable against any backdrop.
 */
function markerGeometry(kind: MarkerKind): THREE.BufferGeometry {
  const cached = markerGeos.get(kind);
  if (cached) return cached;

  const b = new MeshBuilder();
  const main = MARKER_COLOR[kind];
  const parts: number[] = [0];
  const cut = (): void => {
    parts.push(b.vertexCount);
  };
  /**
   * Icon colours are unlit. Each is multiplied up until its brightest channel is well above
   * white (see glowGain): vivid after ACES, a soft bloom on high quality, and still the same
   * colour on low quality. Ink stays ink.
   */
  const paint = (hex: number): void => {
    b.color(hex, 1, hex === INK ? 1 : glowGain(hex, TUNING.markerPeak));
  };
  const WHITE = PALETTE.white;

  // Small pointer under every icon.
  paint(main);
  b.loft(
    [
      [0, 0, 0],
      [0.1, 0.055, 0.055],
    ],
    { sides: 4 },
  );
  cut();

  switch (kind) {
    case 'talk': {
      // Speech bubble with three dots.
      paint(main);
      b.ellipsoid(0, 0.44, 0, 0.29, 0.18, 0.1, { sides: 10, bands: 4, power: 3, profile: 0.55, phase: 0 });
      cut();
      b.loft(
        [
          [0.17, 0, 0, -0.16, 0],
          [0.31, 0.07, 0.045, -0.1, 0],
        ],
        { sides: 4 },
      );
      cut();
      paint(INK);
      for (const x of [-0.125, 0, 0.125]) b.box(x, 0.44, 0, 0.06, 0.06, 0.218);
      cut();
      break;
    }

    case 'quest': {
      // Exclamation mark.
      paint(main);
      b.loft(
        [
          [0.33, 0.05, 0.05],
          [0.7, 0.105, 0.08],
        ],
        { sides: 6, phase: 0 },
      );
      cut();
      b.ellipsoid(0, 0.21, 0, 0.078, 0.078, 0.07, { sides: 6, bands: 3, phase: 0 });
      cut();
      break;
    }

    case 'match': {
      // Corner flag with a ball at its foot.
      paint(WHITE);
      b.box(-0.15, 0.42, 0, 0.04, 0.58, 0.04);
      cut();
      paint(main);
      b.prism(
        [
          [-0.13, 0.71],
          [-0.13, 0.41],
          [0.25, 0.56],
        ],
        -0.03,
        0.03,
      );
      cut();
      paint(WHITE);
      b.ellipsoid(0.08, 0.22, 0, 0.095, 0.095, 0.095, { sides: 6, bands: 3, phase: 0 });
      cut();
      paint(INK);
      b.box(0.08, 0.22, 0, 0.07, 0.07, 0.2);
      cut();
      break;
    }

    case 'skill': {
      // Faceted five-point star.
      const cy = 0.43;
      const R = 0.29, r = 0.125, bulge = 0.085;
      const lightFacet = shade(main, 1.22);
      for (let k = 0; k < 10; k++) {
        const a0 = Math.PI / 2 + (k * Math.PI) / 5;
        const a1 = Math.PI / 2 + ((k + 1) * Math.PI) / 5;
        const r0 = k % 2 === 0 ? R : r;
        const r1 = k % 2 === 0 ? r : R;
        const x0 = Math.cos(a0) * r0, y0 = cy + Math.sin(a0) * r0;
        const x1 = Math.cos(a1) * r1, y1 = cy + Math.sin(a1) * r1;
        paint(k % 2 === 0 ? lightFacet : main);
        b.tri(0, cy, bulge, x0, y0, 0, x1, y1, 0);
        b.tri(0, cy, -bulge, x1, y1, 0, x0, y0, 0);
      }
      cut();
      break;
    }

    case 'recruit': {
      // Plus sign.
      paint(main);
      b.box(0, 0.42, 0, 0.5, 0.17, 0.13);
      b.box(0, 0.42, 0, 0.17, 0.5, 0.135);
      cut();
      break;
    }

    case 'minigame': {
      // Target roundel, the same on both faces.
      const frame = new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.42, 0);
      b.transform(frame);
      paint(main);
      b.loft([[-0.05, 0.28, 0.28], [0.05, 0.28, 0.28]], { sides: 12 });
      cut();
      paint(WHITE);
      b.loft([[-0.064, 0.19, 0.19], [0.064, 0.19, 0.19]], { sides: 12 });
      paint(PALETTE.sambal);
      b.loft([[-0.078, 0.095, 0.095], [0.078, 0.095, 0.095]], { sides: 12 });
      b.transform(null);
      cut();
      break;
    }
  }

  const end = b.vertexCount;
  b.bakeShade(1.06, 0.84, 0.62, 0.14);
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i + 1] > parts[i]) b.outline(INK, 0.024, parts[i], Math.min(parts[i + 1], end));
  }
  const geo = b.build();
  markerGeos.set(kind, geo);
  return geo;
}

export function createMarkerRig(kind: MarkerKind): MarkerRig {
  const root = new THREE.Group();
  root.name = `marker-${kind}`;
  const mesh = new THREE.Mesh(markerGeometry(kind), ICON_MAT);
  root.add(mesh);
  let t = Math.random() * 10;
  mesh.rotation.y = t;

  return {
    root,
    update(dt: number): void {
      t += dt;
      mesh.position.y = 0.07 + 0.05 * Math.sin(t * 2.4);
      mesh.rotation.y = t * 1.35;
      const pulse = 1 + 0.04 * Math.sin(t * 4.8);
      mesh.scale.set(pulse, pulse, pulse);
    },
    dispose(): void {
      root.removeFromParent();
    },
  };
}

/* ------------------------------------------------------------------ */
/* Pickups                                                             */
/* ------------------------------------------------------------------ */

const beamGeos = new Map<number, THREE.BufferGeometry>();

/** Ground glow plus a faint beam, so a pickup can be spotted from across the street. */
function beaconGeometry(color: number): THREE.BufferGeometry {
  let geo = beamGeos.get(color);
  if (!geo) {
    const b = new MeshBuilder();
    // Additive and brighter than white at its core: a halo on high quality, a clear beam on low.
    b.color(color, 1, glowGain(color, TUNING.pickupHalo, 4));
    b.disc(0, 0.03, 0, 0.75, 16, 0.55, 0);
    b.gradientTube(0, 0, 0.04, 0.2, 0.34, 2.4, 0.1, 0, 8);
    geo = b.build({ alpha: true });
    beamGeos.set(color, geo);
  }
  return geo;
}

let parcelGeo: THREE.BufferGeometry | null = null;

function parcelGeometry(): THREE.BufferGeometry {
  if (!parcelGeo) {
    const b = new MeshBuilder();
    // Brown paper parcel tied with string, with a tag.
    b.color(PALETTE.tehTarik);
    b.box(0, 0, 0, 0.34, 0.24, 0.26);
    b.color(PALETTE.cream);
    b.box(0, 0, 0, 0.05, 0.25, 0.27);
    b.box(0, 0, 0, 0.35, 0.25, 0.05);
    b.color(PALETTE.sambal);
    b.box(0, 0.135, 0, 0.09, 0.03, 0.09);
    b.color(PALETTE.kunyit);
    b.box(0.1, 0.13, 0.07, 0.1, 0.012, 0.07);
    // Faceted normals (it is a box), plus the offsets for the outline.
    parcelGeo = b.build({ hull: true });
  }
  return parcelGeo;
}

export function createPickupRig(kind: 'ball' | 'item', quality: QualitySource | null = null): MarkerRig {
  const root = new THREE.Group();
  root.name = `pickup-${kind}`;
  const glowColor = kind === 'ball' ? PALETTE.kunyit : 0x9fe8ff;
  const floatY = kind === 'ball' ? 0.46 : 0.5;

  // The thing itself is cel shaded and gives off light of its own, most of it at the
  // silhouette: it glows (and blooms on high quality) but its middle keeps its colours.
  let geo: THREE.BufferGeometry;
  if (kind === 'ball') {
    if (!oldBallGeo) oldBallGeo = footballGeometry(BALL_RADIUS * 0.95, 0xd8c39a, 0x5a3d28, true);
    geo = oldBallGeo;
  } else {
    geo = parcelGeometry();
  }
  const mesh = new THREE.Mesh(geo, pickupMaterial(glowColor));
  mesh.castShadow = true;
  mesh.position.y = floatY;
  mesh.rotation.set(0.35, 0, 0.2);
  root.add(mesh);

  const outline = new THREE.Mesh(geo, PROP_OUTLINE_MAT);
  outline.name = 'pickup-outline';
  outline.visible = false;
  mesh.add(outline);

  const glow = new THREE.Sprite(glowSpriteMaterial(glowColor, TUNING.pickupHalo));
  glow.position.y = floatY;
  glow.scale.setScalar(1.25);
  glow.renderOrder = 2;
  root.add(glow);

  const beacon = new THREE.Mesh(beaconGeometry(glowColor), GLOW_MAT);
  beacon.renderOrder = 1;
  root.add(beacon);

  let t = Math.random() * 10;

  return {
    root,
    update(dt: number): void {
      t += dt;
      mesh.position.y = floatY + 0.06 * Math.sin(t * 2.1);
      mesh.rotation.y = (t * 0.9) % TAU;
      const pulse = 1 + 0.16 * Math.sin(t * 3.2);
      glow.position.y = mesh.position.y;
      glow.scale.setScalar(1.25 * pulse);
      beacon.rotation.y = -t * 0.4;
      beacon.scale.set(pulse, 1, pulse);
      outline.visible = quality !== null && quality.quality === 'high' && TUNING.outline;
    },
    dispose(): void {
      root.removeFromParent();
    },
  };
}
