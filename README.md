# Exclusive Mirror Pro

Precision Android-to-PC screen mirroring studio with ADB device management, low-latency gaming controls, screen recording, file transfer, live studio workflows, authentication, subscriptions, and cross-platform desktop packaging via Electron.

## Key Features

- **Screen Mirroring & Gaming Controls** — In-app Android mirroring interface with low-latency presets, codec/FPS/bitrate settings, and custom key mapping.
- **Device Connectivity** — USB Debugging (ADB) and Wireless ADB pairing/connection management.
- **Screen Recording & File Transfer** — Built-in recording settings and persistent file transfer management.
- **Live Studio** — Multi-platform streaming workspace with account vault and encrypted credential handling.
- **Accounts & Subscriptions** — User authentication, email OTP verification, access management, and billing/subscription integration.
- **Download Center** — Live release feed backed by GitHub Releases (`GET /api/releases/latest?channel=stable|beta`) displaying version, release date, notes, file sizes, and SHA-256 checksums with zero placeholder links.
- **Cross-Platform Desktop App (Electron)** — Sandboxed renderer (`contextIsolation: true`, `nodeIntegration: false`), splash and error recovery screens, single-instance lock, dynamic loopback backend port (`127.0.0.1`), and persistent OS `userData` storage.

> **Preserved legacy folders:** `src-tauri/` and `native-wpf/` remain untouched for reference.

## Project Structure

```text
.
├── src/                        # React 19 + Vite + Tailwind CSS frontend
├── server.ts                   # Express + WebSocket backend entrypoint
├── server/                     # Auth, platform store, transfers, live routes, data path resolver
├── desktop/                    # Electron shell, preload IPC bridge, splash/error UI, electron-builder config
│   ├── main.cjs                # Hardened main process & electron-updater integration
│   ├── preload.cjs             # contextBridge IPC API
│   ├── prepare-server.mjs      # Bundles server.ts -> dist/server.desktop.mjs (standalone ESM)
│   ├── electron-builder.config.cjs
│   └── PUBLISHING.md           # Detailed signing & release notes
├── scripts/
│   └── set-version.mjs         # Keeps root & desktop package.json versions synchronized
└── .github/workflows/
    ├── release.yml             # Automated Windows, macOS & Linux release pipeline
    └── tauri-release.yml       # Manual-only (workflow_dispatch) legacy Tauri workflow
```

## Local Development & Build Scripts

Prerequisites: **Node.js 20+** and **npm**.

```bash
# Install dependencies
npm install
npm --prefix desktop install

# Run full-stack development server (http://localhost:3000)
npm run dev

# Build web frontend + standard Node backend
npm run build

# Bundle standalone desktop backend (dist/server.desktop.mjs)
npm run build:desktop-server

# Type-check / lint
npm run lint

# Build and launch inside Electron desktop window
npm run electron
```

### Desktop Packaging Commands

Run each target on its matching operating system (or automatically via GitHub Actions):

```bash
npm run dist         # Build for current OS
npm run dist:win     # Windows x64: NSIS .exe + .msi
npm run dist:mac     # macOS x64 + arm64: .dmg + .zip
npm run dist:linux   # Linux x64: .AppImage + .deb
```

## Environment Variables

Copy `.env.example` to `.env` for local configuration. Never commit `.env`, API keys, OAuth secrets, SMTP passwords, or signing certificates.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP server port (defaults to `3000`; Electron allocates a free `127.0.0.1` port automatically). |
| `EM_DATA_DIR` | Custom writable data directory (Electron sets this automatically to the OS `userData/data` path so accounts, settings, and transfers survive updates). |
| `GITHUB_REPOSITORY` | Your real GitHub repo in `owner/repo` format for the live Download Center and auto-updater feed. |
| `GH_OWNER` / `GH_REPO` | Alternative way to specify your repository owner and name. |
| `APP_URL` | Public origin URL for OAuth callbacks and links. |
| `GEMINI_API_KEY`, `*_CLIENT_ID`, `*_CLIENT_SECRET`, `SMTP_*`, `ESEWA_*` | Server-side secrets (never exposed to frontend code). |

## GitHub Publishing & Automated Releases

1. **Create a GitHub repository** and connect this project (using the AI Studio GitHub button or `git remote add origin https://github.com/<owner>/<repo>.git`).
2. **Set the version** across both manifests:
   ```bash
   npm run release:version 2.0.0
   # or for a beta pre-release:
   npm run release:version 2.1.0-beta.1
   ```
3. **Commit and push a version tag:**
   ```bash
   git add -A
   git commit -m "Release v2.0.0"
   git tag v2.0.0
   git push origin main --tags
   ```
4. **GitHub Actions (`.github/workflows/release.yml`)** automatically:
   - Installs dependencies on `windows-latest`, `macos-latest`, and `ubuntu-latest`.
   - Builds the frontend and standalone `dist/server.desktop.mjs` backend.
   - Syncs the package version to match the pushed tag.
   - Packages unsigned installers by default (or signs them when repository secrets are configured).
   - Generates `SHA256SUMS.txt` and `release-metadata.json`.
   - Publishes the installers to **GitHub Releases**, marking `-alpha`, `-beta`, and `-rc` tags as **Pre-release** for the Beta channel.

> No release is published until the GitHub Actions workflow completes successfully on your repository.

## Auto-Update Support Matrix

`electron-updater` checks GitHub Releases for updates when the app is packaged from a repository configured via `GITHUB_REPOSITORY` (or `GH_OWNER`/`GH_REPO`):

| Platform & Package | Auto-Update Status |
| --- | --- |
| **Windows NSIS (`.exe`)** | Supported natively (`electron-updater` downloads and installs while preserving `userData`). |
| **Windows MSI (`.msi`)** | Manual upgrade only — download the latest `.msi` from the Download Center or GitHub Releases. |
| **macOS (`.dmg` / `.zip`)** | Supported when **code-signed and notarized** with Apple Developer credentials. Unsigned macOS builds require manual download/replace. |
| **Linux `.AppImage`** | Supported when launched as an AppImage binary (`$APPIMAGE`). |
| **Linux `.deb`** | Manual upgrade only (`dpkg -i` / download latest `.deb`). |

## Optional Code-Signing Secrets

Unsigned builds work immediately for testing (Windows SmartScreen / macOS Gatekeeper will display a standard warning). To enable signed releases later, add these under **GitHub → Settings → Secrets and variables → Actions**:

- **Windows:** `WIN_CSC_LINK` (base64 `.pfx`), `WIN_CSC_KEY_PASSWORD`
- **macOS:** `MAC_CSC_LINK` (base64 `.p12`), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`

## Security Architecture

- Electron renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- Every IPC handler validates the sender frame origin against the local loopback server URL.
- Local backend binds strictly to `127.0.0.1` inside Electron and runs via `ELECTRON_RUN_AS_NODE=1` to prevent duplicate GUI windows.
- External links open safely in the system browser (`http:` / `https:` only).
- User data (`auth-store.json`, transfers, settings, vault) lives in the OS `userData/data` directory and is excluded from Git via `.gitignore`.
