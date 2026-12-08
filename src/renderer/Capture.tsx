import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { ScanLine } from 'lucide-react'
import type { Rect } from '../shared/contract'

function areaBetween(start: { x: number; y: number }, end: { x: number; y: number }): Rect {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}

export function Capture() {
  const [preview, setPreview] = useState<{ id: number; url: string }>()
  const [area, setArea] = useState<Rect>()
  const [error, setError] = useState('')
  const start = useRef<{ x: number; y: number } | null>(null)
  const submitting = useRef(false)
  const activeId = useRef<number | undefined>(undefined)

  useEffect(() => {
    let url: string | undefined
    const unsubscribe = window.desktop.onCaptureFrame((frame) => {
      if (url) URL.revokeObjectURL(url)
      url = frame ? URL.createObjectURL(new Blob([Uint8Array.from(frame.preview)], { type: 'image/jpeg' })) : undefined
      activeId.current = frame?.id
      start.current = null
      submitting.current = false
      setArea(undefined)
      setError('')
      setPreview(frame && url ? { id: frame.id, url } : undefined)
    })
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && activeId.current !== undefined) window.desktop.cancelCapture(activeId.current)
    }
    window.addEventListener('keydown', cancelOnEscape)
    window.desktop.captureMounted()
    return () => {
      unsubscribe()
      window.removeEventListener('keydown', cancelOnEscape)
      if (url) URL.revokeObjectURL(url)
    }
  }, [])

  function position(event: PointerEvent<HTMLDivElement>) {
    return { x: Math.max(0, Math.min(window.innerWidth, event.clientX)), y: Math.max(0, Math.min(window.innerHeight, event.clientY)) }
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || activeId.current === undefined || submitting.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    start.current = position(event)
    setArea(undefined)
    setError('')
  }

  async function pointerUp(event: PointerEvent<HTMLDivElement>) {
    const id = activeId.current
    if (!start.current || event.button !== 0 || id === undefined) return
    const selected = areaBetween(start.current, position(event))
    start.current = null
    if (selected.width < 3 || selected.height < 3) {
      setArea(undefined)
      return
    }
    setArea(selected)
    submitting.current = true
    const response = await window.desktop.finishSelection(id, { area: selected, viewport: { width: window.innerWidth, height: window.innerHeight } })
      .catch(() => ({ ok: false as const, message: '无法完成截图，请重新框选。' }))
    if (activeId.current !== id || response.ok) return
    setError(response.message)
    submitting.current = false
    setArea(undefined)
  }

  return <div className="capture" onPointerDown={pointerDown} onPointerMove={(event) => {
    if (start.current) setArea(areaBetween(start.current, position(event)))
  }} onPointerUp={(event) => void pointerUp(event)} onPointerCancel={() => {
    start.current = null
    setArea(undefined)
  }} onContextMenu={(event) => {
    event.preventDefault()
    if (activeId.current !== undefined) window.desktop.cancelCapture(activeId.current)
  }}>
    {preview && <img key={preview.id} className="screen-image" src={preview.url} alt="" draggable={false}
      onLoad={() => window.desktop.captureReady(preview.id)} onError={() => window.desktop.cancelCapture(preview.id)} />}
    {area ? <div className="selection" style={{ left: area.x, top: area.y, width: area.width, height: area.height }} /> : <div className="screen-dim" />}
    {!area && <div className="capture-guide"><ScanLine size={18} /> {error || '拖动鼠标框选学习内容'} <kbd>Esc 取消</kbd></div>}
  </div>
}
