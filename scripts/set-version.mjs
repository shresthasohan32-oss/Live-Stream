import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const rawArg = (process.argv[2] || '').trim().replace(/^v/, '');
const semverPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

if (!semverPattern.test(rawArg)) {
  console.error('Usage: node scripts/set-version.mjs <semver>  (example: 2.0.1 or 2.1.0-beta.1)');
  process.exit(1);
}

const targets = [
  path.join(rootDir, 'package.json'),
  path.join(rootDir, 'desktop', 'package.json'),
];

for (const filePath of targets) {
  const raw = fs.readFileSync(filePath, 'utf-8');
  const pkg = JSON.parse(raw);
  const previous = pkg.version;
  pkg.version = rawArg;
  fs.writeFileSync(filePath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8');
  console.log(`${path.relative(rootDir, filePath)}: ${previous} -> ${rawArg}`);
}

const diagPath = path.join(rootDir, 'src', 'lib', 'appDiagnostics.ts');
if (fs.existsSync(diagPath)) {
  const diagRaw = fs.readFileSync(diagPath, 'utf-8');
  const updated = diagRaw.replace(
    /export const APP_FALLBACK_VERSION = '[^']*';/,
    `export const APP_FALLBACK_VERSION = '${rawArg}';`
  );
  if (updated !== diagRaw) {
    fs.writeFileSync(diagPath, updated, 'utf-8');
    console.log(`${path.relative(rootDir, diagPath)}: synced APP_FALLBACK_VERSION -> ${rawArg}`);
  }
}
