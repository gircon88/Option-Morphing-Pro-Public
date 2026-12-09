const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', Object.freeze({
  isDesktop: true,
  openWindow: (tool, params = {}) => ipcRenderer.invoke('window:open', tool, params),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: patch => ipcRenderer.invoke('settings:update', patch),
  pickDirectory: () => ipcRenderer.invoke('dialog:directory'),
  ibkr: Object.freeze({
    openAuth: () => ipcRenderer.invoke('ibkr:open-auth'),
    openDownload: () => ipcRenderer.invoke('ibkr:open-download')
  }),
  openChat: id => ipcRenderer.invoke('ai:open-chat', id)
}));
