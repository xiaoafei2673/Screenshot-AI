export function isShortcut(shortcut: string): boolean {
  return /^(?:Ctrl(?:\+Alt)?|Alt)(?:\+Shift)?\+(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(shortcut)
}

export function shortcutFromKey(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'code'>): string | undefined {
  if ((!event.ctrlKey && !event.altKey) || event.metaKey) return
  const key = event.code.replace(/^(Key|Digit)/, '')
  const shortcut = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key]
    .filter(Boolean).join('+')
  return isShortcut(shortcut) ? shortcut : undefined
}
