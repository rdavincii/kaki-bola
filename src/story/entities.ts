/**
 * Who stands where. Builds the list of characters and items in the town from the saved
 * state alone, so it is always right after a reload.
 *
 * Markers guide the player: 'quest' is the next main-line step, 'recruit' a teammate to
 * earn, 'skill' a move still to learn, 'match' a game for fun, 'minigame' free practice,
 * 'talk' a flavour line not heard yet.
 *
 * Everyone stands on a named spot from src/data/locations.ts, or within 2.5 m of one
 * (the World department keeps a 3 m circle clear around every spot).
 */
import type { GameState, MarkerKind, NpcPose, SkillId, WorldEntity } from '../core/contracts';
import { SPOTS, type SpotId } from '../data/locations';
import { SKILLS, SKILL_IDS } from '../data/skills';
import { castMember } from './cast';
import { LADDER, type Rung } from './quests';
import { hasNews } from './smalltalk';
import { FLAG, RECRUITS_NEEDED, flagNum, hasRecruit, readStep, stepIndex, type Step } from './state';
import { LABELS } from './text/ui';

/** Entity id of Aina's lost ball. */
export const BALL_ID = 'item_ball';

interface Place {
  x: number;
  z: number;
  yaw: number;
}

const SOUTH = 0;

/** A named spot, optionally nudged by a couple of metres and turned. */
function at(spot: SpotId, dx = 0, dz = 0, yaw?: number): Place {
  const s = SPOTS[spot];
  return { x: s.x + dx, z: s.z + dz, yaw: yaw ?? s.yaw };
}

/** Skills a character teaches that the player has not learned yet. */
export function skillsToLearn(state: GameState, teacherId: string): SkillId[] {
  return SKILL_IDS.filter((id) => SKILLS[id].teacherId === teacherId && !state.unlockedSkills.includes(id));
}

export function buildEntities(state: GameState): WorldEntity[] {
  const step = readStep(state);
  const index = stepIndex(step);
  const past = (s: Step): boolean => index >= stepIndex(s);
  /** Geng Besi hold the kampung court until Uncle Raju has sent the player off to find a team. */
  const gengOnCourt = !past('recruit');
  const hasTeam = state.recruits.length >= RECRUITS_NEEDED;

  const out: WorldEntity[] = [];
  const news = (id: string): MarkerKind | null => (hasNews(state, id) ? 'talk' : null);

  function npc(
    id: string,
    place: Place,
    marker: MarkerKind | null,
    opts: { prompt?: string; pose?: NpcPose; name?: string } = {},
  ): void {
    const who = castMember(id);
    if (!who) return;
    out.push({
      id,
      kind: 'npc',
      name: opts.name ?? who.name,
      look: who.look,
      x: place.x,
      z: place.z,
      yaw: place.yaw,
      marker,
      pose: opts.pose ?? 'idle',
      prompt: opts.prompt ?? LABELS.prompt.talk,
    });
  }

  /** A character who teaches: 'skill' until everything is learned, then `after`. */
  const teacher = (id: string, after: MarkerKind | null): MarkerKind | null =>
    skillsToLearn(state, id).length > 0 ? 'skill' : after;

  /** A ladder opponent: quest when it is their turn, a friendly rematch once beaten. */
  function giver(rung: Rung, place: Place, pose?: NpcPose): void {
    const theirTurn = step === rung.step;
    const beaten = index > stepIndex(rung.step);
    npc(rung.giver, place, theirTurn ? 'quest' : beaten ? 'match' : news(rung.giver), {
      prompt: theirTurn || beaten ? LABELS.prompt.challenge : LABELS.prompt.talk,
      pose,
    });
  }
  const [flats, otai, school] = LADDER;

  /* ---------------- home ---------------- */
  // Beside the door, not on it: the player spawns on home_door.
  npc('mak', at('home_door', 1.8, -0.4, Math.atan2(-1, -0.6)), step === 'intro' ? 'quest' : news('mak'));
  npc('kiah', at('home_street'), news('kiah'));

  /* ---------------- the mamak ---------------- */
  const rajuQuest = step === 'raju' || step === 'team' || step === 'pep';
  npc(
    'raju',
    // He closes the stall to watch the final.
    step === 'final' ? at('rival_side', 0, -2.4) : at('mamak_front'),
    rajuQuest ? 'quest' : past('recruit') ? teacher('raju', news('raju')) : news('raju'),
    { name: past('recruit') ? undefined : LABELS.name.uncle },
  );
  // Uncle Sami holds court at his table; the town scene gives a seated character a stool.
  giver(otai, at('mamak_table'), 'sit');
  npc('lim', at('mamak_counter'), news('lim'));

  /* ---------------- the kampung court ---------------- */
  npc('din', at('court_bench'), news('din'), { pose: 'sit' });
  const pickupOpen = hasTeam && !gengOnCourt;
  npc('zul', at('court_south'), pickupOpen ? 'match' : news('zul'), {
    prompt: pickupOpen ? LABELS.prompt.play : LABELS.prompt.talk,
  });

  /* ---------------- Geng Besi: the court first, then their own cage ---------------- */
  const farisQuest = step === 'court' || step === 'final';
  npc(
    'faris',
    gengOnCourt ? at('court_center') : at('rival_gate', 0, 0, SOUTH),
    farisQuest ? 'quest' : step === 'free' ? 'match' : news('faris'),
    { prompt: step === 'final' || step === 'free' ? LABELS.prompt.challenge : LABELS.prompt.talk },
  );
  npc('keong', gengOnCourt ? at('court_west') : at('rival_gate', -2.4, -0.6, SOUTH), news('keong'));
  npc('jet', gengOnCourt ? at('court_east') : at('rival_gate', 2.4, -0.6, SOUTH), news('jet'));

  /* ---------------- the four recruits: alone around town, then together on the court ---------------- */
  const recruitMarker = (id: string): MarkerKind | null =>
    hasRecruit(state, id) ? news(id) : past('recruit') ? 'recruit' : news(id);

  const adiIn = hasRecruit(state, 'adi');
  npc('adi', adiIn ? at('court_center', -1.2, -0.6) : at('court_north'), recruitMarker('adi'), {
    prompt: !adiIn && past('recruit') ? LABELS.prompt.challenge : LABELS.prompt.talk,
  });

  const meiIn = hasRecruit(state, 'meiling');
  npc('meiling', meiIn ? at('court_east') : at('park_center'), recruitMarker('meiling'), {
    pose: meiIn ? 'idle' : 'juggle',
  });

  const tembokIn = hasRecruit(state, 'tembok');
  npc('tembok', tembokIn ? at('court_west') : at('park_gate'), recruitMarker('tembok'));
  npc('aina', tembokIn ? at('court_west', -0.5, 1.9) : at('park_gate', 0.9, 1.6), news('aina'));

  const kaviIn = hasRecruit(state, 'kavi');
  npc('kavi', kaviIn ? at('court_center', 2.4, 1.2) : at('school_corner'), recruitMarker('kavi'));

  /* ---------------- Flat Seri Bayu ---------------- */
  giver(flats, at('flats_front'));
  npc('chong', at('flats_front', 2.2, 0.5), news('chong'));
  npc('siva', at('flats_door'), news('siva'));
  npc('yana', at('flats_side'), teacher('yana', news('yana')));

  /* ---------------- the school ---------------- */
  giver(school, at('school_gate'));
  npc('darren', at('school_gate', 2.3, 0.4), news('darren'));
  npc('prakash', at('school_gate', -2.3, 0.4), news('prakash'));

  /* ---------------- the park: skills and free practice ---------------- */
  npc('joe', at('park_wall'), teacher('joe', 'minigame'), { prompt: LABELS.prompt.train });
  npc('ijat', at('park_bench'), teacher('ijat', 'minigame'), { prompt: LABELS.prompt.train, pose: 'juggle' });

  /* ---------------- the scout: at the school fence, then the final, then the bus stop ---------------- */
  if (past('school')) {
    const place = step === 'final' ? at('rival_side') : step === 'free' ? at('bus_stop') : at('school_side');
    npc('rahim', place, news('rahim'), { name: step === 'free' ? undefined : LABELS.name.stranger });
  }

  /* ---------------- Aina's lost ball, beside the rival cage ---------------- */
  if (flagNum(state, FLAG.favour) === 1 && !tembokIn) {
    const place = at('rival_side', -2, 2.2, 0);
    out.push({
      id: BALL_ID,
      kind: 'item',
      name: LABELS.name.ball,
      x: place.x,
      z: place.z,
      yaw: 0,
      // No marker: the pickup glows by itself and finding it is the point.
      marker: null,
      prompt: LABELS.prompt.pickUp,
    });
  }

  return out;
}
