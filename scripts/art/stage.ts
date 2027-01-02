/**
 * Throwaway: contact sheet of the showcase scene closer to what the game shows than
 * scripts/art/showcase.ts. Standard and cel materials get the scene's own lights, and the
 * frame goes through ACES and the anime grade. No shadows, no detail maps, no bloom.
 * Usage: npx tsx scripts/art/stage.ts <out.png> <look,look,...|crew|cast> [width] [height] [columns] [seconds] [high]
 */
import * as THREE from 'three';
import type { CharacterLook, GameContext } from '../../src/core/contracts';
import { profileToLook } from '../../src/core/contracts';
import { CAST, KIT_COLORS, RECRUITS, SKIN_TONES, HAIR_COLORS } from '../../src/data/cast';
import { createShowcaseScene, loadArt } from '../../src/art/index';
import { Raster } from './raster';

await loadArt();
const [out = 'stage.png', which = 'crew', W = '900', H = '420', cols = '2', secs = '0.9', post = 'high'] = process.argv.slice(2);
const w = Number(W), h = Number(H);
const me = (kit: number, skin: number, hair: number, style: CharacterLook['hairStyle'] = 'short'): CharacterLook =>
  profileToLook({ name: 'P', skinTone: SKIN_TONES[skin], hairStyle: style, hairColor: HAIR_COLORS[hair], kitColor: KIT_COLORS[kit], position: 'striker' });
const cast = [...Object.values(RECRUITS), ...Object.values(CAST)].map((c) => c.look);
const looks: CharacterLook[] =
  which === 'crew' ? [me(0, 1, 0), me(1, 4, 0, 'curly'), me(2, 2, 1, 'fade'), me(3, 0, 3, 'long'), me(4, 3, 0, 'spiky'), me(5, 4, 4), me(6, 4, 0, 'fade'), me(7, 4, 0, 'curly')]
  : which === 'cast' ? cast
  : which.split(',').map((s) => { const [k, sk, hr] = s.split('/').map(Number); return me(k, sk ?? 1, hr ?? 0); });
const n = Number(cols), rows = Math.ceil(looks.length / n);
const r = new Raster(w * n, h * rows, 2);
looks.forEach((look, i) => {
  const engine = { quality: 'low', aspect: w / h, width: w, height: h, time: 0, renderer: null, canvas: null };
  const sc = createShowcaseScene({ engine } as unknown as GameContext);
  sc.enter({ look });
  sc.camera.aspect = w / h;
  sc.camera.updateProjectionMatrix();
  for (let t = 0; t < Number(secs); t += 1 / 30) sc.update(1 / 30);
  sc.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial & { isMeshToonMaterial?: boolean };
    if (src.isMeshStandardMaterial || src.isMeshToonMaterial) m.material = new THREE.MeshLambertMaterial({ color: src.color, vertexColors: src.vertexColors });
  });
  // The image-based light of the evening preset, roughly.
  sc.scene.add(new THREE.AmbientLight(0xffe2cc, 0.35));
  r.render(sc.scene, sc.camera, (i % n) * w, Math.floor(i / n) * h, w, h);
  sc.exit();
});
console.log('triangles drawn', r.triangles / looks.length, 'draw calls', r.drawCalls / looks.length);

// Exposure, ACES Filmic (three.js), then the grade, back to linear because save() encodes sRGB.
const c = (r as unknown as { color: Float32Array }).color;
const enc = (x: number): number => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const dec = (x: number): number => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
const fit = (v: number): number => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
const cl = (v: number): number => Math.min(1, Math.max(0, v));
for (let i = 0; i < c.length; i += 3) {
  const e = 0.92 / 0.6, R = c[i] * e, G = c[i + 1] * e, B = c[i + 2] * e;
  const a = fit(0.59719 * R + 0.35458 * G + 0.04823 * B), b = fit(0.076 * R + 0.90834 * G + 0.01566 * B), d = fit(0.0284 * R + 0.13383 * G + 0.83777 * B);
  const o = [enc(cl(1.60475 * a - 0.53108 * b - 0.07367 * d)), enc(cl(-0.10208 * a + 1.10813 * b - 0.00605 * d)), enc(cl(-0.00327 * a - 0.07276 * b + 1.07602 * d))];
  const l = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
  for (let k = 0; k < 3; k++) {
    let v = o[k];
    if (post === 'high') {
      v = cl(l + (v - l) * 1.16);
      v += (v * v * (3 - 2 * v) - v) * 0.36;
    }
    c[i + k] = dec(v);
  }
}
r.save(out);
