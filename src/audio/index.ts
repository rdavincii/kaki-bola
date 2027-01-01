/**
 * KAKI BOLA — Audio department.
 *
 * Every sound is synthesised with the Web Audio API. There are no audio files and no music.
 *
 *   index.ts     context lifecycle, master chain, voice pool, settings, page visibility
 *   synth.ts     the kit recipes are built from: tones, filtered noise, envelopes
 *   sfx.ts       one recipe per SfxId
 *   people.ts    human voices and claps, shared by the crowd cheer and the match bed
 *   ambience.ts  the three background beds, made of separate sounds with silence between
 *
 * Signal path:
 *   voices -> sfxBus \
 *                     master (the sound on/off switch) -> compressor -> soft clipper -> speakers
 *   bed    -> ambBus /
 *
 * Nothing here can throw into the game. Without Web Audio, or after it fails, every
 * method does nothing.
 */
import type { AmbienceId, AudioApi, GameContext, SfxId } from '../core/contracts';
import { createBed, hushBed, killBed, type Bed } from './ambience';
import { SFX } from './sfx';
import { clamp, makeNoiseBuffer, type Voice } from './synth';

/** Level of everything when sound is on. The compressor adds roughly 4 dB of make-up after this. */
const MASTER_GAIN = 0.85;
const SFX_GAIN = 1;
/** All three beds together. One bed alone is turned in ambience.ts (LEVEL, SPACING). */
const AMBIENCE_GAIN = 0.65;
/** Simultaneous play() calls. A new sound past this replaces the least important, oldest one. */
const MAX_VOICES = 12;
/** Crossfade time constant for beds, seconds. A fade is about 95 % done after three of these. */
const BED_FADE = 0.45;
/** On the first start only: sounds are accepted for this long before the context is running. */
const START_GRACE_MS = 300;
/** How often the bed is asked whether its next sound is due. */
const TICK_MS = 300;

type ContextCtor = new () => AudioContext;

const noop = (): void => {};

function findContextCtor(): ContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: ContextCtor; webkitAudioContext?: ContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Swallow a rejected promise from resume/suspend/close (old engines return nothing at all). */
function quiet(p: Promise<void> | undefined): void {
  if (p && typeof p.catch === 'function') p.catch(noop);
}

/**
 * Transfer curve for the last stage. The shaper is fed at half level, so the curve covers
 * inputs from -2 to 2: straight up to 0.6, then bending smoothly toward 0.98. Output can
 * never reach full scale, however many sounds pile up.
 */
function softClipCurve() {
  const points = 1025;
  const knee = 0.6;
  const room = 0.38;
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = ((i / (points - 1)) * 2 - 1) * 2;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}

export function createAudio(ctx: GameContext): AudioApi {
  const Ctor = findContextCtor();

  let ac: AudioContext | null = null;
  let noise: AudioBuffer | null = null;
  let master: GainNode | null = null;
  let sfxBus: GainNode | null = null;
  let ambBus: GainNode | null = null;

  /** Web Audio is missing or has failed: every method is a no-op from here on. */
  let dead = Ctor === null;
  /** Mirror of state.settings.sfx. */
  let enabled = wantsSound();
  /** The bed the game asked for. It plays only while sound is on. */
  let wanted: AmbienceId | null = null;
  let bed: Bed | null = null;
  let ticker = 0;
  /** performance.now() of the last resume request. */
  let resumeAsked = -1e9;
  /** The context has been heard running at least once. */
  let hasRun = false;

  const voices: Voice[] = [];
  const lastPlayed = {} as Record<SfxId, number>;
  for (const id of Object.keys(SFX) as SfxId[]) lastPlayed[id] = -10;

  function wantsSound(): boolean {
    try {
      return ctx.state.settings.sfx !== false;
    } catch {
      return true;
    }
  }

  function pageHidden(): boolean {
    return typeof document !== 'undefined' && document.hidden === true;
  }

  function shouldRun(): boolean {
    return enabled && !pageHidden();
  }

  function giveUp(err: unknown): void {
    if (!dead) console.warn('[audio] Web Audio failed, sound is off for this session', err);
    dead = true;
    stopTicker();
    const old = ac;
    ac = null;
    bed = null;
    voices.length = 0;
    try {
      if (old && old.state !== 'closed') quiet(old.close());
    } catch {
      /* nothing left to clean up */
    }
  }

  /* ---------------- context and master chain ---------------- */

  function init(): void {
    if (!Ctor) return;
    const made = new Ctor();
    const buffer = makeNoiseBuffer(made);

    const m = made.createGain();
    m.gain.value = enabled ? MASTER_GAIN : 0;
    const sfx = made.createGain();
    sfx.gain.value = SFX_GAIN;
    sfx.connect(m);
    const amb = made.createGain();
    amb.gain.value = AMBIENCE_GAIN;
    amb.connect(m);

    let tail: AudioNode = m;
    try {
      // Limiter: holds stacked sounds down cleanly.
      const comp = made.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 10;
      comp.ratio.value = 10;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
      tail.connect(comp);
      tail = comp;
    } catch {
      /* no compressor on this engine: the soft clipper below still protects the output */
    }
    try {
      // Safety net for the first few milliseconds of a peak, before the limiter reacts.
      const half = made.createGain();
      half.gain.value = 0.5;
      const clip = made.createWaveShaper();
      clip.curve = softClipCurve();
      tail.connect(half);
      half.connect(clip);
      tail = clip;
    } catch {
      /* no shaper on this engine: the limiter alone will do */
    }
    tail.connect(made.destination);

    ac = made;
    noise = buffer;
    master = m;
    sfxBus = sfx;
    ambBus = amb;
  }

  /** Ask the context to run. Only a call made inside a user gesture is sure to work. */
  function wake(): void {
    if (!ac || !shouldRun()) return;
    if (ac.state === 'running' || ac.state === 'closed') return;
    resumeAsked = performance.now();
    quiet(ac.resume() as Promise<void> | undefined);
  }

  /**
   * Drop every voice and every sound of the bed, and stop the audio clock (page hidden, or sound switched off).
   * Voices are unplugged outright, not faded: a fade would be frozen with the clock and
   * would finish as a blip when the page comes back.
   */
  function rest(): void {
    if (!ac) return;
    while (voices.length > 0) {
      const v = voices[voices.length - 1];
      for (const s of v.sources) {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
      }
      release(v);
    }
    if (bed) hushBed(bed);
    if (ac.state === 'running') quiet(ac.suspend() as Promise<void> | undefined);
  }

  function setEnabled(on: boolean): void {
    enabled = on;
    if (on && !ac) init();
    if (!ac || !master) return;
    const now = ac.currentTime;
    if (on) {
      master.gain.setTargetAtTime(MASTER_GAIN, now, 0.02);
      wake();
    } else {
      master.gain.setTargetAtTime(0, now, 0.015);
      cutAll(now);
      // Once the fade is done, stop the audio clock so a muted game costs no battery.
      window.setTimeout(() => {
        try {
          if (!dead && !enabled) rest();
        } catch {
          /* ignore */
        }
      }, 400);
    }
    applyAmbience();
  }

  /** state.settings.sfx is the truth. Catch up when it changed without an event. */
  function syncSetting(): void {
    const want = wantsSound();
    if (want !== enabled) setEnabled(want);
  }

  /* ---------------- voices ---------------- */

  function release(v: Voice): void {
    const i = voices.indexOf(v);
    if (i >= 0) voices.splice(i, 1);
    for (const s of v.sources) s.onended = null;
    for (const n of v.nodes) {
      try {
        n.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    v.nodes.length = 0;
    v.sources.length = 0;
  }

  /** Fade a voice out in a few milliseconds and stop its sources. It releases itself when they end. */
  function cut(v: Voice, now: number): void {
    try {
      v.out.gain.setTargetAtTime(0, now, 0.008);
    } catch {
      /* ignore */
    }
    for (const s of v.sources) {
      try {
        s.stop(now + 0.05);
      } catch {
        /* ignore */
      }
    }
  }

  function cutAll(now: number): void {
    for (const v of voices) cut(v, now);
    voices.length = 0;
  }

  /** Every voice is busy: give up the least important one (the oldest of those), if it may go. */
  function makeRoom(prio: number, now: number): boolean {
    let pick = -1;
    for (let i = 0; i < voices.length; i++) {
      if (pick < 0 || voices[i].prio < voices[pick].prio) pick = i;
    }
    if (pick < 0 || voices[pick].prio > prio) return false;
    const victim = voices[pick];
    voices.splice(pick, 1);
    cut(victim, now);
    return true;
  }

  /* ---------------- ambience ---------------- */

  function stopTicker(): void {
    if (ticker) {
      window.clearInterval(ticker);
      ticker = 0;
    }
  }

  function tick(): void {
    try {
      if (ac && bed && bed.tick && ac.state === 'running') bed.tick(ac.currentTime);
    } catch {
      /* a failed bird must not stop the game */
    }
  }

  function syncTicker(): void {
    const need = !dead && bed !== null && bed.tick !== null && shouldRun();
    if (need && !ticker) ticker = window.setInterval(tick, TICK_MS);
    else if (!need) stopTicker();
  }

  /** Make the playing bed match what is wanted, crossfading when it changes. */
  function applyAmbience(): void {
    if (!ac || !noise || !ambBus) return;
    const target = enabled ? wanted : null;
    if ((bed ? bed.id : null) !== target) {
      const now = ac.currentTime;
      if (bed) {
        const old = bed;
        bed = null;
        old.tick = null;
        old.out.gain.setTargetAtTime(0, now, BED_FADE);
        window.setTimeout(() => killBed(old), BED_FADE * 5000);
      }
      if (target) {
        const next = createBed(target, ac, noise, ambBus);
        next.out.gain.setValueAtTime(0, now);
        next.out.gain.setTargetAtTime(1, now, BED_FADE);
        bed = next;
      }
    }
    syncTicker();
  }

  /* ---------------- public API ---------------- */

  function unlock(): void {
    if (dead) return;
    try {
      if (ac) {
        // The path taken on every tap after the first: two comparisons when all is well.
        if (wantsSound() !== enabled) syncSetting();
        if (ac.state === 'running') hasRun = true;
        else wake();
        return;
      }
      enabled = wantsSound();
      if (!enabled) return; // Sound is off: build nothing until it is switched on.
      init();
      wake();
      applyAmbience();
    } catch (err) {
      giveUp(err);
    }
  }

  function play(id: SfxId, opts?: { volume?: number; pitch?: number }): void {
    if (dead || !ac || !noise || !sfxBus) return;
    try {
      if (wantsSound() !== enabled) syncSetting();
      if (!enabled) return;
      const def = SFX[id];
      if (!def) return;
      if (ac.state === 'running') {
        hasRun = true;
      } else {
        // Let the very first tap be heard: its sound waits the few milliseconds the context
        // needs to start. After that first start, a sound that arrives while the clock is
        // stopped is dropped, so nothing piles up while the page is away.
        if (hasRun || !shouldRun() || performance.now() - resumeAsked > START_GRACE_MS) return;
      }

      const now = ac.currentTime;
      if (now - lastPlayed[id] < def.gap) return;

      let volume = clamp(finite(opts?.volume, 1), 0, 1.5);
      let pitch = clamp(finite(opts?.pitch, 1), 0.5, 2);
      if (volume < 0.002) return;
      if (def.vary > 0) {
        pitch *= 1 + (Math.random() * 2 - 1) * def.vary;
        volume *= 1 - Math.random() * def.vary * 2;
      }

      if (voices.length >= MAX_VOICES && !makeRoom(def.prio, now)) return;
      lastPlayed[id] = now;

      const out = ac.createGain();
      out.gain.value = volume;
      out.connect(sfxBus);
      const voice: Voice = {
        ac,
        noise,
        out,
        t: now + 0.002,
        pitch,
        prio: def.prio,
        nodes: [out],
        sources: [],
        live: 0,
        release: noop,
      };
      voice.release = () => release(voice);
      voices.push(voice);
      try {
        def.build(voice);
      } catch {
        cut(voice, now);
      }
      if (voice.live <= 0) release(voice);
    } catch {
      /* one bad sound must never reach the game loop */
    }
  }

  function setAmbience(id: AmbienceId | null): void {
    wanted = id;
    if (dead) return;
    try {
      applyAmbience();
    } catch {
      /* a bed that cannot be built is left silent; effects keep working */
    }
  }

  /* ---------------- hooks ---------------- */

  function onSettings(): void {
    if (dead) return;
    try {
      syncSetting();
    } catch (err) {
      giveUp(err);
    }
  }

  function onVisibility(): void {
    if (dead) return;
    try {
      if (pageHidden()) rest();
      else wake();
      syncTicker();
    } catch {
      /* ignore */
    }
  }

  function onPageHide(): void {
    if (dead) return;
    try {
      rest();
      stopTicker();
    } catch {
      /* ignore */
    }
  }

  if (!dead) {
    try {
      ctx.events.on('settings:changed', onSettings);
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onVisibility);
      // main.ts unlocks on pointerdown and keydown. iOS WebKit only lets audio start from
      // the end of a touch, so listen for that as well.
      const gesture: AddEventListenerOptions = { capture: true, passive: true };
      window.addEventListener('touchend', unlock, gesture);
      window.addEventListener('pointerup', unlock, gesture);
      window.addEventListener('click', unlock, gesture);
    } catch (err) {
      console.warn('[audio] could not attach page hooks', err);
    }
  }

  return { unlock, play, setAmbience };
}
