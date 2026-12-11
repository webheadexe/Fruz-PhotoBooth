import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DIST_SRC = path.join(ROOT_DIR, 'dist');
const ELECTRON_DIST = path.join(ROOT_DIR, 'electron', 'dist');
const ELECTRON_BUNDLE_DIR = path.join(ROOT_DIR, 'electron', 'bundle');
const PUBLIC_PRESETS = path.join(ROOT_DIR, 'public', 'presets');

if (!fs.existsSync(DIST_SRC)) {
  throw new Error('dist/ not found. Run "npm run build" before preparing desktop bundle.');
}

fs.rmSync(ELECTRON_DIST, { recursive: true, force: true });
fs.cpSync(DIST_SRC, ELECTRON_DIST, { recursive: true, force: true });

if (fs.existsSync(PUBLIC_PRESETS)) {
  fs.cpSync(PUBLIC_PRESETS, path.join(ELECTRON_DIST, 'presets'), {
    recursive: true,
    force: true,
  });
}

fs.mkdirSync(ELECTRON_BUNDLE_DIR, { recursive: true });

await build({
  entryPoints: [path.join(ROOT_DIR, 'server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  external: ['vite', 'tsx'],
  outfile: path.join(ELECTRON_BUNDLE_DIR, 'server.mjs'),
});

console.log('Desktop bundle ready in electron/bundle and electron/dist');
