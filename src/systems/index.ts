/**
 * KAKI BOLA — progression and squad. Owned by the Systems department.
 *
 * XP, levels, attribute points, the position bonus, skill unlocks and the squad.
 * This module changes `ctx.state` in place and emits events; it never calls the UI or
 * any other department. Every tuning number lives in balance.ts, the award maths in
 * awards.ts.
 */
import type {
  AttributeKey,
  Attributes,
  CharacterLook,
  GameContext,
  MatchResult,
  MinigameKind,
  MinigameResult,
  PlayerProfile,
  Position,
  ProgressionApi,
  SkillId,
  TeamMember,
  XpAward,
} from '../core/contracts';
import { ATTRIBUTE_KEYS, ATTR_MAX, ATTR_MIN, POSITIONS, profileToLook } from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { FIXTURES } from '../data/fixtures';
import { MOVES } from '../data/moves';
import { SKILLS } from '../data/skills';
import { matchLines, minigameLines } from './awards';
import type { AwardLine } from './awards';
import {
  COLLECTIBLE_XP,
  FALLBACK_ATTRIBUTE,
  LABELS,
  LINEUP_SIZE,
  MAX_LEVEL,
  POINTS_PER_LEVEL,
  POINT_VALUE,
  POSITION_BONUS,
  RECRUIT_GROWTH,
  RETRAIN,
  START_ATTRIBUTES,
  XP_TO_NEXT,
} from './balance';

/** Member id of the user's own character in a team. */
const PLAYER_ID = 'player';
const DEFAULT_POSITION: Position = 'striker';

/** Look used only when a team is asked for before a profile exists. */
const FALLBACK_LOOK: CharacterLook = {
  skinTone: 0xdba670,
  hairStyle: 'short',
  hairColor: 0x1c1c22,
  kitColor: 0xe23d28,
  shortsColor: 0x26263a,
  outfit: 'kit',
  accessory: 'none',
  build: 'normal',
  scale: 1,
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function hasOwn(record: object, key: unknown): key is string {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key);
}

/** A whole number inside [lo, hi]. Anything that is not a finite number becomes `fallback`. */
function clampInt(value: unknown, lo: number, hi: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(value)));
}

function isPosition(value: unknown): value is Position {
  return POSITIONS.includes(value as Position);
}

function isSkillId(value: unknown): value is SkillId {
  return hasOwn(SKILLS, value);
}

function isRecruitId(value: unknown): value is string {
  return hasOwn(RECRUITS, value);
}

function isAttributeKey(value: unknown): value is AttributeKey {
  return ATTRIBUTE_KEYS.includes(value as AttributeKey);
}

/** The entries of `list` that pass `ok`, in order, without duplicates, at most `max`. */
function cleanList<T>(list: unknown, ok: (value: unknown) => value is T, max = Infinity): T[] {
  const out: T[] = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (out.length >= max) break;
    if (ok(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The best attributes of each recruit: they grow fastest (see RECRUIT_GROWTH). */
const signatureCache = new Map<string, AttributeKey[]>();
function signatureAttributes(id: string, base: Attributes): AttributeKey[] {
  let keys = signatureCache.get(id);
  if (!keys) {
    // Stable sort: ties keep the order of ATTRIBUTE_KEYS.
    keys = [...ATTRIBUTE_KEYS].sort((a, b) => base[b] - base[a]).slice(0, RECRUIT_GROWTH.signatureCount);
    signatureCache.set(id, keys);
  }
  return keys;
}

/* ------------------------------------------------------------------ */
/* The module                                                          */
/* ------------------------------------------------------------------ */

export function createProgression(ctx: GameContext): ProgressionApi {
  const state = ctx.state;

  /*
   * Session memory. Main updates `completedFixtures` and `records` before it asks for the
   * award, so by then the state can no longer say whether a win or a record is new.
   * These mirrors hold the values from before the award. They are rebuilt from the save
   * when the game boots and reset by startCareer().
   */
  const wonBefore = new Set<string>();
  const knownBest: Record<MinigameKind, number> = { juggle: 0, targets: 0 };
  /** Challenges whose pass bonus has been paid, and collectibles already paid, this session. */
  const paidChallenges = new Set<string>();
  const paidCollectibles = new Set<string>();

  function resetSessionMemory(): void {
    wonBefore.clear();
    paidChallenges.clear();
    paidCollectibles.clear();
    if (Array.isArray(state.completedFixtures)) {
      for (const id of state.completedFixtures) if (typeof id === 'string') wonBefore.add(id);
    }
    knownBest.juggle = clampInt(state.records?.bestJuggle, 0, Number.MAX_SAFE_INTEGER, 0);
    knownBest.targets = clampInt(state.records?.bestTargets, 0, Number.MAX_SAFE_INTEGER, 0);
  }

  /**
   * Make the fields this module owns safe to use, whatever an old or damaged save holds:
   * a level beyond the cap, a lineup with a non-recruit, an id that no longer exists.
   * Cheap when everything is already fine (it rewrites an array only when it is wrong).
   */
  function repair(): void {
    state.level = clampInt(state.level, 1, MAX_LEVEL, 1);
    state.xp = state.level >= MAX_LEVEL ? 0 : clampInt(state.xp, 0, Number.MAX_SAFE_INTEGER, 0);
    state.attributePoints = clampInt(state.attributePoints, 0, Number.MAX_SAFE_INTEGER, 0);

    if (!state.attributes || typeof state.attributes !== 'object') {
      state.attributes = { ...START_ATTRIBUTES[currentPosition()] };
    }
    for (const key of ATTRIBUTE_KEYS) {
      state.attributes[key] = clampInt(state.attributes[key], ATTR_MIN, ATTR_MAX, FALLBACK_ATTRIBUTE);
    }

    if (state.profile && !isPosition(state.profile.position)) state.profile.position = DEFAULT_POSITION;

    const skills = cleanList(state.unlockedSkills, isSkillId);
    if (!Array.isArray(state.unlockedSkills) || !sameList(skills, state.unlockedSkills)) {
      state.unlockedSkills = skills;
    }
    if (state.equippedSkill !== null && !state.unlockedSkills.includes(state.equippedSkill)) {
      state.equippedSkill = null;
    }

    const recruits = cleanList(state.recruits, isRecruitId);
    if (!Array.isArray(state.recruits) || !sameList(recruits, state.recruits)) state.recruits = recruits;

    const lineup = cleanList(state.lineup, isRecruited, LINEUP_SIZE);
    if (!Array.isArray(state.lineup) || !sameList(lineup, state.lineup)) state.lineup = lineup;
  }

  function isRecruited(id: unknown): id is string {
    return isRecruitId(id) && Array.isArray(state.recruits) && state.recruits.includes(id);
  }

  function currentPosition(): Position {
    const position = state.profile?.position;
    return isPosition(position) ? position : DEFAULT_POSITION;
  }

  function currentLevel(): number {
    return clampInt(state.level, 1, MAX_LEVEL, 1);
  }

  function changed(): void {
    ctx.events.emit('state:changed', {});
  }

  /* ---------------- XP and levels ---------------- */

  function xpNeeded(level: number): number {
    const index = clampInt(level, 1, XP_TO_NEXT.length, 1) - 1;
    return XP_TO_NEXT[index];
  }

  function emptyAward(lines: AwardLine[]): XpAward {
    const level = currentLevel();
    return { total: 0, lines, levelBefore: level, levelAfter: level, pointsGained: 0 };
  }

  /** Apply itemised XP: level-ups, points, events. Lines with no XP are kept for the result screen. */
  function grant(lines: AwardLine[], reason: string): XpAward {
    repair();
    let total = 0;
    for (const line of lines) {
      line.xp = clampInt(line.xp, 0, Number.MAX_SAFE_INTEGER, 0);
      total += line.xp;
    }
    if (total <= 0) return emptyAward(lines);

    const levelBefore = state.level;
    let pointsGained = 0;
    if (state.level < MAX_LEVEL) {
      state.xp += total;
      while (state.level < MAX_LEVEL && state.xp >= xpNeeded(state.level)) {
        state.xp -= xpNeeded(state.level);
        state.level += 1;
        state.attributePoints += POINTS_PER_LEVEL;
        pointsGained += POINTS_PER_LEVEL;
      }
      // Nothing to collect toward at the cap.
      if (state.level >= MAX_LEVEL) state.xp = 0;
    }

    ctx.events.emit('xp:gained', { amount: total, reason });
    for (let level = levelBefore + 1; level <= state.level; level++) {
      ctx.events.emit('level:up', { level, points: POINTS_PER_LEVEL });
    }
    changed();
    return { total, lines, levelBefore, levelAfter: state.level, pointsGained };
  }

  function addXp(amount: number, reason: string): XpAward {
    const xp = clampInt(amount, 0, Number.MAX_SAFE_INTEGER, 0);
    const label = typeof reason === 'string' && reason.length > 0 ? reason : 'XP';
    if (xp <= 0) return emptyAward([]);
    return grant([{ label, xp }], label);
  }

  function awardMatch(result: MatchResult): XpAward {
    repair();
    const fixtureId = typeof result.fixtureId === 'string' ? result.fixtureId : '';
    const fixture = hasOwn(FIXTURES, fixtureId) ? FIXTURES[fixtureId] : undefined;
    const lines = matchLines({
      result,
      fixture,
      level: state.level,
      alreadyWon: wonBefore.has(fixtureId),
    });
    if (result.won && !result.forfeited) wonBefore.add(fixtureId);
    return grant(lines, lines[0].label);
  }

  function awardMinigame(result: MinigameResult): XpAward {
    repair();
    const kind: MinigameKind = result.kind === 'targets' ? 'targets' : 'juggle';
    // One bonus per challenge. A challenge without an id is told apart by kind and goal.
    const challengeKey =
      typeof result.challengeId === 'string' && result.challengeId.length > 0
        ? `id:${result.challengeId}`
        : `goal:${kind}:${String(result.goal)}`;

    const { lines, paysChallenge } = minigameLines({
      result,
      previousBest: knownBest[kind],
      challengePaid: paidChallenges.has(challengeKey),
    });
    if (paysChallenge) paidChallenges.add(challengeKey);

    if (!result.quit) {
      const record = kind === 'juggle' ? state.records?.bestJuggle : state.records?.bestTargets;
      knownBest[kind] = Math.max(
        knownBest[kind],
        clampInt(record, 0, Number.MAX_SAFE_INTEGER, 0),
        clampInt(result.score, 0, Number.MAX_SAFE_INTEGER, 0),
      );
    }
    return grant(lines, LABELS.minigameReason[kind]);
  }

  function awardCollectible(id: string): XpAward {
    repair();
    const key = String(id);
    if (paidCollectibles.has(key)) return emptyAward([{ label: LABELS.collectibleRepeat, xp: 0 }]);
    paidCollectibles.add(key);
    return grant([{ label: LABELS.collectible, xp: COLLECTIBLE_XP }], LABELS.collectible);
  }

  /* ---------------- Attributes and position ---------------- */

  function positionBonus(position: Position): Partial<Attributes> {
    return isPosition(position) ? { ...POSITION_BONUS[position] } : {};
  }

  function effectiveAttributes(): Attributes {
    const bonus = state.profile ? POSITION_BONUS[currentPosition()] : {};
    const out = {} as Attributes;
    for (const key of ATTRIBUTE_KEYS) {
      const base = clampInt(state.attributes?.[key], ATTR_MIN, ATTR_MAX, FALLBACK_ATTRIBUTE);
      out[key] = clampInt(base + (bonus[key] ?? 0), ATTR_MIN, ATTR_MAX, base);
    }
    return out;
  }

  function spendPoint(attr: AttributeKey): boolean {
    repair();
    if (!isAttributeKey(attr)) return false;
    if (state.attributePoints < 1) return false;
    if (state.attributes[attr] >= ATTR_MAX) return false;
    state.attributes[attr] = Math.min(ATTR_MAX, state.attributes[attr] + POINT_VALUE);
    state.attributePoints -= 1;
    changed();
    return true;
  }

  /**
   * Move to another position. The position bonus moves at once; base attributes and spent
   * points stay. Costs RETRAIN.costPoints unspent attribute points, free at the level cap
   * (see balance.ts). False when there is no profile, the position is the current one or
   * unknown, or the player cannot pay.
   */
  function retrainPosition(position: Position): boolean {
    repair();
    if (!state.profile || !isPosition(position)) return false;
    if (position === state.profile.position) return false;
    const free = RETRAIN.freeAtMaxLevel && state.level >= MAX_LEVEL;
    const cost = free ? 0 : RETRAIN.costPoints;
    if (state.attributePoints < cost) return false;
    state.attributePoints -= cost;
    state.profile.position = position;
    changed();
    return true;
  }

  /* ---------------- Skills ---------------- */

  function canLearnSkill(id: SkillId): boolean {
    if (!isSkillId(id)) return false;
    if (Array.isArray(state.unlockedSkills) && state.unlockedSkills.includes(id)) return false;
    return currentLevel() >= SKILLS[id].levelReq;
  }

  function unlockSkill(id: SkillId): void {
    repair();
    if (!isSkillId(id)) {
      console.warn(`[systems] unknown skill "${String(id)}"`);
      return;
    }
    if (state.unlockedSkills.includes(id)) return;
    state.unlockedSkills.push(id);
    // A prompted move has its own moment; it is no use as the move of a plain tap.
    if (state.equippedSkill === null && !MOVES[id].prompted) state.equippedSkill = id;
    ctx.events.emit('skill:unlocked', { id });
    changed();
  }

  function equipSkill(id: SkillId | null): void {
    repair();
    const next = id === null || id === undefined ? null : id;
    if (next !== null && !state.unlockedSkills.includes(next)) return;
    if (state.equippedSkill === next) return;
    state.equippedSkill = next;
    changed();
  }

  /* ---------------- Squad ---------------- */

  function recruit(id: string): void {
    repair();
    if (!isRecruitId(id)) {
      console.warn(`[systems] unknown recruit "${String(id)}"`);
      return;
    }
    if (state.recruits.includes(id)) return;
    state.recruits.push(id);
    if (state.lineup.length < LINEUP_SIZE) state.lineup.push(id);
    ctx.events.emit('recruit:joined', { id });
    changed();
  }

  function setLineup(ids: string[]): void {
    repair();
    const next = cleanList(ids, isRecruited, LINEUP_SIZE);
    if (sameList(next, state.lineup)) return;
    state.lineup.length = 0;
    state.lineup.push(...next);
    changed();
  }

  function playerSkills(): SkillId[] {
    const unlocked = cleanList(state.unlockedSkills, isSkillId);
    const equipped = state.equippedSkill;
    if (equipped === null || !unlocked.includes(equipped)) return unlocked;
    return [equipped, ...unlocked.filter((skill) => skill !== equipped)];
  }

  function playerMember(): TeamMember {
    const profile = state.profile;
    const name = profile && typeof profile.name === 'string' && profile.name.trim() ? profile.name : 'You';
    return {
      id: PLAYER_ID,
      name,
      look: profile ? profileToLook(profile) : { ...FALLBACK_LOOK },
      position: currentPosition(),
      attributes: effectiveAttributes(),
      isPlayer: true,
      skills: playerSkills(),
    };
  }

  function recruitMember(id: string): TeamMember {
    const steps = currentLevel() - 1;
    if (!isRecruitId(id)) {
      // Not a known recruit (an id from another build, or a caller's mistake): a plain stand-in.
      console.warn(`[systems] unknown recruit "${String(id)}", using a stand-in`);
      const attributes = {} as Attributes;
      for (const key of ATTRIBUTE_KEYS) {
        attributes[key] = clampInt(
          FALLBACK_ATTRIBUTE + steps * RECRUIT_GROWTH.otherPerLevel,
          ATTR_MIN,
          ATTR_MAX,
          FALLBACK_ATTRIBUTE,
        );
      }
      return {
        id: String(id),
        name: 'Kawan',
        look: { ...FALLBACK_LOOK },
        position: 'playmaker',
        attributes,
        isPlayer: false,
        skills: [],
      };
    }

    const def = RECRUITS[id];
    const signature = signatureAttributes(id, def.attributes);
    const attributes = {} as Attributes;
    for (const key of ATTRIBUTE_KEYS) {
      const perLevel = signature.includes(key) ? RECRUIT_GROWTH.signaturePerLevel : RECRUIT_GROWTH.otherPerLevel;
      attributes[key] = clampInt(def.attributes[key] + steps * perLevel, ATTR_MIN, ATTR_MAX, def.attributes[key]);
    }
    return {
      id: def.id,
      name: def.name,
      look: def.look,
      position: def.position,
      attributes,
      isPlayer: false,
      skills: cleanList(def.skills, isSkillId),
    };
  }

  function squad(): TeamMember[] {
    return cleanList(state.recruits, isRecruitId).map(recruitMember);
  }

  function buildTeam(teamSize: 1 | 2 | 3): TeamMember[] {
    const size = clampInt(teamSize, 1, LINEUP_SIZE + 1, LINEUP_SIZE + 1);
    const recruits = cleanList(state.recruits, isRecruitId);
    // The chosen starters first, then the other recruits in the order they joined.
    const order = cleanList(state.lineup, isRecruited, LINEUP_SIZE);
    for (const id of recruits) if (!order.includes(id)) order.push(id);

    const team: TeamMember[] = [playerMember()];
    for (const id of order) {
      if (team.length >= size) break;
      team.push(recruitMember(id));
    }
    return team;
  }

  /* ---------------- Career start ---------------- */

  function startCareer(profile: PlayerProfile): void {
    const position = isPosition(profile.position) ? profile.position : DEFAULT_POSITION;
    state.profile = { ...profile, position };
    state.level = 1;
    state.xp = 0;
    state.attributePoints = 0;
    state.attributes = { ...START_ATTRIBUTES[position] };
    // Main has already reset the state; these are this module's own fields, so a career
    // is clean even when it has not.
    state.unlockedSkills = [];
    state.equippedSkill = null;
    state.recruits = [];
    state.lineup = [];
    repair();
    resetSessionMemory();
    changed();
  }

  // Reading the save is allowed here; no other department is touched.
  repair();
  resetSessionMemory();

  return {
    maxLevel: MAX_LEVEL,
    startCareer,
    xpNeeded,
    addXp,
    awardMatch,
    awardMinigame,
    awardCollectible,
    spendPoint,
    pointValue: POINT_VALUE,
    positionBonus,
    effectiveAttributes,
    retrainPosition,
    canLearnSkill,
    unlockSkill,
    equipSkill,
    recruit,
    setLineup,
    playerMember,
    recruitMember,
    squad,
    buildTeam,
  };
}
