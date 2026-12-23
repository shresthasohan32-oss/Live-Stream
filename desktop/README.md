# Exclusive Mirror Pro — Windows, macOS & Linux Desktop App (Electron)

This folder packages **Exclusive Mirror Pro** as a standalone native desktop application with zero terminal setup for end users:
- **Windows:** NSIS `.exe` installer (`npm run dist:win`)
- **macOS (Apple Intel & Apple Silicon):** Universal `.dmg` / `.zip` (`npm run dist:mac`)
- **Linux:** `.AppImage` and `.deb` (`npm run dist:linux`)

## Bundling built-in ADB & scrcpy binaries

Place platform binaries in `desktop/resources/bin/` before running `electron-builder` so the app resolves them straight from `resources/bin/` without requiring users to install tools on `PATH`:

- `desktop/resources/bin/win32-x64/adb.exe` (+ `AdbWinApi.dll`, `AdbWinUsbApi.dll`, `scrcpy.exe`, `scrcpy-server`, `ffmpeg.exe`)
- `desktop/resources/bin/darwin-arm64/adb`, `scrcpy`, `scrcpy-server` (Apple Silicon)
- `desktop/resources/bin/darwin-x64/adb`, `scrcpy`, `scrcpy-server` (Intel Mac)
- `desktop/resources/bin/linux-x64/adb`, `scrcpy`, `scrcpy-server`

All ADB & scrcpy commands are executed silently (`windowsHide: true`) via Electron IPC and local backend handlers.

## Building

```bash
npm install
npm run build
cd desktop
npm install
npm run dist:win   # or dist:mac / dist:linux
```
