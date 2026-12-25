import { createRoot } from 'react-dom/client'
import { defaultTheme, themes } from '../shared/contract'
import type { DesktopApi, Theme } from '../shared/contract'
import { watchTheme } from './theme'
import './style.css'
import './spring2027.css'

declare global {
  interface Window { desktop: DesktopApi }
}

const view = location.hash.slice(1)
const initialTheme = new URLSearchParams(location.search).get('theme') as Theme | null
document.documentElement.dataset.theme = initialTheme && themes.includes(initialTheme) ? initialTheme : defaultTheme
// Settings commits the palette and the selected button together in React.
if (view !== 'settings') watchTheme(view, (theme) => { document.documentElement.dataset.theme = theme })
const component = view === 'capture' ? import('./Capture').then(({ Capture }) => Capture)
  : view === 'settings' ? import('./Settings').then(({ Settings }) => Settings)
  : view === 'selection' ? Promise.resolve(() => <button type="button" className="selection-action" onClick={() => window.desktop.activateTranslation()}>翻译</button>)
  : import('./Chat').then(({ Chat }) => Chat)

void component.then((View) => createRoot(document.getElementById('root')!).render(<View />))
