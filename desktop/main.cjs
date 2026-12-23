const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const BACKEND_PORT = Number(process.env.EM_PORT || 3000);
const APP_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const TOOLS_DIR = path.join(app.getPath('userData'), 'tools');

let mainWindow = null;
let backendProcess = null;
let adbWatchTimer = null;
let knownDevices = new Set();

function resolveBundledBinRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin');
  }
  return path.join(__dirname, 'resources', 'bin');
}

function resolveBinary(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const platArch = `${process.platform}-${process.arch}`;
  const bundledRoot = resolveBundledBinRoot();

  const localCandidates = [
    path.join(bundledRoot, platArch, exe),
    path.join(bundledRoot, process.platform, exe),
    path.join(bundledRoot, exe),
    path.join(TOOLS_DIR, 'platform-tools', exe),
    path.join(TOOLS_DIR, 'scrcpy', exe),
    path.join(TOOLS_DIR, exe),
  ];
  if (process.platform === 'darwin') {
    localCandidates.push(`/opt/homebrew/bin/${exe}`, `/usr/local/bin/${exe}`);
  } else if (process.platform === 'linux') {
    localCandidates.push(`/usr/bin/${exe}`, `/usr/local/bin/${exe}`);
  }

  for (const candidate of localCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return name;
}

async function checkBinary(name, args = ['--version']) {
  const bin = resolveBinary(name);
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: 5000,
      windowsHide: true,
    });
    const firstLine = (stdout || stderr || '').trim().split(/\r?\n/)[0] || 'Detected';
    return { available: true, path: bin, version: firstLine };
  } catch {
    return { available: false, path: null, version: null };
  }
}

function parseAdbDevices(stdout) {
  const lines = stdout.split(/\r?\n/).slice(1);
  const devices = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const serial = parts[0];
    const state = parts[1] || 'unknown';
    const meta = {};
    for (let i = 2; i < parts.length; i++) {
      const idx = parts[i].indexOf(':');
      if (idx > 0) meta[parts[i].slice(0, idx)] = parts[i].slice(idx + 1);
    }
    const transport =
      serial.includes(':') || serial.includes('_adb-tls-connect') ? 'wireless' : 'usb';
    devices.push({
      serial,
      state,
      model: (meta.model || meta.device || 'Android Device').replace(/_/g, ' '),
      device: meta.device || 'unknown',
      product: meta.product || 'unknown',
      transport,
    });
  }
  return devices;
}

async function startAdbServer() {
  const adbBin = resolveBinary('adb');
  try {
    await execFileAsync(adbBin, ['start-server'], {
      timeout: 12000,
      windowsHide: true,
    });
    return { ok: true, message: 'ADB server running.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ADB start failed.' };
  }
}

async function restartAdbServer() {
  const adbBin = resolveBinary('adb');
  try {
    await execFileAsync(adbBin, ['kill-server'], { timeout: 8000, windowsHide: true }).catch(() => {});
    await execFileAsync(adbBin, ['start-server'], { timeout: 12000, windowsHide: true });
    return { ok: true, message: 'ADB server restarted cleanly.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ADB restart failed.' };
  }
}

async function pollDevices() {
  const adbBin = resolveBinary('adb');
  try {
    const { stdout } = await execFileAsync(adbBin, ['devices', '-l'], {
      timeout: 5000,
      windowsHide: true,
    });
    const lines = stdout
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean);
    const current = new Set(lines.map((l) => l.split(/\s+/)[0]));
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      (current.size !== knownDevices.size ||
        [...current].some((id) => !knownDevices.has(id)))
    ) {
      knownDevices = current;
      mainWindow.webContents.send('em:devices-changed', lines);
    }
  } catch {
    // Ignore transient poll errors while ADB initializes
  }
}

function startBackend() {
  const serverEntry = app.isPackaged
    ? path.join(process.resourcesPath, 'app-dist', 'server.js')
    : path.join(__dirname, '..', 'dist', 'server.js');

  if (!fs.existsSync(serverEntry)) {
    return;
  }

  const adbBin = resolveBinary('adb');
  const scrcpyBin = resolveBinary('scrcpy');
  const ffmpegBin = resolveBinary('ffmpeg');

  backendProcess = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(BACKEND_PORT),
      APP_URL,
      EM_RUNTIME_MODE: 'electron-desktop',
      EM_BUNDLED_BIN_DIR: resolveBundledBinRoot(),
      ...(fs.existsSync(adbBin) ? { EM_ADB_BIN: adbBin } : {}),
      ...(fs.existsSync(scrcpyBin) ? { EM_SCRCPY_BIN: scrcpyBin } : {}),
      ...(fs.existsSync(ffmpegBin) ? { EM_FFMPEG_BIN: ffmpegBin } : {}),
    },
    stdio: 'ignore',
    windowsHide: true,
  });

  backendProcess.on('exit', () => {
    backendProcess = null;
  });
}

async function waitForBackend(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${APP_URL}/api/auth/meta`);
      if (res.ok) return true;
    } catch {
      // Wait for server socket
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function createWindow() {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'favicon.ico');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#07090D',
    title: 'Exclusive Mirror Pro',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await waitForBackend();
  await mainWindow.loadURL(APP_URL);
}

// IPC handlers for silent background ADB / scrcpy management and auto-updates
autoUpdater.autoDownload = true;
autoUpdater.on('checking-for-update', () => {
  mainWindow?.webContents.send('em:update-status', { status: 'checking' });
});
autoUpdater.on('update-available', (info) => {
  mainWindow?.webContents.send('em:update-status', { status: 'available', info });
});
autoUpdater.on('update-not-available', (info) => {
  mainWindow?.webContents.send('em:update-status', { status: 'not-available', info });
});
autoUpdater.on('error', (err) => {
  mainWindow?.webContents.send('em:update-status', { status: 'error', error: err.message });
});
autoUpdater.on('download-progress', (progress) => {
  mainWindow?.webContents.send('em:update-status', { status: 'progress', progress });
});
autoUpdater.on('update-downloaded', (info) => {
  mainWindow?.webContents.send('em:update-status', { status: 'downloaded', info });
});

ipcMain.handle('em:check-for-updates', async () => {
  try {
    const result = await autoUpdater.checkForUpdatesAndNotify();
    return { ok: true, updateInfo: result?.updateInfo };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Update check failed' };
  }
});

ipcMain.handle('em:set-update-channel', (_event, channel) => {
  autoUpdater.channel = channel === 'beta' ? 'beta' : 'latest';
  return { ok: true, channel: autoUpdater.channel };
});

ipcMain.handle('em:install-update', () => {
  autoUpdater.quitAndInstall();
  return { ok: true };
});

ipcMain.handle('em:get-desktop-info', async () => {
  const [adb, scrcpy, ffmpeg] = await Promise.all([
    checkBinary('adb', ['version']),
    checkBinary('scrcpy', ['--version']),
    checkBinary('ffmpeg', ['-version']),
  ]);
  return {
    platform: process.platform,
    arch: process.arch,
    toolsDir: TOOLS_DIR,
    bundledBinDir: resolveBundledBinRoot(),
    adb,
    scrcpy,
    ffmpeg,
  };
});

ipcMain.handle('em:adb-start', () => startAdbServer());
ipcMain.handle('em:adb-restart', () => restartAdbServer());

ipcMain.handle('em:adb-devices', async () => {
  const adbBin = resolveBinary('adb');
  try {
    const { stdout } = await execFileAsync(adbBin, ['devices', '-l'], {
      timeout: 5000,
      windowsHide: true,
    });
    return { ok: true, devices: parseAdbDevices(stdout) };
  } catch (err) {
    return {
      ok: false,
      devices: [],
      error: err instanceof Error ? err.message : 'Unable to scan ADB devices.',
    };
  }
});

ipcMain.handle('em:adb-pair', async (_event, payload = {}) => {
  const host = typeof payload.host === 'string' ? payload.host.trim() : '';
  const port = Number(payload.port);
  const code = typeof payload.code === 'string' ? payload.code.trim() : '';
  const connectPort =
    payload.connectPort !== undefined && payload.connectPort !== '' ? Number(payload.connectPort) : null;

  if (!/^[a-zA-Z0-9][a-zA-Z0-9.\-:]{0,252}$/.test(host)) {
    return { ok: false, error: 'Enter a valid IPv4 address or hostname.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Pairing port must be between 1 and 65535.' };
  }
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: 'Pairing code must be 6 digits.' };
  }

  const adbBin = resolveBinary('adb');
  try {
    const { stdout, stderr } = await execFileAsync(adbBin, ['pair', `${host}:${port}`, code], {
      timeout: 12000,
      windowsHide: true,
    });
    const output = (stdout || stderr || '').trim();
    const ok = /successfully paired/i.test(output);
    if (!ok) return { ok: false, output, error: output || 'ADB pair failed.' };

    if (connectPort && Number.isInteger(connectPort) && connectPort > 0 && connectPort <= 65535) {
      const conn = await execFileAsync(adbBin, ['connect', `${host}:${connectPort}`], {
        timeout: 10000,
        windowsHide: true,
      });
      const connOut = (conn.stdout || conn.stderr || '').trim();
      const connected = /connected to/i.test(connOut) && !/cannot connect|failed/i.test(connOut);
      return {
        ok: connected,
        paired: true,
        connected,
        endpoint: `${host}:${connectPort}`,
        output: `${output} · ${connOut}`,
        error: connected ? undefined : connOut || 'Paired, but wireless connect failed.',
      };
    }

    return { ok: true, paired: true, connected: false, output };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ADB pair failed.' };
  }
});

ipcMain.handle('em:adb-connect', async (_event, payload = {}) => {
  const host = typeof payload.host === 'string' ? payload.host.trim() : '';
  const port = Number(payload.port || 5555);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.\-:]{0,252}$/.test(host)) {
    return { ok: false, error: 'Enter a valid IPv4 address or hostname.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Port must be between 1 and 65535.' };
  }
  const adbBin = resolveBinary('adb');
  try {
    const { stdout, stderr } = await execFileAsync(adbBin, ['connect', `${host}:${port}`], {
      timeout: 10000,
      windowsHide: true,
    });
    const output = (stdout || stderr || '').trim();
    const ok = /connected to/i.test(output) && !/cannot connect|failed/i.test(output);
    return { ok, endpoint: `${host}:${port}`, output, error: ok ? undefined : output };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ADB connect failed.' };
  }
});

ipcMain.handle('em:adb-disconnect', async (_event, endpoint = '') => {
  const adbBin = resolveBinary('adb');
  try {
    const args =
      typeof endpoint === 'string' && /^[a-zA-Z0-9._:\-]{1,128}$/.test(endpoint.trim())
        ? ['disconnect', endpoint.trim()]
        : ['disconnect'];
    const { stdout } = await execFileAsync(adbBin, args, { timeout: 5000, windowsHide: true });
    return { ok: true, output: stdout.trim() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'ADB disconnect failed.' };
  }
});

ipcMain.handle('em:install-dependencies', async () => {
  if (process.platform === 'win32') {
    const results = [];
    const packages = ['Google.PlatformTools', 'Genymobile.scrcpy', 'Gyan.FFmpeg'];
    for (const pkg of packages) {
      try {
        await execFileAsync(
          'winget',
          ['install', '--id', pkg, '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements'],
          { timeout: 180000, windowsHide: true }
        );
        results.push({ package: pkg, ok: true });
      } catch (err) {
        results.push({ package: pkg, ok: false, error: err instanceof Error ? err.message : 'Install failed' });
      }
    }
    await startAdbServer();
    return { ok: results.every((r) => r.ok), results };
  }

  if (process.platform === 'darwin') {
    try {
      await execFileAsync('/opt/homebrew/bin/brew', ['install', 'android-platform-tools', 'scrcpy', 'ffmpeg'], {
        timeout: 180000,
      });
      await startAdbServer();
      return { ok: true, message: 'Installed ADB, scrcpy, and FFmpeg via Homebrew.' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Bundle binaries in desktop/resources/bin/darwin-arm64 or install Homebrew.',
      };
    }
  }

  return {
    ok: false,
    error: 'Place Linux adb/scrcpy binaries in desktop/resources/bin/linux-x64 before packaging AppImage/deb.',
  };
});

ipcMain.handle('em:launch-scrcpy', async (_event, options = {}) => {
  const serial =
    typeof options.serial === 'string' && /^[a-zA-Z0-9._:-]+$/.test(options.serial)
      ? options.serial
      : null;
  const maxFps = Math.max(30, Math.min(120, Number(options.fps) || 60));
  const bitrateMbps = Math.max(2, Math.min(100, Number(options.bitrateMbps) || 20));
  const codec = ['h264', 'h265', 'av1'].includes(options.codec) ? options.codec : 'h264';
  const maxSize = Number(options.maxSize) > 0 ? Math.min(3840, Number(options.maxSize)) : 0;

  const args = [
    `--video-codec=${codec}`,
    `--video-bit-rate=${bitrateMbps}M`,
    `--max-fps=${maxFps}`,
    '--window-title=Exclusive Mirror Pro',
    '--power-off-on-close=false',
  ];
  if (maxSize > 0) args.push(`--max-size=${maxSize}`);
  if (options.audioForwarding === false) args.push('--no-audio');
  if (options.lowLatency) args.push('--video-buffer=0');
  if (serial) args.unshift('-s', serial);

  try {
    const scrcpyBin = resolveBinary('scrcpy');
    const child = spawn(scrcpyBin, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.unref();
    return { ok: true, message: 'Native scrcpy mirror window launched.', args };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to launch scrcpy' };
  }
});

app.whenReady().then(async () => {
  // Explicitly allow WebUSB, Bluetooth, Camera, Mic, and Screen Capture inside Desktop Window
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ['usb', 'hid', 'media', 'display-capture', 'clipboard-read'].includes(permission);
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(['usb', 'hid', 'media', 'display-capture', 'clipboard-read'].includes(permission));
  });
  session.defaultSession.setDevicePermissionHandler((details) => {
    return details.deviceType === 'usb' || details.deviceType === 'hid';
  });

  fs.mkdirSync(TOOLS_DIR, { recursive: true });
  startBackend();
  await startAdbServer();
  await createWindow();
  adbWatchTimer = setInterval(pollDevices, 3500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  if (adbWatchTimer) clearInterval(adbWatchTimer);
  if (backendProcess) {
    backendProcess.kill();
    backendProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
