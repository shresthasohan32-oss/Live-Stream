import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const entry = path.join(rootDir, 'server.ts');
const outfile = path.join(rootDir, 'dist', 'server.desktop.mjs');

fs.mkdirSync(path.dirname(outfile), { recursive: true });

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  external: ['vite', 'fsevents', 'bufferutil', 'utf-8-validate'],
  banner: {
    js: [
      "import { createRequire as __emCreateRequire } from 'node:module';",
      'const require = __emCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  logLevel: 'info',
});

console.log(`Built standalone desktop backend: ${path.relative(rootDir, outfile)}`);
