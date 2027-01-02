/**
 * "Sasar": shoot at the targets on the park's practice wall. Scene id 'targets'.
 * The rules live in rules/targets.ts. This file draws them and adds the feel.
 *
 * Layout: the ball sits at the origin, the wall is ahead at -z and the camera
 * looks over the player's shoulder from +z.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AnimState, BallRig, CharacterRig, GameContext, GameScene, MinigameParams, SkyPreset } from '../core/contracts';
import { BALL_RADIUS } from '../core/contracts';
import { PALETTE, type LightRig, addLights, angleDelta, clamp, damp, disposeObject, setupSky } from '../core/gfx';
import { LEVEL, Popups, Pulses, Shake, Sparks, cssColor, glowMat, setLevel } from './fx';
import { buildTargetsPark } from './park';
import { GOLD_SLOT, type Impact, TARGETS_CONFIG, type TargetKind, type TargetsEvent, TargetsGame } from './rules/targets';
import { HudSync, KICK_NOW, attributeOf, banner, easeOutBack, playerLook, reportResult } from './shared';

const TITLE = 'Sasar';
const SKY: SkyPreset = 'day';
const SHOOT_LABEL = 'Shoot';

const WALL_DIST = TARGETS_CONFIG.wallDist;
/** The wall's face sits one ball radius behind the plane the ball centre meets. */
const Z_FACE = -(WALL_DIST + BALL_RADIUS);
const Z_TARGET = Z_FACE + 0.03;
const Z_RETICLE = Z_FACE + 0.1;
const Z_FX = Z_FACE + 0.2;

const CAM_FOV = 30;
const CAM_X = 1.0;
const CAM_Y = 3.2;
const CAM_Z = 9.0;
const LOOK_X = 0.2;
const LOOK_Y = 1.35;
const PLAYER_X = -0.45;
const PLAYER_Z = 0.55;

const END_DELAY = 1.3;
const BALL_POOL = 3;
const PATH_DOTS = 9;
const TRAIL_DOTS = 6;

const HINT_START = 'Stick: aim the ring. Hold SHOOT, release when the dot reaches the target.';
const HINT_HOLD = 'Hold SHOOT to charge the shot, then let go.';
const HINT_GOAL = 'Goal reached! Keep scoring for a record.';

const TARGET_COLOR: Record<TargetKind, number> = {
  big: PALETTE.pandan,
  mid: PALETTE.langit,
  small: PALETTE.sambal,
  mover: PALETTE.ungu,
  gold: PALETTE.kunyit,
};

const enum BallMode {
  Hidden,
  Feet,
  Flight,
  Loose,
}

interface BallSlot {
  rig: BallRig;
  /** Scale the art department gave the ball. */
  base: number;
  mode: BallMode;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  /** 0..1 pop-in. */
  pop: number;
}

interface TargetVis {
  group: THREE.Group;
  flash: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  /** Seconds since it was hit. Negative when it is not playing the hit reaction. */
  hitT: number;
}

interface Live {
  params: MinigameParams;
  goal: number | null;
  best: number;
  game: TargetsGame;
  rig: CharacterRig;
  balls: BallSlot[];
  /** Index of the ball at the player's feet, and of the one in the air. */
  feet: number;
  flying: number;
  park: THREE.Group;
  lights: LightRig;
  props: THREE.Group;
  textures: THREE.Texture[];
  targets: TargetVis[];
  reticle: THREE.Group;
  reticleOff: THREE.Mesh;
  reticleOn: THREE.Mesh;
  wallMark: THREE.Group;
  markOff: THREE.Mesh;
  markOn: THREE.Mesh;
  groundMark: THREE.Mesh;
  pathDots: THREE.InstancedMesh;
  trail: THREE.InstancedMesh;
  sparks: Sparks;
  pulses: Pulses;
  popups: Popups;
  shake: Shake;
  hud: HudSync;

  anim: AnimState;
  yaw: number;
  time: number;
  aspect: number;
  slow: number;
  /** 0..1 camera push after a strike. */
  punch: number;
  shots: number;
  ending: boolean;
  endTimer: number;
  finished: boolean;
  firstFrame: boolean;
  wasBlocked: boolean;
  goalReached: boolean;
  recordShown: boolean;
  hintTimer: number;
}

/** Painted face of a target: coloured rings, a pale bullseye and its value. */
function faceTexture(kind: TargetKind, value: number): THREE.CanvasTexture | null {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const pen = canvas.getContext('2d');
  if (!pen) return null;
  const c = size / 2;
  const disc = (r: number, fill: string): void => {
    pen.beginPath();
    pen.arc(c, c, r, 0, Math.PI * 2);
    pen.fillStyle = fill;
    pen.fill();
  };
  const ink = cssColor(PALETTE.ink);
  const cream = cssColor(PALETTE.cream);
  const tint = cssColor(TARGET_COLOR[kind]);
  disc(63, ink);
  disc(57, tint);
  disc(43, cream);
  disc(35, tint);
  disc(c * TARGETS_CONFIG.bullseyeFrac + 2, ink);
  disc(c * TARGETS_CONFIG.bullseyeFrac, cream);
  pen.font = `900 ${value >= 10 ? 40 : 46}px 'Kaki Stencil', Rubik, system-ui, sans-serif`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillStyle = ink;
  pen.fillText(String(value), c, c + 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Radius of the glow round a target, in target radii. */
const HALO_OUTER = 1.42;

/**
 * The glow round a target of radius 1: strong at the rim of the disc, gone at the outer edge.
 * The fall-off is in the vertex alpha, so it is there on low quality too; on high quality
 * the rim is also bright enough to bloom.
 */
function haloGeometry(): THREE.BufferGeometry {
  const inner = 0.95;
  const geo = new THREE.RingGeometry(inner, HALO_OUTER, 36, 3);
  const pos = geo.attributes.position;
  const rgba = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const u = (Math.hypot(pos.getX(i), pos.getY(i)) - inner) / (HALO_OUTER - inner);
    const a = Math.max(0, 1 - u);
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 1;
    rgba[i * 4 + 3] = 0.95 * a * a;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
  return geo;
}

export function createTargetsScene(ctx: GameContext): GameScene<MinigameParams> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAM_FOV, 16 / 9, 0.5, 260);
  camera.position.set(CAM_X, CAM_Y, CAM_Z);
  camera.lookAt(LOOK_X, LOOK_Y, -WALL_DIST);

  // Scratch objects, reused every frame.
  const dummy = new THREE.Object3D();
  const point = { x: 0, y: 0, z: 0 };
  const path = new Float32Array(PATH_DOTS * 3);
  const impact: Impact = { x: 0, y: 0, z: 0, short: false, out: false };

  let live: Live | null = null;

  ctx.events.on('minigame:quit', () => {
    if (live && !live.finished) finish(true);
  });

  function finish(quit: boolean): void {
    const L = live;
    if (!L || L.finished) return;
    L.finished = true;
    reportResult(ctx, 'targets', L.params, L.game.score, quit);
  }

  function applyButtons(): void {
    ctx.ui.configureButtons({ shoot: { label: SHOOT_LABEL, visible: true, enabled: true, cooldown: 0 } });
  }

  /* ---------------------------------------------------------------- */
  /* Build and dispose                                                 */
  /* ---------------------------------------------------------------- */

  function enter(params: MinigameParams): void {
    if (live) exit();
    const goal = params.goal ?? null;
    const game = new TargetsGame({ shooting: attributeOf(ctx, 'shooting'), rng: Math.random });
    const c = game.cfg;

    setupSky(scene, SKY, 45, 170);
    const lights = addLights(scene, { preset: SKY, shadowRadius: 15 });
    lights.setFocus(0, -4);

    const park = buildTargetsPark({ dist: c.wallDist, halfW: c.wallHalfW, height: c.wallH, inset: BALL_RADIUS }, SKY);
    scene.add(park);

    const rig = ctx.art.createCharacter(playerLook(ctx));
    rig.setState('idle');
    rig.setRing(PALETTE.kunyit);
    rig.root.position.set(PLAYER_X, 0, PLAYER_Z);
    rig.root.rotation.y = Math.PI;
    scene.add(rig.root);

    const props = new THREE.Group();
    scene.add(props);

    const balls: BallSlot[] = [];
    for (let i = 0; i < BALL_POOL; i++) {
      const ball = ctx.art.createBall();
      ball.root.visible = false;
      scene.add(ball.root);
      // No ball shadow here: the ball rig from the art department carries its own.
      balls.push({ rig: ball, base: ball.root.scale.x, mode: BallMode.Hidden, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, pop: 0 });
    }

    // Targets: one painted disc per slot with a glow round it, plus a white flash for the hit.
    // The disc is unlit: it must read the same wherever the wall is in shade.
    const textures: THREE.Texture[] = [];
    const faceMats = new Map<TargetKind, THREE.Material>();
    const haloMats = new Map<TargetKind, THREE.Material>();
    const discGeo = new THREE.CircleGeometry(1, 30);
    const haloGeo = haloGeometry();
    const targets: TargetVis[] = [];
    for (const t of game.targets) {
      let faceMat = faceMats.get(t.kind);
      if (!faceMat) {
        const texture = faceTexture(t.kind, t.value);
        if (texture) {
          textures.push(texture);
          faceMat = new THREE.MeshBasicMaterial({ map: texture });
          (faceMat as THREE.MeshBasicMaterial).color.setScalar(LEVEL.bright);
        } else {
          faceMat = glowMat(TARGET_COLOR[t.kind], LEVEL.bright);
        }
        faceMats.set(t.kind, faceMat);
      }
      let haloMat = haloMats.get(t.kind);
      if (!haloMat) {
        const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
        setLevel(m.color, TARGET_COLOR[t.kind], t.kind === 'gold' ? LEVEL.glow : LEVEL.halo);
        haloMat = m;
        haloMats.set(t.kind, haloMat);
      }
      const group = new THREE.Group();
      const face = new THREE.Mesh(discGeo, faceMat);
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.z = -0.01;
      face.add(halo);
      group.add(face);
      const flashMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      setLevel(flashMat.color, PALETTE.white, LEVEL.glow);
      const flash = new THREE.Mesh(discGeo, flashMat);
      flash.position.z = 0.008;
      flash.visible = false;
      group.add(flash);
      group.visible = false;
      props.add(group);
      targets.push({ group, flash, flashMat, hitT: -1 });
    }

    // Reticle: a ring with four ticks, white normally and green over a target.
    const reticleParts: THREE.BufferGeometry[] = [new THREE.RingGeometry(0.2, 0.25, 28), new THREE.CircleGeometry(0.035, 10)];
    for (let i = 0; i < 4; i++) {
      const tick = new THREE.PlaneGeometry(0.05, 0.15);
      tick.translate(0, 0.34, 0);
      tick.rotateZ((i * Math.PI) / 2);
      reticleParts.push(tick);
    }
    const reticleGeo = mergeGeometries(reticleParts, false);
    for (const g of reticleParts) g.dispose();
    const reticle = new THREE.Group();
    const reticleBack = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.28, 28), glowMat(PALETTE.ink, LEVEL.matte));
    reticleBack.position.z = -0.004;
    const reticleOff = new THREE.Mesh(reticleGeo, glowMat(PALETTE.white, LEVEL.bright));
    const reticleOn = new THREE.Mesh(reticleGeo, glowMat(PALETTE.pandan, LEVEL.halo));
    reticleOn.visible = false;
    reticle.add(reticleBack, reticleOff, reticleOn);
    reticle.renderOrder = 5;
    props.add(reticle);

    // Where the shot will land at the current charge.
    const wallMark = new THREE.Group();
    const markGeo = new THREE.CircleGeometry(0.1, 16);
    const markOff = new THREE.Mesh(markGeo, glowMat(PALETTE.sambal, LEVEL.bright));
    const markOn = new THREE.Mesh(markGeo, glowMat(PALETTE.pandan, LEVEL.halo));
    const markRim = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.15, 18), glowMat(PALETTE.white, LEVEL.bright));
    markOn.visible = false;
    wallMark.add(markOff, markOn, markRim);
    wallMark.visible = false;
    props.add(wallMark);
    const groundMark = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.26, 20), glowMat(PALETTE.sambal, LEVEL.bright));
    groundMark.rotation.x = -Math.PI / 2;
    groundMark.visible = false;
    props.add(groundMark);

    const pathDots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 6, 4), glowMat(PALETTE.white, LEVEL.bright), PATH_DOTS);
    pathDots.frustumCulled = false;
    pathDots.visible = false;
    props.add(pathDots);
    const trail = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.1, 6, 4),
      glowMat(PALETTE.white, LEVEL.bright, 0.45),
      TRAIL_DOTS,
    );
    trail.frustumCulled = false;
    trail.visible = false;
    props.add(trail);

    const sparks = new Sparks(64);
    const pulses = new Pulses(5);
    const popups = new Popups(6);
    scene.add(sparks.mesh, pulses.group, popups.group);

    const hud = new HudSync(ctx, params.title ?? TITLE, goal);
    hud.set('ballsLeft', game.ballsLeft);
    hud.set('hint', HINT_START);

    live = {
      params,
      goal,
      best: ctx.state.records.bestTargets,
      game,
      rig,
      balls,
      feet: 0,
      flying: -1,
      park,
      lights,
      props,
      textures,
      targets,
      reticle,
      reticleOff,
      reticleOn,
      wallMark,
      markOff,
      markOn,
      groundMark,
      pathDots,
      trail,
      sparks,
      pulses,
      popups,
      shake: new Shake(),
      hud,
      anim: 'idle',
      yaw: Math.PI,
      time: 0,
      aspect: 0,
      slow: 0,
      punch: 0,
      shots: 0,
      ending: false,
      endTimer: END_DELAY,
      finished: false,
      firstFrame: true,
      wasBlocked: false,
      goalReached: false,
      recordShown: false,
      hintTimer: 0,
    };

    placeAtFeet(live, 0);
    applyButtons();
    hud.flush();
    draw(live, 0, 0);
  }

  function exit(): void {
    const L = live;
    if (!L) return;
    live = null;
    L.rig.dispose();
    L.rig.root.removeFromParent();
    for (const b of L.balls) {
      b.rig.dispose();
      b.rig.root.removeFromParent();
    }
    L.sparks.dispose();
    L.pulses.dispose();
    L.popups.dispose();
    L.pathDots.dispose();
    L.trail.dispose();
    disposeObject(L.props);
    for (const t of L.textures) t.dispose();
    disposeObject(L.park);
    L.lights.dispose();
    scene.background = null;
    scene.fog = null;
  }

  /* ---------------------------------------------------------------- */
  /* Balls                                                             */
  /* ---------------------------------------------------------------- */

  function placeAtFeet(L: Live, index: number): void {
    const b = L.balls[index];
    L.feet = index;
    b.mode = BallMode.Feet;
    b.x = 0;
    b.y = L.game.cfg.ballRadius;
    b.z = 0;
    b.vx = b.vy = b.vz = 0;
    b.pop = 0;
  }

  /** Let a ball bounce around on its own after the rules are done with it. */
  function setLoose(b: BallSlot, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    b.mode = BallMode.Loose;
    b.x = x;
    b.y = y;
    b.z = z;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.life = life;
  }

  function updateBalls(L: Live, simDt: number, dt: number): void {
    const g = L.game;
    const c = g.cfg;
    const r = c.ballRadius;
    for (let i = 0; i < L.balls.length; i++) {
      const b = L.balls[i];
      const root = b.rig.root;
      if (b.mode === BallMode.Hidden) {
        root.visible = false;
        continue;
      }
      let scale = 1;
      if (b.mode === BallMode.Feet) {
        if (b.pop < 1) b.pop = Math.min(1, b.pop + dt * 5);
        scale = easeOutBack(b.pop) * (1 + 0.07 * g.charge);
      } else if (b.mode === BallMode.Flight) {
        const px = b.x;
        const pz = b.z;
        g.flightPos(point);
        b.x = point.x;
        b.y = point.y;
        b.z = point.z;
        b.rig.roll(b.x - px, b.z - pz);
      } else {
        b.life -= simDt;
        if (b.life <= 0) {
          b.mode = BallMode.Hidden;
          root.visible = false;
          continue;
        }
        b.vy -= c.gravity * simDt;
        const dx = b.vx * simDt;
        const dz = b.vz * simDt;
        b.x += dx;
        b.y += b.vy * simDt;
        b.z += dz;
        b.rig.roll(dx, dz);
        if (b.y < r) {
          b.y = r;
          if (b.vy < -1.5) {
            b.vy = -b.vy * 0.5;
            if (!L.ending) ctx.audio.play('bounce', { volume: 0.35, pitch: 1.2 });
          } else {
            b.vy = 0;
          }
          const grip = Math.exp(-1.6 * simDt);
          b.vx *= grip;
          b.vz *= grip;
        }
        // The wall stops balls that are in front of it.
        if (b.vz < 0 && b.z < -c.wallDist && b.z > -c.wallDist - 0.6 && b.y < c.wallH && Math.abs(b.x) < c.wallHalfW + 0.4) {
          b.z = -c.wallDist;
          b.vz = -b.vz * 0.4;
        }
        if (b.life < 0.25) scale = b.life / 0.25;
      }
      root.visible = true;
      root.position.set(b.x, b.y, b.z);
      root.scale.setScalar(b.base * Math.max(0.001, scale));
    }
  }

  /* ---------------------------------------------------------------- */
  /* Events from the rules                                             */
  /* ---------------------------------------------------------------- */

  function setAnim(L: Live, state: AnimState): void {
    if (L.anim === state) return;
    L.anim = state;
    L.rig.setState(state);
  }

  function onEvent(L: Live, e: TargetsEvent): void {
    const g = L.game;
    const c = g.cfg;
    switch (e.type) {
      case 'ready':
        placeAtFeet(L, (L.feet + 1) % BALL_POOL);
        break;

      case 'cancel':
        L.hud.set('hint', HINT_HOLD);
        L.hintTimer = 3;
        break;

      case 'shot': {
        L.rig.playOnce('kick', undefined, KICK_NOW);
        ctx.audio.play('kick', { pitch: 0.88 + 0.35 * e.power, volume: 0.8 + 0.2 * e.power });
        L.shake.kick(0.12 + 0.18 * e.power);
        L.punch = 0.5 + 0.5 * e.power;
        L.sparks.burst(0, c.ballRadius, 0, PALETTE.white, 5, 2, 0.05, 0.6, 0.35, LEVEL.bright);
        L.balls[L.feet].mode = BallMode.Flight;
        L.flying = L.feet;
        L.shots++;
        L.hud.set('ballsLeft', g.ballsLeft);
        if (L.shots >= 2 && L.hintTimer <= 0 && !L.goalReached) L.hud.set('hint', null);
        break;
      }

      case 'hit': {
        const t = g.targets[e.slot];
        const color = TARGET_COLOR[t.kind];
        L.targets[e.slot].hitT = 0;
        L.sparks.burst(e.x, e.y, Z_FX, color, e.bullseye ? 18 : 12, 4.4, 0.09, 0.9);
        L.sparks.burst(e.x, e.y, Z_FX, PALETTE.white, 6, 3, 0.06, 0.9);
        L.pulses.fire(t.x, t.y, Z_FX, e.bullseye ? PALETTE.kunyit : PALETTE.white, t.radius * 0.7, t.radius * 2.4, 0.38);
        L.popups.show(
          e.bullseye ? `BULLSEYE +${e.points}` : `+${e.points}`,
          clamp(t.x, -c.wallHalfW + 1, c.wallHalfW - 1),
          t.y + t.radius + 0.25,
          Z_FX,
          e.bullseye ? PALETTE.kunyit : PALETTE.cream,
          e.bullseye ? 0.95 : 0.85,
          0.95,
          0.55,
        );
        ctx.audio.play('post', { pitch: 1 + Math.min(e.streak, 8) * 0.05 });
        ctx.audio.play(e.bullseye ? 'perfect' : 'collect', { volume: 0.85 });
        L.slow = e.bullseye ? 0.09 : 0.045;
        L.shake.kick(e.bullseye ? 0.45 : 0.3);
        L.hud.set('score', g.score);
        L.hud.set('combo', e.streak >= 2 ? e.streak : null);
        loosen(L, e, true);

        if (L.goal !== null && !L.goalReached && g.score >= L.goal) {
          L.goalReached = true;
          ctx.audio.play('success');
          banner(ctx, 'GOAL REACHED!', 'Keep scoring for a record', 1.2);
          L.hud.set('hint', HINT_GOAL);
          L.hintTimer = 4;
        } else if (!L.recordShown && L.best > 0 && g.score > L.best) {
          L.recordShown = true;
          ctx.audio.play('xp', { volume: 0.8 });
          L.popups.show('NEW BEST!', 0, 1.9, 0.2, PALETTE.pandan, 0.75, 1.3, 0.5);
        } else if (e.streak === 5) {
          banner(ctx, 'ON FIRE!', '5 in a row', 0.9);
        } else if (e.streak === 10) {
          banner(ctx, 'UNSTOPPABLE!', '10 in a row', 0.9);
        }
        break;
      }

      case 'miss':
        L.hud.set('combo', null);
        L.hud.set('ballsLeft', g.ballsLeft);
        if (e.miss === 'timeout') {
          ctx.audio.play('fail', { volume: 0.5 });
          L.popups.show('TOO SLOW!', 0, 0.9, 0.2, PALETTE.sambal, 0.6);
          setLoose(L.balls[L.feet], 0, c.ballRadius, 0, 2.2, 1.5, 0.6, 0.7);
        } else if (e.miss === 'wall') {
          ctx.audio.play('bounce', { pitch: 0.8 });
          L.sparks.burst(e.x, e.y, Z_FX, PALETTE.concrete, 8, 2.6, 0.06, 0.9, 0.45, LEVEL.matte);
          L.popups.show('MISS', e.x, e.y + 0.35, Z_FX, PALETTE.concrete, 0.55, 0.7, 0.4);
          L.shake.kick(0.12);
          loosen(L, e, true);
        } else if (e.miss === 'short') {
          ctx.audio.play('bounce');
          L.sparks.burst(e.x, 0.1, e.z, PALETTE.concrete, 6, 2, 0.05, 0.8, 0.4, LEVEL.matte);
          L.popups.show('SHORT!', e.x, 0.7, e.z, PALETTE.concrete, 0.6, 0.8, 0.4);
          loosen(L, e, false);
        } else {
          const over = e.y > c.wallH;
          L.popups.show(over ? 'OVER!' : 'WIDE!', clamp(e.x, -c.wallHalfW, c.wallHalfW), Math.min(e.y, c.wallH) + 0.3, Z_FX, PALETTE.concrete, 0.6, 0.8, 0.4);
          loosen(L, e, false);
        }
        break;

      case 'spawn':
        if (e.slot === GOLD_SLOT) {
          ctx.audio.play('skill', { volume: 0.8 });
          L.pulses.fire(e.x, e.y, Z_FX, PALETTE.kunyit, 0.2, 1.3, 0.5);
          L.popups.show('BONUS!', clamp(e.x, -c.wallHalfW + 1, c.wallHalfW - 1), e.y + 0.55, Z_FX, PALETTE.kunyit, 0.7, 1, 0.4);
        }
        break;

      case 'over': {
        const passed = L.goal === null ? L.recordShown : g.score >= L.goal;
        ctx.audio.play('whistle_end');
        if (passed) ctx.audio.play('crowd_cheer', { volume: 0.8 });
        else if (L.goal !== null) ctx.audio.play('fail', { volume: 0.8 });
        setAnim(L, passed ? 'cheer' : L.goal === null ? 'idle' : 'sad');
        if (passed) L.rig.playOnce('celebrate');
        if (g.hits === c.balls) banner(ctx, 'PERFECT ROUND!', `${c.balls} from ${c.balls}`, 1.2);
        L.hud.set('hint', null);
        L.hud.set('timeLeft', null);
        L.hud.set('charge', 0);
        L.ending = true;
        L.endTimer = END_DELAY;
        break;
      }

      case 'charge':
      case 'despawn':
        break;
    }
  }

  /** Hand the ball that just landed over to the loose-ball physics. */
  function loosen(L: Live, e: TargetsEvent, offWall: boolean): void {
    if (L.flying < 0) return;
    const g = L.game;
    const b = L.balls[L.flying];
    L.flying = -1;
    const vy = g.velY - g.cfg.gravity * g.flightEnd;
    if (offWall) {
      setLoose(b, e.x, e.y, e.z, g.velX * 0.3 + (Math.random() - 0.5) * 2, Math.max(vy * 0.3, 0) + 1.6, -g.velZ * 0.3, 2.4);
    } else if (g.flightShort) {
      setLoose(b, e.x, e.y, e.z, g.velX * 0.7, -vy * 0.45, g.velZ * 0.7, 2.4);
    } else {
      setLoose(b, e.x, e.y, e.z, g.velX, vy, g.velZ, 0.8);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Drawing                                                           */
  /* ---------------------------------------------------------------- */

  function draw(L: Live, dt: number, simDt: number): void {
    const g = L.game;
    const c = g.cfg;

    // Player turns to face the reticle.
    const want = Math.atan2(g.reticleX - PLAYER_X, -c.wallDist - PLAYER_Z);
    L.yaw += angleDelta(L.yaw, want) * damp(8, dt);
    L.rig.root.rotation.y = L.yaw;

    // Targets.
    for (let i = 0; i < g.targets.length; i++) {
      const t = g.targets[i];
      const v = L.targets[i];
      if (t.active) {
        v.hitT = -1;
        v.flash.visible = false;
        v.group.visible = true;
        v.group.position.set(t.x, t.y, Z_TARGET + i * 0.004);
        const pop = easeOutBack(Math.min(1, t.age / 0.28));
        const pulse = i === GOLD_SLOT ? 1 + 0.08 * Math.sin(L.time * 9) : 1;
        v.group.scale.setScalar(Math.max(0.001, t.radius * pop * pulse));
        v.group.rotation.z = t.speed > 0 ? Math.sin(L.time * 2.4 + i) * 0.12 : 0;
      } else if (v.hitT >= 0) {
        v.hitT += simDt;
        const u = v.hitT / 0.3;
        if (u >= 1) {
          v.hitT = -1;
          v.group.visible = false;
        } else {
          v.group.visible = true;
          v.group.scale.setScalar(Math.max(0.001, t.radius * (1 + 0.5 * u) * (1 - u * u)));
          v.group.rotation.z += dt * 14;
          v.flash.visible = u < 0.5;
          v.flashMat.opacity = 1 - u * 2;
        }
      } else {
        v.group.visible = false;
      }
    }

    // Reticle.
    const aiming = g.phase !== 'over';
    L.reticle.visible = aiming;
    if (aiming) {
      const over = g.targetUnder(g.reticleX, g.reticleY) >= 0;
      L.reticleOn.visible = over;
      L.reticleOff.visible = !over;
      L.reticle.position.set(g.reticleX, g.reticleY, Z_RETICLE);
      L.reticle.scale.setScalar(g.phase === 'charge' ? 0.85 : 1 + 0.05 * Math.sin(L.time * 6));
      L.reticle.rotation.z = g.phase === 'charge' ? L.time * 2 : 0;
    }

    // Shot preview while charging: the path and where it lands.
    if (g.phase === 'charge') {
      const charge = g.charge;
      g.impactAt(charge, impact);
      if (impact.short) {
        L.wallMark.visible = false;
        L.groundMark.visible = true;
        L.groundMark.position.set(impact.x, 0.035, impact.z);
      } else {
        L.groundMark.visible = false;
        L.wallMark.visible = true;
        L.wallMark.position.set(impact.x, impact.y, Z_RETICLE + 0.04);
        const on = !impact.out && g.targetUnder(impact.x, impact.y) >= 0;
        L.markOn.visible = on;
        L.markOff.visible = !on;
        L.wallMark.scale.setScalar(on ? 1.5 : 1);
      }
      g.pathInto(charge, path, PATH_DOTS);
      for (let i = 0; i < PATH_DOTS; i++) {
        dummy.position.set(path[i * 3], path[i * 3 + 1], path[i * 3 + 2]);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        L.pathDots.setMatrixAt(i, dummy.matrix);
      }
      L.pathDots.instanceMatrix.needsUpdate = true;
      L.pathDots.visible = true;
    } else {
      L.wallMark.visible = false;
      L.groundMark.visible = false;
      L.pathDots.visible = false;
    }

    // Trail behind the ball in the air.
    if (g.phase === 'flight') {
      for (let i = 0; i < TRAIL_DOTS; i++) {
        const t = g.flightT - (i + 1) * 0.026;
        if (t <= 0) {
          dummy.scale.setScalar(0);
        } else {
          dummy.position.set(g.velX * t, c.ballRadius + g.velY * t - 0.5 * c.gravity * t * t, g.velZ * t);
          dummy.scale.setScalar(1 - (i + 1) / (TRAIL_DOTS + 1));
        }
        dummy.updateMatrix();
        L.trail.setMatrixAt(i, dummy.matrix);
      }
      L.trail.instanceMatrix.needsUpdate = true;
      L.trail.visible = true;
    } else {
      L.trail.visible = false;
    }

    // Camera: fixed over the shoulder. On narrow screens the view opens up so the whole wall still fits.
    const aspect = ctx.engine.aspect;
    if (aspect !== L.aspect) {
      L.aspect = aspect;
      const half = Math.tan((CAM_FOV * Math.PI) / 360) * Math.max(1, 1.6 / aspect);
      camera.fov = (Math.atan(half) * 360) / Math.PI;
      camera.updateProjectionMatrix();
    }
    camera.position.set(CAM_X, CAM_Y, CAM_Z - 0.22 * L.punch);
    L.shake.apply(camera, 0.16);
    camera.lookAt(LOOK_X + g.reticleX * 0.03, LOOK_Y, -c.wallDist);
  }

  /* ---------------------------------------------------------------- */
  /* Frame                                                             */
  /* ---------------------------------------------------------------- */

  function update(dt: number): void {
    const L = live;
    if (!L) return;
    L.time += dt;

    if (L.firstFrame) {
      // Main shows the HUD after enter(), so set it up again once it exists.
      L.firstFrame = false;
      applyButtons();
      L.hud.touch();
    }

    const g = L.game;
    const blocked = ctx.ui.isBlocking();
    let simDt = 0;
    if (!L.finished && !blocked) {
      simDt = dt;
      if (L.slow > 0) {
        L.slow -= dt;
        simDt = dt * 0.2;
      }
      g.update(simDt, ctx.input.moveX, ctx.input.moveY, ctx.input.button('shoot').down);
      for (let i = 0; i < g.eventCount; i++) onEvent(L, g.events[i]);

      if (L.ending) {
        L.endTimer -= dt;
        if (L.endTimer <= 0) finish(false);
      } else {
        L.hud.set('charge', Math.round(g.charge * 40) / 40);
        const clock = g.phase === 'aim' || g.phase === 'charge' ? g.clock : Infinity;
        L.hud.set('timeLeft', clock <= 5 ? Math.ceil(clock) : null);
        if (L.hintTimer > 0) {
          L.hintTimer -= dt;
          if (L.hintTimer <= 0) L.hud.set('hint', null);
        }
      }
    } else if (blocked && !L.wasBlocked) {
      // A pause must not fire a half-charged shot when play resumes.
      g.cancelCharge();
      L.hud.set('charge', 0);
    }
    L.wasBlocked = blocked;

    if (L.punch > 0) L.punch = Math.max(0, L.punch - dt * 4);
    L.rig.update(dt);
    L.shake.update(dt);
    L.sparks.update(dt);
    L.pulses.update(dt);
    L.popups.update(dt);
    updateBalls(L, simDt, dt);
    draw(L, dt, simDt);
    L.hud.flush();
  }

  return { id: 'targets', scene, camera, enter, exit, update };
}
