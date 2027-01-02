/**
 * Throwaway: a CPU picture of the cel look, because no browser may be opened.
 *
 * It does per pixel, in TypeScript, what the GLSL in src/art/cel.ts does (same TUNING
 * numbers, same formulas, ported by hand), then ACES and sRGB like the renderer. It shows
 * whether the bands, the rim, the skin tint, the hair band and the outline sit where they
 * should. It does NOT prove the GLSL compiles, and it has no shadows, fog or bloom.
 *
 * Usage: npx tsx scripts/art/cel-preview.ts <outDir> [day|evening|night|all] [cell px] [columns] [body|face|far]
 *   face: a close portrait. far: the light model that is used at a distance. KB_CAST=1 adds the whole cast.
 */
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import * as THREE from 'three';
import { profileToLook, type CharacterLook, type SkyPreset } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { CAST, RECRUITS } from '../../src/data/cast';
import { createCharacterRig } from '../../src/art/character';
import { TUNING } from '../../src/art/cel';
import { createBallRig, createPickupRig } from '../../src/art/props';

type V3 = [number, number, number];
interface DirLight { dir: THREE.Vector3; color: V3 }
interface Lights { dirs: DirLight[]; sky: V3; ground: V3 }
interface Local { shadow: number; rim: number; light: number; glow: V3; glowRim: number }

const sat = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number): number => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const luma = (c: V3): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Brightest lit value seen before the ceiling, to report. */
const stats = { max: 0 };

/** The fragment shader of cel.ts. Vectors are in world space, which changes nothing. */
function celPixel(albedo: V3, n: THREE.Vector3, v: THREE.Vector3, matId: number, L: Lights, local: Local, out: V3): void {
  const t = TUNING;
  const skin = matId === 1 ? 1 : 0;
  const hair = matId === 2 ? 1 : 0;
  const dotNV = sat(n.dot(v));
  let kbDirect = 0;
  out[0] = 0; out[1] = 0; out[2] = 0;
  for (const light of L.dirs) {
    const dotNL = n.dot(light.dir);
    const soft = Math.max(t.bandSoft, 0.001);
    const edge1 = t.band1 - t.skinWrap * skin;
    const band1 = smoothstep(edge1 - soft, edge1 + soft, dotNL);
    const band2 = smoothstep(t.band2 - soft, t.band2 + soft, dotNL);
    const tone = band1 * mix(t.midLevel, 1, band2) * t.lightLevel * local.light;
    kbDirect += luma(light.color) * band1;
    const rim = smoothstep(t.rimStart, t.rimStart + Math.max(t.rimSoft, 0.001), 1 - dotNV);
    const rimSide = mix(t.rimBack, 1, smoothstep(-0.3, 0.4, dotNL));
    const rimK = rim * rimSide * t.rimStrength * local.rim * mix(1, t.rimHair, hair);
    const w = Math.max(t.sssWidth, 0.001);
    const ramp = smoothstep(edge1 - w, edge1 + w * 0.5, dotNL);
    const edge = 4 * ramp * (1 - ramp);
    let back = Math.pow(sat(-v.dot(light.dir)), Math.max(t.sssBackPower, 0.5));
    back *= (0.25 + 0.75 * (1 - dotNV)) * (1 - band1);
    const sssK = skin * (edge * t.sssEdge + back * t.sssBack);
    // Hair band.
    const ud = n.y;
    let sx = -n.x * ud, sy = 1 - n.y * ud, sz = -n.z * ud;
    const sl = Math.hypot(sx, sy, sz);
    const inv = 1 / Math.max(sl, 1e-4);
    sx *= inv; sy *= inv; sz *= inv;
    let hx = light.dir.x + v.x, hy = light.dir.y + v.y, hz = light.dir.z + v.z;
    const hl = Math.hypot(hx, hy, hz) || 1;
    hx /= hl; hy /= hl; hz /= hl;
    const hd = sx * hx + sy * hy + sz * hz;
    let hb = Math.pow(Math.max(1 - hd * hd, 0), Math.max(t.hairPower, 1));
    hb = smoothstep(t.hairLo, Math.max(t.hairHi, t.hairLo + 0.001), hb) * smoothstep(0.25, 0.6, sl) * band1;
    const hairK = hair * hb * t.hairStrength;
    for (let c = 0; c < 3; c++) {
      let r = albedo[c] * tone;
      r += mix(albedo[c], 1, t.rimWhiten) * rimK;
      r += albedo[c] * t.sssTint[c] * sssK;
      r += mix(albedo[c], 1, t.hairWhiten) * hairK;
      out[c] += (light.color[c] / Math.PI) * r;
    }
  }
  const hw = 0.5 * n.y + 0.5;
  const irr: V3 = [mix(L.ground[0], L.sky[0], hw), mix(L.ground[1], L.sky[1], hw), mix(L.ground[2], L.sky[2], hw)];
  const lit = sat(kbDirect / Math.max(luma(irr) * t.litRef, 1e-4));
  const shade = skin ? t.skinShade : hair ? t.hairShade : t.clothShade;
  const glowK = 1 + local.glowRim * (1 - dotNV) * (1 - dotNV);
  for (let c = 0; c < 3; c++) {
    const base = albedo[c] * mix(shade[c] * t.shadowGain * local.shadow, 1, lit);
    out[c] += (irr[c] / Math.PI) * t.ambientGain * base + albedo[c] * t.floorLight;
  }
  if (process.env.KB_DEBUG) {
    // False colour: red = lit by the sun (first band), green = light tone, blue = rim.
    const l0 = L.dirs[0];
    const d = n.dot(l0.dir);
    out[0] = d > t.band1 ? 0.8 : 0.05; out[1] = d > t.band2 ? 0.8 : 0.05; out[2] = 1 - dotNV > t.rimStart ? 0.8 : 0.05;
    return;
  }
  const ceiling = t.ceiling > 0 ? t.ceiling : 1e6;
  const peak = Math.max(out[0], out[1], out[2]);
  const knee = ceiling * 0.8, range = ceiling - knee;
  const eased = Math.min(peak, knee) + range * (1 - Math.exp(-Math.max(peak - knee, 0) / range));
  const scale = eased / Math.max(peak, 1e-4);
  stats.max = Math.max(stats.max, peak);
  for (let c = 0; c < 3; c++) out[c] = out[c] * scale + local.glow[c] * glowK;
}

/* ------------------------------------------------------------------ */

class Canvas {
  readonly color: Float32Array;
  readonly depth: Float32Array;
  constructor(readonly W: number, readonly H: number) {
    this.color = new Float32Array(W * H * 3);
    this.depth = new Float32Array(W * H).fill(Infinity);
  }
  rect(x0: number, y0: number, w: number, h: number, top: V3, bottom: V3): void {
    for (let y = y0; y < y0 + h; y++) {
      const t = (y - y0) / h;
      for (let x = x0; x < x0 + w; x++) {
        const i = (y * this.W + x) * 3;
        for (let c = 0; c < 3; c++) this.color[i + c] = mix(top[c], bottom[c], t);
        this.depth[y * this.W + x] = Infinity;
      }
    }
  }
  save(path: string, ss: number): void {
    const w = this.W / ss, h = this.H / ss;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    const aces = (c: V3): V3 => {
      // three.js ACESFilmicToneMapping, exposure 1.
      const k = 1 / 0.6;
      const r = c[0] * k, g = c[1] * k, b = c[2] * k;
      const i: V3 = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.076 * r + 0.90834 * g + 0.01566 * b, 0.0284 * r + 0.13383 * g + 0.83777 * b];
      const f = i.map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081)) as V3;
      return [
        sat(1.60475 * f[0] - 0.53108 * f[1] - 0.07367 * f[2]),
        sat(-0.10208 * f[0] + 1.10813 * f[1] - 0.00605 * f[2]),
        sat(-0.00327 * f[0] - 0.07276 * f[1] + 1.07602 * f[2]),
      ];
    };
    const srgb = (x: number): number => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const acc: V3 = [0, 0, 0];
        for (let sy = 0; sy < ss; sy++) {
          for (let sx = 0; sx < ss; sx++) {
            const i = ((y * ss + sy) * this.W + x * ss + sx) * 3;
            // Tone-map each sample, then average: what a resolved MSAA frame looks like.
            const m = aces([this.color[i], this.color[i + 1], this.color[i + 2]]);
            acc[0] += m[0]; acc[1] += m[1]; acc[2] += m[2];
          }
        }
        const o = y * (w * 3 + 1) + 1 + x * 3;
        for (let c = 0; c < 3; c++) raw[o + c] = Math.round(srgb(acc[c] / (ss * ss)) * 255);
      }
    }
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body) >>> 0);
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    writeFileSync(path, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  }
}

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _n = new THREE.Vector3();
const _v = new THREE.Vector3();
const _clip = new THREE.Vector4();
const _px: V3 = [0, 0, 0];

type Mode = 'cel' | 'outline' | 'flat';

/** Draw one mesh into a viewport. 'outline' swells it along aKbHull and keeps back faces only. */
function draw(
  cv: Canvas, mesh: THREE.Mesh, camera: THREE.PerspectiveCamera, L: Lights, mode: Mode, local: Local,
  X0: number, Y0: number, VW: number, VH: number,
): void {
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const col = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  const matA = geo.getAttribute('aKbMat') as THREE.BufferAttribute | undefined;
  const hull = geo.getAttribute('aKbHull') as THREE.BufferAttribute | undefined;
  const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
  const sk = mesh as THREE.SkinnedMesh;
  const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const cam = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const count = pos.count;
  const wp = new Float32Array(count * 3);
  const wn = new Float32Array(count * 3);
  const sc = new Float32Array(count * 3);
  const ink = new THREE.Color(TUNING.ink);

  for (let i = 0; i < count; i++) {
    _p.fromBufferAttribute(pos, i);
    if (mode === 'outline' && hull) {
      const d = _q.copy(_p).applyMatrix4(mesh.matrixWorld).distanceTo(cam);
      const grow = Math.min(Math.max(d / TUNING.outlineRef, TUNING.outlineMinScale), TUNING.outlineMaxScale);
      const k = TUNING.outlineWidth * grow * hull.getW(i);
      _p.x += hull.getX(i) * k; _p.y += hull.getY(i) * k; _p.z += hull.getZ(i) * k;
    }
    _n.fromBufferAttribute(nor, i);
    if (skinned) {
      // Rigid skinning: skin the point and a point one normal away.
      _q.copy(_p).add(_n);
      sk.applyBoneTransform(i, _p);
      sk.applyBoneTransform(i, _q);
      _n.subVectors(_q, _p);
    }
    _p.applyMatrix4(mesh.matrixWorld);
    _n.applyMatrix3(nm).normalize();
    wp.set([_p.x, _p.y, _p.z], i * 3);
    wn.set([_n.x, _n.y, _n.z], i * 3);
    _clip.set(_p.x, _p.y, _p.z, 1).applyMatrix4(vp);
    sc.set([X0 + (_clip.x / _clip.w * 0.5 + 0.5) * VW, Y0 + (1 - (_clip.y / _clip.w * 0.5 + 0.5)) * VH, _clip.z / _clip.w], i * 3);
  }

  const albedo: V3 = [1, 1, 1];
  const index = geo.getIndex();
  const corners = index ? index.count : count;
  for (let t = 0; t < corners; t += 3) {
    const ia = index ? index.getX(t) : t, ib = index ? index.getX(t + 1) : t + 1, ic = index ? index.getX(t + 2) : t + 2;
    const a = ia * 3, b = ib * 3, c = ic * 3;
    const ax = sc[a], ay = sc[a + 1], bx = sc[b], by = sc[b + 1], cx = sc[c], cy = sc[c + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    // Screen y points down: a front face has negative area here.
    const front = area < 0;
    if (mode === 'outline' ? front : !front) continue;
    if (Math.abs(area) < 1e-9) continue;
    const inv = 1 / area;
    const minX = Math.max(X0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(X0 + VW - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(Y0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(Y0 + VH - 1, Math.ceil(Math.max(ay, by, cy)));
    const id = matA ? matA.getX(ia) : 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * sc[a + 2] + w1 * sc[b + 2] + w2 * sc[c + 2];
        const i = y * cv.W + x;
        if (z >= cv.depth[i]) continue;
        cv.depth[i] = z;
        for (let k = 0; k < 3; k++) albedo[k] = col ? w0 * col.getComponent(ia, k) + w1 * col.getComponent(ib, k) + w2 * col.getComponent(ic, k) : 0.5;
        if (mode === 'outline') {
          _px[0] = ink.r + albedo[0] * TUNING.inkTint; _px[1] = ink.g + albedo[1] * TUNING.inkTint; _px[2] = ink.b + albedo[2] * TUNING.inkTint;
        } else {
          _n.set(w0 * wn[a] + w1 * wn[b] + w2 * wn[c], w0 * wn[a + 1] + w1 * wn[b + 1] + w2 * wn[c + 1], w0 * wn[a + 2] + w1 * wn[b + 2] + w2 * wn[c + 2]).normalize();
          _v.set(cam.x - (w0 * wp[a] + w1 * wp[b] + w2 * wp[c]), cam.y - (w0 * wp[a + 1] + w1 * wp[b + 1] + w2 * wp[c + 1]), cam.z - (w0 * wp[a + 2] + w1 * wp[b + 2] + w2 * wp[c + 2])).normalize();
          if (mode === 'cel') celPixel(albedo, _n, _v, id, L, local, _px);
          else {
            // Plain Lambert, for the ground the figures stand on.
            const hw = 0.5 * _n.y + 0.5;
            for (let k = 0; k < 3; k++) {
              let e = mix(L.ground[k], L.sky[k], hw);
              for (const light of L.dirs) e += light.color[k] * Math.max(0, _n.dot(light.dir));
              _px[k] = (albedo[k] * e) / Math.PI;
            }
          }
        }
        cv.color[i * 3] = _px[0]; cv.color[i * 3 + 1] = _px[1]; cv.color[i * 3 + 2] = _px[2];
      }
    }
  }
}

function lightsOf(scene: THREE.Scene): Lights {
  const L: Lights = { dirs: [], sky: [0, 0, 0], ground: [0, 0, 0] };
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const d = o as THREE.DirectionalLight;
    if (d.isDirectionalLight) {
      const dir = new THREE.Vector3().setFromMatrixPosition(d.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(d.target.matrixWorld)).normalize();
      L.dirs.push({ dir, color: [d.color.r * d.intensity, d.color.g * d.intensity, d.color.b * d.intensity] });
    }
    const h = o as THREE.HemisphereLight;
    if (h.isHemisphereLight) {
      L.sky = [h.color.r * h.intensity, h.color.g * h.intensity, h.color.b * h.intensity];
      L.ground = [h.groundColor.r * h.intensity, h.groundColor.g * h.intensity, h.groundColor.b * h.intensity];
    }
  });
  return L;
}

/* ------------------------------------------------------------------ */

const out = process.argv[2] ?? '.';
const which = process.argv[3] ?? 'all';
const cell = Number(process.argv[4] ?? 260);
/** Optional: which columns to draw, e.g. 0,2,7 (7 = the balls). */
const pick = process.argv[5] ? process.argv[5].split(',').map(Number) : null;
const view = process.argv[6] ?? 'body';
const SS = 2;

const CHAR: Local = { shadow: 1, rim: 1, light: 1, glow: [0, 0, 0], glowRim: 0 };
const BALL: Local = { shadow: 1.3, rim: 1.4, light: 1.06, glow: [0, 0, 0], glowRim: 0 };
const kunyit = new THREE.Color(0xffc21a).multiplyScalar(TUNING.pickupGlow);
const PICKUP: Local = { shadow: 1.4, rim: 0.6, light: 1, glow: [kunyit.r, kunyit.g, kunyit.b], glowRim: TUNING.pickupGlowRim };

const looks: CharacterLook[] = [
  profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' }),
  profileToLook({ name: 'P', skinTone: 0x8a5a3c, hairStyle: 'curly', hairColor: 0x2a1a12, kitColor: 0xf5f5f5, position: 'striker' }),
  profileToLook({ name: 'P', skinTone: 0xf2cfa8, hairStyle: 'long', hairColor: 0x6b3f22, kitColor: 0x2fa866, position: 'striker' }),
  ...Object.values(RECRUITS).slice(0, 2).map((r) => r.look),
  ...Object.values(CAST).slice(0, process.env.KB_CAST ? undefined : 2).map((r) => r.look),
];

function sheet(preset: SkyPreset, yaw: number, camPos: V3, lookY: number, fov: number, name: string): void {
  const order = pick ?? [...looks.keys(), looks.length];
  const cols = order.length;
  const cw = cell, chh = Math.round(cell * 1.45);
  const cv = new Canvas(cols * cw * SS, chh * SS);
  const scene = new THREE.Scene();
  setupSky(scene, preset);
  addLights(scene, { preset });
  const L = lightsOf(scene);
  const bg = scene.background as THREE.Color;
  const fog = (scene.fog as THREE.Fog).color;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2).toNonIndexed(), new THREE.MeshBasicMaterial());
  ground.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ground.geometry.getAttribute('position').count * 3).fill(0.42), 3));
  scene.add(ground);
  const camera = new THREE.PerspectiveCamera(fov, cw / chh, 0.1, 100);
  camera.position.set(camPos[0], camPos[1], camPos[2]);
  camera.lookAt(0, lookY, 0);
  camera.updateMatrixWorld(true);

  for (let i = 0; i < cols; i++) {
    const X0 = i * cw * SS, VW = cw * SS, VH = chh * SS;
    cv.rect(X0, 0, VW, VH, [bg.r, bg.g, bg.b], [fog.r, fog.g, fog.b]);
    ground.updateMatrixWorld(true);
    draw(cv, ground, camera, L, 'flat', CHAR, X0, 0, VW, VH);
    const which = order[i];
    if (which < looks.length) {
      const rig = createCharacterRig(looks[which], { quality: 'high' });
      rig.root.rotation.y = yaw;
      scene.add(rig.root);
      if (view === 'body' && which % 3 === 1) rig.setState('run');
      // The renderer would call this: it tells the rig how near the camera is.
      const near = camera.clone();
      near.matrixWorld.copy(camera.matrixWorld);
      if (view === 'far') near.matrixWorld.elements[14] += 60;
      rig.root.updateMatrixWorld(true);
      const shown = rig.root.getObjectByName('character-body') as THREE.SkinnedMesh;
      (shown.onBeforeRender as unknown as (r: null, s: null, c: THREE.Camera) => void)(null, null, near);
      for (let k = 0; k < 12; k++) rig.update(0.016);
      scene.updateMatrixWorld(true);
      const body = rig.root.getObjectByName('character-body') as THREE.SkinnedMesh;
      body.skeleton.update();
      draw(cv, body, camera, L, 'cel', CHAR, X0, 0, VW, VH);
      if (TUNING.outline) draw(cv, body, camera, L, 'outline', CHAR, X0, 0, VW, VH);
      rig.dispose();
    } else {
      // The match ball and an old-ball pickup, three times life size.
      const ball = createBallRig({ quality: 'high' });
      ball.root.scale.setScalar(3);
      ball.root.position.set(-0.1, 1.25, 0);
      scene.add(ball.root);
      const pick = createPickupRig('ball', { quality: 'high' });
      pick.root.scale.setScalar(3);
      pick.root.position.set(0.1, -1.0, 0);
      scene.add(pick.root);
      scene.updateMatrixWorld(true);
      const bm = ball.root.children[0] as THREE.Mesh;
      const pm = pick.root.children[0] as THREE.Mesh;
      draw(cv, bm, camera, L, 'cel', BALL, X0, 0, VW, VH);
      draw(cv, bm, camera, L, 'outline', BALL, X0, 0, VW, VH);
      draw(cv, pm, camera, L, 'cel', PICKUP, X0, 0, VW, VH);
      draw(cv, pm, camera, L, 'outline', PICKUP, X0, 0, VW, VH);
      ball.dispose();
      pick.dispose();
    }
  }
  cv.save(`${out}/${name}`, SS);
  console.log('wrote', `${out}/${name}`, 'brightest lit value before the ceiling', stats.max.toFixed(2));
  stats.max = 0;
}

for (const preset of ['day', 'evening', 'night'] as const) {
  if (which !== 'all' && which !== preset) continue;
  // Three-quarter front at creator distance, then from behind and above, looking toward the light.
  if (view === 'face') {
    sheet(preset, 0.45, [0, 1.6, 2.6], 1.56, 17, `cel_${preset}_face.png`);
    continue;
  }
  sheet(preset, 0.5, [0, 1.25, 5.4], 0.92, 22, `cel_${preset}_front.png`);
  sheet(preset, 2.6, [0, 2.4, 5.4], 0.92, 22, `cel_${preset}_back.png`);
}
