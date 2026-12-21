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
