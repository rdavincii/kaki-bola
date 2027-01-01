// Throwaway helper (UI department): lets Node load src/ui without a bundler by
// turning every `import './x.css'` into an empty module. Used by scripts/ui/smoke.ts.
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) return { url: 'kbstub:css', shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'kbstub:css') return { format: 'module', source: '', shortCircuit: true };
    return nextLoad(url, context);
  },
});
