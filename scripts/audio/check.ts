/**
 * Throwaway self-test for src/audio. Run:  npx tsx scripts/audio/check.ts
 *
 * It plays the module through the software Web Audio in webaudio.ts, so each recipe can be
 * measured: peak, loudness, length and where its energy sits. Levels printed here are
 * before the compressor's make-up gain. beds.ts looks closer at the background beds.
 */
import type { AmbienceId, SfxId } from '../../src/core/contracts';
import { createAudio } from '../../src/audio';
import { BEDS as BED_PLANS, createBed, killBed } from '../../src/audio/ambience';
import { SFX } from '../../src/audio/sfx';
import { makeNoiseBuffer } from '../../src/audio/synth';
import { MCtx, SR, clock, fire, installPage, makeGame, measure, render, tickMicrotasks } from './webaudio';

/* ------------------------------------------------------------------ */
/* Test bench                                                          */
/* ------------------------------------------------------------------ */

let failures = 0;
function ok(cond: boolean, what: string): void {
  if (cond) return;
  failures++;
  console.log(`  FAIL  ${what}`);
}
const fmt = (v: number, d = 3): string => v.toFixed(d);
const hzs = (v: number): string => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`);
const SFX_IDS = Object.keys(SFX) as SfxId[];
/** As in index.ts: the beds are measured before it, and judged after it. */
const AMBIENCE_GAIN = 0.65;
const BEDS: AmbienceId[] = ['town', 'match', 'menu'];

async function main(): Promise<void> {
  /* ---- 1. No Web Audio at all ---- */
  console.log('1. Web Audio missing');
  installPage(false);
  {
    const game = makeGame();
    const audio = createAudio(game.ctx);
    audio.unlock();
    audio.play('kick');
    audio.setAmbience('town');
    audio.setAmbience(null);
    game.emitSettings();
    ok(MCtx.all.length === 0, 'no context is created');
  }

  /* ---- 2. The constructor throws ---- */
  console.log('2. Web Audio fails to start');
  installPage(true);
  {
    const game = makeGame();
    const audio = createAudio(game.ctx);
    MCtx.failNext = true;
    const warn = console.warn;
    let warned = 0;
    console.warn = () => {
      warned++;
    };
    audio.unlock();
    audio.unlock();
    audio.play('goal');
    audio.setAmbience('match');
    console.warn = warn;
    MCtx.failNext = false;
    audio.unlock();
    ok(MCtx.all.length === 0, 'stays dead after a failed start');
    ok(warned === 1, `warns once (got ${warned})`);
  }

  /* ---- 3. Lifecycle ---- */
  console.log('3. Lifecycle');
  const page = installPage(true);
  const game = makeGame();
  const audio = createAudio(game.ctx);
  audio.play('kick');
  audio.setAmbience('menu');
  ok(MCtx.all.length === 0, 'play and setAmbience before unlock create nothing');
  ok(clock.intervals === 0, 'no timer runs before unlock');

  audio.unlock();
  ok(MCtx.all.length === 1, 'unlock creates the context');
  const ac = MCtx.all[0];
  const [master, sfxBus, ambBus] = ac.gains;
  ok(ac.resumeCalls === 1, 'unlock resumes the suspended context');
  audio.play('ui_tap'); // the tap that unlocked: accepted while the context starts
  const madeAfterTap = ac.made;
  audio.play('ui_tap');
  ok(ac.made === madeAfterTap, 'a second tap sound in the same instant is rate-limited');
  await tickMicrotasks();
  ok(ac.state === 'running', 'context is running');
  for (let i = 0; i < 50; i++) audio.unlock();
  ok(ac.resumeCalls === 1 && MCtx.all.length === 1, 'repeated unlock does nothing more');
  for (const type of ['touchend', 'pointerup', 'click']) fire(type);
  ok(ac.resumeCalls === 1, 'gesture listeners are quiet once running');
  {
    const x = render(ac, sfxBus, 0.3);
    ok(measure(x).peak > 0.05, 'the first tap is heard once the context starts');
    ok(ambBus.ins.length === 1, 'the bed asked for before unlock is playing');
    ok(clock.intervals === 1, 'one ticker runs for the bed');
    // The effects below are counted node by node, so they are measured with no bed around them.
    audio.setAmbience(null);
    render(ac, ambBus, 4);
  }

  /* ---- 4. Every effect ---- */
  console.log('4. Effects (measured at the effects bus, before master gain and limiter)');
  console.log(
    '   id            peak   loud30  length   5%     50%    95%   <150Hz  >5kHz  nodes',
  );
  const baseline = ac.connections;
  const rows: string[] = [];
  for (const id of SFX_IDS) {
    render(ac, sfxBus, 1.2);
    ok(ac.connections === baseline, `${id}: graph is back to baseline before play`);
    const made0 = ac.made;
    audio.play(id);
    const nodes = ac.made - made0;
    ok(nodes > 1, `${id}: builds a voice`);
    const x = render(ac, sfxBus, 2.6);
    const s = measure(x);
    ok(s.finite, `${id}: output is finite`);
    ok(s.peak > 0.02 && s.peak < 1, `${id}: peak ${fmt(s.peak)} is sensible`);
    ok(s.below150 < 0.1, `${id}: ${fmt(s.below150 * 100, 1)} % of energy under 150 Hz`);
    ok(s.above5k < 0.05, `${id}: ${fmt(s.above5k * 100, 1)} % of energy over 5 kHz`);
    ok(ac.connections === baseline, `${id}: every node is released (${ac.connections - baseline} left)`);
    const row =
      `   ${id.padEnd(12)} ${fmt(s.peak)}  ${fmt(s.loud)}   ${fmt(s.length, 2)} s  ` +
      `${hzs(s.f05).padStart(5)}  ${hzs(s.f50).padStart(5)}  ${hzs(s.f95).padStart(5)}  ` +
      `${fmt(s.below150 * 100, 1).padStart(5)}%  ${fmt(s.above5k * 100, 1).padStart(4)}%  ${String(nodes).padStart(4)}`;
    rows.push(row);
    console.log(row);
  }
  ok(rows.length === 22, `22 effects (got ${rows.length})`);

  /* ---- 5. Options ---- */
  console.log('5. volume and pitch');
  {
    render(ac, sfxBus, 1.2);
    audio.play('collect');
    const a = measure(render(ac, sfxBus, 1.2));
    audio.play('collect', { volume: 0.5 });
    const b = measure(render(ac, sfxBus, 1.2));
    ok(Math.abs(b.peak / a.peak - 0.5) < 0.05, `volume 0.5 halves the level (${fmt(b.peak / a.peak)})`);
    audio.play('collect', { pitch: 2 });
    const c = measure(render(ac, sfxBus, 1.2));
    ok(Math.abs(c.f50 / a.f50 - 2) < 0.15, `pitch 2 doubles the frequency (${fmt(c.f50 / a.f50)})`);
    const made0 = ac.made;
    audio.play('collect', { volume: 0 });
    ok(ac.made === made0, 'volume 0 builds nothing');
    render(ac, sfxBus, 0.2);
    ac.fMin = Infinity;
    ac.fMax = 0;
    for (const id of SFX_IDS) {
      for (const opts of [
        { pitch: 0.5 },
        { pitch: 2 },
        { pitch: 99, volume: 99 },
        { pitch: -3, volume: -1 },
        { pitch: Number.NaN, volume: Number.NaN },
        { pitch: Number.POSITIVE_INFINITY },
      ]) {
        audio.play(id, opts);
        const s = measure(render(ac, sfxBus, 1.3));
        ok(s.finite && s.peak < 1.6, `${id} with ${JSON.stringify(opts)}: peak ${fmt(s.peak)}`);
      }
    }
    render(ac, sfxBus, 2);
    ok(ac.connections === baseline, 'graph is back to baseline after the option sweep');
    console.log(`   frequency range used across pitch 0.5 to 2: ${hzs(ac.fMin)} to ${hzs(ac.fMax)} Hz`);
    ok(ac.fMin >= 40 && ac.fMax <= 9000, 'frequencies stay inside 40 Hz to 9 kHz');
  }

  /* ---- 6. Rate limits and the voice cap ---- */
  console.log('6. Rate limits and voice cap');
  {
    render(ac, sfxBus, 1.2);
    for (const id of ['step', 'dialogue', 'bounce', 'xp'] as SfxId[]) {
      // 2 seconds of a caller firing every 5 ms.
      let built = 0;
      const peaks = new Set<string>();
      for (let i = 0; i < 400; i++) {
        const made0 = ac.made;
        audio.play(id);
        if (ac.made > made0) {
          built++;
          const x = render(ac, sfxBus, 0.005);
          peaks.add(measure(x).rms.toExponential(6));
        } else {
          render(ac, sfxBus, 0.005);
        }
      }
      const perSecond = built / 2;
      console.log(`   ${id.padEnd(9)} 200 calls/s -> ${perSecond} sounds/s, ${peaks.size} distinct onsets`);
      ok(perSecond <= 1 / SFX[id].gap + 1, `${id}: limited to the gap`);
      ok(peaks.size > built * 0.8, `${id}: each play differs`);
      render(ac, sfxBus, 1.2);
    }
    // Everything at once.
    const feeding = (): number => ac.gains.filter((g) => g.outs.includes(sfxBus)).length;
    for (const id of SFX_IDS) audio.play(id);
    // Replaced voices take 50 ms to fade and unplug.
    const head = render(ac, master, 0.07);
    ok(feeding() <= 12, `at most 12 voices feed the bus (saw ${feeding()})`);
    console.log(`   all 22 at once -> ${feeding()} voices kept`);
    const pre = measure(Float32Array.from([...head, ...render(ac, master, 0.5)]));
    console.log(`   pile-up before the limiter: peak ${fmt(pre.peak)}`);
    // Same pile-up again, heard after the soft clipper.
    render(ac, sfxBus, 3);
    for (const id of SFX_IDS) audio.play(id, { volume: 1.5 });
    const post = measure(render(ac, ac.destination, 0.5));
    console.log(`   pile-up at volume 1.5 at the speakers (no compressor in this model): peak ${fmt(post.peak)}`);
    ok(post.peak < 0.99, 'output never reaches full scale');
    render(ac, sfxBus, 3);
    ok(ac.connections === baseline, 'graph is back to baseline after the pile-up');
    ok(feeding() === 0, 'no voice is left on the bus');
  }

  /* ---- 7. Ambience ---- */
  console.log('7. Ambience (measured at the ambience bus)');
  {
    for (const id of BEDS) {
      const made0 = ac.made;
      audio.setAmbience(id);
      audio.setAmbience(id);
      ok(ac.made > made0, `${id}: builds a bed`);
      const fade = render(ac, ambBus, 3);
      ok(ambBus.ins.length === 1, `${id}: the old bed is gone after the crossfade (${ambBus.ins.length} on the bus)`);
      ok(measure(fade).finite, `${id}: crossfade is finite`);
      const madeBed = ac.made;
      const x = render(ac, ambBus, 30);
      const s = measure(x);
      // Level of every 20 ms frame, sorted.
      const size = Math.round(0.02 * SR);
      const level: number[] = [];
      for (let f = 0; (f + 1) * size <= x.length; f++) {
        let q = 0;
        for (let i = f * size; i < (f + 1) * size; i++) q += x[i] * x[i];
        level.push(Math.sqrt(q / size) * AMBIENCE_GAIN);
      }
      level.sort((a, b) => a - b);
      const floor = level[Math.floor(level.length * 0.1)];
      const sounding = level.filter((v) => v > 0.001).length / level.length;
      console.log(
        `   ${id.padEnd(6)} floor ${floor.toFixed(5)}  sounding ${fmt(sounding * 100, 0)}%  rms ${fmt(s.rms * AMBIENCE_GAIN, 4)}  ` +
          `peak ${fmt(s.peak * AMBIENCE_GAIN)}  5% ${hzs(s.f05)}  50% ${hzs(s.f50)}  95% ${hzs(s.f95)}  ` +
          `<150Hz ${fmt(s.below150 * 100, 1)}%  >5kHz ${fmt(s.above5k * 100, 1)}%  one-off nodes in 30 s: ${ac.made - madeBed}`,
      );
      ok(s.finite, `${id}: finite`);
      ok(floor < 0.002, `${id}: no noise floor between sounds (${floor.toFixed(5)})`);
      ok(sounding > 0.1, `${id}: something is heard (${fmt(sounding * 100, 0)} % of the time)`);
      ok(s.peak * AMBIENCE_GAIN < 0.15, `${id}: stays under the effects (peak ${fmt(s.peak * AMBIENCE_GAIN)})`);
      ok(s.below150 < 0.05, `${id}: nothing that a phone cannot play`);
      ok(ac.connections < baseline + 120, `${id}: few nodes alive at once (${ac.connections - baseline} connections)`);
      ok(clock.intervals === 1, `${id}: ticker count is ${clock.intervals}`);
    }
    // Ten minutes of each bed, played without rendering: which sounds, how often, in what order.
    for (const id of BEDS) {
      const bare = new MCtx();
      const real = bare as unknown as AudioContext;
      const cards = BED_PLANS[id].lanes.flatMap((lane, n) => lane.cards.map((card) => ({ card, n })));
      const played: Array<{ name: string; lane: number; at: number }> = [];
      const undo: Array<() => void> = [];
      cards.forEach(({ card, n }, i) => {
        const play = card.play;
        const open = card as { play: typeof play };
        open.play = (k, t) => {
          played.push({ name: `${card.name}${id === 'menu' ? i : ''}`, lane: n, at: t });
          return play(k, t);
        };
        undo.push(() => {
          open.play = play;
        });
      });
      const bed = createBed(id, real, makeNoiseBuffer(real), bare.destination as unknown as AudioNode);
      const empty = bare.connections;
      let most = 0;
      for (let t = 0; t < 600; t += 0.3) {
        bare.currentTime = t;
        bare.fireEnded();
        bed.tick?.(t);
        most = Math.max(most, bed.live.length);
      }
      const count = new Map<string, number>();
      let repeats = 0;
      const lastIn: string[] = [];
      for (const p of played) {
        count.set(p.name, (count.get(p.name) ?? 0) + 1);
        if (lastIn[p.lane] === p.name) repeats++;
        lastIn[p.lane] = p.name;
      }
      console.log(
        `   ${id.padEnd(6)} 10 min: ${played.length} sounds, at most ${most} at once. ` +
          [...count].map(([name, n]) => `${name} ${n}`).join(', '),
      );
      ok(repeats === 0, `${id}: never the same sound twice running (${repeats})`);
      ok(count.size === cards.length, `${id}: every sound turns up in ten minutes`);
      bare.currentTime = 700;
      bare.fireEnded();
      ok(bed.live.length === 0 && bare.connections === empty, `${id}: every sound frees its nodes`);
      killBed(bed);
      ok(bare.connections === 0, `${id}: an ended bed leaves nothing connected`);
      undo.forEach((fn) => fn());
    }
    // Quick changes must not leave beds behind.
    for (let i = 0; i < 12; i++) {
      audio.setAmbience(BEDS[i % 3]);
      render(ac, ambBus, 0.1);
    }
    audio.setAmbience(null);
    render(ac, ambBus, 4);
    ok(ambBus.ins.length === 0, `setAmbience(null) leaves the bus empty (${ambBus.ins.length})`);
    ok(ac.connections === baseline, 'graph holds only the master chain');
    ok(clock.intervals === 0, 'ticker stops with no bed');
  }

  /* ---- 8. Settings ---- */
  console.log('8. Settings');
  {
    audio.setAmbience('town');
    render(ac, ambBus, 2);
    ok(ambBus.ins.length === 1, 'town is playing');
    game.settings.sfx = false;
    game.emitSettings();
    const x = render(ac, ac.destination, 0.2);
    let tail = 0;
    for (let i = Math.round(0.12 * SR); i < x.length; i++) tail = Math.max(tail, Math.abs(x[i]));
    ok(tail < 0.001, `silent within 120 ms of switching off (${tail.toExponential(1)})`);
    const made0 = ac.made;
    audio.play('goal');
    ok(ac.made === made0, 'play is ignored while sound is off');
    ok(clock.intervals === 0, 'ticker stops while sound is off');
    clock.advanceTo(clock.ms + 500);
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'the context rests while sound is off');
    audio.unlock();
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'a tap does not wake a muted game');
    clock.advanceTo(clock.ms + 3000);
    ok(ambBus.ins.length === 0, 'the bed is torn down while sound is off');

    game.settings.sfx = true;
    game.emitSettings();
    await tickMicrotasks();
    ok(ac.state === 'running', 'switching on wakes the context');
    ok(ambBus.ins.length === 1, 'the bed comes back at once');
    const y = measure(render(ac, ac.destination, 8));
    ok(y.peak > 0.005, `the bed is heard again (peak ${fmt(y.peak)})`);
    audio.play('goal');
    ok(measure(render(ac, ac.destination, 1)).peak > 0.1, 'effects are heard again');

    // The setting changed with no event: play() catches up on its own.
    game.settings.sfx = false;
    const made1 = ac.made;
    audio.play('kick');
    ok(ac.made === made1, 'play notices sfx = false without an event');
    game.settings.sfx = true;
    audio.unlock();
    await tickMicrotasks();
    render(ac, sfxBus, 1);
    audio.play('kick');
    ok(measure(render(ac, sfxBus, 0.5)).peak > 0.1, 'and notices sfx = true again');
  }

  /* ---- 9. Page hidden ---- */
  console.log('9. Page visibility');
  {
    // The bed's mix has its two echoes plugged in for good, and one more input per sound in the air.
    const mix = ambBus.ins[ambBus.ins.length - 1].ins[0]; // The last one: an older bed may still be fading.
    for (let i = 0; i < 100 && mix.ins.length < 3; i++) render(ac, sfxBus, 0.2);
    ok(mix.ins.length > 2, 'a sound of the bed is in the air');
    audio.play('crowd_cheer');
    render(ac, sfxBus, 0.05);
    page.doc.hidden = true;
    fire('visibilitychange');
    ok(mix.ins.length === 2, `hiding the page cuts the sounds of the bed (${mix.ins.length - 2} left)`);
    await tickMicrotasks();
    ok(ac.state === 'suspended', 'hidden page suspends the context');
    ok(clock.intervals === 0, 'ticker stops while hidden');
    const made0 = ac.made;
    audio.play('goal');
    audio.unlock();
    await tickMicrotasks();
    ok(ac.made === made0 && ac.state === 'suspended', 'nothing plays or wakes while hidden');
    clock.advanceTo(clock.ms + 60000);
    page.doc.hidden = false;
    fire('visibilitychange');
    await tickMicrotasks();
    ok(ac.state === 'running', 'returning resumes the context');
    const x = measure(render(ac, sfxBus, 0.5));
    ok(x.peak < 0.02, `the cheer cut off when the page hid does not come back (${fmt(x.peak)})`);
    ok(clock.intervals === 1, 'ticker restarts');
    ok(ambBus.ins.length === 1, 'the bed is still there');
  }

  /* ---- 10. Long session ---- */
  console.log('10. Long session');
  {
    for (let i = 0; i < 1500; i++) {
      audio.play(SFX_IDS[i % SFX_IDS.length], { pitch: 0.8 + (i % 7) * 0.07 });
      if (i % 40 === 0) audio.setAmbience(BEDS[(i / 40) % 3]);
      render(ac, sfxBus, 0.02);
    }
    audio.setAmbience(null);
    render(ac, sfxBus, 5);
    ok(ac.connections === baseline, `no growth after 1500 plays and 38 bed changes (${ac.connections - baseline} over)`);
    ok(ac.sources.size === 0, `sources still scheduled: ${ac.sources.size}`);
    ok(clock.pending < 6, `timers pending: ${clock.pending}`);
  }

  console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
