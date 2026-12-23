import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { build as vite } from 'vite';

rmSync('dist', { recursive: true, force: true });
const common = { bundle: true, platform: 'node', target: 'node24', sourcemap: false, legalComments: 'none', logLevel: 'warning' };
await Promise.all([
  // Native modules stay outside the bundle.
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.js', format: 'esm', external: ['electron', 'node-pty', 'ssh2'], banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } }),
  build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload/preload.cjs', format: 'cjs', external: ['electron'] }),
  vite({ logLevel: 'warn' }).then(() => build({ bundle: true, platform: 'browser', target: ['chrome120', 'firefox128', 'safari17.4'], format: 'iife', logLevel: 'warning', entryPoints: ['src/browser/browser.ts'], outfile: 'dist/renderer/browser.js' })),
]);
