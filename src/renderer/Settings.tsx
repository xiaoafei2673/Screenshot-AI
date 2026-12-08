import { Fragment, useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, Keyboard, Monitor, Sparkle, Sunrise } from 'lucide-react'
import type { Mode, Settings as SettingsState, Theme } from '../shared/contract'
import { defaultBaseUrl, defaultModel, defaultShortcut, modes } from '../shared/contract'
import { shortcutFromKey } from '../shared/shortcut'
import { TitleBar } from './TitleBar'

const themeOptions: { value: Theme; label: string }[] = [
  { value: 'glacier', label: '冰川蓝' }, { value: 'mint', label: '薄荷绿' }, { value: 'lilac', label: '浅丁香紫' },
]
const modeOptions: Record<Mode, { label: string; detail: string }> = {
  normal: { label: '正常模式', detail: '框选区域后手动提问' },
  study: { label: '学习模式', detail: '按快捷键发送鼠标所在屏幕的完整截图，自动请 AI 讲解' },
  translate: { label: '翻译模式', detail: '在网页或 PDF 中划词，点击选区旁的「翻译」' },
}
type ModelDraft = { model: string; baseUrl: string; apiKey: string }
type Status = { text: string; error?: boolean }
const defaultDraft: ModelDraft = { model: defaultModel, baseUrl: defaultBaseUrl, apiKey: '' }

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
  const [changingMode, setChangingMode] = useState(false)
  const [modeError, setModeError] = useState('')
  const keyInput = useRef<HTMLInputElement>(null)
  const currentDraft = useRef(defaultDraft)
  const savedDraft = useRef(defaultDraft)
  const modelTimer = useRef<number | undefined>(undefined)
  const modelWrite = useRef(Promise.resolve(true))
  const mode = settings?.mode ?? 'normal'
  const shortcut = settings?.shortcut ?? defaultShortcut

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
      if (reply.ok) setSettings((current) => current && { ...current, theme })
      else setThemeStatus({ text: reply.message, error: true })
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
    setUninstalling(true)
    setSystemStatus(undefined)
    try {
      const reply = await window.desktop.uninstall()
      if (!reply.ok) setSystemStatus({ text: reply.message, error: true })
    } catch {
      setSystemStatus({ text: '无法启动 Screenshot AI 的卸载程序。', error: true })
    } finally {
      setUninstalling(false)
    }
  }

  return <div className="app-window settings-view">
    <TitleBar onClose={() => void closeSettings()} />
    <main className="settings-scroll">
      <div className="settings-form" onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.target as HTMLElement).matches('.settings-model input') && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void applyModel()
        }
      }}>
        <h1>设置</h1>

        <section className="settings-section" aria-labelledby="shortcuts-title">
          <h2 id="shortcuts-title"><Keyboard /> 模式与快捷键</h2>
          <div className="setting-row">
            <span id="mode-label">工作模式</span>
            <div className="theme-control mode-control" role="group" aria-labelledby="mode-label" aria-describedby="mode-detail">
              {modes.map((value) => <button key={value} type="button" aria-pressed={mode === value} disabled={!settings || changingMode}
                onClick={() => void changeMode(value)}>{modeOptions[value].label}</button>)}
            </div>
            <p className="mode-detail" id="mode-detail">{modeOptions[mode].detail} · 点击模式即生效</p>
          </div>
          {modeError && <p className="setting-note problem" role="alert">{modeError}</p>}
          {mode !== 'translate' && <div className="setting-row">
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
          </div>}
          {settings && settings.mode !== 'translate' && !settings.shortcutActive && <p className="setting-note problem">当前快捷键未注册，可以修改或从托盘截图。</p>}
          {shortcutStatus && <p className="setting-note problem" role="alert">{shortcutStatus.text}</p>}
          {recording && <p className="setting-note">使用 Ctrl 或 Alt 搭配字母、数字或 F1 到 F12。</p>}
        </section>

        <section className="settings-section" aria-labelledby="theme-title">
          <h2 id="theme-title"><Sunrise /> 主题</h2>
          <div className="setting-row">
            <span id="appearance-label">界面外观</span>
            <div className="theme-control" role="group" aria-labelledby="appearance-label">
              {themeOptions.map(({ value, label }) => <button type="button" aria-pressed={settings?.theme === value} key={value}
                onClick={() => void changeTheme(value)} disabled={!settings}>{label}</button>)}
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
          <div className="setting-row"><span>卸载应用</span><button type="button" className="text-button danger" disabled={uninstalling} title="启动 Screenshot AI 的卸载程序" onClick={() => void uninstall()}>卸载</button></div>
          {systemStatus && <p className="setting-note problem" role="alert">{systemStatus.text}</p>}
        </section>
      </div>
    </main>
  </div>
}
