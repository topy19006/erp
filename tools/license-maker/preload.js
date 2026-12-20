'use strict'
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('licenseMaker', {
  keyStatus: () => ipcRenderer.invoke('license-maker:key-status'),
  chooseKey: () => ipcRenderer.invoke('license-maker:choose-key'),
  generate: (data) => ipcRenderer.invoke('license-maker:generate', data),
  reveal: (filePath) => ipcRenderer.invoke('license-maker:reveal', filePath),
  close: () => ipcRenderer.invoke('license-maker:close')
})
