// Bundles backend and UI Kit frontends with esbuild to catch syntax/import errors
// before `forge deploy` (which does its own bundling).
import { build } from 'esbuild';
const common = { bundle: true, write: false, logLevel: 'error', jsx: 'automatic' };
await build({ ...common, entryPoints: ['src/index.js'], platform: 'node', format: 'esm', external: ['@forge/*'] });
const frontends = ['src/frontend/panel.jsx', 'src/frontend/workload.jsx', 'src/frontend/mini-note.jsx'];
for (const f of frontends) {
  await build({ ...common, entryPoints: [f], platform: 'browser', format: 'esm', jsx: 'transform', external: [] });
}
console.log(`build-check: backend and ${frontends.length} frontends bundled OK`);

// ---------- Manifest ----------
// Forge's own validator (the package forge lint uses), run offline, plus explicit checks for
// the rules that broke a deploy before: action fields and the 255-character description limit.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { validate } = require('@forge/manifest');
const YAML = createRequire(require.resolve('@forge/manifest'))('yaml');

// The installed validator's schema is older than the CLI's and does not know app.rovo yet.
const KNOWN_SCHEMA_LAG = [/additional property 'rovo'/];
const result = await validate(false, 'manifest.yml');
const errors = (result.errors || []).filter((e) => !KNOWN_SCHEMA_LAG.some((re) => re.test(e.message)));

const manifest = YAML.parse(readFileSync('manifest.yml', 'utf8'));
const problems = errors.map((e) => `manifest.yml ${e.line}:${e.column} ${e.message}`);
for (const a of manifest.modules?.action || []) {
  const missing = ['key', 'function', 'description'].filter((k) => !a[k]);
  if (!a.actionVerb && !a.actionType) missing.push('actionVerb');
  if (missing.length) problems.push(`action ${a.key || '?'} is missing ${missing.join(', ')}`);
}
(function walk(node, path) {
  if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${path}[${i}]`));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'description' && typeof v === 'string' && v.length > 255) problems.push(`${path}.description is ${v.length} characters (max 255)`);
      walk(v, `${path}.${k}`);
    }
  }
})(manifest.modules, 'modules');

if (problems.length) {
  console.error(`build-check: manifest has ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('build-check: manifest OK');
