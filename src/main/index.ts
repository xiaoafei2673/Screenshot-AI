import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, Tray } from 'electron'
import type { Display, NativeImage, Point, WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join, parse } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { channels, languages, modes, studyQuestion, themes } from '../shared/contract'
import type { ChatInfo, Conversation, DeleteHistoryReply, Language, Mode, ModeReply, ModelSettingsReply, ModelSettingsUpdate, PendingTurn, Rect, Reply, Screenshot, Selection, Settings, ShortcutReply, Theme, Turn, WindowAction } from '../shared/contract'
import { pixelCrop, placeChat } from '../shared/geometry'
import { isShortcut } from '../shared/shortcut'
import { deleteConversation, listConversations, readConversation, saveConversation } from './history'
import { answerError, makeRequest, streamAnswer, translationQuestion } from './openai'
import { getApiKey, normalizeBaseUrl, readSettings, writeSettings } from './settings'
import type { SavedSettings } from './settings'
import { watchSelections } from './selection'
import type { SelectionResult } from './selection'

type Overlay = { window: BrowserWindow; mounted: boolean }
type Capture = {
  id: number; overlays: Map<Overlay, { display: Display; frame: NativeImage; ready: boolean }>;
  restore: BrowserWindow[]; timeout?: NodeJS.Timeout;
}
type Chat = Conversation & {
  queued: Screenshot[]; pending?: PendingTurn; request?: AbortController; autoTranslate?: boolean; storageError?: string;
}

function newConversation(source?: string): Chat {
  return { id: randomUUID(), updatedAt: Date.now(), source, turns: [], queued: [], autoTranslate: !!source }
}

let saved: SavedSettings
let settingsWindow: BrowserWindow | undefined
let tray: Tray
let icon: NativeImage
let registeredShortcut: string | undefined
let capture: Capture | undefined
let captureId = 0
const overlayWindows = new Map<number, Overlay>()
let chat = newConversation()
let chatWindow: BrowserWindow | undefined
let requestId = 0
let runningMode = false
let stopSelectionWatch: (() => void) | undefined
let selectionWindow: BrowserWindow | undefined
let selectionWindowReady = false
let selectionHint: { text: string; point: Point } | undefined
let hintTimeout: NodeJS.Timeout | undefined
let uninstallPending = false
const canStartAtLogin = app.isPackaged && process.platform === 'win32'

function settings(): Settings {
  return {
    shortcut: saved.shortcut, model: saved.model, shortcutActive: registeredShortcut === saved.shortcut, hasApiKey: !!getApiKey(saved),
    theme: saved.theme, mode: saved.mode, baseUrl: saved.baseUrl, canStartAtLogin,
    startAtLogin: canStartAtLogin && app.getLoginItemSettings().openAtLogin,
  }
}

function notify(body: string): void {
  new Notification({ title: 'Screenshot AI', body, icon }).show()
}

function windowFor(view: 'settings' | 'capture' | 'chat' | 'selection', bounds: Partial<Rect>): BrowserWindow {
  const standard = view === 'settings' || view === 'chat'
  const window = new BrowserWindow({
    ...bounds, show: false, frame: false, thickFrame: standard, fullscreenable: false,
    resizable: standard, maximizable: standard, skipTaskbar: !standard,
    alwaysOnTop: view !== 'settings', title: 'Screenshot AI', icon,
    backgroundColor: view === 'capture' || nativeTheme.shouldUseDarkColors ? '#161b25' : '#fcfdff',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, devTools: !app.isPackaged, backgroundThrottling: view !== 'capture',
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  if (standard) {
    window.on('maximize', () => window.webContents.send(channels.windowMaximized, true))
    window.on('unmaximize', () => window.webContents.send(channels.windowMaximized, false))
  }
  const rendererUrl = process.env.ELECTRON_RENDERER_URL && !app.isPackaged ? new URL(process.env.ELECTRON_RENDERER_URL) : undefined
  if (rendererUrl) {
    rendererUrl.hash = view
    rendererUrl.searchParams.set('theme', saved.theme)
  }
  const load = rendererUrl ? window.loadURL(rendererUrl.href)
    : window.loadFile(join(__dirname, '../renderer/index.html'), { hash: view, query: { theme: saved.theme } })
  void load.catch(() => { if (!window.isDestroyed()) window.destroy() })
  return window
}

function openSettings(): void {
  dismissSelectionHint()
  if (capture) endCapture(capture, true)
  if (settingsWindow) {
    settingsWindow.show()
    settingsWindow.focus()
    return
  }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const width = Math.min(1024, workArea.width)
  const height = Math.min(746, workArea.height)
  const window = windowFor('settings', {
    width, height, x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
  })
  settingsWindow = window
  window.setMinimumSize(Math.min(480, width), Math.min(460, height))
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => { settingsWindow = undefined })
}

function endCapture(current: Capture, restore: boolean): void {
  if (capture !== current) return
  capture = undefined
  clearTimeout(current.timeout)
  for (const { window, mounted } of current.overlays.keys()) {
    if (window.isDestroyed()) continue
    window.hide()
    if (mounted) window.webContents.send(channels.captureFrame, null)
  }
  current.overlays.clear()
  if (restore) {
    for (const window of current.restore) {
      if (!window.isDestroyed()) window.show()
    }
  }
}

function overlayFor(display: Display): Overlay {
  const existing = overlayWindows.get(display.id)
  if (existing) return existing

  const window = windowFor('capture', display.bounds)
  const overlay = { window, mounted: false }
  overlayWindows.set(display.id, overlay)
  window.on('closed', () => {
    overlayWindows.delete(display.id)
    if (capture?.overlays.has(overlay)) endCapture(capture, true)
  })
  window.webContents.on('render-process-gone', () => { if (!window.isDestroyed()) window.destroy() })
  window.webContents.on('did-start-loading', () => { overlay.mounted = false })
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && capture?.overlays.has(overlay)) {
      event.preventDefault()
      endCapture(capture, true)
    }
  })
  return overlay
}

function refreshOverlayWindows(): void {
  if (capture) endCapture(capture, true)
  const displays = screen.getAllDisplays()
  const ids = new Set(displays.map(({ id }) => id))
  for (const [id, { window }] of overlayWindows) {
    if (!ids.has(id)) window.destroy()
  }
  for (const display of displays) overlayFor(display).window.setBounds(display.bounds)
}

function sendFrame(current: Capture, overlay: Overlay): void {
  const task = current.overlays.get(overlay)
  if (!overlay.mounted || !task) return
  // Only the frozen backdrop is JPEG. The selected region is cropped from the original frame.
  overlay.window.webContents.send(channels.captureFrame, { id: current.id, preview: task.frame.toJPEG(90) })
}

function pauseOwnWindows(): BrowserWindow[] {
  const windows = [settingsWindow, chatWindow].filter((window): window is BrowserWindow => !!window?.isVisible() && !window.isMinimized())
  for (const window of windows) window.hide()
  return windows
}

function screenSources(displays: Display[]) {
  return desktopCapturer.getSources({ types: ['screen'], thumbnailSize: {
    width: Math.max(...displays.map(({ size, scaleFactor }) => Math.ceil(size.width * scaleFactor))),
    height: Math.max(...displays.map(({ size, scaleFactor }) => Math.ceil(size.height * scaleFactor))),
  } })
}

async function beginCapture(): Promise<void> {
  if (capture) return
  dismissSelectionHint()
  const restore = pauseOwnWindows()
  const current: Capture = { id: ++captureId, overlays: new Map(), restore }
  capture = current

  try {
    if (restore.length) await delay(80)
    if (capture !== current) return
    const displays = screen.getAllDisplays()
    const overlays = displays.map((display) => ({ display, overlay: overlayFor(display) }))
    const sources = await screenSources(displays)
    if (capture !== current) return
    for (const { display, overlay } of overlays) {
      const source = sources.find(({ display_id }) => display_id === String(display.id)) ??
        (displays.length === 1 && sources.length === 1 ? sources[0] : undefined)
      if (!source || source.thumbnail.isEmpty() || overlay.window.isDestroyed()) continue
      current.overlays.set(overlay, { display, frame: source.thumbnail, ready: false })
    }
    if (!current.overlays.size) throw new Error('No capture sources')
    current.timeout = setTimeout(() => {
      const failed = [...current.overlays].filter(([, { ready }]) => !ready)
      endCapture(current, true)
      for (const [{ window }] of failed) window.destroy()
      notify('截图界面加载超时，请重试。')
    }, 8000)
    for (const overlay of current.overlays.keys()) sendFrame(current, overlay)
  } catch {
    if (capture !== current) return
    endCapture(current, true)
    notify('暂时无法获取屏幕截图，请重试。')
  }
}

function findOverlay(sender: WebContents): Overlay | undefined {
  return [...overlayWindows.values()].find(({ window }) => !window.isDestroyed() && window.webContents === sender)
}

function showOverlays(sender: WebContents, id: number): void {
  const current = capture
  const overlay = findOverlay(sender)
  if (!current || current.id !== id || !overlay) return
  const task = current.overlays.get(overlay)
  if (!task || task.ready) return
  task.ready = true
  if ([...current.overlays.values()].some((item) => !item.ready)) return
  clearTimeout(current.timeout)
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const active = [...current.overlays].find(([, item]) => item.display.id === display.id)?.[0] ?? overlay
  active.window.show()
  for (const item of current.overlays.keys()) {
    if (item !== active) item.window.showInactive()
  }
}

function finishSelection(sender: WebContents, id: number, selection: Selection): Reply {
  const current = capture
  const overlay = findOverlay(sender)
  const task = overlay && current?.overlays.get(overlay)
  if (!current || current.id !== id || !task?.ready || !selection?.area || !selection.viewport) {
    return { ok: false, message: '截图已取消。' }
  }
  const { width, height } = task.frame.getSize()
  const crop = pixelCrop(selection, width, height)
  if (!crop) return { ok: false, message: '选区太小，请重新拖动框选。' }

  const frame = task.frame.crop(crop)
  if (frame.isEmpty()) return { ok: false, message: '无法裁剪当前选区，请重试。' }
  const image = frame.toDataURL()
  const display = task.display
  const bounds = display.bounds
  const onScreen = {
    x: Math.round(bounds.x + crop.x / width * bounds.width),
    y: Math.round(bounds.y + crop.y / height * bounds.height),
    width: Math.round(crop.width / width * bounds.width),
    height: Math.round(crop.height / height * bounds.height),
  }
  // Let the renderer acknowledge selection before hiding the overlay.
  setImmediate(() => {
    if (capture !== current) return
    endCapture(current, false)
    openScreenshot({ image, ...frame.getSize() }, placeChat(onScreen, display.workArea))
  })
  return { ok: true }
}

function chatInfo(): ChatInfo {
  const { id, updatedAt, source, turns, queued, pending, storageError } = chat
  return { id, updatedAt, source, turns, queued, pending, storageError,
    hasApiKey: !!getApiKey(saved), shortcut: saved.shortcut, mode: saved.mode }
}

function publishChat(): void {
  chatWindow?.webContents.send(channels.chatChanged, chatInfo())
}

function switchChat(next: Chat): void {
  chat.request?.abort()
  chat = next
  publishChat()
}

function openChat(bounds?: Rect, move = false): void {
  settingsWindow?.hide()
  if (chatWindow) {
    if (move && bounds && !chatWindow.isMaximized()) chatWindow.setBounds(bounds)
    if (chatWindow.isMinimized()) chatWindow.restore()
    chatWindow.show()
    chatWindow.focus()
    return
  }
  if (!bounds) {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    bounds = placeChat(workArea, workArea)
  }
  const window = windowFor('chat', bounds)
  chatWindow = window
  window.setMinimumSize(Math.min(320, bounds.width), Math.min(270, bounds.height))
  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    if (chatWindow !== window) return
    chatWindow = undefined
    chat.request?.abort()
  })
}

function openScreenshot(image: Omit<Screenshot, 'id'>, bounds: Rect): void {
  if (chat.source) switchChat(newConversation())
  chat.queued.push({ id: randomUUID(), ...image })
  openChat(bounds)
  publishChat()
  startAutomaticAnswer()
}

async function studyScreen(): Promise<void> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const restore = pauseOwnWindows()
  try {
    if (restore.length) await delay(80)
    const sources = await screenSources([display])
    const frame = (sources.find(({ display_id }) => display_id === String(display.id)) ??
      (screen.getAllDisplays().length === 1 && sources.length === 1 ? sources[0] : undefined))?.thumbnail
    if (!frame || frame.isEmpty()) throw new Error('No selected display')
    openScreenshot({ image: frame.toDataURL(), ...frame.getSize(), auto: true }, placeChat(display.bounds, display.workArea))
  } catch {
    for (const window of restore) { if (!window.isDestroyed()) window.show() }
    notify('无法获取当前显示器的截图，请重试。')
  }
}

function dismissSelectionHint(): void {
  clearTimeout(hintTimeout)
  selectionHint = undefined
  selectionWindow?.hide()
}

function prepareSelectionWindow(): BrowserWindow {
  if (selectionWindow) return selectionWindow
  const window = windowFor('selection', { width: 74, height: 35 })
  window.setAlwaysOnTop(true, 'pop-up-menu')
  selectionWindow = window
  selectionWindowReady = false
  window.once('ready-to-show', () => {
    selectionWindowReady = true
    if (selectionHint) {
      window.showInactive()
      window.moveTop()
    }
  })
  window.on('closed', () => {
    selectionWindow = undefined
    selectionWindowReady = false
    dismissSelectionHint()
  })
  return window
}

function selectionPoint(event: SelectionResult): Point {
  return typeof event.x === 'number' && typeof event.y === 'number'
    ? screen.screenToDipPoint({ x: event.x, y: event.y }) : screen.getCursorScreenPoint()
}

function showSelectionHint(source: SelectionResult): void {
  if (saved.mode !== 'translate' || capture || source.status !== 'ok' || !source.text?.trim()) return
  const point = selectionPoint(source)
  const { workArea } = screen.getDisplayNearestPoint(point)
  const window = prepareSelectionWindow()
  const { width, height } = window.getBounds()
  const x = Math.max(workArea.x, Math.min(point.x + 8, workArea.x + workArea.width - width))
  const y = Math.max(workArea.y, Math.min(point.y + 35 + height <= workArea.y + workArea.height ? point.y + 35 : point.y - height - 35,
    workArea.y + workArea.height - height))
  selectionHint = { text: source.text, point }
  window.setPosition(x, y)
  if (selectionWindowReady) {
    window.showInactive()
    window.moveTop()
  }
  clearTimeout(hintTimeout)
  hintTimeout = setTimeout(dismissSelectionHint, 14_000)
}

function updateSelectionWatch(): void {
  if (saved.mode !== 'translate') {
    stopSelectionWatch?.()
    stopSelectionWatch = undefined
    dismissSelectionHint()
    selectionWindow?.destroy()
    return
  }
  if (stopSelectionWatch) return
  prepareSelectionWindow()
  stopSelectionWatch = watchSelections((event) => {
    if (event.status !== 'press') { showSelectionHint(event); return }
    if (!selectionWindow?.isVisible()) return
    const ownHandle = selectionWindow.getNativeWindowHandle().readBigUInt64LE().toString()
    if (event.window !== ownHandle) dismissSelectionHint()
  }, () => { stopSelectionWatch = undefined; dismissSelectionHint() })
}

function openTranslation(text: string, point: Point): void {
  const { workArea } = screen.getDisplayNearestPoint(point)
  const width = Math.min(430, workArea.width)
  const height = Math.min(410, workArea.height)
  const x = Math.max(workArea.x, Math.min(point.x - 56, workArea.x + workArea.width - width))
  const y = Math.max(workArea.y, Math.min(point.y + 12 + height <= workArea.y + workArea.height ? point.y + 12 : point.y - height - 12,
    workArea.y + workArea.height - height))
  switchChat(newConversation(text))
  openChat({ x, y, width, height }, true)
  startAutomaticAnswer()
}

async function runShortcut(): Promise<void> {
  if (capture || runningMode || saved.mode === 'translate') return
  if (saved.mode === 'normal') { await beginCapture(); return }
  runningMode = true
  try {
    await studyScreen()
  } finally {
    runningMode = false
  }
}

function startAutomaticAnswer(): void {
  if (!chatWindow || chat.pending || !getApiKey(saved)) return
  if (chat.autoTranslate) {
    const language = languages[0]
    startAnswer(chat, { question: translationQuestion(language), language })
    return
  }
  const image = chat.queued.find((item) => item.auto)
  if (image) startAnswer(chat, { question: studyQuestion, images: [image] }, chat.queued.filter((item) => item !== image))
}

function ask(session: Chat, question: string): Reply {
  if (typeof question !== 'string') return { ok: false, message: '请输入问题。' }
  const images = [...(session.pending?.images ?? []), ...session.queued]
  return startAnswer(session, { question: question.trim(), images }, [])
}

function startAnswer(session: Chat, turn: Omit<Turn, 'answer'>, queued = session.queued): Reply {
  if (session.request) return { ok: false, message: '正在生成回答。' }
  if (!turn.question || turn.question.length > 4000) {
    return { ok: false, message: '请输入 1 到 4000 字的问题。' }
  }
  const apiKey = getApiKey(saved)
  if (!apiKey) return { ok: false, message: '请先在设置中填写 API Key。' }
  const request = makeRequest(saved.model, turn.language ? { source: session.source, turns: [] } : session, turn)
  const baseUrl = saved.baseUrl
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(180_000)
  const pending: PendingTurn = { ...turn, answer: '', running: true, requestId: ++requestId }
  session.autoTranslate = false
  session.queued = queued
  session.pending = pending
  session.request = controller
  publishChat()

  void (async () => {
    try {
      const answer = await streamAnswer({ apiKey, baseUrl }, request, AbortSignal.any([controller.signal, timeout]), (text) => {
        if (controller.signal.aborted) return
        pending.answer += text
        if (chat === session) chatWindow?.webContents.send(channels.answer, { requestId: pending.requestId, text })
      })
      controller.signal.throwIfAborted()
      session.turns = turn.language ? [{ ...turn, answer }] : [...session.turns, { ...turn, answer }]
      session.updatedAt = Date.now()
      session.pending = undefined
      try {
        const { id, source, turns, updatedAt } = session
        saveConversation({ id, source, turns, updatedAt })
        session.storageError = undefined
      } catch {
        session.storageError = '无法保存这次回答到本地历史。'
      }
    } catch (error) {
      pending.message = controller.signal.aborted ? '已停止生成。'
        : timeout.aborted ? '模型响应超时，可以重试。' : answerError(error)
      pending.running = false
    } finally {
      session.request = undefined
      if (chat === session) {
        publishChat()
        startAutomaticAnswer()
      }
    }
  })()
  return { ok: true }
}

function commitShortcutSettings(next: SavedSettings): Reply {
  const nextShortcut = next.mode === 'translate' ? undefined : next.shortcut
  const previousShortcut = registeredShortcut
  if (nextShortcut && previousShortcut !== nextShortcut && !globalShortcut.register(nextShortcut, () => void runShortcut())) {
    return { ok: false, message: '此快捷键已被占用或系统无法注册，请换一组。' }
  }
  try {
    saved = writeSettings(next)
  } catch {
    if (nextShortcut && previousShortcut !== nextShortcut) globalShortcut.unregister(nextShortcut)
    return { ok: false, message: '无法保存设置，请检查本地存储后重试。' }
  }
  if (previousShortcut && previousShortcut !== nextShortcut) globalShortcut.unregister(previousShortcut)
  registeredShortcut = nextShortcut
  updateTrayMenu()
  updateSelectionWatch()
  return { ok: true }
}

function setMode(mode: Mode): ModeReply {
  if (!modes.includes(mode)) return { ok: false, message: '无法识别工作模式。' }
  if (saved.mode !== mode) {
    const reply = commitShortcutSettings({ ...saved, mode })
    if (!reply.ok) return reply
  }
  return { ok: true, mode: saved.mode, shortcutActive: registeredShortcut === saved.shortcut }
}

function publishSettings(): void {
  const current = settings()
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channels.settingsChanged, current)
}

function setTheme(theme: Theme): Reply {
  if (!themes.includes(theme)) return { ok: false, message: '无法识别主题。' }
  if (saved.theme === theme) return { ok: true }
  try {
    saved = writeSettings({ ...saved, theme })
  } catch {
    return { ok: false, message: '无法保存主题，请重试。' }
  }
  publishSettings()
  return { ok: true }
}

function setShortcut(shortcut: string): ShortcutReply {
  if (typeof shortcut !== 'string' || !isShortcut(shortcut)) return { ok: false, message: '请检查快捷键格式。' }
  const reply = commitShortcutSettings({ ...saved, shortcut })
  return reply.ok ? { ok: true, shortcut: saved.shortcut, shortcutActive: registeredShortcut === saved.shortcut } : reply
}

function saveModelSettings(update: ModelSettingsUpdate): ModelSettingsReply {
  const baseUrl = normalizeBaseUrl(update?.baseUrl)
  if (typeof update?.model !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(update.model.trim()) ||
      (update.apiKey !== undefined && (typeof update.apiKey !== 'string' || !/^[\x21-\x7E]{0,512}$/.test(update.apiKey.trim())))) {
    return { ok: false, message: '请检查模型名称或 API Key 格式。' }
  }
  if (!baseUrl) return { ok: false, message: '请输入有效的 HTTPS API Base URL。本机服务可使用 HTTP。' }
  if (baseUrl !== saved.baseUrl && saved.encryptedKey && update.apiKey === undefined) {
    return { ok: false, message: '切换 API 地址时，请填写新地址对应的 Key，或先选择移除原 Key。' }
  }
  try {
    saved = writeSettings({ ...saved, model: update.model.trim(), baseUrl }, update.apiKey?.trim())
  } catch {
    return { ok: false, message: '无法保存模型设置，请重试。' }
  }
  publishSettings()
  startAutomaticAnswer()
  return { ok: true, model: saved.model, baseUrl: saved.baseUrl, hasApiKey: !!getApiKey(saved) }
}

async function testModel(): Promise<Reply> {
  const apiKey = getApiKey(saved)
  if (!apiKey) return { ok: false, message: '请先填写 API Key。' }
  const size = 48
  const bitmap = Buffer.alloc(size * size * 4, Buffer.from([245, 112, 32, 255]))
  const image = nativeImage.createFromBitmap(bitmap, { width: size, height: size }).toDataURL()
  const request = makeRequest(saved.model, { turns: [] }, {
    question: '请用一个颜色词描述这张测试图片。', images: [{ id: 'model-test', image, width: size, height: size }],
  })
  const deadline = AbortSignal.timeout(30_000)
  try {
    await streamAnswer({ apiKey, baseUrl: saved.baseUrl }, { ...request, max_output_tokens: 512 }, deadline, () => {})
    return { ok: true }
  } catch (error) {
    return { ok: false, message: deadline.aborted ? '模型测试超时，请检查网络后重试。' : answerError(error) }
  }
}

function updateTrayMenu(): void {
  tray.setToolTip(`Screenshot AI${registeredShortcut ? ` (${registeredShortcut})` : ''}`)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开对话', click: () => { if (!capture && !runningMode) openChat() } },
    { label: '框选截图提问', click: () => { if (!runningMode) void beginCapture() } },
    { label: '设置', click: openSettings },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]))
}

async function uninstallApp(window: BrowserWindow): Promise<Reply> {
  const unavailable = { ok: false, message: '当前运行目录没有安装包的卸载程序。请从 Windows 安装的 Screenshot AI 打开此功能。' } as const
  if (!app.isPackaged || process.platform !== 'win32') return unavailable
  if (uninstallPending) return { ok: false, message: '正在处理卸载请求。' }
  uninstallPending = true
  try {
    const executable = parse(process.execPath)
    const uninstaller = join(executable.dir, `Uninstall ${executable.name}.exe`)
    if (!lstatSync(uninstaller, { throwIfNoEntry: false })?.isFile()) return unavailable

    const { response } = await dialog.showMessageBox(window, {
      type: 'warning', title: '卸载 Screenshot AI', message: '确定卸载 Screenshot AI 吗？',
      detail: '应用将退出，并打开卸载进度窗口。', buttons: ['取消', '卸载'], defaultId: 0, cancelId: 0,
    })
    if (response !== 1) return { ok: true }

    // Skip the welcome page after confirmation while keeping the NSIS progress page visible.
    const child = spawn(uninstaller, ['/APPUNINSTALLCONFIRMED'], { cwd: executable.dir, detached: true, stdio: 'ignore' })
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject)
      child.once('spawn', resolve)
    })
    child.unref()
    app.quit()
    return { ok: true }
  } catch {
    return { ok: false, message: '无法启动 Screenshot AI 的卸载程序。' }
  } finally {
    uninstallPending = false
  }
}

function registerIpc(): void {
  const fromChat = (sender: WebContents): boolean => chatWindow?.webContents === sender
  const fromSettings = (sender: WebContents): boolean => settingsWindow?.webContents === sender
  const denied = { ok: false, message: '此窗口无法执行该操作。' } as const

  ipcMain.handle(channels.readSettings, ({ sender }) => {
    if (fromSettings(sender)) return settings()
    throw new Error('Wrong window')
  })
  ipcMain.handle(channels.saveModelSettings, ({ sender }, update: ModelSettingsUpdate) => fromSettings(sender) ? saveModelSettings(update) : denied)
  ipcMain.handle(channels.testModel, ({ sender }) => fromSettings(sender) ? testModel() : denied)
  ipcMain.handle(channels.setMode, ({ sender }, mode: Mode) => fromSettings(sender) ? setMode(mode) : denied)
  ipcMain.handle(channels.setTheme, ({ sender }, theme: Theme) => fromSettings(sender) ? setTheme(theme) : denied)
  ipcMain.handle(channels.setShortcut, ({ sender }, shortcut: string) => fromSettings(sender) ? setShortcut(shortcut) : denied)
  ipcMain.on(channels.captureMounted, ({ sender }) => {
    const overlay = findOverlay(sender)
    if (!overlay) return
    overlay.mounted = true
    if (capture) sendFrame(capture, overlay)
  })
  ipcMain.on(channels.captureReady, ({ sender }, id: number) => showOverlays(sender, id))
  ipcMain.on(channels.cancelCapture, ({ sender }, id: number) => {
    const overlay = findOverlay(sender)
    if (capture?.id === id && overlay && capture.overlays.has(overlay)) endCapture(capture, true)
  })
  ipcMain.handle(channels.finishSelection, ({ sender }, id: number, selection: Selection) => finishSelection(sender, id, selection))
  ipcMain.handle(channels.readChat, ({ sender }) => {
    if (!fromChat(sender)) throw new Error('No active chat')
    return chatInfo()
  })
  ipcMain.handle(channels.newChat, ({ sender }): Reply => {
    if (!fromChat(sender)) return denied
    switchChat(newConversation())
    return { ok: true }
  })
  ipcMain.handle(channels.listHistory, ({ sender }) => {
    if (!fromChat(sender)) throw new Error('Wrong window')
    return listConversations()
  })
  ipcMain.handle(channels.openHistory, ({ sender }, id: string): Reply => {
    if (!fromChat(sender)) return denied
    if (chat.id === id) return { ok: true }
    try {
      switchChat({ ...readConversation(id), queued: [] })
      return { ok: true }
    } catch {
      return { ok: false, message: '无法打开这条历史对话。' }
    }
  })
  ipcMain.handle(channels.deleteHistory, async ({ sender }, id: string): Promise<DeleteHistoryReply> => {
    const window = chatWindow
    if (!window || !fromChat(sender)) return denied
    try {
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', title: '删除对话', message: '删除这条历史对话？',
        detail: '这条对话及其附件将从本机删除。', buttons: ['取消', '删除'], defaultId: 0, cancelId: 0,
      })
      if (response !== 1 || window.isDestroyed()) return { ok: true, deleted: false }
      deleteConversation(id)
      if (chat.id === id) switchChat(newConversation())
      return { ok: true, deleted: true }
    } catch {
      return { ok: false, message: '无法删除这条历史对话。' }
    }
  })
  ipcMain.on(channels.captureInChat, ({ sender }) => {
    if (!fromChat(sender) || runningMode) return
    if (saved.mode === 'study') void runShortcut()
    else void beginCapture()
  })
  ipcMain.handle(channels.removeScreenshot, ({ sender }, id: string): Reply => {
    if (!fromChat(sender)) return denied
    const index = chat.queued.findIndex((item) => item.id === id)
    if (index === -1) return { ok: true }
    chat.queued.splice(index, 1)
    publishChat()
    return { ok: true }
  })
  ipcMain.handle(channels.retryAnswer, ({ sender }): Reply => {
    if (!fromChat(sender) || !chat.pending) return denied
    const { question, images, language } = chat.pending
    return startAnswer(chat, { question, images, language })
  })
  ipcMain.handle(channels.ask, ({ sender }, question: string) => fromChat(sender) ? ask(chat, question) : denied)
  ipcMain.handle(channels.translate, ({ sender }, language: Language) => fromChat(sender) && chat.source && languages.includes(language)
    ? startAnswer(chat, { question: translationQuestion(language), language }) : denied)
  ipcMain.handle(channels.copyAnswer, ({ sender }, text: string): Reply => {
    if (!fromChat(sender) || !chat.source || !chat.turns.some((turn) => turn.language && turn.answer === text)) return denied
    clipboard.writeText(text)
    return { ok: true }
  })
  ipcMain.on(channels.activateTranslation, ({ sender }) => {
    if (selectionWindow?.webContents !== sender || !selectionWindow.isVisible() || !selectionHint || saved.mode !== 'translate') return
    const { text, point } = selectionHint
    dismissSelectionHint()
    openTranslation(text, point)
  })
  ipcMain.on(channels.stop, ({ sender }) => { if (fromChat(sender)) chat.request?.abort() })
  ipcMain.on(channels.openSettings, ({ sender }) => {
    const window = chatWindow
    if (window && fromChat(sender)) {
      window.hide()
      openSettings()
      settingsWindow?.once('closed', () => {
        if (!capture && chatWindow === window) window.show()
      })
    }
  })
  ipcMain.on(channels.windowAction, ({ sender }, action: WindowAction) => {
    const window = fromSettings(sender) ? settingsWindow : fromChat(sender) ? chatWindow : undefined
    if (!window) return
    switch (action) {
      case 'minimize': window.minimize(); break
      case 'maximize': window.isMaximized() ? window.unmaximize() : window.maximize(); break
      case 'hide':
        if (window === chatWindow) window.hide()
        break
      case 'close': window.close(); break
    }
  })
  ipcMain.handle(channels.startAtLogin, ({ sender }, enabled: boolean): Reply => {
    if (!fromSettings(sender) || !canStartAtLogin || typeof enabled !== 'boolean') return denied
    try {
      app.setLoginItemSettings({ openAtLogin: enabled })
      if (app.getLoginItemSettings().openAtLogin === enabled) return { ok: true }
    } catch {
      return { ok: false, message: 'Windows 无法修改启动设置。' }
    }
    return { ok: false, message: '请在 Windows 的启动应用设置中检查 Screenshot AI。' }
  })
  ipcMain.handle(channels.uninstall, ({ sender }) => {
    const window = settingsWindow
    return window && window.webContents === sender ? uninstallApp(window) : denied
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => { void app.whenReady().then(openSettings) })
  app.on('window-all-closed', () => {})
  app.on('will-quit', () => { globalShortcut.unregisterAll(); stopSelectionWatch?.() })
  void app.whenReady().then(() => {
    app.setAppUserModelId('com.screenshotai.desktop')
    icon = nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'icon.png'))
    tray = new Tray(icon.resize({ width: 32, height: 32 }))
    tray.on('double-click', openSettings)
    saved = readSettings()
    nativeTheme.themeSource = 'light'
    registerIpc()
    if (saved.mode !== 'translate') {
      if (globalShortcut.register(saved.shortcut, () => void runShortcut())) registeredShortcut = saved.shortcut
      else notify('截图快捷键未注册，可在设置中更换。')
    }
    updateTrayMenu()
    if (!getApiKey(saved)) openSettings()
    updateSelectionWatch()
    refreshOverlayWindows()
    screen.on('display-added', refreshOverlayWindows)
    screen.on('display-removed', refreshOverlayWindows)
    screen.on('display-metrics-changed', (_, __, metrics) => {
      if (metrics.some((metric) => metric !== 'workArea')) refreshOverlayWindows()
    })
  })
}
