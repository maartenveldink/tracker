// Loads a PocketBase hook helper (`server/pb_hooks/lib/*.js`, CommonJS) in Node.
//
// The repo is `"type": "module"`, so Node would treat those `.js` files as ESM and
// `module.exports` would fail. The PocketBase JSVM (goja) runs them as plain CommonJS
// without Node globals, so we do the same here: evaluate the source with only
// `module` and `exports` in scope. A lib that reaches for `require`, `process`,
// `Buffer` or PocketBase globals at module level fails loudly in the tests.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function loadHookLib(name) {
  const path = fileURLToPath(new URL(`../pb_hooks/lib/${name}`, import.meta.url));
  const source = readFileSync(path, 'utf8');
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', 'process', 'Buffer', source)(
    module,
    module.exports,
    undefined,
    undefined,
    undefined,
  );
  return module.exports;
}
