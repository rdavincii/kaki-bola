/**
 * KAKI BOLA — skill moves. Owned by the Technical Director. READ-ONLY.
 * The Match department implements the effects. The Narrative department
 * writes the teaching quests. The UI department shows them.
 */
import type { SkillId } from '../core/contracts';

export interface SkillDef {
  id: SkillId;
  name: string;
  /** 'dribble' moves need the ball at your feet. 'shot' moves are a special shot. */
  kind: 'dribble' | 'shot';
  desc: string;
  /** What it does in a match, for the Match department. */
  effect: string;
  /** Seconds before it can be used again. */
  cooldown: number;
  /** Player level needed before the teacher will teach it. */
  levelReq: number;
  /** Id in CAST (src/data/cast.ts). */
  teacherId: string;
  /** Challenge the teacher sets. */
  challenge: { type: 'juggle' | 'targets' | 'duel'; goal: number; fixtureId?: string };
}

export const SKILLS: Record<SkillId, SkillDef> = {
  stepover: {
    id: 'stepover',
    name: 'Step-over',
    kind: 'dribble',
    desc: 'Fake one way, burst the other.',
    effect:
      'For 0.8 s the carrier cannot be tackled and gets a short speed burst. Nearby defenders facing the carrier are wrong-footed (brief stun).',
    cooldown: 6,
    levelReq: 2,
    teacherId: 'raju',
    challenge: { type: 'juggle', goal: 8 },
  },
  nutmeg: {
    id: 'nutmeg',
    name: 'Nutmeg',
    kind: 'dribble',
    desc: 'Through their legs, round the other side.',
    effect:
      'Armed for 0.6 s: as soon as a defender close in front faces the carrier, the ball goes between their legs and the carrier runs round to collect it. The defender is left standing. Nothing happens, and nothing is spent, when nobody is there.',
    cooldown: 6,
    levelReq: 2,
    teacherId: 'ijat',
    challenge: { type: 'juggle', goal: 10 },
  },
  roulette: {
    id: 'roulette',
    name: 'Roulette',
    kind: 'dribble',
    desc: 'Spin over the ball and leave them standing.',
    effect:
      'A 360 spin lasting 0.7 s: the carrier keeps the ball, is immune to tackles, and turns to the stick direction on exit. Tacklers who lunge during it are stunned longer.',
    cooldown: 8,
    levelReq: 3,
    teacherId: 'yana',
    challenge: { type: 'duel', goal: 1, fixtureId: 'duel_yana' },
  },
  powershot: {
    id: 'powershot',
    name: 'Power Shot',
    kind: 'shot',
    desc: 'Laces through it. Pure pace.',
    effect:
      'An instant full-power low shot at the goal, about 40% faster than a normal full shot, with a short wind-up. Knocks back a blocker.',
    cooldown: 10,
    levelReq: 4,
    teacherId: 'joe',
    challenge: { type: 'targets', goal: 60 },
  },
  rainbow: {
    id: 'rainbow',
    name: 'Rainbow Flick',
    kind: 'dribble',
    desc: 'Heel it over their head.',
    effect:
      'Lobs the ball in an arc about 4 m ahead over any defender; the carrier runs through and regains it first unless someone else is already there.',
    cooldown: 9,
    levelReq: 5,
    teacherId: 'ijat',
    challenge: { type: 'juggle', goal: 20 },
  },
  curveshot: {
    id: 'curveshot',
    name: 'Curve Shot',
    kind: 'shot',
    desc: 'Bend it round the last man.',
    effect:
      'A shot that starts wide and curls back toward the far corner of the goal, swerving around defenders in the direct line. Very accurate, medium pace.',
    cooldown: 10,
    levelReq: 6,
    teacherId: 'raju',
    challenge: { type: 'targets', goal: 90 },
  },
};

export const SKILL_IDS = Object.keys(SKILLS) as SkillId[];
