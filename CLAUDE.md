# Kaki Bola — team handbook

Kaki Bola is a 3D street-football career game for phones. You start as a nobody in a
Malaysian neighbourhood, roam the town, earn teammates, learn skill moves, win street
matches and get scouted by an academy. This build is chapter 1, the hometown.

The game is built by departments working in parallel. Each department owns one folder
and builds against shared contracts. Read this file, then `src/core/contracts.ts`, before
writing anything.

## The agreed design

- **Platform**: three.js r188 + TypeScript + Vite. Runs in a phone browser in landscape.
  Offline, single-player. It will be wrapped with Capacitor later, so no network requests
  at runtime and no CDN assets.
- **Look**: anime characters in real surroundings. See "The look" below. Geometry and every
  texture are generated in code. The characters are built by a module written in Blood. The game
  loads no model or texture files.
- **World**: Taman Harmoni, a fictional Malaysian neighbourhood: kampung court, mamak stall,
  park, a block of flats, school field, the rival crew's steel cage under a flyover.
  Third-person camera in free roam.
- **The player**: name, skin tone, hair, kit colour, position (striker, playmaker, defender).
- **Growth**: XP, levels, attribute points for pace, shooting, passing, dribbling, defending,
  stamina. A bonus for the attributes that match the position.
- **Skill moves**: drawn as patterns on the SKILL MOVE stick, all known moves at once, and they
  chain. Everyone starts with lane change, drag back and feint. Step-over, nutmeg, roulette, rainbow
  flick, power shot and curve shot are each taught by a character in the town, gated by a level
  and a small challenge. Patterns and names: `src/data/moves.ts`.
- **Nutmeg**: taught by Ijat. The stick lights up NUTMEG when a defender stands right, and a tap
  does it; up, then down also works. It waits up to 0.6 s for the moment, and costs nothing when
  nobody is there. Shut legs stop it. The AI uses it only in Panna Rules.
- **One-on-one** (after FIFA Street): open legs lose to the nutmeg, shut legs to the ball over the
  head, a ball in the air to a tackle when it is low. Everybody can do all of it from the start.
  - Flick up: swipe up on SPRINT. The ball stays up for a few touches. The joystick pushed at a
    defender sends it over their head, SHOOT is a volley, or an overhead kick with the back to goal,
    SPRINT lets it down. The FLICK tag lights up in front of shut legs.
  - Shut legs: PRESSURE held close to the carrier, goal-side. The joystick steers there. AI defenders
    do it too, and remember the last trick played on them (`SHUT_LEGS`, `SHUT_LEARNT` in `ai.ts`).
  - Fake shot: near goal, joystick pulled back, a tap on SHOOT. The button says FAKE.
  - Burst: let go of the street stance with the joystick pushed.
- **Style points**: every trick, and every opponent left behind with the ball kept, is called out and
  paid in XP after the match. Values: `src/data/style.ts`. The same thing again within 12 s is worth
  half. What counts as beating somebody: `BEAT_*` in `TUNE`.
- **Street rules**: Zul also runs Panna Rules (2v2, points for beating people wait in a bank until the
  side scores) and Last Man Standing (3v3, whoever scores walks off, the user last). Rules text:
  `src/data/rules.ts`. Story matches keep the ordinary rules.
- **Wall pass**: nobody has to learn it. Point the joystick at a wall under 3 m away with no teammate
  that way and Pass lights up WALL: the ball comes back off the wall about 3 m further on, behind
  an opponent in the way, and the passer runs to meet it. Defenders can cut it out. The AI never
  uses it.
- **Street stance**: hold the SKILL MOVE stick still on the ball. Low and side-on, sole on the ball,
  the joystick rolls it slowly, and a pattern drawn from there goes off at once. Tackles win less
  often against it for a moment, but the shield wears off within 2.5 s and then they win more often.
  Defenders come up to 1.6 m, wait and have a go. The AI never uses it.
- **Movement**: runs have weight (`TUNE.MOMENTUM` in `src/match/sim.ts`): speed builds over a few
  steps, a run bends into a turn, turning right round takes a planted foot. The rig owns the feet
  (`src/art/gait.ts`): it reads how far the character really moved, so feet stay where they land.
  Passes, shots, calls and skills are layers over the run (`src/art/clips.ts`), never a standing
  pose. `npx tsx scripts/match/slide.ts` measures how much planted feet slide: keep it under
  0.4 m/s.
  `npx tsx scripts/match/oneonone.ts` checks the one-on-one game and the street rules.
- **Teammates**: four named recruits, each earned through a challenge. Two start.
- **Matches**: 3v3, no goalkeeper, walls in play, no fouls, no offside. Sprint drains stamina.
  First to 5 goals or 4 minutes. Raised side camera. Controls follow the
  classic button layout of FIFA 14 mobile: joystick, Pass, Shoot, Skill Move, Sprint, with
  swipes on Pass and Shoot (`src/match/controls.ts`).
- **Control mode**: chosen before every match. "My player" (you drive only your character)
  or "whole team" (you drive whoever is on the ball).
- **Story**: lighthearted underdog story. A mentor (Uncle Raju), a rival crew (Geng Besi),
  three matches, a final, then the academy scout's invitation.
- **Side activities**: juggling, target shooting, ten hidden old footballs, pickup games in three rule sets.
- **Sound**: effects generated in code. No music, no audio files.
- **Language**: English dialogue with light Malay slang.
- **Tone**: warm, funny, hopeful. The player should feel their character growing.

## The look

The owner asked for an anime style with real surroundings, and named the techniques. Think
of an anime film: cel-shaded people in front of richly detailed, believable backgrounds.

- **Characters (anime)**: cel shading in two or three tone bands, a warm subsurface-scattering
  tint where skin turns into shadow and where light comes through thin parts, a fresnel rim
  light in the colour of the sun, a band highlight on hair, a thin dark outline. About five heads
  tall, eyes that blink.
- **Surroundings (real)**: physically based materials. Every surface says what it is made of
  and gets a normal map, a roughness map and an ambient-occlusion map made from procedural
  noise, projected in world space. A Malaysian neighbourhood that feels lived in: stained
  concrete, patched asphalt, zinc roofs, painted courts, rain trees, drains and water.
- **Sky and air**: a painted anime sky with noise clouds, volumetric fog with light shafts
  from the sun, soft directional shadows.
- **Water**: planar reflection, fresnel, ripples, caustics on the bed.
- **Light that glows**: lamps, lit signs, floodlights and pickups are emissive and bloom.
- **Final image**: linear HDR, ACES Filmic tone mapping, then a light anime grade that keeps
  the palette colours recognisable.

- **Interface and courts (street)**: the owner asked for the feel of FIFA Street. Our own idea for
  it: the interface is the painted wall behind the court. Nothing in it is copied from that game.
  - Full screens are bare concrete (`.kb-wall`). What you read hangs on it as a pasted poster
    (`.kb-poster`), what you press is a slab of paint with two corners cut off, big moments are a
    roller stroke, special tricks a spray cloud. Only the thumb controls are round. Nothing glows.
  - Yellow is for the one thing to press next. The player's kit colour (`--crew`) paints whatever is
    picked, the GOAL band and the results. `--pick` and `--held` are the same colour, swapped for ink
    or cream where a white or a black kit would not show. Set in `src/ui/index.ts`.
  - Lettering: Kaki Stencil, our own typeface, for everything short; Rubik for sentences. The town's
    shop signs keep Bungee. `python scripts/ui/font/build.py` draws the typeface and writes both the
    font file and `src/data/lettering.ts`, the same letters as polygons for painting in the 3D world.
    Needs Python with fontTools and brotli; playing and building the game do not.
  - Concrete, wear, roller and spray are drawn on canvases at start (`src/ui/paint.ts`).
  - Each court has its own floor paint and lettered boards (`src/match/paint.ts`,
    `src/match/venues.ts`). Paint on the floor stays close to the colour of the floor: the ball and
    the players win.

All of it must stay readable at phone size: the ball, the players and the markers win over
atmosphere every time.

## How the code fits together

`src/main.ts` builds one `GameContext` (`ctx`) and asks each department for its module
through a factory function. Departments never import each other's code. They talk only
through `ctx` (its APIs and the event bus) and read the shared data files.

| Folder | Department | Exports from `index.ts` |
| --- | --- | --- |
| `src/core/`, `src/data/`, `src/main.ts`, `src/match/types.ts` | Technical Director | contracts, engine, input, save, palette, data |
| `src/render/` | Rendering | `createRenderPipeline(renderer, quality): RenderPipeline` (called by the engine only) |
| `src/shading/` | Shading | `initShading`, `setShadingQuality`, `tickShading`, `createSurfaceMaterial`, `createSkyDome`, `createEnvironment`, `createWater` (called by `core/gfx` only) |
| `src/art/` | Art | `loadArt(): Promise<void>`, `createArt(ctx): ArtApi`, `createShowcaseScene(ctx): ShowcaseScene` |
| `src/world/` | World | `createRoamScene(ctx): GameScene<RoamParams>` |
| `src/match/` (not `ai.ts`, not `types.ts`) | Gameplay: match systems | `createMatchScene(ctx): GameScene<MatchSetup>` |
| `src/match/ai.ts`, `src/match/ai/` | Gameplay: AI | `createAi(opts): AiBrain` |
| `src/minigames/` | Gameplay: minigames | `createJuggleScene(ctx)`, `createTargetsScene(ctx)` |
| `src/story/` | Narrative | `createStory(ctx): StoryApi` |
| `src/systems/` | Systems | `createProgression(ctx): ProgressionApi` |
| `src/ui/` | UI/UX | `createUi(ctx): UiApi` |
| `src/audio/` | Audio | `createAudio(ctx): AudioApi` |

Shared files to read (never edit):

- `src/core/contracts.ts`: every type and API. The doc comments are part of the contract.
- `src/core/gfx.ts`: palette, `mat()` cached materials, `setupSky`, `addLights`,
  `createWater`, `disposeObject`, small math helpers. It is the one door to the Shading
  department: nobody else imports `src/shading`, and nobody but the engine imports `src/render`.
- `src/data/locations.ts`: the town master plan: areas and named standing spots.
- `src/data/cast.ts`: every named character: look, stats, one-line personality.
- `src/data/fixtures.ts`: every match. `src/data/skills.ts`: every taught skill.
- `src/data/moves.ts`: every move and the thumb pattern that does it.
- `src/data/rules.ts`: the ways to play a match. `src/data/style.ts`: what style points are given for.
- `src/data/lettering.ts`: the stencil letters as polygons, for paint on walls and courts. Generated.
- `src/match/types.ts`: the match simulation contract.
- `src/main.ts`: how modules are wired and the flows that cross departments
  (`go`, `startFixture`, `finishMatch`, `startMinigame`, `finishMinigame`).

## Rules

1. Edit only files inside the folder your department owns. You may add files there freely.
   You may also add throwaway test scripts under `scripts/<your-folder-name>/`.
2. Never edit `src/core`, `src/data`, `src/main.ts`, `src/match/types.ts`, `package.json`,
   `tsconfig.json`, `index.html` or another department's folder. If a contract is missing
   something, solve it inside your own module and list the gap in your final report.
3. Keep the exported factory names and signatures exactly as the table shows. A placeholder
   `index.ts` already exists in your folder: replace its contents.
4. Inside your factory, do not call other departments through `ctx` (`ctx.ui`, `ctx.art`,
   `ctx.story`, `ctx.progression`, `ctx.audio`): they may not exist yet. Subscribing with
   `ctx.events.on` and reading `ctx.engine`, `ctx.input`, `ctx.state` is fine. Call the
   other departments later, from methods, event handlers and `enter()` / `update()`.
5. No `npm install`. Installed packages: `three` 0.188, `@types/three`, `@fontsource/bungee`,
   `@fontsource/rubik`, `typescript` 5.9, `vite` 8, `tsx`.
6. Do not start a dev server, do not run `vite build`, do not open a browser. Other
   departments are working in the same folder at the same time.
7. No network requests, no external URLs, no asset files. Everything is generated in code.
8. Other departments' modules are placeholders that throw until they finish. Code against
   the contract, not against what is in their folder today.

## Conventions

- Metres. Y is up. Ground is y = 0. A character with `rotation.y = 0` faces +Z.
  `yaw = Math.atan2(dirX, dirZ)`.
- Colours are `0xRRGGBB` numbers.
- `ctx.state` is one live object for the whole session. Mutate it in place; never replace it.
  Emit `state:changed` after changing something a menu shows.
- While `ctx.ui.isBlocking()` is true a scene must freeze play: ignore input, pause
  simulation and timers. Idle animation may continue.
- Materials come from `mat(color, opts)` in `src/core/gfx.ts` so the look is consistent and
  materials are shared. Never dispose or mutate a material from `mat()`.
- Say what a surface is made of: `mat(PALETTE.asphalt, { surface: 'asphalt' })`. The list is
  the `Surface` type in the contracts. The detail is projected in world space, so geometry
  needs no UVs, and merged static geometry keeps working.
- The frame is linear HDR, tone-mapped at the end with ACES Filmic. Colours are still written
  as sRGB `0xRRGGBB`. To make something glow, give it `emissive` and
  `emissiveIntensity: EMISSIVE_GLOW`; lit-from-inside without a halo is intensity 1.
- Sky, fog, image-based light and the sun come from `setupSky()` and `addLights()`. They also
  fill `scene.userData.atmosphere`, which the render pipeline reads. Do not add your own
  sky, fog or shadow light.
- Water comes from `createWater(opts)` in `src/core/gfx.ts`.
- three.js r188 notes: use `THREE.Timer`, not the deprecated `THREE.Clock` (main already
  passes you `dt`). Lights are physically based: use `addLights()` rather than inventing
  intensities. `PCFShadowMap` is the soft filter (`PCFSoftShadowMap` was removed). The
  classic post-processing passes are in `three/addons/postprocessing/`; the ambient-occlusion
  passes there are gone in this release (they exist only for WebGPU/TSL), and this game
  renders with `WebGLRenderer`. When unsure how something works in r188, read the source in
  `node_modules/three/`: it is the documentation.
- TypeScript is strict. No `any` in exported signatures.

## The character model

The characters are written in [Blood](https://blood-lang.org), a systems language that compiles to
WebAssembly. The source is `src/art/body`. The game runs the compiled module, which builds a piece
(head, outfit, hair style, accessory, each at two levels of detail) the first time a look needs it.

- `maths`, `spline`, `tube`, `part`: the modelling tools. A `Tube` is a surface round a vertical axis
  written as a table of rings; a `Part` collects points, faces and colour slots.
- `head`, `limbs`, `clothes`, `hair`, `gear`: the pieces. `frame`: joints and bone weights.
- `mesh`: packs a piece for the game. `shade`: shade in corners. `body`: the list of pieces and the
  exports.
- `src/art/bodyModule.ts` holds the compiled module. Never edit it by hand.
- `src/art/bodyLoader.ts` is the only door to the module. `loadArt()` compiles it at boot.
  `src/art/model.ts` paints a look and bends it to the build. `src/art/characterGeometry.ts` says
  which pieces and colours a look gets.

After a change in `src/art/body`, build and check:

```
node scripts/art/body/build.mjs
npx tsx scripts/art/body.ts
```

Building needs Blood 0.0.27 and `wasm-ld`, which comes with LLVM. Playing, and building the game with
Vite, need neither. Blood is a pre-alpha language: a newer version may refuse this source. In
`src/art/body`, `blood check`, `blood lint` and `blood test` check the source itself, and
`blood guide` explains the language.

The joint heights stand both in `frame.blood` and in `src/art/skeleton.ts`: `scripts/art/body.ts`
fails when they differ, or when the module is older than its source. The detailed model (about 6,500
triangles) goes to the characters nearest to the camera: all six in a match, two in town. The limits
are in `TUNING` in `src/art/cel.ts`.

## Phone budget

The target is a mid-range Android phone at 60 fps.

There are two quality settings, and the player can switch in the menu.

- **Low** is the safety net for weak phones: one forward pass, no shadows, no
  post-processing, no planar reflection, no outlines, cheap materials. It must still look
  like the same game. Nothing may depend on a high-only effect to be readable.
- **High** has the full look: shadows, detail maps, ambient occlusion, volumetric fog,
  bloom, reflections, outlines. Budget the extra passes: half resolution where it does not
  show, as few full-screen passes as possible, one reflection at a time.
- A whole scene: under 150 draw calls and under 80k triangles in the main pass. Merge static
  geometry or use `InstancedMesh` for repeated props.
- One shadow-casting light only (the sun from `addLights`). Characters have a blob shadow.
- No per-frame allocation in `update()` or in a render pass: reuse vectors, arrays, targets.
- No transparent overdraw across the whole screen.
- `exit()` must dispose what `enter()` created (use `disposeObject`).

## Checking your work

Run the type checker and look only at your own files:

```
npx tsc --noEmit 2>&1 | grep "src/<your-folder>/"
```

No output means your folder is clean. Errors in other folders are other departments
mid-edit: ignore them. Pure logic can be self-tested with a throwaway script:
`npx tsx scripts/<your-folder-name>/<name>.ts`.

The Technical Director integrates, builds and playtests after every department reports.

## Final report

End with a short report in plain prose:

1. Files you wrote and what each does.
2. Anything in the contracts you could not follow, or gaps you worked around.
3. Assumptions you made about other departments.
4. Known weak spots the playtester should look at first.
5. The result of your last type check on your folder.
