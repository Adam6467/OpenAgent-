const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('openAgentDesktop', {
  isElectron: true,
  platform: process.platform,
});
