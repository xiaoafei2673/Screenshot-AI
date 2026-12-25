import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { channels } from '../shared/contract'
import type { DesktopApi } from '../shared/contract'

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T): void => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: DesktopApi = {
  readSettings: () => ipcRenderer.invoke(channels.readSettings),
  saveModelSettings: (update) => ipcRenderer.invoke(channels.saveModelSettings, update),
  testModel: () => ipcRenderer.invoke(channels.testModel),
  setMode: (mode) => ipcRenderer.invoke(channels.setMode, mode),
  setTranslationEnabled: (enabled) => ipcRenderer.invoke(channels.setTranslationEnabled, enabled),
  setTheme: (theme) => ipcRenderer.invoke(channels.setTheme, theme),
  setShortcut: (shortcut) => ipcRenderer.invoke(channels.setShortcut, shortcut),
  onCaptureFrame: (listener) => subscribe(channels.captureFrame, listener),
  captureMounted: () => ipcRenderer.send(channels.captureMounted),
  captureReady: (id) => ipcRenderer.send(channels.captureReady, id),
  cancelCapture: (id) => ipcRenderer.send(channels.cancelCapture, id),
  finishSelection: (id, selection) => ipcRenderer.invoke(channels.finishSelection, id, selection),
  readChat: () => ipcRenderer.invoke(channels.readChat),
  newChat: () => ipcRenderer.invoke(channels.newChat),
  chooseProject: () => ipcRenderer.invoke(channels.chooseProject),
  returnToCapture: () => ipcRenderer.send(channels.returnToCapture),
  listHistory: () => ipcRenderer.invoke(channels.listHistory),
  openHistory: (id) => ipcRenderer.invoke(channels.openHistory, id),
  deleteHistory: (id) => ipcRenderer.invoke(channels.deleteHistory, id),
  captureInChat: () => ipcRenderer.send(channels.captureInChat),
  addImages: (chatId, images) => ipcRenderer.invoke(channels.addImages, chatId, images),
  removeScreenshot: (id) => ipcRenderer.invoke(channels.removeScreenshot, id),
  retryAnswer: () => ipcRenderer.invoke(channels.retryAnswer),
  ask: (question) => ipcRenderer.invoke(channels.ask, question),
  translate: (language) => ipcRenderer.invoke(channels.translate, language),
  copyAnswer: (text) => ipcRenderer.invoke(channels.copyAnswer, text),
  openSource: (url) => ipcRenderer.invoke(channels.openSource, url),
  activateTranslation: () => ipcRenderer.send(channels.activateTranslation),
  stop: () => ipcRenderer.send(channels.stop),
  openSettings: () => ipcRenderer.send(channels.openSettings),
  showChat: () => ipcRenderer.send(channels.showChat),
  windowAction: (action) => ipcRenderer.send(channels.windowAction, action),
  onWindowMaximized: (listener) => subscribe(channels.windowMaximized, listener),
  setStartAtLogin: (enabled) => ipcRenderer.invoke(channels.startAtLogin, enabled),
  checkUpdate: () => ipcRenderer.invoke(channels.checkUpdate),
  openUpdate: () => ipcRenderer.invoke(channels.openUpdate),
  onUpdateProgress: (listener) => subscribe(channels.updateProgress, listener),
  uninstall: () => ipcRenderer.invoke(channels.uninstall),
  onChat: (listener) => subscribe(channels.chatChanged, listener),
  onAnswer: (listener) => subscribe(channels.answer, listener),
  onSettings: (listener) => subscribe(channels.settingsChanged, listener),
}

contextBridge.exposeInMainWorld('desktop', api)
