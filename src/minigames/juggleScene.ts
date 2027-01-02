/**
 * "Timang": keep the ball up in the park. Scene id 'juggle'.
 * The rules live in rules/juggle.ts. This file draws them and adds the feel.
 *
 * Layout: the player stands at the origin facing +z, toward the camera, and
 * steps left and right along x. The ball moves in the x/y plane just in front.
 */
import * as THREE from 'three';
import type { AnimState, BallRig, CharacterRig, GameContext, GameScene, MinigameParams, SkyPreset } from '../core/contracts';
import { PALETTE, type LightRig, addLights, clamp, damp, disposeObject, lerp, setupSky } from '../core/gfx';
import { LEVEL, Popups, Pulses, Shake, Sparks, setLevel } from './fx';
import { buildJugglePark } from './park';
import { type JuggleEvent, JuggleGame } from './rules/juggle';
import { HudSync, KICK_NOW, attributeOf, banner, playerLook, reportResult } from './shared';

const TITLE = 'Timang';
const SKY: SkyPreset = 'evening';
const KICK_LABEL = 'Kick';
const DEFAULT_LABEL = 'Shoot';

/** The ball is played this far in front of the player. */
const BALL_Z = 0.42;
const CAM_FOV = 40;
const CAM_DIST = 7.4;
const CAM_HEIGHT = 2.0;
const LOOK_Y = 1.5;
/** The approach ring starts closing this long before the sweet moment. */
const APPROACH_TIME = 0.6;
/** Seconds the ball bounces away before the result is shown. */
const END_DELAY = 1.5;

/** The approach ring: pale while it closes, lit up green in the sweet moment, red when late. */
const RING_WAIT = setLevel(new THREE.Color(), PALETTE.white, LEVEL.bright);
const RING_SWEET = setLevel(new THREE.Color(), PALETTE.pandan, LEVEL.halo);
const RING_LATE = setLevel(new THREE.Color(), PALETTE.sambal, LEVEL.bright);

const HINT_START = 'Tap KICK to flick the ball up.';
const HINT_PLAY = 'Tap KICK as the ring closes on the ball. Stick: step under it.';
const HINT_GOAL = 'Goal reached! Keep going for a record.';

interface Live {
  params: MinigameParams;
  goal: number | null;
  /** Best score before this run. */
  best: number;
  game: JuggleGame;
  rig: CharacterRig;
  ball: BallRig;
  /** Scale the art department gave the ball. Pops multiply it. */
  ballScale: number;
  park: THREE.Group;
  lights: LightRig;
  props: THREE.Group;
  approach: THREE.Mesh;
  approachMat: THREE.MeshBasicMaterial;
  sparks: Sparks;
  pulses: Pulses;
  popups: Popups;
  shake: Shake;
  hud: HudSync;

  anim: AnimState;
  ringColor: number | null;
  yaw: number;
  camX: number;
  /** Seconds of slow motion left. */
  slow: number;
  /** 0..1 squash-and-pop of the ball after a touch. */
  pop: number;
  endTimer: number;
  finished: boolean;
  firstFrame: boolean;
  goalReached: boolean;
  recordShown: boolean;
  /** Seconds left before a temporary hint goes away. */
  hintTimer: number;
}

export function createJuggleScene(ctx: GameContext): GameScene<MinigameParams> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAM_FOV, 16 / 9, 0.5, 260);
  camera.position.set(0, CAM_HEIGHT, CAM_DIST);
  camera.lookAt(0, LOOK_Y, 0);

  let live: Live | null = null;

  ctx.events.on('minigame:quit', () => {
    if (live && !live.finished) finish(true);
  });

  function finish(quit: boolean): void {
    const L = live;
    if (!L || L.finished) return;
    L.finished = true;
    reportResult(ctx, 'juggle', L.params, L.game.count, quit);
  }

  function applyButtons(): void {
    ctx.ui.configureButtons({ shoot: { label: KICK_LABEL, visible: true, enabled: true, cooldown: 0 } });
  }

  function enter(params: MinigameParams): void {
    if (live) exit();
    const goal = params.goal ?? null;

    setupSky(scene, SKY, 45, 170);
    const lights = addLights(scene, { preset: SKY, shadowRadius: 15 });
    lights.setFocus(0, -3);

    const park = buildJugglePark(SKY);
    scene.add(park);

    const rig = ctx.art.createCharacter(playerLook(ctx));
    rig.setState('idle');
    rig.setRing(PALETTE.kunyit);
    scene.add(rig.root);
    const ball = ctx.art.createBall();
    scene.add(ball.root);

    const game = new JuggleGame({ dribbling: attributeOf(ctx, 'dribbling'), rng: Math.random });

    // No ball shadow here: the ball rig from the art department carries its own.
    const props = new THREE.Group();
    const r = game.cfg.groundY;
    const approachMat = new THREE.MeshBasicMaterial({ color: RING_WAIT, transparent: true, opacity: 0, depthWrite: false });
    const approach = new THREE.Mesh(new THREE.RingGeometry(r * 1.18, r * 1.42, 32), approachMat);
    approach.visible = false;
    approach.renderOrder = 4;
    props.add(approach);
    scene.add(props);

    const sparks = new Sparks(56);
    const pulses = new Pulses(5);
    const popups = new Popups(6);
    scene.add(sparks.mesh, pulses.group, popups.group);

    const hud = new HudSync(ctx, params.title ?? TITLE, goal);
    hud.set('hint', HINT_START);

    live = {
      params,
      goal,
      best: ctx.state.records.bestJuggle,
      game,
      rig,
      ball,
      ballScale: ball.root.scale.x,
      park,
      lights,
      props,
      approach,
      approachMat,
      sparks,
      pulses,
      popups,
      shake: new Shake(),
      hud,
      anim: 'idle',
      ringColor: PALETTE.kunyit,
      yaw: 0,
      camX: 0,
      slow: 0,
      pop: 0,
      endTimer: END_DELAY,
      finished: false,
      firstFrame: true,
      goalReached: false,
      recordShown: false,
      hintTimer: 0,
    };

    applyButtons();
    hud.flush();
    draw(live, 0);
  }

  function exit(): void {
    const L = live;
    if (!L) return;
    live = null;
    ctx.ui.configureButtons({ shoot: { label: DEFAULT_LABEL } });
    L.rig.dispose();
    L.rig.root.removeFromParent();
    L.ball.dispose();
    L.ball.root.removeFromParent();
    L.sparks.dispose();
    L.pulses.dispose();
    L.popups.dispose();
    disposeObject(L.props);
    disposeObject(L.park);
    L.lights.dispose();
    scene.background = null;
    scene.fog = null;
  }

  function setAnim(L: Live, state: AnimState): void {
    if (L.anim === state) return;
    L.anim = state;
    L.rig.setState(state);
  }

  function setRing(L: Live, color: number | null): void {
    if (L.ringColor === color) return;
    L.ringColor = color;
    L.rig.setRing(color);
  }

  function onEvent(L: Live, e: JuggleEvent): void {
    const g = L.game;
    switch (e.type) {
      case 'serve':
        L.rig.playOnce('kick', undefined, KICK_NOW);
        ctx.audio.play('kick', { pitch: 0.95 });
        L.pop = 0.7;
        L.sparks.burst(e.x, e.y, BALL_Z, PALETTE.white, 6, 2.2, 0.05, 0.2, undefined, LEVEL.bright);
        L.hud.set('hint', HINT_PLAY);
        break;

      case 'touch': {
        L.rig.playOnce('kick', undefined, KICK_NOW);
        L.pop = 1;
        L.hud.set('score', e.count);
        const labelY = e.y + 0.55;
        if (e.tier === 'perfect') {
          ctx.audio.play('kick', { pitch: 1 + Math.min(e.count, 30) * 0.012 });
          ctx.audio.play('perfect', { volume: 0.8, pitch: 1 + Math.min(e.perfectStreak, 8) * 0.04 });
          L.sparks.burst(e.x, e.y, BALL_Z, PALETTE.kunyit, 12, 3.4, 0.07, 0.25);
          L.pulses.fire(e.x, e.y, BALL_Z, PALETTE.kunyit, 0.25, 0.95, 0.32);
          L.popups.show(e.perfectStreak >= 2 ? `PERFECT x${e.perfectStreak}` : 'PERFECT', e.x, labelY, BALL_Z, PALETTE.kunyit, 0.5);
          L.slow = 0.07;
          L.shake.kick(0.12);
          if (e.perfectStreak >= 5 && e.perfectStreak % 5 === 0) banner(ctx, `PERFECT x${e.perfectStreak}`, 'Silky touch!', 0.9);
        } else if (e.tier === 'good') {
          ctx.audio.play('kick', { pitch: 0.96 + Math.min(e.count, 30) * 0.01 });
          // Under the bloom threshold, so a perfect touch stands out from a good one.
          L.sparks.burst(e.x, e.y, BALL_Z, PALETTE.white, 6, 2.4, 0.05, 0.25, undefined, LEVEL.bright);
          L.pulses.fire(e.x, e.y, BALL_Z, PALETTE.white, 0.22, 0.6, 0.25, false, LEVEL.bright);
          L.popups.show('GOOD', e.x, labelY, BALL_Z, PALETTE.cream, 0.36, 0.6, 0.45);
        } else {
          ctx.audio.play('kick', { pitch: 0.78, volume: 0.9 });
          L.sparks.burst(e.x, e.y, BALL_Z, PALETTE.sambal, 8, 3, 0.06, 0.25, undefined, LEVEL.bright);
          L.popups.show(e.offside ? 'STRETCH!' : e.early ? 'EARLY!' : 'LATE!', e.x, labelY, BALL_Z, PALETTE.sambal, 0.42);
          L.shake.kick(0.3);
        }

        if (L.goal !== null && !L.goalReached && e.count >= L.goal) {
          L.goalReached = true;
          ctx.audio.play('success');
          banner(ctx, 'GOAL REACHED!', 'Keep going for a record', 1.2);
          L.hud.set('hint', HINT_GOAL);
          L.hintTimer = 4;
          L.pulses.fire(g.playerX, 0.05, 0, PALETTE.pandan, 0.5, 3.2, 0.6, true);
        } else if (!L.recordShown && L.best > 0 && e.count > L.best) {
          L.recordShown = true;
          ctx.audio.play('collect');
          L.popups.show('NEW BEST!', g.playerX, 2.45, 0, PALETTE.pandan, 0.55, 1.2, 0.5);
        } else if (e.count % 10 === 0) {
          L.popups.show(`${e.count}!`, g.playerX, 2.45, 0, PALETTE.cream, 0.7, 1, 0.5);
          ctx.audio.play('xp', { volume: 0.7 });
        }
        if (e.count === 3 && !L.goalReached) L.hud.set('hint', null);
        break;
      }

      case 'whiff':
        L.rig.playOnce('kick', undefined, KICK_NOW);
        ctx.audio.play('step', { pitch: 0.7 });
        L.popups.show(e.offside ? 'OUT OF REACH' : 'TOO SOON', g.playerX, 1.2, BALL_Z, PALETTE.concrete, 0.34, 0.6, 0.35);
        break;

      case 'drop': {
        // Free play has no pass or fail: a new best is the only thing worth a cheer.
        const passed = L.goal === null ? L.recordShown : e.count >= L.goal;
        ctx.audio.play('bounce');
        if (passed) ctx.audio.play('crowd_cheer', { volume: 0.8 });
        else if (L.goal !== null) ctx.audio.play('fail', { volume: 0.8 });
        else ctx.audio.play('whistle_end', { volume: 0.5 });
        L.pulses.fire(e.x, 0.05, BALL_Z, PALETTE.white, 0.2, 1.1, 0.4, true, LEVEL.bright);
        L.sparks.burst(e.x, 0.12, BALL_Z, PALETTE.tehTarik, 8, 2.2, 0.05, 0.6, undefined, LEVEL.matte);
        L.shake.kick(0.4);
        setRing(L, null);
        setAnim(L, passed ? 'cheer' : L.goal === null ? 'idle' : 'sad');
        if (passed) L.rig.playOnce('celebrate');
        L.approach.visible = false;
        L.hud.set('hint', null);
        L.hud.set('combo', null);
        L.endTimer = END_DELAY;
        break;
      }

      case 'bounce':
        ctx.audio.play('bounce', { volume: 0.5, pitch: 1.15 });
        break;
    }
  }

  /** Place everything for the current state. `dt` only drives smoothing. */
  function draw(L: Live, dt: number): void {
    const g = L.game;
    const c = g.cfg;

    // Player.
    const lean = g.phase === 'dropped' ? 0 : clamp(g.playerV / c.moveSpeed, -1, 1) * 0.55;
    L.yaw = lerp(L.yaw, lean, damp(10, dt));
    L.rig.root.position.set(g.playerX, 0, 0);
    L.rig.root.rotation.y = L.yaw;

    if (g.phase === 'ready') {
      setAnim(L, Math.abs(g.playerV) > 0.7 ? 'walk' : 'idle');
    } else if (g.phase === 'play') {
      const speed = Math.abs(g.playerV);
      // Standing, every touch is a kick of its own, timed by the thumb: no juggling loop.
      if (L.anim === 'run') {
        if (speed < 0.35) setAnim(L, 'idle');
      } else if (speed > 0.9) {
        setAnim(L, 'run');
      } else {
        setAnim(L, 'idle');
      }
      // Ground ring: green when the player is under the ball.
      const off = Math.abs(g.landingX() - g.playerX);
      setRing(L, off <= c.reachX * 0.45 ? PALETTE.pandan : off <= c.reachX ? PALETTE.kunyit : PALETTE.sambal);
    }

    // Ball.
    L.ball.root.position.set(g.ballX, g.ballY, BALL_Z);
    L.ball.root.scale.setScalar(L.ballScale * (1 + 0.28 * L.pop));

    // Approach ring: it closes onto the ball at the sweet moment.
    if (g.phase === 'play') {
      const tts = g.timeToSweet();
      if (tts > APPROACH_TIME) {
        L.approach.visible = false;
      } else {
        const u = tts > 0 ? tts / APPROACH_TIME : 0;
        const early = g.ballY >= c.sweetY;
        const et = early ? (g.ballY - c.sweetY) / (c.reachTop - c.sweetY) : (c.sweetY - g.ballY) / (c.sweetY - c.groundY);
        const inBand = et <= g.perfectRadius && g.kickable();
        L.approach.visible = true;
        L.approach.position.set(g.ballX, g.ballY, BALL_Z + 0.02);
        L.approach.scale.setScalar((1 + u * 1.9) * (inBand ? 1.12 : 1));
        L.approachMat.color.copy(inBand ? RING_SWEET : tts <= 0 ? RING_LATE : RING_WAIT);
        L.approachMat.opacity = inBand ? 1 : 0.3 + 0.7 * (1 - u);
      }
    } else {
      L.approach.visible = false;
    }

    // Camera: follows the player softly and pulls back on narrow screens.
    const aspect = ctx.engine.aspect;
    const dist = CAM_DIST * Math.max(1, 1.6 / aspect);
    L.camX = lerp(L.camX, g.playerX * 0.7, damp(3.5, dt));
    camera.position.set(L.camX, CAM_HEIGHT, dist);
    L.shake.apply(camera);
    camera.lookAt(L.camX, LOOK_Y, 0);
  }

  function update(dt: number): void {
    const L = live;
    if (!L) return;

    if (L.firstFrame) {
      // Main shows the HUD after enter(), so set it up again once it exists.
      L.firstFrame = false;
      applyButtons();
      L.hud.touch();
    }

    const g = L.game;
    let simDt = 0;
    if (!L.finished && !ctx.ui.isBlocking()) {
      simDt = dt;
      if (L.slow > 0) {
        L.slow -= dt;
        simDt = dt * 0.2;
      }
      g.update(simDt, ctx.input.moveX, ctx.input.button('shoot').pressed);
      for (let i = 0; i < g.eventCount; i++) onEvent(L, g.events[i]);

      if (g.phase === 'play') {
        L.hud.set('combo', g.perfectStreak >= 2 ? g.perfectStreak : null);
        if (L.hintTimer > 0) {
          L.hintTimer -= dt;
          if (L.hintTimer <= 0) L.hud.set('hint', null);
        }
      } else if (g.phase === 'dropped') {
        L.endTimer -= dt;
        if (L.endTimer <= 0) finish(false);
      }
      if (g.phase !== 'ready') L.ball.roll(g.ballVX * simDt * 1.6, -Math.abs(g.ballVY) * simDt * 0.35);
    }

    if (L.pop > 0) L.pop = Math.max(0, L.pop - dt * 6);
    L.rig.update(dt);
    L.shake.update(dt);
    L.sparks.update(dt);
    L.pulses.update(dt);
    L.popups.update(dt);
    draw(L, dt);
    L.hud.flush();
  }

  return { id: 'juggle', scene, camera, enter, exit, update };
}
