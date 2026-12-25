import type { Theme } from '../shared/contract'
import glacier from './assets/glacier-impasto.jpg'
import summer from './assets/summer-soda-corner.png'
import landscape from './assets/spring-2027-landscape.png'
import plum from './assets/spring-2027-plum.png'
import welcome from './assets/spring-2027-welcome.png'
import clouds from './assets/spring-2027-clouds.svg'

const artwork: Record<Theme, string[]> = {
  glacier: [glacier], mint: [], lilac: [summer], cloud: [], spring2027: [plum, landscape],
}

async function decodeImage(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
}

export function watchTheme(view: string, apply: (theme: Theme) => void) {
  let revision = 0
  let requested: Theme | undefined
  const unsubscribe = window.desktop.onSettings(async ({ theme }) => {
    if (theme === requested) return
    requested = theme
    const current = ++revision
    if (theme === document.documentElement.dataset.theme) return

    if (view === 'settings' || view === 'chat') {
      const images = view === 'chat' && theme === 'spring2027' ? [welcome, clouds] : artwork[theme]
      // Keep the previous scene painted until the next is ready. Missing art still permits a palette change.
      await Promise.allSettled(images.map(decodeImage))
    }
    if (current === revision) apply(theme)
  })
  return () => { revision++; unsubscribe() }
}
