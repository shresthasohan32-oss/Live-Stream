# Exclusive Mirror Pro — Desktop Build, Release & Auto-Update Guide

## 1. Local Development & Packaging Scripts

From the repository root:

- `npm run dev` — Run the full-stack web dev server.
- `npm run build` — Build the Vite frontend (`dist/`) and standard server bundle (`dist/server.js`).
- `npm run build:desktop-server` — Bundle `server.ts` into a self-contained `dist/server.desktop.mjs` that runs inside packaged Electron with zero external `node_modules`.
- `npm run electron` — Build the app and launch it inside the Electron desktop shell.
- `npm run dist:win` — Build Windows x64 **NSIS `.exe`** and **`.msi`** installers (run on Windows).
- `npm run dist:mac` — Build macOS **`.dmg`** and **`.zip`** (`x64` and `arm64`, run on macOS).
- `npm run dist:linux` — Build Linux **`.AppImage`** and **`.deb`** (`x64`, run on Linux).

## 2. Connect Your Real GitHub Repository

1. Push this project to your GitHub repository (`owner/repo`).
2. Set the environment variable on your deployed web server (optional, enables the live Download Center feed):
   - `GITHUB_REPOSITORY=owner/repo`
   - (or `GH_OWNER=owner` and `GH_REPO=repo`)
3. For local desktop test builds with auto-updates enabled, pass `GITHUB_REPOSITORY=owner/repo` before running `npm run dist:win` / `dist:mac` / `dist:linux`.
   - When `GITHUB_REPOSITORY` is unset, builds still succeed cleanly without placeholder URLs and the updater reports `unconfigured`.

## 3. Automated Multi-Platform Releases (GitHub Actions)

The workflow at `.github/workflows/release.yml` automatically builds on:
- `windows-latest` → `.exe` (NSIS) + `.msi`
- `macos-latest` → `.dmg` + `.zip` (`x64` + `arm64`)
- `ubuntu-latest` → `.AppImage` + `.deb` (`x64`)

To publish a release:

```bash
git tag v2.0.0
git push origin v2.0.0
```

- Tags containing `-alpha`, `-beta`, or `-rc` (for example `v2.1.0-beta.1`) are automatically marked as **Pre-release** for users on the Beta update channel.
- Each runner computes SHA-256 checksums, which are merged into a single `SHA256SUMS.txt` attached to the GitHub Release.
- Both the in-app Download Center and `electron-updater` consume the real published release metadata.

## 4. Adding Code Signing Later (Optional)

Unsigned builds work immediately for testing (Windows SmartScreen / macOS Gatekeeper may show a standard warning for unsigned binaries). When you obtain certificates, add these secrets under **GitHub → Settings → Secrets and variables → Actions**:

### Windows
- `WIN_CSC_LINK` — Base64-encoded `.pfx` certificate
- `WIN_CSC_KEY_PASSWORD` — Certificate password

### macOS
- `MAC_CSC_LINK` — Base64-encoded Developer ID Application `.p12` certificate
- `MAC_CSC_KEY_PASSWORD` — Certificate password
- `APPLE_ID` — Apple Developer email
- `APPLE_APP_SPECIFIC_PASSWORD` — App-specific password for notarization
- `APPLE_TEAM_ID` — 10-character Apple Developer Team ID
