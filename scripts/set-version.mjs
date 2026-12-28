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

const [major, minor, patch] = rawArg
  .split('-')[0]
  .split('.')
  .map((part) => Number(part));

const androidPath = path.join(rootDir, 'android', 'app', 'build.gradle.kts');
if (fs.existsSync(androidPath)) {
  const androidRaw = fs.readFileSync(androidPath, 'utf-8');
  const versionCode = major * 10000 + minor * 100 + patch;
  const updated = androidRaw
    .replace(/versionCode\s*=\s*\d+/, `versionCode = ${versionCode}`)
    .replace(/versionName\s*=\s*"[^"]*"/, `versionName = "${rawArg}"`);
  if (updated !== androidRaw) {
    fs.writeFileSync(androidPath, updated, 'utf-8');
    console.log(`${path.relative(rootDir, androidPath)}: synced version -> ${rawArg} (${versionCode})`);
  }
}

const tauriPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
if (fs.existsSync(tauriPath)) {
  const tauriRaw = fs.readFileSync(tauriPath, 'utf-8');
  const tauriConfig = JSON.parse(tauriRaw);
  const previous = tauriConfig.version;
  tauriConfig.version = rawArg;
  fs.writeFileSync(tauriPath, `${JSON.stringify(tauriConfig, null, 2)}\n`, 'utf-8');
  console.log(`${path.relative(rootDir, tauriPath)}: ${previous} -> ${rawArg}`);
}

const wpfPath = path.join(rootDir, 'native-wpf', 'ExclusiveMirror.Desktop', 'ExclusiveMirror.Desktop.csproj');
if (fs.existsSync(wpfPath)) {
  const wpfRaw = fs.readFileSync(wpfPath, 'utf-8');
  const assemblyVersion = `${major}.${minor}.${patch}.0`;
  let updated = wpfRaw;
  if (/^\s*<Version>/.test(updated) || /<AssemblyVersion>/.test(updated)) {
    updated = updated
      .replace(/<Version>[^<]*<\/Version>/, `<Version>${rawArg}</Version>`)
      .replace(/<AssemblyVersion>[^<]*<\/AssemblyVersion>/, `<AssemblyVersion>${assemblyVersion}</AssemblyVersion>`)
      .replace(/<FileVersion>[^<]*<\/FileVersion>/, `<FileVersion>${assemblyVersion}</FileVersion>`);
  } else {
    updated = updated.replace(
      /<Nullable>enable<\/Nullable>/,
      `<Nullable>enable</Nullable>\n    <Version>${rawArg}</Version>\n    <AssemblyVersion>${assemblyVersion}</AssemblyVersion>\n    <FileVersion>${assemblyVersion}</FileVersion>`
    );
  }
  if (updated !== wpfRaw) {
    fs.writeFileSync(wpfPath, updated, 'utf-8');
    console.log(`${path.relative(rootDir, wpfPath)}: synced version -> ${rawArg}`);
  }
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
