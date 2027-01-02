/** Throwaway: how clear the crew's paint stays of hair, skin and shirt, over every look the creator can make. */
import { profileToLook } from '../../src/core/contracts';
import { CAST, HAIR_COLORS, KIT_COLORS, RECRUITS, SKIN_TONES } from '../../src/data/cast';
import { apart, crewPaint, toLab } from '../../src/art/wallpaint';

const rows: { s: number; line: string; id: string }[] = [];
const paints = new Set<number>();
KIT_COLORS.forEach((kitColor, k) => SKIN_TONES.forEach((skinTone, sk) => HAIR_COLORS.forEach((hairColor, h) => {
  const look = profileToLook({ name: 'P', skinTone, hairStyle: 'short', hairColor, kitColor, position: 'striker' });
  const p = crewPaint(look);
  paints.add(p.coat).add(p.letters);
  const c = toLab(p.coat);
  const d = [hairColor, skinTone, kitColor].map((x) => apart(c, toLab(x)));
  rows.push({ s: Math.min(...d), id: `${k}/${sk}/${h}`, line: `hair ${d[0].toFixed(2)} skin ${d[1].toFixed(2)} kit ${d[2].toFixed(2)} coat #${p.coat.toString(16).padStart(6, '0')} L ${c[0].toFixed(2)}` });
})));
rows.sort((a, b) => a.s - b.s);
for (const r of rows.slice(0, 14)) console.log(r.id.padEnd(7), r.s.toFixed(3), r.line);
console.log('median', rows[rows.length >> 1].s.toFixed(3), 'looks', rows.length, 'different paints', paints.size);
for (const c of [...Object.values(RECRUITS), ...Object.values(CAST)]) {
  const p = toLab(crewPaint(c.look).coat);
  console.log(c.name.padEnd(12), Math.min(apart(p, toLab(c.look.hairColor)), apart(p, toLab(c.look.skinTone)), apart(p, toLab(c.look.kitColor))).toFixed(3));
}
