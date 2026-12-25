export const defaultShortcut = 'Ctrl+Alt+A'
export const defaultModel = 'gpt-5-mini'
export const defaultQuestion = '请解释这张图。'
export const studyQuestion = '请讲解屏幕里的题目或学习内容。先给出思路，再逐步解释。'
export const defaultBaseUrl = 'https://api.openai.com/v1'
export const modes = ['normal', 'study'] as const
export type Mode = typeof modes[number]
export const languages = ['中文（简体）', '英语', '日语', '韩语'] as const
export type Language = typeof languages[number]

export type Rect = { x: number; y: number; width: number; height: number }
export type Selection = { area: Rect; viewport: { width: number; height: number } }
export type CaptureFrame = { id: number; preview: Uint8Array }
// Keep the stored 'lilac' value so existing selections carry over to 夏日汽水.
export const themes = ['glacier', 'mint', 'lilac', 'cloud', 'spring2027'] as const
export type Theme = typeof themes[number]
export const defaultTheme: Theme = 'glacier'
export type Settings = {
  shortcut: string; shortcutActive: boolean; model: string; hasApiKey: boolean;
  theme: Theme; mode: Mode; translationEnabled: boolean; baseUrl: string; canStartAtLogin: boolean; startAtLogin: boolean; version: string;
}
export type ModelSettingsUpdate = Pick<Settings, 'model' | 'baseUrl'> & { apiKey?: string }
export type WindowAction = 'minimize' | 'maximize' | 'hide' | 'close'
export type Reply = { ok: true } | { ok: false; message: string }
export type UpdateReply = Extract<Reply, { ok: false }> |
  { ok: true; status: 'current' } |
  { ok: true; status: 'available'; version: string; action: 'install' | 'download' | 'release' }
export type UpdateProgress = { percent: number } | { receivedBytes: number }
export type ModeReply = ({ ok: true } & Pick<Settings, 'mode' | 'shortcutActive'>) | Extract<Reply, { ok: false }>
export type ShortcutReply = ({ ok: true } & Pick<Settings, 'shortcut' | 'shortcutActive'>) | Extract<Reply, { ok: false }>
export type ModelSettingsReply = ({ ok: true } & Pick<Settings, 'model' | 'baseUrl' | 'hasApiKey'>) | Extract<Reply, { ok: false }>
export const imageBatchLimit = 32 * 1024 * 1024
export const imageFormats = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
export type ChatImage = { image: string; width: number; height: number }
export type Screenshot = ChatImage & { id: string; auto?: boolean }
export type WebSource = { url: string; title: string }
export type ProjectAction = { label: string; path: string; failed?: boolean; output?: string }
export type QuestionInput = { question: string; images?: Screenshot[]; language?: Language }
export type AnswerResult = { answer: string; sources?: WebSource[]; searchUnavailable?: boolean; projectActions?: ProjectAction[] }
export type Turn = QuestionInput & AnswerResult
export type Conversation = { id: string; updatedAt: number; source?: string; project?: string; turns: Turn[] }
export type HistoryEntry = Pick<Conversation, 'id' | 'updatedAt'> & { title: string }
export type PendingTurn = Turn & { requestId: number; running: boolean; searching?: boolean; projectActivity?: string; message?: string }
export type ChatInfo = Conversation & {
  queued: Screenshot[]; pending?: PendingTurn; storageError?: string; hasApiKey: boolean; shortcut: string; mode: Mode;
}
export type AnswerDelta = { requestId: number; text: string }

export interface DesktopApi {
  readSettings(): Promise<Settings>
  saveModelSettings(update: ModelSettingsUpdate): Promise<ModelSettingsReply>
  testModel(): Promise<Reply>
  setMode(mode: Mode): Promise<ModeReply>
  setTranslationEnabled(enabled: boolean): Promise<Reply>
  setTheme(theme: Theme): Promise<Reply>
  setShortcut(shortcut: string): Promise<ShortcutReply>
  onCaptureFrame(listener: (frame: CaptureFrame | null) => void): () => void
  captureMounted(): void
  captureReady(id: number): void
  cancelCapture(id: number): void
  finishSelection(id: number, selection: Selection): Promise<Reply>
  readChat(): Promise<ChatInfo>
  newChat(): Promise<Reply>
  chooseProject(): Promise<Reply>
  returnToCapture(): void
  listHistory(): Promise<HistoryEntry[]>
  openHistory(id: string): Promise<Reply>
  deleteHistory(id: string): Promise<Reply>
  captureInChat(): void
  addImages(chatId: string, images: ChatImage[]): Promise<Reply>
  removeScreenshot(id: string): Promise<Reply>
  retryAnswer(): Promise<Reply>
  ask(question: string): Promise<Reply>
  translate(language: Language): Promise<Reply>
  copyAnswer(text: string): Promise<Reply>
  openSource(url: string): Promise<Reply>
  activateTranslation(): void
  stop(): void
  openSettings(): void
  showChat(): void
  windowAction(action: WindowAction): void
  onWindowMaximized(listener: (maximized: boolean) => void): () => void
  setStartAtLogin(enabled: boolean): Promise<Reply>
  checkUpdate(): Promise<UpdateReply>
  openUpdate(): Promise<Reply>
  onUpdateProgress(listener: (progress: UpdateProgress) => void): () => void
  uninstall(): Promise<Reply>
  onChat(listener: (info: ChatInfo) => void): () => void
  onAnswer(listener: (delta: AnswerDelta) => void): () => void
  onSettings(listener: (settings: Settings) => void): () => void
}

export const channels = {
  readSettings: 'settings:read', saveModelSettings: 'settings:model', testModel: 'settings:test-model',
  setMode: 'settings:mode', setTheme: 'settings:theme', setShortcut: 'settings:shortcut', settingsChanged: 'settings:changed',
  setTranslationEnabled: 'settings:translation', checkUpdate: 'settings:check-update', openUpdate: 'settings:open-update',
  updateProgress: 'settings:update-progress',
  captureFrame: 'capture:frame', captureMounted: 'capture:mounted', captureReady: 'capture:ready',
  cancelCapture: 'capture:cancel', finishSelection: 'capture:finish',
  readChat: 'chat:read', newChat: 'chat:new', listHistory: 'chat:history', openHistory: 'chat:open-history',
  chooseProject: 'project:choose', returnToCapture: 'project:return-to-capture',
  deleteHistory: 'chat:delete-history',
  captureInChat: 'chat:capture', addImages: 'chat:add-images', removeScreenshot: 'chat:remove-image',
  retryAnswer: 'chat:retry', chatChanged: 'chat:changed',
  ask: 'chat:ask', translate: 'chat:translate', copyAnswer: 'chat:copy', openSource: 'chat:open-source', stop: 'chat:stop', answer: 'chat:answer',
  activateTranslation: 'selection:activate',
  openSettings: 'app:settings', showChat: 'app:chat', windowAction: 'window:action', windowMaximized: 'window:maximized',
  startAtLogin: 'settings:start-at-login', uninstall: 'settings:uninstall',
} as const

export function normalizeWebUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const url = URL.parse(value)
  if (url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
}
