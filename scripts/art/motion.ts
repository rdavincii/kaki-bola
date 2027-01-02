/**
 * Contact sheets of a character in motion, with a striped floor so a sliding foot shows.
 * Usage: npx tsx scripts/art/motion.ts <outDir> <name:speed:clip:side:view:frames:seconds ...>
 *   KB_FAR=1 shows the light model that is used at a distance.
 *   clip '-' for none, view side | front | 34 | match, speed in m/s (a:b ramps from a to b is not supported).
 */
import * as THREE from 'three';
import { BALL_RADIUS, profileToLook, type OneShot } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { createCharacterRig } from '../../src/art/character';
import { Raster } from './raster';

const out = process.argv[2] ?? '.';
const look = profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'spiky', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' });

function sheet(spec: string): void {
  const [name, sp, clip = '-', sd = '0', view = 'side', fr = '10', sec = '0.5'] = spec.split(':');
  const speed = Number(sp), side = Number(sd) as -1 | 0 | 1, frames = Number(fr), seconds = Number(sec);
  const cell = 170, cellH = 230;
  const r = new Raster(frames * cell, cellH, 2);
  const scene = new THREE.Scene();
  setupSky(scene, 'day');
  addLights(scene, { preset: 'day' });
  const a = new THREE.MeshLambertMaterial({ color: 0xb9b6ad }), b = new THREE.MeshLambertMaterial({ color: 0x8f9aa5 });
  for (let i = -8; i < 40; i++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.5).rotateX(-Math.PI / 2), i & 1 ? a : b);
    m.position.z = i * 0.5;
    scene.add(m);
  }
  const rig = createCharacterRig(look);
  scene.add(rig.root);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 12, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const withBall = clip !== '-' && !['wave', 'stumble', 'nutmegged'].includes(clip);
  if (withBall || name.includes('ball')) scene.add(ball);
  const cam = new THREE.PerspectiveCamera(30, cell / cellH, 0.1, 100);
  const body = rig.root.getObjectByName('character-body') as THREE.SkinnedMesh;
  const near = { matrixWorld: body.matrixWorld, projectionMatrix: cam.projectionMatrix } as unknown as THREE.Camera;
  const dt = 1 / 60;
  let z = 0, x = 0, t = 0;
  const go = (vx: number, vz: number): void => {
    x += vx * dt;
    z += vz * dt;
    t += dt;
    rig.root.position.set(x, 0, z);
    ball.position.set(x, BALL_RADIUS, z + 0.5);
    // The renderer would call this: it tells the rig how near the camera is.
    if (!process.env.KB_FAR) (body.onBeforeRender as unknown as (a: null, b: null, c: THREE.Camera) => void)(null, null, near);
    rig.setBall(ball.position.x, BALL_RADIUS, ball.position.z, ball.parent ? 1 : 0, -1);
    rig.update(dt);
  };
  for (let i = 0; i < 90; i++) go(0, speed);
  if (clip !== '-') rig.playOnce(clip as OneShot, undefined, { side, contactIn: clip === 'kick' || clip === 'pass' || clip === 'nutmeg' ? 0.04 : undefined });
  const every = Math.round((seconds * 60) / frames);
  for (let f = 0; f < frames; f++) {
    for (let k = 0; k < every; k++) {
      const since = (f * every + k) * dt;
      if (clip === 'lanechange' && since < 0.28) go(-side * 5.6 || 5.6, speed * 0.85);
      else if (clip === 'dragback' && since < 0.3) go(0, -4.6);
      else if (clip === 'feint' && since > 0.1 && since < 0.4) go(-side * speed * 0.75 || speed * 0.75, speed * 0.65);
      else go(0, clip === 'nutmegged' || clip === 'stumble' ? speed * Math.max(0, 1 - since * 4) : speed);
    }
    const c = new THREE.Vector3(x, 0.8, z);
    if (view === 'side') cam.position.set(x + 4.2, 1.1, z);
    else if (view === 'front') cam.position.set(x, 1.1, z + 4.2);
    else if (view === 'match') cam.position.set(x + 2.6, 3.1, z);
    else cam.position.set(x + 2.9, 1.7, z + 2.9);
    cam.lookAt(c);
    cam.updateMatrixWorld(true);
    scene.updateMatrixWorld(true);
    r.render(scene, cam, f * cell, 0, cell, cellH);
  }
  r.save(`${out}/m_${name}.png`);
  rig.dispose();
}
for (const s of process.argv.slice(3)) sheet(s);
