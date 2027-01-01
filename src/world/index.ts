/**
 * World department: the free-roam town of Taman Harmoni.
 *
 *   town.ts       the static town (built once, merged by material) and its colliders
 *   buildings.ts  terrace rows and shoplots
 *   props.ts      trees, cars, fences, street furniture
 *   signs.ts      the painted sign atlas
 *   surfaces.ts   what every palette colour is made of, and what casts a shadow
 *   water.ts      the park pond and the stream in the big monsoon drain
 *   batch.ts      geometry batcher      collide.ts  collision and camera rays
 *   player.ts     the user's character  camera.ts   third-person follow camera
 *   entities.ts   story characters and items
 *   ball.ts       the loose football    extras.ts   objective beacon, hidden old footballs
 */
import * as THREE from 'three';
import type { CharacterLook, GameContext, GameScene, RoamParams, Vec2, WorldEntity } from '../core/contracts';
import { profileToLook } from '../core/contracts';
import { addLights, clamp, setupSky } from '../core/gfx';
import { SPOTS } from '../data/locations';
import { LooseBall, type BallEvents } from './ball';
import { RoamCamera } from './camera';
import { Entities, type Ent } from './entities';
import { Beacon, OldBalls } from './extras';
import { RoamPlayer } from './player';
import { createSignMaterials, loadSignFont } from './signs';
import { BOUNDS, buildTown, type Town } from './town';
import { TownWater } from './water';

/** Used only if the scene is entered before a profile exists. */
const FALLBACK_LOOK: CharacterLook = {
  skinTone: 0xdba670,
  hairStyle: 'short',
  hairColor: 0x1c1c22,
  kitColor: 0xe23d28,
  shortsColor: 0x26263a,
};

/** The Kick button shows while the loose football is this close. */
const KICK_BUTTON_RANGE = 7;
/** If the story never settles an interaction, the town lets go of it after this long with no modal open. */
const INTERACT_TIMEOUT = 6;

export function createRoamScene(ctx: GameContext): GameScene<RoamParams> {
  const scene = new THREE.Scene();
  scene.name = 'roam';
  const camera = new THREE.PerspectiveCamera(58, ctx.engine.aspect, 0.25, 420);
  setupSky(scene, 'day', 70, 200);
  const lights = addLights(scene, { preset: 'day', shadowRadius: 26 });

  let town: Town | null = null;
  let beacon: Beacon | null = null;
  const player = new RoamPlayer();
  const cam = new RoamCamera(camera);
  const entities = new Entities(ctx, scene);
  const oldBalls = new OldBalls(ctx, scene);
  const ball = new LooseBall();
  const water = new TownWater(scene);

  /** True between enter() and exit(). */
  let active = false;
  /** Bumped on every enter and exit, so a promise from an earlier visit can tell it is stale. */
  let visit = 0;
  let storyDirty = false;
  /** The entity data the prompt on screen was made from (null = no prompt). */
  let prompted: WorldEntity | null = null;
  let interacting = false;
  let interactIdle = 0;
  let talkId: string | null = null;
  let kickShown: boolean | null = null;
  let saveTimer = 0;
  let focusX = Infinity;
  let focusZ = Infinity;

  // Story progress moved: refresh on the next frame (several events in one frame cost one refresh).
  ctx.events.on('story:changed', () => {
    if (active) storyDirty = true;
  });

  player.onStep = (speed) => {
    ctx.audio.play('step', { volume: speed > 5.6 ? 0.5 : 0.32, pitch: 0.92 + Math.random() * 0.16 });
  };

  const ballFx: BallEvents = {
    kick() {
      ctx.audio.play('kick');
      player.rig?.playOnce('kick', () => player.resetAnim());
    },
    touch() {
      ctx.audio.play('pass', { volume: 0.3, pitch: 1.25 });
    },
    bounce(speed) {
      ctx.audio.play('bounce', { volume: clamp(speed / 11, 0.12, 0.8) });
    },
    goal() {
      ctx.audio.play('goal', { volume: 0.7 });
      ctx.ui.toast('GOLLL! Right in the net.', 'good');
      if (player.speed < 0.6) player.rig?.playOnce('celebrate', () => player.resetAnim());
    },
  };

  function refreshObjective(): void {
    let target: Vec2 | null = null;
    try {
      target = ctx.story.getObjective()?.target ?? null;
    } catch (err) {
      console.error('[world] story.getObjective failed', err);
    }
    beacon?.setTarget(target);
  }

  function writePos(): void {
    const x = Math.round(player.x * 100) / 100;
    const z = Math.round(player.z * 100) / 100;
    const yaw = Math.round(player.yaw * 1000) / 1000;
    const rp = ctx.state.roamPos;
    if (rp) {
      rp.x = x;
      rp.z = z;
      rp.yaw = yaw;
    } else {
      ctx.state.roamPos = { x, z, yaw };
    }
  }

  /** Prompt text ("Talk · Pak Mat") and the verb on the interact button. */
  function showPrompt(e: Ent | null): void {
    // Entity data is a fresh object whenever the story changes it, so identity is enough
    // and nothing is built on the frames where the prompt stays the same.
    const d = e ? e.data : null;
    if (d === prompted) return;
    prompted = d;
    ctx.ui.setPrompt(d ? `${d.prompt} \u00b7 ${d.name}` : null);
    // An empty label puts the button's own default back.
    ctx.ui.configureButtons({ interact: { label: d ? d.prompt : '' } });
  }

  function endInteract(): void {
    interacting = false;
    interactIdle = 0;
    if (talkId) {
      const who = entities.find(talkId);
      if (who) entities.setTalking(who, false);
    }
    talkId = null;
  }

  function startInteract(e: Ent): void {
    const id = e.data.id;
    const token = visit;
    interacting = true;
    interactIdle = 0;
    talkId = id;
    entities.setTalking(e, true);

    let run: Promise<void>;
    try {
      run = Promise.resolve(ctx.story.interact(id));
    } catch (err) {
      run = Promise.reject(err);
    }
    run
      .catch((err) => console.error(`[world] story.interact("${id}") failed`, err))
      .then(() => {
        // The story may have started a match: by now this visit can be over and its rigs disposed.
        if (token !== visit || !active || talkId !== id) return;
        endInteract();
      });
  }

  return {
    id: 'roam',
    scene,
    camera,

    async enter(params: RoamParams): Promise<void> {
      visit++;

      /* The static town is built on the first visit and kept. */
      if (!town) {
        await loadSignFont();
        town = buildTown((w, h, d, c) => ctx.art.createGoal(w, h, d, c), createSignMaterials());
        scene.add(town.group);
      }
      if (!beacon) {
        beacon = new Beacon();
        scene.add(beacon.root);
      }
      const world = town.world;

      /* The player. */
      const look = ctx.state.profile ? profileToLook(ctx.state.profile) : FALLBACK_LOOK;
      player.rig = ctx.art.createCharacter(look);
      scene.add(player.rig.root);
      let pace = 40;
      try {
        pace = ctx.progression.effectiveAttributes().pace;
      } catch {
        // The default pace is fine.
      }
      const p = clamp(pace / 99, 0, 1);
      player.runSpeed = 4.7 + p * 0.9;
      player.sprintSpeed = 6.6 + p * 1.7;

      const home = SPOTS.home_door;
      const saved = ctx.state.roamPos;
      const want = params?.spawn ?? 'saved';
      if (want === 'saved') {
        const usable =
          saved !== null &&
          Number.isFinite(saved.x) &&
          Number.isFinite(saved.z) &&
          Number.isFinite(saved.yaw) &&
          saved.x >= BOUNDS.x0 &&
          saved.x <= BOUNDS.x1 &&
          saved.z >= BOUNDS.z0 &&
          saved.z <= BOUNDS.z1;
        if (usable && saved) {
          player.place(saved.x, saved.z, saved.yaw);
          // A save from an older town layout can sit inside something that is solid now.
          if (!player.settle(world)) player.place(home.x, home.z, home.yaw);
        } else {
          player.place(home.x, home.z, home.yaw);
        }
      } else {
        const s = SPOTS[want] ?? home;
        player.place(s.x, s.z, s.yaw);
      }
      writePos();

      /* Everything that lives for one visit. */
      entities.sync();
      oldBalls.spawn();
      try {
        ball.rig = ctx.art.createBall();
        scene.add(ball.rig.root);
      } catch (err) {
        console.error('[world] could not build the loose football', err);
        ball.rig = null;
      }
      ball.reset();
      water.spawn();
      refreshObjective();

      cam.snap(player.x, player.z, player.yaw, world, entities.blockers);
      entities.update(0, player.x, player.z, camera.position.x, camera.position.z);
      oldBalls.update(0, player.x, player.z, camera.position.x, camera.position.z, false);
      focusX = player.x;
      focusZ = player.z;
      lights.setFocus(focusX, focusZ);

      storyDirty = false;
      prompted = null;
      interacting = false;
      interactIdle = 0;
      talkId = null;
      kickShown = null;
      saveTimer = 0;
      active = true;
    },

    exit(): void {
      if (active) writePos();
      active = false;
      visit++;

      entities.clear();
      oldBalls.dispose();
      water.dispose();
      if (ball.rig) {
        ball.rig.root.removeFromParent();
        ball.rig.dispose();
        ball.rig = null;
      }
      if (player.rig) {
        player.rig.root.removeFromParent();
        player.rig.dispose();
        player.rig = null;
      }
      beacon?.setTarget(null);

      // The button labels set here need no undoing: main calls showHud('none') after exit(),
      // and that puts every button back to its default.
      interacting = false;
      talkId = null;
      prompted = null;
      kickShown = null;
      storyDirty = false;
    },

    update(dt: number): void {
      if (!active || !town) return;
      const world = town.world;
      const input = ctx.input;
      const blocking = ctx.ui.isBlocking();

      if (storyDirty) {
        storyDirty = false;
        entities.sync();
        refreshObjective();
      }

      /* Player and camera. While a modal is open the player stands idle and the camera holds. */
      if (talkId && blocking) {
        const who = entities.find(talkId);
        if (who) player.faceToward(who.data.x, who.data.z, dt);
      }
      player.update(
        dt,
        input.moveX,
        input.moveY,
        input.button('sprint').down,
        cam.yaw,
        world,
        entities.blockers,
        blocking,
      );
      cam.update(
        dt,
        player.x,
        player.z,
        player.yaw,
        blocking ? 0 : player.speed,
        blocking ? 0 : input.lookX,
        world,
        entities.blockers,
      );
      const cx = camera.position.x;
      const cz = camera.position.z;

      /* Town life. */
      const near = entities.update(dt, player.x, player.z, cx, cz);
      oldBalls.update(dt, player.x, player.z, cx, cz, !blocking);
      water.update(dt, cx, cz);
      if (!blocking) {
        ball.update(dt, player, input.button('shoot').pressed, world, town.goals, entities.blockers, ballFx);
      }
      beacon?.update(dt, player.x, player.z);

      /* Interact prompt. */
      if (interacting) {
        // Safety net: a story flow that never resolves must not lock the town for good.
        interactIdle = blocking ? 0 : interactIdle + dt;
        if (interactIdle > INTERACT_TIMEOUT) {
          console.warn(`[world] story.interact("${talkId}") did not settle; releasing it`);
          endInteract();
        }
      }
      const target = !blocking && !interacting ? near : null;
      showPrompt(target);
      if (target && input.button('interact').pressed) {
        showPrompt(null);
        startInteract(target);
      }

      /* The Kick button only shows near the loose football. */
      const nearBall = ball.rig !== null && ball.distanceTo(player.x, player.z) < KICK_BUTTON_RANGE;
      if (nearBall !== kickShown) {
        kickShown = nearBall;
        ctx.ui.configureButtons({ shoot: { visible: nearBall, label: 'Kick' } });
      }

      /* Keep the shadowed square on the player. */
      const fdx = player.x - focusX;
      const fdz = player.z - focusZ;
      if (fdx * fdx + fdz * fdz > 0.36) {
        focusX = player.x;
        focusZ = player.z;
        lights.setFocus(focusX, focusZ);
      }

      /* Remember where we are. */
      saveTimer += dt;
      if (saveTimer > 0.5) {
        saveTimer = 0;
        writePos();
      }
    },
  };
}
