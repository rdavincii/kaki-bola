/**
 * QA 1: progression gates with the REAL systems + REAL story + real data.
 *   npx tsx scripts/qa/progression.ts
 */
import { SKILLS, SKILL_IDS } from '../../src/data/skills';
import { FIXTURES } from '../../src/data/fixtures';
import { Game, line, type MatchPlan } from './harness';

let failures = 0;
const fail = (msg: string): void => {
  failures++;
  line('FAIL ', msg);
};

function learnable(g: Game): string {
  return SKILL_IDS.filter((id) => g.state.level >= SKILLS[id].levelReq).join(',') || '-';
}

function invariants(g: Game, where: string): void {
  const o = g.story.getObjective();
  if (!o) return fail(`${where}: no objective`);
  if (g.step !== 'free') {
    if (!o.target) fail(`${where}: step ${g.step} has no objective target`);
    else if (!g.story.getEntities().some((e) => e.x === o.target!.x && e.z === o.target!.z)) fail(`${where}: nobody at the objective target`);
  }
  if (g.state.lineup.some((id) => !g.state.recruits.includes(id))) fail(`${where}: lineup has a non-recruit`);
  if (g.state.lineup.length > 2) fail(`${where}: lineup > 2`);
  if (g.state.recruits.length >= 2 && g.state.lineup.length < 2) fail(`${where}: lineup not filled (${g.state.lineup})`);
  if (g.errors.length) {
    fail(`${where}: errors: ${g.errors.join(' | ')}`);
    g.errors.length = 0;
  }
  if (g.state.story.flags.pending !== undefined && g.sceneId === 'roam') fail(`${where}: pending flag left: ${g.state.story.flags.pending}`);
}

interface RouteOpts {
  label: string;
  /** Plans used, in order, for each fixture id. The last one repeats. */
  plans?: Record<string, MatchPlan[]>;
  /** Minigame scores used, in order, per challengeId. */
  minis?: Record<string, number[]>;
  default3v3?: MatchPlan;
}

async function followObjective(opts: RouteOpts): Promise<Game> {
  const g = await Game.fresh('striker');
  const used: Record<string, number> = {};
  const seenAt: Record<string, string> = {};
  let lastStep = '';
  let actions = 0;
  line(`\n== ${opts.label} ==`);
  while (g.step !== 'free') {
    if (++actions > 80) {
      fail(`${opts.label}: more than 80 actions, stuck at ${g.step}`);
      break;
    }
    invariants(g, `${opts.label} #${actions} ${g.step}`);
    if (g.step !== lastStep) {
      lastStep = g.step;
      line(`  step ${g.step.padEnd(8)} L${g.state.level} total ${String(g.totalXp()).padStart(4)}xp  pts ${g.state.attributePoints}  learnable: ${learnable(g)}`);
      for (const id of SKILL_IDS) if (!seenAt[id] && g.state.level >= SKILLS[id].levelReq) seenAt[id] = g.step;
    }
    const target = g.story.getObjective()!.target!;
    const here = g.story.getEntities().find((e) => e.x === target.x && e.z === target.z)!;

    // Plan the result of whatever this interaction starts.
    const fixtureGuess =
      here.id === 'adi' ? 'duel_adi' : g.step === 'flats' ? 'match_flats' : g.step === 'otai' ? 'match_otai' : g.step === 'school' ? 'match_school' : g.step === 'final' ? 'match_final' : '';
    if (fixtureGuess) {
      const list = opts.plans?.[fixtureGuess];
      if (list) {
        const i = Math.min(used[fixtureGuess] ?? 0, list.length - 1);
        used[fixtureGuess] = (used[fixtureGuess] ?? 0) + 1;
        g.nextMatch = list[i];
      } else if (FIXTURES[fixtureGuess].teamSize === 3 && opts.default3v3) {
        g.nextMatch = opts.default3v3;
      }
    }
    const mk = `recruit:${here.id}`;
    if (opts.minis?.[mk]) {
      const list = opts.minis[mk];
      const i = Math.min(used[mk] ?? 0, list.length - 1);
      used[mk] = (used[mk] ?? 0) + 1;
      g.nextMini = [{ score: list[i] }];
    }
    await g.act(here.id);
  }
  invariants(g, `${opts.label} end`);
  for (const id of SKILL_IDS) if (!seenAt[id] && g.state.level >= SKILLS[id].levelReq) seenAt[id] = 'free';
  line(`  step free     L${g.state.level} total ${g.totalXp()}xp  pts ${g.state.attributePoints}`);
  line(`  ${actions} interactions; recruits ${g.state.recruits}; lineup ${g.state.lineup}; stats ${JSON.stringify(g.state.stats)}`);
  line(`  completed ${g.state.completedFixtures}; ending ${g.state.story.flags.ending}; flags ${JSON.stringify(g.state.story.flags)}`);
  line(`  skill gate first open at step: ${SKILL_IDS.map((id) => `${id}(L${SKILLS[id].levelReq})=${seenAt[id] ?? 'NEVER'}`).join('  ')}`);
  for (const id of SKILL_IDS) if (!seenAt[id]) fail(`${opts.label}: ${id} level gate never reached`);
  for (const l of g.log) line('     ' + l);
  return g;
}

async function main(): Promise<void> {
  /* Typical winner. */
  await followObjective({ label: 'S1 story only, wins everything (player 2 goals 1 assist per 3v3)' });

  /* Worst-case winner: scrapes every win, scores nothing himself, juggles exactly the goal. */
  const scrape: MatchPlan = { won: true, gf: 5, ga: 4, playerGoals: 0, playerAssists: 0 };
  await followObjective({
    label: 'S0 story only, minimum XP (0 goals/assists in 3v3, 3-2 duel, juggle = goal)',
    default3v3: scrape,
    plans: { duel_adi: [{ won: true, gf: 3, ga: 2 }] },
    minis: { 'recruit:meiling': [10] },
  });

  /* Loses on the way: shut-outs, a forfeit, failed challenge, lost finals. */
  const lose: MatchPlan = { won: false, gf: 2, ga: 5, playerGoals: 1, playerAssists: 0 };
  const shut: MatchPlan = { won: false, gf: 0, ga: 5, playerGoals: 0, playerAssists: 0 };
  const forfeit: MatchPlan = { won: false, gf: 0, ga: 1, forfeited: true, playerGoals: 0, playerAssists: 0 };
  await followObjective({
    label: 'L1 loses on the way, wins the final at the 3rd try',
    default3v3: scrape,
    plans: {
      duel_adi: [{ won: false, gf: 1, ga: 3 }, { won: false, gf: 0, ga: 3 }, { won: true, gf: 3, ga: 2 }],
      match_flats: [shut, forfeit, lose, scrape],
      match_otai: [lose, scrape],
      match_school: [shut, shut, scrape],
      match_final: [{ won: false, gf: 1, ga: 5, playerGoals: 0, playerAssists: 0 }, forfeit, scrape],
    },
    minis: { 'recruit:meiling': [3, 9, 10] },
  });

  /* Respect ending through a narrow loss, then through three heavy losses. */
  const a = await followObjective({
    label: 'L2 loses the final 3-5 (respect, close)',
    default3v3: scrape,
    plans: { match_final: [{ won: false, gf: 3, ga: 5, playerGoals: 1, playerAssists: 0 }] },
  });
  if (a.state.story.flags.ending !== 'respect') fail('L2: expected the respect ending');
  const b = await followObjective({
    label: 'L3 loses the final 0-5 three times (respect, grit)',
    default3v3: scrape,
    plans: { match_final: [shut] },
  });
  if (b.state.story.flags.ending !== 'respect') fail('L3: expected the respect ending');
  if (b.state.story.flags.finalLosses !== 3) fail(`L3: finalLosses ${b.state.story.flags.finalLosses}`);

  line(failures === 0 ? '\nOK progression routes' : `\n${failures} FAILURE(S)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
