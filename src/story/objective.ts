/**
 * The main-line objective: always the next step and where it is.
 * The target is read from the entity list, so it can never point at an empty spot.
 */
import type { GameState, Objective, Vec2 } from '../core/contracts';
import { fill } from './cast';
import { buildEntities } from './entities';
import { LADDER, RECRUIT_ORDER } from './quests';
import { RECRUITS_NEEDED, hasRecruit, readStep, type Step } from './state';
import { LABELS } from './text/ui';

/** Who the objective points at for each step. null = nowhere in particular. */
function targetId(state: GameState, step: Step): string | null {
  switch (step) {
    case 'intro':
      return 'mak';
    case 'court':
    case 'final':
      return 'faris';
    case 'raju':
    case 'team':
    case 'pep':
      return 'raju';
    case 'recruit':
      return RECRUIT_ORDER.find((id) => !hasRecruit(state, id)) ?? null;
    case 'free':
      return null;
    default:
      return LADDER.find((rung) => rung.step === step)?.giver ?? null;
  }
}

export function buildObjective(state: GameState): Objective {
  const step = readStep(state);
  const label = LABELS.objective[step];

  const id = targetId(state, step);
  const entity = id ? buildEntities(state).find((e) => e.id === id) : undefined;
  const target: Vec2 | null = entity ? { x: entity.x, z: entity.z } : null;

  const vars = {
    n: Math.min(state.recruits.length, RECRUITS_NEEDED),
    list: RECRUIT_ORDER.filter((r) => !hasRecruit(state, r))
      .map((r) => LABELS.recruitHint[r] ?? r)
      .join(', '),
  };
  return { title: fill(label.title, vars), text: fill(label.text, vars), target };
}
