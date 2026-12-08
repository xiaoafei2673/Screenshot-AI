import { app, safeStorage } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultBaseUrl, defaultModel, defaultShortcut, defaultTheme, modes, themes } from '../shared/contract'
import type { Settings } from '../shared/contract'
import { isShortcut } from '../shared/shortcut'

export type SavedSettings = Pick<Settings, 'shortcut' | 'model' | 'baseUrl' | 'mode' | 'translationEnabled' | 'theme'> & { encryptedKey?: string }
type SettingsOnDisk = Partial<Omit<SavedSettings, 'mode'>> & { mode?: unknown }

export function normalizeBaseUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1024) return
  try {
    const url = new URL(value.trim())
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return
    if (url.username || url.password || /[?#]/.test(url.href)) return
    return url.href.replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

export function readSettings(): SavedSettings {
  const defaults: SavedSettings = {
    shortcut: defaultShortcut, model: defaultModel, theme: defaultTheme, mode: 'normal', translationEnabled: false, baseUrl: defaultBaseUrl,
  }
  try {
    const saved = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')) as SettingsOnDisk
    const baseUrl = normalizeBaseUrl(saved.baseUrl)
    return {
      shortcut: typeof saved.shortcut === 'string' && isShortcut(saved.shortcut) ? saved.shortcut : defaultShortcut,
      model: typeof saved.model === 'string' && saved.model.trim() ? saved.model : defaultModel,
      theme: saved.theme && themes.includes(saved.theme) ? saved.theme : defaults.theme,
      mode: modes.find((mode) => mode === saved.mode) ?? defaults.mode,
      translationEnabled: typeof saved.translationEnabled === 'boolean' ? saved.translationEnabled : saved.mode === 'translate',
      baseUrl: baseUrl ?? defaults.baseUrl,
      encryptedKey: (baseUrl || saved.baseUrl === undefined) && typeof saved.encryptedKey === 'string' ? saved.encryptedKey : undefined,
    }
  } catch {
    return defaults
  }
}

export function writeSettings(settings: SavedSettings, apiKey?: string): SavedSettings {
  const next = { ...settings }
  if (apiKey !== undefined) {
    if (apiKey) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统密钥存储暂不可用。')
      next.encryptedKey = safeStorage.encryptString(apiKey).toString('base64')
    } else {
      delete next.encryptedKey
    }
  }
  const filename = join(app.getPath('userData'), 'settings.json')
  writeFileSync(`${filename}.tmp`, JSON.stringify(next, null, 2))
  renameSync(`${filename}.tmp`, filename)
  return next
}

export function getApiKey(settings: SavedSettings): string | undefined {
  if (!settings.encryptedKey) return
  try {
    return safeStorage.decryptString(Buffer.from(settings.encryptedKey, 'base64')) || undefined
  } catch {
    return undefined
  }
}
