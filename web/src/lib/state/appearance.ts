import { useSyncExternalStore } from 'react'
import { usePrefs, type Appearance } from './prefs'

export type Theme = 'dark' | 'light'

/** The page ground of each theme (tokens `bg`): the browser bar and the installed app's frame. tokens.test.ts keeps it in step. */
export const THEME_COLOR: Record<Theme, string> = { dark: '#070809', light: '#f2f2f0' }

const QUERY = '(prefers-color-scheme: dark)'

function systemTheme(): Theme {
  // No matchMedia (old browsers, tests): dark, the reference theme.
  return typeof window.matchMedia !== 'function' || window.matchMedia(QUERY).matches ? 'dark' : 'light'
}

export function resolveTheme(appearance: Appearance): Theme {
  return appearance === 'device' ? systemTheme() : appearance
}

/** Puts the theme on <html data-theme> and in <meta name="theme-color">. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  const metas = Array.from(document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
  const meta = metas[0] ?? document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'theme-color' }))
  // The page may ship one per colour scheme so there is no flash; once the theme is known one plain tag says it.
  metas.slice(1).forEach((m) => m.remove())
  meta.removeAttribute('media')
  meta.content = THEME_COLOR[theme]
}

/**
 * Called once in main.tsx before the first render: sets the theme now, follows the Appearance preference, and while it
 * is "Like my device" follows the system setting live. Returns a function that stops listening.
 */
export function initAppearance(): () => void {
  const apply = () => applyTheme(resolveTheme(usePrefs.getState().appearance))
  apply()
  const media = typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null
  media?.addEventListener('change', apply)
  const unsubscribe = usePrefs.subscribe((s, prev) => {
    if (s.appearance !== prev.appearance) apply()
  })
  return () => {
    media?.removeEventListener('change', apply)
    unsubscribe()
  }
}

function subscribeTheme(onChange: () => void): () => void {
  const media = typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null
  media?.addEventListener('change', onChange)
  const unsubscribe = usePrefs.subscribe(onChange)
  return () => {
    media?.removeEventListener('change', onChange)
    unsubscribe()
  }
}

/** The theme in force ("device" resolved), for the few things that cannot read CSS variables (the toaster). */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribeTheme, () => resolveTheme(usePrefs.getState().appearance), () => 'dark')
}
