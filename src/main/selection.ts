import { app } from 'electron'
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

export type SelectionResult = { status: 'ok' | 'press'; text?: string; x: number; y: number; window?: string }

function helperPath(): string {
  const root = app.getAppPath()
  return join(root.endsWith('.asar') ? dirname(root) : join(root, 'out'), 'windows-selection.exe')
}

export function watchSelections(onEvent: (event: SelectionResult) => void, onExit: () => void): () => void {
  const child = spawn(helperPath(), [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  let stopping = false
  lines.on('line', (line) => {
    if (stopping) return
    try { onEvent(JSON.parse(line) as SelectionResult) } catch { /* Ignore incomplete messages on shutdown. */ }
  })
  child.once('close', () => { if (!stopping) onExit() })
  child.on('error', () => { /* The close event reports a failed launch. */ })
  child.stdin.on('error', () => { /* The helper may have already closed. */ })
  return () => {
    stopping = true
    lines.close()
    child.stdin.end()
  }
}
