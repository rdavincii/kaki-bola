/**
 * AI debugging aid: ASCII snapshots of one match. Owned by the AI engineer.
 *
 *   npx tsx scripts/match/ai-watch.ts --fixture match_final --from 10 --to 20 --every 0.5
 *   npx tsx scripts/match/ai-watch.ts --fixture duel_adi --home-ai 0.5 --away-ai 0.9 --seed 3
 *
 * Home players are upper-case letters (A, B, C: the user's character is A), away players
 * lower-case (x, y, z). The ball is 'o', or '*' when somebody has it. Home attacks right.
 */
import { FIXTURES } from '../../src/data/fixtures';
import { RECRUITS, attrs } from '../../src/data/cast';
import { AI, createAi, setAiSeed } from '../../src/match/ai';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import type { SimMember } from '../../src/match/sim';

const argv = process.argv.slice(2);
const option = (name: string, def: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
for (let i = 0; i < argv.length - 1; i++) {
  if (argv[i] !== '--set') continue;
  const eq = argv[i + 1].indexOf('=');
  const raw = argv[i + 1].slice(eq + 1);
  (AI as unknown as Record<string, unknown>)[argv[i + 1].slice(0, eq)] = raw.includes(':') ? raw.split(':').map(Number) : Number(raw);
}
const fixture = FIXTURES[option('fixture', 'match_otai')];
const from = Number(option('from', '0'));
const to = Number(option('to', '12'));
const every = Number(option('every', '0.5'));
const seed = Number(option('seed', '1')) | 0;
const homeAi = Number(option('home-ai', String(Math.max(0.3, Math.min(0.7, fixture.difficulty + 0.1)))));
const awayAi = Number(option('away-ai', String(fixture.difficulty)));

const lineup: Record<string, string[]> = { duel_adi: [], duel_yana: [], match_flats: ['adi', 'meiling'], match_otai: ['meiling', 'tembok'], match_school: ['adi', 'tembok'], match_final: ['kavi', 'tembok'], pickup: ['adi', 'meiling'] };
const user: SimMember = { id: 'player', name: 'You', position: 'striker', attributes: attrs(52, 54, 46, 52, 40, 46), isPlayer: true, skills: ['stepover'] };
const members: SimMember[] = [user];
for (const id of lineup[fixture.id] ?? []) {
  const r = RECRUITS[id];
  members.push({ id: r.id, name: r.name, position: r.position, attributes: r.attributes, isPlayer: false, skills: r.skills });
}
const pitch = pitchFor(fixture.venue, fixture.teamSize);
const sim = createMatchSim({ pitch, teamSize: fixture.teamSize, targetGoals: 99, timeLimit: 600, home: { name: 'Home', members: members.slice(0, fixture.teamSize) }, away: { name: 'Away', members: fixture.opponent.members.slice(0, fixture.teamSize) }, seed });
setAiSeed(seed);
sim.setBrain(0, createAi({ team: 0, difficulty: homeAi }));
sim.setBrain(1, createAi({ team: 1, difficulty: awayAi }));
const w = sim.world;
const W = 64;
const H = 18;
const names = 'ABCxyz';
const glyph = (i: number): string => (w.players[i].team === 0 ? 'ABC'[w.players[i].slot] : 'xyz'[w.players[i].slot]);
void names;

function draw(): void {
  const rows: string[][] = [];
  for (let r = 0; r < H; r++) rows.push(new Array<string>(W).fill(' '));
  const put = (x: number, z: number, ch: string): void => {
    const c = Math.max(0, Math.min(W - 1, Math.round(((x + pitch.halfLength) / (2 * pitch.halfLength)) * (W - 1))));
    const r = Math.max(0, Math.min(H - 1, Math.round(((z + pitch.halfWidth) / (2 * pitch.halfWidth)) * (H - 1))));
    rows[r][c] = ch;
  };
  for (const k of [-1, 1]) {
    put(k * pitch.halfLength, -pitch.goalHalfWidth, '+');
    put(k * pitch.halfLength, pitch.goalHalfWidth, '+');
  }
  put(w.ball.x, w.ball.z, w.ball.ownerId ? '*' : 'o');
  w.players.forEach((p, i) => put(p.x, p.z, p.stun > 0 ? '!' : glyph(i)));
  const owner = w.players.find((p) => p.hasBall);
  console.log(`t=${sim.stats.playTime.toFixed(2)}  ${w.score[0]}-${w.score[1]}  ball ${owner ? `with ${owner.name}(${owner.team === 0 ? 'H' : 'A'})` : 'loose'} at (${w.ball.x.toFixed(1)}, ${w.ball.z.toFixed(1)})`);
  console.log(`+${'-'.repeat(W)}+`);
  for (const r of rows) console.log(`|${r.join('')}|`);
  console.log(`+${'-'.repeat(W)}+`);
}

sim.start();
let next = from;
for (let tick = 0; tick < 60 * 700 && w.phase !== 'ended'; tick++) {
  sim.step();
  const t = sim.stats.playTime;
  for (let i = 0; i < sim.eventCount; i++) {
    const e = sim.events[i];
    if (t < from || t > to) continue;
    if (e.type === 'pass' || e.type === 'shot' || e.type === 'tackle' || e.type === 'tackleWon' || e.type === 'tackleMiss' || e.type === 'skill' || e.type === 'goal' || e.type === 'whistle') {
      console.log(`   ${t.toFixed(2)} ${e.type} ${e.player >= 0 ? glyph(e.player) : ''} ${e.other >= 0 ? '-> ' + glyph(e.other) : ''} ${e.skill ?? ''}`);
    }
  }
  sim.clearEvents();
  if (w.phase === 'play' && t >= next && t <= to) {
    if (argv.includes('--rows')) {
      // One line per sample: every player's position, speed and state.
      let line = `t=${t.toFixed(2)} ball(${w.ball.x.toFixed(1)},${w.ball.z.toFixed(1)})`;
      w.players.forEach((p, i) => {
        const sp = Math.hypot(p.vx, p.vz);
        line += `  ${glyph(i)}${p.hasBall ? '*' : ' '}(${p.x.toFixed(1)},${p.z.toFixed(1)}) v${sp.toFixed(1)}${p.stun > 0 ? ' STUN' : ''}${p.skillCooldown > 0 ? '' : p.skills.length ? ' sk' : ''}`;
      });
      if (w.players.length === 2) line += `  gap ${Math.hypot(w.players[0].x - w.players[1].x, w.players[0].z - w.players[1].z).toFixed(1)}`;
      console.log(line);
    } else {
      draw();
    }
    next += every;
  }
  if (t > to) break;
}
void TUNE;
