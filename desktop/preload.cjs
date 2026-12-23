const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('exclusiveMirrorDesktop', {
  isDesktop: true,
  getDesktopInfo: () => ipcRenderer.invoke('em:get-desktop-info'),
  startAdb: () => ipcRenderer.invoke('em:adb-start'),
  restartAdb: () => ipcRenderer.invoke('em:adb-restart'),
  adbDevices: () => ipcRenderer.invoke('em:adb-devices'),
  adbPair: (payload) => ipcRenderer.invoke('em:adb-pair', payload),
  adbConnect: (payload) => ipcRenderer.invoke('em:adb-connect', payload),
  adbDisconnect: (endpoint) => ipcRenderer.invoke('em:adb-disconnect', endpoint),
  installDependencies: () => ipcRenderer.invoke('em:install-dependencies'),
  launchScrcpy: (options) => ipcRenderer.invoke('em:launch-scrcpy', options),
  checkForUpdates: () => ipcRenderer.invoke('em:check-for-updates'),
  setUpdateChannel: (channel) => ipcRenderer.invoke('em:set-update-channel', channel),
  installUpdate: () => ipcRenderer.invoke('em:install-update'),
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
