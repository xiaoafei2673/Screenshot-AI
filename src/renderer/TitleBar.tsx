import { useEffect, useState } from 'react'
import { Copy, Minus, Scan, Sparkle, Square, X } from 'lucide-react'

function BrandMark() {
  return <span className="brand-icon" aria-hidden="true"><Scan /><Sparkle /></span>
}

export function TitleBar({ chat = false, onClose }: { chat?: boolean; onClose?: () => void }) {
  const [maximized, setMaximized] = useState(false)
  useEffect(() => window.desktop.onWindowMaximized(setMaximized), [])

  return <header className="titlebar">
    {chat
      ? <button type="button" className="title-brand" onClick={() => window.desktop.openSettings()} aria-label="打开设置" title="打开设置"><BrandMark /> Screenshot AI</button>
      : <span className="title-brand"><BrandMark /> Screenshot AI</span>}
    <div className="title-actions">
      <button type="button" onClick={() => window.desktop.windowAction('minimize')} aria-label="最小化" title="最小化"><Minus size={16} /></button>
      <button type="button" onClick={() => window.desktop.windowAction('maximize')} aria-label={maximized ? '还原窗口' : '最大化'} title={maximized ? '还原窗口' : '最大化'}>
        {maximized ? <Copy size={14} /> : <Square size={15} />}
      </button>
      <button type="button" className="close-window" onClick={onClose ?? (() => window.desktop.windowAction('close'))} aria-label={chat ? '关闭问答' : '关闭设置'} title="关闭"><X size={18} /></button>
    </div>
  </header>
}
