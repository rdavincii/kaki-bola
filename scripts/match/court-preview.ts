/**
 * Sets: a venue as the match camera sees it at a phone's aspect, with goals, players in every
 * awkward kit colour, a ball, and the outline of the HUD. Software rasteriser, flat light.
 *   npx tsx scripts/match/court-preview.ts <out dir> [venue filter] [shots, e.g. mid,left,right,intro,duel,pair,evening,day]
 */
import * as THREE from 'three';
import type { SkyPreset, VenueId } from '../../src/core/contracts';
import { PALETTE, addLights, setupSky } from '../../src/core/gfx';
import { createGoalGroup } from '../../src/art/props';
import { pitchFor, TUNE } from '../../src/match/sim';
import { buildVenue } from '../../src/match/venues';
import { VIEW } from '../../src/match/view';
import { Raster } from '../art/raster';

const [out, only, shotArg] = process.argv.slice(2);
const shots = (shotArg ?? 'mid,left,right,intro').split(',');
const W = 1350;
const H = 630;
const K = W / 900;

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

const SKY: Record<VenueId, SkyPreset> = { kampungCourt: 'day', rooftopCage: 'evening', schoolField: 'day', rivalTurf: 'evening', park: 'day' };
const INTRO: Record<VenueId, [number, number, number]> = {
  kampungCourt: [-0.7, 2.6, 9],
  rooftopCage: [-0.85, 4.2, 11],
  schoolField: [0.6, 2.4, 10],
  rivalTurf: [-0.75, 2.2, 9],
  park: [0.7, 2.8, 10],
};
const KITS = [0xe23d28, 0x3aa7e0, 0x2fa866, 0x7d4fd1, 0xf5f5f5, 0x26263a, 0xffc21a, 0xf57c1f];

for (const v of Object.keys(SKY) as VenueId[]) {
  if (only && !v.includes(only)) continue;
  for (const shot of shots) {
    const size = shot === 'duel' ? 1 : shot === 'pair' ? 2 : 3;
    const sky: SkyPreset = shot === 'evening' ? 'evening' : shot === 'day' ? 'day' : SKY[v];
    const p = pitchFor(v, size);
    const { halfLength: hl, halfWidth: hw } = p;
    const scene = new THREE.Scene();
    setupSky(scene, sky, 55, 210);
    addLights(scene, { preset: sky });
    const dome = scene.userData.skyDome as THREE.Object3D | undefined;
    if (dome) dome.visible = false;
    const venue = buildVenue(v, p, TUNE.GOAL_DEPTH, sky);
    scene.add(venue.group);
    for (const s of [-1, 1]) {
      const goal = createGoalGroup(p.goalHalfWidth * 2, p.goalHeight, TUNE.GOAL_DEPTH, venue.goalColor);
      goal.position.set(s * hl, 0, 0);
      goal.rotation.y = s > 0 ? Math.PI : 0;
      scene.add(goal);
    }
    KITS.forEach((kit, i) => {
      const x = hl * (-0.82 + (i * 1.64) / 7);
      const z = hw * [0.55, -0.6, 0.15, -0.35, 0.7, -0.8, 0.4, -0.15][i];
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 1.0, 2, 8), new THREE.MeshLambertMaterial({ color: kit }));
      body.position.set(x, 0.8, z);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: kit }));
      ring.position.set(x, 0.03, z);
      scene.add(body, ring);
    });
    for (const [x, z] of [[0.3, 0.2], [-hl * 0.5, hw * 0.62], [hl * 0.45, -hw * 0.9]]) {
      const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshLambertMaterial({ color: PALETTE.white }));
      ball.position.set(x, 0.16, z);
      scene.add(ball);
    }
    simplify(scene);

    // The same sums as view.ts.
    const tilt = (VIEW.TILT * Math.PI) / 180;
    const half = (VIEW.FOV * Math.PI) / 360;
    const rayNear = Math.tan(tilt + Math.atan((1 - VIEW.PAD_BOTTOM) * Math.tan(half)));
    const rayFar = Math.tan(tilt - Math.atan((1 - VIEW.PAD_TOP) * Math.tan(half)));
    const dist = (VIEW.FAR_TOP + (hw + VIEW.NEAR_MARGIN) * rayNear + (hw + VIEW.FAR_MARGIN) * rayFar) / (rayNear - rayFar);
    const height = (dist - hw - VIEW.NEAR_MARGIN) * rayNear;
    const nearDepth = (dist - hw) * Math.cos(tilt) + height * Math.sin(tilt);
    const limit = Math.max(0, hl + VIEW.CORNER_MARGIN - nearDepth * Math.tan(half) * (W / H));
    const cam = new THREE.PerspectiveCamera(VIEW.FOV, W / H, 0.5, 420);
    if (shot === 'intro') {
      const pose = INTRO[v];
      cam.position.set(pose[0] * hl, pose[1], hw + pose[2]);
      cam.lookAt(-pose[0] * hl * 0.25, 1.6, -hw * 0.6);
    } else {
      cam.position.set(shot === 'left' ? -limit : shot === 'right' ? limit : 0, height, dist);
      cam.rotation.set(-tilt, 0, 0);
    }
    cam.updateProjectionMatrix();
    const r = new Raster(W, H, 2);
    r.render(scene, cam);
    if (shot !== 'intro') {
      const box = (x0: number, y0: number, x1: number, y1: number): void => {
        for (const [a, b, c, d] of [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]]) r.line(a * K, b * K, c * K, d * K, 0xff00ff);
      };
      box(300, 0, 600, 45);
      box(690, 210, 899, 419);
      box(0, 230, 190, 419);
    }
    r.save(`${out}/${v}-${shot}.png`);
    console.log(`${v}-${shot}`);
    for (const w of venue.water) w.dispose();
  }
}
