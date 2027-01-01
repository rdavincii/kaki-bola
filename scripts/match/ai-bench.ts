/**
 * AI allocation and speed probe. Owned by the AI engineer.
 *
 *   npx tsx scripts/match/ai-bench.ts                 bytes allocated per tick, by function
 *   node --trace-deopt --import tsx scripts/match/ai-bench.ts | grep ai.ts     (JIT bail-outs)
 *
 * Runs match_otai with a brain on every player, warms the JIT up, then samples the heap.
 */
import inspector from 'node:inspector';
import { FIXTURES } from '../../src/data/fixtures';
import { RECRUITS, attrs } from '../../src/data/cast';
import { createAi, setAiSeed } from '../../src/match/ai';
import { createMatchSim, pitchFor } from '../../src/match/sim';
import type { SimMember } from '../../src/match/sim';

const argv = process.argv.slice(2);
const fixture = FIXTURES[argv.includes('--duel') ? 'duel_yana' : 'match_otai'];
const user: SimMember = { id: 'player', name: 'You', position: 'striker', attributes: attrs(52, 54, 46, 52, 40, 46), isPlayer: true, skills: ['stepover'] };
const members: SimMember[] = [user];
for (const id of ['meiling', 'tembok']) {
  const r = RECRUITS[id];
  members.push({ id: r.id, name: r.name, position: r.position, attributes: r.attributes, isPlayer: false, skills: r.skills });
}
const sim = createMatchSim({
  pitch: pitchFor(fixture.venue, fixture.teamSize),
  teamSize: fixture.teamSize,
  targetGoals: 1e9,
  timeLimit: 1e9,
  home: { name: 'Home', members: members.slice(0, fixture.teamSize) },
  away: { name: 'Away', members: fixture.opponent.members.slice(0, fixture.teamSize) },
  seed: 11,
});
setAiSeed(11);
sim.setBrain(0, createAi({ team: 0, difficulty: 0.6 }));
sim.setBrain(1, createAi({ team: 1, difficulty: 0.5 }));
sim.start();
const run = (ticks: number): void => {
  for (let i = 0; i < ticks; i++) {
    sim.step();
    sim.clearEvents();
  }
};

run(40000);
const session = new inspector.Session();
session.connect();
const TICKS = 40000;
session.post('HeapProfiler.startSampling', { samplingInterval: 128, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }, () => {
  const t0 = performance.now();
  run(TICKS);
  const ms = performance.now() - t0;
  session.post('HeapProfiler.stopSampling', (_err, res) => {
    const by = new Map<string, number>();
    const walk = (node: inspector.HeapProfiler.SamplingHeapProfileNode): void => {
      const f = node.callFrame;
      const key = `${f.functionName || '(anonymous)'} ${f.url.split('/').slice(-2).join('/')}:${f.lineNumber + 1}`;
      by.set(key, (by.get(key) ?? 0) + node.selfSize);
      node.children.forEach(walk);
    };
    walk(res.profile.head);
    const rows = [...by.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 14);
    let total = 0;
    for (const v of by.values()) total += v;
    console.log(`${(total / TICKS).toFixed(1)} bytes per tick in all · ${((ms * 1000) / TICKS).toFixed(1)} microseconds per tick`);
    for (const [k, v] of rows) console.log(`  ${(v / TICKS).toFixed(1).padStart(8)} B/tick  ${k}`);
  });
});
