/**
 * KAKI BOLA — match view. Owned by the Match Systems engineer (Gameplay).
 *
 * Draws one match: the venue, the goals, six character rigs and the ball, the rings
 * that say who you control, the lights and sky, and the raised side camera.
 * It only reads the simulation (state and drained events); it never changes it.
 *
 * The sim runs on a fixed 1/60 s step and the screen does not, so positions are drawn
 * interpolated between the last two sim states: call snapshot() before every sim step
 * and pass the leftover fraction to update().
 */
import * as THREE from 'three';
import { BALL_RADIUS } from '../core/contracts';
import type { AnimState, BallRig, CharacterLook, CharacterRig, ClipOptions, GameContext, MatchSetup, VenueId } from '../core/contracts';
import { PALETTE, addLights, angleDelta, clamp, damp, disposeObject, lerp, mat, setupSky } from '../core/gfx';
import type { LightRig } from '../core/gfx';
import { TUNE } from './sim';
import type { MatchSim, SimEvent } from './sim';
import { buildVenue } from './venues';

/* ------------------------------------------------------------------ */
/* Tuning of the picture (the simulation's numbers are in sim.ts)      */
/* ------------------------------------------------------------------ */

export const VIEW = {
  /** Vertical field of view, degrees. Fixed, so the court's width fits at every aspect. */
  FOV: 36,
  /** How far the camera looks down, degrees. */
  TILT: 38,
  /** Screen margins kept clear above the far wall and below the near touchline (fraction of half the height). */
  PAD_TOP: 0.13,
  PAD_BOTTOM: 0.09,
  /** What must stay in frame: this far outside the near touchline, and the far wall up to FAR_TOP metres. */
  NEAR_MARGIN: 0.5,
  FAR_MARGIN: 0.9,
  FAR_TOP: 1.6,
  /**
   * The camera pans along the court with the ball on a damped spring: stiffness, damping, the
   * hardest it may speed up (m/s^2, so a shot does not yank the picture) and velocity lead (s).
   */
  FOLLOW_SPRING: 46,
  FOLLOW_DAMP: 13.6,
  FOLLOW_ACCEL: 25,
  FOLLOW_LEAD: 0.25,
  /** The near corner stays this far inside the frame at full pan. */
  CORNER_MARGIN: 0.5,
  /** Opening sweep from a low corner to the match camera, seconds. */
  INTRO_TIME: 2.6,
  /** Rig turn smoothing, 1/s. The simulation turns players smoothly already; this hides its steps. */
  TURN_RATE: 32,
  /** The ball leaves on the tick of the press: the boot meets it this much later. */
  CONTACT_IN: 0.04,
  /** An overhead kick needs a moment longer to get the boot up there. */
  OVERHEAD_CONTACT_IN: 0.1,
  /** Seconds the arm stays up for a call. */
  CALL_TIME: 0.9,
  /** On the run the dribbled ball is drawn this much further ahead, clear of the boots. */
  BALL_AHEAD: 0.14,
  FOG_NEAR: 55,
  FOG_FAR: 210,
} as const;

/** Brightness of the control markers (linear, before tone mapping). Bloom starts at 1.5. */
const MARKER_LEVEL = 1.2;

/** Where each venue's opening shot starts, relative to the pitch: [x in half lengths, height, z beyond the near touchline]. */
const INTRO_POSE: Record<VenueId, [number, number, number]> = {
  kampungCourt: [-0.7, 2.6, 9],
  rooftopCage: [-0.85, 4.2, 11],
  schoolField: [0.6, 2.4, 10],
  rivalTurf: [-0.75, 2.2, 9],
  park: [0.7, 2.8, 10],
};

export interface MatchView {
  /** Remember the current sim state. Call right before every sim.step(). */
  snapshot(): void;
  /** React to one simulation event (animations). */
  onEvent(e: SimEvent): void;
  /**
   * Draw the current state. alpha is how far (0..1) the frame is past the last sim step.
   * controlled / passTarget are indices into world.players, or -1.
   */
  update(dt: number, alpha: number, controlled: number, passTarget: number): void;
  /** Start the opening camera sweep. */
  playIntro(): void;
  dispose(): void;
}

export interface KitColors {
  home: number;
  away: number;
}

export function createMatchView(
  ctx: GameContext,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  setup: MatchSetup,
  sim: MatchSim,
  kits: KitColors,
): MatchView {
  const world = sim.world;
  const pitch = world.pitch;
  const players = world.players;
  const n = players.length;
  const hl = pitch.halfLength;
  const hw = pitch.halfWidth;

  /* ---------------- sky, lights, venue, goals ---------------- */

  setupSky(scene, setup.sky, VIEW.FOG_NEAR, VIEW.FOG_FAR);
  const lights: LightRig = addLights(scene, { preset: setup.sky, shadowRadius: hl + 4, shadows: true });
  lights.setFocus(0, 0);

  // The venue knows the time of day: its lamps, signs and windows are lit from evening on.
  const venue = buildVenue(setup.venue, pitch, TUNE.GOAL_DEPTH, setup.sky);
  scene.add(venue.group);
  const water = venue.water;

  const goals: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const goal = ctx.art.createGoal(pitch.goalHalfWidth * 2, pitch.goalHeight, TUNE.GOAL_DEPTH, venue.goalColor);
    goal.position.set(s * hl, 0, 0);
    // The mouth faces +X as built: that suits the goal on the -X line. Turn the other one round.
    goal.rotation.y = s > 0 ? Math.PI : 0;
    scene.add(goal);
    goals.push(goal);
  }

  /* ---------------- players and ball ---------------- */

  const rigs: CharacterRig[] = [];
  const ringColor: number[] = [];
  const members = [setup.home.members, setup.away.members];
  for (let i = 0; i < n; i++) {
    const p = players[i];
    const member = members[p.team][p.slot];
    const kit = p.team === 0 ? kits.home : kits.away;
    const look: CharacterLook = { ...member.look, kitColor: kit, outfit: 'kit' };
    const rig = ctx.art.createCharacter(look);
    rig.root.position.set(p.x, 0, p.z);
    rig.root.rotation.y = p.facing;
    rig.setState('idle');
    rig.setRing(kit);
    scene.add(rig.root);
    rigs.push(rig);
    ringColor.push(kit);
  }

  const ballRig: BallRig = ctx.art.createBall();
  ballRig.root.position.set(world.ball.x, world.ball.y, world.ball.z);
  scene.add(ballRig.root);

  // Our own markers give off their own light, so they read the same in sun, in shadow and at
  // night, and on low quality. The frame is tone-mapped (ACES), which dulls a plain unlit
  // colour, so they sit a little above 1: bright, but under the bloom threshold (1.5), because
  // a halo round the feet would hide the ball.
  const marker = (color: number, opacity = 1): THREE.Material =>
    mat(0x000000, { emissive: color, emissiveIntensity: MARKER_LEVEL, surface: 'plain', roughness: 1, metalness: 0, transparent: opacity < 1, opacity });
  const markers = new THREE.Group();
  markers.name = 'match:markers';
  scene.add(markers);
  const flat = (g: THREE.BufferGeometry): THREE.BufferGeometry => g.rotateX(-Math.PI / 2);

  // No ball shadow here: the ball rig from the art department carries its own.

  /** Bright ring under the player the user drives. */
  const youRing = new THREE.Mesh(flat(new THREE.RingGeometry(0.5, 0.68, 28)), marker(PALETTE.kunyit));
  /** ...and an arrow over their head. */
  const youArrow = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.32, 4), marker(PALETTE.kunyit));
  youArrow.rotation.x = Math.PI;
  /** Thin ring under the teammate a pass would go to. */
  const passRing = new THREE.Mesh(flat(new THREE.RingGeometry(0.46, 0.54, 24)), marker(PALETTE.cream, 0.85));
  youRing.visible = false;
  youArrow.visible = false;
  passRing.visible = false;
  markers.add(youRing, youArrow, passRing);

  /* ---------------- interpolation state ---------------- */

  const prevX = new Float32Array(n);
  const prevZ = new Float32Array(n);
  const yaw = new Float32Array(n);
  const drawX = new Float32Array(n);
  const drawZ = new Float32Array(n);
  const loop: (AnimState | null)[] = new Array<AnimState | null>(n).fill(null);
  /**
   * Floats that change every frame live in one object, not in closure variables: V8
   * allocates a new heap number on every write to a captured `let` that holds a float.
   */
  const f = {
    prevBallX: world.ball.x + 0.5,
    prevBallY: world.ball.y + 0.5,
    prevBallZ: world.ball.z + 0.5,
    lastBallX: world.ball.x + 0.5,
    lastBallZ: world.ball.z + 0.5,
    clock: 0.5,
    camX: 0.5,
    camV: 0.5,
    introT: -0.5,
    ballAhead: 0.5,
    ballAheadX: 0.5,
    ballAheadZ: 0.5,
  };
  f.camV = 0;
  f.ballAhead = 0;
  f.ballAheadX = 0;
  f.ballAheadZ = 0;
  f.prevBallX = world.ball.x;
  f.prevBallY = world.ball.y;
  f.prevBallZ = world.ball.z;
  f.lastBallX = world.ball.x;
  f.lastBallZ = world.ball.z;
  f.clock = 0;
  f.camX = 0;
  f.introT = -1;
  let skipBlend = true;
  /** Reused for every clip: playOnce reads it at once. */
  const clip: { side: -1 | 0 | 1; contactIn: number | undefined; duration: number | undefined } = { side: 0, contactIn: undefined, duration: undefined };
  function opts(side: number, contactIn?: number, duration?: number): ClipOptions {
    clip.side = side > 0 ? 1 : side < 0 ? -1 : 0;
    clip.contactIn = contactIn;
    clip.duration = duration;
    return clip;
  }
  let shownControlled = -1;
  /** Team celebrating right now (goal or full time), or -1. */
  let cheering = -1;

  for (let i = 0; i < n; i++) {
    prevX[i] = players[i].x;
    prevZ[i] = players[i].z;
    yaw[i] = players[i].facing;
  }

  /* ---------------- camera ---------------- */

  const tilt = (VIEW.TILT * Math.PI) / 180;
  const halfFov = (VIEW.FOV * Math.PI) / 360;
  // Place the camera so the near touchline sits just above the bottom of the screen and the
  // far wall just below the top. The vertical field of view is fixed, so this holds at any aspect.
  const rayNear = Math.tan(tilt + Math.atan((1 - VIEW.PAD_BOTTOM) * Math.tan(halfFov)));
  const rayFar = Math.tan(tilt - Math.atan((1 - VIEW.PAD_TOP) * Math.tan(halfFov)));
  const camDist = (VIEW.FAR_TOP + (hw + VIEW.NEAR_MARGIN) * rayNear + (hw + VIEW.FAR_MARGIN) * rayFar) / (rayNear - rayFar);
  const camHeight = (camDist - hw - VIEW.NEAR_MARGIN) * rayNear;
  /** Distance along the view axis from the camera to the near touchline. */
  const nearDepth = (camDist - hw) * Math.cos(tilt) + camHeight * Math.sin(tilt);
  /** Where the view axis meets the ground, as a z coordinate. */
  const lookZ = camDist - camHeight / Math.tan(tilt);

  camera.fov = VIEW.FOV;
  camera.near = 1;
  camera.far = 420;
  camera.updateProjectionMatrix();

  const introPose = INTRO_POSE[setup.venue] ?? INTRO_POSE.kampungCourt;
  const introFromX = introPose[0] * hl;
  const introFromY = introPose[1];
  const introFromZ = hw + introPose[2];
  const introLookX = -introPose[0] * hl * 0.25;
  const introLookY = 1.6;
  const introLookZ = -hw * 0.6;

  function panLimit(): number {
    const halfSeen = nearDepth * Math.tan(halfFov) * Math.max(0.5, ctx.engine.aspect);
    return Math.max(0, hl + VIEW.CORNER_MARGIN - halfSeen);
  }

  function placeCamera(dt: number): void {
    const ball = world.ball;
    const limit = panLimit();
    // Pan in proportion to where the ball is along the court: it can never leave the frame,
    // and the camera moves as little as it can.
    const want = clamp(((ball.x + ball.vx * VIEW.FOLLOW_LEAD) / hl) * limit, -limit, limit);
    if (skipBlend) {
      f.camX = clamp(f.camX, -limit, limit);
      f.camV = 0;
    }
    const step = Math.min(dt, 0.05);
    f.camV += clamp(VIEW.FOLLOW_SPRING * (want - f.camX) - VIEW.FOLLOW_DAMP * f.camV, -VIEW.FOLLOW_ACCEL, VIEW.FOLLOW_ACCEL) * step;
    f.camX += f.camV * step;

    if (f.introT < 0) {
      // Not started yet: hold the opening frame.
      camera.position.set(introFromX, introFromY, introFromZ);
      camera.lookAt(introLookX, introLookY, introLookZ);
      return;
    }
    if (f.introT < VIEW.INTRO_TIME) {
      f.introT += dt;
      const t = clamp(f.introT / VIEW.INTRO_TIME, 0, 1);
      const k = t * t * (3 - 2 * t);
      camera.position.set(lerp(introFromX, f.camX, k), lerp(introFromY, camHeight, k), lerp(introFromZ, camDist, k));
      camera.lookAt(lerp(introLookX, f.camX, k), lerp(introLookY, 0, k), lerp(introLookZ, lookZ, k));
      if (t < 1) return;
    }
    camera.position.set(f.camX, camHeight, camDist);
    camera.rotation.set(-tilt, 0, 0);
  }

  // Until the intro starts, hold its first frame.
  camera.position.set(introFromX, introFromY, introFromZ);
  camera.lookAt(introLookX, introLookY, introLookZ);

  /* ---------------- helpers ---------------- */

  function setLoop(i: number, state: AnimState): void {
    if (loop[i] === state) return;
    loop[i] = state;
    rigs[i].setState(state);
  }

  function showControlled(index: number): void {
    if (index === shownControlled) return;
    if (shownControlled >= 0) rigs[shownControlled].setRing(ringColor[shownControlled]);
    shownControlled = index;
    if (index >= 0) rigs[index].setRing(null);
    youRing.visible = index >= 0;
    youArrow.visible = index >= 0;
  }

  return {
    snapshot() {
      for (let i = 0; i < n; i++) {
        prevX[i] = players[i].x;
        prevZ[i] = players[i].z;
      }
      f.prevBallX = world.ball.x;
      f.prevBallY = world.ball.y;
      f.prevBallZ = world.ball.z;
    },

    onEvent(e) {
      const rig = e.player >= 0 ? rigs[e.player] : null;
      switch (e.type) {
        case 'kickoff':
          // Everyone was moved to a kickoff spot: do not draw them sliding there.
          skipBlend = true;
          cheering = -1;
          break;
        case 'pass':
          rig?.playOnce('pass', undefined, opts(0, VIEW.CONTACT_IN));
          break;
        case 'shot':
          // The power shot has been winding up since the skill began.
          if (e.trick === 'overhead') rig?.playOnce('overhead', undefined, opts(0, VIEW.OVERHEAD_CONTACT_IN));
          else if (e.skill !== 'powershot') rig?.playOnce(e.trick ?? 'kick', undefined, opts(0, VIEW.CONTACT_IN));
          break;
        case 'tackle':
          rig?.playOnce('tackle');
          break;
        case 'tackleMiss':
          // Beaten by the carrier: down they go. Thin air is only a stumble.
          if (e.other >= 0) rig?.playOnce('fall');
          break;
        case 'stun':
          if (e.value >= 1) rig?.playOnce('fall');
          else {
            // Sent the wrong way: the weight goes to the side away from where the trick went.
            const by = e.other >= 0 ? players[e.other] : null;
            const me = players[e.player];
            const side = by ? (by.x - me.x) * Math.cos(me.facing) - (by.z - me.z) * Math.sin(me.facing) : 1;
            rig?.playOnce('stumble', undefined, opts(side > 0 ? -1 : 1));
          }
          break;
        case 'skill':
          if (e.skill === 'powershot') rig?.playOnce('kick', undefined, opts(0, TUNE.POWERSHOT_WINDUP));
          else if (e.skill !== null && e.skill !== 'curveshot') rig?.playOnce(e.skill, undefined, opts(players[e.player].skillSide));
          break;
        case 'nutmeg':
          rig?.playOnce('nutmeg', undefined, opts(players[e.player].skillSide, VIEW.CONTACT_IN));
          if (e.other >= 0) rigs[e.other].playOnce('nutmegged');
          break;
        case 'airbeat':
          rig?.playOnce('airbeat', undefined, opts(players[e.player].skillSide, VIEW.CONTACT_IN));
          if (e.other >= 0) rigs[e.other].playOnce('lobbed');
          break;
        case 'call':
          // The arm on the camera's side, or the head would hide it.
          rig?.playOnce('wave', undefined, opts(Math.sin(players[e.player].facing) < 0 ? 1 : -1, undefined, VIEW.CALL_TIME));
          break;
        case 'goal':
          cheering = e.team;
          rig?.playOnce('celebrate');
          break;
        case 'end':
          cheering = e.team;
          break;
        default:
          break;
      }
    },

    update(dt, alphaIn, controlled, passTarget) {
      f.clock += dt;
      const alpha = skipBlend ? 1 : clamp(alphaIn, 0, 1);
      const phase = world.phase;
      const partying = (phase === 'goal' || phase === 'ended') && cheering >= 0;
      const turn = damp(VIEW.TURN_RATE, dt);

      for (let i = 0; i < n; i++) {
        const p = players[i];
        const rig = rigs[i];
        rig.root.visible = !p.out;
        if (p.out) continue;
        const x = skipBlend ? p.x : lerp(prevX[i], p.x, alpha);
        const z = skipBlend ? p.z : lerp(prevZ[i], p.z, alpha);
        drawX[i] = x;
        drawZ[i] = z;
        rig.root.position.set(x, 0, z);

        // Celebrating players turn to the camera.
        const speed = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
        const face = partying && p.team === cheering && speed < 0.6 ? 0 : p.facing;
        if (skipBlend) yaw[i] = face;
        else yaw[i] += angleDelta(yaw[i], face) * turn;
        rig.root.rotation.y = yaw[i];

        // The rig finds its own gait from how far it has moved.
        setLoop(i, partying && speed < 1.2 ? (p.team === cheering ? 'cheer' : 'sad') : p.stance ? 'stance' : p.juggling ? 'keepup' : p.jockey ? 'jockey' : 'idle');
      }

      // Ball.
      const ball = world.ball;
      const owner = ball.owner >= 0 ? players[ball.owner] : null;
      const by = skipBlend ? ball.y : lerp(f.prevBallY, ball.y, alpha);
      let bx = skipBlend ? ball.x : lerp(f.prevBallX, ball.x, alpha);
      let bz = skipBlend ? ball.z : lerp(f.prevBallZ, ball.z, alpha);
      let ahead = 0;
      if (owner && owner.activeSkill === null && !owner.stance && !owner.juggling) {
        ahead = VIEW.BALL_AHEAD * Math.min(1, Math.sqrt(owner.vx * owner.vx + owner.vz * owner.vz) / 4);
        f.ballAheadX = Math.sin(owner.facing);
        f.ballAheadZ = Math.cos(owner.facing);
      }
      f.ballAhead = skipBlend ? ahead : lerp(f.ballAhead, ahead, damp(14, dt));
      bx = clamp(bx + f.ballAheadX * f.ballAhead, -Math.max(hl - BALL_RADIUS, Math.abs(bx)), Math.max(hl - BALL_RADIUS, Math.abs(bx)));
      bz = clamp(bz + f.ballAheadZ * f.ballAhead, -Math.max(hw - BALL_RADIUS, Math.abs(bz)), Math.max(hw - BALL_RADIUS, Math.abs(bz)));

      for (let i = 0; i < n; i++) {
        const p = players[i];
        if (p.out) continue;
        const mine = owner === p;
        rigs[i].setBall(bx, by, bz, mine ? 1 : 0, mine && !p.stance ? p.dribblePhase : -1);
        rigs[i].setPlanting(p.planting);
        rigs[i].update(dt);
      }
      ballRig.root.position.set(bx, by, bz);
      const rdx = bx - f.lastBallX;
      const rdz = bz - f.lastBallZ;
      if (rdx * rdx + rdz * rdz < 4) ballRig.roll(rdx, rdz);
      f.lastBallX = bx;
      f.lastBallZ = bz;

      // Who you are, and who a pass would find.
      showControlled(phase === 'ended' ? -1 : controlled);
      if (shownControlled >= 0) {
        const pulse = 1 + Math.sin(f.clock * 6) * 0.06;
        youRing.position.set(drawX[shownControlled], 0.03, drawZ[shownControlled]);
        youRing.scale.set(pulse, 1, pulse);
        youArrow.position.set(drawX[shownControlled], 2.2 + Math.sin(f.clock * 5) * 0.06, drawZ[shownControlled]);
        youArrow.rotation.y = f.clock * 2.4;
      }
      const showPass = passTarget >= 0 && passTarget < n && phase === 'play';
      passRing.visible = showPass;
      if (showPass) passRing.position.set(drawX[passTarget], 0.035, drawZ[passTarget]);

      // Ripples and caustics of the venue's drain, puddle or pond.
      for (let i = 0; i < water.length; i++) water[i].update(dt);

      placeCamera(dt);
      skipBlend = false;
    },

    playIntro() {
      f.introT = 0;
    },

    dispose() {
      for (const rig of rigs) {
        rig.root.removeFromParent();
        rig.dispose();
      }
      rigs.length = 0;
      ballRig.root.removeFromParent();
      ballRig.dispose();
      for (const goal of goals) disposeObject(goal);
      goals.length = 0;
      // Water first: each rig frees its own surface, then the rest of the venue goes.
      for (const rig of water) {
        rig.dispose();
        rig.root.removeFromParent();
      }
      water.length = 0;
      disposeObject(venue.group);
      disposeObject(markers);
      lights.dispose();
      scene.background = null;
      scene.fog = null;
    },
  };
}
