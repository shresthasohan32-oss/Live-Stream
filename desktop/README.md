# Exclusive Mirror Pro — Desktop Packaging (Electron)

This directory packages **Exclusive Mirror Pro** into standalone installers for Windows, macOS, and Linux using Electron, `electron-builder`, and `electron-updater`:

- **Windows (`x64`):** NSIS `.exe` installer and `.msi` installer (`npm run dist:win`)
- **macOS (`x64` + `arm64`):** `.dmg` and `.zip` (`npm run dist:mac`)
- **Linux (`x64`):** `.AppImage` and `.deb` (`npm run dist:linux`)

## How the Packaged Backend Works

Running `npm run build:desktop-server` bundles `server.ts` into a self-contained ESM file (`dist/server.desktop.mjs`) with zero runtime `node_modules` required. Inside Electron, `main.cjs` launches that bundle on a dynamic free `127.0.0.1` port using `ELECTRON_RUN_AS_NODE=1` and sets `EM_DATA_DIR` to the OS `userData/data` directory so accounts, subscriptions, settings, and transfers remain persistent across updates.

## Optional Bundled Tools

You may optionally place platform-specific `adb` / `ffmpeg` binaries inside `desktop/resources/bin/`:

- `desktop/resources/bin/win32-x64/` (`adb.exe`, `AdbWinApi.dll`, `AdbWinUsbApi.dll`, `ffmpeg.exe`)
- `desktop/resources/bin/darwin-arm64/` (`adb`, `ffmpeg`)
- `desktop/resources/bin/darwin-x64/` (`adb`, `ffmpeg`)
- `desktop/resources/bin/linux-x64/` (`adb`, `ffmpeg`)

If not bundled, the desktop shell resolves system-installed tools when available and surfaces clear status messages.

## Building & Releasing

Run from the repository root:

```bash
npm install
npm --prefix desktop install
npm run electron       # Local build + launch Electron
npm run dist:win       # Windows NSIS .exe + .msi
npm run dist:mac       # macOS .dmg + .zip
npm run dist:linux     # Linux .AppImage + .deb
```

See [PUBLISHING.md](./PUBLISHING.md) for GitHub Releases, SHA-256 checksums, and optional code-signing secrets.
