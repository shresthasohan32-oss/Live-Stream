const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('exclusiveMirrorDesktop', {
  isDesktop: true,
  getAppVersion: () => ipcRenderer.invoke('em:get-app-version'),
  getDesktopSettings: () => ipcRenderer.invoke('em:get-desktop-settings'),
  setAutoUpdates: (enabled) => ipcRenderer.invoke('em:set-auto-updates', enabled),
  getDesktopInfo: () => ipcRenderer.invoke('em:get-desktop-info'),
  startAdb: () => ipcRenderer.invoke('em:adb-start'),
  restartAdb: () => ipcRenderer.invoke('em:adb-restart'),
  adbDevices: () => ipcRenderer.invoke('em:adb-devices'),
  adbPair: (payload) => ipcRenderer.invoke('em:adb-pair', payload),
  adbConnect: (payload) => ipcRenderer.invoke('em:adb-connect', payload),
  adbDisconnect: (endpoint) => ipcRenderer.invoke('em:adb-disconnect', endpoint),
  installDependencies: () => ipcRenderer.invoke('em:install-dependencies'),
  launchScrcpy: (options) => ipcRenderer.invoke('em:launch-scrcpy', options),
  stopScrcpy: () => ipcRenderer.invoke('em:stop-scrcpy'),
  checkForUpdates: () => ipcRenderer.invoke('em:check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('em:download-update'),
  downloadOfficialUpdate: (payload) => ipcRenderer.invoke('em:download-official-update', payload),
  setUpdateChannel: (channel) => ipcRenderer.invoke('em:set-update-channel', channel),
  installUpdate: () => ipcRenderer.invoke('em:install-update'),
  installOfficialUpdate: (payload) => ipcRenderer.invoke('em:install-official-update', payload),
  retryBackend: () => ipcRenderer.invoke('em:retry-backend'),
  openExternal: (url) => ipcRenderer.invoke('em:open-external', url),
  getCaptureSources: () => ipcRenderer.invoke('em:get-capture-sources'),
  setCaptureSource: (sourceId) => ipcRenderer.invoke('em:set-capture-source', sourceId),
  getNetworkInterfaces: () => ipcRenderer.invoke('em:network-interfaces'),
  onUpdateStatus: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, statusPayload) => callback(statusPayload);
    ipcRenderer.on('em:update-status', listener);
    return () => ipcRenderer.removeListener('em:update-status', listener);
  },
  onDevicesChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, lines) => callback(lines);
    ipcRenderer.on('em:devices-changed', listener);
    return () => ipcRenderer.removeListener('em:devices-changed', listener);
  },
});
