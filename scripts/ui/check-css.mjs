// Throwaway check (UI department): parse every stylesheet in src/ui/styles with
// lightningcss and postcss and print anything they cannot read.
// Run: node scripts/ui/check-css.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { transform } from 'lightningcss';
import postcss from 'postcss';

const dir = 'src/ui/styles';
let problems = 0;
for (const name of readdirSync(dir).filter((f) => f.endsWith('.css'))) {
  const file = join(dir, name);
  const code = readFileSync(file);
  try {
    postcss.parse(code.toString(), { from: file });
  } catch (err) {
    problems++;
    console.log(`postcss  ${file}: ${err.message}`);
  }
  try {
    const out = transform({ filename: file, code, errorRecovery: true, minify: false });
    for (const w of out.warnings) {
      problems++;
      console.log(`lightning ${file}:${w.loc?.line}:${w.loc?.column} ${w.message}`);
    }
    console.log(`${name}: ${code.length} bytes, ${out.warnings.length} warnings`);
  } catch (err) {
    problems++;
    console.log(`lightning ${file}: ${err.message}`);
  }
}
console.log(problems === 0 ? 'CSS OK' : `${problems} problem(s)`);
