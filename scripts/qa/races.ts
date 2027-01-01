/**
 * QA 3: timing seams between main, story and the pause menu.
 *   npx tsx scripts/qa/races.ts
 *
 * A. Interact pressed during the fade-in after a match (main emits 'scene:entered' only after the
 *    fade; the roam scene is already live and the player stands next to the character they talked to).
 * B. Quit from pause after the challenge goal was already reached.
 */
import { Game, line } from './harness';

async function toStep(g: Game, until: string): Promise<void> {
  let guard = 0;
  while (g.step !== until) {
    if (++guard > 60) throw new Error(`stuck at ${g.step} on the way to ${until}`);
    const t = g.story.getObjective()?.target;
    if (!t) throw new Error(`no objective target at ${g.step}`);
    const e = g.story.getEntities().find((x) => x.x === t.x && x.z === t.z);
    if (!e) throw new Error(`nobody at the objective target at ${g.step}`);
    await g.act(e.id);
  }
}

async function fadeInRace(): Promise<void> {
  line('\n== A. interact during the fade-in after a won story match ==');
  const g = await Game.fresh('striker');
  await toStep(g, 'flats');
  const target = g.story.getObjective()!.target!;
  const faris = g.story.getEntities().find((x) => x.x === target.x && x.z === target.z)!;
  const levelBefore = g.state.level;
  line(`  step=${g.step}  objective entity=${faris.id}`);

  // Match 1: won 5-2. On the way back into town the player taps Talk during the fade-in,
  // accepts the match again and loses it 1-5.
  let tapped = false;
  g.nextMatch = { won: true, gf: 5, ga: 2 };
  g.duringFadeIn = () => {
    tapped = true;
    line(`  fade-in: pending=${String(g.state.story.flags.pending)} step=${g.step} -> interact("${faris.id}")`);
    g.nextMatch = { won: false, gf: 1, ga: 5 };
    void g.story.interact(faris.id);
  };
  const saidFrom = g.said.length;
  await g.act(faris.id);
  await g.play();
  line(`  tapped during fade-in: ${tapped}`);
  line(`  matches started: ${g.setups.map((s) => s.fixtureId).join(', ')}`);
  line(`  after both: step=${g.step} completed=[${g.state.completedFixtures}] pending=${String(g.state.story.flags.pending)} level ${levelBefore}->${g.state.level}`);
  const won = g.state.completedFixtures.includes('match_flats');
  if (won && g.step === 'flats') {
    line('  FINDING  match_flats was won (recorded, paid) but the story is still on step "flats":');
    line('           the win waiting in story.flags.pending was overwritten by the second result.');
  } else {
    line('  no finding: the story kept the win');
  }
  for (const s of g.said.slice(saidFrom).slice(-14)) line('     | ' + s);

  // The same tap, but the player says no to the rematch.
  line('\n  variant: same tap, player declines');
  const h = await Game.fresh('striker');
  await toStep(h, 'flats');
  const t2 = h.story.getObjective()!.target!;
  const f2 = h.story.getEntities().find((x) => x.x === t2.x && x.z === t2.z)!;
  h.nextMatch = { won: true, gf: 5, ga: 2 };
  h.duringFadeIn = () => {
    h.picks = [1];
    void h.story.interact(f2.id);
  };
  await h.act(f2.id);
  await h.play();
  line(`  declined: step=${h.step} pending=${String(h.state.story.flags.pending)} choices seen=[${h.lastChoices}]`);
}

async function quitAfterGoal(): Promise<void> {
  line('\n== B. quit from pause after reaching the challenge goal ==');
  const g = await Game.fresh('striker');
  await toStep(g, 'recruit');
  const before = g.totalXp();
  const awardsBefore = g.awards.length;
  // Mei Ling: juggle 10. The juggle scene keeps going after the goal, so pause + Quit at 12 is possible.
  g.nextMini = [{ score: 12, quit: true }];
  await g.act('meiling');
  await g.play();
  const p = g.miniParams[g.miniParams.length - 1];
  line(`  challenge ${p.challengeId} goal ${p.goal}: quit at 12`);
  line(`  recruits=[${g.state.recruits}] bestJuggle=${g.state.records.bestJuggle} xp gained=${g.totalXp() - before} award screens=${g.awards.length - awardsBefore}`);
  if (g.state.recruits.includes('meiling')) {
    line('  FINDING  a quit attempt ("This attempt won\'t count.") still passes the story challenge:');
    line('           the recruit joins, but no record is kept and no challenge XP is paid.');
  } else {
    line('  no finding: a quit attempt does not pass');
  }
}

async function killedDuringFollowUp(): Promise<void> {
  line('\n== C. app killed while the after-match conversation is open, then Continue ==');
  const g = await Game.fresh('striker');
  await toStep(g, 'flats');
  const t = g.story.getObjective()!.target!;
  const who = g.story.getEntities().find((x) => x.x === t.x && x.z === t.z)!;
  g.nextMatch = { won: true, gf: 5, ga: 2 };
  // The pre-match talk runs; the conversation after the match never closes.
  g.duringFadeIn = () => {
    g.hang = true;
  };
  await g.act(who.id);
  await g.play();
  const xp = g.totalXp();
  line(`  killed: step=${g.step} pending=${String(g.state.story.flags.pending)} completed=[${g.state.completedFixtures}] xp=${xp}`);
  const h = await Game.continueFromSave();
  line(`  Continue: step=${h.step} pending=${String(h.state.story.flags.pending)} xp=${h.totalXp()} (story bonus paid once: +${h.totalXp() - xp}) errors=${h.errors.length}`);
  if (h.step !== 'otai' || h.state.story.flags.pending !== undefined) line('  FINDING  the result was lost or left pending after Continue');
  else line('  ok: the conversation plays again and the step moves on');
}

async function main(): Promise<void> {
  await fadeInRace();
  await quitAfterGoal();
  await killedDuringFollowUp();
  line('\ndone');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
