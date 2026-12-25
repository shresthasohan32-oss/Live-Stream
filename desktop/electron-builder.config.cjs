const path = require('path');

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function resolveGitHubPublish() {
  const direct = (process.env.GITHUB_REPOSITORY || '').trim();
  const owner = (process.env.GH_OWNER || '').trim();
  const repo = (process.env.GH_REPO || '').trim();
  const full = direct || (owner && repo ? `${owner}/${repo}` : '');

  if (!REPO_PATTERN.test(full)) {
    return null;
  }

  const [resolvedOwner, resolvedRepo] = full.split('/');
  return {
    provider: 'github',
    owner: resolvedOwner,
    repo: resolvedRepo,
    releaseType: 'release',
  };
}

const publishConfig = resolveGitHubPublish();
const hasMacSigning = Boolean(
  process.env.CSC_LINK &&
    process.env.APPLE_ID &&
    process.env.APPLE_APP_SPECIFIC_PASSWORD &&
    process.env.APPLE_TEAM_ID
);

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.exclusivemirror.pro',
  productName: 'Exclusive Mirror Pro',
  copyright: 'Copyright © Exclusive Mirror Pro',
  asar: true,
  directories: {
    output: 'release',
  },
  ...(publishConfig ? { publish: publishConfig } : {}),
  files: [
    'main.cjs',
    'preload.cjs',
    'splash.html',
    'error.html',
    'package.json',
  ],
  extraResources: [
    {
      from: path.resolve(__dirname, '../dist'),
      to: 'app-dist',
      filter: ['**/*', '!server.js'],
    },
    {
      from: path.resolve(__dirname, '../favicon.ico'),
      to: 'icon.ico',
    },
    {
      from: path.resolve(__dirname, 'resources/bin'),
      to: 'bin',
    },
  ],
  win: {
    icon: path.resolve(__dirname, '../favicon.ico'),
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'msi', arch: ['x64'] },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-win-${arch}.${ext}',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false,
    shortcutName: 'Exclusive Mirror Pro',
    uninstallDisplayName: 'Exclusive Mirror Pro',
  },
  msi: {
    perMachine: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    oneClick: false,
    shortcutName: 'Exclusive Mirror Pro',
  },
  mac: {
    category: 'public.app-category.utilities',
    hardenedRuntime: hasMacSigning,
    gatekeeperAssess: false,
    notarize: hasMacSigning,
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-mac-${arch}.${ext}',
  },
  linux: {
    category: 'Utility',
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-linux-${arch}.${ext}',
  },
};
