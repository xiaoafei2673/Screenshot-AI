import { useEffect, useState } from 'react'
import { ArrowLeft, Copy, Minus, Scan, Settings as SettingsIcon, Sparkle, Square, X } from 'lucide-react'

function BrandMark() {
  return <span className="brand-icon" aria-hidden="true"><Scan /><Sparkle /></span>
}

export function TitleBar({ chat = false, onClose, onShowChat }: { chat?: boolean; onClose?: () => void; onShowChat?: () => void }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => window.desktop.onWindowMaximized(setMaximized), [])
  const switchLabel = chat ? '打开设置' : '返回问答'
  const SwitchIcon = chat ? SettingsIcon : ArrowLeft

  return <header className="titlebar">
    <div className="title-heading">
      <span className="title-brand"><BrandMark /><span>Screenshot AI</span></span>
      <button type="button" className="title-view-switch" onClick={chat ? () => window.desktop.openSettings() : onShowChat}
        aria-label={switchLabel} data-hint={switchLabel}><SwitchIcon size={17} aria-hidden="true" /></button>
    </div>
    <div className="title-actions">
      <button type="button" onClick={() => window.desktop.windowAction('minimize')} aria-label="最小化" title="最小化"><Minus size={16} /></button>
      <button type="button" onClick={() => window.desktop.windowAction('maximize')} aria-label={maximized ? '还原窗口' : '最大化'} title={maximized ? '还原窗口' : '最大化'}>
        {maximized ? <Copy size={14} /> : <Square size={15} />}
      </button>
      <button type="button" className="close-window" onClick={onClose ?? (() => window.desktop.windowAction('close'))} aria-label={chat ? '关闭问答' : '关闭设置'} title="关闭"><X size={18} /></button>
    </div>
  </header>
}
