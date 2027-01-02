/**
 * QA 4: flows nobody has run, with the real systems + story.
 *   npx tsx scripts/qa/flows.ts
 */
import { RECRUIT_IDS } from '../../src/data/cast';
import { SKILLS, SKILL_IDS } from '../../src/data/skills';
import type { SkillId } from '../../src/core/contracts';
import { Game, line, rawSave, resetState, saveState, settle, type MatchPlan } from './harness';

let failures = 0;
const fail = (msg: string): void => {
  failures++;
  line('FAIL ', msg);
};
const ok = (cond: boolean, msg: string): void => {
  if (!cond) fail(msg);
  else line('  ok  ', msg);
};
const noErrors = (g: Game, where: string): void => {
  if (g.errors.length) fail(`${where}: ${g.errors.join(' | ')}`);
  g.errors.length = 0;
};

/** Walk the objective until `until` is the step. Wins everything. */
async function walkTo(g: Game, until: string, plan?: MatchPlan): Promise<void> {
  let n = 0;
  while (g.step !== until) {
    if (++n > 60) throw new Error(`stuck at ${g.step} going to ${until}`);
    const t = g.story.getObjective()!.target!;
    const here = g.story.getEntities().find((e) => e.x === t.x && e.z === t.z)!;
    if (plan) g.nextMatch = plan;
    await g.act(here.id);
  }
}

async function reload(g: Game): Promise<Game> {
  saveState(g.state); // pagehide
  const before = rawSave();
  const next = await Game.continueFromSave();
  void before;
  return next;
}

async function recruitsFlow(): Promise<Game> {
  line('\n== all four recruits ==');
  let g = await Game.fresh();
  await walkTo(g, 'recruit');

  // Before the mentor step nobody could be recruited; now all four carry the marker.
  for (const id of RECRUIT_IDS) ok(g.marker(id) === 'recruit', `${id} has the recruit marker`);

  /* Kavi: targets 40. Fail, quit, then pass. */
  g.nextMini = [{ score: 12 }];
  await g.act('kavi');
  ok(!g.state.recruits.includes('kavi'), 'kavi: a failed run does not recruit');
  g.nextMini = [{ score: 0, quit: true }];
  await g.act('kavi');
  ok(!g.state.recruits.includes('kavi') && g.state.story.flags.pending === undefined, 'kavi: quitting leaves nothing pending');
  g = await reload(g);
  g.nextMini = [{ score: 44 }];
  await g.act('kavi');
  ok(g.state.recruits.includes('kavi'), 'kavi recruited by targets >= 40');
  ok(g.miniParams[g.miniParams.length - 1].kind === 'targets' && g.miniParams[g.miniParams.length - 1].goal === 40, 'kavi challenge is targets/40');

  /* Danial: the favour. */
  await g.act('tembok');
  ok(g.state.story.flags.favour === 1, 'tembok: favour accepted');
  ok(g.has('item_ball'), 'the lost ball is in the town');
  g = await reload(g);
  ok(g.has('item_ball'), 'the lost ball is still there after a reload');
  await g.act('tembok');
  ok(!g.state.recruits.includes('tembok'), 'tembok waits for the ball');
  await g.act('item_ball');
  ok(g.state.story.flags.favour === 2 && !g.has('item_ball'), 'ball picked up');
  await g.act('tembok');
  ok(g.state.recruits.includes('tembok'), 'tembok recruited by the favour');
  ok(g.step === 'team', `two recruits move the story to "team" (is ${g.step})`);
  ok(g.toasts.includes('You have a team! Tell Uncle Raju.'), 'team-ready toast shown');

  /* Mei Ling: juggle 10 with a retry chain fail -> pass. */
  g.nextMini = [{ score: 4, retry: true }, { score: 11, retry: true }, { score: 2 }];
  await g.act('meiling');
  ok(g.state.recruits.includes('meiling'), 'meiling recruited: a pass earlier in a retry chain stands');

  /* Adi: duel, forfeit then lose then win. */
  g.nextMatch = { won: false, gf: 0, ga: 0, forfeited: true };
  await g.act('adi');
  ok(!g.state.recruits.includes('adi') && g.state.story.flags.pending === undefined, 'adi: forfeit changes nothing');
  g.nextMatch = { won: false, gf: 1, ga: 3 };
  await g.act('adi');
  g.nextMatch = { won: true, gf: 3, ga: 1 };
  await g.act('adi');
  ok(g.state.recruits.includes('adi'), 'adi recruited by the duel');
  ok(g.setups[g.setups.length - 1].home.members.length === 1 && g.setups[g.setups.length - 1].away.members.length === 1, 'duel is 1v1');

  ok(g.state.recruits.length === 4 && g.state.lineup.length === 2, `four recruits, two starters (${g.state.lineup})`);
  ok((g.emitted['recruit:joined'] ?? 0) + 1 >= 3, 'recruit:joined fired');
  for (const id of RECRUIT_IDS) ok(g.marker(id) !== 'recruit', `${id} no longer shows the recruit marker`);
  noErrors(g, 'recruits');
  return g;
}

async function skillsFlow(g: Game): Promise<Game> {
  line('\n== taught skill moves ==');
  // Level gate: at level 4 the teacher of rainbow (L5) and curveshot (L6) must refuse.
  line(`  level now ${g.state.level}`);
  const before = g.miniParams.length;
  if (g.state.level < 5) {
    g.picks = ['Learn the Rainbow Flick'];
    await g.act('ijat');
    ok(g.miniParams.length === before, 'ijat refuses the rainbow flick below level 5');
  }
  await walkTo(g, 'final'); // level 6 by now
  ok(g.state.level >= 6, `level ${g.state.level} at the final`);
  g = await reload(g);

  const learn = async (teacher: string, id: SkillId, pick: string | null, run: () => void): Promise<void> => {
    const n = g.emitted['skill:unlocked'] ?? 0;
    if (pick) g.picks = [pick];
    run();
    await g.act(teacher);
    ok(g.state.unlockedSkills.includes(id), `${id} learned from ${teacher}`);
    ok((g.emitted['skill:unlocked'] ?? 0) === n + 1, `${id}: skill:unlocked fired once`);
  };

  // Step-over from Raju: fail once first.
  g.picks = ['Learn the Step-over'];
  g.nextMini = [{ score: 5 }];
  await g.act('raju');
  ok(!g.state.unlockedSkills.includes('stepover'), 'stepover: failed challenge teaches nothing');
  await learn('raju', 'stepover', 'Learn the Step-over', () => (g.nextMini = [{ score: 8 }]));
  ok(g.state.equippedSkill === 'stepover', 'first skill is equipped automatically');
  ok(g.miniParams[g.miniParams.length - 1].kind === 'juggle' && g.miniParams[g.miniParams.length - 1].goal === 8, 'stepover challenge is juggle/8');

  // Roulette from Yana: duel. Lose, forfeit, win.
  g.nextMatch = { won: false, gf: 0, ga: 3 };
  await g.act('yana');
  g.nextMatch = { won: false, gf: 0, ga: 0, forfeited: true };
  await g.act('yana');
  ok(!g.state.unlockedSkills.includes('roulette'), 'roulette: lost and forfeited duels teach nothing');
  await learn('yana', 'roulette', null, () => (g.nextMatch = { won: true, gf: 3, ga: 2 }));
  ok(g.setups[g.setups.length - 1].fixtureId === 'duel_yana', 'roulette challenge is duel_yana');

  await learn('joe', 'powershot', 'Learn the Power Shot', () => (g.nextMini = [{ score: 60 }]));
  ok(g.miniParams[g.miniParams.length - 1].kind === 'targets' && g.miniParams[g.miniParams.length - 1].goal === 60, 'powershot challenge is targets/60');
  await learn('ijat', 'nutmeg', 'Learn the Nutmeg', () => (g.nextMini = [{ score: 10 }]));
  ok(g.miniParams[g.miniParams.length - 1].kind === 'juggle' && g.miniParams[g.miniParams.length - 1].goal === 10, 'nutmeg challenge is juggle/10');
  ok(g.state.equippedSkill !== 'nutmeg', 'the nutmeg is not put on a plain tap');
  await learn('ijat', 'rainbow', 'Learn the Rainbow Flick', () => (g.nextMini = [{ score: 20 }]));
  ok(g.miniParams[g.miniParams.length - 1].kind === 'juggle' && g.miniParams[g.miniParams.length - 1].goal === 20, 'rainbow challenge is juggle/20');
  await learn('raju', 'curveshot', 'Learn the Curve Shot', () => (g.nextMini = [{ score: 95 }]));
  ok(g.miniParams[g.miniParams.length - 1].kind === 'targets' && g.miniParams[g.miniParams.length - 1].goal === 90, 'curveshot challenge is targets/90');

  ok(SKILL_IDS.every((id) => g.state.unlockedSkills.includes(id)), 'every skill unlocked');
  ok(g.marker('raju') !== 'skill' && g.marker('yana') !== 'skill', 'skill markers gone');

  // Equip and check what a match would receive.
  g.progression.equipSkill('curveshot');
  ok(g.progression.playerMember().skills[0] === 'curveshot', 'equipped skill comes first in playerMember().skills');
  g.progression.equipSkill(null);
  line(`  with nothing equipped playerMember().skills = [${g.progression.playerMember().skills}]`);

  // Free practice with the hosts.
  const m = g.miniParams.length;
  g.picks = ['Free shooting'];
  await g.act('joe');
  line(`  joe choices: ${JSON.stringify(g.lastChoices)}`);
  if (g.miniParams.length === m) {
    g.picks = [0];
    await g.act('joe');
  }
  ok(g.miniParams.length === m + 1 && g.miniParams[m].goal == null && g.miniParams[m].challengeId == null, 'joe hosts free target practice');
  g.errors.length = 0;
  g.picks = [0];
  await g.act('ijat');
  ok(g.miniParams.length === m + 2 && g.miniParams[m + 1].kind === 'juggle', 'ijat hosts free juggling');
  noErrors(g, 'skills');
  return g;
}

async function afterEnding(g: Game): Promise<void> {
  line('\n== final, endings, free roam ==');
  // Pickup before the final.
  const s = g.setups.length;
  await g.act('zul');
  ok(g.setups.length === s + 1 && g.setups[s].kind === 'pickup', 'zul starts a pickup game');
  const lvl = g.state.level;
  ok(Math.abs(g.setups[s].difficulty - Math.min(0.85, 0.3 + (lvl - 1) * 0.05)) < 1e-9, `pickup difficulty scales with level ${lvl}: ${g.setups[s].difficulty}`);
  g.nextMatch = { won: false, gf: 0, ga: 0, forfeited: true };
  await g.act('zul');
  g.nextMatch = { won: false, gf: 1, ga: 5 };
  await g.act('zul');
  ok(g.state.story.flags.pending === undefined, 'pickup leaves nothing pending');

  // Forfeit the final, then lose 4-5 (respect).
  g.nextMatch = { won: false, gf: 0, ga: 0, forfeited: true };
  await g.act('faris');
  ok(g.step === 'final' && !g.state.story.flags.finalLosses, 'a forfeited final does not count as a loss');
  g.nextMatch = { won: false, gf: 4, ga: 5 };
  await g.act('faris');
  ok(g.step === 'free' && g.state.story.flags.ending === 'respect', 'narrow loss ends the chapter with respect');
  const o = g.story.getObjective();
  ok(!!o && o.target === null, 'free: objective has no target');
  ok(g.marker('faris') === 'match' && g.marker('zul') === 'match', 'free: rematch and pickup offered');
  ok(g.has('rahim'), 'free: the scout is at the bus stop');

  // Rematches.
  const xp0 = g.totalXp();
  g.nextMatch = { won: false, gf: 1, ga: 5 };
  await g.act('faris');
  g.nextMatch = { won: true, gf: 5, ga: 3 };
  await g.act('faris');
  ok(g.state.story.flags.besiBeaten === true, 'first rematch win sets besiBeaten');
  ok(g.state.completedFixtures.includes('match_final'), 'match_final completed by the rematch');
  line(`  rematch XP gained: ${g.totalXp() - xp0}`);
  for (const l of g.log.slice(-6)) line('     ' + l);
  // Ladder rematches.
  for (const who of ['amin', 'sami', 'haziq']) {
    const n = g.setups.length;
    await g.act(who);
    ok(g.setups.length === n + 1, `${who} offers a friendly after the chapter`);
  }
  noErrors(g, 'after ending');
}

async function pointsAndRetrain(): Promise<void> {
  line('\n== attribute points and retraining ==');
  const g = await Game.fresh('striker');
  ok(g.progression.retrainPosition('defender') === false, 'retrain with 0 points is refused (cost 1 point)');
  ok(g.progression.spendPoint('pace') === false, 'spend with 0 points is refused');
  await walkTo(g, 'recruit');
  ok(g.state.attributePoints === 3, 'level 2 gives 3 points');
  const pace0 = g.state.attributes.pace;
  ok(g.progression.spendPoint('pace') && g.state.attributes.pace === pace0 + 2, 'a point adds 2');
  const eff0 = g.progression.effectiveAttributes();
  ok(g.progression.retrainPosition('defender') && g.state.profile!.position === 'defender' && g.state.attributePoints === 1, 'retrain costs 1 point');
  const eff1 = g.progression.effectiveAttributes();
  ok(eff1.defending === eff0.defending + 8 && eff1.shooting === eff0.shooting - 8, 'position bonus moved');
  ok(g.progression.playerMember().position === 'defender', 'playerMember follows the new position');
  // Cap.
  g.state.attributes.pace = 98;
  g.state.attributePoints = 5;
  ok(g.progression.spendPoint('pace') && g.state.attributes.pace === 99, 'spend clamps at 99');
  ok(!g.progression.spendPoint('pace') && g.state.attributePoints === 4, 'capped attribute refuses and keeps the point');
  noErrors(g, 'points');
}

async function crashOnResultScreen(): Promise<void> {
  line('\n== app killed while a result screen is up ==');
  let g = await Game.fresh();
  await walkTo(g, 'flats');
  const xpBefore = g.totalXp();
  g.dieOnResultScreen = true;
  g.nextMatch = { won: true, gf: 5, ga: 1 };
  await g.act('amin');
  await settle();
  saveState(g.state); // pagehide / visibilitychange saves whatever is in memory
  g = await Game.continueFromSave();
  line(`  after reload: step=${g.step} completed=${g.state.completedFixtures} xp gained=${g.totalXp() - xpBefore} pending=${g.state.story.flags.pending}`);
  const stuck = g.step === 'flats' && g.state.completedFixtures.includes('match_flats');
  if (stuck) line('  FINDING  match_flats is recorded as won and paid, but the story still asks for it');
  g.nextMatch = { won: true, gf: 5, ga: 1 };
  const xpMid = g.totalXp();
  await g.act('amin');
  line(`  replaying it: step=${g.step}, XP for the replay ${g.totalXp() - xpMid} (a first win pays ${140 + 40}+)`);
  for (const l of g.log.slice(-3)) line('     ' + l);

  // The same for a recruit challenge.
  g = await Game.fresh();
  await walkTo(g, 'recruit');
  g.dieOnResultScreen = true;
  g.nextMini = [{ score: 15 }];
  await g.act('meiling');
  await settle();
  saveState(g.state);
  g = await Game.continueFromSave();
  line(`  minigame: after reload recruits=[${g.state.recruits}] bestJuggle=${g.state.records.bestJuggle} pending=${g.state.story.flags.pending}`);
}

async function newGameSamePage(done: Game): Promise<void> {
  line('\n== New Game on the same page load, over a finished save ==');
  // `done` is a finished career whose modules have lived through everything.
  const g = done;
  const oldStory = g.state.story;
  resetState(g.state);
  g.progression.startCareer({ name: 'Baru', skinTone: 1, hairStyle: 'short', hairColor: 1, kitColor: 0xe23d28, position: 'playmaker' });
  saveState(g.state);
  g.log.length = 0;
  g.toasts.length = 0;
  await g.ctx.go('roam', { spawn: 'home_door' });
  await g.play();
  ok(g.state.story !== oldStory && g.step === 'court', `intro replayed, step ${g.step}`);
  ok(g.state.level === 1 && g.state.recruits.length === 0 && g.state.unlockedSkills.length === 0 && g.state.collectibles.length === 0, 'career is clean');
  ok(g.marker('faris') === 'quest' && !g.has('rahim'), 'entities rebuilt for the new career');
  await walkTo(g, 'recruit');
  g.nextMatch = { won: true, gf: 3, ga: 2 };
  await g.act('adi');
  const duel = g.log.find((l) => l.startsWith('match duel_adi'));
  ok(!!duel && duel.includes('Duel won:90'), `first duel win of the new career pays in full: ${duel}`);
  g.nextMini = [{ score: 12 }];
  await g.act('meiling');
  const mg = g.log.find((l) => l.startsWith('minigame juggle'));
  ok(!!mg && mg.includes('Challenge passed:40') && mg.includes('New record:24'), `first challenge of the new career pays in full: ${mg}`);
  noErrors(g, 'new game');
}

async function collectibles(): Promise<void> {
  line('\n== collectibles through the real progression ==');
  const g = await Game.fresh();
  const a = g.progression.awardCollectible('oldball_flats');
  const b = g.progression.awardCollectible('oldball_flats');
  ok(a.total === 20 && b.total === 0, 'a collectible pays once per session');
  line(`  state.collectibles after awardCollectible: [${g.state.collectibles}] (progression does not record the id; the world does)`);
}

async function main(): Promise<void> {
  let g = await recruitsFlow();
  g = await skillsFlow(g);
  await afterEnding(g);
  await pointsAndRetrain();
  await crashOnResultScreen();
  await collectibles();
  await newGameSamePage(g);
  line(failures === 0 ? '\nOK flows' : `\n${failures} FAILURE(S)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
