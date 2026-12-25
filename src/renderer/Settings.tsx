import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Eye, EyeOff, Keyboard, Monitor, Sparkle, Sunrise } from 'lucide-react'
import type { Mode, Settings as SettingsState, Theme, UpdateProgress, UpdateReply } from '../shared/contract'
import { defaultBaseUrl, defaultModel, defaultShortcut, modes, themes } from '../shared/contract'
import { shortcutFromKey } from '../shared/shortcut'
import { TitleBar } from './TitleBar'
import { watchTheme } from './theme'

const themeLabels: Record<Theme, string> = {
  glacier: '蓝莓奶油', mint: '薄荷晨雾', lilac: '夏日汽水', cloud: '云雾白', spring2027: '福羊迎春',
}
const modeOptions: Record<Mode, { label: string; detail: string }> = {
  normal: { label: '截图提问', detail: '框选区域后手动提问' },
  study: { label: '学习模式', detail: '按快捷键截当前屏幕并自动提问' },
}
type ModelDraft = { model: string; baseUrl: string; apiKey: string }
type Status = { text: string; error?: boolean }
const defaultDraft: ModelDraft = { model: defaultModel, baseUrl: defaultBaseUrl, apiKey: '' }
const updateActions = { install: '立即更新', download: '下载安装包', release: '查看发布页' } as const
const updateHints = { install: '下载完成后会退出应用并开始安装', download: '在浏览器中打开安装包下载链接',
  release: '暂时无法校验安装包。可重试检查更新，或打开发布页手动下载。' } as const

export function Settings() {
  const [settings, setSettings] = useState<SettingsState>()
  const [draft, setDraft] = useState(defaultDraft)
  const [showKey, setShowKey] = useState(false)
  const [recording, setRecording] = useState(false)
  const [shortcutStatus, setShortcutStatus] = useState<Status>()
  const [themeStatus, setThemeStatus] = useState<Status>()
  const [modelStatus, setModelStatus] = useState<Status>()
  const [systemStatus, setSystemStatus] = useState<Status>()
  const [testing, setTesting] = useState(false)
  const [changingStartup, setChangingStartup] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)
  const [uninstallError, setUninstallError] = useState('')
  const [changingMode, setChangingMode] = useState(false)
  const [changingTranslation, setChangingTranslation] = useState(false)
  const [modeError, setModeError] = useState('')
  const [translationError, setTranslationError] = useState('')
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [openingUpdate, setOpeningUpdate] = useState(false)
  const [updateResult, setUpdateResult] = useState<UpdateReply>()
  const [updateOpenError, setUpdateOpenError] = useState('')
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress>()
  const uninstallDialog = useRef<HTMLDialogElement>(null)
  const keyInput = useRef<HTMLInputElement>(null)
  const currentDraft = useRef(defaultDraft)
  const savedDraft = useRef(defaultDraft)
  const modelTimer = useRef<number | undefined>(undefined)
  const modelWrite = useRef(Promise.resolve(true))
  const mode = settings?.mode ?? 'normal'
  const shortcut = settings?.shortcut ?? defaultShortcut
  const installingUpdate = openingUpdate && updateResult?.ok && updateResult.status === 'available' && updateResult.action === 'install'
  const updatePercent = updateProgress && 'percent' in updateProgress ? updateProgress.percent : undefined
  const updateBytes = updateProgress && 'receivedBytes' in updateProgress ? updateProgress.receivedBytes : undefined

  useEffect(() => window.desktop.onUpdateProgress(setUpdateProgress), [])

  useEffect(() => watchTheme('settings', (theme) => {
    flushSync(() => setSettings((current) => current && { ...current, theme }))
  }), [])

  const theme = settings?.theme
  useLayoutEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    void window.desktop.readSettings().then((next) => {
      const initial = { model: next.model, baseUrl: next.baseUrl, apiKey: '' }
      currentDraft.current = savedDraft.current = initial
      setDraft(initial)
      setSettings(next)
    }).catch(() => setSystemStatus({ text: '无法读取设置。', error: true }))
    return () => window.clearTimeout(modelTimer.current)
  }, [])

  function clearSavedKey(snapshot: ModelDraft) {
    if (snapshot === currentDraft.current && snapshot.apiKey && document.activeElement !== keyInput.current) {
      const cleared = { ...snapshot, apiKey: '' }
      currentDraft.current = savedDraft.current = cleared
      setDraft(cleared)
      setShowKey(false)
    }
  }

  function applyModel(snapshot = currentDraft.current, removeKey = false): Promise<boolean> {
    window.clearTimeout(modelTimer.current)
    const operation = modelWrite.current.then(async () => {
      if (!removeKey && snapshot === savedDraft.current) {
        clearSavedKey(snapshot)
        return true
      }
      const reply = await window.desktop.saveModelSettings({
        model: snapshot.model, baseUrl: snapshot.baseUrl, apiKey: removeKey ? '' : snapshot.apiKey.trim() || undefined,
      })
      if (!reply.ok) {
        if (snapshot === currentDraft.current) setModelStatus({ text: reply.message, error: true })
        return false
      }
      savedDraft.current = snapshot
      setSettings((current) => current && { ...current, model: reply.model, baseUrl: reply.baseUrl, hasApiKey: reply.hasApiKey })
      if (snapshot === currentDraft.current) setModelStatus({ text: '模型配置已生效' })
      clearSavedKey(snapshot)
      return true
    }).catch(() => {
      setModelStatus({ text: '无法更新模型配置，请重试。', error: true })
      return false
    })
    modelWrite.current = operation
    return operation
  }

  function editModel(update: Partial<ModelDraft>) {
    const next = { ...currentDraft.current, ...update }
    currentDraft.current = next
    setDraft(next)
    setModelStatus(undefined)
    window.clearTimeout(modelTimer.current)
    modelTimer.current = window.setTimeout(() => void applyModel(next), 600)
  }

  async function testModel() {
    setTesting(true)
    try {
      if (!await applyModel()) return
      setModelStatus({ text: '正在发送测试图片…' })
      const reply = await window.desktop.testModel()
      setModelStatus(reply.ok ? { text: '测试成功，模型已返回图像问答结果。' } : { text: reply.message, error: true })
    } catch {
      setModelStatus({ text: '无法测试模型，请重试。', error: true })
    } finally {
      setTesting(false)
    }
  }

  async function closeSettings() {
    await applyModel()
    window.desktop.windowAction('close')
  }

  async function showChat() {
    await applyModel()
    window.desktop.showChat()
  }

  async function toggleTranslation() {
    if (!settings || changingTranslation) return
    const enabled = !settings.translationEnabled
    setChangingTranslation(true)
    setTranslationError('')
    try {
      const reply = await window.desktop.setTranslationEnabled(enabled)
      if (reply.ok) setSettings((current) => current && { ...current, translationEnabled: enabled })
      else setTranslationError(reply.message)
    } catch { setTranslationError('无法修改划词翻译设置。') }
    finally { setChangingTranslation(false) }
  }

  async function checkUpdate() {
    setCheckingUpdate(true)
    setUpdateResult(undefined)
    setUpdateOpenError('')
    try { setUpdateResult(await window.desktop.checkUpdate()) }
    catch { setUpdateResult({ ok: false, message: '无法检查更新，请重试。' }) }
    finally { setCheckingUpdate(false) }
  }

  async function openUpdate() {
    if (openingUpdate) return
    const installs = updateResult?.ok && updateResult.status === 'available' && updateResult.action === 'install'
    setOpeningUpdate(true)
    setUpdateOpenError('')
    setUpdateProgress(undefined)
    try {
      const reply = await window.desktop.openUpdate()
      if (!reply.ok) setUpdateOpenError(reply.message)
    } catch { setUpdateOpenError(installs ? '无法完成更新，请重试。' : '无法打开更新链接，请重试。') }
    finally { setOpeningUpdate(false) }
  }

  async function changeMode(next: Mode) {
    if (!settings || changingMode || next === mode) return
    setChangingMode(true)
    setModeError('')
    try {
      const reply = await window.desktop.setMode(next)
      if (reply.ok) setSettings((current) => current && { ...current, mode: reply.mode, shortcutActive: reply.shortcutActive })
      else setModeError(reply.message)
    } catch {
      setModeError('无法切换工作模式，请重试。')
    } finally {
      setChangingMode(false)
    }
  }

  async function changeTheme(theme: Theme) {
    setThemeStatus(undefined)
    try {
      const reply = await window.desktop.setTheme(theme)
      if (!reply.ok) setThemeStatus({ text: reply.message, error: true })
    } catch { setThemeStatus({ text: '无法切换主题，请重试。', error: true }) }
  }

  async function changeShortcut(next: string) {
    setRecording(false)
    try {
      const reply = await window.desktop.setShortcut(next)
      if (reply.ok) setSettings((current) => current && { ...current, shortcut: reply.shortcut, shortcutActive: reply.shortcutActive })
      else setShortcutStatus({ text: reply.message, error: true })
    } catch { setShortcutStatus({ text: '无法更新快捷键，请重试。', error: true }) }
  }

  async function toggleStartup() {
    if (!settings?.canStartAtLogin || changingStartup) return
    const enabled = !settings.startAtLogin
    setChangingStartup(true)
    setSystemStatus(undefined)
    try {
      const reply = await window.desktop.setStartAtLogin(enabled)
      if (reply.ok) setSettings((current) => current && { ...current, startAtLogin: enabled })
      else setSystemStatus({ text: reply.message, error: true })
    } catch {
      setSystemStatus({ text: '无法修改开机启动设置。', error: true })
    } finally {
      setChangingStartup(false)
    }
  }

  async function uninstall() {
    if (uninstalling) return
    setUninstalling(true)
    setUninstallError('')
    try {
      const reply = await window.desktop.uninstall()
      if (!reply.ok) setUninstallError(reply.message)
    } catch {
      setUninstallError('无法启动 Screenshot AI 的卸载程序。')
    } finally {
      setUninstalling(false)
    }
  }

  return <div className="app-window settings-view">
    <TitleBar onClose={() => void closeSettings()} onShowChat={() => void showChat()} />
    <main className="settings-scroll">
      <div className="settings-form" onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).matches('.settings-model input') && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void applyModel()
        }
      }}>
        <h1>设置</h1>

        <section className="settings-section capture-config" aria-labelledby="shortcuts-title">
          <h2 id="shortcuts-title"><Keyboard /> 模式与快捷键</h2>
          <div className="setting-row">
            <span id="mode-label">截图模式</span>
            <div className="theme-control mode-control" role="group" aria-labelledby="mode-label" aria-describedby="mode-detail">
              {modes.map((value) => <button key={value} type="button" aria-pressed={mode === value} disabled={!settings || changingMode}
                onClick={() => void changeMode(value)}>{modeOptions[value].label}</button>)}
            </div>
            <p className="mode-detail" id="mode-detail">{modeOptions[mode].detail}</p>
          </div>
          {modeError && <p className="setting-note problem" role="alert">{modeError}</p>}
          <div className="setting-row shortcut-setting">
            <span>全局快捷键</span>
            <div className="shortcut-control">
              <div className="key-combination" aria-label={`当前快捷键 ${shortcut}`}>
                {shortcut.split('+').map((key, index) => <Fragment key={key}>{index > 0 && <span aria-hidden="true">+</span>}<kbd>{key}</kbd></Fragment>)}
              </div>
              <button type="button" className="text-button" aria-pressed={recording}
                onClick={() => { setRecording(!recording); setShortcutStatus(undefined) }} onBlur={() => setRecording(false)} onKeyDown={(event) => {
                  if (!recording) return
                  if (event.key === 'Tab') { setRecording(false); return }
                  event.preventDefault()
                  if (event.key === 'Escape') { setRecording(false); return }
                  const next = shortcutFromKey(event)
                  if (next) void changeShortcut(next)
                }}>{recording ? '按下组合键' : '修改'}</button>
            </div>
          </div>
          {settings && !settings.shortcutActive && <p className="setting-note problem">当前快捷键未注册，可以修改或从托盘截图。</p>}
          {shortcutStatus && <p className="setting-note problem" role="alert">{shortcutStatus.text}</p>}
          {recording && <p className="setting-note">使用 Ctrl 或 Alt 搭配字母、数字或 F1 到 F12。</p>}
          <div className="setting-row translation-setting">
            <div><span id="translation-label">划词翻译</span><p className="setting-description" id="translation-detail">选中文字后显示「翻译」按钮</p></div>
            <div className="startup-control"><button type="button" className="startup-toggle" role="switch"
              aria-labelledby="translation-label" aria-describedby="translation-detail" aria-checked={settings?.translationEnabled ?? false}
              disabled={!settings || changingTranslation} onClick={() => void toggleTranslation()}><span /></button></div>
          </div>
          {translationError && <p className="setting-note problem" role="alert">{translationError}</p>}
        </section>

        <section className="settings-section" aria-labelledby="theme-title">
          <h2 id="theme-title"><Sunrise /> 主题</h2>
          <div className="setting-row appearance-row">
            <span id="appearance-label">界面外观</span>
            <div className="theme-control" role="group" aria-labelledby="appearance-label">
              {themes.map((value) => <button type="button" aria-pressed={settings?.theme === value} key={value}
                onClick={() => void changeTheme(value)} disabled={!settings}>{themeLabels[value]}</button>)}
            </div>
          </div>
          {themeStatus && <p className="setting-note problem" role="alert">{themeStatus.text}</p>}
        </section>

        <section className="settings-section settings-model" aria-labelledby="model-title">
          <h2 id="model-title"><Sparkle /> AI 模型</h2>
          <div className="setting-row">
            <label htmlFor="base-url">API Base URL</label>
            <input id="base-url" value={draft.baseUrl} onChange={(event) => editModel({ baseUrl: event.target.value })} onBlur={() => void applyModel()}
              inputMode="url" maxLength={1024} spellCheck={false} disabled={!settings || testing} />
          </div>
          <div className="setting-row">
            <label htmlFor="model">模型名称</label>
            <input id="model" value={draft.model} onChange={(event) => editModel({ model: event.target.value })} onBlur={() => void applyModel()}
              maxLength={128} spellCheck={false} disabled={!settings || testing} />
          </div>
          <div className="setting-row">
            <label htmlFor="api-key">API Key</label>
            <div className="key-field">
              <input ref={keyInput} id="api-key" type={showKey ? 'text' : 'password'} autoComplete="off"
                placeholder={settings?.hasApiKey ? '••••••••' : '输入 API Key'} value={draft.apiKey}
                onChange={(event) => editModel({ apiKey: event.target.value })} onBlur={() => void applyModel()}
                maxLength={512} spellCheck={false} disabled={!settings || testing} />
              <button type="button" className="icon-button" title={draft.apiKey ? (showKey ? '隐藏输入的密钥' : '查看输入的密钥') : '输入新的密钥'}
                onMouseDown={(event) => event.preventDefault()}
                aria-label={showKey ? '隐藏输入的密钥' : '查看输入的密钥'} onClick={() => {
                  if (draft.apiKey) setShowKey(!showKey)
                  keyInput.current?.focus()
                }}>{showKey ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
          </div>
          <div className="model-actions">
            {settings?.hasApiKey && <button type="button" className="text-button remove-key" disabled={testing} onClick={() => void applyModel(currentDraft.current, true)}>移除已保存的 Key</button>}
            <button type="button" className="primary-button" disabled={!settings || testing} onClick={() => void testModel()}>{testing ? '测试中…' : '测试模型'}</button>
          </div>
          {modelStatus && <p className={`setting-note${modelStatus.error ? ' problem' : ''}`} role="status">{modelStatus.text}</p>}
        </section>

        <section className="settings-section system-section" aria-labelledby="system-title">
          <h2 id="system-title"><Monitor /> 系统</h2>
          <div className="setting-row">
            <span id="startup-label">开机自动启动</span>
            <div className="startup-control">
              {settings && !settings.canStartAtLogin && <small>安装版可用</small>}
              <button type="button" className="startup-toggle" role="switch" aria-labelledby="startup-label" aria-checked={settings?.startAtLogin ?? false}
                disabled={!settings?.canStartAtLogin || changingStartup} onClick={() => void toggleStartup()}><span /></button>
            </div>
          </div>
          <div className="setting-row"><span>系统托盘</span><span className="setting-value muted">已启用</span></div>
          <div className="setting-row">
            <span>软件更新</span>
            <div className="update-control">
              {settings && <span className="muted">当前版本 v{settings.version}</span>}
              <button type="button" className="text-button" disabled={!settings || checkingUpdate || openingUpdate}
                onClick={() => void checkUpdate()}>{checkingUpdate ? '检查中…' : '检查更新'}</button>
            </div>
            {updateResult && <div className="update-status" role="status">
              {!updateResult.ok ? <span className="problem">{updateResult.message}</span>
                : updateResult.status === 'current' ? <span>当前已是最新版本。</span>
                  : <><span>发现新版本 v{updateResult.version}</span><button type="button" className="text-button" disabled={openingUpdate || uninstalling}
                    title={updateHints[updateResult.action]}
                    onClick={() => void openUpdate()}>{updateActions[updateResult.action]}</button></>}
            </div>}
            {installingUpdate && <div className="update-status update-progress">
              <progress aria-label="更新下载进度" max={100} value={updateBytes === undefined ? updatePercent ?? 0 : undefined} />
              <span>{updatePercent === 100 ? '校验通过，正在启动安装…' : updatePercent !== undefined ? `正在下载 ${updatePercent}%`
                : updateBytes === undefined ? '正在连接下载…' : `已下载 ${(updateBytes / 1_000_000).toFixed(1)} MB`}</span>
            </div>}
            {updateOpenError && <p className="update-status problem" role="alert">{updateOpenError}</p>}
          </div>
          <div className="setting-row"><span>卸载应用</span><button type="button" className="text-button danger" disabled={uninstalling || openingUpdate}
            onClick={() => { setUninstallError(''); uninstallDialog.current?.showModal() }}>卸载</button></div>
          {systemStatus && <p className="setting-note problem" role="alert">{systemStatus.text}</p>}
        </section>
      </div>
    </main>
    <dialog ref={uninstallDialog} className="confirmation uninstall-confirmation" aria-labelledby="uninstall-title"
      aria-describedby="uninstall-description" onCancel={(event) => { if (uninstalling) event.preventDefault() }}>
      <h2 id="uninstall-title">卸载 Screenshot AI？</h2>
      <p id="uninstall-description">应用将退出，并打开卸载进度窗口。</p>
      {uninstallError && <p className="problem" role="alert">{uninstallError}</p>}
      <div className="confirmation-actions">
        <button type="button" className="secondary-button" autoFocus disabled={uninstalling} onClick={() => uninstallDialog.current?.close()}>取消</button>
        <button type="button" className="confirmation-danger" disabled={uninstalling} onClick={() => void uninstall()}>
          {uninstalling ? '正在启动…' : '卸载应用'}
        </button>
      </div>
    </dialog>
  </div>
}
