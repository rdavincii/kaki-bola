/**
 * Browser test helpers for the dev build. Load in a TEST tab only, never in a tab someone
 * is playing in:
 *
 *   await import('/scripts/qa/browser-harness.js')
 *
 * It blocks every save, then replaces the clock and requestAnimationFrame so frames are
 * stepped by hand: the game runs at full speed even in a hidden tab, and every frame goes
 * through the real engine loop and render pipeline.
 *
 * In a hidden tab, take one screenshot right after the import: the loop only moves over to
 * the stepped clock once the browser has delivered the last real frame.
 */
Storage.prototype.setItem = function () {};
Storage.prototype.removeItem = function () {};
Storage.prototype.clear = function () {};

const errs = [];
for (const k of ['error', 'warn']) {
  const original = console[k];
  console[k] = (...a) => {
    errs.push(`${k} ${a.map(String).join(' ').slice(0, 1500)}`);
    original.apply(console, a);
  };
}

const callbacks = [];
let id = 1;
let fake = performance.now();
window.requestAnimationFrame = (f) => {
  callbacks.push(f);
  return id++;
};
performance.now = () => fake;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kb = () => window.__kb;

/** Step n frames at 60 fps. */
async function frames(n) {
  for (let i = 0; i < n; i++) {
    fake += 1000 / 60;
    for (const f of callbacks.splice(0)) f(fake);
    if (i % 20 === 19) await sleep(0);
  }
}

/** Run frames until the promise settles (scene changes, dialogues). */
async function until(promise, limit = 100) {
  let done = false;
  promise.then(
    () => (done = true),
    (e) => {
      done = true;
      errs.push(`reject ${e}`);
    },
  );
  for (let i = 0; i < limit && !done; i++) {
    await sleep(50);
    await frames(3);
  }
  return done;
}

const key = (type, code) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));

/** Tap through whatever conversation is open. */
async function talk(limit = 80) {
  const c = kb().ctx;
  for (let i = 0; i < limit && c.ui.isBlocking(); i++) {
    key('keydown', 'Enter');
    key('keyup', 'Enter');
    await sleep(100);
    await frames(3);
  }
}

/** Press Continue on the title screen and wait for the town. */
async function start() {
  await sleep(1200);
  await frames(10);
  const b = [...document.querySelectorAll('#ui button')].find((x) => x.textContent.trim().toLowerCase() === 'continue');
  b?.click();
  for (let i = 0; i < 30; i++) {
    await sleep(80);
    await frames(4);
  }
  await talk();
  return info();
}

/** Stand at a spot in the town. */
async function tp(x, z, yaw = 0, settle = 90) {
  const { ctx, go } = kb();
  await until(go('showcase', { look: ctx.progression.playerMember().look }));
  ctx.state.roamPos = { x, z, yaw };
  await until(go('roam', { spawn: 'saved' }));
  await frames(5);
  await talk();
  await frames(settle);
  return info();
}

/** Start a fixture directly, with the opponent's bench as stand-in teammates. */
async function match(fixtureId, over = {}, settle = 400) {
  const { ctx, go, FIXTURES } = kb();
  const f = FIXTURES[fixtureId];
  const me = ctx.progression.playerMember();
  const mates = FIXTURES.match_flats.opponent.members.map((m) => ({ ...m }));
  const setup = {
    fixtureId: f.id, title: f.title, kind: f.kind, venue: f.venue, sky: f.sky, teamSize: f.teamSize,
    home: { name: 'Test', color: me.look?.kitColor ?? 0xe23d28, members: [me, ...mates].slice(0, f.teamSize) },
    away: { name: f.opponent.name, color: f.opponent.color, members: f.opponent.members.slice(0, f.teamSize) },
    rules: f.rules ?? 'goals', difficulty: f.difficulty, targetGoals: f.rules ? f.targetGoals : 5, timeLimit: 240, controlMode: 'player', ...over,
  };
  await until(go('match', setup));
  await frames(settle);
  return info();
}

/**
 * Put the user at (x, z) with the ball (or an opponent, with `away` true) and one opponent `gap`
 * metres in front, everybody else far off and stunned. shut: that opponent keeps the legs shut and stands.
 */
function duel({ x = -2, z = 0, gap = 1.7, shut = null, away = false } = {}) {
  const sim = window.__kbMatch;
  const w = sim.world;
  const foe = w.players.find((p) => p.team === 1 && !p.out);
  const me = w.players[0];
  for (const p of w.players) Object.assign(p, { hasBall: false, lock: 0, noTouch: 0, stun: p === me || p === foe ? 0 : 99, vx: 0, vz: 0 });
  w.players.forEach((p, i) => p !== me && p !== foe && Object.assign(p, { x: -w.pitch.halfLength + 1, z: w.pitch.halfWidth - 1 - i * 1.1 }));
  Object.assign(me, { x, z, facing: Math.PI / 2 });
  Object.assign(foe, { x: x + gap, z, facing: -Math.PI / 2 });
  w.ball.owner = -1;
  w.ball.ownerId = null;
  const on = away ? foe : me;
  Object.assign(w.ball, { x: on.x + (away ? -0.35 : 0.35), z, y: 0.14, vx: 0, vy: 0, vz: 0 });
  if (shut !== null) sim.setBrain(1, { reset() {}, beginFrame() {}, decide: () => ({ moveX: 0, moveZ: 0, sprint: false, action: null, jockey: shut }) });
  return sim;
}

function info() {
  const c = kb().ctx;
  return {
    scene: c.sceneId,
    quality: c.engine.quality,
    stats: window.__kbRender?.stats,
    water: window.__kbShading?.stats?.(),
    errs: errs.slice(-8),
  };
}

window.t = { duel, frames, until, key, talk, start, tp, match, info, errs, sleep };
