/**
 * Sets: draws a venue or a minigame park to a PNG with the Art department's software
 * rasteriser. Flat Lambert light, no shadows, no detail maps: for layout and framing only.
 *   npx tsx scripts/match/set-preview.ts <out dir>
 */
import * as THREE from 'three';
import type { SkyPreset, VenueId } from '../../src/core/contracts';
import { PALETTE, addLights, setupSky } from '../../src/core/gfx';
import { pitchFor, TUNE } from '../../src/match/sim';
import { buildVenue } from '../../src/match/venues';
import { buildJugglePark, buildTargetsPark } from '../../src/minigames/park';
import { TARGETS_CONFIG } from '../../src/minigames/rules/targets';
import { createTargetsScene } from '../../src/minigames/targetsScene';
import { Raster } from '../art/raster';

const out = process.argv[2];
const only = process.argv[3];
const W = 1400;
const H = 646;

/** The rasteriser knows Lambert and Basic only. */
function simplify(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const s = m.material as THREE.MeshStandardMaterial;
    if (s.isMeshStandardMaterial) {
      const e = s.emissive.clone().multiplyScalar(s.emissiveIntensity);
      m.material = Math.max(e.r, e.g, e.b) > 0 ? new THREE.MeshBasicMaterial({ color: e }) : new THREE.MeshLambertMaterial({ color: s.color });
    } else if ((s as unknown as THREE.ShaderMaterial).isShaderMaterial) {
      m.material = new THREE.MeshBasicMaterial({ color: 0x4f93a8 });
    }
  });
}

function shoot(name: string, sky: SkyPreset, root: THREE.Object3D, people: number[][], cam: THREE.PerspectiveCamera): void {
  if (only && !name.includes(only)) return;
  const scene = new THREE.Scene();
  setupSky(scene, sky, 55, 210);
  addLights(scene, { preset: sky });
  const dome = scene.userData.skyDome as THREE.Object3D | undefined;
  if (dome) dome.visible = false;
  scene.add(root);
  for (const p of people) {
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.1, 2, 8), new THREE.MeshLambertMaterial({ color: p[2] }));
    b.position.set(p[0], 0.85, p[1]);
    scene.add(b);
  }
  simplify(scene);
  const r = new Raster(W, H, 2);
  r.render(scene, cam);
  r.save(`${out}/${name}.png`);
  console.log(name);
}

const cams = (fov: number, from: number[], to: number[]): THREE.PerspectiveCamera => {
  const c = new THREE.PerspectiveCamera(fov, W / H, 0.5, 420);
  c.position.set(from[0], from[1], from[2]);
  c.lookAt(to[0], to[1], to[2]);
  c.updateProjectionMatrix();
  return c;
};

const play: Record<VenueId, [SkyPreset, number, number, number[]]> = {
  // sky, camera height and distance as printed by smoke.ts, opening pose
  kampungCourt: ['day', 12.3, 17.3, [-0.7, 2.6, 9]],
  rooftopCage: ['evening', 11.7, 16.4, [-0.85, 4.2, 11]],
  schoolField: ['day', 12.9, 18.2, [0.6, 2.4, 10]],
  rivalTurf: ['evening', 12.3, 17.3, [-0.75, 2.2, 9]],
  park: ['evening', 12.9, 18.2, [0.7, 2.8, 10]],
};
for (const v of Object.keys(play) as VenueId[]) {
  const [sky, y, z, pose] = play[v];
  const p = pitchFor(v, 3);
  const men = [
    [-4, 2, PALETTE.sambal],
    [3, -2, PALETTE.sambal],
    [6, 3, PALETTE.langit],
  ];
  const t = (38 * Math.PI) / 180;
  if (v === 'kampungCourt') shoot(`${v}-evening`, 'evening', buildVenue(v, p, TUNE.GOAL_DEPTH, 'evening').group, men, cams(36, [0, y, z], [0, y - Math.sin(t), z - Math.cos(t)]));
  shoot(`${v}-play`, sky, buildVenue(v, p, TUNE.GOAL_DEPTH, sky).group, men, cams(36, [0, y, z], [0, y - Math.sin(t), z - Math.cos(t)]));
  shoot(`${v}-intro`, sky, buildVenue(v, p, TUNE.GOAL_DEPTH, sky).group, men, cams(36, [pose[0] * p.halfLength, pose[1], p.halfWidth + pose[2]], [-pose[0] * p.halfLength * 0.25, 1.6, -p.halfWidth * 0.6]));
}
shoot('juggle', 'evening', buildJugglePark('evening'), [[0, 0, PALETTE.sambal]], cams(40, [0, 2, 7.4], [0, 1.5, 0]));
const c = TARGETS_CONFIG;
shoot('targets', 'day', buildTargetsPark({ dist: c.wallDist, halfW: c.wallHalfW, height: c.wallH, inset: 0.18 }, 'day'), [[-0.45, 0.55, PALETTE.sambal]], cams(30, [1, 3.2, 9], [0.2, 1.35, -c.wallDist]));

// The live target scene with its glowing targets, on a stand-in context.
const stub = (): unknown =>
  new Proxy(function () {}, {
    get: (_o, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'aspect' ? W / H : k === 'moveX' ? 0.35 : k === 'moveY' ? 0.2 : k === 'down' || k === 'profile' || k === 'attributes' ? 0 : k === 'isBlocking' ? () => false : k === 'effectiveAttributes' ? () => ({ shooting: 50 }) : k === 'root' ? new THREE.Group() : stub()),
    apply: () => stub(),
  });
(globalThis as Record<string, unknown>).document = { createElement: () => ({ getContext: () => null }) };
const ctx = {
  events: { on: () => () => undefined },
  engine: { aspect: W / H },
  input: { moveX: 0.3, moveY: 0.15, button: () => ({ down: false }) },
  state: { profile: null, attributes: {}, records: {} },
  progression: { effectiveAttributes: () => ({ shooting: 50 }) },
  ui: stub(),
  audio: stub(),
  art: {
    createCharacter: () => ({ root: new THREE.Group(), update() {}, setState() {}, setRing() {}, playOnce() {}, dispose() {} }),
    createBall: () => ({ root: new THREE.Group(), roll() {}, dispose() {} }),
  },
} as never;
const live = createTargetsScene(ctx);
live.enter({ kind: 'targets' } as never);
for (let i = 0; i < 40; i++) live.update(1 / 60);
const dome = live.scene.userData.skyDome as THREE.Object3D | undefined;
if (dome) dome.visible = false;
simplify(live.scene);
const shot = new Raster(W, H, 2);
live.camera.aspect = W / H;
live.camera.updateProjectionMatrix();
shot.render(live.scene, live.camera);
shot.save(`${out}/targets-live.png`);
