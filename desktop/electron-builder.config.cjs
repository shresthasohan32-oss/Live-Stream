const path = require('path');

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_GITHUB_REPOSITORY = 'shresthasohan32-oss/Live-Stream';

function resolveGitHubPublish() {
  const direct = (process.env.GITHUB_REPOSITORY || '').trim();
  const owner = (process.env.GH_OWNER || '').trim();
  const repo = (process.env.GH_REPO || '').trim();
  const full = direct || (owner && repo ? `${owner}/${repo}` : DEFAULT_GITHUB_REPOSITORY);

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
const macArches =
  process.env.EM_MAC_ARCH === 'arm64' || process.env.EM_MAC_ARCH === 'x64'
    ? [process.env.EM_MAC_ARCH]
    : ['x64', 'arm64'];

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
    'resources/icon.png',
    'package.json',
  ],
  extraResources: [
    {
      from: path.resolve(__dirname, '../dist'),
      to: 'app-dist',
      filter: ['**/*', '!server.js'],
    },
    {
      from: path.resolve(__dirname, 'resources/icon.ico'),
      to: 'icon.ico',
    },
    {
      from: path.resolve(__dirname, 'resources/icon.png'),
      to: 'icon.png',
    },
    {
      from: path.resolve(__dirname, 'resources/bin'),
      to: 'bin',
    },
  ],
  win: {
    icon: path.resolve(__dirname, 'resources/icon.ico'),
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'msi', arch: ['x64'] },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-win-${arch}.${ext}',
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    allowElevation: true,
    runAfterFinish: true,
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
    icon: path.resolve(__dirname, 'resources/icon.png'),
    category: 'public.app-category.utilities',
    hardenedRuntime: hasMacSigning,
    gatekeeperAssess: false,
    notarize: hasMacSigning,
    target: [
      { target: 'dmg', arch: macArches },
      { target: 'zip', arch: macArches },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-mac-${arch}.${ext}',
  },
  linux: {
    icon: path.resolve(__dirname, 'resources/icon.png'),
    category: 'Utility',
    maintainer: 'Exclusive Mirror Pro <shresthasohan32@gmail.com>',
    vendor: 'Exclusive Mirror Pro',
    synopsis: 'Android-to-PC Screen Mirroring & Live Studio',
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
    artifactName: 'ExclusiveMirrorPro-${version}-linux-${arch}.${ext}',
  },
  deb: {
    packageName: 'exclusive-mirror-pro',
  },
};
