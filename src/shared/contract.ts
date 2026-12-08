export const defaultShortcut = 'Ctrl+Alt+A'
export const defaultModel = 'gpt-5-mini'
export const defaultQuestion = '请解释这张图。'
export const studyQuestion = '请讲解屏幕里的题目或学习内容。先给出思路，再逐步解释。'
export const defaultBaseUrl = 'https://api.openai.com/v1'
export const modes = ['normal', 'study', 'translate'] as const
export type Mode = typeof modes[number]
export const languages = ['中文（简体）', '英语', '日语', '韩语'] as const
export type Language = typeof languages[number]

export type Rect = { x: number; y: number; width: number; height: number }
export type Selection = { area: Rect; viewport: { width: number; height: number } }
export type CaptureFrame = { id: number; preview: Uint8Array }
export const themes = ['glacier', 'mint', 'lilac'] as const
export type Theme = typeof themes[number]
export const defaultTheme: Theme = 'glacier'
export type Settings = {
  shortcut: string; shortcutActive: boolean; model: string; hasApiKey: boolean;
  theme: Theme; mode: Mode; baseUrl: string; canStartAtLogin: boolean; startAtLogin: boolean;
}
export type ModelSettingsUpdate = Pick<Settings, 'model' | 'baseUrl'> & { apiKey?: string }
export type WindowAction = 'minimize' | 'maximize' | 'close'
export type Reply = { ok: true } | { ok: false; message: string }
export type ModeReply = ({ ok: true } & Pick<Settings, 'mode' | 'shortcutActive'>) | Extract<Reply, { ok: false }>
export type ShortcutReply = ({ ok: true } & Pick<Settings, 'shortcut' | 'shortcutActive'>) | Extract<Reply, { ok: false }>
export type ModelSettingsReply = ({ ok: true } & Pick<Settings, 'model' | 'baseUrl' | 'hasApiKey'>) | Extract<Reply, { ok: false }>
export type ChatMaterial = { kind: 'image'; image: string; width: number; height: number; auto: boolean } |
  { kind: 'text'; text: string; language: Language }
export type ChatInfo = ChatMaterial & { hasApiKey: boolean }
export type Turn = { question: string; answer: string }
export type AnswerUpdate = { type: 'delta'; text: string } | { type: 'done' } |
  { type: 'cancelled' } | { type: 'error'; message: string }

export interface DesktopApi {
  readSettings(): Promise<Settings>
  saveModelSettings(update: ModelSettingsUpdate): Promise<ModelSettingsReply>
  testModel(): Promise<Reply>
  setMode(mode: Mode): Promise<ModeReply>
  setTheme(theme: Theme): Promise<Reply>
  setShortcut(shortcut: string): Promise<ShortcutReply>
  onCaptureFrame(listener: (frame: CaptureFrame | null) => void): () => void
  captureMounted(): void
  captureReady(id: number): void
  cancelCapture(id: number): void
  finishSelection(id: number, selection: Selection): Promise<Reply>
  readChat(): Promise<ChatInfo>
  ask(question: string): Promise<Reply>
  translate(language: Language): Promise<Reply>
  copyAnswer(text: string): Promise<Reply>
  activateTranslation(): void
  stop(): void
  openSettings(): void
  windowAction(action: WindowAction): void
  onWindowMaximized(listener: (maximized: boolean) => void): () => void
  setStartAtLogin(enabled: boolean): Promise<Reply>
  uninstall(): Promise<Reply>
  onAnswer(listener: (update: AnswerUpdate) => void): () => void
  onSettings(listener: (settings: Settings) => void): () => void
}

export const channels = {
  readSettings: 'settings:read', saveModelSettings: 'settings:model', testModel: 'settings:test-model',
  setMode: 'settings:mode', setTheme: 'settings:theme', setShortcut: 'settings:shortcut', settingsChanged: 'settings:changed',
  captureFrame: 'capture:frame', captureMounted: 'capture:mounted', captureReady: 'capture:ready',
  cancelCapture: 'capture:cancel', finishSelection: 'capture:finish',
  readChat: 'chat:read', ask: 'chat:ask', translate: 'chat:translate', copyAnswer: 'chat:copy', stop: 'chat:stop', answer: 'chat:answer',
  activateTranslation: 'selection:activate',
  openSettings: 'app:settings', windowAction: 'window:action', windowMaximized: 'window:maximized',
  startAtLogin: 'settings:start-at-login', uninstall: 'settings:uninstall',
} as const
